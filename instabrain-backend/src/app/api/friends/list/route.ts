/**
 * GET /api/friends/list
 *
 * Returns active AI friends for users with show_friends_tab = true.
 * Each friend entry includes enough info for the friends-picker UI:
 *   slug, display_name, tagline, emoji, avatar_color, voice_id
 *
 * voice_id is fetched from public.users so the app can wire TTS immediately.
 */

import { NextRequest, NextResponse } from 'next/server';
import { getAuthedUser } from '@/lib/voice/auth';
import { createServiceSupabase } from '@/lib/supabase-api';

export const maxDuration = 10;

export interface AiFriend {
  slug: string;
  display_name: string;
  tagline: string | null;
  emoji: string;
  avatar_color: string;
  sort_order: number;
  voice_id: string | null;
  avatar_url: string | null;
  character_schema: Record<string, unknown> | null;
}

export async function GET(req: NextRequest) {
  const user = await getAuthedUser(req);
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const supabase = createServiceSupabase();

  // Verify caller has the friends tab enabled.
  const { data: callerRow } = await supabase
    .from('users')
    .select('show_friends_tab')
    .eq('id', user.id)
    .maybeSingle();

  if (!(callerRow as { show_friends_tab?: boolean } | null)?.show_friends_tab) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  // Two-step fetch: ai_friends first, then voice_ids from users.
  // Avoids relying on PostgREST FK-based join (FK may not be in schema cache).
  // voice_id_override lets a friend use a different voice than their user account's clone.
  const { data: friends, error } = await supabase
    .from('ai_friends')
    .select('slug, display_name, tagline, emoji, avatar_color, sort_order, user_id, voice_id_override')
    .eq('is_active', true)
    .order('sort_order');

  if (error) {
    console.error('[friends/list]', error.message);
    return NextResponse.json({ error: 'DB error' }, { status: 500 });
  }

  // Collect unique user_ids and fetch voice_ids in one query.
  const userIds = [...new Set((friends ?? []).map((f) => f.user_id as string).filter(Boolean))];
  const voiceMap = new Map<string, string | null>();
  const avatarUrlMap = new Map<string, string | null>();
  const characterMap = new Map<string, Record<string, unknown> | null>();
  if (userIds.length > 0) {
    const [{ data: userRows }, { data: charRows }] = await Promise.all([
      supabase.from('users').select('id, voice_id, avatar_url').in('id', userIds),
      supabase.from('mirror_characters').select('user_id, schema').eq('is_active', true).in('user_id', userIds),
    ]);
    for (const row of userRows ?? []) {
      voiceMap.set(row.id as string, (row.voice_id as string | null) ?? null);
      avatarUrlMap.set(row.id as string, (row.avatar_url as string | null) ?? null);
    }
    for (const row of charRows ?? []) {
      characterMap.set(row.user_id as string, (row.schema as Record<string, unknown>) ?? null);
    }
  }

  const result: AiFriend[] = (friends ?? []).map((f) => ({
    slug: f.slug as string,
    display_name: f.display_name as string,
    tagline: f.tagline as string | null,
    emoji: (f.emoji as string) ?? '🤖',
    avatar_color: (f.avatar_color as string) ?? '#FF4500',
    sort_order: (f.sort_order as number) ?? 0,
    voice_id: (f.voice_id_override as string | null) ?? voiceMap.get(f.user_id as string) ?? null,
    avatar_url: avatarUrlMap.get(f.user_id as string) ?? null,
    character_schema: characterMap.get(f.user_id as string) ?? null,
  }));

  return NextResponse.json({ friends: result });
}
