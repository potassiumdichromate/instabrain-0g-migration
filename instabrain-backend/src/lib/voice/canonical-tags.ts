/**
 * Canonical tag vocabulary for voice style captioning.
 *
 * Source: ../instabrain-ios/record/Voice_Style_Captioning_Execution_Plan.md §5.3
 * Phase 0 evidence: ../instabrain-ios/record/DEV_LOG_IB_ios.md Sessions 015–016
 *
 * Layer 1 = the fixed list below — used for distribution analytics, RLS-safe
 *           filtering, and as the schema for `voice_captions.canonical_tags`.
 * Layer 2 = the model is allowed free-form refinement inside `events[].evidence`
 *           and inside `tagged_transcript`, but the `tag` field MUST belong to
 *           CANONICAL_TAGS. The post-processing step validates this.
 *
 * EQUIVALENCE_CLASSES merges semantically-overlapping outputs from Phase 0.5
 * scoring (`compute-precision-recall-relaxed.ts`) so downstream code never has
 * to special-case "is `laugh` close enough to `chuckle`?" again.
 */

export const CANONICAL_TAGS = [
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

export type CanonicalTag = (typeof CANONICAL_TAGS)[number];

const CANONICAL_TAG_SET: ReadonlySet<string> = new Set(CANONICAL_TAGS);

export function isCanonicalTag(tag: string): tag is CanonicalTag {
  return CANONICAL_TAG_SET.has(tag);
}

/**
 * Equivalence classes — Phase 0.5 finding.
 *
 * The relaxed scorer treated each row as interchangeable when matching
 * predictions against ground truth. We re-use the same map at write-time so
 * that aggregation buckets stay consistent.
 *
 * Example: `chuckle` and `laugh` both bucket into `chuckle` for the
 * canonical_tags distribution, but the original tag is preserved in
 * `events[].tag` so that high-fidelity rendering still distinguishes them.
 */
export const EQUIVALENCE_CLASSES: Readonly<Record<CanonicalTag, CanonicalTag>> = {
  thoughtful: 'thoughtful',
  excited: 'excited',
  melancholy: 'melancholy',
  nervous: 'nervous',
  warm: 'warm',
  cold: 'cold',
  whisper: 'whisper',
  pause: 'pause',
  chuckle: 'chuckle',
  laugh: 'chuckle',         // collapse laugh→chuckle for distribution stats
  sigh: 'sigh',
  inhale: 'inhale',
  exhale: 'inhale',         // collapse exhale→inhale (breath events)
  emphasis: 'emphasis',
  hesitating: 'hesitating',
  rushed: 'rushed',
  measured: 'measured',
  soft: 'soft',
  loud: 'loud',
  'rising-intonation': 'rising-intonation',
  'falling-intonation': 'falling-intonation',
  'flat-intonation': 'flat-intonation',
};

export function bucketTag(tag: string): CanonicalTag | null {
  if (!isCanonicalTag(tag)) return null;
  return EQUIVALENCE_CLASSES[tag];
}
