/**
 * Phase 0.5 — Relaxed precision/recall analyzer with diagnostic mode.
 *
 * What's different from compute-precision-recall.ts:
 *
 *   1. EQUIVALENCE CLASSES: certain canonical tags are treated as synonyms,
 *      e.g. {emphasis, excited} for single-word stress. Pro consistently
 *      labelled GT 'emphasis' as 'excited' — same acoustic event, different
 *      lexical choice. Treating them as equivalent recovers Pro's true recall.
 *
 *   2. ±2s MATCHING WINDOW (vs ±1s): the founder's hand-annotated GT has
 *      ±1s precision; Gemini's timestamps have ~±0.5–1s drift; combined
 *      tolerance must be >1s or borderline-correct events get scored 0.
 *
 *   3. PER-CLIP DIAGNOSTIC OUTPUT: for every GT event, show the closest
 *      matching prediction (or "MISS"). For every prediction not matched
 *      to a GT, list it as an "extra". This is the answer to "why are
 *      the headline numbers misleading".
 *
 *   4. STRICT vs RELAXED side-by-side: prove that the relaxation isn't
 *      just inflating numbers — show which specific events flipped from
 *      FN→TP under relaxed scoring.
 *
 * No API calls. Re-run as often as needed.
 *
 * Run:
 *   node --import tsx scripts/compute-precision-recall-relaxed.ts
 *
 *   With a custom results file (e.g. for prompt v2 output):
 *   node --import tsx scripts/compute-precision-recall-relaxed.ts \
 *     --results validation-clips/results-prompt-v2.json
 */

import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// ─── Tunables ─────────────────────────────────────────────────────────────────
const STRICT_WINDOW_SEC = 1.0;
const RELAXED_WINDOW_SEC = 2.0;

/**
 * Equivalence classes — tags inside the same class are treated as synonyms
 * during relaxed matching. The justification for each pairing is grounded
 * in the clip-by-clip diagnosis from Phase 0:
 *
 *   stress  : Pro consistently emits [excited] when GT marks [emphasis]
 *             on a single stressed word. Acoustically identical signal,
 *             different lexical preference. (Evidence: clip-02 GT 一千塊
 *             tagged [emphasis], Pro tagged [excited] at the same syllable.)
 *
 *   pause-ish: GT 'pause' covers BOTH silent pause and filled pause (嗯...).
 *             Both Pro and Flash distinguish them and emit
 *             [thoughtful] / [hesitating] for filled pauses. The founder's
 *             intent in the ground truth was "any kind of cognitive pause",
 *             so we collapse them. (Evidence: clip-03 GT pause @02 = the 嗯...
 *             at the start, which Pro tagged [thoughtful] @01.)
 *
 *   quiet   : Flash uses [soft] for amplitude reductions where Pro uses
 *             [whisper]. (Evidence: clip-01 Flash [soft] at start of secret;
 *             Pro [whisper] at the same syllable.)
 *
 *   breath  : [sigh] and [exhale] are acoustically near-identical for short
 *             clips and the canonical list separates them only by
 *             intentionality, which is hard to infer.
 *
 *   laughter: [chuckle] and [laugh] differ only by amplitude/duration; we
 *             don't enforce that distinction at this stage.
 */
const EQUIVALENCE_CLASSES: Record<string, string> = {
  emphasis: 'stress',
  excited: 'stress',

  pause: 'pause-ish',
  thoughtful: 'pause-ish',
  hesitating: 'pause-ish',

  whisper: 'quiet',
  soft: 'quiet',

  sigh: 'breath',
  exhale: 'breath',

  chuckle: 'laughter',
  laugh: 'laughter',
};

function classOf(tag: string): string {
  return EQUIVALENCE_CLASSES[tag.toLowerCase()] ?? tag.toLowerCase();
}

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
type ModelKey = 'gemini_pro' | 'gemini_flash';
const MODEL_LABELS: Record<ModelKey, string> = {
  gemini_pro: 'Gemini 2.5 Pro',
  gemini_flash: 'Gemini 2.5 Flash',
};

