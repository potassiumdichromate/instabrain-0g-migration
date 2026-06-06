/**
 * POST /api/voice/caption/enrich
 *
 * Background style enrichment for fast-transcript captions.
 *
 * Chat / interview turns use /api/voice/transcript for low latency — that
 * endpoint stores a plain transcript with empty events and canonical_tags.
 * This endpoint re-processes those rows through the full Gemini caption
 * pipeline (style tags, events, style_signature) without blocking the
 * original UX flow.
 *
 * Called fire-and-forget from the frontend immediately after
 * handleCaptionComplete when the caption was a fast-transcript and
 * audio_duration_sec >= 8.
 *
 * Idempotent: returns { enriched: true, cached: true } if the row already
 * has style data, so safe to call multiple times.
 */

import { NextRequest, NextResponse } from 'next/server';
import { getAuthedUser } from '@/lib/voice/auth';
import { createServiceSupabase } from '@/lib/supabase-api';
import {
  callGeminiAudioCaption,
  mimeForFilename,
} from '@/lib/voice/caption';
import { VOICE_BUCKET } from '@/lib/voice/storage';
import { VOICE_CAPTION_PROMPT_VERSION } from '@/lib/voice/prompts';

export const maxDuration = 300;

const ENRICHED_PROMPT_VERSION = `${VOICE_CAPTION_PROMPT_VERSION}-enriched`;
const MIN_DURATION_SEC = 8;

export async function POST(req: NextRequest) {
  const user = await getAuthedUser(req);
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  let body: { captionId?: string };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const { captionId } = body;
  if (typeof captionId !== 'string' || !captionId) {
    return NextResponse.json({ error: 'Missing captionId' }, { status: 400 });
  }

  const supabase = createServiceSupabase();

  const { data: row, error: fetchErr } = await supabase
    .from('voice_captions')
    .select(
      'id, creator_id, audio_url, audio_duration_sec, prompt_version, events, canonical_tags, enrichment_status'
    )
    .eq('id', captionId)
    .maybeSingle();

  if (fetchErr) {
    return NextResponse.json({ error: `DB fetch failed: ${fetchErr.message}` }, { status: 500 });
  }
  if (!row) {
    return NextResponse.json({ error: 'Caption not found' }, { status: 404 });
  }
  if (row.creator_id !== user.id) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  // Already enriched — idempotent fast-path.
  const hasStyleData =
    (Array.isArray(row.events) && row.events.length > 0) ||
    (row.canonical_tags && Object.keys(row.canonical_tags as object).length > 0);
  if (hasStyleData || row.enrichment_status === 'enriched') {
    return NextResponse.json({ enriched: true, cached: true });
  }

  // Skip if already in progress (prevent duplicate work from rapid taps).
  if (row.enrichment_status === 'pending') {
    return NextResponse.json({ skipped: true, reason: 'already_pending' });
  }

  // Skip clips too short for meaningful style signal.
  const durationSec = Number(row.audio_duration_sec) || 0;
  if (durationSec < MIN_DURATION_SEC) {
    await supabase
      .from('voice_captions')
      .update({ enrichment_status: 'skipped', enrichment_error: 'too_short' })
      .eq('id', captionId);
    return NextResponse.json({ skipped: true, reason: 'too_short' });
  }

  // Skip if no audio to re-process.
  if (!row.audio_url) {
    await supabase
      .from('voice_captions')
      .update({ enrichment_status: 'skipped', enrichment_error: 'missing_audio' })
      .eq('id', captionId);
    return NextResponse.json({ skipped: true, reason: 'missing_audio' });
  }

  // Mark pending so concurrent calls short-circuit above.
  await supabase
    .from('voice_captions')
    .update({ enrichment_status: 'pending' })
    .eq('id', captionId);

  // Download raw audio from storage.
  const { data: audioBlob, error: dlErr } = await supabase.storage
    .from(VOICE_BUCKET)
    .download(row.audio_url as string);

  if (dlErr || !audioBlob) {
    const msg = dlErr?.message ?? 'empty blob';
    await supabase
      .from('voice_captions')
      .update({ enrichment_status: 'failed', enrichment_error: `storage_download: ${msg}` })
      .eq('id', captionId);
    return NextResponse.json({ error: `Audio download failed: ${msg}` }, { status: 500 });
  }

  // Infer filename / mime from the stored path.
  const audioPath = row.audio_url as string;
  const filename = audioPath.split('/').pop() ?? 'clip.m4a';
  let mimeType: string;
  try {
    mimeType = mimeForFilename(filename);
  } catch {
    mimeType = 'audio/mp4';
  }
  // Normalize m4a → mp4 (same as caption/transcript routes).
  if (mimeType === 'audio/x-m4a' || mimeType === 'audio/m4a') mimeType = 'audio/mp4';

  const bytes = new Uint8Array(await audioBlob.arrayBuffer());

  // Run full Gemini caption pipeline — Flash is fast enough for background
  // enrichment and costs less than Pro.
  let result;
  try {
    result = await callGeminiAudioCaption(
      { bytes, filename, mimeType },
      'gemini-2.5-flash',
    );
  } catch (e) {
    const msg = (e as Error).message;
    await supabase
      .from('voice_captions')
      .update({ enrichment_status: 'failed', enrichment_error: `gemini: ${msg}` })
      .eq('id', captionId);
    console.error('[voice/caption/enrich] Gemini failed:', msg);
    return NextResponse.json({ error: `Enrichment failed: ${msg}` }, { status: 500 });
  }

  const { processed } = result;

  const { error: updateErr } = await supabase
    .from('voice_captions')
    .update({
      tagged_transcript:  processed.tagged_transcript,
      canonical_tags:     processed.canonical_tags,
      events:             processed.events,
      style_signature:    processed.style_signature,
      prompt_version:     ENRICHED_PROMPT_VERSION,
      style_enriched_at:  new Date().toISOString(),
      enrichment_status:  'enriched',
      enrichment_error:   null,
    })
    .eq('id', captionId);

  if (updateErr) {
    console.error('[voice/caption/enrich] DB update failed:', updateErr.message);
    return NextResponse.json({ error: `DB update failed: ${updateErr.message}` }, { status: 500 });
  }

  return NextResponse.json({ enriched: true, cached: false });
}
