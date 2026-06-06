/**
 * POST /api/scenario/optimize-text
 *
 * Text-only sibling of /api/scenario/optimize. Used by the mock-interview
 * Phase 1 "self-write" mode where the user TYPES their draft (no audio
 * caption to reference). Returns the same shape as /optimize minus the
 * audio_url + caption_id fields, plus:
 *   - `delivery_tips`: short bullet points for the visual card
 *   - `coaching_script`: a conversational version meant to be spoken aloud
 *
 * Auth: Bearer JWT.
 * Cost: scenario_optimize (8 credits, same as audio path).
 *
 * Body:
 *   {
 *     text:               string,                       // user-typed draft
 *     scenarioId:         string,                       // 'interview' | 'report' | ...
 *     sliderDelta:        SliderDelta,                  // confidence/warmth/etc
 *     locale?:            'en' | 'zh-TW' | 'ja',        // legacy alias for replyLocale
 *     replyLocale?:       'en' | 'zh-TW' | 'ja',        // v3: target output language
 *                                                       //     (decoupled from UI locale —
 *                                                       //      cross-lingual practice)
 *     mode?:              'shadow' | 'critique',        // shadow=full rewrite + tips,
 *                                                       // critique=spoken coaching first,
 *                                                       //          rewrite kept optional
 *     frameworkOverride?: FrameworkId,
 *   }
 *
 * v3 (2026-04-26): added `mode` and `replyLocale` for the redesigned interview
 * session flow. v4 keeps critique visually focused on bullet feedback, but
 * still produces an optional optimized opener that the user can choose to hear.
 */

import { NextRequest, NextResponse } from 'next/server';
import { GoogleGenAI, Type } from '@google/genai';
import { getAuthedUser } from '@/lib/voice/auth';
import { createServiceSupabase } from '@/lib/supabase-api';
import {
  chargeCredits,
  CREDIT_COST,
  InsufficientCreditsError,
  refundCredits,
} from '@/lib/credits';
import { getFramework, type FrameworkId } from '@/lib/coaching/frameworks';
import { getSubtypeConfig } from '@/lib/coaching/subtypes';
import { computeIntensity, intensityProfile, HEDGE_TOKENS } from '@/lib/coaching/intensity';
import { injectProsodyTags } from '@/lib/coaching/tagInjector';

export const maxDuration = 45;

interface SliderDelta {
  confidence?: number; warmth?: number; humor?: number;
  directness?: number; emotionalDepth?: number; pace?: number;
}

// ─── Locale enforcement ────────────────────────────────────────────────────
// Server-side guard: if Gemini ignored the language directive (e.g. returned
// Chinese text when replyLocale='en'), we MUST detect it here so a single
// retry can run and we can refund the user instead of streaming wrong-language
// audio they have to abort. The frontend has its own validator but treating
// this as a server contract makes the failure traceable in credit_ledger.
const HAN_RE = /[一-鿿㐀-䶿]/;
const KANA_RE = /[぀-ゟ゠-ヿ]/;
const LATIN_RE = /[A-Za-z]/g;

function outputViolatesLocale(locale: 'en' | 'zh-TW' | 'ja', text: string): boolean {
  if (!text) return false;
  const han = text.match(/[一-鿿㐀-䶿]/g)?.length ?? 0;
  const kana = text.match(KANA_RE)?.length ?? 0;
  const latin = text.match(LATIN_RE)?.length ?? 0;
  if (locale === 'en') {
    // Allow proper nouns / borrowed terms (e.g. "I joined NTU 蔡秉瑞 lab").
    // Flag only when CJK runs become sentence-length AND latin is clearly
    // outweighed — that signals a leaked Chinese sentence rather than a name.
    const cjk = han + kana;
    return cjk >= 12 || (cjk >= 4 && latin < cjk * 2);
  }
  if (locale === 'ja') {
    // Japanese output must contain kana. Han-only output (no kana) of any
    // sentence length signals leaked Chinese from the source.
    if (!KANA_RE.test(text)) return han >= 4;
    return false;
  }
  // zh-TW: reject if output is mostly Latin (looks English).
  return latin > 30 && han < 4;
}

const DEFAULT_FRAMEWORK: Record<string, FrameworkId> = {
  interview: 'STAR', report: 'PYRAMID_BLUF', confession: 'EMOTIONAL_PACING',
  general: 'STAR', friends: 'STAR',
};

function intensityBlock(level: number, replyLocale: 'en' | 'zh-TW' | 'ja'): string {
  if (replyLocale === 'en') return intensityBlockEN(level);
  if (replyLocale === 'ja') return intensityBlockJA(level);
  return intensityBlockZH(level);
}

