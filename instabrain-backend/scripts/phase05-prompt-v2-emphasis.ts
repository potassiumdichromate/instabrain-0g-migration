/**
 * Phase 0.5 — Prompt iteration: hardened emphasis rule.
 *
 * Why this script exists:
 *   In Phase 0, Gemini 2.5 Pro consistently labelled GT [emphasis] events
 *   as [excited] (or left them untagged). Inspection of clip-02/04/08
 *   confirmed Pro DOES hear the stress, it just chooses the wrong word.
 *   This is a prompt-following bias, not a model capability gap.
 *
 *   Hypothesis: a more directive prompt that explicitly forbids using
 *   [excited] for single-word stress will recover Pro's emphasis recall
 *   without harming other tags.
 *
 *   Test: re-run only the 3 emphasis-failing clips on Pro with PROMPT_V2.
 *   Expected cost: 3 × $0.017 ≈ $0.051.
 *
 * Run:
 *   cd Instabrain/application
 *   node --env-file=.env.local --import tsx scripts/phase05-prompt-v2-emphasis.ts
 *
 * Output: scripts/validation-clips/results-prompt-v2.json (separate from
 * the Phase 0 results.json so the original baseline isn't disturbed).
 */

import { GoogleGenAI, FileState, createPartFromUri, type File as GenAIFile } from '@google/genai';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLIPS_DIR = path.join(__dirname, 'validation-clips');
const GROUND_TRUTH_PATH = path.join(CLIPS_DIR, 'ground-truth.json');
const OUTPUT_PATH = path.join(CLIPS_DIR, 'results-prompt-v2.json');

// Only the 3 clips that had emphasis events Pro missed in Phase 0.
const TARGET_CLIPS = ['clip-02.m4a', 'clip-04.m4a', 'clip-08.m4a'];
const COST_PER_CALL = 0.017; // Gemini 2.5 Pro short audio
const HARD_BUDGET_USD = 0.10; // small fence; expected ~$0.05

const CANONICAL_TAGS = [
  'thoughtful', 'excited', 'melancholy', 'nervous', 'warm', 'cold',
  'whisper', 'pause', 'chuckle', 'laugh', 'sigh', 'inhale', 'exhale',
  'emphasis', 'hesitating', 'rushed', 'measured',
  'soft', 'loud',
  'rising-intonation', 'falling-intonation', 'flat-intonation',
] as const;

/**
 * PROMPT_V2 — hardened version. Differences from Phase 0 PROMPT:
 *
 *   • New section "STRESS DISAMBIGUATION" forces a binary choice: any
 *     single-word stress → [emphasis]; whole-utterance high arousal →
 *     [excited]. The two are mutually exclusive — at the syllable level,
 *     emphasis ALWAYS wins.
 *   • Explicitly lists three positive cues for emphasis (amplitude jump,
 *     pitch jump, lengthened vowel) so the model has concrete acoustic
 *     features to look for.
 *   • Worked example with both correct and incorrect taggings.
 */
