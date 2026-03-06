-- ============================================================
-- LeadFlow CRM — Initial Database Schema
-- Run this in: Supabase Dashboard → SQL Editor
-- ============================================================

-- Enable required extensions
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pg_trgm";  -- for fast text search

-- ============================================================
-- TABLE: profiles
-- One row per authenticated user (loan officer / admin)
-- ============================================================
CREATE TABLE IF NOT EXISTS public.profiles (
  id               uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  full_name        text,
  role             text NOT NULL DEFAULT 'agent' CHECK (role IN ('agent', 'admin')),
  phone_number     text,
  avatar_initials  text,
  created_at       timestamptz NOT NULL DEFAULT now()
);

-- Auto-create a profile row whenever a new auth user signs up
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  INSERT INTO public.profiles (id, full_name, avatar_initials)
  VALUES (
    NEW.id,
    NEW.raw_user_meta_data ->> 'full_name',
    UPPER(LEFT(COALESCE(NEW.raw_user_meta_data ->> 'full_name', NEW.email), 1))
  );
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- ============================================================
-- TABLE: contacts
-- One row per lead / borrower
-- ============================================================
CREATE TABLE IF NOT EXISTS public.contacts (
  id                uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id          uuid        NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  first_name        text        NOT NULL,
  last_name         text        NOT NULL,
  phone             text        NOT NULL,
  email             text,
  fico_score        integer     CHECK (fico_score BETWEEN 300 AND 850),
  loan_type         text        CHECK (loan_type IN ('FHA', 'VA', 'Conv', 'Jumbo')),
  loan_balance      numeric,
  tags              text[]      NOT NULL DEFAULT '{}',
  dnd               boolean     NOT NULL DEFAULT false,
  last_activity_at  timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT contacts_owner_phone_unique UNIQUE (owner_id, phone)
);

-- GIN index for fast array containment queries on tags
CREATE INDEX IF NOT EXISTS contacts_tags_gin ON public.contacts USING GIN (tags);
-- Index for owner lookups and sorting
CREATE INDEX IF NOT EXISTS contacts_owner_created ON public.contacts (owner_id, created_at DESC);
-- Trigram index for case-insensitive search on name/phone
CREATE INDEX IF NOT EXISTS contacts_search_trgm ON public.contacts
  USING GIN ((first_name || ' ' || last_name || ' ' || phone) gin_trgm_ops);

-- Auto-update updated_at on contacts
CREATE OR REPLACE FUNCTION public.touch_updated_at()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS contacts_updated_at ON public.contacts;
CREATE TRIGGER contacts_updated_at
  BEFORE UPDATE ON public.contacts
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

-- ============================================================
-- TABLE: conversations
-- One per contact (or contact+channel combo)
-- ============================================================
CREATE TABLE IF NOT EXISTS public.conversations (
  id                    uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  contact_id            uuid        NOT NULL REFERENCES public.contacts(id) ON DELETE CASCADE,
  owner_id              uuid        NOT NULL REFERENCES public.profiles(id),
  unread_count          integer     NOT NULL DEFAULT 0,
  last_message_preview  text,
  last_message_at       timestamptz,
  created_at            timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT conversations_contact_owner_unique UNIQUE (contact_id, owner_id)
);

CREATE INDEX IF NOT EXISTS conversations_owner_last_msg ON public.conversations
  (owner_id, last_message_at DESC NULLS LAST);

