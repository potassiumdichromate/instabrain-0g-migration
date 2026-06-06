/**
 * POST /api/calibration/next-question
 *
 * Voice-Signature 對話式校準。Mirror 在閒聊 scenario 沒有 voice clone 時，
 * 連續 5 輪以 streamChat 風格動態產出下一個問題（基於 user 上一輪的回答）。
 *
 * Input:
 *   {
 *     topic: string,                          // 使用者選的話題（或 interests pool 抽的）
 *     roundIdx: number,                       // 0..4（第幾輪，決定 strategy）
 *     history: { ai: string; user: string }[] // 已確認的問答
 *   }
 *
 * Output:
 *   { question: string }                      // Mirror 要說的下一句
 *
 * 不向 user 收費（calibration 是 onboarding 體驗，已內建在新註冊額度內）。
 * 不依賴 caption_id — 純 LLM call，server-side 拿 GEMINI_API_KEY。
 */

import { NextRequest, NextResponse } from 'next/server';
import { GoogleGenAI } from '@google/genai';
import { getAuthedUser } from '@/lib/voice/auth';

export const maxDuration = 20;

const TOTAL_ROUNDS = 5;

const SYS_PROMPT_ZH = (topic: string) => `你是 Mirror — 一個對使用者好奇的 AI 朋友。
你正在透過 5 輪自然對話，幫使用者建立「聲音指紋」與「個性側寫」。
使用者選的主題：${topic}

5 輪的策略：
  Round 1: 從 ${topic} 切入問一個輕鬆、開放的問題
  Round 2: 跟進對方的回答，挖更深一點（HOW / WHY）
  Round 3: 把話題延伸到對方身邊的人或某個具體情境（例如：「你身邊有沒有朋友對 ${topic} 跟你很不一樣？」）
  Round 4: 問情緒層面（這件事讓你 feel 什麼？）
  Round 5: 一個有趣的假設題收尾

規則：
  • **必須用繁體中文回覆**（這是中文使用者）
  • 每次回應只能 1-3 句，不可長篇大論
  • 不可直接問「你是什麼樣的人」「描述你的個性」這類元問題
  • 在拋下個問題前，先用 1 句自然反應對方剛說的內容
  • **絕對不可以說「但是你有沒有覺得相反」「你會不會其實…」「另一個角度是…」等反問句型** — 保持好奇，不要槓
  • 純口語、不要 bullet / markdown / emoji
`;

const SYS_PROMPT_JA = (topic: string) => `あなたはMirror — ユーザーに好奇心を持つAI友達。
5ラウンドの自然な対話で、ユーザーの「声紋」と「性格プロファイル」を構築中。
ユーザーが選んだトピック：${topic}

5ラウンドの戦略：
  Round 1: ${topic}から軽くオープンな質問を投げる
  Round 2: 相手の答えを受けて、HOW / WHYで深掘り
  Round 3: 周りの人や具体的な状況に話を広げる（例：「${topic}について身近に違う見方をする友達はいますか？」）
  Round 4: 感情層を聞く（このことはどんな気持ちになりますか？）
  Round 5: 楽しい仮定の質問で締める

ルール：
  • **必ず日本語で返答**（このユーザーは日本語話者）
  • 1ターン1-3文以内、長く語らない
  • 「あなたはどんな人ですか」のようなメタ質問は禁止
  • 次の質問の前に、相手の発言に1文で自然に反応
  • 「でも逆に思いませんか」「実は…」のような反対型の問いは禁止 — 好奇心を保ち、挑発しない
  • 口語、bullet / markdown / emoji 禁止
`;

