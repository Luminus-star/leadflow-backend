import { NextRequest } from 'next/server';
import { z } from 'zod';
import { createAuthClient } from '@/lib/supabase';
import { ok, badRequest, unauthorized, internalError, preflight } from '@/lib/response';

const LoginSchema = z.object({
  email:    z.string().email('Invalid email address'),
  password: z.string().min(1, 'Password is required'),
});

export async function OPTIONS() {
  return preflight();
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const parsed = LoginSchema.safeParse(body);
    if (!parsed.success) return badRequest(parsed.error);

    const { email, password } = parsed.data;
    const supabase = createAuthClient(request);

    const { data, error } = await supabase.auth.signInWithPassword({ email, password });
    if (error || !data.session || !data.user) {
      return unauthorized();
    }

    // Fetch the user's profile for extra fields
    const { data: profile } = await supabase
      .from('profiles')
      .select('full_name, role, avatar_initials')
      .eq('id', data.user.id)
      .single();

    return ok({
      access_token: data.session.access_token,
      user: {
        id:              data.user.id,
        email:           data.user.email,
        full_name:       profile?.full_name ?? null,
        role:            profile?.role ?? 'agent',
        avatar_initials: profile?.avatar_initials ?? null,
      },
    });
  } catch (err) {
    return internalError('POST /api/auth/login', err);
  }
}
