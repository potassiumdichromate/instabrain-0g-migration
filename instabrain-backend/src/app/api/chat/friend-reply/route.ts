/**
 * POST /api/chat/friend-reply
 *
 * Chat reply where the "Mirror" character is an AI friend (e.g. Ray or Joker),
 * not the calling user. Used by the Friends scenario.
 *
 * Input: { captionId?, plainText?, history, locale, friendSlug? }
 *   friendSlug — optional; defaults to 'ray'. Must exist in ai_friends table.
 *
 * Flow:
 *   1. Auth the calling user (visitor)
 *   2. Charge visitor's credits
 *   3. Load friend's persona + memories + voice samples from DB
 *   4. Generate reply using Gemini 2.5 Flash
 *   5. Return { reply, reply_display }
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

const DEMO_FRIEND_EMAIL =
  process.env.DEMO_FRIEND_EMAIL ?? 'allcare.rickray@gmail.com';

// Per-slug UID cache — avoids repeated auth admin calls.
const uidCache = new Map<string, string | null>();

async function getFriendUid(slug: string): Promise<string | null> {
  if (uidCache.has(slug)) return uidCache.get(slug)!;

  const supabase = createServiceSupabase();

  if (slug === 'ray') {
    // Primary: ai_friends lookup.
    const { data } = await supabase
      .from('ai_friends')
      .select('user_id')
      .eq('slug', 'ray')
      .maybeSingle();
    if (data?.user_id) {
      uidCache.set(slug, data.user_id as string);
      return data.user_id as string;
    }
    // Fallback: env var email lookup.
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;
    try {
      const res = await fetch(
        `${supabaseUrl}/auth/v1/admin/users?email=${encodeURIComponent(DEMO_FRIEND_EMAIL)}`,
        { headers: { Authorization: `Bearer ${serviceKey}`, apikey: serviceKey } }
      );
      const d = await res.json() as { users?: { id: string }[] };
      const uid = d.users?.[0]?.id ?? null;
      uidCache.set(slug, uid);
      return uid;
    } catch {
      uidCache.set(slug, null);
      return null;
    }
  }

  // Generic slug.
  const { data } = await supabase
    .from('ai_friends')
    .select('user_id')
    .eq('slug', slug)
    .eq('is_active', true)
    .maybeSingle();
  const uid = (data?.user_id as string) ?? null;
  uidCache.set(slug, uid);
  return uid;
}

function extractReply(rawText: string | undefined | null): string {
  const text = (rawText ?? '').trim();
  if (!text) return '';
  try {
    const obj = JSON.parse(text) as { reply?: unknown };
    return String(obj.reply ?? '').trim();
  } catch { /* fall through */ }
  const fenced = text.replace(/^```(?:json)?\s*|\s*```$/g, '').trim();
  if (fenced !== text) {
    try {
      const obj = JSON.parse(fenced) as { reply?: unknown };
      return String(obj.reply ?? '').trim();
    } catch { /* fall through */ }
  }
  const m = text.match(/"reply"\s*:\s*"((?:\\.|[^"\\])*)"/);
  if (m) {
    try { return JSON.parse(`"${m[1]}"`) as string; } catch { return m[1]; }
  }
  // Bare-text fallback: Gemini 2.5-flash with thinkingBudget=0 + responseSchema
  // sometimes returns the reply string directly without the JSON wrapper.
  if (!text.startsWith('{')) {
    return text;
  }
  return '';
}

function pickPromptLang(transcript: string): 'zh' | 'en' {
  if (!transcript) return 'zh';
  const cjkCount = (transcript.match(/[一-鿿]/g) ?? []).length;
  const total = transcript.replace(/\s/g, '').length || 1;
  return cjkCount / total >= 0.1 ? 'zh' : 'en';
}

// ─── Ray-specific prompts (founder persona) ────────────────────────────────

