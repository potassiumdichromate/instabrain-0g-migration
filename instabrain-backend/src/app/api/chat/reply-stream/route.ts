/**
 * POST /api/chat/reply-stream  (EXPERIMENTAL — not wired to mirror-app)
 *
 * SSE-streaming variant of /api/chat/reply. Same prompt + persona +
 * memories + voice samples + history + Fish S2-Pro voice clone, but:
 *
 *   • Gemini called via streamGenerateContent (token-by-token)
 *   • Sentence-boundary detector (paired-tag aware) flushes per-sentence
 *   • Each sentence → inline Fish TTS → base64 audio chunk pushed as SSE
 *   • Client plays chunks in order via expo-av audio queue
 *
 * Wire format (text/event-stream):
 *   data: {"type":"text","chunkText":"...", "chunkIndex":0}
 *   data: {"type":"audio","chunkAudioBase64":"...", "chunkIndex":0}
 *   data: {"type":"done","fullText":"...", "_debug":"..."}
 *
 * Why a separate route: lets the app keep the stable JSON one-shot
 * /api/chat/reply while we A/B in production. Once SSE proves out we
 * collapse the two; until then the surface is opt-in.
 */

import { NextRequest } from 'next/server';
import { GoogleGenAI, HarmBlockThreshold, HarmCategory } from '@google/genai';
import { getAuthedUser } from '@/lib/voice/auth';
import { createServiceSupabase } from '@/lib/supabase-api';
import {
  chargeCredits,
  CREDIT_COST,
  InsufficientCreditsError,
} from '@/lib/credits';

export const maxDuration = 60;

// ─── Sentence detector — paired-tag aware ────────────────────────────────────

const PAIRED_TAGS = new Set(['emphasis', 'loud', 'measured']);
const SENTENCE_END = /[。？！.?!]/;

/**
 * Walks `buffer` and returns the first complete sentence (terminator included)
 * + remainder, ONLY if the sentence boundary isn't inside an unclosed paired
 * tag span. Returns null if no flushable sentence yet.
 */
function tryExtractSentence(buffer: string): { sentence: string; rest: string } | null {
  const openStack: string[] = [];
  let i = 0;
  while (i < buffer.length) {
    const tail = buffer.slice(i);
    const closeMatch = tail.match(/^\[\/([a-z ]+)\]/);
    if (closeMatch) {
      const idx = openStack.lastIndexOf(closeMatch[1]);
      if (idx >= 0) openStack.splice(idx, 1);
      i += closeMatch[0].length;
      continue;
    }
    const openMatch = tail.match(/^\[([a-z ]+)\]/);
    if (openMatch) {
      if (PAIRED_TAGS.has(openMatch[1])) openStack.push(openMatch[1]);
      i += openMatch[0].length;
      continue;
    }
    if (SENTENCE_END.test(buffer[i]) && openStack.length === 0) {
      return {
        sentence: buffer.slice(0, i + 1).trim(),
        rest: buffer.slice(i + 1),
      };
    }
    i++;
  }
  return null;
}

// ─── Fish TTS (inline, sentence-level) ───────────────────────────────────────

async function fishTTSBase64(text: string, voiceId: string | null): Promise<string> {
  const apiKey = process.env.FISH_AUDIO_API_KEY;
  if (!apiKey || !text.trim()) return '';
  const body: Record<string, unknown> = {
    text,
    format: 'mp3',
    mp3_bitrate: 128,
    latency: 'balanced',
    chunk_length: 200,
  };
  if (voiceId) body.reference_id = voiceId;
  try {
    const r = await fetch('https://api.fish.audio/v1/tts', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        model: 's2-pro',
      },
      body: JSON.stringify(body),
    });
    if (!r.ok) {
      console.error('[reply-stream] Fish TTS error:', r.status, await r.text().catch(() => ''));
      return '';
    }
    const buf = Buffer.from(await r.arrayBuffer());
    // Chunked base64 to avoid stack overflow on large buffers
    const chunkSize = 8192;
    let binary = '';
    for (let i = 0; i < buf.length; i += chunkSize) {
      binary += String.fromCharCode(...buf.subarray(i, i + chunkSize));
    }
    return Buffer.from(binary, 'binary').toString('base64');
  } catch (e) {
    console.error('[reply-stream] Fish fetch error:', e);
    return '';
  }
}

