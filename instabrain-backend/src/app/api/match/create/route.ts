/**
 * POST /api/match/create
 *
 * Initiates a Voice Match from the authenticated user (A) toward a target user (B).
 * Creates a voice_matches row with status = 'initiator_recording' and returns the
 * target's AI profile settings so the iOS client can boot the 8-round recording screen.
 *
 * Errors:
 *   401  — no/invalid Bearer token
 *   400  — missing targetUserId or guard failures
 *   404  — target has no profile card
 *   409  — an active match already exists between these users
 *   500  — DB error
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

const ACTIVE_STATUSES = ['initiator_recording', 'pending_review', 'responder_recording', 'pending_final'];

export async function POST(req: NextRequest) {
  const user = await getAuthedUser(req);
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  let targetUserId: string;
  try {
    const body = await req.json();
    targetUserId = body.targetUserId;
  } catch {
    return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
  }

  if (!targetUserId) {
    return NextResponse.json({ error: 'targetUserId is required' }, { status: 400 });
  }
  if (targetUserId === user.id) {
    return NextResponse.json({ error: 'Cannot match with yourself' }, { status: 400 });
  }

  const supabase = getServiceClient();

  // Check target has a profile card (existence check only)
  const { data: targetCard, error: cardErr } = await supabase
    .from('profile_cards')
    .select('user_id, mind_filter')
    .eq('user_id', targetUserId)
    .eq('is_active', true)
    .single();

  if (cardErr || !targetCard) {
    return NextResponse.json({ error: 'Target user has no active profile card' }, { status: 404 });
  }

  // Fetch system_prompt from creator_personas (calibration saves it here)
  // and voice_id from users (voice clone saves it here)
  const [{ data: persona }, { data: targetUser }] = await Promise.all([
    supabase
      .from('creator_personas')
      .select('base_system_prompt')
      .eq('user_id', targetUserId)
      .maybeSingle(),
    supabase
      .from('users')
      .select('voice_id')
      .eq('id', targetUserId)
      .single(),
  ]);

  // Guard: only block if THIS user already has an active forward match toward the same target.
  // The reverse direction (target → this user) is intentionally allowed — per spec, both parties
  // record independently and the "simultaneous" detection happens at seal time.
  const { data: existing } = await supabase
    .from('voice_matches')
    .select('id, status')
    .eq('initiator_id', user.id)
    .eq('target_id', targetUserId)
    .in('status', ACTIVE_STATUSES)
    .limit(1);

  if (existing && existing.length > 0) {
    return NextResponse.json({ error: 'You already have an active match toward this user' }, { status: 409 });
  }

  // Insert the new match
  const { data: newMatch, error: insertErr } = await supabase
    .from('voice_matches')
    .insert({
      initiator_id: user.id,
      target_id: targetUserId,
      status: 'initiator_recording',
    })
    .select('id')
    .single();

  if (insertErr || !newMatch) {
    return NextResponse.json({ error: `Failed to create match: ${insertErr?.message}` }, { status: 500 });
  }

  return NextResponse.json({
    matchId: newMatch.id,
    systemPrompt: persona?.base_system_prompt ?? '',
    mindFilter: targetCard.mind_filter ?? 'custom',
    fishAudioVoiceId: targetUser?.voice_id ?? null,
  });
}
