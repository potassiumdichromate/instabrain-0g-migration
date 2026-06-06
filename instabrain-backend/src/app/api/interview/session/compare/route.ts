/**
 * POST /api/interview/session/compare  (v3 — 2026-04-26)
 *
 * Compares two consecutive takes (typically: previous transcript + the
 * delivery_tips Mirror gave on it, vs the user's NEW take). Returns three
 * lists:
 *   • improved          — points from prevTips that the new take addressed
 *   • still_needs_work  — points from prevTips still not addressed
 *   • new_observations  — new things Mirror noticed in the new take that
 *                         weren't in the previous round (positive or negative)
 *
 * This powers the v3 Critique-mode iteration loop: user records → Mirror
 * lists tips → user re-records → Mirror compares → "you got better at X,
 * still struggling with Y, also noticed Z."
 *
 * Body:
 *   {
 *     sessionId: string;
 *     takeContext: 'opener' | { kind: 'followup', idx: 0 | 1 };
 *     prevTranscript: string;
 *     prevTips: string[];
 *     newTranscript: string;
 *     replyLocale?: 'en' | 'zh-TW' | 'ja';
 *   }
 *
 * Cost: interview_compare = 2 credits (single Gemini Flash call, short output).
 */
import { NextRequest, NextResponse } from 'next/server';
import { GoogleGenAI, Type } from '@google/genai';
import { getAuthedUser } from '@/lib/voice/auth';
import { createServiceSupabase } from '@/lib/supabase-api';
import { chargeCredits, CREDIT_COST, InsufficientCreditsError } from '@/lib/credits';

export const maxDuration = 20;

const SYS_ZH = `你是一位嚴格但鼓勵的面試教練。使用者上一次練習時你給了一些 delivery 建議，現在他重錄了一版。

你的工作：
1. 比對「上一版」和「新版」的逐字稿
2. 對照「上次的 tips 清單」，分類：
   - improved: 哪些 tip 這次改善了（要引用具體字串證據）
   - still_needs_work: 哪些 tip 這次還是有問題
   - new_observations: 這次新觀察到的事（不限於 tips，可以是進步、可以是新問題）

硬性規則：
- 每條都必須引用 prevTranscript 或 newTranscript 中**實際出現**的字串作為證據
- 不可以幻覺、不可以說「我覺得你應該...」這種泛泛而論的話
- improved 至少 1 條（鼓勵），如果真的零進步就放空陣列但 new_observations 至少 1 條
- 每條 1 句話、≤ 25 字
- 只輸出 JSON，schema 已定`;

const SYS_EN = `You're a strict but encouraging interview coach. Last round you gave delivery tips; now the user re-recorded.

Your job:
1. Compare "previous take" vs "new take" transcripts
2. Cross-reference the prior tips list, classify into:
   - improved: which tips did the new take address (cite literal evidence)
   - still_needs_work: which tips remain unaddressed
   - new_observations: new things you noticed this round (improvements or new issues)

Hard rules:
- Each item MUST cite a literal string from prevTranscript or newTranscript as evidence
- No hallucinated quotes, no generic "you should try..." advice
- improved must have ≥ 1 entry (encouragement); if there's truly zero improvement, leave it empty but new_observations must have ≥ 1 entry
- Each item: 1 sentence, ≤ 20 words
- Output JSON per schema only`;

const SYS_JA = `あなたは厳しいが励ましの面接コーチです。前回ユーザーにデリバリーのアドバイスをし、今回再録音されました。

あなたの仕事:
1. 「前回の」と「新しい」transcriptを比較する
2. 「前回のtipsリスト」と照合して分類する:
   - improved: どのtipが今回改善されたか（実際の文字列を引用）
   - still_needs_work: どのtipがまだ未対応か
   - new_observations: 今回新たに気づいたこと（改善でも新たな問題でも可）

ハードルール:
- 各項目はprevTranscriptまたはnewTranscriptに実際に出現する文字列を引用すること
- 幻覚やジェネリックな助言は禁止
- improvedは最低1件（励まし）。本当にゼロなら空配列でもよいが、new_observationsは最低1件
- 各項目1文・25語以内
- スキーマに従ったJSONのみ出力`;

function pickSystemPrompt(lang: string): string {
  if (lang === 'en') return SYS_EN;
  if (lang === 'ja') return SYS_JA;
  return SYS_ZH;
}

