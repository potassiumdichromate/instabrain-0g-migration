/**
 * 5 情境定義
 *
 * mode 決定 AI pipeline 的行為：
 *   - chat:      自由對話（用戶與自己的 default-persona AI 聊任何話題）
 *   - coach:     AI 教練模式（例：面試、報告；AI 評分 + 示範更好的講法）
 *   - intro:     自我介紹／新環境互動（保留給未來社交 icebreaker 使用）
 *   - script:    台詞練習（用戶輸入告白／求婚文本，AI 用更好的語氣回放）
 *   - friends:   未來社交功能（與好友的 Mirror AI 對話）
 */

export type ScenarioId =
  | 'general'
  | 'interview'
  | 'report'
  | 'friends';

export type ScenarioMode = 'chat' | 'coach' | 'intro' | 'script' | 'calibration';

export interface ScenarioDef {
  id: ScenarioId;
  mode: ScenarioMode;
  /** i18n key → scenarios.[id].name */
  nameKey: string;
  /** i18n key → scenarios.[id].prompt */
  promptKey: string;
  /** persona delta on top of baseline (0 ~ ±3) */
  sliderDelta: {
    confidence?: number;
    warmth?: number;
    humor?: number;
    directness?: number;
    emotionalDepth?: number;
    pace?: number;
  };
  /** LV required to unlock */
  unlockAtLv: number;
  /** Mark features that are not yet implemented (dial shows but disabled). */
  comingSoon?: boolean;
  /** Hidden from the public dial — only shown when the user's feature flag is enabled. */
  hiddenFromPublic?: boolean;
  /** Mark features in early access — dial shows [β] suffix. */
  beta?: boolean;
}

export const SCENARIOS: readonly ScenarioDef[] = [
  {
    id: 'friends',
    mode: 'chat',
    nameKey: 'scenarios.friends.name',
    promptKey: 'scenarios.friends.prompt',
    sliderDelta: {},
    unlockAtLv: 0,
    beta: true,
  },
  {
    id: 'general',
    mode: 'chat',
    nameKey: 'scenarios.general.name',
    promptKey: 'scenarios.general.prompt',
    sliderDelta: {},
    unlockAtLv: 0,
  },
  {
    id: 'interview',
    mode: 'coach',
    nameKey: 'scenarios.interview.name',
    promptKey: 'scenarios.interview.prompt',
    // confidence=1 (was 2): with baseline 5, +2 pushed computeIntensity into
    // the level-7 assertive camp → [measured]/[loud]/4-6 [emphasis] + book-
    // formal rewrites that triggered Fish S2-Pro's Mainland-prosody fallback
    // (3 testers reported "robotic / 中國口音", 2026-04-23). +1 stays in
    // neutral camp. The cap-at-6 in /api/scenario/optimize/route.ts:294-296
    // is the belt; this is the suspenders. mirror-app-tts-lab/exp-A A1 vs A3.
    sliderDelta: { confidence: 1, directness: 1, humor: -1 },
    unlockAtLv: 2,
  },
  {
    id: 'report',
    mode: 'coach',
    nameKey: 'scenarios.report.name',
    promptKey: 'scenarios.report.prompt',
    sliderDelta: { confidence: 2, directness: 2, pace: 1, humor: -1 },
    unlockAtLv: 4,
  },
] as const;

export const SCENARIO_IDS = SCENARIOS.map((s) => s.id);

export function getScenario(id: ScenarioId): ScenarioDef {
  return SCENARIOS.find((s) => s.id === id) ?? SCENARIOS[0];
}
