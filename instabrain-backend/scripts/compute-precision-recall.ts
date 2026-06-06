/**
 * Phase 0 — Precision/Recall analysis for the Voice Style Captioning validator.
 *
 * Source plan: instabrain-ios/record/Voice_Style_Captioning_Execution_Plan.md §0.3
 *
 * Purpose:
 *   Read scripts/validation-clips/results.json (produced by
 *   validate-gemini-audio-captioning.ts), compare each model's predicted events
 *   against the hand-annotated ground truth, and compute:
 *     - per-tag precision / recall
 *     - overall precision / recall per model
 *     - gate decision per the plan §4 table
 *
 * Run:
 *   node --import tsx scripts/compute-precision-recall.ts
 *
 * No API calls. No cost. Re-run as often as you want while tweaking metrics.
 */

import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const RESULTS_PATH = path.join(__dirname, 'validation-clips', 'results.json');

// Match tolerance: a predicted event must fall within ±MATCH_WINDOW_SEC of a
// ground-truth event of the SAME tag for it to count as a true positive.
const MATCH_WINDOW_SEC = 1.0;

// ─── Types ────────────────────────────────────────────────────────────────────
type Event = { time: string; tag: string; text?: string; evidence?: string };

type ResultsFile = {
  per_clip: Record<string, {
    ground_truth: { events: Event[]; [k: string]: unknown };
    gemini_pro?: { parsed: unknown };
    gemini_flash?: { parsed: unknown };
  }>;
  total_cost_usd: number;
};

type Counts = { tp: number; fp: number; fn: number };

// ─── Helpers ──────────────────────────────────────────────────────────────────

/** "MM:SS" or "M:SS" → seconds. Returns NaN if unparseable. */
function parseTime(t: string | undefined): number {
  if (!t) return NaN;
  const m = /^(\d+):(\d+(?:\.\d+)?)$/.exec(t.trim());
  if (!m) return NaN;
  return parseInt(m[1], 10) * 60 + parseFloat(m[2]);
}

/** Pull a normalized Event[] from a model's parsed JSON output (best-effort). */
function extractEvents(parsed: unknown): Event[] {
  if (!parsed || typeof parsed !== 'object') return [];
  const obj = parsed as Record<string, unknown>;
  const arr = obj.events;
  if (!Array.isArray(arr)) return [];
  const out: Event[] = [];
  for (const ev of arr) {
    if (!ev || typeof ev !== 'object') continue;
    const e = ev as Record<string, unknown>;
    const time = typeof e.time === 'string' ? e.time : '';
    const tag = typeof e.tag === 'string' ? e.tag.toLowerCase().trim() : '';
    if (!tag) continue;
    out.push({ time, tag });
  }
  return out;
}

/** Greedy match: for each predicted event of tag T, match the nearest unmatched
 *  GT event of tag T within the window. Earliest-prediction-first. */
