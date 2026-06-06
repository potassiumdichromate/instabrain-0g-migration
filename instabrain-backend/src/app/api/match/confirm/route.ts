/**
 * POST /api/match/confirm
 *
 * A's final decision after listening to B's 8 rounds.
 *
 * decision = 'yes': status → 'matched', matched_at = NOW()
 * decision = 'no':  status → 'closed_no_match'
 *
 * Only the initiator (A) can confirm.
 */

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { getAuthedUser } from '@/lib/voice/auth';
import { sendPushToUsers, sendPushToUser, NOTIF_MATCHED, NOTIF_CLOSED } from '@/lib/notifications';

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

  const { data: match, error: matchErr } = await supabase
    .from('voice_matches')
    .select('id, initiator_id, target_id, status')
    .eq('id', matchId)
    .single();

  if (matchErr || !match) return NextResponse.json({ error: 'Match not found' }, { status: 404 });
  if (match.initiator_id !== user.id) {
    return NextResponse.json({ error: 'Only the initiator can make the final confirmation' }, { status: 403 });
  }
  if (match.status !== 'pending_final') {
    return NextResponse.json({ error: 'Match is not in pending_final state' }, { status: 400 });
  }

  const now = new Date().toISOString();
  const newStatus = decision === 'yes' ? 'matched' : 'closed_no_match';
  const updatePayload: Record<string, string> = { status: newStatus };
  if (decision === 'yes') updatePayload.matched_at = now;

  const { error: updateErr } = await supabase
    .from('voice_matches')
    .update(updatePayload)
    .eq('id', matchId);

  if (updateErr) {
    return NextResponse.json({ error: `Update failed: ${updateErr.message}` }, { status: 500 });
  }

  // Fire-and-forget notifications
  if (decision === 'yes') {
    // Both matched — notify both parties
    sendPushToUsers([match.initiator_id, match.target_id], {
      ...NOTIF_MATCHED,
      data: { matchId, screen: 'matched' },
    });
  } else {
    // A declined — notify B (silent)
    sendPushToUser(match.target_id, { ...NOTIF_CLOSED, data: { matchId } });
  }

  return NextResponse.json({ success: true, status: newStatus });
}
