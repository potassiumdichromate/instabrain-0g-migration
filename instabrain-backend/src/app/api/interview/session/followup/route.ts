/**
 * POST /api/interview/session/followup
 *
 * v3 (2026-04-26): switched from phase_3_followups (jsonb with attempts /
 * final_score / outcome — legacy from v1 scored flow) to the new `followups`
 * jsonb column with simpler shape: { question, asked_at, interviewer_voice_id }.
 *
 * Also returns interviewerVoiceId so the frontend uses the GUIDE voice (not
 * the user's clone) when playing back the question — clarifies the role
 * switch from "you with optimized version" to "interviewer asking you".
 *
 * Body: {
 *   sessionId,
 *   followupIdx,             // 0 or 1 (max 2 follow-ups per session)
 *   userPracticeTranscript,  // most recent take's transcript to anchor question
 *   locale?: 'en' | 'zh-TW' | 'ja',
 * }
 *
 * Costs followup_question = 2 credits.
 */
import { NextRequest, NextResponse } from 'next/server';
import { GoogleGenAI, HarmBlockThreshold, HarmCategory } from '@google/genai';
import { getAuthedUser } from '@/lib/voice/auth';
import { createServiceSupabase } from '@/lib/supabase-api';
import { chargeCredits, CREDIT_COST, InsufficientCreditsError } from '@/lib/credits';

export const maxDuration = 20;

// Same fallback as voice/tts/route.ts. Kept in sync until extracted to a
// shared constants module.
const INTERVIEWER_VOICE_ID = process.env.FISH_GUIDE_VOICE_ID
  ?? 'b340fd7c23504a1c9917bcb5284a968e'; // Serin's voice clone

const SYS_ZH = `你是一位資深面試官。讀過候選人剛剛的回答後，問**一個**精準、有針對性的 follow-up question。

規則：
  • 一定要根據候選人剛剛具體說的內容追問，不要泛泛而問
  • 如果候選人提到數字／成果，挑一個來追問細節（baseline、團隊規模、貢獻比例）
  • 如果候選人沒提到明顯的弱點，問「相反情況」或「失敗 case」
  • 用候選人的同樣語言回問
  • 只能 1-2 句，最多 30 字
  • 純文字，不要編號、不要前綴「Follow-up:」、不要說明你的思路

直接輸出問題本身。`;

const SYS_EN = `You're a senior interviewer. After reading the candidate's answer, ask **one** precise, targeted follow-up question.

Rules:
  • Anchor the question to something the candidate ACTUALLY said. No generic questions.
  • If they mentioned numbers / results, drill into details (baseline? team size? your contribution share?)
  • If they didn't show any weakness, ask about a counter-case or a failure
  • Reply in the same language as the candidate
  • 1-2 sentences max, ≤ 25 words
  • Plain text — no numbering, no "Follow-up:" prefix, no meta commentary

Output the question itself directly.`;

const SYS_JA = `あなたはシニアな面接官です。候補者の回答を踏まえ、**一つだけ**鋭く具体的なフォローアップ質問をしてください。

ルール:
  • 候補者が実際に言ったことに紐づけて質問する。一般論はNG。
  • 数字や成果に言及したら、詳細（基準値、チーム規模、貢献度）を聞き返す
  • 弱点が見えなかったら、逆ケースや失敗例を聞く
  • 候補者と同じ言語で返す
  • 1-2文以内、25語以内
  • 質問本文のみ。番号や「フォローアップ:」のような前置きは不要

質問本文を直接出力してください。`;

function pickSystemPrompt(lang: string): string {
  if (lang === 'en') return SYS_EN;
  if (lang === 'ja') return SYS_JA;
  return SYS_ZH;
}

interface FollowupRowV3 {
  question: string;
  asked_at: string;
  interviewer_voice_id: string;
}

