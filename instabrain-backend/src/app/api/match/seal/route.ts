/**
 * POST /api/match/seal
 *
 * Called after a speaker finishes all 8 rounds to seal their side of the match.
 *
 * Initiator (A) sealing:
 *   - Validates 8 voice_rounds exist for this speaker
 *   - Sets initiator_sealed_at + sealed_at = NOW(), expires_at = NOW() + 7 days
 *   - Moves status → 'pending_review'
 *   - Simultaneous check: if B already has an active/sealed row toward A,
 *     and b_match.created_at < sealedAt → mark is_simultaneous=true on both rows.
 *     Sub-scenario 2 (B already sealed): status → 'matched' immediately.
 *
 * Responder (B) sealing:
 *   - Validates 8 voice_rounds exist for this speaker
 *   - Sets responder_sealed_at = NOW()
 *   - Moves status → 'pending_final'
 *   - Simultaneous check: if A's forward row has is_simultaneous=true and sealed_at set
 *     → Sub-scenario 1 completes: status → 'matched' for both rows.
 */

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { getAuthedUser } from '@/lib/voice/auth';
import {
  sendPushToUser,
  sendPushToUsers,
  NOTIF_B_NEW_VOICE,
  NOTIF_A_B_SEALED,
  NOTIF_MATCHED,
} from '@/lib/notifications';

const SIMULTANEOUS_NOTIF = {
  title: '你們找到了彼此 ✨',
  body: '在彼此不知情的情況下，你們悄悄探索了對方的聲音。命運有時就是這樣。',
  sound: 'default' as const,
};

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

  let matchId: string;
  try {
    const body = await req.json();
    matchId = body.matchId;
  } catch {
    return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
  }

  if (!matchId) return NextResponse.json({ error: 'matchId is required' }, { status: 400 });

  const supabase = getServiceClient();

  // Fetch match
  const { data: match, error: matchErr } = await supabase
    .from('voice_matches')
    .select('id, initiator_id, target_id, status')
    .eq('id', matchId)
    .single();

  if (matchErr || !match) return NextResponse.json({ error: 'Match not found' }, { status: 404 });
  if (match.initiator_id !== user.id && match.target_id !== user.id) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const isInitiator = user.id === match.initiator_id;
  const partnerId = isInitiator ? match.target_id : match.initiator_id;

  if (isInitiator && match.status !== 'initiator_recording') {
    return NextResponse.json({ error: 'Match is not in initiator_recording state' }, { status: 400 });
  }
  if (!isInitiator && match.status !== 'responder_recording') {
    return NextResponse.json({ error: 'Match is not in responder_recording state' }, { status: 400 });
  }

  // Verify all 8 rounds are present for this speaker
  const { count, error: countErr } = await supabase
    .from('voice_rounds')
    .select('id', { count: 'exact', head: true })
    .eq('match_id', matchId)
    .eq('speaker_id', user.id);

  if (countErr) {
    return NextResponse.json({ error: `Round count check failed: ${countErr.message}` }, { status: 500 });
  }
  if ((count ?? 0) < 8) {
    return NextResponse.json({ error: `Only ${count ?? 0} of 8 rounds are complete` }, { status: 400 });
  }

  const sealedAt = new Date();
  const sealedAtIso = sealedAt.toISOString();

  // ── Initiator (A) sealing ────────────────────────────────────────────────
  if (isInitiator) {
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();

    const { error: updateErr } = await supabase
      .from('voice_matches')
      .update({
        initiator_sealed_at: sealedAtIso,
        sealed_at: sealedAtIso,
        expires_at: expiresAt,
        status: 'pending_review',
      })
      .eq('id', matchId);

    if (updateErr) {
      return NextResponse.json({ error: `Status update failed: ${updateErr.message}` }, { status: 500 });
    }

    // ── Simultaneous detection: check if B→A row exists with created_at < sealedAt ──
    const { data: reverseMatch } = await supabase
      .from('voice_matches')
      .select('id, status, created_at, sealed_at, responder_sealed_at')
      .eq('initiator_id', partnerId)   // B→A direction
      .eq('target_id', user.id)
      .maybeSingle();

    if (reverseMatch && new Date(reverseMatch.created_at) < sealedAt) {
      // Definition A met: B started their match before A sealed
      await supabase.from('voice_matches')
        .update({ is_simultaneous: true })
        .in('id', [matchId, reverseMatch.id]);

      // Sub-scenario 2: B already sealed their rounds (has responder_sealed_at or sealed_at)
      if (reverseMatch.sealed_at || reverseMatch.responder_sealed_at) {
        await supabase.from('voice_matches')
          .update({ status: 'matched' })
          .in('id', [matchId, reverseMatch.id]);

        // Notify both — simultaneous match
        sendPushToUsers([user.id, partnerId], {
          ...SIMULTANEOUS_NOTIF,
          data: { matchId, reverseMatchId: reverseMatch.id, screen: 'simultaneous-reveal', simultaneous: true },
        });

        return NextResponse.json({
          success: true,
          status: 'matched',
          simultaneous: true,
          reverseMatchId: reverseMatch.id,
        });
      }

      // Sub-scenario 1: B is still in progress — don't notify B, wait for B's seal
      return NextResponse.json({
        success: true,
        status: 'pending_review',
        simultaneous_pending: true,
      });
    }

    // Normal path: notify B (silent push)
    sendPushToUser(partnerId, {
      ...NOTIF_B_NEW_VOICE,
      data: { matchId, screen: 'review' },
    });

    return NextResponse.json({ success: true, status: 'pending_review', simultaneous: false });
  }

  // ── Responder (B) sealing ─────────────────────────────────────────────────
  const { error: updateErr } = await supabase
    .from('voice_matches')
    .update({
      responder_sealed_at: sealedAtIso,
      sealed_at: sealedAtIso,
      status: 'pending_final',
    })
    .eq('id', matchId);

  if (updateErr) {
    return NextResponse.json({ error: `Status update failed: ${updateErr.message}` }, { status: 500 });
  }

  // ── Sub-scenario 1 completion: check if A's forward row is simultaneous + sealed ──
  const { data: forwardMatch } = await supabase
    .from('voice_matches')
    .select('id, status, is_simultaneous, sealed_at, initiator_sealed_at')
    .eq('initiator_id', partnerId)   // A→B direction
    .eq('target_id', user.id)
    .maybeSingle();

  if (forwardMatch?.is_simultaneous && (forwardMatch.sealed_at || forwardMatch.initiator_sealed_at)) {
    // A marked this as simultaneous earlier, and A has already sealed. Now B sealed too → instant match.
    await supabase.from('voice_matches')
      .update({ status: 'matched' })
      .in('id', [matchId, forwardMatch.id]);

    sendPushToUsers([user.id, partnerId], {
      ...SIMULTANEOUS_NOTIF,
      data: { matchId, reverseMatchId: forwardMatch.id, screen: 'simultaneous-reveal', simultaneous: true },
    });

    return NextResponse.json({
      success: true,
      status: 'matched',
      simultaneous: true,
      forwardMatchId: forwardMatch.id,
    });
  }

  // Normal B seal: notify A that B's rounds are ready
  sendPushToUser(partnerId, {
    ...NOTIF_A_B_SEALED,
    data: { matchId, screen: 'review' },
  });

  return NextResponse.json({ success: true, status: 'pending_final', simultaneous: false });
}