function intensityBlockZH(level: number): string {
  if (level >= 7) {
    return `當前 confidence 校準 = ${level} / 10  (強信版)

文字層 L1 規則（必須照做）：
  • 完全刪除這些 hedge tokens：${HEDGE_TOKENS.join('、')}
  • 弱動詞「想要 / 希望 / 覺得 / 試試看 / 應該」→ 換成強動詞「是 / 正在 / 負責 / 確信 / 主導 / 推動」
  • 句尾不留尾巴
  • 主語明確（是「我」就講「我」）
  • 字數控制在原文 ±15%
  • 結尾要有一句宣告型結論`;
  }
  if (level <= 3) {
    return `當前 confidence 校準 = ${level} / 10  (溫柔版)

文字層 L1 規則：
  • 適度保留 hedge：${HEDGE_TOKENS.slice(0, 6).join('、')}
  • 用試探性動詞
  • 字數可比原文 +10~30%`;
  }
  return `當前 confidence 校準 = ${level} / 10  (平衡版)

文字層 L1 規則：
  • 刪一半 hedge
  • 強動詞與軟動詞混用`;
}

function intensityBlockEN(level: number): string {
  if (level >= 7) {
    return `Confidence calibration = ${level} / 10  (assertive build)

L1 text rules (mandatory):
  • Drop hedge tokens entirely: just, kind of, sort of, maybe, I think, I guess, probably, perhaps, a bit, somewhat, basically, actually, you know, honestly
  • Replace weak verbs (want / hope / try / should) with strong verbs (am / lead / drive / own / commit / deliver)
  • Do not trail off at sentence ends
  • Make subjects explicit (use "I" when it's "I")
  • Keep within ±15% of original length
  • End with a declarative conclusion`;
  }
  if (level <= 3) {
    return `Confidence calibration = ${level} / 10  (soft build)

L1 text rules:
  • Keep some hedges: I think, perhaps, maybe, kind of, just, a little
  • Use exploratory verbs
  • +10~30% of original length is fine`;
  }
  return `Confidence calibration = ${level} / 10  (balanced)

L1 text rules:
  • Drop about half the hedges
  • Mix strong and soft verbs`;
}

function intensityBlockJA(level: number): string {
  if (level >= 7) {
    return `コンフィデンス・キャリブレーション = ${level} / 10  (強気版)

L1 テキストルール（必須）：
  • ヘッジを完全に削除：たぶん、なんか、ちょっと、〜と思う、〜かもしれない、あるいは、わりと、まあ
  • 弱い動詞（〜したい・〜してみる・〜すべき）→ 強い動詞（〜だ・〜している・〜を担当・〜を主導・〜を推進）
  • 文末で言い淀まない
  • 主語を明確に（「私」が必要なら「私」と言う）
  • 文字数は原文 ±15% 以内
  • 最後に宣言型の一文で締める`;
  }
  if (level <= 3) {
    return `コンフィデンス・キャリブレーション = ${level} / 10  (穏健版)

L1 テキストルール：
  • ヘッジを適度に保持：たぶん、ちょっと、なんか、〜と思う
  • 試探的な動詞を使う
  • 文字数は原文 +10~30% でも可`;
  }
  return `コンフィデンス・キャリブレーション = ${level} / 10  (平衡版)

L1 テキストルール：
  • ヘッジを半分削除
  • 強い動詞と柔らかい動詞を混ぜる`;
}

interface BuildPromptArgs {
  text: string;
  level: number;
  scenarioId: string;
  frameworkRole: string;
  frameworkBody: string;
  audienceLabel: string | null;
  audienceSignals: string[];
  replyLocale: 'en' | 'zh-TW' | 'ja';
  mode: 'shadow' | 'critique';
  // v4.6: follow-up turn context. When `question` is set, the prompt becomes
  // Q-aware (advice + optimized address THAT specific question). When `text`
  // is also empty/very short, we run in PREVIEW mode: Mirror generates a
  // sample answer to the Q (using profile + opener) instead of rewriting.
  followupContext?: {
    question: string;
    opener_excerpt?: string;
  };
  isPreview?: boolean;
}

function buildPrompt(args: BuildPromptArgs): string {
  if (args.replyLocale === 'en') return buildPromptEN(args);
  if (args.replyLocale === 'ja') return buildPromptJA(args);
  return buildPromptZH(args);
}

