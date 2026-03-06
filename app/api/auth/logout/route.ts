import { NextRequest } from 'next/server';
import { createAuthClient } from '@/lib/supabase';
import { ok, internalError, preflight } from '@/lib/response';

export async function OPTIONS() {
  return preflight();
}

export async function POST(request: NextRequest) {
  try {
    const supabase = createAuthClient(request);
    await supabase.auth.signOut();
    return ok({ success: true });
  } catch (err) {
    return internalError('POST /api/auth/logout', err);
  }
}
