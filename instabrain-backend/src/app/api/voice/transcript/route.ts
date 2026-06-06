/**
 * POST /api/voice/transcript
 *
 * Low-latency sibling of /api/voice/caption for interactive chat/interview
 * turns. It returns a voice_captions-compatible row, but only asks Gemini for a
 * plain transcript. Full style captions remain the source of truth for
 * calibration/personality refresh so this path improves responsiveness without
 * diluting the user's voice model.
 */

import { NextRequest, NextResponse } from 'next/server';
import { getAuthedUser } from '@/lib/voice/auth';
import {
  callGeminiFastTranscript,
  FAST_TRANSCRIPT_PROMPT_VERSION,
  mimeForFilename,
} from '@/lib/voice/caption';
import { uploadVoiceClip } from '@/lib/voice/storage';
import { createServiceSupabase } from '@/lib/supabase-api';
import {
  chargeCredits,
  CREDIT_COST,
  InsufficientCreditsError,
  refundCredits,
} from '@/lib/credits';
import type { VoiceCaptionResponse } from '@/lib/voice/types';
import type { GeminiAudioModel } from '@/lib/voice/types';

export const maxDuration = 90;

const MAX_AUDIO_BYTES = 8 * 1024 * 1024;
const VALID_MODES: ReadonlySet<string> = new Set(['create', 'refresh']);

export async function POST(req: NextRequest) {
  const user = await getAuthedUser(req);
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  let form: FormData;
  try {
    form = await req.formData();
  } catch (e) {
    return NextResponse.json(
      { error: `Invalid multipart body: ${(e as Error).message}` },
      { status: 400 },
    );
  }

  const audio = form.get('audio');
  const modeRaw = form.get('mode');
  const scenarioIdRaw = form.get('scenario_id');
  const durationRaw = form.get('duration_sec');

  if (!(audio instanceof File)) {
    return NextResponse.json({ error: 'Missing audio file' }, { status: 400 });
  }
  if (typeof modeRaw !== 'string' || !VALID_MODES.has(modeRaw)) {
    return NextResponse.json(
      { error: `Invalid mode for fast transcript (expected: ${Array.from(VALID_MODES).join(', ')})` },
      { status: 400 },
    );
  }
  if (audio.size > MAX_AUDIO_BYTES) {
    return NextResponse.json(
      { error: `Audio too large (${audio.size} bytes, max ${MAX_AUDIO_BYTES})` },
      { status: 400 },
    );
  }

  const mode = modeRaw as 'create' | 'refresh';
  const scenarioId = typeof scenarioIdRaw === 'string' && scenarioIdRaw.length > 0
    ? scenarioIdRaw
    : null;
  const transcriptModel: GeminiAudioModel = scenarioId === 'interview'
    ? 'gemini-2.5-pro'
    : 'gemini-2.5-flash';
  const creditOperation = transcriptModel === 'gemini-2.5-pro' ? 'caption_pro' : 'caption_flash';
  const creditAmount = transcriptModel === 'gemini-2.5-pro'
    ? CREDIT_COST.caption_pro
    : CREDIT_COST.caption_flash;
  const durationSec = typeof durationRaw === 'string' ? Number(durationRaw) || 0 : 0;
  const filename = audio.name || 'clip.m4a';
  const rawType = audio.type || mimeForFilename(filename);
  const contentType = rawType === 'audio/x-m4a' || rawType === 'audio/m4a'
    ? 'audio/mp4'
    : rawType;

  let charge;
  try {
    charge = await chargeCredits({
      userId: user.id,
      operation: creditOperation,
      amount: creditAmount,
      metadata: {
        mode,
        scenario_id: scenarioId,
        duration_sec: durationSec,
        path: 'fast_transcript',
        model: transcriptModel,
      },
    });
  } catch (e) {
    if (e instanceof InsufficientCreditsError) {
      return NextResponse.json(
        { error: 'INSUFFICIENT_CREDITS', balance: e.balance, resets_at: e.resets_at },
        { status: 402 },
      );
    }
    return NextResponse.json({ error: `Credit check failed: ${(e as Error).message}` }, { status: 500 });
  }

  const bytes = new Uint8Array(await audio.arrayBuffer());
  const captionId = crypto.randomUUID();
  const refundOnFailure = (reason: string) => refundCredits({
    userId: user.id,
    operation: creditOperation,
    amount: creditAmount,
    reason,
    metadata: {
      mode,
      scenario_id: scenarioId,
      duration_sec: durationSec,
      caption_id_attempted: captionId,
      path: 'fast_transcript',
      model: transcriptModel,
    },
  }).catch((err) => console.warn('[voice/transcript] refund failed:', err));

  let audioPath: string;
  try {
    audioPath = await uploadVoiceClip({
      creatorId: user.id,
      captionId,
      bytes,
      filename,
      contentType,
    });
  } catch (e) {
    await refundOnFailure(`storage_upload_failed:${(e as Error).message}`);
    return NextResponse.json({ error: `Storage upload failed: ${(e as Error).message}` }, { status: 500 });
  }

  let transcript;
  try {
    transcript = await callGeminiFastTranscript(
      { bytes, filename, mimeType: contentType },
      transcriptModel,
    );
  } catch (e) {
    await refundOnFailure(`fast_transcript_failed:${(e as Error).message}`);
    return NextResponse.json({ error: `Fast transcript failed: ${(e as Error).message}` }, { status: 500 });
  }

  const plainTranscript = transcript.plain_transcript.trim();
  if (!plainTranscript) {
    await refundOnFailure('fast_transcript_empty');
    return NextResponse.json({ error: 'Empty transcript' }, { status: 400 });
  }

  const styleSignature: VoiceCaptionResponse['style_signature'] = {
    dominant_tags: [],
    pace: 'unknown',
    energy_arc: 'unknown',
  };

  const supabase = createServiceSupabase();
  const { error: insertError } = await supabase.from('voice_captions').insert({
    id: captionId,
    creator_id: user.id,
    mind_post_id: null,
    scenario_id: scenarioId,
    audio_url: audioPath,
    audio_duration_sec: durationSec,
    mode,
    model: transcript.model,
    plain_transcript: plainTranscript,
    tagged_transcript: plainTranscript,
    canonical_tags: {},
    events: [],
    style_signature: styleSignature,
    cost_usd: transcript.cost_usd,
    prompt_version: FAST_TRANSCRIPT_PROMPT_VERSION,
  });

  if (insertError) {
    await refundOnFailure(`db_insert_failed:${insertError.message}`);
    return NextResponse.json({ error: `DB insert failed: ${insertError.message}` }, { status: 500 });
  }

  const payload: VoiceCaptionResponse = {
    id: captionId,
    mode,
    model: transcript.model,
    plain_transcript: plainTranscript,
    tagged_transcript: plainTranscript,
    canonical_tags: {},
    events: [],
    style_signature: styleSignature,
    cost_usd: transcript.cost_usd,
    prompt_version: transcript.prompt_version,
  };

  return NextResponse.json(payload, {
    headers: {
      'X-Credits-Remaining': String(charge.balance_after),
      'X-Credits-Resets-At': charge.resets_at,
      'X-Mirror-Voice-Path': transcript.model === 'gemini-2.5-pro'
        ? 'fast-transcript-pro'
        : 'fast-transcript',
    },
  });
}
