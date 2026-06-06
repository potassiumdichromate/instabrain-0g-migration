/**
 * GET /api/match/list
 *
 * Returns all voice_matches for the authenticated user (as initiator or target),
 * sorted by created_at descending. Includes basic display fields from profile_cards.
 */

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { getAuthedUser } from '@/lib/voice/auth';

function getServiceClient() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false, autoRefreshToken: false } }
  );
}

export async function GET(req: NextRequest) {
  const user = await getAuthedUser(req);
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const supabase = getServiceClient();

  // Fetch all matches where user is initiator or target
  const { data: matches, error: matchErr } = await supabase
    .from('voice_matches')
    .select(`
      id,
      initiator_id,
      target_id,
      status,
      initiator_sealed_at,
      target_opened_at,
      target_responded_at,
      responder_sealed_at,
      matched_at,
      expires_at,
      created_at
    `)
    .or(`initiator_id.eq.${user.id},target_id.eq.${user.id}`)
    .order('created_at', { ascending: false })
    .limit(100);

  if (matchErr) {
    return NextResponse.json({ error: `Query failed: ${matchErr.message}` }, { status: 500 });
  }

  if (!matches || matches.length === 0) {
    return NextResponse.json({ matches: [] });
  }

  // Collect all counterpart user IDs to fetch their profile cards
  const counterpartIds = matches.map((m) =>
    m.initiator_id === user.id ? m.target_id : m.initiator_id
  );
  const uniqueIds = [...new Set(counterpartIds)];

  const { data: cards } = await supabase
    .from('profile_cards')
    .select('user_id, bio, age, mind_filter, fish_audio_voice_id, voice_intro_url_1')
    .in('user_id', uniqueIds);

  const cardMap = new Map((cards ?? []).map((c) => [c.user_id, c]));

  // Attach counterpart card info to each match
  const enriched = matches.map((m) => {
    const counterpartId = m.initiator_id === user.id ? m.target_id : m.initiator_id;
    const card = cardMap.get(counterpartId) ?? null;
    return {
      ...m,
      role: m.initiator_id === user.id ? 'initiator' : 'target',
      counterpartId,
      counterpartCard: card,
    };
  });

  return NextResponse.json({ matches: enriched });
}
