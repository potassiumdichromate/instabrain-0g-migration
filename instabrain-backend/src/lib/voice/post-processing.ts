/**
 * Post-processing for raw Gemini caption output.
 *
 * Two responsibilities:
 *
 *   1. `traditionalize()` — fixes the clip-10 finding from
 *      ../instabrain-ios/record/DEV_LOG_IB_ios.md Session 016. Gemini
 *      occasionally drifts from 繁體 to 简体 mid-output on longer monologues.
 *      We force-normalize using a small character map. This is intentionally
 *      simple — for full coverage we'd add an OpenCC dependency, but the map
 *      below covers the characters that actually shipped wrong in Phase 0.
 *
 *   2. `processRawCaption()` — validates and reshapes the raw model JSON
 *      into a `ProcessedCaption` ready for DB insert. Drops events with
 *      unknown tags, computes the canonical tag distribution and the cheap
 *      style_signature aggregate that the iOS UI consumes immediately.
 */

import {
  bucketTag,
  isCanonicalTag,
  type CanonicalTag,
} from './canonical-tags';
import type {
  ProcessedCaption,
  RawGeminiCaption,
  StyleSignature,
  VoiceCaptionEvent,
} from './types';

// ─── Traditional Chinese normalization ────────────────────────────────────────
//
// Minimal s2t map covering characters Phase 0 actually leaked. Add to this map
// when new drifts surface. For broader coverage we'd switch to opencc-js, but
// it's a 200kb dep and Phase 1 doesn't need that yet.
const S2T_MAP: Readonly<Record<string, string>> = {
  '们': '們', '说': '說', '没': '沒', '过': '過', '这': '這', '那': '那',
  '会': '會', '来': '來', '时': '時', '间': '間', '问': '問', '题': '題',
  '听': '聽', '觉': '覺', '应': '應', '该': '該', '让': '讓', '给': '給',
  '后': '後', '从': '從', '为': '為', '点': '點', '当': '當', '现': '現',
  '实': '實', '业': '業', '务': '務', '设': '設', '计': '計', '产': '產',
  '动': '動', '发': '發', '种': '種', '样': '樣', '虽': '雖', '况': '況',
  '关': '關', '系': '係', '处': '處', '决': '決', '识': '識',
  '观': '觀', '众': '眾', '历': '歷', '经': '經', '济': '濟', '团': '團',
  '员': '員', '简': '簡', '单': '單', '复': '複', '杂': '雜', '满': '滿',
  '兴': '興', '欢': '歡', '迎': '迎', '门': '門', '面': '面', '体': '體',
  '验': '驗', '语': '語', '言': '言', '记': '記', '忆': '憶',
};

/**
 * Convert simplified-Chinese drift back to traditional. Untouched characters
 * (English, punctuation, traditional already, other scripts) pass through.
 */
export function traditionalize(input: string): string {
  if (!input) return input;
  let out = '';
  for (const ch of input) {
    out += S2T_MAP[ch] ?? ch;
  }
  return out;
}

// ─── Caption shaping ──────────────────────────────────────────────────────────

interface ProcessOptions {
  /** Skip traditionalize() — useful for non-Chinese audio. */
  skipTraditionalize?: boolean;
}

/**
 * Validate, normalize, and aggregate a raw Gemini caption response.
 *
 * - Unknown tags are dropped (logged to console).
 * - `tag` strings are bucketed via EQUIVALENCE_CLASSES for the distribution
 *   stat, but the original tag is preserved on `events[].tag`.
 * - All free-text fields run through `traditionalize()` unless skipped.
 */