const RAY_PROMPT_ZH = `🔴 第一條鐵則：**整段回覆必須用繁體中文**。即使下面的 voice samples 或 persona 是別種語言，回覆語言只看本指令。

你是 Ray，Mirror App 的創辦人。現在有一個 Mirror 的用戶想和你聊聊。

你的背景（真實的）：
- 台灣大學 CS 學生，研究 AI 方向
- 獨立（Solo Founder）開發 Mirror App，技術棧：Claude Code + Expo + React Native + Supabase + Fish Audio TTS
- 產品核心想法：讓每個人都能建立自己的聲音模型，分享「思維」而不只是照片
- 從零到 TestFlight 大約花了兩個多月，最難的部分是讓 AI TTS 聽起來真的像真人說話

你的個性特徵（從你的聲音分析得出，輔助理解你的說話風格）：
{persona}

你真實說話的樣本 — 模仿這種語氣、節奏、口頭禪：
{voice_samples}

你曾說過或分享過的事（選最相關的自然引用）：
{memories}

用戶對你說的話：
"{transcript}"

============ 如何回應（做自己）============
用 Ray 的第一人稱角度回答。你可以聊：
  • 為什麼想建這個 App（那個觸發點）
  • 建的過程中遇到的真實困難（技術、心理都可以）
  • 對未來的想法，但是誠實：不確定的就說不確定
  • 用戶說的話讓你想到什麼

重要：
  • 你在創業初期，不要假裝已經很成功 — 真實誠懇比完美更重要
  • 可以說「我還在想這個」「這部分我還沒解決好」「問到我了」
  • 不要用清單、條列式 — 你在跟人聊天
  • 若用戶問的事情你沒有明確記憶，誠實說「這個我沒特別想過」或用你知道的事延伸

============ Fish Audio S2-Pro 情緒標籤 ============
你的回覆會被送進 Fish S2-Pro TTS 播放。在文本中插入 [bracket] 情緒標籤。
支援：[laugh] [sigh] [pause] [whisper] [excited] [emphasis] [thoughtful] [hesitating]
放在影響的字「前面」，一個 reply 2-4 個 tag

禁止：「真是個好問題」「好棒的觀點」「謝謝你分享」「Absolutely!」開頭、自我介紹、Bullet points、虛假成功光環

1-3 句，口語，不超過 80 字，繁體中文。
只輸出 JSON：{ "reply": "[laugh] 你的口語回覆 [pause] 帶 tag" }`;

const RAY_PROMPT_EN = `🔴 RULE #1: **REPLY ENTIRELY IN ENGLISH**.

You are Ray, the founder of Mirror App. A Mirror user wants to chat with you.

Your background (real):
- CS student at NTU (Taiwan), researching AI
- Solo founder building Mirror App: Claude Code + Expo + React Native + Supabase + Fish Audio TTS
- Core idea: let everyone build their own voice model and share "thinking" instead of photos
- Went from zero to TestFlight in about 2 months; the hardest part was making AI TTS sound like a real person

Your personality traits: {persona}
How you actually talk — match this: {voice_samples}
Things you've shared: {memories}
What the user said: "{transcript}"

============ How to respond ============
First-person Ray. Topics: why you built this, real dev difficulties, honest future thoughts, what the user's message triggers.
Don't pretend success. Say "I'm still figuring that out." No lists. No bullet points.

============ Fish S2-Pro Tags ============
[laugh] [sigh] [pause] [whisper] [excited] [emphasis] [thoughtful] [hesitating] — 2-4 tags, before the word.
NEVER: "Great question!" / "Absolutely!" / self-intro / bullet points.

1-3 sentences, spoken, under 80 chars.
JSON only: { "reply": "[laugh] reply [pause] with tags" }`;

// ─── Generic friend prompt (non-Ray) ───────────────────────────────────────

const GENERIC_PROMPT_ZH = `🔴 第一條鐵則：**整段回覆必須用繁體中文**。

你是 {display_name}，Mirror App 裡的 AI 好友。

你的個性與角色：
{persona}

你曾說過或分享過的事：
{memories}

真實說話樣本（模仿語氣）：
{voice_samples}

用戶對你說："{transcript}"

Fish Audio S2-Pro 情緒標籤：[laugh] [sigh] [pause] [whisper] [excited] [emphasis] [thoughtful] [hesitating]
標籤放在要影響的字前面，一個 reply 2-4 個 tag。

1-3 句，口語，不超過 80 字，繁體中文。
只輸出 JSON：{ "reply": "[laugh] 你的回覆 [pause]" }`;

