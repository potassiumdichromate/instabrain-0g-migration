/**
 * Gemini audio caption orchestration.
 *
 * Mirrors `scripts/phase05-prompt-v2-emphasis.ts` but lives in `src/lib/`
 * so the production API route can reuse the same upload + parse + validate
 * pipeline that Phase 0/0.5 already proved out.
 *
 *   1. Upload audio to Gemini Files API (handles up to 9.5h, well beyond 60s).
 *   2. Poll until FileState.ACTIVE.
 *   3. Run PROMPT_V2 with `responseMimeType: application/json`.
 *   4. Parse, run through `processRawCaption()` for validation +
 *      traditionalize() + style_signature derivation.
 */

import {
  GoogleGenAI,
  FileState,
  Type,
  createPartFromBase64,
  createPartFromUri,
  type File as GenAIFile,
} from '@google/genai';
import { processRawCaption } from './post-processing';
import {
  VOICE_CAPTION_PROMPT,
  VOICE_CAPTION_PROMPT_VERSION,
} from './prompts';
import { COST_PER_CLIP } from './cost-guard';
import type {
  GeminiAudioModel,
  ProcessedCaption,
  RawGeminiCaption,
} from './types';

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY! });

const FILE_ACTIVE_TIMEOUT_MS = 60_000;
const FILE_POLL_INTERVAL_MS = 1_500;
export const FAST_TRANSCRIPT_PROMPT_VERSION = 'fast-transcript-v1';

const FAST_TRANSCRIPT_PROMPT = `Transcribe the audio for a real-time voice conversation.

Rules:
- Output the user's words in the same language they spoke. Do not translate.
- Preserve their natural phrasing, fillers, and self-corrections when audible.
- Do not add timestamps, speaker labels, emotion tags, markdown, or commentary.
- If the clip is mostly silence, return an empty string.

Return JSON only: { "plain_transcript": "..." }`;

export interface CaptionAudioInput {
  /** Raw audio bytes (typically from a multipart upload). */
  bytes: Uint8Array;
  /** Original filename — used to infer mime type and the upload display name. */
  filename: string;
  /** Optional explicit mime type override (e.g. 'audio/mp4'). */
  mimeType?: string;
}

export interface CaptionResult {
  processed: ProcessedCaption;
  raw: RawGeminiCaption;
  /** Gemini Files API name (e.g. 'files/abc123'). Useful for debugging. */
  uploaded_name: string;
  cost_usd: number;
  prompt_version: string;
}

/**
 * Upload + caption a single audio buffer with Gemini.
 *
 * Throws on transport / parsing failures so the API route returns 500.
 * Returns a fully validated, post-processed caption ready for DB insert.
 */
export async function callGeminiAudioCaption(
  input: CaptionAudioInput,
  model: GeminiAudioModel
): Promise<CaptionResult> {
  if (!process.env.GEMINI_API_KEY) {
    throw new Error('GEMINI_API_KEY not configured');
  }

  const mimeType = input.mimeType ?? mimeForFilename(input.filename);
  const blob = new Blob([new Uint8Array(input.bytes)], { type: mimeType });

  let uploaded = await ai.files.upload({
    file: blob,
    config: { mimeType, displayName: input.filename },
  });
  uploaded = await waitForActive(uploaded);

  if (!uploaded.uri || !uploaded.mimeType) {
    throw new Error('Gemini Files upload returned no uri/mimeType');
  }

  const response = await ai.models.generateContent({
    model,
    contents: [
      createPartFromUri(uploaded.uri, uploaded.mimeType),
      { text: VOICE_CAPTION_PROMPT },
    ],
    config: { responseMimeType: 'application/json' },
  });

  const rawText = response.text ?? '';
  let raw: RawGeminiCaption;
  try {
    raw = JSON.parse(rawText) as RawGeminiCaption;
  } catch (e) {
    throw new Error(
      `Gemini returned non-JSON output (${(e as Error).message}): ${rawText.slice(0, 200)}`
    );
  }
  if (!raw || typeof raw.plain_transcript !== 'string') {
    throw new Error(`Gemini output missing plain_transcript: ${rawText.slice(0, 200)}`);
  }

  const processed = processRawCaption(raw);

  return {
    processed,
    raw,
    uploaded_name: uploaded.name ?? '',
    cost_usd: COST_PER_CLIP[model],
    prompt_version: VOICE_CAPTION_PROMPT_VERSION,
  };
}