function matchEvents(predicted: Event[], truth: Event[]): { tp: number; fp: number; fn: number; perTag: Record<string, Counts> } {
  const perTag: Record<string, Counts> = {};
  const usedTruth = new Set<number>();

  const bump = (tag: string, key: keyof Counts) => {
    perTag[tag] = perTag[tag] ?? { tp: 0, fp: 0, fn: 0 };
    perTag[tag][key]++;
  };

  // Sort predictions by time so earlier ones get first pick.
  const predSorted = [...predicted].sort((a, b) => parseTime(a.time) - parseTime(b.time));

  for (const p of predSorted) {
    const pSec = parseTime(p.time);
    if (Number.isNaN(pSec)) {
      bump(p.tag, 'fp');
      continue;
    }
    // Find the closest unmatched GT event of the same tag within window.
    let bestIdx = -1;
    let bestDist = Infinity;
    for (let i = 0; i < truth.length; i++) {
      if (usedTruth.has(i)) continue;
      if (truth[i].tag.toLowerCase() !== p.tag) continue;
      const tSec = parseTime(truth[i].time);
      if (Number.isNaN(tSec)) continue;
      const d = Math.abs(tSec - pSec);
      if (d <= MATCH_WINDOW_SEC && d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }
    if (bestIdx >= 0) {
      usedTruth.add(bestIdx);
      bump(p.tag, 'tp');
    } else {
      bump(p.tag, 'fp');
    }
  }

  // Any unmatched GT events become false negatives.
  for (let i = 0; i < truth.length; i++) {
    if (usedTruth.has(i)) continue;
    bump(truth[i].tag.toLowerCase(), 'fn');
  }

  let tp = 0, fp = 0, fn = 0;
  for (const c of Object.values(perTag)) { tp += c.tp; fp += c.fp; fn += c.fn; }
  return { tp, fp, fn, perTag };
}

function pct(num: number, denom: number): string {
  if (denom === 0) return '—';
  return `${((num / denom) * 100).toFixed(1)}%`;
}

function precisionRecall(c: { tp: number; fp: number; fn: number }) {
  return {
    precision: c.tp + c.fp === 0 ? null : c.tp / (c.tp + c.fp),
    recall: c.tp + c.fn === 0 ? null : c.tp / (c.tp + c.fn),
  };
}

function fmtPct(v: number | null): string {
  return v === null ? '—' : `${(v * 100).toFixed(1)}%`;
}

// ─── Main ─────────────────────────────────────────────────────────────────────

type ModelKey = 'gemini_pro' | 'gemini_flash';
const MODEL_LABELS: Record<ModelKey, string> = {
  gemini_pro: 'Gemini 2.5 Pro',
  gemini_flash: 'Gemini 2.5 Flash',
};

async function main() {
  let results: ResultsFile;
  try {
    results = JSON.parse(await fs.readFile(RESULTS_PATH, 'utf8')) as ResultsFile;
  } catch (e) {
    console.error(`Could not read ${RESULTS_PATH}`);
    console.error(`Run validate-gemini-audio-captioning.ts first.`);
    process.exit(1);
  }

  const modelTotals: Record<ModelKey, Counts> = {
    gemini_pro: { tp: 0, fp: 0, fn: 0 },
    gemini_flash: { tp: 0, fp: 0, fn: 0 },
  };
  const modelPerTag: Record<ModelKey, Record<string, Counts>> = {
    gemini_pro: {},
    gemini_flash: {},
  };

  let scoredClips = 0;

  for (const [clipName, clipData] of Object.entries(results.per_clip)) {
    const truthEvents = extractEvents({ events: clipData.ground_truth.events });
    if (truthEvents.length === 0) continue;
    scoredClips++;

    for (const m of ['gemini_pro', 'gemini_flash'] as ModelKey[]) {
      const modelOutput = clipData[m];
      if (!modelOutput) continue;
      const predicted = extractEvents(modelOutput.parsed);
      const match = matchEvents(predicted, truthEvents);

      modelTotals[m].tp += match.tp;
      modelTotals[m].fp += match.fp;
      modelTotals[m].fn += match.fn;

      for (const [tag, c] of Object.entries(match.perTag)) {
        modelPerTag[m][tag] = modelPerTag[m][tag] ?? { tp: 0, fp: 0, fn: 0 };
        modelPerTag[m][tag].tp += c.tp;
        modelPerTag[m][tag].fp += c.fp;
        modelPerTag[m][tag].fn += c.fn;
      }
    }
  }

  // ─── Print report ───────────────────────────────────────────────────────────
  console.log(`# Voice Captioning — Phase 0 Validation Report\n`);
  console.log(`Generated: ${new Date().toISOString()}`);
  console.log(`Match window: ±${MATCH_WINDOW_SEC}s, same tag required`);
  console.log(`Clips scored: ${scoredClips}`);
  console.log(`Total Gemini spend: $${results.total_cost_usd.toFixed(4)}\n`);

  console.log(`## Overall\n`);
  console.log(`| Model | TP | FP | FN | Precision | Recall |`);
  console.log(`|---|---:|---:|---:|---:|---:|`);
  for (const m of ['gemini_pro', 'gemini_flash'] as ModelKey[]) {
    const t = modelTotals[m];
    const pr = precisionRecall(t);
    console.log(`| ${MODEL_LABELS[m]} | ${t.tp} | ${t.fp} | ${t.fn} | ${fmtPct(pr.precision)} | ${fmtPct(pr.recall)} |`);
  }

  console.log(`\n## Per tag\n`);
  // Union of tag sets across both models so missing tags still show up.
  const tagSet = new Set<string>();
  for (const m of ['gemini_pro', 'gemini_flash'] as ModelKey[]) {
    for (const tag of Object.keys(modelPerTag[m])) tagSet.add(tag);
  }
  const tags = Array.from(tagSet).sort();
  console.log(`| Tag | Pro P | Pro R | Pro TP/FP/FN | Flash P | Flash R | Flash TP/FP/FN |`);
  console.log(`|---|---:|---:|---|---:|---:|---|`);
  for (const tag of tags) {
    const pro = modelPerTag.gemini_pro[tag] ?? { tp: 0, fp: 0, fn: 0 };
    const flash = modelPerTag.gemini_flash[tag] ?? { tp: 0, fp: 0, fn: 0 };
    const proPR = precisionRecall(pro);
    const flashPR = precisionRecall(flash);
    console.log(
      `| ${tag} | ${fmtPct(proPR.precision)} | ${fmtPct(proPR.recall)} | ${pro.tp}/${pro.fp}/${pro.fn} | ${fmtPct(flashPR.precision)} | ${fmtPct(flashPR.recall)} | ${flash.tp}/${flash.fp}/${flash.fn} |`
    );
  }

  // ─── Gate decision (plan §4) ────────────────────────────────────────────────
  const proR = precisionRecall(modelTotals.gemini_pro).recall ?? 0;
  const flashR = precisionRecall(modelTotals.gemini_flash).recall ?? 0;

  console.log(`\n## Gate decision\n`);
  console.log(`Pro recall:   ${(proR * 100).toFixed(1)}%`);
  console.log(`Flash recall: ${(flashR * 100).toFixed(1)}%\n`);

  let decision: string;
  if (flashR >= 0.7 && proR >= 0.7) {
    decision = '✅ **PROCEED** with the allocation matrix as-is (Pro for cold-start, Flash for steady-state).';
  } else if (proR >= 0.7 && flashR >= 0.4) {
    decision = '⚠️ **USE PRO ONLY**. Flash recall is too low; re-cost the projection at $0.017/clip across all scenarios.';
  } else {
    decision = '🛑 **STOP**. Both models miss too many events. Fall back to Hume Prosody for style + Gemini text-only for Big Five (per the plan §2 fallback ladder).';
  }
  console.log(decision);

  console.log(`\n---`);
  console.log(`Copy the markdown above into record/DEV_LOG_IB_ios.md under the Phase 0 milestone entry.`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
