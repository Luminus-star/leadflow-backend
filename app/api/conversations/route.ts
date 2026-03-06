import { NextRequest } from 'next/server';
import { createAuthClient } from '@/lib/supabase';
import { getSessionUser } from '@/lib/auth';
import { unauthorized, internalError, paginated, preflight } from '@/lib/response';

export async function OPTIONS() {
  return preflight();
}

// GET /api/conversations
// Query params: filter (all | unread), page, limit
export async function GET(request: NextRequest) {
  try {
    const user = await getSessionUser(request);
    if (!user) return unauthorized();

    const supabase = createAuthClient(request);
    const { searchParams } = request.nextUrl;

    const filter = searchParams.get('filter') ?? 'all';
    const page   = Math.max(1, parseInt(searchParams.get('page') ?? '1', 10));
    const limit  = Math.min(100, Math.max(1, parseInt(searchParams.get('limit') ?? '20', 10)));
    const offset = (page - 1) * limit;

    // Join with contacts to pull through display fields
    let query = supabase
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
          tags,
          dnd,
          last_activity_at
        )
        `,
        { count: 'exact' }
      )
      .eq('owner_id', user.id)
      .order('last_message_at', { ascending: false, nullsFirst: false })
      .range(offset, offset + limit - 1);

    if (filter === 'unread') {
      query = query.gt('unread_count', 0);
    }

    const { data, error, count } = await query;
    if (error) return internalError('GET /api/conversations', error);

    // Flatten the nested contacts join into a friendlier shape
    const conversations = (data ?? []).map((conv) => {
      const contact = Array.isArray(conv.contacts) ? conv.contacts[0] : conv.contacts;
      return {
        id:                   conv.id,
        unread_count:         conv.unread_count,
        last_message_preview: conv.last_message_preview,
        last_message_at:      conv.last_message_at,
        created_at:           conv.created_at,
        contact,
      };
    });

    return paginated(conversations, count ?? 0, page, limit);
  } catch (err) {
    return internalError('GET /api/conversations', err);
  }
}
