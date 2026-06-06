/**
 * Generate Mirror's persona system prompt from voice signature + memories.
 *
 * Why this exists: the legacy /api/persona/calibrate (instabrain) wrote a
 * system prompt for a dating use-case. Mirror needs a different shape —
 * "talk like a thoughtful version of YOU about YOUR things" — so we
 * derive a fresh prompt at the end of each Mirror calibration finalize.
 *
 * Inputs are deliberately stable (Big Five + top memories + interests +
 * pace/arc) so the same calibration produces a stable prompt. Memories
 * provide concrete recall hooks; Big Five drives tone calibration.
 */

import { GoogleGenAI, HarmBlockThreshold, HarmCategory } from '@google/genai';

export interface PersonaInputs {
  displayName: string | null;
  interests: string[] | null;          // ['music', 'tech', ...]
  bigFive: {
    openness: number;
    conscientiousness: number;
    extraversion: number;
    agreeableness: number;
    neuroticism: number;
  } | null;
  paceProfile: string | null;          // 'slow-measured' | 'brisk' | etc.
  energyArc: string | null;            // 'flat' | 'rising' | etc.
  topMemories: { type: string; content: string; importance: number }[];
  /** UI locale at calibration time — drives the persona prompt language. */
  locale?: 'en' | 'zh-TW' | 'ja';
}

const SYS_INSTRUCTION_ZH = `你的工作：用使用者的 voice signature + episodic memories，寫一段 Mirror 的 system prompt。
這個 system prompt 之後會被注入到 chat reply pipeline，讓 Mirror 回覆得像「另一個版本的使用者」。

寫作要求：
  1. 200-350 字繁體中文
  2. 結構：身份線索 → Big Five 個性側寫 → 講話節奏 → 記憶 hooks (3-5 條重點) → 回覆規則
  3. Big Five 不直接念分數，要轉成具體行為描述（例：openness 85 → 對新工具天生好奇）
  4. 記憶 hooks 用 bullet，每條 ≤25 字，是 Mirror 在 reply 時可以「自然引用」的事實/偏好
  5. 不要寫「你是 AI」之類的，第二人稱寫「你是 [name] 的 mirror」
  6. 結尾必有：回覆規則 = 1-3 句、口語、自然引一條 memory、不說教
  7. 不要 bullet 以外的 markdown / emoji / heading

只輸出 JSON：{ "prompt": "..." }`;

const SYS_INSTRUCTION_EN = `Your job: write Mirror's system prompt from the user's voice signature + episodic memories.
This prompt is injected into the chat reply pipeline so Mirror replies as "another version of this user".

Requirements:
  1. 200-350 words, English
  2. Structure: identity signals → Big Five profile → speech pace → memory hooks (3-5 bullets) → reply rules
  3. Don't read Big Five scores directly — translate to behavioural descriptions (e.g., openness 85 → naturally curious about new tools)
  4. Memory hooks as bullets, each ≤25 words, are concrete facts/preferences Mirror can naturally reference
  5. Never say "you are an AI" — use second person "You are [name]'s mirror"
  6. End with reply rules: 1-3 sentences, spoken style, naturally reference a memory, no lecturing
  7. No markdown / emoji / heading except the bullets

Output JSON only: { "prompt": "..." }`;

const SYS_INSTRUCTION_JA = `あなたの仕事：ユーザーの voice signature と episodic memories から、Mirrorの system prompt を書く。
このプロンプトは chat reply pipeline に注入され、Mirrorが「ユーザーのもう一つの自分」として返答するために使う。

要件：
  1. 200-350字、日本語
  2. 構成：アイデンティティの手がかり → Big Fiveの性格プロファイル → 話すペース → memory hooks（3-5箇条） → 返答ルール
  3. Big Fiveの数値を直接読まず、具体的な行動描写に翻訳（例：openness 85 → 新しいツールに本能的に興味を持つ）
  4. memory hooksは箇条書き、各25字以内、Mirrorが返答中に自然に引用できる事実/嗜好
  5. 「あなたはAIです」と書かない — 二人称で「あなたは[name]のmirror」
  6. 末尾には返答ルール：1-3文、口語、memoryを自然に引用、説教しない
  7. 箇条書き以外のmarkdown / emoji / heading 禁止

JSONのみ出力：{ "prompt": "..." }`;

