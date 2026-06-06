/**
 * POST /api/voice/caption
 *
 * Source plan: ../../../../../instabrain-ios/record/Voice_Style_Captioning_Execution_Plan.md §5.1
 *
 * Flow:
 *   1. Authenticate via Bearer token (Supabase JWT).
 *   2. Read multipart form: { audio: File, mode, mind_post_id? }.
 *   3. Cost guard — abort if creator's last-30d spend would exceed cap.
 *   4. Generate caption_id; upload raw audio to Supabase Storage.
 *   5. Run Gemini audio captioning (Pro for cold-start/interview, Flash otherwise).
 *   6. Insert voice_captions row.
 *   7. Return the caption payload.
 *
 * Failure modes:
 *   - 401  if no/invalid Bearer
 *   - 400  on missing fields or unsupported mode
 *   - 402  if budget guard triggers (Payment Required — explicit signal)
 *   - 500  on Gemini / Storage / DB errors
 */

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { getAuthedUser } from '@/lib/voice/auth';
import {
  callGeminiAudioCaption,
  mimeForFilename,
  modelForMode,
} from '@/lib/voice/caption';
import { uploadVoiceClip } from '@/lib/voice/storage';
import { COST_PER_CLIP } from '@/lib/voice/cost-guard';
import {
  chargeCredits,
  CREDIT_COST,
  InsufficientCreditsError,
  refundCredits,
} from '@/lib/credits';
import type {
  CaptionMode,
  VoiceCaptionResponse,
} from '@/lib/voice/types';

// Gemini Pro audio captioning can take 20-40s on short clips, but interview
// practice answers are 60-90s and Gemini's tagged-JSON pass over those takes
// 50-90s. Bumping ceiling to 300 (Vercel Pro tier max for serverless) so we
// don't 504 mid-process. If we ever roll back to Hobby, this needs to drop
// to 60 and the client must hard-cap recording length to ~30s.
export const maxDuration = 300;

// 60s clip cap → ~1.5MB file size; route default body limit handles this fine.
const MAX_AUDIO_BYTES = 8 * 1024 * 1024;
const VALID_MODES: ReadonlySet<string> = new Set(['cold-start', 'create', 'refresh']);

