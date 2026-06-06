/**
 * Voice Signature aggregation — pure functions, no I/O.
 *
 * Source plan: ../instabrain-ios/record/Voice_Style_Captioning_Execution_Plan.md §5.2 + §7
 *
 * Inputs:  the last N rows from `voice_captions` for one creator
 * Outputs: the fields written to `voice_signatures`
 *
 * Phase 1 keeps the heuristics simple — pace_profile and energy_arc are
 * derived from per-clip style_signature buckets, not from raw acoustic
 * features. Phase 4 swaps these out for the LLM-derived ensemble.
 */

import type { CanonicalTag } from './canonical-tags';
import type { VoiceCaptionEvent, VoiceSignaturePayload } from './types';

export interface CaptionRow {
  creator_id: string;
  audio_duration_sec: number;
  canonical_tags: Record<string, number>;
  events: VoiceCaptionEvent[];
  style_signature: {
    dominant_tags?: CanonicalTag[];
    pace?: 'slow' | 'measured' | 'brisk' | 'variable' | 'unknown';
    energy_arc?: 'rising' | 'falling' | 'flat' | 'oscillating' | 'unknown';
  } | null;
  tagged_transcript: string;
  plain_transcript: string;
}

/**
 * Combine N captions into a single voice_signatures payload.
 * Returns `null` Big Five fields — those are populated by the ensemble
 * (Phase 1: Gemini Flash only, Phase 4: 3-model average).
 */
export function aggregateCaptions(
  creatorId: string,
  rows: CaptionRow[]
): Omit<VoiceSignaturePayload, 'big_five' | 'big_five_rationale' | 'big_five_convergence' | 'big_five_models'> {
  const sample_count = rows.length;
  const total_duration_sec = rows.reduce((s, r) => s + (r.audio_duration_sec || 0), 0);

  // ─── Tag distribution (frequency-normalized to a probability vector) ────────
  const totals: Record<string, number> = {};
  let grandTotal = 0;
  for (const row of rows) {
    for (const [tag, count] of Object.entries(row.canonical_tags ?? {})) {
      totals[tag] = (totals[tag] ?? 0) + count;
      grandTotal += count;
    }
  }
  const canonical_tag_distribution: Record<string, number> = {};
  if (grandTotal > 0) {
    for (const [tag, count] of Object.entries(totals)) {
      canonical_tag_distribution[tag] = +(count / grandTotal).toFixed(4);
    }
  }

  // ─── Pace profile (vote across per-clip style_signature.pace) ───────────────
  const paceVotes: Record<string, number> = {};
  for (const row of rows) {
    const p = row.style_signature?.pace;
    if (!p || p === 'unknown') continue;
    paceVotes[p] = (paceVotes[p] ?? 0) + 1;
  }
  let pace_profile: VoiceSignaturePayload['pace_profile'] = 'unknown';
  const slowVotes = (paceVotes.slow ?? 0) + (paceVotes.measured ?? 0);
  const briskVotes = paceVotes.brisk ?? 0;
  const variableVotes = paceVotes.variable ?? 0;
  if (slowVotes + briskVotes + variableVotes > 0) {
    if (variableVotes > slowVotes && variableVotes > briskVotes) {
      pace_profile = 'variable';
    } else if (briskVotes > slowVotes) {
      pace_profile = 'brisk';
    } else {
      pace_profile = 'slow-measured';
    }
  }

  // ─── Energy arc (vote across per-clip style_signature.energy_arc) ───────────
  const arcVotes: Record<string, number> = {};
  for (const row of rows) {
    const a = row.style_signature?.energy_arc;
    if (!a || a === 'unknown') continue;
    arcVotes[a] = (arcVotes[a] ?? 0) + 1;
  }
  let energy_arc: VoiceSignaturePayload['energy_arc'] = 'unknown';
  const risingVotes = arcVotes.rising ?? 0;
  const fallingVotes = arcVotes.falling ?? 0;
  const flatVotes = arcVotes.flat ?? 0;
  const oscVotes = arcVotes.oscillating ?? 0;
  if (risingVotes + fallingVotes + flatVotes + oscVotes > 0) {
    if (oscVotes >= Math.max(risingVotes, fallingVotes, flatVotes)) {
      energy_arc = 'oscillating';
    } else if (risingVotes > fallingVotes && risingVotes > flatVotes) {
      energy_arc = 'low-to-high';
    } else if (fallingVotes > risingVotes && fallingVotes > flatVotes) {
      energy_arc = 'high-to-low';
    } else {
      energy_arc = 'flat';
    }
  }

  return {
    creator_id: creatorId,
    sample_count,
    total_duration_sec,
    canonical_tag_distribution,
    pace_profile,
    energy_arc,
    mind_filter_scores: null, // Phase 4 will populate from Big Five.
  };
}

/**
 * Concatenate the tagged transcripts of N captions for downstream LLM scoring.
 * Caps total chars to keep prompt budgets predictable.
 */
export function concatTaggedTranscripts(rows: CaptionRow[], maxChars = 8000): string {
  const out: string[] = [];
  let used = 0;
  for (let i = 0; i < rows.length; i++) {
    const block = `--- Clip ${i + 1} ---\n${rows[i].tagged_transcript ?? ''}`;
    if (used + block.length > maxChars) break;
    out.push(block);
    used += block.length;
  }
  return out.join('\n\n');
}
