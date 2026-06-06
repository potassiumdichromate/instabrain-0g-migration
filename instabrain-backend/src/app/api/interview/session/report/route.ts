/**
 * POST /api/interview/session/report  (v3 — 2026-04-26)
 *
 * Generates the end-of-session report for a Mock Interview. Replaces the
 * old composite_stars number with structured text — what shipped well,
 * what needs work, what to focus on next.
 *
 * Practice takes aren't persisted backend (UI-state only in v3), so the
 * frontend passes the FINAL take per opener + per follow-up. The report
 * endpoint reads the session's profile/draft from DB for context, then
 * synthesizes the report text via Gemini.
 *
 * Body:
 *   {
 *     sessionId: string;
 *     opener: {
 *       transcript: string;           // user's final take (spoken or typed)
 *       optimized?: string;           // mirror's shadow rewrite, if any
 *       mode_used: 'shadow' | 'critique';
 *     };
 *     followups: Array<{
 *       question: string;
 *       transcript: string;
 *       optimized?: string;
 *       mode_used: 'shadow' | 'critique';
 *     }>;
 *     replyLocale?: 'en' | 'zh-TW' | 'ja';
 *     // When the practice language differs from the user's native (cross-lingual
 *     // mode), include the report's cross_lingual_dimensions block.
 *     practiceLang?: 'en' | 'zh-TW' | 'ja';
 *     uiLang?: 'en' | 'zh-TW' | 'ja';
 *   }
 *
 * Returns inline (not persisted to a separate reports table in v3):
 *   {
 *     opener_summary: string;
 *     followup_summaries: Array<{ question; final_answer; comment }>;
 *     common_strengths: string[];
 *     needs_work: string[];
 *     next_focus: string[];
 *     cross_lingual_dimensions: { fluency, grammar, naturalness } | null;
 *     creditsSpent: number;
 *   }
 *
 * Cost: interview_report = 4 credits (single richer Gemini Flash call).
 */
import { NextRequest, NextResponse } from 'next/server';
import { GoogleGenAI, Type } from '@google/genai';
import { getAuthedUser } from '@/lib/voice/auth';
import { createServiceSupabase } from '@/lib/supabase-api';
import { chargeCredits, CREDIT_COST, InsufficientCreditsError } from '@/lib/credits';
import { getSubtypeConfig, type InterviewSubtype } from '@/lib/coaching/subtypes';

export const maxDuration = 30;

const SYS_ZH = `你是一位資深面試教練。剛剛使用者跑完一場 mock interview，請寫一份簡潔的 session report。

報告必須:
- opener_summary: 用 2-3 句話總結這場開場稿的最終版本表現（不是逐字稿，是整體觀察）
- followup_summaries: 每個 follow-up 對應一個 {question, final_answer, comment}，comment 1 句話 ≤ 25 字
- common_strengths: 跨 take 重複出現的優點，2-3 條
- needs_work: 跨 take 重複出現的待加強，2-3 條
- next_focus: 下次練習可以聚焦的 2 個最重要的事
- cross_lingual_dimensions: 只有「練習語言 ≠ UI 語言」時才填，否則 null。三個欄位各 1 句話：
    - fluency: 流暢度
    - grammar: 文法
    - naturalness: 用詞自然度

寫作規則:
- 引用使用者實際說過的字當證據（從 transcript 抓），不要泛泛而論
- 整份報告要正面 + 具體，不要說「保持自信」「加油」這種廢話
- 每條清單 ≤ 25 字
- 用同一個語言寫整份報告（依 replyLocale）`;

const SYS_EN = `You're a senior interview coach. The user just finished a mock interview — write a concise session report.

Required fields:
- opener_summary: 2-3 sentences summarizing the FINAL opener take (overall, not verbatim)
- followup_summaries: one {question, final_answer, comment} per follow-up; comment is 1 sentence ≤ 20 words
- common_strengths: 2-3 strengths recurring across takes
- needs_work: 2-3 weaknesses recurring across takes
- next_focus: the 2 most important things to focus on next time
- cross_lingual_dimensions: ONLY when practice language ≠ UI language, else null. 3 fields, 1 sentence each:
    - fluency
    - grammar
    - naturalness (word choice)

Writing rules:
- Cite literal strings the user actually said as evidence; no generic advice
- Tone: positive + specific. No "keep up the good work" filler
- Each list item ≤ 20 words
- Write the entire report in one language (replyLocale)`;

