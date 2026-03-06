import { NextRequest } from 'next/server';
import { createAuthClient } from '@/lib/supabase';
import { getSessionUser } from '@/lib/auth';
import { ok, unauthorized, notFound, internalError, preflight } from '@/lib/response';

type Params = { params: { id: string } };

export async function OPTIONS() {
  return preflight();
}

// GET /api/conversations/[id]
export async function GET(request: NextRequest, { params }: Params) {
  try {
    const user = await getSessionUser(request);
    if (!user) return unauthorized();

    const supabase = createAuthClient(request);

    const { data, error } = await supabase
      .from('conversations')
      .select(
        `
        id,
        unread_count,
        last_message_preview,
        last_message_at,
        created_at,
        contacts (
          id,
          first_name,
          last_name,
          phone,
          email,
          fico_score,
          loan_type,
          loan_balance,
          tags,
          dnd,
          last_activity_at,
          created_at
        )
        `
      )
      .eq('id', params.id)
      .eq('owner_id', user.id)
      .single();

    if (error || !data) return notFound();

    const contact = Array.isArray(data.contacts) ? data.contacts[0] : data.contacts;
    return ok({ ...data, contacts: undefined, contact });
  } catch (err) {
    return internalError(`GET /api/conversations/${params.id}`, err);
  }
}