export async function POST(req: NextRequest) {
  const user = await getAuthedUser(req);
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  let body: {
    sessionId?: string;
    followupIdx?: number;
    userPracticeTranscript?: string;
    locale?: 'en' | 'zh-TW' | 'ja';
  };
  try { body = await req.json(); } catch { body = {}; }
  if (!body.sessionId || typeof body.followupIdx !== 'number' || !body.userPracticeTranscript) {
    return NextResponse.json({ error: 'Missing required fields' }, { status: 400 });
  }
  // Soft cap: 10 follow-ups per session (v4.2 — was 2 in v3, but users
  // wanted open-ended practice. UX layer surfaces the count + a "差不多了"
  // hint after Q3 so this server-side cap is a safety net, not a UX bound).
  const FOLLOWUP_HARD_CAP = 10;
  if (body.followupIdx >= FOLLOWUP_HARD_CAP) {
    return NextResponse.json({ error: `Max ${FOLLOWUP_HARD_CAP} follow-ups per session` }, { status: 400 });
  }

  const supabase = createServiceSupabase();
  const { data: session } = await supabase
    .from('interview_sessions')
    .select('id, user_id, interview_profile_id, followups, total_credits_spent')
    .eq('id', body.sessionId)
    .maybeSingle();
  if (!session || session.user_id !== user.id) {
    return NextResponse.json({ error: 'Session not found' }, { status: 404 });
  }

  try {
    await chargeCredits({
      userId: user.id, operation: 'followup_question', amount: CREDIT_COST.followup_question,
      metadata: { session_id: body.sessionId, followup_idx: body.followupIdx },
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

  const { data: profile } = await supabase
    .from('interview_profiles')
    .select('subtype, label, target_org, target_role, target_level, target_domain, signals, resume_summary, target_skills, target_qualifications')
    .eq('id', session.interview_profile_id)
    .single();

  const lang = body.locale ?? 'zh-TW';
  const previousFollowups = (session.followups as FollowupRowV3[] | null) ?? [];
  const askedAlready = previousFollowups
    .map((f, i) => i < body.followupIdx! ? `Q${i + 1}: ${f.question}` : null)
    .filter(Boolean)
    .join('\n');

  // v4.2: progression hint — shallow → deep as the count grows. Mirrors how
  // a real interviewer pivots from broad ("tell me about your background")
  // to specific ("walk me through that 12% improvement") to challenging
  // ("what's the weakest part?") as they get more signal.
  const depthHint = body.followupIdx <= 1
    ? 'Stay broad — tease out background, motivation, or context'
    : body.followupIdx <= 3
    ? 'Go specific — drill into one concrete claim or number from their last answer'
    : 'Go challenging — pressure-test, ask about failure, weakness, or a counter-case';

  const userBlock = `Interview goal: ${profile?.label ?? ''}
Org / Role / Level: ${profile?.target_org ?? '—'} / ${profile?.target_role ?? '—'} / ${profile?.target_level ?? '—'}
Domain: ${profile?.target_domain ?? '—'}
Signals to bias: ${(profile?.signals as string[] | null)?.join(', ') ?? '—'}
Candidate's resume: ${profile?.resume_summary ?? '—'}
Required skills: ${(profile?.target_skills as string[] | null)?.join(', ') ?? '—'}
Required qualifications: ${profile?.target_qualifications ?? '—'}

==== Candidate's most recent answer (anchor your question to specifics here) ====
${body.userPracticeTranscript}

${askedAlready ? `==== Follow-ups you've already asked (DO NOT repeat the topic or phrasing) ====\n${askedAlready}` : ''}

==== Progression coaching ====
This is follow-up #${body.followupIdx + 1}. ${depthHint}.

Now ask the next follow-up question.`;

  let question = '';
  try {
    const genai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY! });
    const r = await genai.models.generateContent({
      model: 'gemini-2.5-flash',
      contents: [{ role: 'user', parts: [{ text: userBlock }] }],
      config: {
        systemInstruction: pickSystemPrompt(lang),
        thinkingConfig: { thinkingBudget: 0 },
        maxOutputTokens: 256,
        temperature: 0.7,
        safetySettings: [
          { category: HarmCategory.HARM_CATEGORY_HARASSMENT,        threshold: HarmBlockThreshold.BLOCK_NONE },
          { category: HarmCategory.HARM_CATEGORY_HATE_SPEECH,       threshold: HarmBlockThreshold.BLOCK_NONE },
          { category: HarmCategory.HARM_CATEGORY_SEXUALLY_EXPLICIT, threshold: HarmBlockThreshold.BLOCK_NONE },
          { category: HarmCategory.HARM_CATEGORY_DANGEROUS_CONTENT, threshold: HarmBlockThreshold.BLOCK_NONE },
        ],
      },
    });
    question = (r.text ?? '').trim();
  } catch (e) {
    console.error('[interview/followup] Gemini failed:', e);
    return NextResponse.json({ error: 'Followup generation failed' }, { status: 500 });
  }

  if (!question) {
    question = lang === 'en'
      ? 'Walk me through what you\'d do differently if you could rewind.'
      : lang === 'ja'
      ? 'もう一度やり直せるなら、何を変えますか。'
      : '如果可以重來，你會怎麼做不一樣的決定？';
  }

  const followups = [...previousFollowups];
  followups[body.followupIdx] = {
    question,
    asked_at: new Date().toISOString(),
    interviewer_voice_id: INTERVIEWER_VOICE_ID,
  };

  await supabase
    .from('interview_sessions')
    .update({
      followups,
      current_phase: 'followup',
      total_credits_spent: (Number(session.total_credits_spent) || 0) + CREDIT_COST.followup_question,
    })
    .eq('id', body.sessionId);

  return NextResponse.json({
    question,
    followupIdx: body.followupIdx,
    interviewerVoiceId: INTERVIEWER_VOICE_ID,
  });
}
