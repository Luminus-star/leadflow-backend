import { NextRequest } from 'next/server';
import { createAuthClient } from '@/lib/supabase';
import { getSessionUser } from '@/lib/auth';
import { ok, unauthorized, notFound, internalError, preflight } from '@/lib/response';

export async function OPTIONS() {
  return preflight();
}

export async function GET(request: NextRequest) {
  try {
    const user = await getSessionUser(request);
    if (!user) return unauthorized();

    const supabase = createAuthClient(request);
    const { data: profile, error } = await supabase
      .from('profiles')
      .select('*')
      .eq('id', user.id)
      .single();

    if (error || !profile) return notFound();

    return ok({
      id:              user.id,
      email:           user.email,
      full_name:       profile.full_name,
      role:            profile.role,
      phone_number:    profile.phone_number,
      avatar_initials: profile.avatar_initials,
      created_at:      profile.created_at,
    });
  } catch (err) {
    return internalError('GET /api/auth/me', err);
  }
}
