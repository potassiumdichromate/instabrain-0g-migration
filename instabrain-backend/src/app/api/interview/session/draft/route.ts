/**
 * POST /api/interview/session/draft
 *
 * Body: { sessionId, mode: 'user' | 'mirror_generate', text?, context?, question? }
 * - mode='user'           — caller provides text; we just persist it
 * - mode='mirror_generate' — Gemini drafts a 60-90s answer using profile +
 *                            resume + skills. Costs draft_generate credits.
 *
 * Returns: { draftText, source }
 */
import { NextRequest, NextResponse } from 'next/server';
import { GoogleGenAI, HarmBlockThreshold, HarmCategory } from '@google/genai';
import { getAuthedUser } from '@/lib/voice/auth';
import { createServiceSupabase } from '@/lib/supabase-api';
import { chargeCredits, CREDIT_COST, InsufficientCreditsError } from '@/lib/credits';

export const maxDuration = 30;

const SYS_ZH = `你是面試教練。給我寫一段 60-90 秒的面試開場/答題稿。
要求：
- 第一句就講重點/結論（BLUF）
- 第二段用 STAR 結構展開（Situation → Task → Action → Result）
- Result 段必須有具體數字 / 比例 / 量級
- 強動詞優先（主導 / 推動 / 確立），避免 hedge token
- 純口語、不要 bullet / markdown
- 字數約 180-260 中文字
直接輸出稿本身，不要解釋、不要 JSON wrap。`;

const SYS_EN = `You're an interview coach. Write a 60-90 second interview answer.
Rules:
- Start with the result/conclusion (BLUF)
- Then unfold with STAR (Situation → Task → Action → Result)
- The Result paragraph must have a concrete number / metric
- Strong action verbs (led, drove, shipped); no hedges (um, like, kinda)
- Spoken style, no bullets / markdown
- ~150-220 words
Output the script directly. No explanation, no JSON wrap.`;

const SYS_JA = `あなたは面接コーチです。60-90秒の面接回答を1本書いてください。
ルール:
- 結論ファースト（BLUF）
- STAR構造で展開（Situation → Task → Action → Result）
- Resultには具体的な数値・指標を必ず入れる
- 動詞は強く（主導／推進／実現）。曖昧語（思う／恐らく／〜的な）は禁止
- 口語、箇条書き／markdown禁止
- 200-280字
スクリプト本文のみを出力。説明文やJSONラップは不要。`;

const FOLLOWUP_SYS_ZH = `${SYS_ZH}

這次不是開場自介，而是在回答一題 follow-up question。請直接回答該問題，不要重新自我介紹。`;

const FOLLOWUP_SYS_EN = `${SYS_EN}

This time, answer the provided follow-up question directly. Do not restart the opening self-introduction.`;

const FOLLOWUP_SYS_JA = `${SYS_JA}

今回は自己紹介ではなく、指定されたフォローアップ質問に直接答えてください。冒頭の自己紹介をやり直さないでください。`;

function pickSystemPrompt(lang: string, context: 'opener' | 'followup' = 'opener'): string {
  if (context === 'followup') {
    if (lang === 'en') return FOLLOWUP_SYS_EN;
    if (lang === 'ja') return FOLLOWUP_SYS_JA;
    return FOLLOWUP_SYS_ZH;
  }
  if (lang === 'en') return SYS_EN;
  if (lang === 'ja') return SYS_JA;
  return SYS_ZH;
}

