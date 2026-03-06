import { User } from '@supabase/supabase-js';
import { createAuthClient } from './supabase';

/**
 * Extracts the Bearer token from the Authorization header and validates it
 * with Supabase Auth.  Returns the User object on success, null otherwise.
 */
export async function getSessionUser(request: Request): Promise<User | null> {
  try {
    const authHeader = request.headers.get('Authorization');
    if (!authHeader?.startsWith('Bearer ')) return null;

    const token = authHeader.slice(7);
    const supabase = createAuthClient(request);
    const { data, error } = await supabase.auth.getUser(token);

    if (error || !data.user) return null;
    return data.user;
  } catch {
    return null;
  }
}

/**
 * Convenience helper — returns the user or throws a Response(401).
 * Use inside route handlers to keep boilerplate minimal.
 */
export async function requireAuth(request: Request): Promise<User> {
  const user = await getSessionUser(request);
  if (!user) {
    throw new Response(JSON.stringify({ error: 'Unauthorized' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    });
  }
  return user;
}
