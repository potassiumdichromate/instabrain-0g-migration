/**
 * POST /api/voice/tts-stream
 *
 * SSE-streaming variant of /api/voice/tts for FINALIZED text.
 *
 * Use case: interview replay — by the time we hit TTS, the text already came
 * back from /api/scenario/optimize (optimized_tagged) or /api/interview/session/
 * followup (question). No Gemini stream needed; the bottleneck is purely Fish
 * synthesizing the full reply in one shot (~6-13s for 100-150 chars per
 * mirror-app-tts-lab/exp-C).
 *
 * Wire format (text/event-stream):
 *   data: {"type":"meta",  "totalSentences":3, "voiceId":"..."}
 *   data: {"type":"audio", "chunkIndex":0, "displayText":"…", "audioBase64":"..."}
 *   data: {"type":"audio", "chunkIndex":1, "displayText":"…", "audioBase64":"..."}
 *   ...
 *   data: {"type":"done",  "chunks":3, "creditsRemaining":N, "creditsResetsAt":"..."}
 *   data: {"type":"error", "message":"..."}
 *
 * Why a separate route from /api/chat/reply-stream:
 *   • That route owns the chat persona + Gemini stream + memory recall economy.
 *     Coupling interview replay to it would require an awkward "skip Gemini,
 *     just emit audio" branch.
 *   • This route stays thin: text in, audio out — reusable by any scenario
 *     that has finalized text (interview opener, follow-up, future "favorite
 *     pitch replay", etc.).
 *
 * Credits: same formula as /api/voice/tts — ceil(chars/1000) * tts_per_1k_chars.
 * Charged BEFORE the Fish calls. On Fish error mid-stream we still emit a
 * `done` event with whatever chunks succeeded; the client falls back to the
 * non-streaming /api/voice/tts replay for the remainder.
 *
 * Stage location: mirror-app-tts-lab/integration/. Move to
 *   instabrain-backend/src/app/api/voice/tts-stream/route.ts
 * when ready to ship.
 */

import { NextRequest } from 'next/server';
import { getAuthedUser } from '@/lib/voice/auth';
import {
  chargeCredits,
  CREDIT_COST,
  InsufficientCreditsError,
} from '@/lib/credits';
import {
  detectLocaleFromText,
  fishLanguageCode,
  normaliseLocale,
} from '@/lib/locale';

export const maxDuration = 60;

const MAX_TEXT_CHARS = 5000;
const GUIDE_VOICE_ID = process.env.FISH_GUIDE_VOICE_ID
  ?? 'b340fd7c23504a1c9917bcb5284a968e'; // Serin's voice clone

// ─── Sentence detector — paired-tag aware ────────────────────────────────────
// Identical to /api/chat/reply-stream's. Splits at sentence terminators only
// when not inside an open [emphasis]/[loud]/[measured] span, so prosody pairs
// never cross chunk boundaries (validated by mirror-app-tts-lab/exp-C).

const PAIRED_TAGS = new Set(['emphasis', 'loud', 'measured']);
const SENTENCE_END = /[。？！.?!]/;

function tryExtractSentence(buffer: string): { sentence: string; rest: string } | null {
  const openStack: string[] = [];
  let i = 0;
  while (i < buffer.length) {
    const tail = buffer.slice(i);
    const closeMatch = tail.match(/^\[\/([a-z ]+)\]/);
    if (closeMatch) {
      const idx = openStack.lastIndexOf(closeMatch[1]);
      if (idx >= 0) openStack.splice(idx, 1);
      i += closeMatch[0].length;
      continue;
    }
    const openMatch = tail.match(/^\[([a-z ]+)\]/);
    if (openMatch) {
      if (PAIRED_TAGS.has(openMatch[1])) openStack.push(openMatch[1]);
      i += openMatch[0].length;
      continue;
    }
    if (SENTENCE_END.test(buffer[i]) && openStack.length === 0) {
      return {
        sentence: buffer.slice(0, i + 1).trim(),
        rest: buffer.slice(i + 1),
      };
    }
    i++;
  }
  return null;
}

function splitAll(text: string): string[] {
  const out: string[] = [];
  let buf = text;
  while (true) {
    const r = tryExtractSentence(buf);
    if (!r) break;
    out.push(r.sentence);
    buf = r.rest;
  }
  if (buf.trim()) out.push(buf.trim());
  return out;
}

// Batch sentences so each Fish call yields at least ~2-3s of audio. Two
// motivations:
//   1. Per-call Fish overhead (~600-900ms) dominates short-sentence latency;
//      sending 3-4 sentences at once cuts total wall time roughly in half.
//   2. Tiny chunks (< 1s of audio) caused audible click stacking on the client
//      because each MP3 carries encoder padding and each play() transition
//      has a small audio-session warm-up. Verified 2026-04-26 via
//      debug/error_conversation.mov spectrogram.
//
// First batch is intentionally smaller so first-audio TTFB stays low (~1.5-2s).
// Rest batch grew 180→280 (2026-04-26) — fewer boundaries means fewer audible
// dead-air + Fish end-of-clip hallucination artifacts between clips.
const FIRST_BATCH_MAX_CHARS = 60;
const REST_BATCH_MAX_CHARS = 280;

