import twilio from 'twilio';

const accountSid = process.env.TWILIO_ACCOUNT_SID!;
const authToken = process.env.TWILIO_AUTH_TOKEN!;
const fromNumber = process.env.TWILIO_PHONE_NUMBER!;

if (!accountSid || !authToken) {
  console.warn('[twilio] TWILIO_ACCOUNT_SID or TWILIO_AUTH_TOKEN not set — SMS will fail');
}

export const twilioClient = twilio(accountSid, authToken);

/**
 * Send an outbound SMS via Twilio.
 * @returns The Twilio message SID on success.
 * @throws  On Twilio API error — caller should catch and handle.
 */
export async function sendSMS(to: string, body: string): Promise<{ sid: string }> {
  try {
    const message = await twilioClient.messages.create({
      from: fromNumber,
      to,
      body,
    });
    console.log(`[twilio] SMS sent to ${to} — SID: ${message.sid}`);
    return { sid: message.sid };
  } catch (err) {
    console.error(`[twilio] Failed to send SMS to ${to}:`, err);
    throw err;
  }
}

/**
 * Validate an incoming Twilio webhook signature.
 * Protects the /api/webhooks/twilio route from spoofed requests.
 */
export function validateTwilioSignature(
  signature: string,
  url: string,
  params: Record<string, string>
): boolean {
  return twilio.validateRequest(authToken, signature, url, params);
}

/**
 * Normalize a phone number to E.164 format best-effort.
 * Twilio inbound numbers are usually already E.164, but this
 * handles edge cases like local US numbers without country code.
 */
export function normalizePhone(phone: string): string {
  // Strip everything except digits and leading +
  const cleaned = phone.replace(/[^\d+]/g, '');
  if (cleaned.startsWith('+')) return cleaned;
  // US numbers: 10 digits → +1XXXXXXXXXX
  if (cleaned.length === 10) return `+1${cleaned}`;
  // Already has country code without +
  if (cleaned.length === 11 && cleaned.startsWith('1')) return `+${cleaned}`;
  return `+${cleaned}`;
}
