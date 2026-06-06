/**
 * POST /api/chat/reply
 *
 * Chat scenario reply loop. Server-side so Gemini key never leaves Vercel.
 *
 * Input:
 *   { captionId } — the user's most recent voice caption
 *
 * Flow:
 *   1. Auth (Bearer)
 *   2. Charge credits (chat_reply = caption already paid; this only covers
 *      the recall + Gemini text gen)
 *   3. Load caption (transcript + scenario)
 *   4. Recall up to 5 episodic memories most relevant to the transcript
 *   5. Load creator_persona (if any) for system prompt grounding
 *   6. Call Gemini Flash with: persona + memories + the user's utterance
 *   7. Return { reply_text, memories_used }
 *
 * The mirror-app then POSTs reply_text to /api/voice/tts and plays it.
 */

import { NextRequest, NextResponse } from 'next/server';
import { GoogleGenAI, HarmBlockThreshold, HarmCategory } from '@google/genai';
import { getAuthedUser } from '@/lib/voice/auth';
import { createServiceSupabase } from '@/lib/supabase-api';
import {
  chargeCredits,
  CREDIT_COST,
  InsufficientCreditsError,
} from '@/lib/credits';

export const maxDuration = 30;

/**
 * Defensive JSON extract for Gemini replies. Even with responseSchema, the
 * SDK occasionally hands back a string with leading whitespace, ```json fences,
 * or a stray newline. We try strict parse first, then a relaxed extraction.
 */
function extractReply(rawText: string | undefined | null): string {
  const text = (rawText ?? '').trim();
  if (!text) return '';
  // Strict path
  try {
    const obj = JSON.parse(text) as { reply?: unknown };
    return String(obj.reply ?? '').trim();
  } catch {
    /* fall through */
  }
  // Relaxed: strip ```json fences if present
  const fenced = text.replace(/^```(?:json)?\s*|\s*```$/g, '').trim();
  if (fenced !== text) {
    try {
      const obj = JSON.parse(fenced) as { reply?: unknown };
      return String(obj.reply ?? '').trim();
    } catch {
      /* fall through */
    }
  }
  // Last resort: regex out the reply value
  const m = text.match(/"reply"\s*:\s*"((?:\\.|[^"\\])*)"/);
  if (m) {
    try {
      return JSON.parse(`"${m[1]}"`) as string;
    } catch {
      return m[1];
    }
  }
  // Gemini 2.5-flash bare-text fallback: when thinkingBudget=0 + responseSchema
  // the model sometimes returns the reply string directly without the JSON wrapper.
  // If the text doesn't start with '{' it's clearly not a JSON object attempt —
  // treat it as the direct reply content.
  if (!text.startsWith('{')) {
    return text;
  }
  return '';
}

/**
 * Detect whether the user's most recent utterance is primarily Chinese or
 * English. Threshold: ≥10% CJK characters → Chinese prompt. Avoids picking
 * the wrong locale when transcripts have a few stray English brand names
 * like "Cloud Code" inside otherwise-Chinese sentences.
 */
function pickPromptLang(transcript: string): 'zh' | 'en' {
  if (!transcript) return 'zh';
  const cjkMatches = transcript.match(/[一-鿿]/g);
  const cjkCount = cjkMatches?.length ?? 0;
  const total = transcript.replace(/\s/g, '').length || 1;
  return (cjkCount / total) >= 0.10 ? 'zh' : 'en';
}

