import { NextRequest } from 'next/server';
import { createAuthClient } from '@/lib/supabase';
import { getSessionUser } from '@/lib/auth';
import { CreateCampaignSchema, RecipientFilter } from '@/lib/validators/campaign';
import { created, badRequest, unauthorized, internalError, paginated, preflight } from '@/lib/response';

export async function OPTIONS() {
  return preflight();
}

// GET /api/campaigns
export async function GET(request: NextRequest) {
  try {
    const user = await getSessionUser(request);
    if (!user) return unauthorized();

    const supabase = createAuthClient(request);
    const { searchParams } = request.nextUrl;
    const page  = Math.max(1, parseInt(searchParams.get('page') ?? '1', 10));
    const limit = Math.min(100, Math.max(1, parseInt(searchParams.get('limit') ?? '20', 10)));
    const offset = (page - 1) * limit;

    const { data, error, count } = await supabase
      .from('campaigns')
      .select('*', { count: 'exact' })
      .eq('owner_id', user.id)
      .order('created_at', { ascending: false })
      .range(offset, offset + limit - 1);

    if (error) return internalError('GET /api/campaigns', error);
    return paginated(data ?? [], count ?? 0, page, limit);
  } catch (err) {
    return internalError('GET /api/campaigns', err);
  }
}

// POST /api/campaigns
export async function POST(request: NextRequest) {
  try {
    const user = await getSessionUser(request);
    if (!user) return unauthorized();

    const body = await request.json();
    const parsed = CreateCampaignSchema.safeParse(body);
    if (!parsed.success) return badRequest(parsed.error);

    const input = parsed.data;
    const supabase = createAuthClient(request);

    // Compute recipient_count based on filter
    const recipientCount = await countRecipients(supabase, user.id, input.recipient_filter);

    const { data: campaign, error } = await supabase
      .from('campaigns')
      .insert({
        owner_id:         user.id,
        name:             input.name,
        message_body:     input.message_body,
        status:           'draft',
        recipient_filter: input.recipient_filter ?? {},
        recipient_count:  recipientCount,
        scheduled_at:     input.scheduled_at ?? null,
      })
      .select()
      .single();

    if (error) return internalError('POST /api/campaigns insert', error);
    return created(campaign);
  } catch (err) {
    return internalError('POST /api/campaigns', err);
  }
}

export async function countRecipients(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any,
  ownerId: string,
  filter: RecipientFilter
): Promise<number> {
  let query = supabase
    .from('contacts')
    .select('id', { count: 'exact', head: true })
    .eq('owner_id', ownerId)
    .eq('dnd', false);

  if (filter?.tags?.length) query = query.contains('tags', filter.tags);
  if (filter?.fico_min)    query = query.gte('fico_score', filter.fico_min);
  if (filter?.fico_max)    query = query.lte('fico_score', filter.fico_max);
  if (filter?.loan_type)   query = query.eq('loan_type', filter.loan_type);

  const { count } = await query;
  return count ?? 0;
}
