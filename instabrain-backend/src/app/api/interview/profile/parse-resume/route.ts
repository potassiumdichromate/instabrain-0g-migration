/**
 * POST /api/interview/profile/parse-resume
 *
 * Body: { rawText: string, locale?: 'en' | 'zh-TW' }
 * Returns: { resume_summary: string, target_skills: string[], target_qualifications: string }
 *
 * User pastes a resume / LinkedIn snippet → Gemini Flash compresses it into
 * the 3 fields we use in interview-setup. Doesn't write to DB; client
 * stitches the parsed result into their unsaved interview_profile draft.
 *
 * Costs resume_parse = 4 credits.
 */
import { NextRequest, NextResponse } from 'next/server';
import { GoogleGenAI, HarmBlockThreshold, HarmCategory } from '@google/genai';
import { getAuthedUser } from '@/lib/voice/auth';
import { chargeCredits, CREDIT_COST, InsufficientCreditsError } from '@/lib/credits';

export const maxDuration = 20;

// CRITICAL anti-hallucination rule: if the input doesn't contain a real
// resume (e.g. just a URL, or "test test test"), the model MUST return the
// sentinel error object instead of inventing a fictional candidate. We had
// a real incident where pasting just `https://www.linkedin.com/in/...` made
// Gemini fabricate a complete fake "蔡先生 台大資工 台灣微軟實習" profile.
const SYS_ZH = `你是面試教練。讀候選人貼上的履歷／LinkedIn 文字，整理成 3 個欄位。

【極重要】絕對禁止幻覺：
  • 如果輸入只是一個 URL、空白、或少於 100 個字的非履歷內容
    → 回傳 { "resume_summary": "INSUFFICIENT_INPUT", "target_skills": [], "target_qualifications": "" }
  • 不要根據 URL 去猜測對方是誰、不要編造姓名／公司／經歷
  • 只能整理「使用者實際貼上的文字內容」，連一個字都不要編

如果輸入是真的履歷文字，輸出三個欄位：

1. resume_summary（200-300 字繁中）
   - 5-8 條重點，每條一行
   - 包含：學歷、最近 2-3 段經歷的角色 + 1 個量化成果
   - 別寫 generic「熱愛學習」這種空話

2. target_skills（陣列, 5-12 個關鍵技能）
   - 只從履歷實際提到的內容歸納 + 該職位常見的硬技能
   - 例：「Python」「System Design」「PMF analysis」「Patient communication」

3. target_qualifications（150 字內）
   - 從履歷可見的學歷／證照／年資總結

只輸出 JSON: { "resume_summary": "...", "target_skills": [...], "target_qualifications": "..." }`;

const SYS_EN = `You're an interview coach. Read the candidate's pasted resume / LinkedIn text and distil into 3 fields.

CRITICAL anti-hallucination rule:
  • If input is just a URL, blank, or less than 100 chars of non-resume text
    → return { "resume_summary": "INSUFFICIENT_INPUT", "target_skills": [], "target_qualifications": "" }
  • Do NOT guess who the person is from a URL. Do NOT invent names, companies, or roles.
  • Only summarise text the user ACTUALLY pasted. Not a single word may be invented.

If input IS a real resume, output the 3 fields:

1. resume_summary (150-220 words English)
   - 5-8 bullets, one per line
   - Cover: education, last 2-3 roles + one quantifiable result each
   - No fluff like "passionate learner"

2. target_skills (array, 5-12 hard skills)
   - Only what's actually in the resume + hard skills typical for that role
   - e.g. ["Python", "System Design", "PMF analysis", "Patient communication"]

3. target_qualifications (≤120 words)
   - Education / certifications / years from resume

Output JSON only: { "resume_summary": "...", "target_skills": [...], "target_qualifications": "..." }`;

/**
 * Pre-validate the pasted text. We've seen users paste just a LinkedIn URL
 * (~38 chars) and expect the parser to magically fetch the page. We don't
 * scrape LinkedIn (they block scrapers; would also need headless browser +
 * OAuth). Reject these inputs early so we don't burn 4 credits on a hallucination.
 */
