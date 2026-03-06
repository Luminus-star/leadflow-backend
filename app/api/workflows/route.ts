import { NextRequest } from 'next/server';
import { createAuthClient } from '@/lib/supabase';
import { getSessionUser } from '@/lib/auth';
import { CreateWorkflowSchema } from '@/lib/validators/workflow';
import { created, badRequest, unauthorized, internalError, paginated, preflight } from '@/lib/response';

export async function OPTIONS() {
  return preflight();
}

// GET /api/workflows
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
      .from('workflows')
      .select('*', { count: 'exact' })
      .eq('owner_id', user.id)
      .order('created_at', { ascending: false })
      .range(offset, offset + limit - 1);

    if (error) return internalError('GET /api/workflows', error);
    return paginated(data ?? [], count ?? 0, page, limit);
  } catch (err) {
    return internalError('GET /api/workflows', err);
  }
}

// POST /api/workflows
export async function POST(request: NextRequest) {
  try {
    const user = await getSessionUser(request);
    if (!user) return unauthorized();

    const body = await request.json();
    const parsed = CreateWorkflowSchema.safeParse(body);
    if (!parsed.success) return badRequest(parsed.error);

    const input = parsed.data;
    const supabase = createAuthClient(request);

    const { data: workflow, error } = await supabase
      .from('workflows')
      .insert({
        owner_id: user.id,
        name:     input.name,
        status:   input.status ?? 'draft',
        nodes:    input.nodes ?? [],
      })
      .select()
      .single();

    if (error) return internalError('POST /api/workflows insert', error);
    return created(workflow);
  } catch (err) {
    return internalError('POST /api/workflows', err);
  }
}