// Sentences are joined with no separator (not space) because Fish interprets
// a literal space at "。 " as a breath cue, producing an audible inhale at
// the join. Sentences already include their own terminal punctuation.
//
// Short-reply bypass (2026-04-26): if the whole reply fits in REST_BATCH_MAX,
// emit a single batch and skip the small-first-batch optimization entirely.
// The TTFB savings for short replies are minimal (~0.5-1s) but the boundary
// artifacts (Fish end-of-clip padding + audio session re-init click) ruined
// the perceived quality. Single batch = zero boundaries = clean playback.
// Verified via debug analysis of 169-char / 2-batch reply that triggered the
// "亂念在句子之間" complaint.
function batchSentences(sentences: string[]): string[] {
  if (sentences.length === 0) return [];

  const totalChars = sentences.reduce((n, s) => n + s.length, 0);
  if (totalChars <= REST_BATCH_MAX_CHARS) {
    return [sentences.join('')];
  }

  const out: string[] = [];
  let buf = '';
  let isFirst = true;
  for (const s of sentences) {
    const cap = isFirst ? FIRST_BATCH_MAX_CHARS : REST_BATCH_MAX_CHARS;
    if (buf && buf.length + s.length > cap) {
      out.push(buf);
      buf = s;
      isFirst = false;
    } else {
      buf = buf ? `${buf}${s}` : s;
    }
  }
  if (buf) out.push(buf);
  return out;
}

// Fish hallucinates extra syllables (the "亂念" tail) when a clip ends with
// a closing prosody tag like "[/emphasis]" instead of a terminal token. It
// tries to fill the prosody contour with random padding. Forcing every clip
// to end on plain punctuation eliminates this artifact entirely.
function ensureCleanBatchEnd(batch: string): string {
  let cleaned = batch.replace(/(\[\/?[a-z ]+\]\s*)+$/i, '').trim();
  if (cleaned && !/[。！？.?!，,、…]$/.test(cleaned)) {
    cleaned += '。';
  }
  // 2026-05-01: short clips ending on a question mark had their final syllable
  // cut off (verified on calibration fallbacks "...覺得相反？" / "...怎麼安排？"
  // — the rising-intonation tail collided with MP3 encoder padding + iOS audio
  // session teardown). Padding a trailing period gives Fish a brief
  // post-question prosody decay that survives both boundaries. Skip on long
  // clips because the extra silent tail feels sluggish and they don't exhibit
  // the artifact (more audio after the meaningful content already serves as
  // the buffer).
  if (cleaned.length <= 60 && /[？?]$/.test(cleaned)) {
    cleaned += '。';
  }
  return cleaned;
}

// ─── Fish TTS (per-sentence) ─────────────────────────────────────────────────

const FISH_TTS_URL = 'https://api.fish.audio/v1/tts';
const FISH_MAX_RETRIES = 3;
const FISH_RETRY_BASE_MS = 1000;
/** Sentinel to distinguish 429 rate-limit from generic failure. */
const FISH_RATE_LIMITED = 'FISH_RATE_LIMITED' as const;

async function fishTTSBase64(
  text: string,
  voiceId: string | null,
  language: 'en' | 'zh' | 'ja',
): Promise<string | null | typeof FISH_RATE_LIMITED> {
  const apiKey = process.env.FISH_AUDIO_API_KEY;
  if (!apiKey || !text.trim()) return null;
  const body: Record<string, unknown> = {
    text,
    format: 'mp3',
    mp3_bitrate: 128,
    latency: 'balanced',
    chunk_length: 200,
    // Match /api/voice/tts: never let Fish pick a random default speaker.
    // New users keep a stable guide voice until their own clone is ready.
    reference_id: voiceId || GUIDE_VOICE_ID,
    // Pin Fish to user's locale so the clone's training-language bias
    // doesn't leak through (JA users hit this with EN-trained clones).
    language,
  };
  const init: RequestInit = {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      model: 's2-pro',
    },
    body: JSON.stringify(body),
  };
  try {
    let r = await fetch(FISH_TTS_URL, init);
    for (let attempt = 0; attempt < FISH_MAX_RETRIES && r.status === 429; attempt++) {
      await new Promise((res) => setTimeout(res, FISH_RETRY_BASE_MS * 2 ** attempt));
      r = await fetch(FISH_TTS_URL, init);
    }
    if (r.status === 429) return FISH_RATE_LIMITED;
    if (!r.ok) {
      console.error('[tts-stream] fish error:', r.status, await r.text().catch(() => ''));
      return null;
    }
    const buf = Buffer.from(await r.arrayBuffer());
    // Chunked base64 to avoid call-stack overflow on large buffers
    const chunkSize = 8192;
    let binary = '';
    for (let i = 0; i < buf.length; i += chunkSize) {
      binary += String.fromCharCode(...buf.subarray(i, i + chunkSize));
    }
    return Buffer.from(binary, 'binary').toString('base64');
  } catch (e) {
    console.error('[tts-stream] fish fetch error:', e);
    return null;
  }
}

