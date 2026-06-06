/**
 * Big Five → PersonaDimensions mapping.
 *
 * Maps 0-100 Big Five trait scores to 0-10 personality dimensions used
 * by the voice-chat prompt template to control Fish Audio emotion tag
 * density and selection.
 *
 * Mapping rationale (Costa & McCrae 1992, DeYoung 2015):
 *   Expressiveness ← Extraversion (vocal energy) + Openness (variety)
 *   Warmth         ← Agreeableness (social warmth) + Extraversion (approach)
 *   Humor          ← Openness (playfulness) + Extraversion (sociability)
 *   Directness     ← Conscientiousness (structure) + low Agreeableness (bluntness)
 *   Emotional Depth← Neuroticism (sensitivity) + Openness (introspection)
 *
 * These weights were chosen so each Big Five trait contributes to at least
 * 2 dimensions, and no single trait dominates the entire output space.
 */

export interface BigFiveInput {
  openness: number;
  conscientiousness: number;
  extraversion: number;
  agreeableness: number;
  neuroticism: number;
}

export interface VoicePersonaDimensions {
  expressiveness: number;
  warmth: number;
  humor: number;
  directness: number;
  emotional_depth: number;
}

/**
 * Pure function — no I/O, no LLM call. O(1) constant time.
 * Input: Big Five scores 0-100. Output: dimensions 0-10.
 */
export function bigFiveToDimensions(bf: BigFiveInput): VoicePersonaDimensions {
  const clamp = (v: number) => Math.round(Math.max(0, Math.min(10, v)));

  return {
    expressiveness: clamp((bf.extraversion * 0.6 + bf.openness * 0.4) / 10),
    warmth: clamp((bf.agreeableness * 0.7 + bf.extraversion * 0.3) / 10),
    humor: clamp((bf.openness * 0.5 + bf.extraversion * 0.5) / 10),
    directness: clamp(
      (bf.conscientiousness * 0.5 +
        (100 - bf.agreeableness) * 0.3 +
        (100 - bf.neuroticism) * 0.2) /
        10
    ),
    emotional_depth: clamp(
      (bf.neuroticism * 0.4 +
        bf.openness * 0.3 +
        (100 - bf.conscientiousness) * 0.3) /
        10
    ),
  };
}
