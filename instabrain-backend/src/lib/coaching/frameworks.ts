/**
 * Coaching framework registry — STRUCTURAL spec only.
 *
 * Each framework defines *how the transcript should be reorganized* (STAR,
 * Pyramid, Narrative Arc, ...). They do NOT own prosody-tag injection
 * anymore — that moved to `tagInjector.ts` and is driven by `intensity`
 * (computed from sliderDelta), not by framework. This separation matches
 * the exp-02 finding: tag amplitude must scale with confidence, not with
 * which structure the user is practising.
 *
 *   framework  → controls structure of the rewritten text
 *   intensity  → controls voice prosody + hedge stripping aggressiveness
 *
 * Composition:  rewrite(framework, intensity) → tagInjector(level, terms)
 */

export type FrameworkId =
  | 'STAR'
  | 'NARRATIVE_ARC'
  | 'PYRAMID_BLUF'
  | 'RESEARCH_FIT'
  | 'CASE_NARRATIVE'
  | 'EMOTIONAL_PACING';

export interface CoachingFramework {
  id: FrameworkId;
  /** Short human-readable name (Chinese). */
  displayName: string;
  /** Used inside the L1 rewrite prompt as the "you are X" line. */
  role: string;
  /** Multi-line structural rules injected into the L1 prompt body. */
  framework: string;
  /** 2-4 user-facing tips shown on the take card under the rewrite.
   *  Kept on the type for callers that still want to surface a "framework
   *  cheat sheet" elsewhere (e.g. setup modal preview). The take card no
   *  longer renders these — adjustments + intensity are the only signals. */
  coachingTips: string[];
}

// ─── frameworks ──────────────────────────────────────────────────────────────

