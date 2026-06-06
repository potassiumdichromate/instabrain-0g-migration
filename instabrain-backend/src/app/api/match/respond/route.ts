/**
 * POST /api/match/respond
 *
 * B's decision after reviewing A's 8 rounds.
 *
 * decision = 'yes':
 *   - status → 'responder_recording', target_responded_at = NOW()
 *   - Returns A's profile card so B can record 8 rounds against A's AI
 *
 * decision = 'no':
 *   - status → 'closed_no_match'
 */

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { getAuthedUser } from '@/lib/voice/auth';
import { sendPushToUser, NOTIF_A_B_RESPONDED, NOTIF_CLOSED } from '@/lib/notifications';

function getServiceClient() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false, autoRefreshToken: false } }
  );
}

export async function POST(req: NextRequest) {
  const user = await getAuthedUser(req);
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  let matchId: string, decision: 'yes' | 'no';
  try {
    const body = await req.json();
    matchId = body.matchId;
    decision = body.decision;
  } catch {
    return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
  }

  if (!matchId || !['yes', 'no'].includes(decision)) {
    return NextResponse.json({ error: 'matchId and decision ("yes"|"no") are required' }, { status: 400 });
  }

  const supabase = getServiceClient();

  // Fetch match + validate B is the target
  const { data: match, error: matchErr } = await supabase
    .from('voice_matches')
    .select('id, initiator_id, target_id, status')
    .eq('id', matchId)
    .single();

  if (matchErr || !match) return NextResponse.json({ error: 'Match not found' }, { status: 404 });
  if (match.target_id !== user.id) {
    return NextResponse.json({ error: 'Only the target can respond to a match' }, { status: 403 });
  }
  if (match.status !== 'pending_review') {
    return NextResponse.json({ error: 'Match is not in pending_review state' }, { status: 400 });
  }

  if (decision === 'no') {
    const { error: updateErr } = await supabase
      .from('voice_matches')
      .update({ status: 'closed_no_match' })
      .eq('id', matchId);

    if (updateErr) {
      return NextResponse.json({ error: `Update failed: ${updateErr.message}` }, { status: 500 });
    }
    // Notify A that this journey ended
    sendPushToUser(match.initiator_id, { ...NOTIF_CLOSED, data: { matchId } });
    return NextResponse.json({ success: true, status: 'closed_no_match' });
  }

  // decision === 'yes'
  const now = new Date().toISOString();
  const { error: updateErr } = await supabase
    .from('voice_matches')
    .update({ status: 'responder_recording', target_responded_at: now })
    .eq('id', matchId);

  if (updateErr) {
    return NextResponse.json({ error: `Update failed: ${updateErr.message}` }, { status: 500 });
  }

  // Return A's profile card so B can record against A's AI
  const { data: initiatorCard, error: cardErr } = await supabase
    .from('profile_cards')
    .select('system_prompt, mind_filter, fish_audio_voice_id')
    .eq('user_id', match.initiator_id)
    .single();

  if (cardErr || !initiatorCard) {
    return NextResponse.json({ error: "Initiator's profile card not found" }, { status: 404 });
  }

  // Notify A that B wants to respond
  sendPushToUser(match.initiator_id, { ...NOTIF_A_B_RESPONDED, data: { matchId } });

  return NextResponse.json({
    success: true,
    status: 'responder_recording',
    systemPrompt: initiatorCard.system_prompt,
    mindFilter: initiatorCard.mind_filter,
    fishAudioVoiceId: initiatorCard.fish_audio_voice_id ?? null,
  });
}
