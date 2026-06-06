/**
 * Bearer-token auth helper for the voice routes.
 *
 * The iOS client sends `Authorization: Bearer ${supabase.session.access_token}`
 * (per the plan §6.1). This helper validates the JWT via the Supabase JS
 * client and returns the authenticated user id, or null if invalid.
 *
 * Existing routes (mind-post, persona/calibrate) trust a `creatorId` field in
 * the JSON body — that's the legacy pattern. Voice routes use Bearer auth
 * because:
 *   1. We're inserting financial-impact rows (cost_usd) under a creator id —
 *      stronger ownership proof matters.
 *   2. RLS on voice_captions also enforces `auth.uid() = creator_id`, so an
 *      anon-key INSERT would silently fail anyway. Validating the JWT here
 *      lets us return a clear 401 instead of a confusing 500.
 */

import { createClient } from '@supabase/supabase-js';

let validator: ReturnType<typeof createClient> | null = null;

function getValidatorClient() {
  if (validator) return validator;
  validator = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { auth: { persistSession: false, autoRefreshToken: false } }
  );
  return validator;
}

export interface AuthedUser {
  id: string;
  email: string | null;
}

/**
 * Extract and validate the bearer token from a request.
 * Returns the authenticated user, or null if missing/invalid.
 */
export async function getAuthedUser(req: Request): Promise<AuthedUser | null> {
  const header = req.headers.get('authorization') ?? req.headers.get('Authorization');
  if (!header || !header.toLowerCase().startsWith('bearer ')) return null;

  const token = header.slice(7).trim();
  if (!token) return null;

  const supabase = getValidatorClient();
  const { data, error } = await supabase.auth.getUser(token);
  if (error || !data?.user) return null;

  return { id: data.user.id, email: data.user.email ?? null };
}
