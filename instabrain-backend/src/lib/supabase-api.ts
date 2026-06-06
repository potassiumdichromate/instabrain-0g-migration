import { createClient } from "@supabase/supabase-js";

/**
 * Supabase client for API routes called from mobile app (no cookies).
 * Uses anon key — relies on RLS policies for access control.
 *
 * NOTE: this client has NO user JWT attached, so RLS policies that check
 * `auth.uid() = user_id` will filter EVERYTHING out (auth.uid() = null).
 * For routes where the caller has already been authenticated via
 * `getAuthedUser(req)` and we want to read/write the caller's own rows,
 * use `createServiceSupabase()` instead — it bypasses RLS entirely.
 */
export function createApiSupabase() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
  );
}

/**
 * Service-role client for backend routes that have already verified the
 * caller's identity via a Bearer token (getAuthedUser). Bypasses RLS —
 * callers MUST scope queries by the resolved user id themselves.
 */
export function createServiceSupabase() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false, autoRefreshToken: false } }
  );
}