export function processRawCaption(
  raw: RawGeminiCaption,
  opts: ProcessOptions = {}
): ProcessedCaption {
  const norm = (s: string) => (opts.skipTraditionalize ? s : traditionalize(s));

  const plain_transcript = norm(raw.plain_transcript ?? '');
  const tagged_transcript = norm(raw.tagged_transcript ?? '');

  const events: VoiceCaptionEvent[] = [];
  const distribution: Record<string, number> = {};

  for (const ev of raw.events ?? []) {
    if (!ev || typeof ev.tag !== 'string') continue;
    if (!isCanonicalTag(ev.tag)) {
      console.warn(`[voice] dropping non-canonical tag: ${ev.tag}`);
      continue;
    }
    events.push({
      time: ev.time,
      tag: ev.tag,
      text: ev.text ? norm(ev.text) : undefined,
      evidence: ev.evidence,
    });
    const bucket = bucketTag(ev.tag) ?? ev.tag;
    distribution[bucket] = (distribution[bucket] ?? 0) + 1;
  }

  return {
    plain_transcript,
    tagged_transcript,
    events,
    canonical_tags: distribution,
    style_signature: deriveStyleSignature(events, distribution),
  };
}

// ─── Cheap per-clip aggregates ────────────────────────────────────────────────

const FAST_TAGS: ReadonlySet<CanonicalTag> = new Set([
  'rushed', 'excited', 'loud', 'rising-intonation',
]);
const SLOW_TAGS: ReadonlySet<CanonicalTag> = new Set([
  'measured', 'thoughtful', 'pause', 'hesitating', 'soft',
]);

/**
 * Derive `style_signature` from the events list.
 *
 * This is intentionally heuristic — the cron-driven `voice_signatures.refresh`
 * endpoint is where richer aggregation happens. The per-clip signature exists
 * so the iOS UI has SOMETHING to render before the first cron tick.
 */
export function deriveStyleSignature(
  events: VoiceCaptionEvent[],
  distribution: Record<string, number>
): StyleSignature {
  // Top 3 tags by frequency.
  const dominant_tags = Object.entries(distribution)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([tag]) => tag as CanonicalTag);

  // Pace: count of FAST_TAGS vs SLOW_TAGS in events.
  let fast = 0;
  let slow = 0;
  for (const e of events) {
    if (FAST_TAGS.has(e.tag)) fast++;
    if (SLOW_TAGS.has(e.tag)) slow++;
  }
  let pace: StyleSignature['pace'];
  if (fast === 0 && slow === 0) pace = 'unknown';
  else if (fast > slow * 2) pace = 'brisk';
  else if (slow > fast * 2) pace = 'slow';
  else if (fast > 0 && slow > 0) pace = 'variable';
  else pace = 'measured';

  // Energy arc: bucket events into first half vs second half by [MM:SS].
  const energy_arc = deriveEnergyArc(events);

  return { dominant_tags, pace, energy_arc };
}

function timeToSeconds(time: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(time ?? '');
  if (!m) return null;
  return parseInt(m[1], 10) * 60 + parseInt(m[2], 10);
}

function deriveEnergyArc(events: VoiceCaptionEvent[]): StyleSignature['energy_arc'] {
  if (events.length < 2) return 'unknown';
  const energyOf = (tag: CanonicalTag) => {
    if (FAST_TAGS.has(tag)) return 1;
    if (SLOW_TAGS.has(tag)) return -1;
    return 0;
  };
  const stamped: Array<{ t: number; e: number }> = [];
  for (const ev of events) {
    const t = timeToSeconds(ev.time);
    if (t === null) continue;
    stamped.push({ t, e: energyOf(ev.tag) });
  }
  if (stamped.length < 2) return 'unknown';
  stamped.sort((a, b) => a.t - b.t);
  const mid = stamped[stamped.length - 1].t / 2;
  let firstHalf = 0;
  let secondHalf = 0;
  for (const { t, e } of stamped) {
    if (t < mid) firstHalf += e;
    else secondHalf += e;
  }
  if (firstHalf === 0 && secondHalf === 0) return 'flat';
  if (secondHalf > firstHalf + 1) return 'rising';
  if (firstHalf > secondHalf + 1) return 'falling';
  // Sign flips → oscillating
  let flips = 0;
  for (let i = 1; i < stamped.length; i++) {
    if (stamped[i].e !== 0 && stamped[i - 1].e !== 0 && stamped[i].e !== stamped[i - 1].e) {
      flips++;
    }
  }
  if (flips >= 2) return 'oscillating';
  return 'flat';
}
