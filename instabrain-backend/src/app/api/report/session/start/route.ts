/**
 * POST /api/report/session/start
 *
 * Body: { title?, source_lang, target_lang }
 * Returns: { sessionId }
 *
 * Creates a new report_sessions row. Free — individual page processing
 * is billed separately by /api/report/page/process.
 */
import { NextRequest, NextResponse } from 'next/server';
import { getAuthedUser } from '@/lib/voice/auth';
import { createServiceSupabase } from '@/lib/supabase-api';

export const maxDuration = 10;

const VALID_LANGS = ['zh-TW', 'en', 'ja'] as const;
type Lang = typeof VALID_LANGS[number];

function isValidLang(v: unknown): v is Lang {
  return VALID_LANGS.includes(v as Lang);
}

export async function POST(req: NextRequest) {
  const user = await getAuthedUser(req);
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  let body: { title?: string; source_lang?: string; target_lang?: string };
  try { body = await req.json(); } catch { body = {}; }

  const source_lang: Lang = isValidLang(body.source_lang) ? body.source_lang : 'zh-TW';
  const target_lang: Lang = isValidLang(body.target_lang) ? body.target_lang : 'en';

  const supabase = createServiceSupabase();
  const { data: session, error } = await supabase
    .from('report_sessions')
    .insert({
      user_id: user.id,
      title: body.title?.trim() || null,
      source_lang,
      target_lang,
      pages: [],
    })
    .select('id')
    .single();

  if (error || !session) {
    return NextResponse.json({ error: error?.message ?? 'Insert failed' }, { status: 500 });
  }

  return NextResponse.json({ sessionId: session.id });
}