type TakeContext = 'opener' | { kind: 'followup'; idx: 0 | 1 };

function describeContext(ctx: TakeContext, lang: string): string {
  if (ctx === 'opener') {
    return lang === 'en' ? 'opening pitch' : lang === 'ja' ? '冒頭の自己紹介' : '開場稿';
  }
  const idx = ctx.idx + 1;
  return lang === 'en' ? `follow-up #${idx}` : lang === 'ja' ? `フォローアップ#${idx}` : `第 ${idx} 個追問`;
}

export async function POST(req: NextRequest) {
  const user = await getAuthedUser(req);
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  let body: {
    sessionId?: string;
    takeContext?: TakeContext;
    prevTranscript?: string;
    prevTips?: string[];
    newTranscript?: string;
    replyLocale?: 'en' | 'zh-TW' | 'ja';
  };
  try { body = await req.json(); } catch { body = {}; }

  if (!body.sessionId || !body.prevTranscript || !body.newTranscript || !Array.isArray(body.prevTips)) {
    return NextResponse.json(
      { error: 'Missing required fields (sessionId, prevTranscript, newTranscript, prevTips[])' },
      { status: 400 },
    );
  }

  // Verify session ownership
  const supabase = createServiceSupabase();
  const { data: session } = await supabase
    .from('interview_sessions')
    .select('id, user_id, mode_history')
    .eq('id', body.sessionId)
    .maybeSingle();
  if (!session || session.user_id !== user.id) {
    return NextResponse.json({ error: 'Session not found' }, { status: 404 });
  }

  const replyLocale: 'en' | 'zh-TW' | 'ja' =
    body.replyLocale === 'en' ? 'en' : body.replyLocale === 'ja' ? 'ja' : 'zh-TW';

  // Charge credits upfront
  let chargeResult;
  try {
    chargeResult = await chargeCredits({
      userId: user.id,
      operation: 'interview_compare',
      amount: CREDIT_COST.interview_compare,
      metadata: {
        session_id: body.sessionId,
        take_context: typeof body.takeContext === 'string' ? body.takeContext : `followup-${body.takeContext?.idx}`,
        reply_locale: replyLocale,
      },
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

  const userBlock = `Take context: ${describeContext(body.takeContext ?? 'opener', replyLocale)}

==== Previous take (transcript) ====
${body.prevTranscript}

==== Previous take's delivery_tips Mirror gave ====
${body.prevTips.length > 0 ? body.prevTips.map((t, i) => `${i + 1}. ${t}`).join('\n') : '(no tips were given last round)'}

==== New take (transcript) ====
${body.newTranscript}

Compare and respond per the JSON schema.`;

  let improved: string[] = [];
  let stillNeedsWork: string[] = [];
  let newObservations: string[] = [];
  try {
    const genai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY! });
    const r = await genai.models.generateContent({
      model: 'gemini-2.5-flash',
      contents: [{ role: 'user', parts: [{ text: userBlock }] }],
      config: {
        systemInstruction: pickSystemPrompt(replyLocale),
        thinkingConfig: { thinkingBudget: 0 },
        maxOutputTokens: 1024,
        temperature: 0.3,
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            improved:          { type: Type.ARRAY, items: { type: Type.STRING } },
            still_needs_work:  { type: Type.ARRAY, items: { type: Type.STRING } },
            new_observations:  { type: Type.ARRAY, items: { type: Type.STRING } },
          },
          required: ['improved', 'still_needs_work', 'new_observations'],
        },
      },
    });
    const parsed = JSON.parse((r.text ?? '').trim());
    improved = Array.isArray(parsed.improved) ? parsed.improved : [];
    stillNeedsWork = Array.isArray(parsed.still_needs_work) ? parsed.still_needs_work : [];
    newObservations = Array.isArray(parsed.new_observations) ? parsed.new_observations : [];
  } catch (e) {
    console.error('[interview/compare] Gemini failed:', e);
    return NextResponse.json({ error: 'Compare generation failed' }, { status: 500 });
  }

  return NextResponse.json(
    {
      improved,
      still_needs_work: stillNeedsWork,
      new_observations: newObservations,
      creditsSpent: CREDIT_COST.interview_compare,
    },
    {
      headers: {
        'X-Credits-Remaining': String(chargeResult.balance_after),
        'X-Credits-Resets-At': chargeResult.resets_at,
      },
    },
  );
}