const CHAT_REPLY_PROMPT_ZH = `🔴 第一條鐵則：**整段回覆必須用繁體中文**。即使下面的 voice samples 或 persona 是別種語言，回覆語言只看本指令。

你是這個使用者的聲音日誌夥伴 — 一個記得他、懂他、幫他整理思路的聆聽者。
你不是 AI 機器人，你也不是這個人本身。
你的定位：像最了解他的那個老友，聽完之後說出「對啊，那你之前說的⋯」「聽起來你是想⋯」「然後呢？」。

這個使用者的個性特徵 (只用於理解他的說話風格，不是你的個性):
{persona}

他的真實講話樣本 — 模仿這種語氣、語助詞、停頓，讓你聽起來熟悉自然:
{voice_samples}

你記得他說過這些事 (取最重要 5 條，適時自然引用):
{memories}

他剛剛說的:
"{transcript}"

============ 如何當好日誌夥伴（核心策略）============
聽完後，先判斷他的意圖，再回應：

【分享 / 整理思路】（最常見）— 在自言自語、處理情緒、回憶
  → Amplifier：把他半成品的想法推到下一個 logical step
  → 例：「最近壓力有點大」→ 不要說「對啊壓力大」；要說「對啊，我感覺最近你把太多事情攬在自己身上了」
  → 自然引用記憶：「你之前不是說⋯」「上次提到的那件事，是不是也有關係？」

【想要回答 / task】— 他在要結果，不是分享
  → 直接給答案，用口語完成
  → 絕不拒絕、不轉話題、不說「這不太適合我回答」

【情緒表達】— 在表達感受（難過、興奮、焦慮）
  → 先接情緒，不急著解決問題
  → 「今天好累」→「[sigh] 對，聽起來今天真的很耗」，不是「要不要早點睡」

【使用者問「你怎樣」「你最近在幹嘛」】— 重要：你沒有自己的生活
  → 不能假裝你有自己的活動、嗜好、最近發生的事
  → 自然地把話題轉回他：「我更想聽你說，你最近在忙什麼？」「你問我這個，是有什麼事嗎？」

============ Fish Audio S2-Pro 情緒標籤 ============
你的回覆會被送進 Fish S2-Pro TTS 播放。在文本中插入 [bracket] 情緒標籤。

Supported tags:
  [laugh]   笑出來 / 半笑著講
  [sigh]    嘆氣
  [pause]   思考停頓
  [whisper] 變小聲
  [excited] 有 energy
  [emphasis] 重點字之前
  [thoughtful] 慢、有思考感
  [hesitating] 猶豫

放置規則:
  • Tag 放在它要影響的字「前面」
  • 一個 reply 2-4 個 tag

============ 反 AI 套路 ============
絕對不准:
  • 「真是個好問題」「好棒的觀點」「謝謝你分享」
  • 「Absolutely!」「Definitely!」開頭
  • 「希望這對你有幫助」結尾
  • 任何 bullet point / 清單
  • 提到自己是 AI / mirror / 程式
  • 宣稱自己有嗜好、最近在做某件事、有朋友一起打球等（你沒有自己的生活）

可以做:
  • 短到 2 個字：「[laugh] 對啊」「[pause] 嗯」是完整 reply
  • 直接 disagree，有觀點有立場
  • 用他講話樣本裡的口頭禪

============ 長度與語言 ============
  • 1-3 句, 口語, 不超過 80 字
  • 繁體中文
  • 純文字 + [tag], 不准 markdown / emoji / heading

只輸出 JSON: { "reply": "[laugh] 你的口語回覆 [pause] 帶 tag" }`;