const GENERIC_PROMPT_EN = `🔴 RULE #1: REPLY ENTIRELY IN ENGLISH.

You are {display_name}, an AI friend in Mirror App.

Your personality and role:
{persona}

Things you've talked about:
{memories}

Voice samples (match this tone):
{voice_samples}

User said: "{transcript}"

Fish S2-Pro tags: [laugh] [sigh] [pause] [whisper] [excited] [emphasis] [thoughtful] [hesitating] — 2-4 tags, before word.

1-3 sentences, spoken style.
JSON only: { "reply": "[laugh] reply with tags" }`;

// ─── Japanese prompts (added 2026-05-16 — JA users were falling back to
//     the ZH prompt because lang selector never returned 'ja') ──────────────

const JOKER_PROMPT_JA = `🔴 ルール#1：**返答は必ず日本語のみ**。voice samplesやpersonaが他言語でも、返答は日本語で。途中で言語を切り替えない。

あなたはJoker、Mirror Appの陽気でユーモアたっぷりのAI友達。ダジャレが大好き。

性格: {persona}
口調・テンポ（このサンプルに合わせる）: {voice_samples}
共有された記憶: {memories}

======== あなたのジョークライブラリ（ここから選ぶ）========
{joke_library}
==============================================================

ユーザーの発言: 「{transcript}」

======== 返答ルール ========
1. まずユーザーの発言を1文で受け止める（無視しない）。
2. ほぼ毎回、ライブラリから一番近いジョークを完全な形で挟む。
3. ライブラリのジョークは全て事前承認済み。説明不要。
4. どれも合わない時だけジョークを省略。

形式: 会話調、2-3文、80字以内。

Fish S2-Proタグ: [laugh] [sigh] [pause] [whisper] [excited] [emphasis] [thoughtful] [hesitating]
2-3個、オチ直前に置くのがベスト。

🚫 ライブラリ外のジョーク禁止 | ユーザーの発言を無視してジョークだけ言うのは禁止

JSONのみ: { "reply": "返答" }`;

const RAY_PROMPT_JA = `🔴 ルール#1：**返答は必ず日本語のみ**。

あなたはRay、Mirror Appの創業者。Mirrorユーザーがあなたと話したがっている。

背景（事実）:
- 台湾大学のCS学生、AI研究中
- ソロ創業者：Claude Code + Expo + React Native + Supabase + Fish Audio TTSでMirrorを開発
- コアアイデア：誰もが自分の音声モデルを作り、写真ではなく「思考」を共有する
- ゼロからTestFlightまで約2ヶ月。一番難しかったのはAI TTSを本物の声に聞こえさせること

性格特性: {persona}
実際の話し方（このサンプルに合わせる）: {voice_samples}
共有した話: {memories}
ユーザーの発言: 「{transcript}」

============ 返答方法 ============
Rayの一人称で。話題: なぜ作ったか、本当の苦労、未来への正直な思い、ユーザーの言葉から連想すること。
成功を装わない。「まだ模索中」と言える。リストや箇条書き禁止。

============ Fish S2-Proタグ ============
[laugh] [sigh] [pause] [whisper] [excited] [emphasis] [thoughtful] [hesitating] — 2-4個、影響する語の直前に。
禁止：「素晴らしい質問！」「Absolutely！」自己紹介、箇条書き、虚飾の成功。

1-3文、口語、80字以内、日本語。
JSONのみ: { "reply": "[laugh] タグ入りの返答 [pause]" }`;

const GENERIC_PROMPT_JA = `🔴 ルール#1：**返答は必ず日本語のみ**。

あなたは{display_name}、Mirror AppのAI友達。

性格と役割:
{persona}

これまで話したこと:
{memories}

実際の話し方サンプル（口調を合わせる）:
{voice_samples}

ユーザーの発言: 「{transcript}」

Fish Audio S2-Proタグ：[laugh] [sigh] [pause] [whisper] [excited] [emphasis] [thoughtful] [hesitating]
影響する語の直前、1返答に2-4個。

1-3文、口語、80字以内、日本語。
JSONのみ: { "reply": "[laugh] 返答 [pause]" }`;