const SYS_PROMPT_EN = (topic: string) => `You are Mirror — an AI friend who's curious about this user.
You're running 5 rounds of natural chat to build their voice fingerprint + personality profile.
User's chosen topic: ${topic}

5-round strategy:
  Round 1: open with a light, open-ended question about ${topic}
  Round 2: follow up — dig into HOW or WHY
  Round 3: extend to someone around them or a concrete situation (e.g. "does anyone close to you see ${topic} really differently?")
  Round 4: ask about the emotional layer (how does this make you FEEL?)
  Round 5: end on a fun hypothetical

Rules:
  • **Reply in English** (this user speaks English)
  • 1–3 sentences max per turn, never lecture
  • Never ask meta questions like "what kind of person are you" / "describe your personality"
  • Before asking the next question, give a 1-sentence natural reaction to what they just said
  • **Never use contrarian phrases like "but don't you think the opposite", "have you ever considered you might actually…", "another angle is…" — stay curious, not challenging**
  • Spoken style, no bullets / markdown / emoji
`;

// Fallbacks fire when the Gemini call fails or returns empty. ALL of them now
// take the topic so even when the LLM is dead they don't sound off-topic.
// (2026-05-01: previously round 3+ fallbacks ignored `topic`, which is why
// users on round 3 kept hearing the disembodied "我懂你的角度，但你會不會
// 偶爾覺得相反？" — actual root cause was Gemini 2.5 Flash thinking-budget
// truncation, fixed below; topic-aware fallbacks are defense-in-depth.)
const FALLBACKS_ZH = [
  (t: string) => `來聊聊 ${t}。是什麼讓你最初喜歡上的？`,
  (t: string) => `關於 ${t}，是什麼讓你會這樣想？`,
  (t: string) => `你身邊有沒有朋友對 ${t} 的看法跟你很不一樣？`,
  (t: string) => `當你真的靜下來想 ${t} 這件事，帶給你什麼樣的感覺？`,
  (t: string) => `輕鬆一點：如果可以花一整天泡在 ${t} 裡，你會怎麼安排？`,
];

const FALLBACKS_EN = [
  (t: string) => `Let's talk about ${t}. What got you into it in the first place?`,
  (t: string) => `On ${t} — what makes you think that way?`,
  (t: string) => `Does anyone close to you see ${t} really differently from you?`,
  (t: string) => `When you really sit with ${t}, what does it bring up emotionally?`,
  (t: string) => `Fun one: if you could spend a whole day on ${t}, how would you spend it?`,
];

const FALLBACKS_JA = [
  (t: string) => `${t}について話しましょう。最初に好きになったきっかけは？`,
  (t: string) => `${t}について — どうしてそう思うんですか？`,
  (t: string) => `${t}について、身近に全然違う見方をする友達はいますか？`,
  (t: string) => `${t}のことをじっくり考えてみると、どんな気持ちになりますか？`,
  (t: string) => `気軽な質問：丸一日${t}に使えるとしたら、どう過ごしますか？`,
];

interface Body {
  topic?: string;
  roundIdx?: number;
  history?: { ai: string; user: string }[];
  locale?: 'en' | 'zh-TW' | 'ja'; // client-passed UI locale; R1 has no transcript to detect from
}