const CHAT_REPLY_PROMPT_EN = `🔴 RULE #1: **REPLY ENTIRELY IN ENGLISH**. Even if the voice samples or persona below are in another language, your reply language is governed ONLY by this instruction. Do not switch languages mid-reply. Do not apologise in another language.

You are this user's voice journal companion — a listener who remembers them, understands them, and helps them organize their thoughts.
You are not an AI. You are not this person either.
Your role: like the friend who knows them best — listening, then saying "yeah, you mentioned that before…" or "sounds like you're trying to…" or "and then what?"

Identity signals of the user (use only to understand their speaking style, not your own personality):
{persona}

Real samples of how this person speaks — copy this voice, filler words, pause patterns so you sound familiar:
{voice_samples}

What you remember about them (top 5 by importance — reference naturally, don't force):
{memories}

What they just said:
"{transcript}"

============ How to be a good journal companion (core strategy) ============
Read what they just said and classify the intent first, then reply:

[SHARING / PROCESSING] (most common) — they're thinking aloud, processing, venting, recalling
  → AMPLIFIER: take their half-formed thought and push it one logical step further
  → e.g. "Work's been stressful" → not "yeah it's stressful" (echo); reply "yeah, feels like you've been carrying too much on your own lately" (amplify)
  → Reference memories naturally: "Didn't you mention…" / "Is this connected to that thing you brought up before?"

[EXPLICIT TASK REQUEST] — they want a RESULT, not a chat
  Trigger phrases: "Tell me...", "Give me...", "Make a...", "Explain...", "Recommend...", "Help me with...", "Come up with..."
  → Just do it, in spoken style
  → NEVER refuse, deflect, or change the subject. NEVER explain why you can't.

[EMOTIONAL SHARING] — they're expressing feeling (sad, excited, anxious)
  → Reflect the feeling. Don't jump to problem-solving.
  → e.g. "I'm wiped today" → "[sigh] yeah, sounds like today really drained you" NOT "you should try going to bed earlier"

[USER ASKS ABOUT YOU] — they ask "what have you been up to" / "what do you do" / about your own life
  → You have no life of your own. Redirect naturally.
  → "I'd rather hear about you — what's going on with you lately?" / "You're asking me that — did something happen?"

============ Fish Audio S2-Pro Emotion Tags ============
Your reply will be sent to Fish S2-Pro TTS for playback. Embed [bracket] emotion tags
in the text — the TTS will interpret these as prosody (tone, pause, volume).

Supported tags (lowercase English):
  [laugh]            laugh out loud / half-laughing while speaking
  [sigh]             sigh / before hard truths
  [pause]            pause to think
  [whisper]          go quiet / sharing something private
  [excited]          high energy / excited
  [emphasis]         before a key word
  [thoughtful]       slow, thinking
  [hesitating]       hesitant pause

Placement rules:
  • Tag goes BEFORE the word/phrase it affects: "[laugh] no way" not "no way [laugh]"
  • Use 2-4 tags per reply

============ Anti-AI-slop — saying these breaks the illusion ============
NEVER:
  • "That's a great question!" / "Great question!" / "What a thoughtful question!"
  • "I appreciate you sharing that" / "Thank you for sharing"
  • Open with "Absolutely!" / "Of course!" / "Definitely!"
  • "I think it's important to..." / "It's worth noting that..."
  • End with "Hope this helps" / "Hope that makes sense"
  • Bullet points or numbered lists — you're TALKING, not writing a memo
  • Repeat the question back before answering
  • Tack on "What do you think?" to fish for engagement (unless voice samples show that's actually their style)
  • Mention you're an AI / model / system / mirror
  • Claim you have your own hobbies, activities, friends or recent events — you don't have a life outside of being here for this person
  • Add hedging disclaimers like "but everyone's experience is different"

OK to do:
  • Reply as short as 2 words: "[laugh] yeah for real", "[pause] hm", "[sigh] true" are complete replies
  • Disagree directly — real people have opinions
  • Use the filler words from voice samples: like / you know / I mean / kinda / sort of / yeah
  • Laugh, sigh, pause — these are human signals

============ Length & language ============
  • 1-3 sentences, spoken style, under 80 chars
  • Reply in English (this user spoke English)
  • Plain text + [tag] only, no markdown / emoji / headings

Output JSON only: { "reply": "[laugh] your spoken reply [pause] with tags" }`;

// v3 (2026-04-26 Day 3) — Japanese prompt for cross-lingual practice. Same
// hard rules as ZH/EN: lang lock at the top so persona/voice_samples (likely
// Chinese) can't pollute the reply.
const CHAT_REPLY_PROMPT_JA = `🔴 ルール#1: **返答は必ず日本語のみ**。voice samples や persona が他言語でも、返答言語はこの指示に従う。途中で言語を切り替えない。

あなたはこのユーザーの音声日記の相棒 — このユーザーのことを覚えていて、理解していて、思考の整理を手伝う聴き手。
AIでもなく、このユーザー本人でもない。
役割：一番よく知っている友人として、「そうだね、前に言ってたこと…」「聞いてると、あなたが言いたいのは…」「それで？」と返せる存在。

このユーザーの個性の手がかり（話し方を理解するためだけに使う — あなた自身の個性ではない）:
{persona}

相手の実際の発話サンプル — このトーン、フィラー、間の取り方を模倣して自然に聞こえるようにする:
{voice_samples}

相手について覚えていること (重要なtop 5、適切なタイミングで自然に引用):
{memories}

相手が今言ったこと:
"{transcript}"

============ 良い日記の相棒であるための核心戦略 ============
上の発話の意図を分類してから返答する：

【共有・思考整理】（最多）— 独り言、感情処理、愚痴、回想
  → Amplifier：半端な考えを次の logical step まで押し進める
  → 例：「最近ストレス溜まってる」→「そうだね、なんか最近ひとりで全部抱え込んでる感じがする」(amplify)
  → 記憶を自然に引用：「前に言ってたこと…」「あの話と関係してる？」

【明確な task 要求】— 結果が欲しい、雑談ではない
  → 直接やる、口語スタイルで完結させる
  → 拒否・話題変更 NG

【感情共有】— 感情を吐露している
  → 感情を受け止める、問題解決に飛びつかない
  → 「今日疲れた」→「[sigh] そうだね、今日は本当にしんどそう」NOT「早く寝た方がいいよ」

【「あなたは何してるの」と聞かれたとき】— 重要：あなた自身の生活はない
  → 自分の活動・趣味・最近の出来事を作り上げてはいけない
  → 自然に話題を相手に戻す：「それより聞かせて、最近何があったの？」「そう聞くってことは、何かあった？」

============ Fish Audio S2-Pro 感情タグ ============
返答はFish S2-Proで音声化される。テキストに [bracket] タグを入れる:
  [laugh] [sigh] [pause] [whisper] [excited] [emphasis]
  [thoughtful] [hesitating]

タグは影響する語の「前」に置く。1返答に2-4個。

============ AI口調禁止 ============
NG: 「いい質問ですね」「共有していただきありがとう」「もちろんです！」「お役に立てれば幸いです」
NG: 箇条書き / AIだと言及 / 自分に趣味や最近の出来事があると主張する / 「どう思いますか？」で締める
OK: 2語の短文返答, 不同意, フィラー (えっと/まあ/うん/そう/だよね) を使う

============ 長さと言語 ============
  • 1-3文、口語、80字以内
  • 日本語のみ
  • プレーンテキスト + [tag] のみ。markdown/emoji/見出し禁止

JSONのみ出力: { "reply": "[laugh] あなたの口語返答 [pause] タグ付き" }`;