function buildPromptZH(args: BuildPromptArgs): string {
  const { text, level, scenarioId, frameworkRole, frameworkBody, audienceLabel, audienceSignals, mode, followupContext, isPreview } = args;
  const audienceBlock = audienceLabel
    ? `Audience：對方是 ${audienceLabel}。重寫時帶入評估重點：
  ${audienceSignals.map((s) => `• ${s}`).join('\n  ')}`
    : audienceSignals.length
    ? `重點偏向：${audienceSignals.join('、')}。`
    : '';
  const isAssertive = level >= 7;
  const modeRule = mode === 'critique'
    ? '\n[CRITIQUE MODE] 使用者主要想聽「像朋友陪練面試」的回饋。仍然要產生 optimized / optimized_tagged 可供選播，但畫面主體會顯示 delivery_tips，不會直接把完整改寫稿塞給使用者。delivery_tips 要包含詞句優化、重音、停頓與語氣；coaching_script 則把這些 bullet 轉成自然口語建議。'
    : '';

  // v4.6: follow-up Q context. When present, the rewrite & advice MUST address
  // the specific question being asked. Without this, Mirror gives generic
  // delivery tips that ignore what the interviewer actually wants to hear.
  const fuBlock = followupContext
    ? `\n[FOLLOW-UP CONTEXT — 這是面試官追問的回答，不是開場白]
面試官的問題："""
${followupContext.question}
"""
${followupContext.opener_excerpt ? `使用者先前的開場摘要：「${followupContext.opener_excerpt}」` : ''}

→ optimized 必須是「對這個問題的好答案」（不是隨便美化文字），coaching_script 必須點出「為什麼這樣回答這個問題會更打動 ${audienceLabel ?? '面試官'}」。`
    : '';

  // Preview mode: text is empty/very short → generate a sample answer based on
  // the followup question + profile, instead of rewriting nothing.
  // v4.12 (tester Issue ⑥): the LLM was treating "符合使用者背景" as license to
  // fabricate biographical detail — invented schools / companies / grades the
  // tester never mentioned, and the user (rightly) read it as Mirror putting
  // words in their mouth. PREVIEW must demonstrate STRUCTURE & TONE, never
  // invent specific facts.
  const previewBlock = isPreview && followupContext
    ? `\n[PREVIEW MODE — 結構示範，非使用者本人答案]
使用者**還沒有回答**，他想先看「這題該怎麼答」的結構示範。

→ optimized：80-130 字第一人稱示範，但**禁止編造任何具體事實**。
   絕對不准出現：
     ✗ 學校名（台大、清華、北一女、某某高中…）
     ✗ 公司 / 機構名（Google、Apple、台積電…）
     ✗ 具體年份、年級、地名、人名、課程名、職稱
   只能用通用、可替換的占位語：
     ✓ 「我目前正在準備…」「我對 ___ 科系特別有興趣」
     ✓ 「我曾經參與過一個與此相關的專案」「在過去一段時間的學習裡」
   目的：使用者複製的是**答題框架與口吻**，不是「自己的故事」。
→ coaching_script：解釋這題的關鍵、面試官想聽到的訊號、答題該有的結構。
→ delivery_tips：3-5 條「答這題最容易踩的雷 + 怎麼避免」。`
    : '';

  return `你是 ${frameworkRole}。${followupContext ? '使用者正在練習一場 "' + scenarioId + '" 模擬面試的追問環節' : '使用者**手動打字**了一段 "' + scenarioId + '" 場景的開場稿'}（沒有音檔，只有文字）。你的工作是：
(1) **微調**這段文字 — 保留使用者原本的語氣、用詞、人稱、敘事順序與所有事實。只動明顯卡卡的地方（贅字、口頭禪、邏輯跳接、強度未到）。**目標是「使用者自己升級版」，不是「LLM 重寫版」**
(2) 給 3-5 條**針對這段文字**的具體 delivery 建議（不是 generic 框架說明）
(3) 另外寫一段 coaching_script，讓 TTS 可以用口語方式把建議講給使用者聽

CRITICAL: 請用繁體中文回覆。${modeRule}${fuBlock}${previewBlock}

${isPreview ? '（preview 模式：使用者還沒回答，optimized 是你生成的示範答案）' : '原文：'}
"""
${text || '(尚未作答)'}
"""

${intensityBlock(level, 'zh-TW')}

結構框架：
${frameworkBody}

${audienceBlock}

硬性規則：
- 保留原本所有事實，不准捏造名字 / 數字 / 公司
- **最小編輯原則**：使用者讀到 optimized 時，應該認得這是「他自己講的話，只是更俐落」。如果改完讓使用者覺得「這不是我會說的」，就是改太多。優先保留：
  • 原本的口頭禪 / 連接詞（「然後」「那」「其實」「欸」）
  • 原本的句子骨架與順序
  • 原本的人稱、語氣（正式 vs 隨意）
  只動：明顯口誤、贅字（「就是說」「對」連發）、強度沒到的動詞、結構不清的句子
- 所有輸出欄位都必須是繁體中文
- 輸出純粹口語散文 — 不要 bullet、不要 markdown
- 不要在 "optimized" 裡放任何 bracket tag
- **台灣國語 register**：保留 1-2 個台灣口語連接詞（「那」「其實」「欸」「蠻」
  「吧」「啊」），避免 Fish TTS 把正式書面語讀成普通話腔
- **字數精煉**：改寫後不要比原文長（±5% 以內），Fish TTS 合成時間跟字數正相關

emphasis_terms（4-6 個）：
  • 抽出最該被聽眾記住的關鍵字（每個 1-6 字）
  • 必須是 "optimized" 文字裡逐字出現的字串
  • 偏好：人名 / 機構 / 數字 / 強動詞 / 專有名詞
  ${isAssertive ? '• 這次強信版 — 多挑動詞和宣告短語' : '• 這次溫和版 — 挑事實名詞為主'}

delivery_tips（3-5 條，這是新加的 — 必填）：
  • **針對這段具體文字**，告訴使用者哪裡可以更有自信、哪些字詞可以換更好、哪些小技巧要注意
  • 每條一句話，動作明確（例：「把『可能』全刪」「『主導』要重音」「結尾少一個『等等』會更乾脆」）
  • 至少 2 條要包含具體詞句替換或語句強調（例如：「『我是蔡秉瑞』比『這是蔡秉瑞』更像正式自我介紹」）
  • 不要說 generic 廢話（「保持自信」這種）
  • 必須是繁體中文

coaching_script（必填，TTS 會朗讀，不顯示成 bullet）：
  • 口氣像親友陪你聯席面試後，坐在旁邊給你具體建議
  • 80-160 字；不要條列、不要 markdown、不要「第一點第二點」
  • 要自然地提到 2-3 個最重要的 delivery_tips
  • 必須包含至少 1 個具體「你可以把 A 換成 B」或「這個詞要重音」的建議
  • 語氣溫暖但直接，不要像正式評分報告

${isAssertive ? `loud_segment（強信版才填）：
  挑 1 個短的（4-12 字）climax 短語，會被 [loud] 包住` : ''}`;
}

