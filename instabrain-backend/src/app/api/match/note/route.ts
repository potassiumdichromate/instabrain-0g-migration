/**
 * POST /api/match/note
 *
 * Saves an optional 30-second direct voice note from the initiator after sealing.
 * This is a raw human voice — not AI-mediated.
 *
 * Guard: initiator_sealed_at must be set (i.e. the 8 rounds are sealed).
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

export async function POST(req: NextRequest) {
  const user = await getAuthedUser(req);
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  let matchId: string, noteAudioBase64: string, noteTranscript: string;
  try {
    const body = await req.json();
    matchId = body.matchId;
    noteAudioBase64 = body.noteAudioBase64;
    noteTranscript = body.noteTranscript ?? '';
  } catch {
    return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
  }

  if (!matchId || !noteAudioBase64) {
    return NextResponse.json({ error: 'matchId and noteAudioBase64 are required' }, { status: 400 });
  }

  const supabase = getServiceClient();

  // Fetch match + validate
  const { data: match, error: matchErr } = await supabase
    .from('voice_matches')
    .select('id, initiator_id, initiator_sealed_at')
    .eq('id', matchId)
    .single();

  if (matchErr || !match) return NextResponse.json({ error: 'Match not found' }, { status: 404 });
  if (match.initiator_id !== user.id) {
    return NextResponse.json({ error: 'Only the initiator can add a voice note' }, { status: 403 });
  }
  if (!match.initiator_sealed_at) {
    return NextResponse.json({ error: 'Cannot add a note before sealing the 8 rounds' }, { status: 400 });
  }

  // Upload note audio
  const audioBytes = Buffer.from(noteAudioBase64, 'base64');
  const audioPath = `voice-notes/${matchId}/${user.id}.mp3`;

  const { error: uploadErr } = await supabase.storage
    .from(VOICE_BUCKET)
    .upload(audioPath, audioBytes, { contentType: 'audio/mpeg', upsert: true });

  if (uploadErr) {
    return NextResponse.json({ error: `Audio upload failed: ${uploadErr.message}` }, { status: 500 });
  }

  // INSERT voice_note
  const { error: insertErr } = await supabase.from('voice_notes').insert({
    match_id: matchId,
    sender_id: user.id,
    audio_url: audioPath,
    transcript: noteTranscript,
  });

  if (insertErr) {
    return NextResponse.json({ error: `DB insert failed: ${insertErr.message}` }, { status: 500 });
  }

  return NextResponse.json({ success: true });
}
