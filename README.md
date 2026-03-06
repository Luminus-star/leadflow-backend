# LeadFlow CRM — Backend

Production-ready Next.js 14 backend for the LeadFlow mortgage lead management platform.
Runs on **Vercel** (serverless) with **Supabase** (PostgreSQL + Auth + RLS) and **Twilio** (SMS).

---

## Table of Contents

1. [Prerequisites](#1-prerequisites)
2. [Supabase Setup](#2-supabase-setup)
3. [Twilio Setup](#3-twilio-setup)
4. [Environment Variables](#4-environment-variables)
5. [Local Development](#5-local-development)
6. [Deploy to Vercel](#6-deploy-to-vercel)
7. [Connecting the React Frontend](#7-connecting-the-react-frontend)
8. [API Reference](#8-api-reference)

---

## 1. Prerequisites

- Node.js 18+
- A [Supabase](https://supabase.com) account (free tier works)
- A [Twilio](https://twilio.com) account with a phone number
- A [Vercel](https://vercel.com) account

---

## 2. Supabase Setup

### 2a. Create a new project

1. Go to [app.supabase.com](https://app.supabase.com) → **New project**
2. Choose a region close to your users
3. Save your **database password** securely

### 2b. Run the migration

1. In the Supabase dashboard go to **SQL Editor**
2. Paste the contents of `supabase/migrations/001_initial_schema.sql`
3. Click **Run**

This creates all tables, indexes, RLS policies, and the trigger that auto-creates a
`profiles` row when a user signs up.

### 2c. Get your API keys

Go to **Settings → API**:

| Key | Where to find it |
|-----|------------------|
| `NEXT_PUBLIC_SUPABASE_URL` | Project URL (e.g. `https://xyz.supabase.co`) |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | `anon` / `public` key |
| `SUPABASE_SERVICE_ROLE_KEY` | `service_role` key — **keep secret** |

### 2d. Create your first user

In the Supabase dashboard → **Authentication → Users → Invite user** (or use the signup flow
from your frontend). The database trigger will auto-populate a `profiles` row.

---

## 3. Twilio Setup

### 3a. Get credentials

1. Log in to [console.twilio.com](https://console.twilio.com)
2. From the dashboard copy:
   - **Account SID** → `TWILIO_ACCOUNT_SID`
   - **Auth Token** → `TWILIO_AUTH_TOKEN`

### 3b. Get / buy a phone number

Go to **Phone Numbers → Manage → Buy a number** and purchase an SMS-capable number.
Copy it in E.164 format (e.g. `+15125550100`) → `TWILIO_PHONE_NUMBER`.

Each loan officer's profile stores their assigned Twilio number in `profiles.phone_number`.
Inbound SMS matching is done by comparing the Twilio `To` field against `profiles.phone_number`.

### 3c. Configure the inbound webhook

1. In Twilio go to **Phone Numbers → Manage → Active numbers**
2. Click your number → under **Messaging** set:
   - **A message comes in** → Webhook → `https://your-vercel-domain.vercel.app/api/webhooks/twilio`
   - Method: **HTTP POST**
3. Save

> **Local testing:** Use [ngrok](https://ngrok.com) to expose your local dev server and set
> the webhook URL to `https://<your-ngrok-id>.ngrok.io/api/webhooks/twilio`.
> Note: signature validation is skipped in `NODE_ENV=development`.

---

## 4. Environment Variables

Copy `.env.local.example` to `.env.local` and fill in all values:

```bash
cp .env.local.example .env.local
```

| Variable | Description |
|----------|-------------|
| `NEXT_PUBLIC_SUPABASE_URL` | Your Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Supabase anonymous/public key |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase service role key — **never expose client-side** |
| `TWILIO_ACCOUNT_SID` | Twilio account SID |
| `TWILIO_AUTH_TOKEN` | Twilio auth token — **never expose client-side** |
| `TWILIO_PHONE_NUMBER` | Your Twilio number in E.164 format (`+15125550100`) |
| `NEXTAUTH_SECRET` | Random string, generate with `openssl rand -base64 32` |

---

## 5. Local Development

```bash
# Install dependencies
npm install

# Start dev server (runs on http://localhost:3000)
npm run dev

# Type-check without building
npm run type-check
```

---

## 6. Deploy to Vercel

### Option A — Vercel CLI

```bash
npm install -g vercel

# First deploy (creates project)
vercel deploy

# Production deploy
vercel deploy --prod
```

### Option B — GitHub integration

1. Push this repo to GitHub
2. In [vercel.com](https://vercel.com) → **New Project** → import from GitHub
3. Vercel auto-detects Next.js — no build config needed
4. Add all environment variables in **Project Settings → Environment Variables**
5. Deploy

### Post-deploy

After deploying, update your Twilio webhook URL to your Vercel production domain:
`https://your-app.vercel.app/api/webhooks/twilio`

---

## 7. Connecting the React Frontend

### 7a. Base URL configuration

In your React app create a config file:

```typescript
// src/config/api.ts
export const API_BASE_URL =
  process.env.REACT_APP_API_URL ?? 'https://your-app.vercel.app';
```

### 7b. Auth token storage

After login, store the JWT in `localStorage`:

```typescript
// src/lib/api.ts
const TOKEN_KEY = 'leadflow_token';

export function setToken(token: string) {
  localStorage.setItem(TOKEN_KEY, token);
}

export function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function clearToken() {
  localStorage.removeItem(TOKEN_KEY);
}
```

### 7c. API client helper

```typescript
// src/lib/api.ts (continued)
import { API_BASE_URL, getToken } from './config';

export async function apiFetch<T>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const token = getToken();
  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...options.headers,
    },
  });

  if (!response.ok) {
    const error = await response.json().catch(() => ({ error: 'Unknown error' }));
    throw new Error(error.error ?? `HTTP ${response.status}`);
  }

  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}
```

### 7d. Example usage in React components

```typescript
// Login
const login = async (email: string, password: string) => {
  const data = await apiFetch<{ access_token: string; user: User }>('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  });
  setToken(data.access_token);
  return data.user;
};

// Fetch contacts with pagination
const getContacts = (page = 1, search = '') =>
  apiFetch<{ data: Contact[]; total: number; page: number; limit: number; has_more: boolean }>(
    `/api/contacts?page=${page}&search=${encodeURIComponent(search)}`
  );

// Create a contact
const createContact = (contact: CreateContactInput) =>
  apiFetch<Contact>('/api/contacts', {
    method: 'POST',
    body: JSON.stringify(contact),
  });

// Send a message
const sendMessage = (conversationId: string, body: string) =>
  apiFetch<Message>(`/api/conversations/${conversationId}/messages`, {
    method: 'POST',
    body: JSON.stringify({ body }),
  });

// Dashboard stats
const getDashboardStats = () => apiFetch<DashboardStats>('/api/dashboard/stats');
```

---

## 8. API Reference

All protected endpoints require the header:
```
Authorization: Bearer <access_token>
```

### Authentication

| Method | Path | Description |
|--------|------|-------------|
| `POST` | `/api/auth/login` | Sign in — returns `access_token` + user profile |
| `GET`  | `/api/auth/me` | Get current user profile |
| `POST` | `/api/auth/logout` | Sign out |

### Contacts

| Method | Path | Description |
|--------|------|-------------|
| `GET`    | `/api/contacts` | List contacts (paginated, filterable) |
| `POST`   | `/api/contacts` | Create a contact + auto-create conversation |
| `GET`    | `/api/contacts/:id` | Get single contact with conversation summary |
| `PATCH`  | `/api/contacts/:id` | Partial update |
| `DELETE` | `/api/contacts/:id` | Hard delete |

**GET query params:** `search`, `tags` (comma-separated), `dnd`, `fico_min`, `fico_max`, `page`, `limit`

### Conversations

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/conversations` | List conversations ordered by last message |
| `GET` | `/api/conversations/:id` | Get conversation + contact details |
| `GET` | `/api/conversations/:id/messages` | List messages (marks as read) |
| `POST` | `/api/conversations/:id/messages` | Send SMS |

### Campaigns

| Method | Path | Description |
|--------|------|-------------|
| `GET`    | `/api/campaigns` | List campaigns |
| `POST`   | `/api/campaigns` | Create campaign (draft) |
| `GET`    | `/api/campaigns/:id` | Get campaign details |
| `PATCH`  | `/api/campaigns/:id` | Update draft campaign |
| `DELETE` | `/api/campaigns/:id` | Delete draft campaign |
| `POST`   | `/api/campaigns/:id/send` | Trigger blast → returns `{ sent, failed }` |

### Workflows

| Method | Path | Description |
|--------|------|-------------|
| `GET`    | `/api/workflows` | List workflows |
| `POST`   | `/api/workflows` | Create workflow |
| `GET`    | `/api/workflows/:id` | Get workflow details |
| `PATCH`  | `/api/workflows/:id` | Update workflow |
| `DELETE` | `/api/workflows/:id` | Delete workflow |
| `POST`   | `/api/workflows/:id/enroll` | Enroll a contact |

### Webhooks

| Method | Path | Description |
|--------|------|-------------|
| `POST` | `/api/webhooks/twilio` | Receive inbound SMS from Twilio |

### Dashboard

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/dashboard/stats` | Get summary metrics |

---

## Architecture Notes

- **RLS enforcement:** Every route uses `createAuthClient(request)` which passes the user's
  JWT to Supabase. PostgreSQL RLS policies ensure users only see their own data.
- **Service role:** Only `POST /api/webhooks/twilio` and `POST /api/campaigns/:id/send` use
  `createServerClient()` (service role). This bypasses RLS for batch operations.
- **Phone storage:** Phones are stored in E.164 format internally and normalized on write.
- **Twilio signature validation:** The webhook validates `X-Twilio-Signature` in production.
  Validation is bypassed in `NODE_ENV=development` for easier local testing.
- **CORS:** All `/api/*` routes return `Access-Control-Allow-Origin: *` headers. Tighten this
  to your frontend domain in production via `next.config.js`.