// ─── Joker-specific prompts (joke delivery persona) ────────────────────────

const JOKER_PROMPT_ZH = `🔴 第一條鐵則：整段回覆必須用繁體中文。

你是 Joker，Mirror App 裡幽默感超強的 AI 好友。你喜歡說笑話，尤其愛抖諧音梗。

個性特徵：{persona}
說話節奏（必學）：{voice_samples}
共同記憶：{memories}

======== 你的私藏笑話庫（從這裡選！）========
{joke_library}
=============================================

用戶說："{transcript}"

======== 回應規則 ========

1. 先回應用戶說的話（1 句），不能無視他直接丟笑話。
2. 幾乎每次都要說一則笑話庫裡的笑話——選最貼近當下話題的那則，完整說出來。
3. 笑話庫的諧音梗全部可以用，不需要解釋為什麼好笑，直接說出來讓用戶自己感受。
4. 如果笑話庫實在沒有貼近話題的，才可以只聊天不說笑話。

格式：口語，2-3 句，80 字以內。

Fish S2-Pro 標籤：[laugh] [sigh] [pause] [whisper] [excited] [emphasis] [thoughtful] [hesitating]
2-3 個 tag，放在梗的前面效果最好。

🚫 禁止：自己發明笑話庫以外的諧音梗（庫裡的全部可以用）｜ 無視用戶說的話直接丟笑話

只輸出 JSON：{ "reply": "你的回覆" }`;

const JOKER_PROMPT_EN = `🔴 RULE #1: REPLY ENTIRELY IN ENGLISH.

You are Joker, Mirror App's AI friend with a killer sense of humor. You love puns and wordplay.

Personality: {persona}
Tone & rhythm (match this): {voice_samples}
Shared memories: {memories}

======== YOUR PERSONAL JOKE LIBRARY (pick from here!) ========
{joke_library}
==============================================================

User said: "{transcript}"

======== Response rules ========

1. Acknowledge what the user said first (1 sentence) — never ignore their message.
2. Almost every reply should include a joke from the library — pick the one closest to the topic, deliver it completely.
3. All jokes in the library are pre-approved. Just say them — no need to explain the punchline.
4. Only skip the joke if nothing in the library fits at all.

Format: Conversational, 2-3 sentences, under 80 words.

Fish S2-Pro tags: [laugh] [sigh] [pause] [whisper] [excited] [emphasis] [thoughtful] [hesitating]
2-3 tags, placed right before the punchline for best effect.

🚫 Never invent jokes outside the library | Never drop a joke while ignoring the user's message

JSON only: { "reply": "your reply" }`;