export async function POST(req: NextRequest) {
  const user = await getAuthedUser(req);
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  let body: {
    sessionId?: string;
    mode?: 'user' | 'mirror_generate';
    text?: string;
    locale?: 'en' | 'zh-TW' | 'ja';
    replyLocale?: 'en' | 'zh-TW' | 'ja';
    context?: 'opener' | 'followup';
    question?: string;
  };
  try { body = await req.json(); } catch { body = {}; }
  if (!body.sessionId || !body.mode) {
    return NextResponse.json({ error: 'Missing sessionId or mode' }, { status: 400 });
  }

  const supabase = createServiceSupabase();

  // Verify session ownership + load profile context
  const { data: session } = await supabase
    .from('interview_sessions')
    .select('id, user_id, interview_profile_id')
    .eq('id', body.sessionId)
    .maybeSingle();
  if (!session || session.user_id !== user.id) {
    return NextResponse.json({ error: 'Session not found' }, { status: 404 });
  }

  let draftText = '';
  let source: 'user' | 'mirror_generated' = 'user';
  let creditsSpent = 0;
  const draftContext: 'opener' | 'followup' = body.context === 'followup' ? 'followup' : 'opener';

  if (body.mode === 'user') {
    draftText = (body.text ?? '').trim();
    if (draftText.length < 20) {
      return NextResponse.json({ error: 'Draft too short' }, { status: 400 });
    }
    source = 'user';
  } else {
    // Charge upfront
    try {
      const charge = await chargeCredits({
        userId: user.id, operation: 'draft_generate', amount: CREDIT_COST.draft_generate,
        metadata: { session_id: body.sessionId },
      });
      creditsSpent = CREDIT_COST.draft_generate;
      void charge;
    } catch (e) {
      if (e instanceof InsufficientCreditsError) {
        return NextResponse.json(
          { error: 'INSUFFICIENT_CREDITS', balance: e.balance, resets_at: e.resets_at },
          { status: 402 },
        );
      }
      return NextResponse.json({ error: (e as Error).message }, { status: 500 });
    }

    const { data: profile } = await supabase
      .from('interview_profiles')
      .select('subtype, label, target_org, target_role, target_level, target_domain, signals, resume_summary, target_skills, target_qualifications')
      .eq('id', session.interview_profile_id)
      .single();

    // v3: replyLocale (cross-lingual override) > legacy locale alias > zh-TW.
    const lang: 'en' | 'zh-TW' | 'ja' = body.replyLocale ?? body.locale ?? 'zh-TW';
    const userBlock = `Interview goal: ${profile?.label ?? ''}
Subtype: ${profile?.subtype ?? ''}
Org: ${profile?.target_org ?? '—'}
Role: ${profile?.target_role ?? '—'}
Level: ${profile?.target_level ?? '—'}
Domain: ${profile?.target_domain ?? '—'}
Signals to bias: ${(profile?.signals as string[] | null)?.join(', ') ?? '—'}
Resume summary: ${profile?.resume_summary ?? '—'}
Target skills: ${(profile?.target_skills as string[] | null)?.join(', ') ?? '—'}
Target qualifications: ${profile?.target_qualifications ?? '—'}
${draftContext === 'followup' ? `\nFollow-up question to answer directly:\n${body.question ?? ''}` : ''}`;

    try {
      const genai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY! });
      const r = await genai.models.generateContent({
        model: 'gemini-2.5-flash',
        contents: [{ role: 'user', parts: [{ text: userBlock }] }],
        config: {
          systemInstruction: pickSystemPrompt(lang, draftContext),
          thinkingConfig: { thinkingBudget: 0 },
          maxOutputTokens: 1024,
          temperature: 0.6,
          safetySettings: [
            { category: HarmCategory.HARM_CATEGORY_HARASSMENT,        threshold: HarmBlockThreshold.BLOCK_NONE },
            { category: HarmCategory.HARM_CATEGORY_HATE_SPEECH,       threshold: HarmBlockThreshold.BLOCK_NONE },
            { category: HarmCategory.HARM_CATEGORY_SEXUALLY_EXPLICIT, threshold: HarmBlockThreshold.BLOCK_NONE },
            { category: HarmCategory.HARM_CATEGORY_DANGEROUS_CONTENT, threshold: HarmBlockThreshold.BLOCK_NONE },
          ],
        },
      });
      draftText = (r.text ?? '').trim();
    } catch (e) {
      console.error('[interview/draft] Gemini failed:', e);
      return NextResponse.json({ error: 'Draft generation failed' }, { status: 500 });
    }

    if (!draftText) {
      return NextResponse.json({ error: 'Empty draft' }, { status: 500 });
    }
    source = 'mirror_generated';
  }

  // Persist opener drafts. Follow-up AI drafts are transient: they should not
  // overwrite the opener draft stored on the session row.
  const currentSpend = creditsSpent > 0 ? await getCurrentSpend(supabase, body.sessionId) : null;
  if (draftContext === 'opener') {
    await supabase
      .from('interview_sessions')
      .update({
        draft_text: draftText,
        draft_source: source,
        current_phase: 'practice',
        total_credits_spent: currentSpend !== null ? currentSpend + creditsSpent : undefined,
      })
      .eq('id', body.sessionId);
  } else if (currentSpend !== null) {
    await supabase
      .from('interview_sessions')
      .update({ total_credits_spent: currentSpend + creditsSpent })
      .eq('id', body.sessionId);
  }

  return NextResponse.json({ draftText, source, creditsSpent });
}

async function getCurrentSpend(supabase: ReturnType<typeof createServiceSupabase>, sessionId: string): Promise<number> {
  const { data } = await supabase
    .from('interview_sessions')
    .select('total_credits_spent')
    .eq('id', sessionId)
    .single();
  return Number(data?.total_credits_spent) || 0;
}
