/**
 * GET /api/match/[matchId]/rounds
 *
 * Returns all voice_rounds and the optional voice_note for a given match.
 * Used by B's review screen to listen to A's 8 rounds before deciding.
 *
 * Server-side guard: only the match's initiator or target can access.
 * Signed URLs (7-day) are generated for all audio paths.
 */

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { getAuthedUser } from '@/lib/voice/auth';

const VOICE_BUCKET = 'voice-captions';

function getServiceClient() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false, autoRefreshToken: false } }
  );
}

async function signUrl(supabase: ReturnType<typeof getServiceClient>, path: string): Promise<string> {
  if (!path || path === 'pending') return path;
  const { data } = await supabase.storage
    .from(VOICE_BUCKET)
    .createSignedUrl(path, 3600 * 24 * 7);
  return data?.signedUrl ?? path;
}

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ matchId: string }> }
) {
  const user = await getAuthedUser(req);
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { matchId } = await params;
  if (!matchId) return NextResponse.json({ error: 'matchId is required' }, { status: 400 });

  const supabase = getServiceClient();

  // Fetch match + ownership check
  const { data: match, error: matchErr } = await supabase
    .from('voice_matches')
    .select('id, initiator_id, target_id, status')
    .eq('id', matchId)
    .single();

  if (matchErr || !match) return NextResponse.json({ error: 'Match not found' }, { status: 404 });
  if (match.initiator_id !== user.id && match.target_id !== user.id) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  // Fetch all rounds
  const { data: rounds, error: roundsErr } = await supabase
    .from('voice_rounds')
    .select(`
      id,
      speaker_id,
      round_number,
      user_audio_url,
      user_audio_duration_sec,
      user_transcript,
      ai_audio_url,
      ai_audio_duration_sec,
      ai_transcript,
      created_at
    `)
    .eq('match_id', matchId)
    .order('speaker_id')
    .order('round_number', { ascending: true });

  if (roundsErr) {
    return NextResponse.json({ error: `Rounds query failed: ${roundsErr.message}` }, { status: 500 });
  }

  // Fetch optional voice note
  const { data: noteRows } = await supabase
    .from('voice_notes')
    .select('id, sender_id, audio_url, audio_duration_sec, transcript, created_at')
    .eq('match_id', matchId);

  // Generate signed URLs for all audio paths in parallel
  const signedRounds = await Promise.all(
    (rounds ?? []).map(async (r) => ({
      ...r,
      user_audio_url: await signUrl(supabase, r.user_audio_url),
      ai_audio_url: await signUrl(supabase, r.ai_audio_url),
    }))
  );

  const signedNotes = await Promise.all(
    (noteRows ?? []).map(async (n) => ({
      ...n,
      audio_url: await signUrl(supabase, n.audio_url),
    }))
  );

  return NextResponse.json({
    matchId,
    rounds: signedRounds,
    voiceNote: signedNotes[0] ?? null,
  });
}
