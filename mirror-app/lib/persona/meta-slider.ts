/**
 * Meta-slider → Big Five delta 映射
 * 見 doc/ARCHITECTURE.md §3
 *
 * 使用者拉動 Tier 1 slider 時，此函數反推 Big Five delta，
 * 讓既有 bigFiveToDimensions() + personaToVAD() pipeline 自然運作。
 */

export interface BigFiveInput {
  openness: number; // 0-100
  conscientiousness: number;
  extraversion: number;
  agreeableness: number;
  neuroticism: number;
}

export interface MetaSliderDelta {
  confidence?: number; // -10 to +10 (relative to baseline 5)
  warmth?: number;
  humor?: number;
  directness?: number;
  emotionalDepth?: number;
}

const clamp = (v: number, min = 0, max = 100) => Math.max(min, Math.min(max, v));

export function metaSliderToBigFive(
  base: BigFiveInput,
  deltas: MetaSliderDelta
): BigFiveInput {
  const d = {
    confidence: deltas.confidence ?? 0,
    warmth: deltas.warmth ?? 0,
    humor: deltas.humor ?? 0,
    directness: deltas.directness ?? 0,
    emotionalDepth: deltas.emotionalDepth ?? 0,
  };

  return {
    openness: clamp(
      base.openness + 3 * d.humor + 2 * d.emotionalDepth
    ),
    conscientiousness: clamp(
      base.conscientiousness + 3 * d.confidence + 3 * d.directness - 1 * d.emotionalDepth
    ),
    extraversion: clamp(
      base.extraversion + 2 * d.confidence + 1 * d.warmth + 2 * d.humor
    ),
    agreeableness: clamp(
      base.agreeableness + 4 * d.warmth - 2 * d.directness
    ),
    neuroticism: clamp(
      base.neuroticism - 3 * d.confidence + 2 * d.emotionalDepth
    ),
  };
}
