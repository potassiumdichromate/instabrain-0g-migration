/**
 * Phase 0 — Voice Style Captioning validation experiment
 *
 * Source plan: instabrain-ios/record/Voice_Style_Captioning_Execution_Plan.md §0.2
 *
 * Purpose:
 *   Send each ground-truth audio clip to BOTH Gemini 2.5 Pro and Gemini 2.5 Flash,
 *   ask for an inline-tagged transcript, and write the raw responses to results.json
 *   so a separate analysis script can compute precision/recall offline (without
 *   re-spending Gemini credits if you want to tweak the metric).
 *
 * Run:
 *   cd Instabrain/application
 *   node --env-file=.env.local --import tsx scripts/validate-gemini-audio-captioning.ts
 *
 * Or process a single clip while tuning the prompt:
 *   node --env-file=.env.local --import tsx \
 *     scripts/validate-gemini-audio-captioning.ts --clip clip-01.m4a --model flash
 *
 * Cost guard:
 *   - Per the plan, full 10-clip run costs ~$0.23 (Pro $0.17 + Flash $0.06).
 *   - The script aborts if estimated total exceeds $0.50.
 *   - Results are written incrementally — a mid-run crash never loses spent budget.
 */

import { GoogleGenAI, FileState, createPartFromUri, type File as GenAIFile } from '@google/genai';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// ─── Paths ────────────────────────────────────────────────────────────────────
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLIPS_DIR = path.join(__dirname, 'validation-clips');
const GROUND_TRUTH_PATH = path.join(CLIPS_DIR, 'ground-truth.json');
const RESULTS_PATH = path.join(CLIPS_DIR, 'results.json');

// ─── Cost model (USD per clip, from the plan §2) ──────────────────────────────
// These are nominal sticker prices; the script tracks an estimate, not an invoice.
const COST_PER_CLIP = {
  'gemini-2.5-pro': 0.017,
  'gemini-2.5-flash': 0.006,
} as const;
const HARD_BUDGET_USD = 0.5;

// ─── Canonical tag list (must match the plan §5.3) ────────────────────────────
const CANONICAL_TAGS = [
  // Emotional tone
  'thoughtful', 'excited', 'melancholy', 'nervous', 'warm', 'cold',
  // Vocal behaviors
  'whisper', 'pause', 'chuckle', 'laugh', 'sigh', 'inhale', 'exhale',
  // Delivery style
  'emphasis', 'hesitating', 'rushed', 'measured',
  // Volume
  'soft', 'loud',
  // Intonation
  'rising-intonation', 'falling-intonation', 'flat-intonation',
] as const;

const PROMPT = `You are a voice style annotator. Listen to the audio and re-emit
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
4. If unsure, do NOT insert a tag. Precision matters more than recall.
5. The 'evidence' field should briefly describe the acoustic cue you heard
   (e.g. "lowered amplitude", "audible exhale", "stress on first syllable").`;

// ─── CLI flags ────────────────────────────────────────────────────────────────
type ModelChoice = 'pro' | 'flash' | 'both';
function parseArgs() {
  const args = process.argv.slice(2);
  let onlyClip: string | null = null;
  let model: ModelChoice = 'both';
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--clip' && args[i + 1]) {
      onlyClip = args[++i];
    } else if (args[i] === '--model' && args[i + 1]) {
      const v = args[++i];
      if (v === 'pro' || v === 'flash' || v === 'both') model = v;
    }
  }
  return { onlyClip, model };
}

// ─── Mime type inference ──────────────────────────────────────────────────────
function mimeFor(filename: string): string {
  const ext = path.extname(filename).toLowerCase();
  switch (ext) {
    case '.m4a': return 'audio/mp4';
    case '.mp4': return 'audio/mp4';
    case '.aac': return 'audio/aac';
    case '.mp3': return 'audio/mp3';
    case '.wav': return 'audio/wav';
    case '.ogg': return 'audio/ogg';
    case '.flac': return 'audio/flac';
    default:
      throw new Error(`Unsupported audio extension: ${ext} (${filename})`);
  }
}

// ─── Wait until uploaded file is ACTIVE ───────────────────────────────────────
async function waitForActive(genai: GoogleGenAI, file: GenAIFile, timeoutMs = 60_000): Promise<GenAIFile> {
  const start = Date.now();
  let current = file;
  while (current.state !== FileState.ACTIVE) {
    if (current.state === FileState.FAILED) {
      throw new Error(`File processing FAILED: ${current.name}`);
    }
    if (Date.now() - start > timeoutMs) {
      throw new Error(`File processing timeout after ${timeoutMs}ms: ${current.name}`);
    }
    await new Promise((r) => setTimeout(r, 1500));
    if (!current.name) throw new Error('File has no name to poll');
    current = await genai.files.get({ name: current.name });
  }
  return current;
}

// ─── Upload + caption a single clip with one model ────────────────────────────
async function captionClip(
  genai: GoogleGenAI,
  audioPath: string,
  model: 'gemini-2.5-pro' | 'gemini-2.5-flash'
): Promise<{ raw: string; parsed: unknown; uploadedName: string }> {
  const mimeType = mimeFor(audioPath);
  let uploaded = await genai.files.upload({
    file: audioPath,
    config: { mimeType },
  });
  uploaded = await waitForActive(genai, uploaded);

  if (!uploaded.uri || !uploaded.mimeType) {
    throw new Error(`Upload missing uri/mimeType for ${audioPath}`);
  }

  const response = await genai.models.generateContent({
    model,
    contents: [
      createPartFromUri(uploaded.uri, uploaded.mimeType),
      { text: PROMPT },
    ],
    config: { responseMimeType: 'application/json' },
  });

  const raw = response.text ?? '';
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (e) {
    parsed = { _parse_error: (e as Error).message, _raw: raw };
  }

  return { raw, parsed, uploadedName: uploaded.name ?? '' };
}

