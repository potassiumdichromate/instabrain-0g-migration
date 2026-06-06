/**
 * Bracket-tag injector for Fish Audio S2-Pro TTS.
 *
 * Produces the *paired* syntax exp-02 proved works:
 *   [emphasis]關鍵詞[/emphasis]   — word-level prosodic stress
 *   [loud] 我確信...[/loud]        — segment-level loudness
 *   [measured] 大家好...           — sentence-level pace marker (single)
 *
 * Previous prod was injecting unclosed `[emphasis] 關鍵詞` markers, which
 * Fish silently ignored — that's why even "optimized" audio sounded
 * identical to the original.
 *
 * This injector is intensity-aware:
 *   level ≥ 7  → assertive camp  (measured + emphasis × 4–6 + loud)
 *   level ≤ 3  → hesitant  camp  (hesitating + thoughtful + soft + pause)
 *   else        → neutral   camp  (1–2 emphasis only)
 * It also strips ALL banned tags for the active camp before injecting,
 * so nothing left from a previous pass can contradict the current intent.
 */

import { intensityProfile, type IntensityProfile } from './intensity';

interface InjectInput {
  /** L1 plain rewrite, no tags. */
  text: string;
  level: number;
  /** Key terms LLM picked as worth emphasising. Caller passes through from L1. */
  emphasisTerms: string[];
  /** Optional segment of text to wrap with [loud][/loud] (assertive camp). */
  loudSegment?: string | null;
}