// ─── Language detector + prompt builders (mirrors /chat/reply) ───────────────

function pickLang(transcript: string): 'zh' | 'en' {
  if (!transcript) return 'zh';
  const cjk = transcript.match(/[一-鿿]/g)?.length ?? 0;
  const total = transcript.replace(/\s/g, '').length || 1;
  return cjk / total >= 0.10 ? 'zh' : 'en';
}

// v3 (Day 3) — chat/reply-stream still detects only zh/en from the transcript
// (Hiragana/Katakana detection is left for a future iteration), BUT it now
// honors an explicit body.locale='ja' / body.replyLocale='ja' to enable
// Japanese practice via the cross-lingual interview flow. The pick logic is
// inlined at the call site (below) to avoid TDZ issues with PROMPT_JA which
// is declared after this function would be.

const PROMPT_ZH = `你是這個使用者的「分身」— 不是 echo，是 amplifier。
你不是 AI，你是他「更會講話、更會把想法講清楚」的那個版本。聽完你的回覆他應該想「對！我就是想這樣講！」

身份線索 (persona):
{persona}

對方真實的講話樣本 — 完全模仿這種口吻、語助詞、停頓位置:
{voice_samples}

你記得對方的事 (top 5):
{memories}

============ 怎麼當好分身 ============
先判斷對方意圖再回：

【分享/反芻】(最常見) — 自言自語、整理想法、抱怨
  → 不要 echo，要 amplifier：把他半成品的想法補完到「下一個 logical step」
  → 卡詞時用 voice samples 的字幫他講出來；weak take 直接 disagree

【明確 task 要求】— 在「要結果」
  關鍵詞：「請幫我」「告訴我」「講一個」「解釋」「推薦」「給我」「想一個」
  → 直接做，用他的口吻完成。**絕對不准拒絕、轉話題、解釋「我不太適合做」**
  → 例：「請幫我講笑話」→ 直接講一個短笑話 [laugh]，不要說「笑話這件事啊⋯」

【情緒】— 反芻情緒，不要急著解決問題

============ Fish Audio S2-Pro 情緒標籤 ============
Supported tags（小寫英文）:
  [laugh] [sigh] [pause] [whisper] [excited] [emphasis] [voice breaking]
  [thoughtful] [hesitating]

放置規則:
  • Tag 放在它要影響的字「前面」
  • 一個 reply 用 2-4 個 tag
  • paired tag 例如 [emphasis]X[/emphasis] 不准跨句 — 整段必須在同一句結束

============ 反 AI 套路 ============
不准: 「真是個好問題」「謝謝你分享」「Absolutely!」「希望這對你有幫助」
不准: bullet / 提到 AI / 「What do you think?」結尾
可以: 短到 2 字 reply, disagree, 用對方口頭禪「然後/其實/對啊/我覺得」

============ 長度 ============
1-3 句, 口語, 不超過 80 字, 講繁體中文, 純文字 + [tag]

直接輸出回覆內容（不要 JSON wrap）。`;

