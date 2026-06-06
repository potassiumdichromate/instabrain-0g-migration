/**
 * Big Five scoring on tagged transcripts.
 *
 * Phase 1 (this file): Gemini 2.5 Flash only — single model, single call.
 * Phase 4 (deferred):  ensemble of Gemini Flash + Claude 4.6 Sonnet + GPT-4.1
 *                      averaged per-trait, per Wright 2025.
 *
 * The Phase 4 swap is a single function replacement (`scoreBigFive` →
 * `scoreBigFiveEnsemble`) — the call site in /api/voice/signature/refresh
 * doesn't need to change. We mark the call site clearly so the upgrade
 * doesn't get lost.
 */

import { GoogleGenAI } from '@google/genai';
import type {
  BigFive,
  BigFiveRationale,
  BigFiveTraitRationale,
} from './types';

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY! });

const PROMPT_TEMPLATE = `You are a personality psychologist. Below are annotated voice transcripts
from a single speaker, with inline style tags marking acoustic events
(e.g. [whisper], [pause], [emphasis]).

Score this speaker on the Big Five traits 0-100:
- openness         (curiosity, imagination, abstract thinking)
- conscientiousness (organization, discipline, goal-orientation)
- extraversion     (sociability, energy, assertiveness)
- agreeableness    (warmth, cooperation, trust)
- neuroticism      (anxiety, emotional volatility, self-criticism)

For EACH trait:
- Cite up to 2 short quotes from the transcript as text_evidence.
- Cite up to 2 acoustic events from the inline tags as acoustic_evidence.
  Use the [tag] markers as additional signal — e.g. frequent [hesitating]
  correlates with higher neuroticism; frequent [excited] with extraversion.
- Write a one-sentence rationale linking the evidence to the score.

Output strict JSON only — no prose, no markdown fences:
{
  "openness":          {"score": 0-100, "text_evidence": ["..."], "acoustic_evidence": [{"tag":"...","text":"...","evidence":"..."}], "rationale": "..."},
  "conscientiousness": {"score": 0-100, "text_evidence": [], "acoustic_evidence": [], "rationale": "..."},
  "extraversion":      {"score": 0-100, "text_evidence": [], "acoustic_evidence": [], "rationale": "..."},
  "agreeableness":     {"score": 0-100, "text_evidence": [], "acoustic_evidence": [], "rationale": "..."},
  "neuroticism":       {"score": 0-100, "text_evidence": [], "acoustic_evidence": [], "rationale": "..."}
}

[Tagged transcripts]
{{TRANSCRIPTS}}`;

const TRAIT_KEYS = [
  'openness',
  'conscientiousness',
  'extraversion',
  'agreeableness',
  'neuroticism',
] as const;

export interface BigFiveResult {
  big_five: BigFive;
  big_five_rationale: BigFiveRationale;
  big_five_models: Record<string, BigFive>;
  big_five_convergence: number | null; // null in Phase 1 (single model)
}

/**
 * Phase 1 single-model Big Five scoring.
 * Phase 4 will replace this with `scoreBigFiveEnsemble` averaging 3 models.
 */
export async function scoreBigFive(taggedTranscripts: string): Promise<BigFiveResult> {
  if (!taggedTranscripts.trim()) {
    throw new Error('Empty transcripts passed to scoreBigFive');
  }
  const prompt = PROMPT_TEMPLATE.replace('{{TRANSCRIPTS}}', taggedTranscripts);

  const response = await ai.models.generateContent({
    model: 'gemini-2.5-flash',
    config: { responseMimeType: 'application/json', temperature: 0.3 },
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
  });

  const rawText = response.text ?? '{}';
  let parsed: Record<string, Partial<BigFiveTraitRationale>>;
  try {
    parsed = JSON.parse(rawText);
  } catch (e) {
    throw new Error(
      `Big Five JSON parse failed (${(e as Error).message}): ${rawText.slice(0, 200)}`
    );
  }

  const big_five = {} as BigFive;
  const big_five_rationale = {} as BigFiveRationale;

  for (const trait of TRAIT_KEYS) {
    const entry = parsed[trait] ?? {};
    const score = clamp(Number(entry.score ?? 50), 0, 100);
    big_five[trait] = score;
    big_five_rationale[trait] = {
      score,
      text_evidence: Array.isArray(entry.text_evidence) ? entry.text_evidence.slice(0, 2) : [],
      acoustic_evidence: Array.isArray(entry.acoustic_evidence)
        ? entry.acoustic_evidence.slice(0, 2)
        : [],
      rationale: typeof entry.rationale === 'string' ? entry.rationale : '',
    };
  }

  return {
    big_five,
    big_five_rationale,
    big_five_models: { 'gemini-2.5-flash': big_five },
    big_five_convergence: null,
  };
}

function clamp(n: number, lo: number, hi: number): number {
  if (Number.isNaN(n)) return Math.round((lo + hi) / 2);
  return Math.max(lo, Math.min(hi, Math.round(n)));
}
