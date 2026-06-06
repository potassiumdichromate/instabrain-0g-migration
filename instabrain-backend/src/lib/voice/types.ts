/**
 * Shared TypeScript types for the voice style captioning pipeline.
 *
 * Mirrors the SQL schema in supabase/migrations/20260409_voice_captions.sql.
 * The DB is the source of truth — these types are duplicates kept in sync by
 * hand. If schema changes, update both files in the same commit.
 */
import type { CanonicalTag } from './canonical-tags';

export type CaptionMode = 'cold-start' | 'create' | 'refresh';

export type GeminiAudioModel = 'gemini-2.5-pro' | 'gemini-2.5-flash';

/** A single acoustic event Gemini detected in the audio. */
export interface VoiceCaptionEvent {
  /** [MM:SS] timestamp of the event onset. */
  time: string;
  /** Canonical tag (validated against CANONICAL_TAGS). */
  tag: CanonicalTag;
  /** The transcript word(s) the event applies to. Required for `emphasis`. */
  text?: string;
  /** Acoustic cue Gemini used to make the call (Layer 4 evidence). */
  evidence?: string;
}

/** Raw Gemini JSON output, before post-processing. */
export interface RawGeminiCaption {
  plain_transcript: string;
  tagged_transcript: string;
  events: Array<{
    time: string;
    tag: string;
    text?: string;
    evidence?: string;
  }>;
}

/** Cleaned + validated caption that can safely round-trip to the DB. */
export interface ProcessedCaption {
  plain_transcript: string;
  tagged_transcript: string;
  events: VoiceCaptionEvent[];
  canonical_tags: Record<string, number>;
  style_signature: StyleSignature;
}

/** Cheap per-clip aggregate computed at insert time (no LLM call). */
export interface StyleSignature {
  dominant_tags: CanonicalTag[];
  pace: 'slow' | 'measured' | 'brisk' | 'variable' | 'unknown';
  energy_arc: 'rising' | 'falling' | 'flat' | 'oscillating' | 'unknown';
}

/** Server response payload from POST /api/voice/caption. */
export interface VoiceCaptionResponse {
  id: string;
  mode: CaptionMode;
  model: GeminiAudioModel;
  plain_transcript: string;
  tagged_transcript: string;
  canonical_tags: Record<string, number>;
  events: VoiceCaptionEvent[];
  style_signature: StyleSignature;
  cost_usd: number;
  prompt_version: string;
}

/** Aggregate written to voice_signatures by /api/voice/signature/refresh. */
export interface VoiceSignaturePayload {
  creator_id: string;
  sample_count: number;
  total_duration_sec: number;
  canonical_tag_distribution: Record<string, number>;
  pace_profile: 'slow-measured' | 'brisk' | 'variable' | 'unknown';
  energy_arc: 'low-to-high' | 'high-to-low' | 'flat' | 'oscillating' | 'unknown';
  big_five: BigFive | null;
  big_five_rationale: BigFiveRationale | null;
  big_five_convergence: number | null;
  big_five_models: Record<string, BigFive> | null;
  mind_filter_scores: Record<string, number> | null;
}

export interface BigFive {
  openness: number;
  conscientiousness: number;
  extraversion: number;
  agreeableness: number;
  neuroticism: number;
}

/** Layer 4 application 4 — structured Big Five evidence (Session 016). */
export interface BigFiveTraitRationale {
  score: number;
  text_evidence: string[];
  acoustic_evidence: Array<{ tag: CanonicalTag; text?: string; evidence?: string }>;
  rationale: string;
}

export type BigFiveRationale = Record<keyof BigFive, BigFiveTraitRationale>;