export const FRAMEWORKS: Record<FrameworkId, CoachingFramework> = {
  STAR: {
    id: 'STAR',
    displayName: 'STAR · 行為面試',
    role: 'a senior tech-company interview coach',
    framework: `Restructure the answer using **STAR** so the interviewer immediately sees competence:
  • Open with a 1-sentence headline of the result (number, scope, who benefited).
  • S (Situation) — 1 sentence of context.
  • T (Task) — what was *your* responsibility / challenge.
  • A (Action) — specific actions YOU took, in order. Strong verbs ("led", "shipped", "negotiated"). No hedging.
  • R (Result) — quantifiable outcome (numbers, %, time saved, users). If the speaker gave no number, infer a plausible qualitative result instead of inventing one.
  • End with one forward-looking line ("Since then I've...").`,
    coachingTips: [
      '結果先講：開頭就要有「what / how big / for whom」',
      'Action 用主動動詞 — 「我做了 / 我帶領」，避免「我們」稀釋功勞',
      '至少給一個量化數字（沒有就改說具體規模或時間）',
      '收尾留下「成長弧」— 從這件事我之後改了什麼',
    ],
  },

  NARRATIVE_ARC: {
    id: 'NARRATIVE_ARC',
    displayName: '敘事弧 · 升學/獎學金',
    role: 'an experienced college-admissions writing coach',
    framework: `Restructure as a **narrative arc** the admissions committee can fall into:
  • Hook — open with a *concrete sensory moment*, not a thesis statement. ("That night, my robot finally moved.")
  • Trigger — what specific event woke up your interest / changed how you saw things.
  • Growth — 2-3 specific actions you took because of it (clubs, projects, books, people).
  • Why this school / program — name a *specific* lab, course, professor, or community. Generic praise = death.
  • Future — one quiet, definite line about what you want to build / become there.
  Forbidden: leading with "I want to study X" or "Since I was little I have always loved Y".`,
    coachingTips: [
      '開場用「具體一刻」而不是「我從小喜歡」— 招生委員每天看 200 份',
      '「為什麼非這所不可」要點名實驗室/教授/課程，不能只說「氛圍好」',
      '成長弧三段：trigger → 行動 → 改變，每段都要有具體事證',
      '收尾安靜但篤定 — 不要疑問句，不要「希望可以」',
    ],
  },

  PYRAMID_BLUF: {
    id: 'PYRAMID_BLUF',
    displayName: '金字塔 / BLUF · 報告',
    role: 'an executive communications coach',
    framework: `Restructure using the **Pyramid Principle (BLUF)** — Bottom Line Up Front:
  • Sentence 1: the single most important conclusion / number.
  • Sentence 2-3: the 2–3 supporting reasons, parallel structure.
  • Then: brief evidence under each reason.
  • Final line: the one decision or next-step the listener needs to take.
  Strip filler ("基本上", "其實", "就是說"). One idea per sentence.`,
    coachingTips: [
      '第一句 = 結論。聽眾如果只聽 10 秒，要能帶走的那一句',
      '理由用平行結構（三個動詞開頭、三個名詞開頭）— 易記',
      '證據放在理由之後，不能讓聽眾自己拼',
      '結尾要有「請你做的一件事」— 沒有 ask，會議就是浪費',
    ],
  },

  RESEARCH_FIT: {
    id: 'RESEARCH_FIT',
    displayName: '研究契合 · 研究所/教授面談',
    role: 'a graduate admissions interviewer (PhD-level)',
    framework: `Restructure as a **research-fit pitch**:
  • Research question — 1 sentence, sharp, falsifiable. Not "I'm interested in AI", but "How can transformers be made to extrapolate beyond training distribution".
  • Why it matters — 1 sentence of stakes (theoretical or applied).
  • Past evidence — 1-2 things you've already done (course project, paper read, intern, side project) that show you can move on this.
  • Why this lab / advisor — name the lab's specific recent paper, method, or stance you align with. Generic flattery = red flag.
  • Concrete first step — what you'd want to work on in the first 6 months.
  Tone: calm, technically precise, not salesy.`,
    coachingTips: [
      '研究問題要狹窄到一句話可講完 — 太廣 = 還沒想清楚',
      '提到 PI 的具體論文或方法（過去 2 年內）— 證明你做過功課',
      '展示你已經動手 — 哪怕是讀完 paper 並寫了筆記也算',
      '前 6 個月想做什麼 — 證明你能 self-direct，不是來等老師餵',
    ],
  },

  CASE_NARRATIVE: {
    id: 'CASE_NARRATIVE',
    displayName: '案例敘事 · 醫學 MMI / case interview',
    role: 'a medical school MMI evaluator',
    framework: `Restructure for **MMI / case-style** answers (medicine, law, public-policy):
  • Acknowledge the human dimension first — name the patient/stakeholder and what they might be feeling.
  • State the principle / value being tested (autonomy, beneficence, fairness, confidentiality).
  • Walk through the reasoning out loud — show 2 perspectives before picking one.
  • Pick a course of action and own it — committee wants decisiveness, not endless balance.
  • Close with a short reflection on what could go wrong / what you'd watch for.
  Tone: warm, deliberate, never rushed.`,
    coachingTips: [
      '先承認情緒 — 病人/家屬不是 case，是人',
      '講出你在權衡哪兩個價值（autonomy vs beneficence 等）',
      '一定要做決定 — MMI 評分扣「不敢下決定」',
      '結尾留一句「我會持續觀察 X」— 顯示謙遜',
    ],
  },

  EMOTIONAL_PACING: {
    id: 'EMOTIONAL_PACING',
    displayName: '情感鋪陳 · 告白/重要對話',
    role: 'an emotionally-attuned writing coach',
    framework: `Re-pace the message for emotional weight:
  • Open with a shared, concrete memory (not a generic compliment).
  • Slow down at the pivot — short sentences, even fragments are OK.
  • Name the feeling explicitly before the ask.
  • Close with a quiet, definite line — no questions, no escape hatches.`,
    coachingTips: [
      '從「我們之間具體的一刻」開場，不是讚美',
      '轉折處放慢 — 短句、甚至斷句都可以',
      '把感覺說出來：「我喜歡」「我害怕」— 不要繞',
      '收尾要篤定句，不要問句也不要「也許」',
    ],
  },
};

export function getFramework(id: FrameworkId): CoachingFramework {
  return FRAMEWORKS[id] ?? FRAMEWORKS.STAR;
}
