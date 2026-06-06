/**
 * Intensity — the missing first-class control axis from exp-02.
 *
 * Confidence is the dominant slider in `sliderDelta`. We compress all the
 * deltas into a single `intensity ∈ 0..10` value that drives BOTH:
 *   1. The L1 rewrite prompt (different prompt block per tier)
 *   2. The L2 prosody-tag camp selection (assertive / neutral / hesitant)
 *
 * Without this, sliderDelta.confidence=3 vs confidence=10 produced
 * indistinguishable audio because frameworks always injected the same tags
 * and Gemini got only a vague "if confidence > 0..." hint.
 */

export type TagCamp = 'assertive' | 'neutral' | 'hesitant';

export interface IntensityProfile {
  level: number;            // 0–10
  camp: TagCamp;
  /** Banned bracket tags for this camp — must be stripped from L2 output. */
  bannedTags: readonly string[];
  /** Tags this camp is required to inject (with min counts). */
  requiredTags: readonly { tag: string; min: number }[];
  /** Hedge tokens to delete (level ≥ 7) or to preserve/inject (level ≤ 3). */
  hedgeTokens: readonly string[];
  /** Short user-facing label, e.g. "強信版 8/10". */
  label: string;
}

const HEDGES = [
  '其實', '可能', '我想', '好像', '應該',
  '還有', '然後', '希望', '想要', '試試看',
  '覺得', '差不多', '吧', '啦', '之類的',
  '基本上', '老實說',
] as const;

const ASSERTIVE_BANNED = ['hesitating', 'thoughtful', 'soft', 'nervous', 'pause'] as const;
const ASSERTIVE_REQUIRED = [
  { tag: 'measured', min: 1 },
  { tag: 'emphasis', min: 4 },
  { tag: 'loud', min: 1 },
] as const;

const HESITANT_BANNED = ['measured', 'emphasis', 'loud', 'excited', 'falling-intonation'] as const;
const HESITANT_REQUIRED = [
  { tag: 'hesitating', min: 3 },
  { tag: 'thoughtful', min: 2 },
  { tag: 'soft', min: 2 },
  { tag: 'pause', min: 1 },
] as const;

const NEUTRAL_BANNED: readonly string[] = [];
const NEUTRAL_REQUIRED = [
  { tag: 'emphasis', min: 1 },
] as const;

/**
 * Compress slider deltas → 0..10 confidence intensity.
 *
 * confidence is the primary axis. directness/pace boost it (decisive +
 * punchy = projects more confidence). humor- / warmth+ are independent
 * dimensions that don't change confidence amplitude.
 *
 * Mapping rationale: scenarios.ts caps individual dial values at ±3, so a
 * pure confidence=2 is the typical "interview coach" preset. Multiply
 * roughly by 3 to land on 6–7 (assertive but not screaming).
 */
export function computeIntensity(slider: {
  confidence?: number;
  directness?: number;
  pace?: number;
} | undefined | null): number {
  const conf = slider?.confidence ?? 0;
  const direct = slider?.directness ?? 0;
  const pace = slider?.pace ?? 0;
  // Baseline 5 (neutral). Slider points push toward 0 or 10.
  const raw = 5 + conf * 1.6 + direct * 0.6 + pace * 0.3;
  return Math.max(0, Math.min(10, Math.round(raw)));
}

export function pickTagCamp(level: number): TagCamp {
  if (level >= 7) return 'assertive';
  if (level <= 3) return 'hesitant';
  return 'neutral';
}

export function intensityProfile(level: number): IntensityProfile {
  const camp = pickTagCamp(level);
  const bannedTags =
    camp === 'assertive' ? ASSERTIVE_BANNED
    : camp === 'hesitant' ? HESITANT_BANNED
    : NEUTRAL_BANNED;
  const requiredTags =
    camp === 'assertive' ? ASSERTIVE_REQUIRED
    : camp === 'hesitant' ? HESITANT_REQUIRED
    : NEUTRAL_REQUIRED;
  const labelMap: Record<TagCamp, string> = {
    assertive: '強信版',
    neutral: '平衡版',
    hesitant: '溫柔版',
  };
  return {
    level,
    camp,
    bannedTags,
    requiredTags,
    hedgeTokens: HEDGES,
    label: `${labelMap[camp]} ${level}/10`,
  };
}

export const HEDGE_TOKENS = HEDGES;