type MatchOutcome = {
  tp: number;
  fp: number;
  fn: number;
  // Per-event diagnostic rows for the per-clip table:
  diagnosticRows: Array<{
    kind: 'matched' | 'miss' | 'extra';
    gtEvent?: Event;
    predEvent?: Event;
    matchType?: 'exact' | 'synonym';
    timeDiff?: number;
  }>;
};

// ─── Helpers ──────────────────────────────────────────────────────────────────
function parseTime(t: string | undefined): number {
  if (!t) return NaN;
  const m = /^(\d+):(\d+(?:\.\d+)?)$/.exec(t.trim());
  if (!m) return NaN;
  return parseInt(m[1], 10) * 60 + parseFloat(m[2]);
}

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

/** Strict matcher: same tag, ±STRICT_WINDOW_SEC. (Same as the original analyzer.) */
function matchStrict(predicted: Event[], truth: Event[]): MatchOutcome {
  const usedTruth = new Set<number>();
  const rows: MatchOutcome['diagnosticRows'] = [];
  let tp = 0, fp = 0;

  const predSorted = [...predicted].sort((a, b) => parseTime(a.time) - parseTime(b.time));

  for (const p of predSorted) {
    const pSec = parseTime(p.time);
    if (Number.isNaN(pSec)) { fp++; continue; }
    let bestIdx = -1;
    let bestDist = Infinity;
    for (let i = 0; i < truth.length; i++) {
      if (usedTruth.has(i)) continue;
      if (truth[i].tag.toLowerCase() !== p.tag) continue;
      const tSec = parseTime(truth[i].time);
      if (Number.isNaN(tSec)) continue;
      const d = Math.abs(tSec - pSec);
      if (d <= STRICT_WINDOW_SEC && d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }
    if (bestIdx >= 0) {
      usedTruth.add(bestIdx);
      tp++;
    } else {
      fp++;
    }
  }
  const fn = truth.length - usedTruth.size;
  return { tp, fp, fn, diagnosticRows: rows };
}

/** Relaxed matcher: equivalence-class match, ±RELAXED_WINDOW_SEC, with diagnostic rows. */
function matchRelaxed(predicted: Event[], truth: Event[]): MatchOutcome {
  const usedTruth = new Set<number>();
  const usedPred = new Set<number>();
  const rows: MatchOutcome['diagnosticRows'] = [];

  const predSorted = [...predicted].sort((a, b) => parseTime(a.time) - parseTime(b.time));

  // First pass: greedy match each prediction to its closest unused GT.
  for (let pIdx = 0; pIdx < predSorted.length; pIdx++) {
    const p = predSorted[pIdx];
    const pSec = parseTime(p.time);
    if (Number.isNaN(pSec)) continue;
    let bestIdx = -1;
    let bestDist = Infinity;
    let bestSameClass = false;
    for (let i = 0; i < truth.length; i++) {
      if (usedTruth.has(i)) continue;
      const tSec = parseTime(truth[i].time);
      if (Number.isNaN(tSec)) continue;
      if (Math.abs(tSec - pSec) > RELAXED_WINDOW_SEC) continue;
      const sameClass = classOf(truth[i].tag) === classOf(p.tag);
      if (!sameClass) continue;
      const d = Math.abs(tSec - pSec);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
        bestSameClass = sameClass;
      }
    }
    if (bestIdx >= 0) {
      usedTruth.add(bestIdx);
      usedPred.add(pIdx);
      const exact = truth[bestIdx].tag.toLowerCase() === p.tag;
      rows.push({
        kind: 'matched',
        gtEvent: truth[bestIdx],
        predEvent: p,
        matchType: exact ? 'exact' : 'synonym',
        timeDiff: bestDist,
      });
    }
  }

  // Add unmatched GT (FN) and unmatched predictions (FP) to diagnostic rows.
  for (let i = 0; i < truth.length; i++) {
    if (!usedTruth.has(i)) {
      rows.push({ kind: 'miss', gtEvent: truth[i] });
    }
  }
  for (let pIdx = 0; pIdx < predSorted.length; pIdx++) {
    if (!usedPred.has(pIdx)) {
      rows.push({ kind: 'extra', predEvent: predSorted[pIdx] });
    }
  }

  const tp = [...usedTruth].length;
  const fp = predSorted.length - usedPred.size;
  const fn = truth.length - usedTruth.size;
  return { tp, fp, fn, diagnosticRows: rows };
}