const SYS_JA = `あなたはシニアな面接コーチです。ユーザーがmock interviewを終えたところ。簡潔なセッションレポートを書いてください。

必須項目:
- opener_summary: 最終冒頭の総評を2-3文で（逐語ではなく全体観）
- followup_summaries: 各フォローアップに対応する {question, final_answer, comment}、commentは1文・20語以内
- common_strengths: 複数のtakeに共通する強み 2-3点
- needs_work: 共通する弱点 2-3点
- next_focus: 次回練習で最重要な2点
- cross_lingual_dimensions: 「練習言語 ≠ UI言語」の時のみ、それ以外はnull。各1文:
    - fluency 流暢さ
    - grammar 文法
    - naturalness 語彙の自然さ

ルール:
- ユーザーが実際に発した言葉を証拠として引用、一般論禁止
- ポジティブかつ具体的、ファイラーの励ましは禁止
- 各リスト項目20語以内
- 全体を1つの言語で書く（replyLocale）`;

function pickSystemPrompt(lang: string): string {
  if (lang === 'en') return SYS_EN;
  if (lang === 'ja') return SYS_JA;
  return SYS_ZH;
}

interface OpenerInput {
  transcript: string;
  optimized?: string;
  mode_used: 'shadow' | 'critique';
}
interface FollowupInput {
  question: string;
  transcript: string;
  optimized?: string;
  mode_used: 'shadow' | 'critique';
}

