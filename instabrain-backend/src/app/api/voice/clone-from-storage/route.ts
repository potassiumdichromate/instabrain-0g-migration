/**
 * POST /api/voice/clone-from-storage
 *
 * Clone the creator's voice from their existing cold-start audio clips
 * already stored in Supabase Storage. Picks the longest clip for best
 * quality. Requires Bearer auth (creator cloning their own voice).
 *
 * Returns { voiceId } on success; also updates users.voice_id.
 */

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { getAuthedUser } from '@/lib/voice/auth';

export const maxDuration = 60;

export async function POST(req: NextRequest) {
  const user = await getAuthedUser(req);
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false, autoRefreshToken: false } }
  );

  // 1. Find the longest cold-start clip for this creator
  const { data: clips, error: fetchErr } = await supabase
    .from('voice_captions')
    .select('id, audio_url, audio_duration_sec')
    .eq('creator_id', user.id)
    .order('audio_duration_sec', { ascending: false })
    .limit(1);

  if (fetchErr || !clips || clips.length === 0) {
    return NextResponse.json(
      { error: 'No voice clips found. Complete cold-start first.' },
      { status: 404 }
    );
  }

  const clip = clips[0];
  const audioPath = clip.audio_url; // e.g. "bd77102b-.../2cf48bfa-....m4a"

  // 2. Download audio from Supabase Storage
  const { data: fileData, error: dlErr } = await supabase.storage
    .from('voice-captions')
    .download(audioPath);

  if (dlErr || !fileData) {
    return NextResponse.json(
      { error: `Storage download failed: ${dlErr?.message ?? 'no data'}` },
      { status: 500 }
    );
  }

  // 3. Send to Fish Audio for cloning
  const fishApiKey = process.env.FISH_AUDIO_API_KEY;
  if (!fishApiKey) {
    return NextResponse.json({ error: 'FISH_AUDIO_API_KEY not configured' }, { status: 500 });
  }

  const fishForm = new FormData();
  fishForm.append(
    'voices',
    new Blob([await fileData.arrayBuffer()], { type: 'audio/mp4' }),
    'voice_sample.m4a'
  );
  fishForm.append('title', `${user.email?.split('@')[0] || 'User'}'s Voice`);
  fishForm.append('visibility', 'private');
  fishForm.append('type', 'tts');
  fishForm.append('train_mode', 'fast');

  const fishRes = await fetch('https://api.fish.audio/model', {
    method: 'POST',
    headers: { Authorization: `Bearer ${fishApiKey}` },
    body: fishForm,
  });

  if (!fishRes.ok) {
    const errText = await fishRes.text();
    return NextResponse.json(
      { error: `Fish Audio error: ${fishRes.status} ${errText}` },
      { status: 500 }
    );
  }

  const fishResult = await fishRes.json();
  const voiceId = fishResult._id || fishResult.id;

  // 4. Update user's voice_id
  await supabase
    .from('users')
    .update({ voice_id: voiceId })
    .eq('id', user.id);

  return NextResponse.json({ voiceId, clipUsed: clip.id });
}
