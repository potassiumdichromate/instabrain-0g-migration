import { authedFetch } from './api';
import type { ScenarioDef } from '@/constants/scenarios';

export interface ScenarioOptimizeResult {
  caption_id: string;
  scenario_id: string;
  /** Framework ID applied to this rewrite (STAR, NARRATIVE_ARC, ...). */
  framework: string;
  /** Human-readable framework label for the take card kicker. */
  framework_label: string;
  /** When scenario=interview and a profile exists: "Google L5 SWE", null otherwise. */
  audience_label: string | null;
  slider_delta: ScenarioDef['sliderDelta'];
  original: string;
  original_audio_url: string | null;   // short-lived signed URL for playback
  optimized: string;
  optimized_tagged: string;
  adjustments: string[];
  /** Per-framework coaching tips (4 strings) — display under adjustments. */
  coaching_tips: string[];
  /** 3-5 delivery tips TAILORED to this specific text ("『主導』要重音"),
   *  distinct from the generic framework coaching_tips. Shown in the
   *  mock-interview panel after Mirror reads the optimized version. */
  delivery_tips: string[];
  /** Spoken coaching version of delivery_tips. Visual UI still shows bullets;
   *  TTS uses this warmer, conversational script. */
  coaching_script?: string;
  original_score: number;
  /** strong | fair | weak | needs-practice — derived from original_score. */
  score_tier: 'strong' | 'fair' | 'weak' | 'needs-practice';
  /** Human-readable tier label for the take card badge ("原音強度 弱"). */
  score_label: string;
  /** 'ok' | 'fallback_original' — when fallback, the optimized text is just
   *  the transcript and Mirror should warn the user. */
  optimization_status: 'ok' | 'fallback_original';
  optimization_warning: string | null;
  /** Intensity 0..10 — drives prompt tier + L2 prosody camp. */
  intensity_level: number;
  /** assertive (≥7) | neutral | hesitant (≤3). */
  intensity_camp: 'assertive' | 'neutral' | 'hesitant';
  /** Human label for take card badge ("強信版 8/10"). */
  intensity_label: string;
  /** Key terms LLM picked, deterministically wrapped with [emphasis]. */
  emphasis_terms: string[];
  /** Per-tag counts in optimized_tagged — telemetry / debug. */
  tag_counts: Record<string, number>;
}

export async function optimizeScenario(
  captionId: string,
  sliderDelta: ScenarioDef['sliderDelta'],
) {
  return authedFetch<ScenarioOptimizeResult>({
    path: '/api/scenario/optimize',
    body: { captionId, sliderDelta },
  });
}

/** Text-only sibling used by both typed and voice-transcript paths in v3.
 *  v3 (Day 4): added `mode` (shadow vs critique) and `replyLocale` (cross-lingual
 *  practice) — both are forwarded to backend `/api/scenario/optimize-text`.
 *
 *  Why we route both text AND voice through this in v3 (instead of using
 *  `/optimize` for voice): it lets us pick mode + replyLocale per-call.
 *  The voice-tag analysis from `/optimize` is sacrificed — accept for now,
 *  re-add via mode param to the audio route later if quality drops. */
export async function optimizeText(args: {
  text: string;
  scenarioId: string;
  sliderDelta: ScenarioDef['sliderDelta'];
  locale?: 'en' | 'zh-TW' | 'ja';
  /** v3: explicit reply-language (cross-lingual practice).
   *  Higher precedence than `locale`. */
  replyLocale?: 'en' | 'zh-TW' | 'ja';
  /** v3: 'shadow' = full rewrite + tips (default). 'critique' = tips only,
   *  optimized field equals original (no shadow audio). */
  mode?: 'shadow' | 'critique';
  /** v4.6 (2026-04-29): when called from a follow-up turn, pass the question
   *  + opener excerpt so the backend prompt becomes Q-aware. Without this,
   *  the rewrite ignores what the user is actually being asked. When `text`
   *  is shorter than the normal min-length, this also enables PREVIEW mode
   *  (Mirror generates a sample answer to the Q + Q-approach coaching). */
  followupContext?: {
    question: string;
    opener_excerpt?: string;
  };
}) {
  return authedFetch<Omit<ScenarioOptimizeResult, 'caption_id' | 'original_audio_url' | 'original_score' | 'score_tier' | 'score_label'> & {
    mode?: 'shadow' | 'critique';
    reply_locale?: 'en' | 'zh-TW' | 'ja';
  }>({
    path: '/api/scenario/optimize-text',
    body: args,
  });
}