function buildPromptEN(args: BuildPromptArgs): string {
  const { text, level, scenarioId, frameworkRole, frameworkBody, audienceLabel, audienceSignals, mode, followupContext, isPreview } = args;
  const audienceBlock = audienceLabel
    ? `Audience: you are speaking to a ${audienceLabel}. Bring in their evaluation focus when rewriting:
  ${audienceSignals.map((s) => `• ${s}`).join('\n  ')}`
    : audienceSignals.length
    ? `Lean toward: ${audienceSignals.join(', ')}.`
    : '';
  const isAssertive = level >= 7;
  const modeRule = mode === 'critique'
    ? '\n[CRITIQUE MODE] The user mainly wants "friend running mock interview" style feedback. Still produce optimized / optimized_tagged so they can play it on demand, but the visual UI will surface delivery_tips. delivery_tips must cover wording fixes, stress, pausing, and tone; coaching_script turns those bullets into natural spoken advice.'
    : '';

  const fuBlock = followupContext
    ? `\n[FOLLOW-UP CONTEXT — this is an answer to an interviewer follow-up, not an opening pitch]
Interviewer's question: """
${followupContext.question}
"""
${followupContext.opener_excerpt ? `Earlier opener summary: "${followupContext.opener_excerpt}"` : ''}

→ optimized MUST be a strong answer to THIS question (not generic prose polishing). coaching_script MUST point out WHY this kind of answer would land with ${audienceLabel ?? 'the interviewer'}.`
    : '';

  // v4.12: see zh prompt — preview must show STRUCTURE / TONE only.
  const previewBlock = isPreview && followupContext
    ? `\n[PREVIEW MODE — structural sample, NOT the user's own answer]
The user hasn't answered yet; they want to see how a strong answer to this question is shaped.

→ optimized: 60-130 word first-person sample, but **never fabricate concrete biographical detail**.
   DO NOT write any specific:
     ✗ school name (Stanford, MIT, NTU, etc.)
     ✗ company / institution (Google, Apple, McKinsey…)
     ✗ specific years, grades, place names, course titles, job titles, people names
   Use generic, swappable placeholders instead:
     ✓ "I'm currently preparing for…"  "I'm especially interested in <field>"
     ✓ "I was once involved in a project related to this"  "Over the past stretch of learning…"
   Purpose: the user copies the **frame and tone**, not "their story".
→ coaching_script: explain what this question is really asking, what the interviewer wants to see, and how to structure the answer.
→ delivery_tips: 3-5 traps to avoid + how to dodge them.`
    : '';

  return `You are ${frameworkRole}. ${followupContext ? 'The user is practicing a "' + scenarioId + '" mock-interview FOLLOW-UP turn' : 'The user TYPED a draft for a "' + scenarioId + '" scene'} (text only, no audio). Your job:
(1) **MINIMALLY edit** the text — preserve the user's voice, word choices, sentence skeleton, and all facts. Only fix the obviously rough bits (filler words, redundancy, weak verbs, broken logic). Goal: a "user-upgraded version", NOT an LLM rewrite. If the user reads it and thinks "that's not how I'd say it", you've changed too much.
(2) Give 3-5 delivery tips SPECIFIC to this draft (no generic framework explainers)
(3) Write a coaching_script the TTS can speak as friendly spoken advice

CRITICAL: Respond entirely in English. Even if the input is in another language (Chinese, Japanese, etc.), your output MUST be English. Do NOT switch mid-stream. Do NOT include any Chinese or Japanese characters in any output field.${modeRule}${fuBlock}${previewBlock}

${isPreview ? '(PREVIEW MODE: user has not answered, optimized = your sample answer)' : 'ORIGINAL:'}
"""
${text || '(no answer yet)'}
"""

${intensityBlock(level, 'en')}

STRUCTURAL FRAMEWORK:
${frameworkBody}

${audienceBlock}

HARD RULES:
- Preserve every fact; do NOT invent names / numbers / companies
- **MINIMUM-EDIT PRINCIPLE**: the user should recognise this as "what I said, just tightened". If the edit feels like a different person wrote it, you went too far. Keep their fillers ("you know", "actually", "I mean") when natural, keep their sentence skeleton, keep their register (casual vs formal). Only touch obvious mis-speaks, repetition, weak verbs, structural confusion.
- ALL output fields MUST be English. Zero CJK characters.
- Plain conversational prose — no bullets, no markdown
- Do NOT include any bracket tags inside "optimized"
- Keep it tight: rewritten length ≤ ±10% of original (Fish TTS time scales with length)
- Use natural spoken English (contractions OK: I'm, don't, we've). No formal/translated register.

emphasis_terms (4-6 items):
  • Pick the keywords the listener should remember (each 1-6 words)
  • Each MUST appear verbatim inside "optimized"
  • Prefer: names / institutions / numbers / strong verbs / proper nouns
  ${isAssertive ? '• Assertive build — favor verbs and declarative phrases' : '• Soft build — favor concrete nouns'}

delivery_tips (3-5, REQUIRED):
  • SPECIFIC to THIS text — what to say with more confidence, what wording to swap, what micro-techniques to use
  • Each = one sentence with a concrete action (e.g. "Drop every 'kind of'", "Stress 'led' on this line", "Cut the trailing 'and stuff' so the close lands")
  • At least 2 must contain a specific word swap or stress (e.g. "'I'm Bing-Yu' lands stronger than 'This is Bing-Yu' for an intro")
  • No generic filler ("be confident", "speak slowly")
  • English only

coaching_script (REQUIRED, TTS will speak this aloud, NOT shown as bullets):
  • Tone of a friend sitting next to you after a mock interview, giving concrete pointers
  • 60-130 words; no lists, no markdown, no "first... second..."
  • Naturally weave in 2-3 of the most important delivery_tips
  • MUST include at least one concrete "swap A for B" or "stress this word" suggestion
  • Warm but direct — not a formal grading report
  • English only

${isAssertive ? `loud_segment (assertive build only):
  Pick ONE short climax phrase (3-8 words) that will be wrapped in [loud]` : ''}`;
}

