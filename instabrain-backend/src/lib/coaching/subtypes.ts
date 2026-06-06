/**
 * Subtype registry — the second axis of the coaching taxonomy.
 *
 *   scenario  ──→  subtype       ──→  framework
 *   interview ──→  hs-admission     ──→  NARRATIVE_ARC
 *   interview ──→  undergrad-grad   ──→  RESEARCH_FIT
 *   interview ──→  tech-job         ──→  STAR
 *   interview ──→  cross-lingual    ──→  STAR (with cross-lingual signals)
 *
 * v3 (2026-04-26) collapsed the original 6 subtypes into 4 TA-driven categories:
 *   - 高中升學 (was college-admission for HS students)
 *   - 大學/研究所升學 (merged college-admission for undergrads + grad-school)
 *   - 科技業 (unchanged from tech-job)
 *   - 跨語言交換 (new — interview practice in non-native language)
 *   - 'legacy' kept for already-saved profiles using old subtypes.
 */

import type { FrameworkId } from './frameworks';

export type InterviewSubtype =
  | 'hs-admission'
  | 'undergrad-grad'
  | 'tech-job'
  | 'cross-lingual'
  | 'legacy';

export interface SubtypeConfig {
  framework: FrameworkId;
  /** Default audience signals; merged with profile.signals at request time. */
  signals: string[];
  /** Short Chinese label for chip UI. */
  label: string;
  /** One-line user-facing prompt suggestion. */
  promptHint: string;
}

export const INTERVIEW_SUBTYPES: Record<InterviewSubtype, SubtypeConfig> = {
  'hs-admission': {
    framework: 'NARRATIVE_ARC',
    signals: ['具體事例', '轉折點', '熱情', '為何非這所不可', '個人故事'],
    label: '高中升學面試',
    promptHint: '講一個改變你想讀這個科系的具體時刻。',
  },
  'undergrad-grad': {
    framework: 'RESEARCH_FIT',
    signals: ['research question', 'methodology', 'why this lab', 'past evidence', 'first-6-months plan'],
    label: '大學/研究所升學',
    promptHint: '講一個你想研究的具體問題，以及你已經為此做了什麼。',
  },
  'tech-job': {
    framework: 'STAR',
    signals: ['quantification', 'scale', 'ownership', 'leadership without authority', 'tradeoffs'],
    label: '科技業面試',
    promptHint: '講一個你解決過的難題：情況、你做了什麼、結果。',
  },
  'cross-lingual': {
    framework: 'STAR',
    signals: ['fluency', 'grammar', 'cultural fit', 'why non-native environment', 'language learning evidence'],
    label: '跨語言交換',
    promptHint: '用你正在練的語言講一段，Mirror 會幫你看流暢度跟文法。',
  },
  legacy: {
    framework: 'STAR',
    signals: [],
    label: '舊版資料',
    promptHint: '舊資料 — 建議重新建立面試目標。',
  },
};

export function getSubtypeConfig(s: InterviewSubtype | string | null | undefined): SubtypeConfig {
  if (s && s in INTERVIEW_SUBTYPES) return INTERVIEW_SUBTYPES[s as InterviewSubtype];
  return INTERVIEW_SUBTYPES['tech-job'];
}