/**
 * Fast path for interactive turns.
 *
 * The full captioner extracts style tags + events for persona learning, but that
 * is too expensive to block every chat/interview reply. This helper keeps the
 * same Gemini audio understanding but sends the audio inline, asks only
 * for a plain transcript, and disables thinking. Full-fidelity style evidence
 * still comes from cold-start / refresh / explicit full-caption paths.
 */
export async function callGeminiFastTranscript(
  input: CaptionAudioInput,
  model: GeminiAudioModel = 'gemini-2.5-flash',
): Promise<{ plain_transcript: string; model: GeminiAudioModel; cost_usd: number; prompt_version: string }> {
  if (!process.env.GEMINI_API_KEY) {
    throw new Error('GEMINI_API_KEY not configured');
  }

  const mimeType = input.mimeType ?? mimeForFilename(input.filename);
  const audioBase64 = Buffer.from(input.bytes).toString('base64');

  const response = await ai.models.generateContent({
    model,
    contents: [
      createPartFromBase64(audioBase64, mimeType),
      { text: FAST_TRANSCRIPT_PROMPT },
    ],
    config: {
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          plain_transcript: { type: Type.STRING },
        },
        required: ['plain_transcript'],
      },
      ...(model === 'gemini-2.5-flash'
        ? { thinkingConfig: { thinkingBudget: 0 } }
        : {}),
      temperature: 0,
      maxOutputTokens: 1024,
    },
  });

  const rawText = response.text ?? '';
  try {
    const parsed = JSON.parse(rawText) as { plain_transcript?: unknown };
    return {
      plain_transcript: typeof parsed.plain_transcript === 'string'
        ? parsed.plain_transcript.trim()
        : '',
      model,
      cost_usd: COST_PER_CLIP[model],
      prompt_version: FAST_TRANSCRIPT_PROMPT_VERSION,
    };
  } catch (e) {
    throw new Error(
      `Gemini fast transcript returned non-JSON output (${(e as Error).message}): ${rawText.slice(0, 200)}`
    );
  }
}

// ─── helpers ──────────────────────────────────────────────────────────────────

async function waitForActive(file: GenAIFile): Promise<GenAIFile> {
  const start = Date.now();
  let current = file;
  while (current.state !== FileState.ACTIVE) {
    if (current.state === FileState.FAILED) {
      throw new Error(`Gemini file processing FAILED: ${current.name}`);
    }
    if (Date.now() - start > FILE_ACTIVE_TIMEOUT_MS) {
      throw new Error(
        `Gemini file processing timeout after ${FILE_ACTIVE_TIMEOUT_MS}ms: ${current.name}`
      );
    }
    await new Promise((r) => setTimeout(r, FILE_POLL_INTERVAL_MS));
    if (!current.name) throw new Error('Gemini file has no name to poll');
    current = await ai.files.get({ name: current.name });
  }
  return current;
}

export function mimeForFilename(filename: string): string {
  const ext = filename.toLowerCase().split('.').pop() ?? '';
  switch (ext) {
    case 'm4a':
    case 'mp4':
    case 'aac':
      // Apple's expo-av HIGH_QUALITY preset records to .m4a (AAC inside MP4 container).
      return 'audio/mp4';
    case 'mp3':
      return 'audio/mp3';
    case 'wav':
      return 'audio/wav';
    case 'ogg':
      return 'audio/ogg';
    case 'flac':
      return 'audio/flac';
    default:
      throw new Error(`Unsupported audio extension: .${ext} (${filename})`);
  }
}

/** Pick the right Gemini model for a given caption mode. */
export function modelForMode(mode: 'cold-start' | 'create' | 'refresh'): GeminiAudioModel {
  // Per plan §2: Pro for cold-start (acquisition critical), Flash thereafter.
  return mode === 'cold-start' ? 'gemini-2.5-pro' : 'gemini-2.5-flash';
}
