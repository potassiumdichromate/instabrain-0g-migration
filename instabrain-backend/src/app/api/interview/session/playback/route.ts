/**
 * POST /api/interview/session/playback
 *
 * Classifies a natural playback request such as:
 *   - "用英文講建議"
 *   - "幫我念中文優化版"
 *   - "Can you give the feedback in Japanese?"
 *
 * Returns a single TTS-ready text in the requested mode/language. The UI uses
 * this for both tap chips and voice commands, so the interview panel can feel
 * conversational without adding a separate button for every combination.
 */

import { NextRequest, NextResponse } from 'next/server';
import { GoogleGenAI, Type } from '@google/genai';
import { getAuthedUser } from '@/lib/voice/auth';
import { createServiceSupabase } from '@/lib/supabase-api';
import {
  chargeCredits,
  CREDIT_COST,
  InsufficientCreditsError,
  refundCredits,
} from '@/lib/credits';

export const maxDuration = 45;

type ReplyLocale = 'en' | 'zh-TW' | 'ja';
type PlaybackKind = 'advice' | 'optimized';

interface PlaybackTake {
  original: string;
  optimized: string;
  coachingScript: string;
  tips: string[];
}

function normalizeLocale(value: unknown, fallback: ReplyLocale): ReplyLocale {
  return value === 'en' || value === 'ja' || value === 'zh-TW' ? value : fallback;
}

function normalizeKind(value: unknown, fallback: PlaybackKind): PlaybackKind {
  return value === 'optimized' || value === 'advice' ? value : fallback;
}

const MIXED_CJK_GLOBAL_RE = /[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff]/g;
const CJK_RE = /[\u3400-\u9fff\uf900-\ufaff]/;
const KANA_RE = /[\u3040-\u30ff]/;
const LATIN_WORD_RE = /[A-Za-z]+/g;

function playbackTextLooksWrongLocale(locale: ReplyLocale, text: string) {
  if (locale === 'en') {
    const cjkChars = text.match(MIXED_CJK_GLOBAL_RE)?.length ?? 0;
    const latinWords = text.match(LATIN_WORD_RE)?.length ?? 0;
    return cjkChars >= 12 && cjkChars > latinWords * 2;
  }
  if (locale === 'ja') return CJK_RE.test(text) && !KANA_RE.test(text);
  return false;
}

function localeName(locale: ReplyLocale) {
  if (locale === 'en') return 'English';
  if (locale === 'ja') return 'Japanese';
  return 'Traditional Chinese';
}

async function refundPlayback(userId: string, sessionId: string, reason: string) {
  await refundCredits({
    userId,
    operation: 'interview_playback',
    amount: CREDIT_COST.interview_playback,
    reason,
    metadata: { session_id: sessionId },
  });
}

