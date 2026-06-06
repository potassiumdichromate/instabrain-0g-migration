/**
 * GET /api/voice/demo-friend?slug=ray
 *
 * Returns voice_id + active character for an AI friend account.
 * `slug` param is optional — defaults to 'ray' (the founder account).
 *
 * Returns: { voice_id, character_name, character_schema }
 */

import { NextRequest, NextResponse } from 'next/server';
import { getAuthedUser } from '@/lib/voice/auth';
import { createServiceSupabase } from '@/lib/supabase-api';

export const maxDuration = 10;

interface FriendCache {
  voice_id: string | null;
  character_name: string | null;
  character_schema: object | null;
}

// Per-slug in-process cache — friend accounts change rarely.
const cache = new Map<string, FriendCache>();

// Legacy: resolve Ray's UID via DEMO_FRIEND_EMAIL env var (backwards compat).
const DEMO_FRIEND_EMAIL =
  process.env.DEMO_FRIEND_EMAIL ?? 'allcare.rickray@gmail.com';

async function resolveUidBySlug(
  supabase: ReturnType<typeof createServiceSupabase>,
  slug: string,
): Promise<string | null> {
  if (slug === 'ray') {
    // Primary: look up via ai_friends → user_id (avoids hitting auth admin).
    const { data } = await supabase
      .from('ai_friends')
      .select('user_id')
      .eq('slug', 'ray')
      .maybeSingle();
    if (data?.user_id) return data.user_id as string;

    // Fallback: DEMO_FRIEND_EMAIL env var (cold-start before ai_friends was seeded).
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;
    try {
      const res = await fetch(
        `${supabaseUrl}/auth/v1/admin/users?email=${encodeURIComponent(DEMO_FRIEND_EMAIL)}`,
        { headers: { Authorization: `Bearer ${serviceKey}`, apikey: serviceKey } }
      );
      const d = await res.json() as { users?: { id: string }[] };
      return d.users?.[0]?.id ?? null;
    } catch { return null; }
  }

  // Generic slug: look up in ai_friends table.
  const { data } = await supabase
    .from('ai_friends')
    .select('user_id')
    .eq('slug', slug)
    .eq('is_active', true)
    .maybeSingle();
  return (data?.user_id as string) ?? null;
}

export async function GET(req: NextRequest) {
  const user = await getAuthedUser(req);
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const slug = req.nextUrl.searchParams.get('slug') ?? 'ray';

  if (cache.has(slug)) {
    return NextResponse.json(cache.get(slug));
  }

  const supabase = createServiceSupabase();
  const friendUid = await resolveUidBySlug(supabase, slug);

  if (!friendUid) {
    console.warn('[demo-friend] unknown slug:', slug);
    const empty: FriendCache = { voice_id: null, character_name: null, character_schema: null };
    cache.set(slug, empty);
    return NextResponse.json(empty);
  }

  const [usersResult, charResult] = await Promise.all([
    supabase.from('users').select('voice_id').eq('id', friendUid).single(),
    supabase
      .from('mirror_characters')
      .select('name, schema')
      .eq('user_id', friendUid)
      .eq('is_active', true)
      .maybeSingle(),
  ]);

  if (usersResult.error) {
    console.error('[demo-friend] users lookup failed', usersResult.error.message);
    const empty: FriendCache = { voice_id: null, character_name: null, character_schema: null };
    cache.set(slug, empty);
    return NextResponse.json(empty);
  }

  const voiceId: string | null = (usersResult.data as { voice_id: string | null })?.voice_id ?? null;
  const charRow = charResult.data as { name: string; schema: object } | null;

  const result: FriendCache = {
    voice_id: voiceId,
    character_name: charRow?.name ?? null,
    character_schema: charRow?.schema ?? null,
  };
  cache.set(slug, result);
  return NextResponse.json(result);
}
