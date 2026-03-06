import { NextRequest } from 'next/server';
import { createAuthClient } from '@/lib/supabase';
import { getSessionUser } from '@/lib/auth';
import { UpdateWorkflowSchema } from '@/lib/validators/workflow';
import { ok, badRequest, unauthorized, notFound, noContent, internalError, preflight } from '@/lib/response';

type Params = { params: { id: string } };

export async function OPTIONS() {
  return preflight();
}

// GET /api/workflows/[id]
export async function GET(request: NextRequest, { params }: Params) {
  try {
    const user = await getSessionUser(request);
    if (!user) return unauthorized();

    const supabase = createAuthClient(request);
    const { data: workflow, error } = await supabase
      .from('workflows')
      .select('*')
      .eq('id', params.id)
      .eq('owner_id', user.id)
      .single();

    if (error || !workflow) return notFound();
    return ok(workflow);
  } catch (err) {
    return internalError(`GET /api/workflows/${params.id}`, err);
  }
}

// PATCH /api/workflows/[id]
export async function PATCH(request: NextRequest, { params }: Params) {
  try {
    const user = await getSessionUser(request);
    if (!user) return unauthorized();

    const body = await request.json();
    const parsed = UpdateWorkflowSchema.safeParse(body);
    if (!parsed.success) return badRequest(parsed.error);

    const supabase = createAuthClient(request);
    const { data: workflow, error } = await supabase
      .from('workflows')
      .update({ ...parsed.data, updated_at: new Date().toISOString() })
      .eq('id', params.id)
      .eq('owner_id', user.id)
      .select()
      .single();

    if (error || !workflow) {
      if (error?.code === 'PGRST116') return notFound();
      return internalError(`PATCH /api/workflows/${params.id}`, error);
    }

    return ok(workflow);
  } catch (err) {
    return internalError(`PATCH /api/workflows/${params.id}`, err);
  }
}

// DELETE /api/workflows/[id]
export async function DELETE(request: NextRequest, { params }: Params) {
  try {
    const user = await getSessionUser(request);
    if (!user) return unauthorized();

    const supabase = createAuthClient(request);
    const { error } = await supabase
      .from('workflows')
      .delete()
      .eq('id', params.id)
      .eq('owner_id', user.id);

    if (error) {
      if (error.code === 'PGRST116') return notFound();
      return internalError(`DELETE /api/workflows/${params.id}`, error);
    }

    return noContent();
  } catch (err) {
    return internalError(`DELETE /api/workflows/${params.id}`, err);
  }
}