function promptFor(args: {
  instruction: string;
  fallbackKind: PlaybackKind;
  fallbackLocale: ReplyLocale;
  take: PlaybackTake;
}): string {
  const { instruction, fallbackKind, fallbackLocale, take } = args;
  return `You are Mirror's interview playback router.

Task:
1. Classify what the user wants to hear now:
   - kind = "advice" if they ask for feedback, critique, delivery tips, suggestions, 建議, 回饋, 講評
   - kind = "optimized" if they ask for the full polished answer, optimized version, shadow script, 完整稿, 優化版, 念稿
   - If unclear, use fallback_kind.
2. Classify the requested language:
   - zh-TW = Traditional Chinese / Mandarin / 中文 / 國語 / Chinese
   - en = English / 英文
   - ja = Japanese / 日文 / 日本語
   - If unclear, use fallback_locale.
   - If the user instruction is empty, reply_locale MUST equal fallback_locale.
3. Produce tts_text in reply_locale, not merely label it with reply_locale.

Language contract:
- Current fallback_locale is ${fallbackLocale}.
- If reply_locale = en: every sentence in tts_text must be English. Do not leave Chinese or Japanese sentences in the text.
- If reply_locale = ja: tts_text 全文を自然な日本語にしてください。中国語の文を残さないでください。
- If reply_locale = zh-TW: tts_text 全文請使用繁體中文。
- If the requested language differs from the source content language, translate/rewrite the content into the requested language.
- Proper nouns, names, schools, companies, and numbers may stay as-is. All surrounding sentences must be in reply_locale.

Rules for tts_text:
- If kind = advice: use coaching_script and tips as source. Make it sound like a friend sitting next to the user after a practice interview: warm, direct, concrete. 80-160 Chinese/Japanese chars or 55-110 English words. Do not use bullets or markdown.
- If kind = optimized: use optimized as source. Preserve all facts, names, schools, companies, and numbers. Translate only if the requested language differs. Keep it as a polished spoken opener, no bullets or markdown.
- Never invent new experience.

Fallback:
- fallback_kind: ${fallbackKind}
- fallback_locale: ${fallbackLocale}

User instruction:
"""
${instruction || '(no instruction; use fallback)'}
"""

Source content:
original:
"""
${take.original}
"""

optimized:
"""
${take.optimized}
"""

coaching_script:
"""
${take.coachingScript}
"""

tips:
${take.tips.map((tip) => `- ${tip}`).join('\n')}`;
}

function repairPromptFor(args: {
  locale: ReplyLocale;
  kind: PlaybackKind;
  wrongText: string;
  take: PlaybackTake;
}) {
  const { locale, kind, wrongText, take } = args;
  const source = kind === 'optimized'
    ? `optimized source:\n"""\n${take.optimized || take.original}\n"""`
    : `coaching source:\n"""\n${take.coachingScript || take.tips.join('\n') || take.original}\n"""`;

  return `Rewrite the following interview playback text into ${localeName(locale)}.

Hard requirements:
- Output ONLY ${localeName(locale)} in tts_text.
- Preserve facts, names, schools, companies, roles, and numbers.
- Proper nouns may stay in their original form; surrounding sentences must be ${localeName(locale)}.
- Keep it spoken and natural. No markdown, no bullets.
- If kind = advice, sound like a helpful friend giving concrete interview feedback.
- If kind = optimized, sound like a polished interview answer.

kind: ${kind}
target_locale: ${locale}

Text that failed the locale check:
"""
${wrongText}
"""

Reference source:
${source}`;
}

async function repairPlaybackText(args: {
  ai: GoogleGenAI;
  locale: ReplyLocale;
  kind: PlaybackKind;
  wrongText: string;
  take: PlaybackTake;
}) {
  const response = await args.ai.models.generateContent({
    model: 'gemini-2.5-pro',
    contents: [{
      role: 'user',
      parts: [{ text: repairPromptFor(args) }],
    }],
    config: {
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          tts_text: { type: Type.STRING },
        },
        required: ['tts_text'],
      },
      temperature: 0,
      maxOutputTokens: 1200,
    },
  });
  const parsed = JSON.parse((response.text || '').trim()) as { tts_text?: unknown };
  return typeof parsed.tts_text === 'string' ? parsed.tts_text.trim() : '';
}