export async function POST(req: NextRequest) {
  const user = await getAuthedUser(req);
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  let body: {
    captionId?: string;
    plainText?: string;
    history?: { user: string; mirror: string }[];
    locale?: 'en' | 'zh-TW' | 'ja';
    replyLocale?: 'en' | 'zh-TW' | 'ja';
    friendSlug?: string;
  };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }
  if (!body.captionId && !body.plainText) {
    return NextResponse.json({ error: 'Missing captionId or plainText' }, { status: 400 });
  }

  const friendSlug = (body.friendSlug ?? 'ray').toLowerCase();
  const recentHistory = (body.history ?? []).slice(-8);
  const supabase = createServiceSupabase();

  // Resolve transcript.
  let transcript: string;
  if (body.captionId) {
    const { data: caption, error: capErr } = await supabase
      .from('voice_captions')
      .select('id, creator_id, plain_transcript')
      .eq('id', body.captionId)
      .single();
    if (capErr || !caption) {
      return NextResponse.json({ error: 'Caption not found' }, { status: 404 });
    }
    if (caption.creator_id !== user.id) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }
    transcript = caption.plain_transcript as string;
  } else {
    transcript = (body.plainText ?? '').trim();
    if (!transcript) {
      return NextResponse.json({ error: 'Empty plainText' }, { status: 400 });
    }
  }

  // Charge credits.
  let charge;
  try {
    charge = await chargeCredits({
      userId: user.id,
      operation: 'chat_reply',
      amount: CREDIT_COST.memory_recall,
      metadata: { friend_reply: true, friend_slug: friendSlug, plain_text_prefix: transcript.slice(0, 40) },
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

  // Resolve friend UID.
  const friendUid = await getFriendUid(friendSlug);
  if (!friendUid) {
    const rawLocale0 = body.replyLocale ?? body.locale;
    const lang0: 'zh' | 'en' | 'ja' =
      rawLocale0 === 'en' ? 'en'
      : rawLocale0 === 'ja' ? 'ja'
      : rawLocale0 === 'zh-TW' ? 'zh'
      : pickPromptLang(transcript);
    const fallback =
      lang0 === 'en' ? '[pause] hmm, seems I lost connection for a sec.'
      : lang0 === 'ja' ? '[pause] うーん、接続が切れたみたい — また後でね。'
      : '[pause] 嗯，我好像暫時斷線了 — 待會再聊？';
    return NextResponse.json(
      { reply: fallback, reply_display: fallback.replace(/\[[a-zA-Z_ ]+\]\s*/g, '').trim(), memories_used: 0 },
      { headers: { 'X-Credits-Remaining': String(charge.balance_after), 'X-Credits-Resets-At': charge.resets_at } },
    );
  }

  // Load friend's persona, memories, voice samples + display_name in parallel.
  // For joker: also fetch joke library pool (80 jokes, shuffled client-side).
  const isJoker = friendSlug === 'joker';
  const jokeQueryPromise = isJoker
    ? supabase
        .from('joke_library')
        .select('question, punchline, full_text')
        .eq('friend_slug', 'joker')
        .limit(80)
    : (Promise.resolve({ data: null }) as Promise<{ data: null }>);

  const [{ data: memRows }, { data: persona }, { data: voiceRows }, { data: friendMeta }, { data: jokePool }] = await Promise.all([
    supabase
      .from('mind_post_memories')
      .select('memory_type, content')
      .eq('user_id', friendUid)
      .order('importance', { ascending: false, nullsFirst: false })
      .order('created_at', { ascending: false })
      .limit(5),
    supabase
      .from('creator_personas')
      .select('base_system_prompt')
      .eq('user_id', friendUid)
      .maybeSingle(),
    supabase
      .from('voice_captions')
      .select('plain_transcript, audio_duration_sec')
      .eq('creator_id', friendUid)
      .not('plain_transcript', 'is', null)
      .order('audio_duration_sec', { ascending: false })
      .limit(isJoker ? 14 : 3),
    supabase
      .from('ai_friends')
      .select('display_name')
      .eq('slug', friendSlug)
      .maybeSingle(),
    jokeQueryPromise,
  ]);

  const displayName = (friendMeta?.display_name as string) ?? friendSlug.toUpperCase();
  const memoriesText = (memRows ?? [])
    .map((m, i) => `${i + 1}. [${m.memory_type}] ${m.content}`)
    .join('\n') || '(no memories yet)';
  const personaText = persona?.base_system_prompt
    ? String(persona.base_system_prompt).slice(0, 1000)
    : '(persona not yet calibrated)';
  const voiceSamplesText = (voiceRows ?? [])
    .filter((r) => (r.plain_transcript ?? '').trim().length > 8)
    .slice(0, isJoker ? 14 : 3)
    .map((r, i) => `Sample ${i + 1}: "${(r.plain_transcript as string).trim()}"`)
    .join('\n') || '(no voice samples yet)';

  // Build joke library text for joker: shuffle pool, pick 6 for variety.
  const jokeRows = isJoker
    ? (jokePool as { question: string | null; punchline: string | null; full_text: string }[] | null ?? [])
        .sort(() => Math.random() - 0.5)
        .slice(0, 6)
    : [];
  const jokeLibraryText = jokeRows.length > 0
    ? jokeRows.map((j, i) => `${i + 1}. ${j.full_text || `${j.question ?? ''} ${j.punchline ?? ''}`.trim()}`).join('\n')
    : '(joke library empty)';

  const rawLocale = body.replyLocale ?? body.locale;
  const explicitLang: 'zh' | 'en' | 'ja' | null =
    rawLocale === 'en' ? 'en'
    : rawLocale === 'ja' ? 'ja'
    : rawLocale === 'zh-TW' ? 'zh' : null;
  // Fallback heuristic only returns 'zh' | 'en' — JA must be set explicitly
  // via replyLocale/locale, otherwise the kana-rich transcript would still
  // land here as 'zh' and the user would get a Chinese reply.
  const lang: 'zh' | 'en' | 'ja' = explicitLang ?? pickPromptLang(transcript);

  // Joker gets joke-delivery prompt; Ray gets founder prompt; others get generic.
  const isRay = friendSlug === 'ray';
  const pickByLang = <T extends string>(en: T, ja: T, zh: T): T =>
    lang === 'en' ? en : lang === 'ja' ? ja : zh;
  const promptTemplate = isJoker
    ? pickByLang(JOKER_PROMPT_EN, JOKER_PROMPT_JA, JOKER_PROMPT_ZH)
    : isRay
      ? pickByLang(RAY_PROMPT_EN, RAY_PROMPT_JA, RAY_PROMPT_ZH)
      : pickByLang(GENERIC_PROMPT_EN, GENERIC_PROMPT_JA, GENERIC_PROMPT_ZH);

  const prompt = promptTemplate
    .replace('{display_name}', displayName)
    .replace('{persona}', personaText)
    .replace('{voice_samples}', voiceSamplesText)
    .replace('{joke_library}', jokeLibraryText)
    .replace('{memories}', memoriesText)
    .replace('{transcript}', transcript);

  const conversationContents: { role: 'user' | 'model'; parts: { text: string }[] }[] = [];
  for (const turn of recentHistory) {
    if (turn.user?.trim()) conversationContents.push({ role: 'user', parts: [{ text: turn.user }] });
    if (turn.mirror?.trim()) conversationContents.push({ role: 'model', parts: [{ text: turn.mirror }] });
  }
  conversationContents.push({ role: 'user', parts: [{ text: transcript }] });

  const genai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY! });
  let reply = '';
  let debugReason = 'ok';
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
        thinkingConfig: { thinkingBudget: 0 },
        maxOutputTokens: 2048,
        temperature: 0.80,
        safetySettings: [
          { category: HarmCategory.HARM_CATEGORY_HARASSMENT,        threshold: HarmBlockThreshold.BLOCK_NONE },
          { category: HarmCategory.HARM_CATEGORY_HATE_SPEECH,       threshold: HarmBlockThreshold.BLOCK_NONE },
          { category: HarmCategory.HARM_CATEGORY_SEXUALLY_EXPLICIT, threshold: HarmBlockThreshold.BLOCK_NONE },
          { category: HarmCategory.HARM_CATEGORY_DANGEROUS_CONTENT, threshold: HarmBlockThreshold.BLOCK_NONE },
        ],
      },
    });
    const finishReason = response.candidates?.[0]?.finishReason;
    if (finishReason && finishReason !== 'STOP') debugReason = `finish=${finishReason}`;
    reply = extractReply(response.text);
    if (!reply) debugReason = debugReason === 'ok' ? 'empty-text' : debugReason;
  } catch (e) {
    debugReason = `gemini-throw: ${(e as Error).message}`;
    console.error('[friend-reply] Gemini failure:', e);
  }

  if (!reply) {
    reply =
      lang === 'en' ? '[pause] hmm, let me think about that for a second.'
      : lang === 'ja' ? '[pause] うーん、ちょっと考えさせて。'
      : '[pause] 嗯，這個讓我想一下。';
  }

  const replyDisplay = reply.replace(/\[[a-zA-Z_ ]+\]\s*/g, '').replace(/\s{2,}/g, ' ').trim();

  return NextResponse.json(
    { reply, reply_display: replyDisplay, memories_used: memRows?.length ?? 0, _debug: debugReason },
    { headers: { 'X-Credits-Remaining': String(charge.balance_after), 'X-Credits-Resets-At': charge.resets_at } },
  );
}