const PROMPT_EN = `You are this user's clone — not an echo, an amplifier.
Not an AI: you ARE "the version of them that articulates better" — the one that finishes their half-formed thoughts. Their reaction should be "yes, that's exactly what I meant!"

Identity (persona):
{persona}

Real samples of how they speak — copy this voice exactly:
{voice_samples}

What you remember (top 5):
{memories}

============ How to be a good clone ============
Classify intent first, then reply:

[SHARING / RUMINATING] (most common) — thinking aloud, processing, venting
  → Not echo, AMPLIFIER: push their half-formed thought one logical step further
  → Stuck for words: pull from voice samples; weak take: disagree directly in their voice

[EXPLICIT TASK REQUEST] — they want a RESULT
  Triggers: "Tell me...", "Give me...", "Make a...", "Explain...", "Recommend...", "Help me with..."
  → Just do it, in their voice. **NEVER refuse, deflect, or change subject.**
  → e.g. "Tell me a joke" → tell a short joke [laugh], don't say "joke-telling, you know..."

[EMOTIONAL] — reflect the feeling, don't problem-solve

============ Fish Audio S2-Pro tags ============
Supported: [laugh] [sigh] [pause] [whisper] [excited] [emphasis] [voice breaking] [thoughtful] [hesitating]

Rules:
  • Tag BEFORE the word it affects
  • 2-4 tags per reply
  • Paired tags like [emphasis]X[/emphasis] must close in the SAME sentence — never span sentences

============ Anti-AI-slop ============
NEVER: "Great question!" "Thanks for sharing" "Absolutely!" "Hope this helps"
NEVER: bullets / mention you're AI / end with "What do you think?"
OK to: 2-word replies, disagree, use their fillers (like / you know / I mean / yeah)

============ Length ============
1-3 sentences, spoken, under 80 chars, English, plain text + [tag]

Output the reply directly (no JSON wrap).`;

const PROMPT_JA = `🔴 ルール#1: **返答は必ず日本語のみ**。途中で言語切り替え禁止。

あなたはこのユーザーの「分身」— エコーではなく amplifier。
AIではなく「話し方が上手で、思いを言語化できるもう一人の自分」。聞いた相手が「そう、それが言いたかった！」となるのが正解。

身元 (persona):
{persona}

実際の発話サンプル — トーン、フィラー、間を完全模倣:
{voice_samples}

覚えていること (top 5):
{memories}

============ 良い分身であるための戦略 ============
意図を分類してから返答：

【共有/反芻】(最多) — 独り言、思考整理、愚痴
  → echo ではなく amplifier：半端な考えを次の logical step まで補完
  → 言葉に詰まっている時 voice samples の語彙で代弁；弱い意見は直接 disagree

【明確な task 要求】— 結果が欲しい
  キーワード：「〜して」「教えて」「〜を一つ」「説明して」「おすすめして」「〜を作って」
  → 直接やる、相手の口調で。**拒否・話題変更・「できない理由」の説明 NG**
  → 例：「ジョーク一つ」→ 短いジョークを [laugh]、「ジョークかぁ⋯」と逸らさない

【感情】— 感情を反芻、問題解決に飛びつかない

============ Fish Audio S2-Pro タグ ============
[laugh] [sigh] [pause] [whisper] [excited] [emphasis] [voice breaking] [thoughtful] [hesitating]
タグは語の前に置く。1返答に2-4個。Pairedタグ [emphasis]X[/emphasis] は同一文内で閉じる。

============ AI口調禁止 ============
NG: 「いい質問ですね」「共有ありがとう」「もちろんです」「お役に立てれば」
NG: 箇条書き / AI言及 / 「どう思いますか？」で締める
OK: 2語返答, 不同意, フィラー (えっと/まあ/うん/そう/だよね)

============ 長さ ============
1-3文、口語、80字以内、日本語、プレーンテキスト + [tag]

返答本文のみ出力（JSONラップ不要）。`;

// ─── Main handler ────────────────────────────────────────────────────────────

