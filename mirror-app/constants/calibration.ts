/**
 * Interest tags + 校準話題池
 *
 * - INTERESTS：onboarding/basic-info 用的勾選池（最多 3 個），存到 users.interests
 * - calibrationTopicsForUser()：給 calibration mode 在 5 輪對話最一開始用的
 *   開場 topic 候選（依使用者勾選的 interests + 通用備援）
 *
 * 每個 topic 是給 LLM 當作對話的「種子」— 例：「音樂」"電影"。LLM 自己用
 * SYS_PROMPT 裡的 5-round strategy 出題。這裡只負責挑 seed。
 */

export interface InterestOption {
  id: string;          // stable, 寫回 users.interests
  emoji: string;
  label: string;       // 預設中文 label（fallback if no i18n match）
  topicSeed: string;   // 中文 topic seed
  topicSeedEn: string; // 英文 topic seed — 對應 calibration prompt language
  topicSeedJa: string; // 日文 topic seed
}

export const INTERESTS: readonly InterestOption[] = [
  { id: 'music',     emoji: '🎵', label: '音樂',     topicSeed: '音樂',         topicSeedEn: 'music',                 topicSeedJa: '音楽' },
  { id: 'movies',    emoji: '🎬', label: '電影 / 影集', topicSeed: '一部最近看的片', topicSeedEn: 'a recent movie',        topicSeedJa: '最近観た映画' },
  { id: 'tech',      emoji: '💻', label: '科技',     topicSeed: '一個著迷的工具', topicSeedEn: 'a tool you love',       topicSeedJa: 'お気に入りのツール' },
  { id: 'sports',    emoji: '🏀', label: '運動',     topicSeed: '運動 / 訓練',   topicSeedEn: 'sports / training',     topicSeedJa: 'スポーツ / トレーニング' },
  { id: 'food',      emoji: '🍜', label: '吃的',     topicSeed: '想念的食物',     topicSeedEn: 'a meal you crave',      topicSeedJa: '食べたい料理' },
  { id: 'travel',    emoji: '✈️', label: '旅行',     topicSeed: '想去的地方',     topicSeedEn: 'a place to visit',      topicSeedJa: '行きたい場所' },
  { id: 'books',     emoji: '📚', label: '閱讀',     topicSeed: '一本書 / 概念',  topicSeedEn: 'a book / idea',         topicSeedJa: '本 / アイデア' },
  { id: 'gaming',    emoji: '🎮', label: '遊戲',     topicSeed: '一款入坑的遊戲', topicSeedEn: 'a game you love',       topicSeedJa: 'ハマっているゲーム' },
  { id: 'philosophy',emoji: '💭', label: '思考',     topicSeed: '一直在想的事',   topicSeedEn: 'on your mind lately',   topicSeedJa: '最近考えていること' },
  { id: 'creative',  emoji: '🎨', label: '創作',     topicSeed: '你在做的創作',   topicSeedEn: 'a creative project',    topicSeedJa: '取り組んでいる創作' },
  { id: 'people',    emoji: '❤️', label: '人',       topicSeed: '一個重要的人',   topicSeedEn: 'someone important',     topicSeedJa: '大切な人' },
  { id: 'work',      emoji: '💼', label: '工作 / 學習', topicSeed: '工作 / 學業',   topicSeedEn: 'work / school',         topicSeedJa: '仕事 / 勉強' },
] as const;

export const INTEREST_BY_ID = Object.fromEntries(
  INTERESTS.map((i) => [i.id, i] as const),
) as Record<string, InterestOption>;

/** Generic fallback topics — bilingual. Kept short so chips fit on one line. */
const GENERIC_TOPICS_ZH: string[] = [
  '最近的生活',
  '剛剛笑出聲的事',
  '常被誤解的點',
  '半年想完成的事',
  '今天的高能量時刻',
  '一段童年回憶',
];
const GENERIC_TOPICS_EN: string[] = [
  'life lately',
  'recent laugh',
  'often misunderstood',
  '6-month goal',
  'today\'s high point',
  'a childhood memory',
];
const GENERIC_TOPICS_JA: string[] = [
  '最近の生活',
  'つい笑ったこと',
  'よく誤解されること',
  '半年でやりたいこと',
  '今日の元気が出た瞬間',
  '子供の頃の記憶',
];

const TOPIC_TARGET = 6;

/**
 * 從使用者的 interests array 取出 topic seeds（依 locale），用通用 fallback
 * 補滿到 6 個。chip 顯示 + 送 backend 的 topic 都用這個 — 所以 EN/JA 用戶會
 * 看到對應語言的 chip 文字，Gemini 也會用對應語言的 prompt strategy 開場。
 */
export function calibrationTopicsForUser(
  interestIds: string[] | null | undefined,
  locale: 'zh-TW' | 'en' | 'ja' = 'zh-TW',
): string[] {
  const ids = Array.isArray(interestIds) ? interestIds : [];
  const fromInterests = INTERESTS
    .filter((i) => ids.includes(i.id))
    .map((i) =>
      locale === 'en' ? i.topicSeedEn
      : locale === 'ja' ? i.topicSeedJa
      : i.topicSeed,
    );
  const generics =
    locale === 'en' ? GENERIC_TOPICS_EN
    : locale === 'ja' ? GENERIC_TOPICS_JA
    : GENERIC_TOPICS_ZH;
  const merged = [...fromInterests];
  for (const g of generics) {
    if (merged.length >= TOPIC_TARGET) break;
    if (!merged.includes(g)) merged.push(g);
  }
  return merged.slice(0, TOPIC_TARGET);
}

export const CALIBRATION_TOTAL_ROUNDS = 5;
