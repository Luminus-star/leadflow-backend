import { NextRequest } from 'next/server';
import { createAuthClient } from '@/lib/supabase';
import { getSessionUser } from '@/lib/auth';
import { UpdateContactSchema } from '@/lib/validators/contact';
import { ok, badRequest, unauthorized, notFound, noContent, internalError, preflight } from '@/lib/response';
import { normalizePhone } from '@/lib/twilio';

type Params = { params: { id: string } };

export async function OPTIONS() {
  return preflight();
}

// GET /api/contacts/[id]
export async function GET(request: NextRequest, { params }: Params) {
  try {
    const user = await getSessionUser(request);
    if (!user) return unauthorized();

    const supabase = createAuthClient(request);

    const { data: contact, error } = await supabase
      .from('contacts')
      .select('*')
      .eq('id', params.id)
      .eq('owner_id', user.id)
      .single();

    if (error || !contact) return notFound();

    // Also fetch the conversation summary
    const { data: conversation } = await supabase
      .from('conversations')
      .select('id, unread_count, last_message_preview, last_message_at')
      .eq('contact_id', params.id)
      .eq('owner_id', user.id)
      .single();

    return ok({ ...contact, conversation: conversation ?? null });
  } catch (err) {
    return internalError(`GET /api/contacts/${params.id}`, err);
  }
}

// PATCH /api/contacts/[id]
export async function PATCH(request: NextRequest, { params }: Params) {
  try {
    const user = await getSessionUser(request);
    if (!user) return unauthorized();

    const body = await request.json();
    const parsed = UpdateContactSchema.safeParse(body);
    if (!parsed.success) return badRequest(parsed.error);

    const input = parsed.data;
    const updateData: Record<string, unknown> = { ...input };

    if (input.phone) updateData.phone = normalizePhone(input.phone);
    updateData.updated_at = new Date().toISOString();

    const supabase = createAuthClient(request);

    const { data: contact, error } = await supabase
      .from('contacts')
      .update(updateData)
      .eq('id', params.id)
      .eq('owner_id', user.id)
      .select()
      .single();

    if (error || !contact) {
      if (error?.code === 'PGRST116') return notFound();
      return internalError(`PATCH /api/contacts/${params.id}`, error);
    }

    return ok(contact);
  } catch (err) {
    return internalError(`PATCH /api/contacts/${params.id}`, err);
  }
}

// DELETE /api/contacts/[id]
export async function DELETE(request: NextRequest, { params }: Params) {
  try {
    const user = await getSessionUser(request);
    if (!user) return unauthorized();

    const supabase = createAuthClient(request);

    const { error } = await supabase
      .from('contacts')
      .delete()
      .eq('id', params.id)
      .eq('owner_id', user.id);

    if (error) {
      if (error.code === 'PGRST116') return notFound();
      return internalError(`DELETE /api/contacts/${params.id}`, error);
    }

    return noContent();
  } catch (err) {
    return internalError(`DELETE /api/contacts/${params.id}`, err);
  }
}