function preValidate(raw: string): string | null {
  // (1) URL-only input — extremely common LinkedIn footgun
  const urlOnly = /^https?:\/\/\S+$/i.test(raw.trim());
  if (urlOnly) {
    return 'URL_NOT_SUPPORTED';
  }
  // (2) Most of the input is just one or more URLs
  const urlCount = (raw.match(/https?:\/\/\S+/gi) ?? []).length;
  const nonUrlChars = raw.replace(/https?:\/\/\S+/gi, '').trim().length;
  if (urlCount > 0 && nonUrlChars < 80) {
    return 'URL_NOT_SUPPORTED';
  }
  // (3) Too short to be a real resume (raised from 30 → 100)
  if (raw.length < 100) {
    return 'INPUT_TOO_SHORT';
  }
  return null;
}

export async function POST(req: NextRequest) {
  const user = await getAuthedUser(req);
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  let body: { rawText?: string; locale?: 'en' | 'zh-TW' };
  try { body = await req.json(); } catch { body = {}; }
  const raw = (body.rawText ?? '').trim();

  const validationCode = preValidate(raw);
  if (validationCode) {
    return NextResponse.json({
      error: validationCode,
      hint: validationCode === 'URL_NOT_SUPPORTED'
        ? 'We can\'t fetch URLs (LinkedIn blocks scrapers). Please copy the actual text content of your profile and paste it here.'
        : 'Please paste at least a few sentences of your background.',
    }, { status: 400 });
  }

  try {
    await chargeCredits({
      userId: user.id, operation: 'resume_parse', amount: CREDIT_COST.resume_parse,
      metadata: { chars: raw.length },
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

  const lang = body.locale ?? 'zh-TW';
  try {
    const genai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY! });
    const r = await genai.models.generateContent({
      model: 'gemini-2.5-flash',
      contents: [{ role: 'user', parts: [{ text: raw }] }],
      config: {
        systemInstruction: lang === 'en' ? SYS_EN : SYS_ZH,
        responseMimeType: 'application/json',
        responseSchema: {
          type: 'OBJECT',
          properties: {
            resume_summary:        { type: 'STRING' },
            target_skills:         { type: 'ARRAY', items: { type: 'STRING' } },
            target_qualifications: { type: 'STRING' },
          },
          required: ['resume_summary', 'target_skills', 'target_qualifications'],
        },
        thinkingConfig: { thinkingBudget: 0 },
        maxOutputTokens: 2048,
        temperature: 0.4,
        safetySettings: [
          { category: HarmCategory.HARM_CATEGORY_HARASSMENT,        threshold: HarmBlockThreshold.BLOCK_NONE },
          { category: HarmCategory.HARM_CATEGORY_HATE_SPEECH,       threshold: HarmBlockThreshold.BLOCK_NONE },
          { category: HarmCategory.HARM_CATEGORY_SEXUALLY_EXPLICIT, threshold: HarmBlockThreshold.BLOCK_NONE },
          { category: HarmCategory.HARM_CATEGORY_DANGEROUS_CONTENT, threshold: HarmBlockThreshold.BLOCK_NONE },
        ],
      },
    });
    const text = (r.text ?? '').trim();
    const parsed = JSON.parse(text);
    // Last-line defence: model returned the sentinel because input wasn't a
    // real resume. Don't pass the fake fields back to the client.
    if (parsed.resume_summary === 'INSUFFICIENT_INPUT') {
      return NextResponse.json({
        error: 'INSUFFICIENT_INPUT',
        hint: 'The pasted text doesn\'t look like a resume. Please paste actual content (not a URL).',
      }, { status: 400 });
    }
    return NextResponse.json(parsed);
  } catch (e) {
    console.error('[parse-resume] failed:', e);
    return NextResponse.json({ error: 'Resume parsing failed' }, { status: 500 });
  }
}