const PROMPT_V2 = `You are a voice style annotator. Listen to the audio and re-emit
its transcript with inline style tags at positions where you hear the
corresponding acoustic event.

Rules:
1. Prefer tags from this canonical list: ${CANONICAL_TAGS.join(', ')}
2. Every tag must include a timestamp in [MM:SS] format immediately before it.
3. Output strict JSON only — no prose, no markdown fences:
{
  "plain_transcript": "...",
  "tagged_transcript": "[00:03][thoughtful] So I ... [00:07][pause] [00:12][whisper] but honestly ...",
  "events": [
    {"time": "00:03", "tag": "thoughtful", "evidence": "slow onset, falling F0"}
  ]
}
4. The 'evidence' field must briefly describe the acoustic cue you heard
   (e.g. "lowered amplitude", "pitch jump on syllable", "audible exhale").

═══════════════════════════════════════════════════════════════════════════════
STRESS DISAMBIGUATION — READ THIS CAREFULLY
═══════════════════════════════════════════════════════════════════════════════

The tags [emphasis] and [excited] are NOT interchangeable. They describe
different acoustic phenomena and are mutually exclusive at the syllable
level.

[emphasis] — applied to ONE WORD or SHORT PHRASE (1-3 syllables) when:
   • Amplitude on that word is noticeably higher than surrounding words, OR
   • Pitch (F0) on that word jumps up sharply and falls afterwards, OR
   • The vowel of that word is lengthened (durational stress)
   You MUST tag with [emphasis] whenever you hear a stressed word, even if
   the surrounding sentence is otherwise calm. The 'text' field of the
   event MUST identify the stressed word.

[excited] — applied to a WHOLE UTTERANCE OR LONG PHRASE (5+ syllables)
   when the entire delivery is high-energy: faster pace, raised pitch
   throughout, increased amplitude throughout. Use this for sentence-level
   high arousal, NOT single-word stress.

CRITICAL RULE: If you detect a single stressed word, you MUST use
[emphasis], not [excited]. Using [excited] for single-word stress is
WRONG and will cause downstream failures.

WORKED EXAMPLE
Audio: speaker says "I picked up a thousand bucks!" with stress on the word
"thousand" (loud, high pitch on that one word; rest of sentence is calm).

  CORRECT:
    [00:03][emphasis] I picked up a [00:04][emphasis] thousand bucks
    events: [{"time":"00:04","tag":"emphasis","text":"thousand","evidence":"amplitude spike, F0 jump"}]

  WRONG:
    [00:03][excited] I picked up a thousand bucks
    (this is wrong because only ONE word was stressed, not the whole
    sentence — [excited] does not apply.)

═══════════════════════════════════════════════════════════════════════════════
GENERAL PRECISION RULES
═══════════════════════════════════════════════════════════════════════════════

5. If unsure about ANY tag, do NOT insert it. Precision matters more than
   recall — except for [emphasis], which is high-importance and you should
   tag whenever you hear a stressed word.
6. For pause-like events: distinguish [pause] (silence) from [thoughtful]
   (vocalized hum like 嗯...) from [hesitating] (filled, halting delivery).
7. The transcript MUST be in the same language as the audio.`;

// ─── Gemini wrappers ──────────────────────────────────────────────────────────
function mimeFor(filename: string): string {
  const ext = path.extname(filename).toLowerCase();
  switch (ext) {
    case '.m4a': case '.mp4': return 'audio/mp4';
    case '.aac': return 'audio/aac';
    case '.mp3': return 'audio/mp3';
    case '.wav': return 'audio/wav';
    case '.ogg': return 'audio/ogg';
    case '.flac': return 'audio/flac';
    default: throw new Error(`Unsupported audio extension: ${ext}`);
  }
}

async function waitForActive(genai: GoogleGenAI, file: GenAIFile, timeoutMs = 60_000): Promise<GenAIFile> {
  const start = Date.now();
  let cur = file;
  while (cur.state !== FileState.ACTIVE) {
    if (cur.state === FileState.FAILED) throw new Error(`File FAILED: ${cur.name}`);
    if (Date.now() - start > timeoutMs) throw new Error(`Timeout: ${cur.name}`);
    await new Promise((r) => setTimeout(r, 1500));
    if (!cur.name) throw new Error('File has no name');
    cur = await genai.files.get({ name: cur.name });
  }
  return cur;
}

async function captionWithV2(genai: GoogleGenAI, audioPath: string) {
  const mimeType = mimeFor(audioPath);
  let uploaded = await genai.files.upload({ file: audioPath, config: { mimeType } });
  uploaded = await waitForActive(genai, uploaded);
  if (!uploaded.uri || !uploaded.mimeType) throw new Error('Upload missing uri/mimeType');

  const response = await genai.models.generateContent({
    model: 'gemini-2.5-pro',
    contents: [
      createPartFromUri(uploaded.uri, uploaded.mimeType),
      { text: PROMPT_V2 },
    ],
    config: { responseMimeType: 'application/json' },
  });
  const raw = response.text ?? '';
  let parsed: unknown;
  try { parsed = JSON.parse(raw); }
  catch (e) { parsed = { _parse_error: (e as Error).message, _raw: raw }; }
  return { raw, parsed, uploaded_name: uploaded.name ?? '' };
}

