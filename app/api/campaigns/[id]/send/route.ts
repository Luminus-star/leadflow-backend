import { NextRequest } from 'next/server';
import { createAuthClient, createServerClient } from '@/lib/supabase';
import { getSessionUser } from '@/lib/auth';
import { sendSMS } from '@/lib/twilio';
import { ok, unauthorized, forbidden, notFound, internalError, preflight } from '@/lib/response';

type Params = { params: { id: string } };

type Contact = {
  id: string;
  phone: string;
  first_name: string;
  last_name: string;
  fico_score: number | null;
  loan_type: string | null;
};

/** Replace {{first_name}}, {{last_name}}, {{fico}}, {{loan_type}} tokens */
function interpolate(template: string, contact: Contact): string {
  return template
    .replace(/\{\{first_name\}\}/gi, contact.first_name)
    .replace(/\{\{last_name\}\}/gi, contact.last_name)
    .replace(/\{\{fico\}\}/gi, contact.fico_score?.toString() ?? '')
    .replace(/\{\{loan_type\}\}/gi, contact.loan_type ?? '');
}

export async function OPTIONS() {
  return preflight();
}

// POST /api/campaigns/[id]/send
export async function POST(request: NextRequest, { params }: Params) {
  try {
    const user = await getSessionUser(request);
    if (!user) return unauthorized();

    // Use auth client to verify ownership, service client for batch writes
    const authSupabase = createAuthClient(request);
    const adminSupabase = createServerClient();

    // 1. Fetch and verify the campaign
    const { data: campaign, error: campError } = await authSupabase
      .from('campaigns')
      .select('*')
      .eq('id', params.id)
      .eq('owner_id', user.id)
      .single();

    if (campError || !campaign) return notFound();
    if (!['draft', 'scheduled'].includes(campaign.status)) {
      return forbidden(`Campaign cannot be sent — current status is "${campaign.status}"`);
    }

    // 2. Fetch eligible contacts (exclude DND)
    let contactQuery = adminSupabase
      .from('contacts')
      .select('id, phone, first_name, last_name, fico_score, loan_type')
      .eq('owner_id', user.id)
      .eq('dnd', false);

    const filter = campaign.recipient_filter ?? {};
    if (filter.tags?.length)  contactQuery = contactQuery.contains('tags', filter.tags);
    if (filter.fico_min)      contactQuery = contactQuery.gte('fico_score', filter.fico_min);
    if (filter.fico_max)      contactQuery = contactQuery.lte('fico_score', filter.fico_max);
    if (filter.loan_type)     contactQuery = contactQuery.eq('loan_type', filter.loan_type);

    const { data: contacts, error: contactsError } = await contactQuery;
    if (contactsError) return internalError(`campaigns/${params.id}/send fetch contacts`, contactsError);

    const recipients: Contact[] = contacts ?? [];

    // 3. Mark campaign as sending
    await adminSupabase
      .from('campaigns')
      .update({ status: 'sending', recipient_count: recipients.length })
      .eq('id', params.id);

    // 4. Process in batches of 10
    let sentCount = 0;
    let failedCount = 0;
    const now = new Date().toISOString();

    const BATCH_SIZE = 10;
    for (let i = 0; i < recipients.length; i += BATCH_SIZE) {
      const batch = recipients.slice(i, i + BATCH_SIZE);

      const results = await Promise.allSettled(
        batch.map(async (contact) => {
          const messageBody = interpolate(campaign.message_body, contact);

          // Send SMS
          let twilioSid: string | null = null;
          let msgStatus = 'failed';
          try {
            const result = await sendSMS(contact.phone, messageBody);
            twilioSid = result.sid;
            msgStatus = 'sent';
          } catch (smsErr) {
            console.error(`[campaign send] SMS failed for contact ${contact.id}:`, smsErr);
          }

          // Upsert conversation
          const { data: conv } = await adminSupabase
            .from('conversations')
            .upsert(
              { contact_id: contact.id, owner_id: user.id },
              { onConflict: 'contact_id,owner_id', ignoreDuplicates: false }
            )
            .select('id')
            .single();

          const conversationId = conv?.id;

          // Insert message record
          let messageId: string | null = null;
          if (conversationId) {
            const { data: msg } = await adminSupabase
              .from('messages')
              .insert({
                conversation_id: conversationId,
                direction:       'outbound',
                body:            messageBody,
                status:          msgStatus,
                twilio_sid:      twilioSid,
                sent_at:         now,
              })
              .select('id')
              .single();
            messageId = msg?.id ?? null;

            // Update conversation preview
            await adminSupabase
              .from('conversations')
              .update({
                last_message_preview: messageBody.substring(0, 60),
                last_message_at:      now,
              })
              .eq('id', conversationId);
          }

          // Upsert campaign_recipients
          await adminSupabase
            .from('campaign_recipients')
            .upsert(
              {
                campaign_id: params.id,
                contact_id:  contact.id,
                message_id:  messageId,
                status:      msgStatus === 'sent' ? 'sent' : 'failed',
              },
              { onConflict: 'campaign_id,contact_id' }
            );

          // Update contact activity
          await adminSupabase
            .from('contacts')
            .update({ last_activity_at: now })
            .eq('id', contact.id);

          return msgStatus;
        })
      );

      results.forEach((result) => {
        if (result.status === 'fulfilled' && result.value === 'sent') {
          sentCount++;
        } else {
          failedCount++;
        }
      });
    }

    // 5. Mark campaign as sent
    await adminSupabase
      .from('campaigns')
      .update({ status: 'sent', sent_count: sentCount, sent_at: now })
      .eq('id', params.id);

    return ok({ sent: sentCount, failed: failedCount });
  } catch (err) {
    return internalError(`POST /api/campaigns/${params.id}/send`, err);
  }
}