export async function POST(req: NextRequest) {
  const user = await getAuthedUser(req);
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  let body: {
    sessionId?: string;
    instruction?: string;
    fallbackKind?: PlaybackKind;
    fallbackLocale?: ReplyLocale;
    take?: Partial<PlaybackTake>;
  };
  try { body = await req.json(); } catch { body = {}; }

  if (!body.sessionId) {
    return NextResponse.json({ error: 'Missing sessionId' }, { status: 400 });
  }

  const take: PlaybackTake = {
    original: (body.take?.original ?? '').trim(),
    optimized: (body.take?.optimized ?? '').trim(),
    coachingScript: (body.take?.coachingScript ?? '').trim(),
    tips: Array.isArray(body.take?.tips)
      ? body.take!.tips!.filter((tip): tip is string => typeof tip === 'string').slice(0, 6)
      : [],
  };

  if (!take.original || (!take.optimized && !take.coachingScript && take.tips.length === 0)) {
    return NextResponse.json({ error: 'Missing take content' }, { status: 400 });
  }

  const supabase = createServiceSupabase();
  const { data: session, error: sessionErr } = await supabase
    .from('interview_sessions')
    .select('id, user_id')
    .eq('id', body.sessionId)
    .maybeSingle();
  if (sessionErr) return NextResponse.json({ error: sessionErr.message }, { status: 500 });
  if (!session || session.user_id !== user.id) {
    return NextResponse.json({ error: 'Session not found' }, { status: 404 });
  }

  const fallbackKind = normalizeKind(body.fallbackKind, 'advice');
  const fallbackLocale = normalizeLocale(body.fallbackLocale, 'zh-TW');
  const instruction = body.instruction?.trim() ?? '';

  let charge;
  try {
    charge = await chargeCredits({
      userId: user.id,
      operation: 'interview_playback',
      amount: CREDIT_COST.interview_playback,
      metadata: {
        session_id: body.sessionId,
        fallback_kind: fallbackKind,
        fallback_locale: fallbackLocale,
        has_instruction: Boolean(instruction),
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

  const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY! });
  try {
    const response = await ai.models.generateContent({
      model: 'gemini-2.5-flash',
      contents: [{
        role: 'user',
        parts: [{ text: promptFor({
          instruction,
          fallbackKind,
          fallbackLocale,
          take,
        }) }],
      }],
      config: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            kind: { type: Type.STRING, enum: ['advice', 'optimized'] },
            reply_locale: { type: Type.STRING, enum: ['en', 'zh-TW', 'ja'] },
            tts_text: { type: Type.STRING },
            reason: { type: Type.STRING },
          },
          required: ['kind', 'reply_locale', 'tts_text'],
        },
        thinkingConfig: { thinkingBudget: 0 },
        temperature: 0.2,
        maxOutputTokens: 1200,
      },
    });

    const parsed = JSON.parse((response.text || '').trim()) as {
      kind?: unknown;
      reply_locale?: unknown;
      tts_text?: unknown;
      reason?: unknown;
    };
    const kind = normalizeKind(parsed.kind, fallbackKind);
    const replyLocale = instruction ? normalizeLocale(parsed.reply_locale, fallbackLocale) : fallbackLocale;
    let ttsText = typeof parsed.tts_text === 'string' ? parsed.tts_text.trim() : '';

    if (!ttsText) {
      await refundPlayback(user.id, body.sessionId, 'empty_playback_text');
      return NextResponse.json({ error: 'Empty playback text' }, { status: 500 });
    }
    if (playbackTextLooksWrongLocale(replyLocale, ttsText)) {
      const repaired = await repairPlaybackText({
        ai,
        locale: replyLocale,
        kind,
        wrongText: ttsText,
        take,
      });
      if (repaired && !playbackTextLooksWrongLocale(replyLocale, repaired)) {
        ttsText = repaired;
      } else {
        await refundPlayback(user.id, body.sessionId, `wrong_locale_${replyLocale}`);
        return NextResponse.json({
          error: 'PLAYBACK_LOCALE_MISMATCH',
          code: 'PLAYBACK_LOCALE_MISMATCH',
          reply_locale: replyLocale,
        }, { status: 502 });
      }
    }

    return NextResponse.json({
      kind,
      reply_locale: replyLocale,
      tts_text: ttsText,
      reason: typeof parsed.reason === 'string' ? parsed.reason : null,
      creditsSpent: CREDIT_COST.interview_playback,
    }, {
      headers: {
        'X-Credits-Remaining': String(charge.balance_after),
        'X-Credits-Resets-At': charge.resets_at,
      },
    });
  } catch (e) {
    console.error('[interview/playback] Gemini failed:', e);
    await refundPlayback(user.id, body.sessionId, 'gemini_failed');
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}