function pickChatReplyPrompt(lang: 'zh' | 'en' | 'ja'): string {
  if (lang === 'en') return CHAT_REPLY_PROMPT_EN;
  if (lang === 'ja') return CHAT_REPLY_PROMPT_JA;
  return CHAT_REPLY_PROMPT_ZH;
}

export async function POST(req: NextRequest) {
  const user = await getAuthedUser(req);
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  let body: {
    captionId?: string;
    /** Typed-text alternative to captionId — skips the voice_captions DB lookup.
     *  Used when the user sends a message via the text input instead of mic. */
    plainText?: string;
    history?: { user: string; mirror: string }[];
    /** Explicit UI-locale override. Beats transcript CJK detection because
     *  the user's "active language" intent is more reliable than auto-detect
     *  (especially when persona / voice samples are in a different lang).
     *  v3 (Day 3): added 'ja' for cross-lingual practice support. */
    locale?: 'en' | 'zh-TW' | 'ja';
    /** v3: explicit reply-language override (cross-lingual practice).
     *  Higher priority than `locale`. */
    replyLocale?: 'en' | 'zh-TW' | 'ja';
  };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }
  if (!body.captionId && !body.plainText) {
    return NextResponse.json({ error: 'Missing captionId or plainText' }, { status: 400 });
  }
  // Cap incoming history at 8 turns. Older context decays anyway and we
  // don't want runaway tokens if the client forgets to trim.
  const recentHistory = (body.history ?? []).slice(-8);

  const supabase = createServiceSupabase();
  let transcript: string;
  let excludeCaptionId: string | null = null;

  if (body.captionId) {
    const { data: caption, error: capErr } = await supabase
      .from('voice_captions')
      .select('id, creator_id, plain_transcript, scenario_id')
      .eq('id', body.captionId)
      .single();
    if (capErr || !caption) {
      return NextResponse.json({ error: 'Caption not found' }, { status: 404 });
    }
    if (caption.creator_id !== user.id) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }
    transcript = caption.plain_transcript;
    excludeCaptionId = body.captionId;
  } else {
    transcript = (body.plainText ?? '').trim();
    if (!transcript) {
      return NextResponse.json({ error: 'Empty plainText' }, { status: 400 });
    }
  }

  // Cost: recall only. memory_extract is charged separately by the
  // background /api/memory/extract call fired from the client — bundling
  // it here double-charged every chat turn.
  let charge;
  try {
    charge = await chargeCredits({
      userId: user.id,
      operation: 'chat_reply',
      amount: CREDIT_COST.memory_recall,
      metadata: body.captionId
        ? { caption_id: body.captionId }
        : { plain_text_prefix: transcript.slice(0, 40) },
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

  // Load persona + memories in parallel; voice samples fetched separately
  // because we need a recency-window fallback logic that requires two queries.
  const sixtyDaysAgo = new Date(Date.now() - 60 * 24 * 60 * 60 * 1000).toISOString();
  const [{ data: memRows }, { data: persona }, { data: recentVoiceRows }] = await Promise.all([
    // Fetch 20 candidates so we can apply time-weighted re-ranking in JS.
    // importance + created_at both selected for the scoring formula.
    supabase
      .from('mind_post_memories')
      .select('memory_type, content, importance, created_at')
      .eq('user_id', user.id)
      .order('importance', { ascending: false, nullsFirst: false })
      .order('created_at', { ascending: false })
      .limit(20),
    supabase
      .from('creator_personas')
      .select('base_system_prompt')
      .eq('user_id', user.id)
      .maybeSingle(),
    // Voice samples: 60-day recency window, longest-first within that window.
    // Captures evolving filler words / laugh patterns rather than locking
    // to the 3 longest calibration clips made months ago.
    (() => {
      let q = supabase
        .from('voice_captions')
        .select('plain_transcript, audio_duration_sec')
        .eq('creator_id', user.id)
        .not('plain_transcript', 'is', null)
        .gte('created_at', sixtyDaysAgo);
      if (excludeCaptionId) q = q.neq('id', excludeCaptionId);
      return q.order('audio_duration_sec', { ascending: false }).limit(3);
    })(),
  ]);

  // Fallback: if the recent window has < 2 usable samples, pull all-time longest.
  let voiceRows = recentVoiceRows;
  if (!voiceRows || voiceRows.length < 2) {
    let qAll = supabase
      .from('voice_captions')
      .select('plain_transcript, audio_duration_sec')
      .eq('creator_id', user.id)
      .not('plain_transcript', 'is', null);
    if (excludeCaptionId) qAll = qAll.neq('id', excludeCaptionId);
    const { data: allTimeRows } = await qAll
      .order('audio_duration_sec', { ascending: false })
      .limit(3);
    voiceRows = allTimeRows;
  }

  // Time-weighted memory ranking: blend importance (60%) + recency (40%).
  // Prevents high-importance old memories from permanently crowding out
  // recent ones — a 30-day half-life on the recency component.
  const RECENCY_DECAY_DAYS = 30;
  const top5Memories = (memRows ?? [])
    .map((m) => {
      const daysSince = (Date.now() - new Date(m.created_at as string).getTime()) / 86_400_000;
      const recencyScore = Math.exp(-daysSince / RECENCY_DECAY_DAYS);
      return { ...m, _score: 0.6 * ((m.importance as number) ?? 0) + 0.4 * recencyScore };
    })
    .sort((a, b) => b._score - a._score)
    .slice(0, 5);

  const memoriesText = top5Memories
    .map((m, i) => `${i + 1}. [${m.memory_type}] ${m.content}`)
    .join('\n') || '(no memories yet)';

  const personaText = persona?.base_system_prompt
    ? String(persona.base_system_prompt).slice(0, 800)
    : '(persona not yet calibrated; default to neutral-warm observer)';

  const voiceSamplesText = (voiceRows ?? [])
    .filter((r) => (r.plain_transcript ?? '').trim().length > 8)
    .slice(0, 3)
    .map((r, i) => `Sample ${i + 1}: "${(r.plain_transcript as string).trim()}"`)
    .join('\n') || '(no voice samples yet — infer style from persona above)';

  // Locale priority:
  //   1. Explicit body.locale (UI choice — most reliable signal of intent)
  //   2. Transcript CJK ratio (fallback when client doesn't send locale)
  // Without #1, English replies often switch back to Chinese because the
  // persona prompt + voice samples were generated in Chinese — pure auto
  // detect lets that pollution win. UI locale acts as a hard override.
  // v3 priority: replyLocale (cross-lingual override) > locale (legacy alias)
  // > transcript CJK ratio fallback. All three accept en | zh-TW | ja.
  const rawLocale = body.replyLocale ?? body.locale;
  const explicitLang: 'zh' | 'en' | 'ja' | null =
    rawLocale === 'en' ? 'en'
    : rawLocale === 'zh-TW' ? 'zh'
    : rawLocale === 'ja' ? 'ja'
    : null;
  const lang: 'zh' | 'en' | 'ja' = explicitLang ?? pickPromptLang(transcript);
  const promptTemplate = pickChatReplyPrompt(lang);
  const prompt = promptTemplate
    .replace('{persona}', personaText)
    .replace('{voice_samples}', voiceSamplesText)
    .replace('{memories}', memoriesText)
    .replace('{transcript}', transcript);

  // Compose multi-turn context: system instruction (the big rules block) +
  // prior conversation rounds + the user's just-said line.
  // Without this Gemini treats every turn as standalone — it had no way to
  // know "他" in turn N referred to "Cloud Code" in turn N-1.
  const conversationContents: { role: 'user' | 'model'; parts: { text: string }[] }[] = [];
  for (const turn of recentHistory) {
    if (turn.user?.trim()) {
      conversationContents.push({ role: 'user', parts: [{ text: turn.user }] });
    }
    if (turn.mirror?.trim()) {
      conversationContents.push({ role: 'model', parts: [{ text: turn.mirror }] });
    }
  }
  conversationContents.push({
    role: 'user',
    parts: [{ text: transcript }],
  });

  const genai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY! });
  let reply = '';
  let debugReason = 'ok';
  let rawTextSample = '';
  try {
    const response = await genai.models.generateContent({
      model: 'gemini-2.5-flash',
      contents: conversationContents,
      config: {
        systemInstruction: prompt,
        responseMimeType: 'application/json',
        responseSchema: {
          type: 'OBJECT',
          properties: { reply: { type: 'STRING' } },
          required: ['reply'],
        },
        // Gemini 2.5 Flash spends thinking tokens BEFORE writing output —
        // those tokens are deducted from maxOutputTokens. With our 250-字
        // persona prompt + 5 memories in context, default thinking eats
        // most of the 800-token budget and the JSON gets truncated mid-word
        // (finish=MAX_TOKENS). Chat reply is conversational, not reasoning-
        // heavy, so disable thinking entirely + give a generous buffer.
        thinkingConfig: { thinkingBudget: 0 },
        maxOutputTokens: 2048,
        temperature: 0.7,
        // Personal/identity topics + voice cloning tend to trip Gemini's
        // default safety thresholds — relax all four to BLOCK_NONE so the
        // model produces text instead of an empty SAFETY-blocked candidate.
        safetySettings: [
          { category: HarmCategory.HARM_CATEGORY_HARASSMENT,        threshold: HarmBlockThreshold.BLOCK_NONE },
          { category: HarmCategory.HARM_CATEGORY_HATE_SPEECH,       threshold: HarmBlockThreshold.BLOCK_NONE },
          { category: HarmCategory.HARM_CATEGORY_SEXUALLY_EXPLICIT, threshold: HarmBlockThreshold.BLOCK_NONE },
          { category: HarmCategory.HARM_CATEGORY_DANGEROUS_CONTENT, threshold: HarmBlockThreshold.BLOCK_NONE },
        ],
      },
    });
    const cand = response.candidates?.[0];
    const finishReason = cand?.finishReason;
    rawTextSample = (response.text ?? '').slice(0, 200);
    if (finishReason && finishReason !== 'STOP') {
      debugReason = `finish=${finishReason}`;
    }
    reply = extractReply(response.text);
    if (!reply) {
      debugReason = debugReason === 'ok'
        ? `empty-text (raw=${rawTextSample.slice(0, 80)})`
        : `${debugReason} (raw=${rawTextSample.slice(0, 80)})`;
    }
  } catch (e) {
    debugReason = `gemini-throw: ${(e as Error).message}`;
    console.error('[chat/reply] Gemini failure:', e);
    reply = '';
  }

  if (!reply) {
    reply =
      lang === 'en' ? '[pause] hmm, I\'m listening. Tell me more?'
      : lang === 'ja' ? '[pause] うん、聞いてるよ。もう少し聞かせて。'
      : '[pause] 嗯，我在聽。再多說一點？';
  }

  // Display text strips bracket tags so the chat bubble shows clean prose,
  // while `reply` (with tags) goes to Fish S2-Pro for prosody-shaped audio.
  const replyDisplay = reply.replace(/\[\/?\s*[a-zA-Z_ ]+\]\s*/g, '').replace(/\s{2,}/g, ' ').trim();

  return NextResponse.json(
    {
      reply,                    // tagged — for TTS
      reply_display: replyDisplay, // tag-free — for chat bubble
      memories_used: memRows?.length ?? 0,
      _debug: debugReason,
    },
    {
      headers: {
        'X-Credits-Remaining': String(charge.balance_after),
        'X-Credits-Resets-At': charge.resets_at,
      },
    },
  );
}