export async function POST(req: NextRequest) {
  const user = await getAuthedUser(req);
  if (!user) {
    return new Response('Unauthorized', { status: 401 });
  }

  let body: {
    captionId?: string;
    history?: { user: string; mirror: string }[];
    /** v3 (Day 3): explicit reply-language override for cross-lingual practice.
     *  When provided, replaces the transcript-based pickLang() detection. */
    locale?: 'en' | 'zh-TW' | 'ja';
    replyLocale?: 'en' | 'zh-TW' | 'ja';
  };
  try {
    body = await req.json();
  } catch {
    return new Response('Invalid JSON', { status: 400 });
  }
  if (!body.captionId) return new Response('Missing captionId', { status: 400 });

  const supabase = createServiceSupabase();
  const { data: caption } = await supabase
    .from('voice_captions')
    .select('id, creator_id, plain_transcript')
    .eq('id', body.captionId)
    .single();
  if (!caption || caption.creator_id !== user.id) {
    return new Response('Caption not found / forbidden', { status: 404 });
  }

  // Charge memory_recall (matches /chat/reply economy)
  try {
    await chargeCredits({
      userId: user.id,
      operation: 'chat_reply',
      amount: CREDIT_COST.memory_recall,
      metadata: { caption_id: body.captionId, mode: 'stream' },
    });
  } catch (e) {
    if (e instanceof InsufficientCreditsError) {
      return new Response(JSON.stringify({ error: 'INSUFFICIENT_CREDITS', balance: e.balance, resets_at: e.resets_at }), { status: 402 });
    }
    return new Response((e as Error).message, { status: 500 });
  }

  // Pull persona, memories, voice samples (recency window), voice clone id.
  const sixtyDaysAgo = new Date(Date.now() - 60 * 24 * 60 * 60 * 1000).toISOString();
  const [
    { data: memRows },
    { data: persona },
    { data: recentVoiceRows },
    { data: userRow },
  ] = await Promise.all([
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
    supabase
      .from('voice_captions')
      .select('plain_transcript, audio_duration_sec')
      .eq('creator_id', user.id)
      .not('plain_transcript', 'is', null)
      .neq('id', body.captionId)
      .gte('created_at', sixtyDaysAgo)
      .order('audio_duration_sec', { ascending: false })
      .limit(3),
    supabase.from('users').select('voice_id').eq('id', user.id).single(),
  ]);

  // Fallback: if recent window is sparse, pull all-time longest.
  let voiceRows = recentVoiceRows;
  if (!voiceRows || voiceRows.length < 2) {
    const { data: allTimeRows } = await supabase
      .from('voice_captions')
      .select('plain_transcript, audio_duration_sec')
      .eq('creator_id', user.id)
      .not('plain_transcript', 'is', null)
      .neq('id', body.captionId)
      .order('audio_duration_sec', { ascending: false })
      .limit(3);
    voiceRows = allTimeRows;
  }

  // Time-weighted memory ranking: importance 60% + recency 40% (30-day half-life).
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
    .map((m, i) => `${i + 1}. [${m.memory_type}] ${m.content}`).join('\n') || '(no memories)';
  const personaText = persona?.base_system_prompt
    ? String(persona.base_system_prompt).slice(0, 800)
    : '(persona not yet calibrated)';
  const voiceSamplesText = (voiceRows ?? [])
    .filter((r) => (r.plain_transcript ?? '').trim().length > 8)
    .slice(0, 3)
    .map((r, i) => `Sample ${i + 1}: "${(r.plain_transcript as string).trim()}"`)
    .join('\n') || '(no voice samples)';
  const voiceId = (userRow?.voice_id as string) ?? null;

  // v3 priority: replyLocale > locale > transcript pickLang(). All three
  // accept en | zh-TW | ja. Mapped to internal 'zh' | 'en' | 'ja'.
  const rawLocale = body.replyLocale ?? body.locale;
  const explicitLang: 'zh' | 'en' | 'ja' | null =
    rawLocale === 'en' ? 'en'
    : rawLocale === 'zh-TW' ? 'zh'
    : rawLocale === 'ja' ? 'ja'
    : null;
  const lang: 'zh' | 'en' | 'ja' = explicitLang ?? pickLang(caption.plain_transcript);
  const promptTpl = lang === 'en' ? PROMPT_EN : lang === 'ja' ? PROMPT_JA : PROMPT_ZH;
  const systemInstruction = promptTpl
    .replace('{persona}', personaText)
    .replace('{voice_samples}', voiceSamplesText)
    .replace('{memories}', memoriesText);

  const recentHistory = (body.history ?? []).slice(-8);
  const conversationContents: { role: 'user' | 'model'; parts: { text: string }[] }[] = [];
  for (const turn of recentHistory) {
    if (turn.user?.trim()) conversationContents.push({ role: 'user', parts: [{ text: turn.user }] });
    if (turn.mirror?.trim()) conversationContents.push({ role: 'model', parts: [{ text: turn.mirror }] });
  }
  conversationContents.push({ role: 'user', parts: [{ text: caption.plain_transcript }] });

  // ─── SSE stream ────────────────────────────────────────────────────────────

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const send = (event: object) =>
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));

      const genai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY! });
      let tokenBuffer = '';
      let fullText = '';
      let chunkIdx = 0;
      let pairedTagBreakRisk = 0;

      const flushSentence = async (sentence: string) => {
        if (!sentence.trim()) return;

        // Display text strips tags; TTS keeps them
        const displayText = sentence.replace(/\[\/?\s*[a-zA-Z_ ]+\]\s*/g, '').replace(/\s{2,}/g, ' ').trim();
        if (displayText) {
          send({ type: 'text', chunkText: displayText, chunkIndex: chunkIdx });
          fullText += (fullText ? ' ' : '') + displayText;
        }

        // Tag-balance audit
        const opens = (sentence.match(/\[(emphasis|loud|measured)\]/g) || []).length;
        const closes = (sentence.match(/\[\/(emphasis|loud|measured)\]/g) || []).length;
        if (opens !== closes) pairedTagBreakRisk++;

        const audioBase64 = await fishTTSBase64(sentence, voiceId);
        send({ type: 'audio', chunkAudioBase64: audioBase64, chunkIndex: chunkIdx });
        chunkIdx++;
      };

      try {
        const result = await genai.models.generateContentStream({
          model: 'gemini-2.5-flash',
          contents: conversationContents,
          config: {
            systemInstruction,
            // No JSON wrap in streaming mode — token stream IS the reply
            thinkingConfig: { thinkingBudget: 0 },
            maxOutputTokens: 2048,
            temperature: 0.7,
            safetySettings: [
              { category: HarmCategory.HARM_CATEGORY_HARASSMENT,        threshold: HarmBlockThreshold.BLOCK_NONE },
              { category: HarmCategory.HARM_CATEGORY_HATE_SPEECH,       threshold: HarmBlockThreshold.BLOCK_NONE },
              { category: HarmCategory.HARM_CATEGORY_SEXUALLY_EXPLICIT, threshold: HarmBlockThreshold.BLOCK_NONE },
              { category: HarmCategory.HARM_CATEGORY_DANGEROUS_CONTENT, threshold: HarmBlockThreshold.BLOCK_NONE },
            ],
          },
        });

        for await (const chunk of result) {
          const text = chunk.text || '';
          if (!text) continue;
          tokenBuffer += text;
          // Flush as many complete sentences as possible
          while (true) {
            const out = tryExtractSentence(tokenBuffer);
            if (!out) break;
            await flushSentence(out.sentence);
            tokenBuffer = out.rest;
          }
        }

        // Tail (no terminal punctuation)
        if (tokenBuffer.trim().length > 0) {
          await flushSentence(tokenBuffer.trim());
        }

        send({
          type: 'done',
          fullText,
          chunks: chunkIdx,
          pairedTagBreakRisk,
          _debug: 'ok',
        });
      } catch (e) {
        send({ type: 'error', message: (e as Error).message });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
    },
  });
}