-- ============================================================
-- TABLE: messages
-- All inbound and outbound SMS messages
-- ============================================================
CREATE TABLE IF NOT EXISTS public.messages (
  id               uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id  uuid        NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  direction        text        NOT NULL CHECK (direction IN ('inbound', 'outbound')),
  body             text        NOT NULL,
  status           text        NOT NULL DEFAULT 'sent'
                               CHECK (status IN ('queued', 'sent', 'delivered', 'failed', 'received')),
  twilio_sid       text        UNIQUE,
  sent_at          timestamptz NOT NULL DEFAULT now(),
  created_at       timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS messages_conversation_sent ON public.messages
  (conversation_id, sent_at DESC);

-- ============================================================
-- TABLE: campaigns
-- SMS blast campaigns
-- ============================================================
CREATE TABLE IF NOT EXISTS public.campaigns (
  id                uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id          uuid        NOT NULL REFERENCES public.profiles(id),
  name              text        NOT NULL,
  message_body      text        NOT NULL,
  status            text        NOT NULL DEFAULT 'draft'
                                CHECK (status IN ('draft', 'scheduled', 'sending', 'sent', 'cancelled')),
  recipient_filter  jsonb       NOT NULL DEFAULT '{}',
  recipient_count   integer     NOT NULL DEFAULT 0,
  sent_count        integer     NOT NULL DEFAULT 0,
  scheduled_at      timestamptz,
  sent_at           timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS campaigns_owner_created ON public.campaigns
  (owner_id, created_at DESC);

-- ============================================================
-- TABLE: campaign_recipients
-- Junction table tracking per-contact campaign delivery
-- ============================================================
CREATE TABLE IF NOT EXISTS public.campaign_recipients (
  id           uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id  uuid        NOT NULL REFERENCES public.campaigns(id) ON DELETE CASCADE,
  contact_id   uuid        NOT NULL REFERENCES public.contacts(id) ON DELETE CASCADE,
  message_id   uuid        REFERENCES public.messages(id),
  status       text        NOT NULL DEFAULT 'pending'
                           CHECK (status IN ('pending', 'sent', 'failed', 'opted_out')),
  created_at   timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT campaign_recipients_unique UNIQUE (campaign_id, contact_id)
);

CREATE INDEX IF NOT EXISTS campaign_recipients_campaign ON public.campaign_recipients
  (campaign_id, status);

-- ============================================================
-- TABLE: workflows
-- Automation workflows
-- ============================================================
CREATE TABLE IF NOT EXISTS public.workflows (
  id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id        uuid        NOT NULL REFERENCES public.profiles(id),
  name            text        NOT NULL,
  status          text        NOT NULL DEFAULT 'draft'
                              CHECK (status IN ('active', 'paused', 'draft')),
  enrolled_count  integer     NOT NULL DEFAULT 0,
  active_count    integer     NOT NULL DEFAULT 0,
  nodes           jsonb       NOT NULL DEFAULT '[]',
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS workflows_updated_at ON public.workflows;
CREATE TRIGGER workflows_updated_at
  BEFORE UPDATE ON public.workflows
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

CREATE INDEX IF NOT EXISTS workflows_owner_created ON public.workflows
  (owner_id, created_at DESC);

-- ============================================================
-- TABLE: workflow_enrollments
-- Tracks which contacts are in which workflow step
-- ============================================================
CREATE TABLE IF NOT EXISTS public.workflow_enrollments (
  id                  uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  workflow_id         uuid        NOT NULL REFERENCES public.workflows(id) ON DELETE CASCADE,
  contact_id          uuid        NOT NULL REFERENCES public.contacts(id) ON DELETE CASCADE,
  status              text        NOT NULL DEFAULT 'active'
                                  CHECK (status IN ('active', 'completed', 'cancelled')),
  current_node_index  integer     NOT NULL DEFAULT 0,
  next_execution_at   timestamptz,
  enrolled_at         timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS workflow_enrollments_workflow ON public.workflow_enrollments
  (workflow_id, status);
CREATE INDEX IF NOT EXISTS workflow_enrollments_contact ON public.workflow_enrollments
  (contact_id);

-- ============================================================
-- ROW LEVEL SECURITY
-- ============================================================

-- Enable RLS on every table
ALTER TABLE public.profiles            ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.contacts            ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.conversations       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.messages            ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.campaigns           ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.campaign_recipients ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workflows           ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workflow_enrollments ENABLE ROW LEVEL SECURITY;

-- -----------------------------------------------------------------
-- profiles
-- -----------------------------------------------------------------
CREATE POLICY "profiles: owner can read own"
  ON public.profiles FOR SELECT
  USING (id = auth.uid());

CREATE POLICY "profiles: owner can update own"
  ON public.profiles FOR UPDATE
  USING (id = auth.uid());

-- -----------------------------------------------------------------
-- contacts
-- -----------------------------------------------------------------
CREATE POLICY "contacts: owner full access"
  ON public.contacts FOR ALL
  USING (owner_id = auth.uid())
  WITH CHECK (owner_id = auth.uid());

-- -----------------------------------------------------------------
-- conversations
-- -----------------------------------------------------------------
CREATE POLICY "conversations: owner full access"
  ON public.conversations FOR ALL
  USING (owner_id = auth.uid())
  WITH CHECK (owner_id = auth.uid());

-- -----------------------------------------------------------------
-- messages (access via conversation ownership)
-- -----------------------------------------------------------------
CREATE POLICY "messages: owner full access"
  ON public.messages FOR ALL
  USING (
    EXISTS (
      SELECT 1 FROM public.conversations c
      WHERE c.id = messages.conversation_id
        AND c.owner_id = auth.uid()
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.conversations c
      WHERE c.id = messages.conversation_id
        AND c.owner_id = auth.uid()
    )
  );

-- -----------------------------------------------------------------
-- campaigns
-- -----------------------------------------------------------------
CREATE POLICY "campaigns: owner full access"
  ON public.campaigns FOR ALL
  USING (owner_id = auth.uid())
  WITH CHECK (owner_id = auth.uid());

-- -----------------------------------------------------------------
-- campaign_recipients (access via campaign ownership)
-- -----------------------------------------------------------------
CREATE POLICY "campaign_recipients: owner full access"
  ON public.campaign_recipients FOR ALL
  USING (
    EXISTS (
      SELECT 1 FROM public.campaigns cam
      WHERE cam.id = campaign_recipients.campaign_id
        AND cam.owner_id = auth.uid()
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.campaigns cam
      WHERE cam.id = campaign_recipients.campaign_id
        AND cam.owner_id = auth.uid()
    )
  );

-- -----------------------------------------------------------------
-- workflows
-- -----------------------------------------------------------------
CREATE POLICY "workflows: owner full access"
  ON public.workflows FOR ALL
  USING (owner_id = auth.uid())
  WITH CHECK (owner_id = auth.uid());

-- -----------------------------------------------------------------
-- workflow_enrollments (access via workflow ownership)
-- -----------------------------------------------------------------
CREATE POLICY "workflow_enrollments: owner full access"
  ON public.workflow_enrollments FOR ALL
  USING (
    EXISTS (
      SELECT 1 FROM public.workflows w
      WHERE w.id = workflow_enrollments.workflow_id
        AND w.owner_id = auth.uid()
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.workflows w
      WHERE w.id = workflow_enrollments.workflow_id
        AND w.owner_id = auth.uid()
    )
  );

-- ============================================================
-- NOTES FOR SERVICE ROLE
-- The SUPABASE_SERVICE_ROLE_KEY bypasses RLS automatically.
-- Use it only in server-side webhook / background job contexts.
-- ============================================================
