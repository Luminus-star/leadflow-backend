import { NextRequest } from 'next/server';
import { createAuthClient } from '@/lib/supabase';
import { getSessionUser } from '@/lib/auth';
import { sendSMS } from '@/lib/twilio';
import { SendMessageSchema } from '@/lib/validators/message';
import {
  created,
  badRequest,
  unauthorized,
  forbidden,
  notFound,
  internalError,
  paginated,
  preflight,
} from '@/lib/response';

type Params = { params: { id: string } };

export async function OPTIONS() {
  return preflight();
}

// GET /api/conversations/[id]/messages
// Returns messages ordered ASC and resets unread_count to 0
export async function GET(request: NextRequest, { params }: Params) {
  try {
    const user = await getSessionUser(request);
    if (!user) return unauthorized();

    const supabase = createAuthClient(request);
    const { searchParams } = request.nextUrl;

    const page  = Math.max(1, parseInt(searchParams.get('page') ?? '1', 10));
    const limit = Math.min(200, Math.max(1, parseInt(searchParams.get('limit') ?? '50', 10)));
    const offset = (page - 1) * limit;

    // Verify conversation ownership
    const { data: conv, error: convError } = await supabase
      .from('conversations')
      .select('id')
      .eq('id', params.id)
      .eq('owner_id', user.id)
      .single();

    if (convError || !conv) return notFound();

    const { data: messages, error, count } = await supabase
      .from('messages')
      .select('*', { count: 'exact' })
      .eq('conversation_id', params.id)
      .order('sent_at', { ascending: true })
      .range(offset, offset + limit - 1);

    if (error) return internalError(`GET /api/conversations/${params.id}/messages`, error);

    // Mark conversation as read
    await supabase
      .from('conversations')
      .update({ unread_count: 0 })
      .eq('id', params.id)
      .eq('owner_id', user.id);

    return paginated(messages ?? [], count ?? 0, page, limit);
  } catch (err) {
    return internalError(`GET /api/conversations/${params.id}/messages`, err);
  }
}

// POST /api/conversations/[id]/messages
// Send an outbound SMS
export async function POST(request: NextRequest, { params }: Params) {
  try {
    const user = await getSessionUser(request);
    if (!user) return unauthorized();

    const body = await request.json();
    const parsed = SendMessageSchema.safeParse(body);
    if (!parsed.success) return badRequest(parsed.error);

    const supabase = createAuthClient(request);

    // Fetch conversation + contact (verify ownership and get phone)
    const { data: conv, error: convError } = await supabase
      .from('conversations')
      .select(
        `
        id,
        contacts (
          id,
          phone,
          dnd
        )
        `
      )
      .eq('id', params.id)
      .eq('owner_id', user.id)
      .single();

    if (convError || !conv) return notFound();

    const contact = Array.isArray(conv.contacts) ? conv.contacts[0] : conv.contacts;
    if (!contact) return notFound();

    if (contact.dnd) {
      return forbidden('Contact has DND enabled');
    }

    // Send via Twilio
    let twilioSid: string | null = null;
    try {
      const result = await sendSMS(contact.phone, parsed.data.body);
      twilioSid = result.sid;
    } catch (smsErr) {
      console.error('[sendSMS] Twilio error:', smsErr);
      // Continue — still log the message with status 'failed'
    }

    const messageStatus = twilioSid ? 'sent' : 'failed';
    const preview = parsed.data.body.substring(0, 60);
    const now = new Date().toISOString();

    // Persist message
    const { data: message, error: msgError } = await supabase
      .from('messages')
      .insert({
        conversation_id: params.id,
        direction:       'outbound',
        body:            parsed.data.body,
        status:          messageStatus,
        twilio_sid:      twilioSid,
        sent_at:         now,
      })
      .select()
      .single();

    if (msgError) return internalError(`POST /api/conversations/${params.id}/messages insert`, msgError);

    // Update conversation preview
    await supabase
      .from('conversations')
      .update({ last_message_preview: preview, last_message_at: now })
      .eq('id', params.id);

    // Update contact activity timestamp
    await supabase
      .from('contacts')
      .update({ last_activity_at: now })
      .eq('id', contact.id);

    return created(message);
  } catch (err) {
    return internalError(`POST /api/conversations/${params.id}/messages`, err);
  }
}
