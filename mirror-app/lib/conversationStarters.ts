/**
 * Open-ended chat starters for the avatar tap interaction.
 *
 * Pool is intentionally small + casual + ends with a question — Mirror
 * speaks one in the user's cloned voice when the avatar is tapped, which
 * gives users (especially first-timers) a concrete prompt to talk back to
 * instead of staring at a blank mic. Per scenario so the prompt vibe
 * matches what the user is doing (chat = casual, interview = practice
 * warm-up, report = structure check).
 *
 * Length tuned to ~25-40 chars — short enough to keep Fish synthesis under
 * 2s, long enough to anchor Fish in TW register (per the 2026-04-23 TTS
 * lessons in DEV_LOG).
 */

import type { ScenarioId } from '@/constants/scenarios';

type StarterMap = Record<
  ScenarioId | 'general',
  { 'zh-TW': string[]; en: string[]; ja: string[] }
>;

const STARTERS: StarterMap = {
  general: {
    'zh-TW': [
      '欸，今天怎麼樣，最近有什麼好玩的事情嗎？',
      '嗯，你最近在忙什麼，跟我說說啊。',
      '其實我蠻好奇你今天遇到最有趣的事是什麼。',
      '那如果可以重來一次，你會想做什麼不一樣的事？',
      '欸，最近有沒有什麼想嘗試但還沒做的事？',
      '其實啊，講講你最近在思考什麼吧。',
      '嗯，如果今天是你的最後一天，你會怎麼過？',
      '欸，你最近有沒有什麼小確幸想分享？',
    ],
    en: [
      'Hey, how\'s your day going? Anything interesting lately?',
      'What\'s been on your mind recently? Tell me about it.',
      'I\'m curious — what was the most interesting thing today?',
      'If you could redo today, what would you do differently?',
      'Anything you\'ve been wanting to try but haven\'t yet?',
      'What\'s a small thing that made you smile recently?',
    ],
    ja: [
      'ねえ、今日はどう？最近何か面白いことあった？',
      '最近何で忙しいの？教えてよ。',
      '今日一番面白かったこと、ちょっと聞かせて。',
      'もし今日をやり直せるなら、何を変えたい？',
      '最近やってみたいと思って、まだやってないことある？',
      '最近、心がふっと軽くなった瞬間ってあった？',
    ],
  },
  interview: {
    'zh-TW': [
      '欸，準備好了嗎？要不要先用講的試一段你的開場？',
      '其實啊，先講講你最自豪的一個專案。',
      '嗯，介紹一下你自己吧，30 秒就好。',
      '欸，先暖個身，你為什麼想申請這個目標？',
    ],
    en: [
      'Ready to start? Want to try your opening pitch out loud?',
      'Tell me about a project you\'re proud of.',
      'Walk me through a quick intro — 30 seconds.',
      'Why are you going for this opportunity?',
    ],
    ja: [
      '準備できた？まずは自己紹介を声に出してみる？',
      '一番誇りに思っているプロジェクトを教えて。',
      '30秒で自己紹介をしてみよう。',
      'なんでこの機会に挑戦したいの？',
    ],
  },
  report: {
    'zh-TW': [
      '欸，要不要先整理一下你想講的重點？',
      '其實啊，先講結論，再講為什麼。',
      '嗯，你今天的報告主題是什麼？',
    ],
    en: [
      'Want to outline your main points first?',
      'Start with the conclusion, then the why.',
      'What\'s your report about today?',
    ],
    ja: [
      'まずは要点を整理してみる？',
      '結論から先に、その後で理由を。',
      '今日の発表のテーマは何？',
    ],
  },
  friends: {
    'zh-TW': [
      '嗯，你有什麼想聊的嗎？',
      '對了，你用 Mirror 多久了？',
      '[pause] 說說你對 Mirror 的想法？',
    ],
    en: [
      'So, anything you want to chat about?',
      'How long have you been using Mirror?',
      '[pause] What do you think about Mirror so far?',
    ],
    ja: [
      '何か話したいことある？',
      'Mirrorはどれくらい使ってるの？',
      '[pause] Mirrorについてどう思う？',
    ],
  },
};

export function pickConversationStarter(
  scenarioId: ScenarioId,
  locale: 'en' | 'zh-TW' | 'ja',
): string {
  const pool = STARTERS[scenarioId] ?? STARTERS.general;
  const list = pool[locale] ?? pool['zh-TW'];
  if (list.length === 0) return '';
  return list[Math.floor(Math.random() * list.length)];
}