// ─── Incremental results file (resume-safe) ───────────────────────────────────
type GroundTruthEntry = { filename: string; events: Array<{ time: string; tag: string; text?: string }>; [k: string]: unknown };
type ResultsFile = {
  generated_at: string;
  total_cost_usd: number;
  per_clip: Record<string, {
    ground_truth: GroundTruthEntry;
    gemini_pro?: { raw: string; parsed: unknown; cost_usd: number; uploaded_name: string };
    gemini_flash?: { raw: string; parsed: unknown; cost_usd: number; uploaded_name: string };
    error?: string;
  }>;
};

async function loadOrInitResults(): Promise<ResultsFile> {
  try {
    const txt = await fs.readFile(RESULTS_PATH, 'utf8');
    return JSON.parse(txt) as ResultsFile;
  } catch {
    return { generated_at: new Date().toISOString(), total_cost_usd: 0, per_clip: {} };
  }
}

async function saveResults(results: ResultsFile): Promise<void> {
  results.generated_at = new Date().toISOString();
  await fs.writeFile(RESULTS_PATH, JSON.stringify(results, null, 2));
}

// ─── Main ─────────────────────────────────────────────────────────────────────
async function main() {
  if (!process.env.GEMINI_API_KEY) {
    console.error('GEMINI_API_KEY missing. Run with: node --env-file=.env.local ...');
    process.exit(1);
  }

  const { onlyClip, model } = parseArgs();
  const truthRaw = JSON.parse(await fs.readFile(GROUND_TRUTH_PATH, 'utf8')) as Record<string, unknown>;

  // Filter out the _README block and any non-clip keys.
  const truth: Record<string, GroundTruthEntry> = {};
  for (const [k, v] of Object.entries(truthRaw)) {
    if (k.startsWith('_')) continue;
    truth[k] = v as GroundTruthEntry;
  }

  const clipNames = onlyClip ? [onlyClip] : Object.keys(truth);
  const models: Array<'gemini-2.5-pro' | 'gemini-2.5-flash'> =
    model === 'pro' ? ['gemini-2.5-pro']
    : model === 'flash' ? ['gemini-2.5-flash']
    : ['gemini-2.5-pro', 'gemini-2.5-flash'];

  // Estimate cost up front and bail if it crosses the hard cap.
  const estimatedCost = clipNames.length * models.reduce((sum, m) => sum + COST_PER_CLIP[m], 0);
  console.log(`Estimated total cost: $${estimatedCost.toFixed(4)} (${clipNames.length} clips × ${models.length} model${models.length > 1 ? 's' : ''})`);
  if (estimatedCost > HARD_BUDGET_USD) {
    console.error(`Estimated cost $${estimatedCost.toFixed(4)} exceeds HARD_BUDGET_USD $${HARD_BUDGET_USD}. Aborting.`);
    process.exit(1);
  }

  const results = await loadOrInitResults();
  const genai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY! });

  for (const clipName of clipNames) {
    const gt = truth[clipName];
    if (!gt) {
      console.warn(`Skip ${clipName}: not in ground-truth.json`);
      continue;
    }
    const audioPath = path.join(CLIPS_DIR, clipName);
    try {
      await fs.access(audioPath);
    } catch {
      console.warn(`Skip ${clipName}: audio file not found at ${audioPath}`);
      continue;
    }

    if (!results.per_clip[clipName]) {
      results.per_clip[clipName] = { ground_truth: gt };
    } else {
      // Refresh ground_truth in case the founder edited it between runs.
      results.per_clip[clipName].ground_truth = gt;
    }

    for (const m of models) {
      const slot = m === 'gemini-2.5-pro' ? 'gemini_pro' : 'gemini_flash';
      if (results.per_clip[clipName][slot]) {
        console.log(`Skip ${clipName} on ${m}: already in results.json (delete the entry to re-run).`);
        continue;
      }

      console.log(`→ ${clipName} → ${m}`);
      try {
        const { raw, parsed, uploadedName } = await captionClip(genai, audioPath, m);
        results.per_clip[clipName][slot] = {
          raw,
          parsed,
          cost_usd: COST_PER_CLIP[m],
          uploaded_name: uploadedName,
        };
        results.total_cost_usd += COST_PER_CLIP[m];
        await saveResults(results); // incremental write
        console.log(`  ✓ done (cumulative cost: $${results.total_cost_usd.toFixed(4)})`);
      } catch (e) {
        const msg = (e as Error).message;
        console.error(`  ✗ ${m} failed: ${msg}`);
        results.per_clip[clipName].error = (results.per_clip[clipName].error ?? '') + `[${m}] ${msg}\n`;
        await saveResults(results);
      }
    }
  }

  console.log(`\nDone. Total estimated cost: $${results.total_cost_usd.toFixed(4)}`);
  console.log(`Results: ${RESULTS_PATH}`);
  console.log(`\nNext: node --import tsx scripts/compute-precision-recall.ts`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