// ─── Main ─────────────────────────────────────────────────────────────────────
async function main() {
  if (!process.env.GEMINI_API_KEY) {
    console.error('GEMINI_API_KEY missing. Run with: node --env-file=.env.local ...');
    process.exit(1);
  }
  const truthRaw = JSON.parse(await fs.readFile(GROUND_TRUTH_PATH, 'utf8')) as Record<string, unknown>;
  const truth: Record<string, { events: Array<{ time: string; tag: string; text?: string }> }> = {};
  for (const [k, v] of Object.entries(truthRaw)) {
    if (k.startsWith('_')) continue;
    truth[k] = v as never;
  }

  const estimatedCost = TARGET_CLIPS.length * COST_PER_CALL;
  console.log(`Phase 0.5 prompt v2 emphasis test`);
  console.log(`Target clips: ${TARGET_CLIPS.join(', ')}`);
  console.log(`Estimated cost: $${estimatedCost.toFixed(4)} (cap $${HARD_BUDGET_USD})`);
  if (estimatedCost > HARD_BUDGET_USD) {
    console.error('Estimated cost exceeds cap. Aborting.'); process.exit(1);
  }

  const genai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY! });

  // Build a results file in the same shape as Phase 0 results.json so the
  // relaxed analyzer can read it without modification.
  type ResultsFile = {
    generated_at: string;
    prompt_version: 'v2-emphasis-hardened';
    total_cost_usd: number;
    per_clip: Record<string, {
      ground_truth: { events: Array<{ time: string; tag: string; text?: string }>; [k: string]: unknown };
      gemini_pro?: { raw: string; parsed: unknown; cost_usd: number; uploaded_name: string };
    }>;
  };

  let existing: ResultsFile;
  try {
    existing = JSON.parse(await fs.readFile(OUTPUT_PATH, 'utf8')) as ResultsFile;
  } catch {
    existing = {
      generated_at: new Date().toISOString(),
      prompt_version: 'v2-emphasis-hardened',
      total_cost_usd: 0,
      per_clip: {},
    };
  }

  for (const clipName of TARGET_CLIPS) {
    const gt = truth[clipName];
    if (!gt) { console.warn(`Skip ${clipName}: not in ground truth`); continue; }
    const audioPath = path.join(CLIPS_DIR, clipName);
    try { await fs.access(audioPath); } catch { console.warn(`Skip ${clipName}: no audio`); continue; }

    if (existing.per_clip[clipName]?.gemini_pro) {
      console.log(`Skip ${clipName}: already in results-prompt-v2.json`);
      continue;
    }
    if (!existing.per_clip[clipName]) existing.per_clip[clipName] = { ground_truth: gt };
    existing.per_clip[clipName].ground_truth = gt;

    console.log(`→ ${clipName} → gemini-2.5-pro (PROMPT_V2)`);
    try {
      const out = await captionWithV2(genai, audioPath);
      existing.per_clip[clipName].gemini_pro = { ...out, cost_usd: COST_PER_CALL };
      existing.total_cost_usd += COST_PER_CALL;
      existing.generated_at = new Date().toISOString();
      await fs.writeFile(OUTPUT_PATH, JSON.stringify(existing, null, 2));
      console.log(`  ✓ done (cumulative: $${existing.total_cost_usd.toFixed(4)})`);
    } catch (e) {
      console.error(`  ✗ failed: ${(e as Error).message}`);
    }
  }

  console.log(`\nDone. Total spent: $${existing.total_cost_usd.toFixed(4)}`);
  console.log(`Results: ${OUTPUT_PATH}`);
  console.log(`\nNext: node --import tsx scripts/compute-precision-recall-relaxed.ts \\`);
  console.log(`        --results validation-clips/results-prompt-v2.json`);
}

main().catch((e) => { console.error(e); process.exit(1); });