function buildPromptJA(args: BuildPromptArgs): string {
  const { text, level, scenarioId, frameworkRole, frameworkBody, audienceLabel, audienceSignals, mode, followupContext, isPreview } = args;
  const audienceBlock = audienceLabel
    ? `Audience：相手は ${audienceLabel} です。書き直す際、評価ポイントを取り入れてください：
  ${audienceSignals.map((s) => `• ${s}`).join('\n  ')}`
    : audienceSignals.length
    ? `重点：${audienceSignals.join('、')}。`
    : '';
  const isAssertive = level >= 7;
  const modeRule = mode === 'critique'
    ? '\n[CRITIQUE MODE] ユーザーは主に「友人が模擬面接の相手をしてくれる」ようなフィードバックを聞きたい。optimized / optimized_tagged は引き続き生成（任意で再生可能）するが、画面の主体は delivery_tips を表示する。delivery_tips は言い回しの修正・強調・間の取り方・トーンを含めること。coaching_script はそれらを自然な口語アドバイスにする。'
    : '';

  const fuBlock = followupContext
    ? `\n[FOLLOW-UP CONTEXT — 面接官の追加質問への回答であり、自己紹介ではない]
面接官の質問：
"""
${followupContext.question}
"""
${followupContext.opener_excerpt ? `先ほどの自己紹介の要点：「${followupContext.opener_excerpt}」` : ''}

→ optimized は「この質問に対する良い回答」でなければならない（単なる文章美化ではない）。coaching_script は「なぜこの回答が ${audienceLabel ?? '面接官'} に響くのか」を具体的に述べる。`
    : '';

  // v4.12: see zh prompt — preview shows structure/tone only, no fabricated facts.
  const previewBlock = isPreview && followupContext
    ? `\n[PREVIEW MODE — 構造サンプル、ユーザー自身の回答ではない]
ユーザーはまだ回答していない。この質問への答え方の枠組みを見せる。

→ optimized: 60-130 字の一人称サンプル。**具体的な事実は一切捏造しないこと**。
   絶対に書いてはいけない：
     ✗ 学校名（東大、京大、台大、ハーバード…）
     ✗ 会社・機関名（Google、Apple、トヨタ…）
     ✗ 具体的な年・学年・地名・人名・授業名・職名
   汎用の置き換え可能な表現を使う：
     ✓ 「現在 ___ の準備をしています」「___ という分野に特に興味があります」
     ✓ 「以前、関連するプロジェクトに参加したことがあります」
   目的：ユーザーがコピーするのは**答え方の枠組みと口調**であり、「自分の物語」ではない。
→ coaching_script: この質問の核心、面接官が見たいもの、回答の構造を説明。
→ delivery_tips: 3-5 個の「この質問でやりがちな失敗 + 回避方法」。`
    : '';

  return `あなたは ${frameworkRole}。${followupContext ? 'ユーザーは「' + scenarioId + '」模擬面接の追加質問ターンを練習中です' : 'ユーザーは「' + scenarioId + '」シーンの下書きをタイピングで入力しました'}（音声なし、テキストのみ）。仕事：
(1) 文章を「**最小限の編集**」で改善する — ユーザーの話し方・語彙・文の骨格・事実をすべて残す。明らかにぎこちない箇所（フィラー連発、冗長、弱い動詞、論理のジャンプ）だけを直す。**目標は「ユーザー本人のアップグレード版」であって「LLM が書き直した版」ではない**。読み返した時に「これは私の言い方じゃない」と感じるなら、直しすぎ。
(2) この下書き専用の delivery 提案を 3-5 個（汎用的なフレーム説明はNG）
(3) coaching_script を別途用意（TTS が口語アドバイスとして読み上げる）

CRITICAL: 全文を日本語で出力してください。入力が他言語（中国語・英語など）でも、出力は日本語のみ。途中で言語を切り替えないこと。出力に中国語の漢字（簡体・繁体）や英語の文章を含めないこと。${modeRule}${fuBlock}${previewBlock}

${isPreview ? '（PREVIEW モード：未回答、optimized は生成サンプル）' : '原文：'}
"""
${text || '（未回答）'}
"""

${intensityBlock(level, 'ja')}

構造フレーム：
${frameworkBody}

${audienceBlock}

ハードルール：
- 元の事実をすべて保持。名前・数字・会社名を捏造しない
- すべての出力フィールドは日本語のみ
- 純粋な口語散文 — 箇条書き・markdown は使わない
- "optimized" の中に bracket tag を入れない
- 簡潔に：書き直し後は原文の ±10% 以内（Fish TTS は文字数に比例して長くなる）
- 自然な話し言葉（カジュアルすぎず、堅すぎず）

emphasis_terms (4-6 個)：
  • 聞き手に覚えてほしいキーワードを抽出（各 1-6 文字程度）
  • 必ず "optimized" の中に逐語で出現する文字列
  • 優先：人名 / 機関 / 数字 / 強い動詞 / 専門用語
  ${isAssertive ? '• 強気版 — 動詞と宣言的なフレーズ多め' : '• 穏健版 — 事実名詞中心'}

delivery_tips (3-5、必須)：
  • この具体的な文章に対して、どこを自信を持って言うか、どの言葉を入れ替えるか、どの細かい技術を使うかを明示
  • 各 1 文、具体的な動作（例：「『たぶん』を全部削除」「『主導した』を強く読む」「最後の『〜かなと』を削るとキレが出る」）
  • 少なくとも 2 つは具体的な単語置換または強調を含む
  • 一般論はNG（「自信を持って」など）
  • 日本語のみ

coaching_script (必須、TTS が読み上げる、bullet 表示はしない)：
  • 模擬面接の後に親友が隣に座って具体的なアドバイスをくれるような口調
  • 80-150 文字；箇条書きNG・markdownNG・「第一に第二に」NG
  • 最も重要な delivery_tips を 2-3 個、自然に織り込む
  • 「A を B に置き換えて」「この言葉を強く」のような具体的なアドバイスを少なくとも 1 つ含む
  • 温かいが直接的、フォーマルな評価レポートにはしない
  • 日本語のみ

${isAssertive ? `loud_segment (強気版のみ)：
  短いクライマックスフレーズ（4-12 文字）を 1 つ選ぶ。[loud] で囲まれる` : ''}`;
}