// ─── Display-text helper (strip tags for bubble) ─────────────────────────────

function stripTags(text: string): string {
  return text.replace(/\[\/?[a-zA-Z_ ]+\]\s*/g, '').replace(/\s{2,}/g, ' ').trim();
}

// ─── Handler ─────────────────────────────────────────────────────────────────

export async function POST(req: NextRequest) {
  const user = await getAuthedUser(req);
  if (!user) return new Response('Unauthorized', { status: 401 });

  let body: { text?: string; voiceId?: string; locale?: string };
  try {
    body = await req.json();
  } catch {
    return new Response('Invalid JSON', { status: 400 });
  }

  const text = typeof body.text === 'string' ? body.text.trim() : '';
  if (!text) return new Response('Missing text', { status: 400 });
  if (text.length > MAX_TEXT_CHARS) {
    return new Response(`text too long (${text.length} > ${MAX_TEXT_CHARS})`, { status: 400 });
  }

  const sentencesRaw = splitAll(text);
  const sentences = batchSentences(sentencesRaw);
  if (sentences.length === 0) {
    return new Response('text yielded zero sentences', { status: 400 });
  }

  // Charge credits up-front using the SAME formula as /api/voice/tts so a
  // streamed reply costs identically to a one-shot — no perverse incentive.
  const credits = Math.ceil(text.length / 1000) * CREDIT_COST.tts_per_1k_chars;
  let charge: { balance_after: number; resets_at: string };
  try {
    charge = await chargeCredits({
      userId: user.id,
      operation: 'tts',
      amount: credits,
      metadata: {
        chars: text.length,
        voice_id: body.voiceId ?? null,
        mode: 'stream',
        sentences: sentences.length,
        // DEBUG (2026-04-26): capture exact text + per-batch breakdown so we
        // can tell whether weird mid-clip vocalizations come from prosody tag
        // patterns, half-width punct in CJK runs, or specific characters Fish
        // mishandles. Truncated to keep DB rows compact.
        text_preview: text.slice(0, 400),
        batch_lens: sentences.map((s) => s.length),
      },
    });
  } catch (e) {
    if (e instanceof InsufficientCreditsError) {
      return new Response(JSON.stringify({ error: 'INSUFFICIENT_CREDITS', balance: e.balance, resets_at: e.resets_at }), { status: 402 });
    }
    return new Response((e as Error).message, { status: 500 });
  }

  const voiceId = body.voiceId ?? null;
  // Resolve Fish language hint — prefer explicit client locale, fall back to
  // text-content detection (kana ratio + CJK ratio). Without this, Fish
  // defaults to the voice clone's training language and a JA user with an
  // EN-calibrated clone gets English output even when fed Japanese text.
  const resolvedLocale = body.locale
    ? normaliseLocale(body.locale)
    : detectLocaleFromText(text);
  const fishLanguage = fishLanguageCode(resolvedLocale);
  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      const send = (event: object) =>
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));

      send({ type: 'meta', totalSentences: sentences.length, voiceId });

      let succeeded = 0;
      try {
        for (let i = 0; i < sentences.length; i++) {
          const fishSentence = ensureCleanBatchEnd(sentences[i]);
          const audioBase64 = await fishTTSBase64(fishSentence, voiceId, fishLanguage);
          if (audioBase64 === FISH_RATE_LIMITED) {
            // Concurrent-limit hit even after retry — abort the whole stream
            // so the client falls back to one-shot /api/voice/tts cleanly.
            send({ type: 'error', message: 'TTS_RATE_LIMITED', chunkIndex: i });
            break;
          }
          if (!audioBase64) {
            send({ type: 'error', message: `fish synth failed at chunk ${i}`, chunkIndex: i });
            // Continue trying remaining chunks rather than aborting; the
            // client can decide to fall back to one-shot for the tail.
            continue;
          }
          // Bubble text uses the ORIGINAL sentence (pre-tail-pad) so the
          // user doesn't see a stray "。" we tacked on for Fish prosody.
          send({
            type: 'audio',
            chunkIndex: i,
            displayText: stripTags(sentences[i]),
            audioBase64,
          });
          succeeded++;
        }
        send({
          type: 'done',
          chunks: succeeded,
          totalSentences: sentences.length,
          creditsRemaining: charge.balance_after,
          creditsResetsAt: charge.resets_at,
        });
      } catch (e) {
        send({ type: 'error', message: (e as Error).message });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Credits-Remaining': String(charge.balance_after),
      'X-Credits-Resets-At': charge.resets_at,
    },
  });
}
