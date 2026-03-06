import { NextRequest } from 'next/server';
import { createAuthClient } from '@/lib/supabase';
import { getSessionUser } from '@/lib/auth';
import { EnrollContactSchema } from '@/lib/validators/workflow';
import { created, badRequest, unauthorized, notFound, internalError, preflight } from '@/lib/response';

type Params = { params: { id: string } };

export async function OPTIONS() {
  return preflight();
}

// POST /api/workflows/[id]/enroll
export async function POST(request: NextRequest, { params }: Params) {
  try {
    const user = await getSessionUser(request);
    if (!user) return unauthorized();

    const body = await request.json();
    const parsed = EnrollContactSchema.safeParse(body);
    if (!parsed.success) return badRequest(parsed.error);

    const { contact_id } = parsed.data;
    const supabase = createAuthClient(request);

    // Verify workflow exists and belongs to user
    const { data: workflow, error: wfError } = await supabase
      .from('workflows')
      .select('id, enrolled_count, active_count')
      .eq('id', params.id)
      .eq('owner_id', user.id)
      .single();

    if (wfError || !workflow) return notFound();

    // Verify contact belongs to user
    const { data: contact, error: contactError } = await supabase
      .from('contacts')
      .select('id')
      .eq('id', contact_id)
      .eq('owner_id', user.id)
      .single();

    if (contactError || !contact) return notFound();

    // Upsert enrollment (re-enroll if already exists)
    const { data: enrollment, error: enrollError } = await supabase
      .from('workflow_enrollments')
      .upsert(
        {
          workflow_id:        params.id,
          contact_id,
          status:             'active',
          current_node_index: 0,
          enrolled_at:        new Date().toISOString(),
        },
        { onConflict: 'workflow_id,contact_id' }
      )
      .select()
      .single();

    if (enrollError) return internalError(`POST /api/workflows/${params.id}/enroll`, enrollError);

    // Increment counters on the workflow
    await supabase
      .from('workflows')
      .update({
        enrolled_count: (workflow.enrolled_count ?? 0) + 1,
        active_count:   (workflow.active_count ?? 0) + 1,
      })
      .eq('id', params.id);

    return created(enrollment);
  } catch (err) {
    return internalError(`POST /api/workflows/${params.id}/enroll`, err);
  }
}