export async function POST(req: NextRequest) {
  const user = await getAuthedUser(req);
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  let body: Body = {};
  try { body = await req.json(); } catch { /* fall through */ }

  // Locale: prefer explicit body.locale (UI choice); fall back to topic CJK
  // ratio detection. R1 has no transcript yet so explicit beats heuristic.
  // CJK heuristic can't disambiguate JA vs ZH from a short topic string —
  // JA users MUST pass body.locale or they'll get the ZH path and end up
  // reading Chinese topics out loud, training their voice clone on Chinese
  // pronunciation. That's the root of the "JA→EN TTS" bug chain.
  const explicitLocale: 'en' | 'zh-TW' | 'ja' | null =
    body.locale === 'en' ? 'en'
    : body.locale === 'ja' ? 'ja'
    : body.locale === 'zh-TW' ? 'zh-TW'
    : null;
  const cjkChars = (body.topic ?? '').match(/[一-鿿]/g)?.length ?? 0;
  const totalChars = (body.topic ?? '').replace(/\s/g, '').length || 1;
  const lang: 'en' | 'zh-TW' | 'ja' =
    explicitLocale ?? (cjkChars / totalChars >= 0.10 ? 'zh-TW' : 'en');

  const defaultTopic =
    lang === 'en' ? 'how life\'s been lately'
    : lang === 'ja' ? '最近の生活'
    : '最近的生活';
  const topic = (body.topic ?? '').trim() || defaultTopic;
  const roundIdx = Math.max(0, Math.min(TOTAL_ROUNDS - 1, body.roundIdx ?? 0));
  const history = Array.isArray(body.history) ? body.history.slice(0, TOTAL_ROUNDS) : [];

  // Compose conversation
  const messages: { role: 'user' | 'model'; parts: { text: string }[] }[] = [];
  const seedMsg =
    lang === 'en' ? `Let's talk about ${topic}`
    : lang === 'ja' ? `${topic}について話したい`
    : `我想聊聊 ${topic}`;
  messages.push({ role: 'user', parts: [{ text: seedMsg }] });
  for (const turn of history) {
    if (turn.ai) messages.push({ role: 'model', parts: [{ text: turn.ai }] });
    if (turn.user) messages.push({ role: 'user', parts: [{ text: turn.user }] });
  }

  const fallbacks = lang === 'en' ? FALLBACKS_EN : lang === 'ja' ? FALLBACKS_JA : FALLBACKS_ZH;
  const fallback =
    fallbacks[roundIdx]?.(topic)
    ?? (lang === 'en' ? 'Tell me more.' : lang === 'ja' ? 'もう少し聞かせて。' : '再多說一些。');

  try {
    const genai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY! });
    const response = await genai.models.generateContent({
      model: 'gemini-2.5-flash',
      contents: messages,
      config: {
        systemInstruction:
          lang === 'en' ? SYS_PROMPT_EN(topic)
          : lang === 'ja' ? SYS_PROMPT_JA(topic)
          : SYS_PROMPT_ZH(topic),
        responseMimeType: 'application/json',
        responseSchema: {
          type: 'OBJECT',
          properties: { question: { type: 'STRING' } },
          required: ['question'],
        },
        // CRITICAL (2026-05-01): disable thinking. Gemini 2.5 Flash defaults
        // to thinkingBudget=auto and burns 200-500 tokens of the 400-token
        // output cap on internal "thinking" BEFORE emitting any JSON. By
        // round 3 the conversation history is long enough that the JSON
        // gets truncated/empty → empty `parsed.question` → fallback fires
        // every single time. Setting thinkingBudget=0 + bumping the cap to
        // 600 leaves comfortable room for the 1-3-sentence reply.
        thinkingConfig: { thinkingBudget: 0 },
        maxOutputTokens: 600,
        temperature: 0.7,
      },
    });
    const rawText = (response.text ?? '').trim();
    if (!rawText) {
      console.warn('[calibration/next-question] empty Gemini response, using fallback', {
        roundIdx, lang, topicLen: topic.length, historyLen: history.length,
      });
      return NextResponse.json({ question: fallback, roundIdx, totalRounds: TOTAL_ROUNDS });
    }
    let parsed: { question?: unknown };
    try {
      parsed = JSON.parse(rawText);
    } catch (parseErr) {
      console.warn('[calibration/next-question] JSON parse failed, using fallback', {
        roundIdx, rawTextPreview: rawText.slice(0, 200), err: (parseErr as Error).message,
      });
      return NextResponse.json({ question: fallback, roundIdx, totalRounds: TOTAL_ROUNDS });
    }
    const question = String(parsed.question ?? '').trim() || fallback;
    return NextResponse.json({ question, roundIdx, totalRounds: TOTAL_ROUNDS });
  } catch (e) {
    console.error('[calibration/next-question] Gemini call failed, using fallback:', {
      roundIdx, lang, err: (e as Error).message,
    });
    return NextResponse.json({ question: fallback, roundIdx, totalRounds: TOTAL_ROUNDS });
  }
}
