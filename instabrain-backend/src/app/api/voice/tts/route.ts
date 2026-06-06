/**
 * POST /api/voice/tts
 *
 * Fish Audio S2-Pro text-to-speech proxy, credit-gated.
 *
 * Body:
 *   {
 *     text: string,               // required; supports Fish bracket tags like [measured]
 *     voiceId?: string,           // optional — user's cloned voice id
 *     format?: 'mp3' | 'wav',     // default 'mp3'
 *   }
 *
 * Cost: ceil(chars / 1000) * CREDIT_COST.tts_per_1k_chars
 * Charged BEFORE the Fish call. On upstream failure the user loses credits;
 * for MVP that's acceptable (MVP > refund complexity).
 *
 * Returns raw audio stream. Headers include X-Credits-Remaining.
 */

import { NextRequest, NextResponse } from 'next/server';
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

export async function POST(req: NextRequest) {
  const user = await getAuthedUser(req);
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  let body: {
    text?: string;
    voiceId?: string;
    format?: 'mp3' | 'wav';
    locale?: string;
  };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const text = typeof body.text === 'string' ? body.text.trim() : '';
  if (!text) return NextResponse.json({ error: 'Missing text' }, { status: 400 });
  if (text.length > MAX_TEXT_CHARS) {
    return NextResponse.json(
      { error: `text too long (${text.length} > ${MAX_TEXT_CHARS})` },
      { status: 400 },
    );
  }

  const apiKey = process.env.FISH_AUDIO_API_KEY;
  if (!apiKey) {
    return NextResponse.json({ error: 'TTS not configured' }, { status: 500 });
  }

  const format = body.format === 'wav' ? 'wav' : 'mp3';
  const chars = text.length;
  const credits = Math.ceil(chars / 1000) * CREDIT_COST.tts_per_1k_chars;

  let charge;
  try {
    charge = await chargeCredits({
      userId: user.id,
      operation: 'tts',
      amount: credits,
      metadata: { chars, voice_id: body.voiceId ?? null, format },
    });
  } catch (e) {
    if (e instanceof InsufficientCreditsError) {
      return NextResponse.json(
        { error: 'INSUFFICIENT_CREDITS', balance: e.balance, resets_at: e.resets_at },
        { status: 402 },
      );
    }
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }

  // Mirror's "guide voice" — used as the fallback whenever the caller has
  // no cloned voice yet (typically: new users mid-calibration). Without
  // this, Fish picks its own default speaker, which:
  //   • rotates between voices (different speaker each calibration round
  //     was a real user complaint), and
  //   • defaults to a Mainland-accent speaker (also reported by users).
  // Hardcoded to the founder's voice clone for now — a known-good Taiwan
  // register that ALSO gives the app a consistent "host" sound during
  // onboarding. Once the user finishes calibration, their own clone takes
  // over automatically (frontend passes their voice_id from `users` row).
  // Override at deploy time with FISH_GUIDE_VOICE_ID env var if needed.
  const GUIDE_VOICE_ID = process.env.FISH_GUIDE_VOICE_ID
    ?? 'b340fd7c23504a1c9917bcb5284a968e'; // Serin's voice clone

  // Tail-pad short clips ending in a question mark — same fix as
  // /api/voice/tts-stream (see ensureCleanBatchEnd there). Without this,
  // 17-30-char Chinese clips like "...覺得相反？" lose the final syllable
  // because rising-intonation tail collides with MP3 encoder padding +
  // iOS audio session teardown.
  const fishText = text.length <= 60 && /[？?]$/.test(text) ? `${text}。` : text;

  // Resolve language for Fish so it doesn't fall back to the voice clone's
  // training language (JA users with EN-calibrated clones were getting
  // English output even when fed Japanese text — that was the user-reported
  // bug). Trust client-provided `locale` first; otherwise detect from text.
  const resolvedLocale = body.locale
    ? normaliseLocale(body.locale)
    : detectLocaleFromText(fishText);
  const fishLanguage = fishLanguageCode(resolvedLocale);

  const fishBody: Record<string, unknown> = {
    text: fishText,
    format,
    mp3_bitrate: 128,
    latency: 'balanced',
    chunk_length: 200,
    reference_id: body.voiceId || GUIDE_VOICE_ID,
    language: fishLanguage,
  };

  const response = await fishTTSWithRetry(fishBody, apiKey);

  if (response.status === 429) {
    return NextResponse.json(
      { error: 'TTS_RATE_LIMITED', retryAfterMs: 3000 },
      { status: 429 },
    );
  }
  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    console.error('Fish TTS upstream error:', response.status, errText);
    return NextResponse.json(
      { error: `Fish Audio error: ${response.status} — ${errText}` },
      { status: 502 },
    );
  }

  const audioBuffer = await response.arrayBuffer();
  return new NextResponse(audioBuffer, {
    headers: {
      'Content-Type': `audio/${format}`,
      'Content-Length': String(audioBuffer.byteLength),
      'X-Credits-Remaining': String(charge.balance_after),
      'X-Credits-Resets-At': charge.resets_at,
    },
  });
}

// ─── helpers ──────────────────────────────────────────────────────────────────

const FISH_TTS_URL = 'https://api.fish.audio/v1/tts';
const FISH_MAX_RETRIES = 3;
const FISH_RETRY_BASE_MS = 1000;

/** Up to 3 retries with exponential backoff (1 s → 2 s → 4 s) on 429. */
async function fishTTSWithRetry(
  body: Record<string, unknown>,
  apiKey: string,
): Promise<Response> {
  const init: RequestInit = {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      model: 's2-pro',
    },
    body: JSON.stringify(body),
  };
  let res = await fetch(FISH_TTS_URL, init);
  for (let attempt = 0; attempt < FISH_MAX_RETRIES && res.status === 429; attempt++) {
    await new Promise((r) => setTimeout(r, FISH_RETRY_BASE_MS * 2 ** attempt));
    res = await fetch(FISH_TTS_URL, init);
  }
  return res;
}
