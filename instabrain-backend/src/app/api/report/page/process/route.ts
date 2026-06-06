/**
 * POST /api/report/page/process
 *
 * Optimises and/or translates a single report-page script with Gemini Flash.
 *
 * Body:
 *   { sessionId, pageNum, original, source_lang, target_lang }
 *
 * Returns:
 *   { optimized, translated, tts_text, creditsRemaining }
 *
 * - optimized : same-language rewrite for smoother oral delivery
 * - translated: target_lang version (null when source === target)
 * - tts_text  : recommended text to send to TTS (translated if different lang,
 *               otherwise optimized)
 *
 * Credit cost: report_page_process (3) — charged before Gemini call.
 */
import { NextRequest, NextResponse } from 'next/server';
import { GoogleGenAI } from '@google/genai';
import { getAuthedUser } from '@/lib/voice/auth';
import { createServiceSupabase } from '@/lib/supabase-api';
import { chargeCredits, CREDIT_COST, InsufficientCreditsError } from '@/lib/credits';

export const maxDuration = 30;

type Lang = 'zh-TW' | 'en' | 'ja';

const LANG_NAME: Record<Lang, string> = {
  'zh-TW': '繁體中文',
  'en': 'English',
  'ja': '日本語',
};

function buildPrompt(
  original: string,
  sourceLang: Lang,
  targetLang: Lang,
): string {
  const sameLanguage = sourceLang === targetLang;
  const targetName = LANG_NAME[targetLang];
  const sourceName = LANG_NAME[sourceLang];

  return `You are a professional presentation coach and translator.
The user is preparing a slide-by-slide spoken presentation.

Input script (${sourceName}):
"""
${original}
"""

Task 1 — OPTIMIZE (same language: ${sourceName}):
Rewrite the script for smooth spoken delivery:
- Keep all key information
- Use natural spoken rhythm (not written prose)
- Remove filler hedges ("嗯", "那個", "um", "so")
- Add transition phrases between ideas
- Target length: same ±20%
- Output pure text, no markdown

${sameLanguage ? '' : `Task 2 — TRANSLATE to ${targetName}:
Translate the OPTIMIZED version into ${targetName}.
- Maintain spoken delivery style
- Use natural ${targetName} expressions, not literal translation
- Keep technical terms accurate
- Output pure text, no markdown`}

Return JSON only:
{
  "optimized": "...",
  "translated": ${sameLanguage ? 'null' : '"..."'}
}`;
}

export async function POST(req: NextRequest) {
  const user = await getAuthedUser(req);
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  let body: {
    sessionId?: string;
    pageNum?: number;
    original?: string;
    source_lang?: Lang;
    target_lang?: Lang;
  };
  try { body = await req.json(); } catch { body = {}; }

  if (!body.sessionId || !body.original?.trim()) {
    return NextResponse.json({ error: 'Missing sessionId or original' }, { status: 400 });
  }

  const sourceLang: Lang = (body.source_lang as Lang) || 'zh-TW';
  const targetLang: Lang = (body.target_lang as Lang) || 'en';
  const pageNum = typeof body.pageNum === 'number' ? body.pageNum : 1;

  // Verify session ownership
  const supabase = createServiceSupabase();
  const { data: session } = await supabase
    .from('report_sessions')
    .select('id, user_id')
    .eq('id', body.sessionId)
    .single();
  if (!session || session.user_id !== user.id) {
    return NextResponse.json({ error: 'Session not found' }, { status: 404 });
  }

  // Charge credits before Gemini call
  let charge;
  try {
    charge = await chargeCredits({
      userId: user.id,
      operation: 'report_page_process',
      amount: CREDIT_COST.report_page_process,
      metadata: { session_id: body.sessionId, page_num: pageNum },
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

  const genai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY! });
  let optimized = '';
  let translated: string | null = null;

  try {
    const response = await genai.models.generateContent({
      model: 'gemini-2.5-flash',
      contents: [{ role: 'user', parts: [{ text: buildPrompt(body.original.trim(), sourceLang, targetLang) }] }],
      config: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: 'OBJECT',
          properties: {
            optimized: { type: 'STRING' },
            translated: { type: 'STRING', nullable: true },
          },
          required: ['optimized', 'translated'],
        },
        thinkingConfig: { thinkingBudget: 0 },
        maxOutputTokens: 2048,
        temperature: 0.4,
      },
    });

    const raw = (response.text ?? '').trim();
    let parsedResult: { optimized?: string; translated?: string | null };
    try {
      parsedResult = JSON.parse(raw) as { optimized?: string; translated?: string | null };
    } catch {
      // Gemini 2.5-flash bare-text fallback: thinkingBudget=0 + responseSchema
      // sometimes returns the content directly without JSON wrapping.
      if (!raw.startsWith('{')) {
        // If translating, the bare text is most likely the translated output.
        parsedResult = sourceLang !== targetLang
          ? { optimized: body.original.trim(), translated: raw }
          : { optimized: raw, translated: null };
      } else {
        throw new Error(`Gemini JSON parse failed: ${raw.slice(0, 80)}`);
      }
    }
    optimized = (parsedResult.optimized ?? '').trim() || body.original.trim();
    translated = parsedResult.translated?.trim() || null;
  } catch (e) {
    console.error('[report/page/process] Gemini error:', e);
    // Fall back to original text so the user still gets something
    optimized = body.original.trim();
    translated = null;
  }

  const tts_text = (sourceLang !== targetLang && translated) ? translated : optimized;

  return NextResponse.json(
    { optimized, translated, tts_text },
    { headers: { 'X-Credits-Remaining': String(charge.balance_after) } },
  );
}
