/**
 * Map a user's voice signature (Big Five + pace + arc) onto the 5-bar
 * Mirror stage HUD (CONF / WARM / HUMOR / CLAR / PRES), then layer the
 * current scenario's sliderDelta on top so each session shows a different
 * profile.
 *
 * Why this lives in lib/ and not the component:
 *   • The same mapping is needed when (eventually) we want to render the
 *     "current vs target" overlay or to log scenario-time stats to DB.
 *   • Pure function = easy to unit-test and tweak coefficients without
 *     touching JSX.
 *
 * Coefficient rationale (BigFive → 5 stats):
 *   CONF  = 0.5·extraversion + 0.5·(100-neuroticism)
 *   WARM  = agreeableness
 *   HUMOR = 0.6·openness + 0.4·extraversion
 *   CLAR  = conscientiousness
 *   PRES  = 0.4·extraversion + 0.3·openness + 0.3·(100-neuroticism)
 *
 * Pace bumps CLAR (slow-measured = +0.1, brisk = -0.05).
 * Energy arc bumps PRES (rising = +0.1, flat = -0.05, falling = -0.1).
 *
 * Then sliderDelta (-3..+3 per axis) maps to bars at ~0.08 per point,
 * so a +2 confidence ask bumps CONF by ~16%.
 */

import type { MirrorStats } from '@/components/stage/StatHUD';
import type { ScenarioDef } from '@/constants/scenarios';
import type { BigFive, VoiceSignature } from './voice';

const NEUTRAL_STATS: MirrorStats = {
  confidence: 0.5,
  warmth: 0.5,
  humor: 0.5,
  clarity: 0.5,
  presence: 0.5,
};

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

function baselineFromBigFive(b: BigFive): MirrorStats {
  const o = b.openness / 100;
  const c = b.conscientiousness / 100;
  const e = b.extraversion / 100;
  const a = b.agreeableness / 100;
  const n = b.neuroticism / 100;
  return {
    confidence: e * 0.5 + (1 - n) * 0.5,
    warmth: a,
    humor: o * 0.6 + e * 0.4,
    clarity: c,
    presence: e * 0.4 + o * 0.3 + (1 - n) * 0.3,
  };
}

function paceBump(pace: string | null | undefined): number {
  switch (pace) {
    case 'slow-measured':
    case 'measured':
    case 'slow': return 0.10;
    case 'brisk': return -0.05;
    default: return 0;
  }
}

function arcBump(arc: string | null | undefined): number {
  switch (arc) {
    case 'rising': return 0.10;
    case 'oscillating': return 0.05;
    case 'flat': return -0.05;
    case 'falling': return -0.10;
    default: return 0;
  }
}

/**
 * Returns the baseline stats for this user (no scenario delta applied).
 * Used by chat scenario (which has zero delta) and as the input to
 * applyScenarioDelta.
 */
export function statsFromSignature(sig: VoiceSignature | null): MirrorStats {
  if (!sig?.big_five) return NEUTRAL_STATS;
  const base = baselineFromBigFive(sig.big_five);
  base.clarity = clamp01(base.clarity + paceBump(sig.pace_profile));
  base.presence = clamp01(base.presence + arcBump(sig.energy_arc));
  return {
    confidence: clamp01(base.confidence),
    warmth: clamp01(base.warmth),
    humor: clamp01(base.humor),
    clarity: base.clarity,
    presence: base.presence,
  };
}

/**
 * Layer a scenario's sliderDelta on top of the user's baseline. Each
 * delta point shifts the bar by ~8% so a +2 ask is visibly different
 * but not pegged to the rail.
 */
export function applyScenarioDelta(
  base: MirrorStats,
  delta: ScenarioDef['sliderDelta'],
): MirrorStats {
  const dConf = (delta.confidence ?? 0) * 0.08;
  const dWarm = (delta.warmth ?? 0) * 0.08;
  const dHumor = (delta.humor ?? 0) * 0.08;
  // Clarity is bumped by directness (clearer = blunter) AND pace (faster
  // pace usually demands clearer enunciation).
  const dClar = ((delta.directness ?? 0) + (delta.pace ?? 0) * 0.5) * 0.08;
  // Presence is bumped by emotional depth (vulnerable = more present)
  // and a bit of warmth.
  const dPres = ((delta.emotionalDepth ?? 0) + (delta.warmth ?? 0) * 0.3) * 0.08;
  return {
    confidence: clamp01(base.confidence + dConf),
    warmth: clamp01(base.warmth + dWarm),
    humor: clamp01(base.humor + dHumor),
    clarity: clamp01(base.clarity + dClar),
    presence: clamp01(base.presence + dPres),
  };
}

/** Convenience: signature + scenario → final stats in one call. */
export function statsForScenario(
  sig: VoiceSignature | null,
  scenario: ScenarioDef,
): MirrorStats {
  return applyScenarioDelta(statsFromSignature(sig), scenario.sliderDelta);
}
