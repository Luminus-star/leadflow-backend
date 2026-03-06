import { NextRequest } from 'next/server';
import { createAuthClient } from '@/lib/supabase';
import { getSessionUser } from '@/lib/auth';
import { UpdateCampaignSchema } from '@/lib/validators/campaign';
import { ok, badRequest, unauthorized, forbidden, notFound, noContent, internalError, preflight } from '@/lib/response';

type Params = { params: { id: string } };

export async function OPTIONS() {
  return preflight();
}

// GET /api/campaigns/[id]
export async function GET(request: NextRequest, { params }: Params) {
  try {
    const user = await getSessionUser(request);
    if (!user) return unauthorized();

    const supabase = createAuthClient(request);
    const { data: campaign, error } = await supabase
      .from('campaigns')
      .select('*')
      .eq('id', params.id)
      .eq('owner_id', user.id)
      .single();

    if (error || !campaign) return notFound();
    return ok(campaign);
  } catch (err) {
    return internalError(`GET /api/campaigns/${params.id}`, err);
  }
}

// PATCH /api/campaigns/[id]
export async function PATCH(request: NextRequest, { params }: Params) {
  try {
    const user = await getSessionUser(request);
    if (!user) return unauthorized();

    const supabase = createAuthClient(request);

    // Only allow edits to draft campaigns
    const { data: existing, error: fetchError } = await supabase
      .from('campaigns')
      .select('id, status')
      .eq('id', params.id)
      .eq('owner_id', user.id)
      .single();

    if (fetchError || !existing) return notFound();
    if (existing.status !== 'draft') {
      return forbidden('Only draft campaigns can be updated');
    }

    const body = await request.json();
    const parsed = UpdateCampaignSchema.safeParse(body);
    if (!parsed.success) return badRequest(parsed.error);

    const { data: campaign, error } = await supabase
      .from('campaigns')
      .update(parsed.data)
      .eq('id', params.id)
      .eq('owner_id', user.id)
      .select()
      .single();

    if (error) return internalError(`PATCH /api/campaigns/${params.id}`, error);
    return ok(campaign);
  } catch (err) {
    return internalError(`PATCH /api/campaigns/${params.id}`, err);
  }
}

// DELETE /api/campaigns/[id]
export async function DELETE(request: NextRequest, { params }: Params) {
  try {
    const user = await getSessionUser(request);
    if (!user) return unauthorized();

    const supabase = createAuthClient(request);

    const { data: existing, error: fetchError } = await supabase
      .from('campaigns')
      .select('id, status')
      .eq('id', params.id)
      .eq('owner_id', user.id)
      .single();

    if (fetchError || !existing) return notFound();
    if (existing.status !== 'draft') {
      return forbidden('Only draft campaigns can be deleted');
    }

    const { error } = await supabase
      .from('campaigns')
      .delete()
      .eq('id', params.id)
      .eq('owner_id', user.id);

    if (error) return internalError(`DELETE /api/campaigns/${params.id}`, error);
    return noContent();
  } catch (err) {
    return internalError(`DELETE /api/campaigns/${params.id}`, err);
  }
}
