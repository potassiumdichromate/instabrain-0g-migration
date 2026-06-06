/**
 * POST /api/match/[matchId]/close
 *
 * Allows either participant to voluntarily close an active match.
 * Sets status → 'closed_no_match'. Only works on non-terminal matches.
 *
 * Terminal statuses (cannot be closed): matched, closed_by_timeout, closed_no_match
 */

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { getAuthedUser } from '@/lib/voice/auth';

const TERMINAL_STATUSES = ['matched', 'closed_by_timeout', 'closed_no_match'];

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ matchId: string }> }
) {
  const user = await getAuthedUser(req);
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { matchId } = await params;
  if (!matchId) {
    return NextResponse.json({ error: 'matchId required' }, { status: 400 });
  }

  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false, autoRefreshToken: false } }
  );

  // Fetch match and verify participant
  const { data: match, error: fetchErr } = await supabase
    .from('voice_matches')
    .select('id, initiator_id, target_id, status')
    .eq('id', matchId)
    .single();

  if (fetchErr || !match) {
    return NextResponse.json({ error: 'Match not found' }, { status: 404 });
  }

  const isParticipant = match.initiator_id === user.id || match.target_id === user.id;
  if (!isParticipant) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  if (TERMINAL_STATUSES.includes(match.status)) {
    return NextResponse.json(
      { error: 'Match already closed', status: match.status },
      { status: 409 }
    );
  }

  const { error: updateErr } = await supabase
    .from('voice_matches')
    .update({ status: 'closed_no_match' })
    .eq('id', matchId);

  if (updateErr) {
    return NextResponse.json({ error: updateErr.message }, { status: 500 });
  }

  return NextResponse.json({ success: true, matchId });
}