function describeBigFive(b: PersonaInputs['bigFive']): string {
  if (!b) return '（沒有 Big Five 資料 — 用中性語氣）';
  const lines: string[] = [];
  lines.push(`openness=${b.openness}`);
  lines.push(`conscientiousness=${b.conscientiousness}`);
  lines.push(`extraversion=${b.extraversion}`);
  lines.push(`agreeableness=${b.agreeableness}`);
  lines.push(`neuroticism=${b.neuroticism}`);
  return lines.join(', ');
}

export async function generatePersonaPrompt(input: PersonaInputs): Promise<string | null> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;

  const memoryBlock = input.topMemories.length === 0
    ? '（還沒有 memory）'
    : input.topMemories
        .slice(0, 10)
        .map((m, i) => `${i + 1}. [${m.type} ${m.importance.toFixed(1)}] ${m.content}`)
        .join('\n');

  const userBlock = `Display name: ${input.displayName ?? '（未設定）'}
Interests: ${(input.interests ?? []).join(', ') || '（未設定）'}
Big Five (0-100): ${describeBigFive(input.bigFive)}
Pace: ${input.paceProfile ?? 'unknown'}
Energy arc: ${input.energyArc ?? 'unknown'}

Top memories (新到舊):
${memoryBlock}`;

  try {
    const genai = new GoogleGenAI({ apiKey });
    const response = await genai.models.generateContent({
      model: 'gemini-2.5-flash',
      contents: [{ role: 'user', parts: [{ text: userBlock }] }],
      config: {
        systemInstruction:
          input.locale === 'en' ? SYS_INSTRUCTION_EN
          : input.locale === 'ja' ? SYS_INSTRUCTION_JA
          : SYS_INSTRUCTION_ZH,
        responseMimeType: 'application/json',
        responseSchema: {
          type: 'OBJECT',
          properties: { prompt: { type: 'STRING' } },
          required: ['prompt'],
        },
        // Gemini 2.5 thinking tokens count against maxOutputTokens. 1200
        // was being eaten mostly by internal reasoning → JSON truncated →
        // extractReply returns '' → silent null → old instabrain persona
        // stays in DB. Disable thinking + give generous buffer.
        thinkingConfig: { thinkingBudget: 0 },
        maxOutputTokens: 3072,
        temperature: 0.55,
        safetySettings: [
          { category: HarmCategory.HARM_CATEGORY_HARASSMENT,        threshold: HarmBlockThreshold.BLOCK_NONE },
          { category: HarmCategory.HARM_CATEGORY_HATE_SPEECH,       threshold: HarmBlockThreshold.BLOCK_NONE },
          { category: HarmCategory.HARM_CATEGORY_SEXUALLY_EXPLICIT, threshold: HarmBlockThreshold.BLOCK_NONE },
          { category: HarmCategory.HARM_CATEGORY_DANGEROUS_CONTENT, threshold: HarmBlockThreshold.BLOCK_NONE },
        ],
      },
    });
    const text = (response.text ?? '').trim();
    if (!text) return null;
    try {
      const parsed = JSON.parse(text) as { prompt?: string };
      return (parsed.prompt ?? '').trim() || null;
    } catch {
      const m = text.match(/"prompt"\s*:\s*"((?:\\.|[^"\\])*)"/);
      return m ? (JSON.parse(`"${m[1]}"`) as string) : null;
    }
  } catch (e) {
    console.error('[personaPrompt] Gemini failed:', e);
    return null;
  }
}
