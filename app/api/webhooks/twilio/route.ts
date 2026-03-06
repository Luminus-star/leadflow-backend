import { NextRequest, NextResponse } from 'next/server';
import { createServerClient } from '@/lib/supabase';
import { validateTwilioSignature, normalizePhone } from '@/lib/twilio';

// Twilio sends form-encoded POST bodies, not JSON.
// This route is intentionally excluded from auth middleware.

export async function OPTIONS() {
  return new NextResponse(null, { status: 204 });
}

export async function POST(request: NextRequest) {
  try {
    // 1. Validate Twilio signature to prevent spoofed requests
    const twilioSignature = request.headers.get('X-Twilio-Signature') ?? '';
    const url = request.url; // must match the URL configured in Twilio console

    // Parse form-encoded body
    const formData = await request.formData();
    const params: Record<string, string> = {};
    formData.forEach((value, key) => {
      params[key] = value.toString();
    });

    const isValid = validateTwilioSignature(twilioSignature, url, params);
    // In development, skip signature validation if TWILIO_AUTH_TOKEN is a placeholder
    const isDev = process.env.NODE_ENV === 'development';
    if (!isValid && !isDev) {
      console.warn('[twilio webhook] Invalid Twilio signature — rejecting request');
      return new NextResponse('Forbidden', { status: 403 });
    }

    const fromRaw    = params['From'] ?? '';
    const bodyText   = params['Body'] ?? '';
    const messageSid = params['MessageSid'] ?? '';

    if (!fromRaw || !bodyText) {
      return twiml(); // Empty TwiML — nothing to process
    }

    // 2. Normalize phone to E.164
    const fromPhone = normalizePhone(fromRaw);

    // 3. Use service role client — no authenticated user context here
    const supabase = createServerClient();

    // 4. Look up contact by phone (across all owners — match any owner)
    const { data: contacts } = await supabase
      .from('contacts')
      .select('id, owner_id, dnd')
      .eq('phone', fromPhone)
      .limit(1);

    const now = new Date().toISOString();
    let contactId: string;
    let ownerId: string;

    if (contacts && contacts.length > 0) {
      // Existing contact
      contactId = contacts[0].id;
      ownerId   = contacts[0].owner_id;
    } else {
      // 4b. Unknown sender — create a placeholder contact
      // We don't know which owner to assign — use a system-level approach:
      // Create the contact without an owner (or attempt to match by Twilio number)
      // For now, we try to find the owner by the Twilio 'To' number
      const toPhone = normalizePhone(params['To'] ?? '');
      const { data: profile } = await supabase
        .from('profiles')
        .select('id')
        .eq('phone_number', toPhone)
        .limit(1)
        .single();

      if (!profile) {
        console.warn(`[twilio webhook] No owner found for To number: ${toPhone}`);
        return twiml();
      }

      ownerId = profile.id;

      const { data: newContact, error: contactInsertError } = await supabase
        .from('contacts')
        .insert({
          owner_id:   ownerId,
          first_name: 'Unknown',
          last_name:  fromPhone,
          phone:      fromPhone,
        })
        .select('id')
        .single();

      if (contactInsertError || !newContact) {
        console.error('[twilio webhook] Failed to create contact:', contactInsertError);
        return twiml();
      }

      contactId = newContact.id;
    }

    // 5. Upsert conversation
    const { data: conv } = await supabase
      .from('conversations')
      .upsert(
        { contact_id: contactId, owner_id: ownerId },
        { onConflict: 'contact_id,owner_id', ignoreDuplicates: false }
      )
      .select('id, unread_count')
      .single();

    if (!conv) {
      console.error('[twilio webhook] Failed to upsert conversation');
      return twiml();
    }

    // 6. Insert inbound message (idempotent via twilio_sid unique constraint)
    const { error: msgError } = await supabase
      .from('messages')
      .upsert(
        {
          conversation_id: conv.id,
          direction:       'inbound',
          body:            bodyText,
          status:          'received',
          twilio_sid:      messageSid,
          sent_at:         now,
        },
        { onConflict: 'twilio_sid', ignoreDuplicates: true }
      );

    if (msgError) {
      console.error('[twilio webhook] Failed to insert message:', msgError);
      return twiml();
    }

    // 7. Increment unread_count and update conversation preview
    await supabase
      .from('conversations')
      .update({
        unread_count:         (conv.unread_count ?? 0) + 1,
        last_message_preview: bodyText.substring(0, 60),
        last_message_at:      now,
      })
      .eq('id', conv.id);

    // 8. Update contact last_activity_at
    await supabase
      .from('contacts')
      .update({ last_activity_at: now })
      .eq('id', contactId);

    console.log(`[twilio webhook] Inbound SMS from ${fromPhone} — SID: ${messageSid}`);

    // Return empty TwiML — no auto-reply
    return twiml();
  } catch (err) {
    console.error('[twilio webhook] Unhandled error:', err);
    return twiml(); // Always return valid TwiML to Twilio
  }
}

/** Return an empty TwiML <Response> with correct content-type */
function twiml(): NextResponse {
  return new NextResponse('<Response></Response>', {
    status: 200,
    headers: { 'Content-Type': 'text/xml' },
  });
}