export async function POST(req: NextRequest) {
  const user = await getAuthedUser(req);
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  let body: {
    text?: string;
    scenarioId?: string;
    sliderDelta?: SliderDelta;
    locale?: 'en' | 'zh-TW' | 'ja';
    replyLocale?: 'en' | 'zh-TW' | 'ja';
    mode?: 'shadow' | 'critique';
    frameworkOverride?: FrameworkId;
    followupContext?: { question?: string; opener_excerpt?: string };
  };
  try { body = await req.json(); } catch { body = {}; }

  const text = (body.text ?? '').trim();
  // v4.6: when a followup question is supplied AND user text is too short to
  // meaningfully rewrite, run in PREVIEW mode (Mirror generates a sample
  // answer to the Q based on profile). This is the "preview before answering"
  // path the dock uses for the question-stage chooser.
  const followupQuestion = body.followupContext?.question?.trim() ?? '';
  const followupContextNorm = followupQuestion
    ? {
        question: followupQuestion,
        opener_excerpt: body.followupContext?.opener_excerpt?.trim() || undefined,
      }
    : undefined;
  const isPreview = !!followupContextNorm && text.length < 15;

  // v3 (2026-04-26 fix) — mode-aware min length:
  //   shadow: needs ≥15 chars to meaningfully rewrite
  //   critique: needs ≥5 chars (just delivery analysis, even short intros work)
  const requestedMode: 'shadow' | 'critique' = body.mode === 'critique' ? 'critique' : 'shadow';
  const minLen = requestedMode === 'critique' ? 5 : 15;
  if (!isPreview && text.length < minLen) {
    return NextResponse.json(
      { error: `Text too short (min ${minLen} chars for ${requestedMode} mode)`, code: 'TEXT_TOO_SHORT', minLen, mode: requestedMode },
      { status: 400 },
    );
  }
  if (text.length > 4000) {
    return NextResponse.json({ error: 'Text too long' }, { status: 400 });
  }

  const scenarioId = body.scenarioId ?? 'general';
  const delta = body.sliderDelta ?? {};
  // v3 locale precedence: replyLocale (cross-lingual practice override)
  // > locale (legacy alias) > zh-TW default. Accepts en | zh-TW | ja.
  const rawLocale = body.replyLocale ?? body.locale ?? 'zh-TW';
  const replyLocale: 'en' | 'zh-TW' | 'ja' =
    rawLocale === 'en' ? 'en' : rawLocale === 'ja' ? 'ja' : 'zh-TW';
  const mode: 'shadow' | 'critique' = body.mode === 'critique' ? 'critique' : 'shadow';
  // Same assertive-cap as the audio /optimize route — see that file for the
  // "Fish TTS + formal text → Mainland accent" rationale.
  let cappedIntensity = computeIntensity(delta);
  if (scenarioId === 'interview' && cappedIntensity > 6) cappedIntensity = 6;

  // Pick framework + audience signals (mirror /optimize logic, profile lookup
  // for interview scenario so the rewrite is audience-aware).
  let frameworkId: FrameworkId = body.frameworkOverride ?? DEFAULT_FRAMEWORK[scenarioId] ?? 'STAR';
  let audienceLabel: string | null = null;
  let audienceSignals: string[] = [];
  if (scenarioId === 'interview' && !body.frameworkOverride) {
    const supabase = createServiceSupabase();
    const { data: profile } = await supabase
      .from('interview_profiles')
      .select('subtype, label, signals')
      .eq('creator_id', user.id)
      .order('last_used_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (profile) {
      const cfg = getSubtypeConfig(profile.subtype);
      frameworkId = cfg.framework;
      audienceLabel = profile.label;
      audienceSignals = Array.isArray(profile.signals) && profile.signals.length
        ? (profile.signals as string[])
        : cfg.signals;
    }
  }
  const framework = getFramework(frameworkId);
  const intensityLevel = cappedIntensity;
  const profile = intensityProfile(intensityLevel);

  // Charge credits
  let charge;
  try {
    charge = await chargeCredits({
      userId: user.id,
      operation: 'scenario_optimize',
      amount: CREDIT_COST.scenario_optimize,
      metadata: { scenario_id: scenarioId, framework: frameworkId, intensity: intensityLevel, source: 'text', mode, reply_locale: replyLocale },
    });
  } catch (e) {
    if (e instanceof InsufficientCreditsError) {
      return NextResponse.json(
        { error: 'INSUFFICIENT_CREDITS', balance: e.balance, resets_at: e.resets_at },
        { status: 402 },
      );
    }
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }

  // L1 rewrite
  const genai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY! });
  let optimized = '';
  let adjustments: string[] = [];
  let emphasisTerms: string[] = [];
  let loudSegment: string | null = null;
  let deliveryTips: string[] = [];
  let coachingScript = '';
  let optimizationStatus: 'ok' | 'fallback_original' = 'ok';
  let optimizationWarning: string | null = null;

  const runGemini = async (extraDirective: string) => {
    const promptText = buildPrompt({
      text, level: intensityLevel, scenarioId,
      frameworkRole: framework.role, frameworkBody: framework.framework,
      audienceLabel, audienceSignals, replyLocale, mode,
      followupContext: followupContextNorm,
      isPreview,
    }) + extraDirective;
    const response = await genai.models.generateContent({
      model: 'gemini-2.5-flash',
      contents: [{ role: 'user', parts: [{ text: promptText }] }],
      config: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            optimized:       { type: Type.STRING },
            adjustments:     { type: Type.ARRAY, items: { type: Type.STRING } },
            emphasis_terms:  { type: Type.ARRAY, items: { type: Type.STRING } },
            loud_segment:    { type: Type.STRING, nullable: true },
            delivery_tips:   { type: Type.ARRAY, items: { type: Type.STRING } },
            coaching_script: { type: Type.STRING },
          },
          required: ['optimized', 'adjustments', 'emphasis_terms', 'delivery_tips', 'coaching_script'],
        },
        // Typed/spoken interview feedback is latency-sensitive. Disabling
        // Gemini thinking keeps the first TTS request from waiting on hidden
        // reasoning tokens while preserving the structured rewrite contract.
        thinkingConfig: { thinkingBudget: 0 },
        temperature: 0.3,
        maxOutputTokens: 4096,
      },
    });
    const parsed = JSON.parse((response.text || '').trim());
    return {
      optimized: typeof parsed.optimized === 'string' ? parsed.optimized.trim() : '',
      adjustments: Array.isArray(parsed.adjustments) ? parsed.adjustments : [],
      emphasisTerms: Array.isArray(parsed.emphasis_terms) ? parsed.emphasis_terms : [],
      loudSegment: typeof parsed.loud_segment === 'string' ? parsed.loud_segment.trim() : null,
      deliveryTips: Array.isArray(parsed.delivery_tips) ? parsed.delivery_tips : [],
      coachingScript: typeof parsed.coaching_script === 'string' ? parsed.coaching_script.trim() : '',
    };
  };

  let localeViolation = false;
  try {
    const first = await runGemini('');
    optimized = first.optimized;
    adjustments = first.adjustments;
    emphasisTerms = first.emphasisTerms;
    loudSegment = first.loudSegment;
    deliveryTips = first.deliveryTips;
    coachingScript = first.coachingScript;

    // Check whether Gemini honored the language directive. Only retry/fail on
    // `optimized` — that's the primary TTS content. coachingScript/deliveryTips
    // will be patched to safe defaults if wrong locale rather than failing.
    const optimizedViolated = outputViolatesLocale(replyLocale, optimized);

    if (optimizedViolated) {
      const langName = replyLocale === 'en' ? 'English' : replyLocale === 'ja' ? '日本語' : '繁體中文';
      console.warn(`[optimize-text] retry: replyLocale=${replyLocale} but optimized had wrong-language characters`);
      const stricter = `\n\n=== RETRY DIRECTIVE ===\nThe previous output contained text in the wrong language. EVERY output field MUST be in ${langName}. Re-do the rewrite from scratch in ${langName} only.`;
      const second = await runGemini(stricter);
      if (!outputViolatesLocale(replyLocale, second.optimized)) {
        optimized = second.optimized;
        adjustments = second.adjustments;
        emphasisTerms = second.emphasisTerms;
        loudSegment = second.loudSegment;
        deliveryTips = second.deliveryTips;
        coachingScript = second.coachingScript;
      } else {
        localeViolation = true;
      }
    }

    // If coaching/tips are in wrong locale (but optimized is fine), patch to
    // safe defaults rather than failing — these are secondary text, not primary TTS.
    if (!localeViolation) {
      const defaultCoaching = replyLocale === 'en'
        ? 'Keep the core content but make your opening more direct, and stress one key phrase so the listener knows what to remember.'
        : replyLocale === 'ja'
        ? '内容はそのままで大丈夫です。冒頭をもう少し直接的にして、相手に覚えてほしい言葉を一つ強調すると伝わりやすくなります。'
        : '內容本身可以保留，但開場要再直接一點，並挑一個最想讓對方記住的詞加重音，整體會更有力。';
      if (outputViolatesLocale(replyLocale, coachingScript)) {
        coachingScript = defaultCoaching;
      }
      if (deliveryTips.some((tip: string) => outputViolatesLocale(replyLocale, tip))) {
        deliveryTips = [];
      }
    }

    if (!optimized) {
      optimized = text;
      optimizationStatus = 'fallback_original';
      optimizationWarning = '優化結果為空，已退回原文';
    }
  } catch (e) {
    console.error('optimize-text L1 failed:', e);
    optimized = text;
    optimizationStatus = 'fallback_original';
    optimizationWarning = `優化失敗：${(e as Error).message}`;
  }

  // Fail loudly if locale enforcement failed even after retry. Refund credits
  // (this run produced unusable output) and return 422 so the frontend can
  // show "translation failed, please retry" instead of streaming wrong-locale
  // TTS audio that the user has to abort.
  if (localeViolation) {
    await refundCredits({
      userId: user.id,
      operation: 'scenario_optimize',
      amount: CREDIT_COST.scenario_optimize,
      reason: `locale_mismatch:${replyLocale}`,
      metadata: { scenario_id: scenarioId, source: 'text', mode, reply_locale: replyLocale },
    }).catch((err) => console.warn('[optimize-text] refund failed:', err?.message));
    const langName = replyLocale === 'en' ? 'English' : replyLocale === 'ja' ? '日本語' : '繁體中文';
    return NextResponse.json(
      {
        error: `Mirror could not generate output in ${langName}. Please retry.`,
        code: 'LOCALE_MISMATCH',
        reply_locale: replyLocale,
      },
      { status: 422 },
    );
  }
  if (!coachingScript) {
    coachingScript = deliveryTips.length
      ? deliveryTips.join('。')
      : replyLocale === 'en'
      ? 'I would keep the core content, but make the opening more direct and choose one phrase to stress so the listener knows what to remember.'
      : replyLocale === 'ja'
      ? '内容はそのままで大丈夫ですが、冒頭をもう少し直接的にして、相手に覚えてほしい言葉を一つ強調すると伝わりやすくなります。'
      : '內容本身可以保留，但開場要再直接一點，並挑一個最想讓面試官記住的詞加重音，整體會更像正式自我介紹。';
  }

  const injectResult = injectProsodyTags({
    text: optimized, level: intensityLevel, emphasisTerms, loudSegment,
  });

  return NextResponse.json(
    {
      scenario_id: scenarioId,
      framework: framework.id,
      framework_label: framework.displayName,
      audience_label: audienceLabel,
      slider_delta: delta,
      mode,
      reply_locale: replyLocale,
      original: text,
      optimized,
      optimized_tagged: injectResult.tagged,
      adjustments,
      coaching_tips: framework.coachingTips,
      delivery_tips: deliveryTips,
      coaching_script: coachingScript,
      optimization_status: optimizationStatus,
      optimization_warning: optimizationWarning,
      intensity_level: profile.level,
      intensity_camp: profile.camp,
      intensity_label: profile.label,
      emphasis_terms: emphasisTerms,
      tag_counts: injectResult.counts,
    },
    {
      headers: {
        'X-Credits-Remaining': String(charge.balance_after),
        'X-Credits-Resets-At': charge.resets_at,
      },
    },
  );
}