export async function POST(req: NextRequest) {
  const user = await getAuthedUser(req);
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  let body: {
    sessionId?: string;
    opener?: OpenerInput;
    followups?: FollowupInput[];
    replyLocale?: 'en' | 'zh-TW' | 'ja';
    practiceLang?: 'en' | 'zh-TW' | 'ja';
    uiLang?: 'en' | 'zh-TW' | 'ja';
  };
  try { body = await req.json(); } catch { body = {}; }

  if (!body.sessionId || !body.opener?.transcript) {
    return NextResponse.json(
      { error: 'Missing sessionId or opener' },
      { status: 400 },
    );
  }

  const supabase = createServiceSupabase();

  const { data: session } = await supabase
    .from('interview_sessions')
    .select('id, user_id, interview_profile_id, draft_text, practice_lang')
    .eq('id', body.sessionId)
    .maybeSingle();
  if (!session || session.user_id !== user.id) {
    return NextResponse.json({ error: 'Session not found' }, { status: 404 });
  }

  const { data: profile } = await supabase
    .from('interview_profiles')
    .select('subtype, label, target_org, target_role')
    .eq('id', session.interview_profile_id)
    .single();

  const replyLocale: 'en' | 'zh-TW' | 'ja' =
    body.replyLocale === 'en' ? 'en' : body.replyLocale === 'ja' ? 'ja' : 'zh-TW';
  const practiceLang = body.practiceLang ?? (session.practice_lang as 'en' | 'zh-TW' | 'ja' | null);
  const uiLang = body.uiLang ?? replyLocale;
  // Cross-lingual block only when practice ≠ ui (and practice is set)
  const isCrossLingual = !!practiceLang && practiceLang !== uiLang;
  const subtypeCfg = getSubtypeConfig(profile?.subtype as InterviewSubtype | undefined);

  // Charge credits upfront
  let chargeResult;
  try {
    chargeResult = await chargeCredits({
      userId: user.id,
      operation: 'interview_report',
      amount: CREDIT_COST.interview_report,
      metadata: {
        session_id: body.sessionId,
        followup_count: body.followups?.length ?? 0,
        is_cross_lingual: isCrossLingual,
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

  const followupBlock = (body.followups ?? []).map((f, i) => `[Follow-up ${i + 1}]
Q: ${f.question}
A (${f.mode_used} mode): ${f.transcript}
${f.optimized && f.mode_used === 'shadow' ? `Mirror's optimized version: ${f.optimized}` : ''}`).join('\n\n');

  const userBlock = `Interview goal: ${profile?.label ?? '—'} (${profile?.subtype ?? 'unknown subtype'})
Subtype framework focus: ${subtypeCfg.framework}
Subtype signals to weight: ${subtypeCfg.signals.join(', ')}
Target org / role: ${profile?.target_org ?? '—'} / ${profile?.target_role ?? '—'}

Cross-lingual context: ${isCrossLingual ? `YES (practiced in ${practiceLang}, native UI ${uiLang})` : 'NO (single-language session)'}

==== OPENER ====
Mode used: ${body.opener.mode_used}
Final transcript: ${body.opener.transcript}
${body.opener.optimized && body.opener.mode_used === 'shadow' ? `Mirror's optimized version: ${body.opener.optimized}` : ''}
${session.draft_text ? `Original draft (for reference): ${session.draft_text}` : ''}

==== FOLLOW-UPS (${body.followups?.length ?? 0}) ====
${followupBlock || '(no follow-ups in this session)'}

Generate the JSON report per schema. ${isCrossLingual ? 'INCLUDE cross_lingual_dimensions.' : 'SET cross_lingual_dimensions to null.'}`;

  let result: {
    opener_summary: string;
    followup_summaries: Array<{ question: string; final_answer: string; comment: string }>;
    common_strengths: string[];
    needs_work: string[];
    next_focus: string[];
    cross_lingual_dimensions: { fluency: string; grammar: string; naturalness: string } | null;
  } = {
    opener_summary: '',
    followup_summaries: [],
    common_strengths: [],
    needs_work: [],
    next_focus: [],
    cross_lingual_dimensions: null,
  };
  try {
    const genai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY! });
    const r = await genai.models.generateContent({
      model: 'gemini-2.5-flash',
      contents: [{ role: 'user', parts: [{ text: userBlock }] }],
      config: {
        systemInstruction: pickSystemPrompt(replyLocale),
        thinkingConfig: { thinkingBudget: 0 },
        maxOutputTokens: 2048,
        temperature: 0.4,
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            opener_summary: { type: Type.STRING },
            followup_summaries: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  question:     { type: Type.STRING },
                  final_answer: { type: Type.STRING },
                  comment:      { type: Type.STRING },
                },
                required: ['question', 'final_answer', 'comment'],
              },
            },
            common_strengths: { type: Type.ARRAY, items: { type: Type.STRING } },
            needs_work:       { type: Type.ARRAY, items: { type: Type.STRING } },
            next_focus:       { type: Type.ARRAY, items: { type: Type.STRING } },
            cross_lingual_dimensions: {
              type: Type.OBJECT,
              nullable: true,
              properties: {
                fluency:     { type: Type.STRING },
                grammar:     { type: Type.STRING },
                naturalness: { type: Type.STRING },
              },
              required: ['fluency', 'grammar', 'naturalness'],
            },
          },
          required: ['opener_summary', 'followup_summaries', 'common_strengths', 'needs_work', 'next_focus'],
        },
      },
    });
    const parsed = JSON.parse((r.text ?? '').trim());
    result = {
      opener_summary: typeof parsed.opener_summary === 'string' ? parsed.opener_summary : '',
      followup_summaries: Array.isArray(parsed.followup_summaries) ? parsed.followup_summaries : [],
      common_strengths: Array.isArray(parsed.common_strengths) ? parsed.common_strengths : [],
      needs_work: Array.isArray(parsed.needs_work) ? parsed.needs_work : [],
      next_focus: Array.isArray(parsed.next_focus) ? parsed.next_focus : [],
      cross_lingual_dimensions: isCrossLingual && parsed.cross_lingual_dimensions
        ? {
            fluency:     String(parsed.cross_lingual_dimensions.fluency ?? ''),
            grammar:     String(parsed.cross_lingual_dimensions.grammar ?? ''),
            naturalness: String(parsed.cross_lingual_dimensions.naturalness ?? ''),
          }
        : null,
    };
  } catch (e) {
    console.error('[interview/report] Gemini failed:', e);
    return NextResponse.json({ error: 'Report generation failed' }, { status: 500 });
  }

  return NextResponse.json(
    {
      ...result,
      creditsSpent: CREDIT_COST.interview_report,
    },
    {
      headers: {
        'X-Credits-Remaining': String(chargeResult.balance_after),
        'X-Credits-Resets-At': chargeResult.resets_at,
      },
    },
  );
}
