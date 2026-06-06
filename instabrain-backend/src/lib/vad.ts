/**
 * Persona-to-VAD mapping layer.
 *
 * Maps Instabrain's 8 personality dimensions (1-10) to a VAD vector,
 * then translates to Fish Audio S2-Pro emotion tags.
 *
 * Coefficients derived from Nature 2024 personality-speech correlation study
 * (2,045 participants, Big Five → acoustic feature correlation).
 * Reference: TTS_Emotion_Control_Deep_Research.md §8.3
 */

export interface VADVector {
  valence: number;   // -1 to 1: negative ↔ positive
  arousal: number;   // -1 to 1: calm ↔ energetic
  dominance: number; // -1 to 1: submissive ↔ dominant
}

export interface PersonaDimensions {
  expressiveness: number;
  curiosity_level: number;
  warmth: number;
  directness: number;
  openness_to_challenge: number;
  emotional_depth: number;
  analytical_tendency: number;
  humor: number;
}

// Mind Filter VAD offsets — shift the base persona VAD for each filter
const FILTER_VAD_OFFSETS: Record<string, Partial<VADVector>> = {
  deep:         { arousal: -0.15, dominance: 0.10 },
  casual:       { valence: 0.10, arousal: -0.05 },
  passionate:   { arousal: 0.20, valence: 0.10 },
  vulnerable:   { valence: -0.10, dominance: -0.20 },
  storytelling:  { arousal: 0.05 },
  custom:       {},
};

/**
 * Convert 8 personality dimensions (1-10 scale) to a VAD vector.
 * Each dimension contributes to VAD with empirically-derived weights.
 */
export function personaToVAD(dims: PersonaDimensions): VADVector {
  const norm = (v: number) => (v - 1) / 9;

  const valence =
    0.30 * norm(dims.warmth) +
    0.25 * norm(dims.humor) +
    0.20 * norm(dims.emotional_depth) +
    0.15 * norm(dims.expressiveness) +
    0.10 * norm(dims.curiosity_level);

  const arousal =
    0.35 * norm(dims.expressiveness) +
    0.25 * norm(dims.curiosity_level) +
    0.20 * norm(dims.humor) +
    0.10 * norm(dims.directness) +
    0.10 * norm(dims.openness_to_challenge);

  const dominance =
    0.30 * norm(dims.directness) +
    0.25 * norm(dims.analytical_tendency) +
    0.20 * norm(dims.openness_to_challenge) +
    0.15 * norm(dims.expressiveness) +
    0.10 * norm(dims.emotional_depth);

  return {
    valence: valence * 2 - 1,
    arousal: arousal * 2 - 1,
    dominance: dominance * 2 - 1,
  };
}

/**
 * Apply Mind Filter offset to base VAD vector.
 */
export function applyFilterOffset(base: VADVector, mindFilter: string): VADVector {
  const offset = FILTER_VAD_OFFSETS[mindFilter] || {};
  return {
    valence: clamp(base.valence + (offset.valence || 0), -1, 1),
    arousal: clamp(base.arousal + (offset.arousal || 0), -1, 1),
    dominance: clamp(base.dominance + (offset.dominance || 0), -1, 1),
  };
}

/**
 * Convert VAD vector to Fish Audio S2-Pro emotion tags.
 * Returns 2-4 tags optimized for the VAD position.
 */
export function vadToFishTags(vad: VADVector): string[] {
  const tags: string[] = [];

  // Arousal axis — energy level
  if (vad.arousal > 0.3) {
    tags.push('[excited]');
    if (vad.arousal > 0.6) tags.push('[emphasis]');
  } else if (vad.arousal < -0.3) {
    tags.push('[pause]');
    if (vad.arousal < -0.6) tags.push('[whisper]');
  }

  // Valence axis — positive/negative
  if (vad.valence > 0.3) {
    tags.push(vad.valence > 0.6 ? '[laugh]' : '[excited]');
  } else if (vad.valence < -0.3) {
    tags.push(vad.valence < -0.6 ? '[sigh]' : '[pause]');
  }

  // Dominance axis — assertive/tentative
  if (vad.dominance > 0.4) {
    tags.push('[emphasis]');
  } else if (vad.dominance < -0.3) {
    tags.push('[whisper]');
  }

  // Deduplicate
  const unique = [...new Set(tags)];

  // Ensure at least one tag
  if (unique.length === 0) unique.push('[pause]');

  // Cap at 4 tags
  return unique.slice(0, 4);
}

/**
 * Convert Hume AI prosody emotions to a VAD offset vector.
 * Used to modulate TTS based on the creator's emotional state at Mind Post creation.
 */
export function humeToVADOffset(emotions: Record<string, number>): VADVector {
  const get = (key: string) => emotions[key] || 0;

  const valence =
    0.30 * get('Joy') + 0.20 * get('Love') + 0.15 * get('Amusement') + 0.10 * get('Hope')
    - 0.30 * get('Sadness') - 0.20 * get('Anger') - 0.15 * get('Anxiety') - 0.10 * get('Nostalgia');

  const arousal =
    0.35 * get('Excitement') + 0.20 * get('Anger') + 0.15 * get('Surprise')
    - 0.35 * get('Calmness') - 0.20 * get('Contemplation');

  const dominance =
    0.30 * get('Determination') + 0.25 * get('Pride') + 0.15 * get('Admiration')
    - 0.35 * get('Anxiety') - 0.20 * get('Confusion');

  // Scale to small offsets (these modify, not replace, the persona VAD)
  return {
    valence: clamp(valence * 0.5, -0.3, 0.3),
    arousal: clamp(arousal * 0.5, -0.3, 0.3),
    dominance: clamp(dominance * 0.5, -0.3, 0.3),
  };
}

/**
 * Full pipeline with Hume emotion data included.
 * persona dims + mind filter + hume emotions → VAD + Fish tags
 */
export function fullVADPipeline(
  dims: PersonaDimensions,
  mindFilter: string,
  humeEmotions?: Record<string, number> | null,
): { vad: VADVector; tags: string[] } {
  let vad = personaToVAD(dims);
  vad = applyFilterOffset(vad, mindFilter);

  if (humeEmotions && Object.keys(humeEmotions).length > 0) {
    const humeOffset = humeToVADOffset(humeEmotions);
    vad = {
      valence: clamp(vad.valence + humeOffset.valence, -1, 1),
      arousal: clamp(vad.arousal + humeOffset.arousal, -1, 1),
      dominance: clamp(vad.dominance + humeOffset.dominance, -1, 1),
    };
  }

  return { vad, tags: vadToFishTags(vad) };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