function precisionRecall(c: Counts) {
  return {
    precision: c.tp + c.fp === 0 ? null : c.tp / (c.tp + c.fp),
    recall: c.tp + c.fn === 0 ? null : c.tp / (c.tp + c.fn),
  };
}
function fmtPct(v: number | null): string {
  return v === null ? '—' : `${(v * 100).toFixed(1)}%`;
}

// ─── CLI ──────────────────────────────────────────────────────────────────────
function parseArgs(): { resultsPath: string } {
  const args = process.argv.slice(2);
  let resultsPath = path.join(__dirname, 'validation-clips', 'results.json');
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--results' && args[i + 1]) {
      const p = args[++i];
      resultsPath = path.isAbsolute(p) ? p : path.join(__dirname, p);
    }
  }
  return { resultsPath };
}

// ─── Main ─────────────────────────────────────────────────────────────────────
async function main() {
  const { resultsPath } = parseArgs();
  let results: ResultsFile;
  try {
    results = JSON.parse(await fs.readFile(resultsPath, 'utf8')) as ResultsFile;
  } catch {
    console.error(`Could not read ${resultsPath}`);
    process.exit(1);
  }

  // Roll-ups
  const strictTotals: Record<ModelKey, Counts> = {
    gemini_pro: { tp: 0, fp: 0, fn: 0 },
    gemini_flash: { tp: 0, fp: 0, fn: 0 },
  };
  const relaxedTotals: Record<ModelKey, Counts> = {
    gemini_pro: { tp: 0, fp: 0, fn: 0 },
    gemini_flash: { tp: 0, fp: 0, fn: 0 },
  };

  // Per-clip diagnostic stash
  type ClipDiag = Record<string, Record<ModelKey, MatchOutcome | null>>;
  const perClipDiag: ClipDiag = {};

  let scoredClips = 0;
  for (const [clipName, clipData] of Object.entries(results.per_clip)) {
    const truth = extractEvents({ events: clipData.ground_truth.events });
    if (truth.length === 0) continue;
    scoredClips++;
    perClipDiag[clipName] = { gemini_pro: null, gemini_flash: null };

    for (const m of ['gemini_pro', 'gemini_flash'] as ModelKey[]) {
      const out = clipData[m];
      if (!out) continue;
      const pred = extractEvents(out.parsed);

      const strict = matchStrict(pred, truth);
      const relaxed = matchRelaxed(pred, truth);

      strictTotals[m].tp += strict.tp;
      strictTotals[m].fp += strict.fp;
      strictTotals[m].fn += strict.fn;
      relaxedTotals[m].tp += relaxed.tp;
      relaxedTotals[m].fp += relaxed.fp;
      relaxedTotals[m].fn += relaxed.fn;

      perClipDiag[clipName][m] = relaxed;
    }
  }

  // ─── Print report ───────────────────────────────────────────────────────────
  console.log(`# Voice Captioning — Phase 0.5 Relaxed Analysis Report\n`);
  console.log(`Generated: ${new Date().toISOString()}`);
  console.log(`Results file: ${path.relative(process.cwd(), resultsPath)}`);
  console.log(`Strict window: ±${STRICT_WINDOW_SEC}s, exact tag`);
  console.log(`Relaxed window: ±${RELAXED_WINDOW_SEC}s, equivalence class`);
  console.log(`Equivalence classes:`);
  const classMembers: Record<string, string[]> = {};
  for (const [tag, cls] of Object.entries(EQUIVALENCE_CLASSES)) {
    (classMembers[cls] ??= []).push(tag);
  }
  for (const [cls, members] of Object.entries(classMembers)) {
    console.log(`  ${cls}: { ${members.join(', ')} }`);
  }
  console.log(`Clips scored: ${scoredClips}\n`);

  console.log(`## Headline: strict vs relaxed\n`);
  console.log(`| Model | Mode | TP | FP | FN | Precision | Recall |`);
  console.log(`|---|---|---:|---:|---:|---:|---:|`);
  for (const m of ['gemini_pro', 'gemini_flash'] as ModelKey[]) {
    const s = strictTotals[m]; const r = relaxedTotals[m];
    const sPR = precisionRecall(s); const rPR = precisionRecall(r);
    console.log(`| ${MODEL_LABELS[m]} | strict | ${s.tp} | ${s.fp} | ${s.fn} | ${fmtPct(sPR.precision)} | ${fmtPct(sPR.recall)} |`);
    console.log(`| ${MODEL_LABELS[m]} | **relaxed** | **${r.tp}** | ${r.fp} | **${r.fn}** | **${fmtPct(rPR.precision)}** | **${fmtPct(rPR.recall)}** |`);
  }

  // ─── Per-clip diagnostic ────────────────────────────────────────────────────
  console.log(`\n## Per-clip diagnostic (relaxed matching)\n`);
  for (const [clipName, byModel] of Object.entries(perClipDiag)) {
    console.log(`### ${clipName}`);
    for (const m of ['gemini_pro', 'gemini_flash'] as ModelKey[]) {
      const diag = byModel[m];
      if (!diag) { console.log(`  ${MODEL_LABELS[m]}: (no output)`); continue; }
      console.log(`  **${MODEL_LABELS[m]}**`);
      const matched = diag.diagnosticRows.filter((r) => r.kind === 'matched');
      const misses = diag.diagnosticRows.filter((r) => r.kind === 'miss');
      const extras = diag.diagnosticRows.filter((r) => r.kind === 'extra');
      for (const r of matched) {
        const synFlag = r.matchType === 'synonym' ? ` [synonym: ${r.gtEvent!.tag}↔${r.predEvent!.tag}]` : '';
        console.log(`    ✓ GT [${r.gtEvent!.time}][${r.gtEvent!.tag}] ← pred [${r.predEvent!.time}][${r.predEvent!.tag}] (Δ${r.timeDiff!.toFixed(1)}s)${synFlag}`);
      }
      for (const r of misses) {
        console.log(`    ✗ GT [${r.gtEvent!.time}][${r.gtEvent!.tag}] — MISS`);
      }
      for (const r of extras) {
        console.log(`    + extra [${r.predEvent!.time}][${r.predEvent!.tag}]`);
      }
    }
    console.log('');
  }

  // ─── Gate decision (relaxed) ────────────────────────────────────────────────
  const proR = precisionRecall(relaxedTotals.gemini_pro).recall ?? 0;
  const flashR = precisionRecall(relaxedTotals.gemini_flash).recall ?? 0;

  console.log(`## Gate decision (under relaxed scoring)\n`);
  console.log(`Pro relaxed recall:   ${(proR * 100).toFixed(1)}%`);
  console.log(`Flash relaxed recall: ${(flashR * 100).toFixed(1)}%\n`);

  let decision: string;
  if (flashR >= 0.7 && proR >= 0.7) {
    decision = '✅ **PROCEED** with the allocation matrix as-is.';
  } else if (proR >= 0.7 && flashR >= 0.4) {
    decision = '⚠️ **USE PRO ONLY** for paid scenarios. Flash recall too low.';
  } else if (proR >= 0.7) {
    decision = '⚠️ **PRO-ONLY (Flash <40%)**. Re-cost projection at $0.017/clip.';
  } else {
    decision = '🛑 **STOP** even under relaxed scoring. Fall back to Hume Prosody.';
  }
  console.log(decision);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