/** Escape a string for safe insertion into a RegExp. */
function reEscape(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Strip ALL bracket tags (paired or not) from a string. */
export function stripAllTags(text: string): string {
  return text
    .replace(/\[\/?\w[\w-]*\]/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/** Strip a specific list of tag names (open + close + unpaired). */
function stripTags(text: string, tagNames: readonly string[]): string {
  let out = text;
  for (const t of tagNames) {
    const re = new RegExp(`\\[\\/?${reEscape(t)}\\]`, 'g');
    out = out.replace(re, '');
  }
  return out.replace(/\s{2,}/g, ' ').trim();
}

/** Wrap each occurrence of `term` with [tag]term[/tag]. Skips if already wrapped. */
function wrapTerm(text: string, term: string, tag: string): string {
  if (!term || term.length < 1) return text;
  // Skip if this term is already inside a [tag]...[/tag] pair anywhere.
  const alreadyWrapped = new RegExp(`\\[${tag}\\][^\\[]*${reEscape(term)}[^\\[]*\\[/${tag}\\]`);
  if (alreadyWrapped.test(text)) return text;
  // Replace first occurrence only — multiple [emphasis] on the same word
  // is jarring on Fish's ear.
  return text.replace(new RegExp(reEscape(term)), `[${tag}]${term}[/${tag}]`);
}

/** Count occurrences of an opening tag like [emphasis]. */
function countTag(text: string, tag: string): number {
  return (text.match(new RegExp(`\\[${reEscape(tag)}\\]`, 'g')) ?? []).length;
}

/**
 * Build the assertive (high-confidence) tagged output.
 *
 *   1. Open with [measured] (pace anchor for sentence 1)
 *   2. Wrap 4–6 emphasisTerms with [emphasis]...[/emphasis]
 *   3. Wrap the climax sentence with [loud]...[/loud]
 *      (caller may supply, else we pick the LAST sentence)
 */
function injectAssertive(input: InjectInput): string {
  let out = stripTags(input.text, ['hesitating', 'thoughtful', 'soft', 'nervous', 'pause', 'rushed']);

  // 1. Wrap 4–6 emphasis terms (cap to avoid over-emphasis)
  const terms = input.emphasisTerms
    .map((t) => t.trim())
    .filter((t) => t.length >= 1 && t.length <= 30)
    .slice(0, 6);
  for (const term of terms) {
    out = wrapTerm(out, term, 'emphasis');
  }

  // 2. Loud climax — use caller-supplied segment, else default to last sentence
  let climax = input.loudSegment?.trim() || '';
  if (!climax) {
    const m = out.match(/([^。.!?]+[。.!?])\s*$/);
    climax = m ? m[1].trim() : '';
  }
  if (climax && !/\[loud\]/.test(out)) {
    const stripped = stripAllTags(climax);
    // Try to match either the still-tagged version or the plain
    if (out.includes(climax)) {
      out = out.replace(climax, `[loud] ${climax} [/loud]`);
    } else if (stripped && out.includes(stripped)) {
      out = out.replace(stripped, `[loud] ${stripped} [/loud]`);
    }
  }

  // 3. Open with [measured] (sentence-level, no close tag — exp-02 pattern)
  if (!/^\s*\[measured\]/.test(out)) {
    out = `[measured] ${out}`;
  }

  return out.replace(/\s{2,}/g, ' ').trim();
}

/**
 * Build the hesitant (low-confidence) tagged output.
 *
 *   1. Sprinkle [hesitating] before clause starts (≥3)
 *   2. Wrap 2 facts with [thoughtful]...[/thoughtful]
 *   3. Open whole thing with [soft] (segment marker)
 *   4. Insert [pause] before final clause
 */
function injectHesitant(input: InjectInput): string {
  let out = stripTags(input.text, ['measured', 'emphasis', 'loud', 'excited', 'falling-intonation']);

  // Split on Chinese + English clause boundaries
  const clauses = out.split(/([，,。!?！？])/);
  let hesitatingInjected = 0;
  const target = 3;
  out = clauses
    .map((part, i) => {
      // Even indices are text segments; odd are punctuation
      if (i % 2 === 0 && part.trim().length > 4 && hesitatingInjected < target && i > 0) {
        hesitatingInjected++;
        return `[hesitating] ${part.trimStart()}`;
      }
      return part;
    })
    .join('');

  // Wrap up to 2 emphasis-flagged terms with [thoughtful] instead
  const terms = input.emphasisTerms.slice(0, 2);
  for (const term of terms) {
    out = wrapTerm(out, term, 'thoughtful');
  }

  // [pause] before last clause
  out = out.replace(/([。.!?])\s*([^。.!?]+[。.!?])\s*$/, '$1 [pause] $2');

  // [soft] segment opening (unpaired in exp-02 lo example)
  if (!/^\s*\[soft\]/.test(out)) out = `[soft] ${out}`;

  return out.replace(/\s{2,}/g, ' ').trim();
}

/**
 * Neutral camp — light prosody only. 1–2 [emphasis] on key terms,
 * no segment-level markers.
 */
function injectNeutral(input: InjectInput): string {
  let out = stripTags(input.text, ['rushed']);
  const terms = input.emphasisTerms.slice(0, 2);
  for (const term of terms) out = wrapTerm(out, term, 'emphasis');
  return out.replace(/\s{2,}/g, ' ').trim();
}

export interface InjectResult {
  tagged: string;
  profile: IntensityProfile;
  /** Final per-tag counts in the output — used for telemetry / debug only. */
  counts: Record<string, number>;
}

/**
 * Fix-up: prevent Fish S2-Pro hallucinating after a trailing closing tag.
 *
 * Real incident (2026-04-23): the assertive camp wraps the climax sentence
 * with [loud] ... [/loud], which often ends up as the LAST tokens of the
 * text — like `...[loud] 我會主導 5G。 [/loud]`. Fish then auto-regresses
 * past the closing tag and generates garbage syllables (transcription:
 * "字幕君心系 底背上那HG 前站那HG 跌進HG 你信HG"). The model needs plain
 * text after the closing tag to "land on" cleanly.
 *
 * Fix: (1) move terminal punctuation OUTSIDE any trailing closing tag
 * so the punctuation sits at the end of the utterance; (2) if the result
 * STILL ends with a closing tag, append a CJK period sentinel.
 */
function ensurePlainTrailing(tagged: string): string {
  let out = tagged.trim();
  // [tag]...。 [/tag]  →  [tag]... [/tag]。
  out = out.replace(
    /(\[[a-z_-]+\][^\[]*)([。.!?！？])(\s*\[\/[a-z_-]+\])\s*$/i,
    '$1$3$2',
  );
  // Belt-and-suspenders: if still ending with a close tag (e.g. user put
  // no punct at end), append a clean Chinese full stop.
  if (/\[\/[a-z_-]+\]\s*$/.test(out)) {
    out += ' 。';
  }
  return out;
}

export function injectProsodyTags(input: InjectInput): InjectResult {
  const profile = intensityProfile(input.level);

  let tagged: string;
  if (profile.camp === 'assertive') tagged = injectAssertive(input);
  else if (profile.camp === 'hesitant') tagged = injectHesitant(input);
  else tagged = injectNeutral(input);

  tagged = ensurePlainTrailing(tagged);

  const counts: Record<string, number> = {};
  for (const t of ['measured', 'emphasis', 'loud', 'hesitating', 'thoughtful', 'soft', 'pause']) {
    const c = countTag(tagged, t);
    if (c > 0) counts[t] = c;
  }
  return { tagged, profile, counts };
}