export async function POST(req: NextRequest) {
  // 1. Auth
  const user = await getAuthedUser(req);
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  // 2. Multipart parse
  let form: FormData;
  try {
    form = await req.formData();
  } catch (e) {
    return NextResponse.json(
      { error: `Invalid multipart body: ${(e as Error).message}` },
      { status: 400 }
    );
  }

  const audio = form.get('audio');
  const modeRaw = form.get('mode');
  const mindPostIdRaw = form.get('mind_post_id');
  const durationRaw = form.get('duration_sec');
  const scenarioIdRaw = form.get('scenario_id');

  if (!(audio instanceof File)) {
    return NextResponse.json({ error: 'Missing audio file' }, { status: 400 });
  }
  if (typeof modeRaw !== 'string' || !VALID_MODES.has(modeRaw)) {
    return NextResponse.json(
      { error: `Invalid mode (expected one of: ${Array.from(VALID_MODES).join(', ')})` },
      { status: 400 }
    );
  }
  if (audio.size > MAX_AUDIO_BYTES) {
    return NextResponse.json(
      { error: `Audio too large (${audio.size} bytes, max ${MAX_AUDIO_BYTES})` },
      { status: 400 }
    );
  }

  const mode = modeRaw as CaptionMode;
  const mindPostId = typeof mindPostIdRaw === 'string' && mindPostIdRaw.length > 0
    ? mindPostIdRaw
    : null;
  const scenarioId = typeof scenarioIdRaw === 'string' && scenarioIdRaw.length > 0
    ? scenarioIdRaw
    : null;
  const duration_sec = typeof durationRaw === 'string' ? Number(durationRaw) || 0 : 0;
  const filename = audio.name || 'clip.m4a';
  // iOS expo-av may report audio/x-m4a; normalize to audio/mp4 for Supabase Storage + Gemini
  const rawType = audio.type || mimeForFilename(filename);
  const contentType = rawType === 'audio/x-m4a' || rawType === 'audio/m4a'
    ? 'audio/mp4'
    : rawType;
  const model = scenarioId === 'interview' ? 'gemini-2.5-pro' : modelForMode(mode);

  // 3. Charge credits (replaces legacy assertBudget — same idea, unified ledger)
  const creditAmount = model === 'gemini-2.5-pro'
    ? CREDIT_COST.caption_pro
    : CREDIT_COST.caption_flash;
  let charge;
  try {
    charge = await chargeCredits({
      userId: user.id,
      operation: model === 'gemini-2.5-pro' ? 'caption_pro' : 'caption_flash',
      amount: creditAmount,
      metadata: { mode, scenario_id: scenarioId, duration_sec },
    });
  } catch (e) {
    if (e instanceof InsufficientCreditsError) {
      return NextResponse.json(
        { error: 'INSUFFICIENT_CREDITS', balance: e.balance, resets_at: e.resets_at },
        { status: 402 }
      );
    }
    return NextResponse.json(
      { error: `Credit check failed: ${(e as Error).message}` },
      { status: 500 }
    );
  }

  // 4. Read bytes once, generate id, upload to storage
  const bytes = new Uint8Array(await audio.arrayBuffer());
  const captionId = crypto.randomUUID();

  // From this point on, any failure must refund the credits charged in step 3.
  // We had a real incident (2026-04-22) where Gemini took >60s on a 95-second
  // interview practice clip → Vercel killed the function with 504 → user was
  // billed for nothing. Refund covers the post-charge failure paths only.
  const refundOnFailure = (reason: string) => refundCredits({
    userId: user.id,
    operation: model === 'gemini-2.5-pro' ? 'caption_pro' : 'caption_flash',
    amount: creditAmount,
    reason,
    metadata: { mode, scenario_id: scenarioId, duration_sec, caption_id_attempted: captionId },
  }).catch((err) => console.warn('[caption] refund failed:', err));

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
    return NextResponse.json(
      { error: `Storage upload failed: ${(e as Error).message}` },
      { status: 500 }
    );
  }

  // 5. Gemini caption
  let result;
  try {
    result = await callGeminiAudioCaption(
      { bytes, filename, mimeType: contentType },
      model
    );
  } catch (e) {
    await refundOnFailure(`gemini_caption_failed:${(e as Error).message}`);
    return NextResponse.json(
      { error: `Gemini captioning failed: ${(e as Error).message}` },
      { status: 500 }
    );
  }

  // 6. DB insert (service-role; RLS enforced separately for client reads)
  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false, autoRefreshToken: false } }
  );

  const { error: insertError } = await supabase.from('voice_captions').insert({
    id: captionId,
    creator_id: user.id,
    mind_post_id: mindPostId,
    scenario_id: scenarioId,
    audio_url: audioPath,
    audio_duration_sec: duration_sec,
    mode,
    model,
    plain_transcript: result.processed.plain_transcript,
    tagged_transcript: result.processed.tagged_transcript,
    canonical_tags: result.processed.canonical_tags,
    events: result.processed.events,
    style_signature: result.processed.style_signature,
    cost_usd: result.cost_usd,
    prompt_version: result.prompt_version,
  });

  if (insertError) {
    await refundOnFailure(`db_insert_failed:${insertError.message}`);
    return NextResponse.json(
      { error: `DB insert failed: ${insertError.message}` },
      { status: 500 }
    );
  }

  const payload: VoiceCaptionResponse = {
    id: captionId,
    mode,
    model,
    plain_transcript: result.processed.plain_transcript,
    tagged_transcript: result.processed.tagged_transcript,
    canonical_tags: result.processed.canonical_tags,
    events: result.processed.events,
    style_signature: result.processed.style_signature,
    cost_usd: result.cost_usd,
    prompt_version: result.prompt_version,
  };
  return NextResponse.json(payload, {
    headers: {
      'X-Credits-Remaining': String(charge.balance_after),
      'X-Credits-Resets-At': charge.resets_at,
    },
  });
}
