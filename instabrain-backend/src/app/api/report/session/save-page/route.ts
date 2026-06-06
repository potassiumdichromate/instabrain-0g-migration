/**
 * PATCH /api/report/session/save-page
 *
 * Upserts a single page object into report_sessions.pages JSONB array.
 * Called after the user confirms the final tts_text for a page.
 *
 * Body: { sessionId, page: ReportPageInput }
 * Returns: { ok: true }
 */
import { NextRequest, NextResponse } from 'next/server';
import { getAuthedUser } from '@/lib/voice/auth';
import { createServiceSupabase } from '@/lib/supabase-api';

export const maxDuration = 10;

interface ReportPageInput {
  page_num: number;
  original: string;
  optimized: string | null;
  translated: string | null;
  tts_text: string;
  status: 'text_ready' | 'audio_ready';
  source: 'typed' | 'spoken';
}

export async function PATCH(req: NextRequest) {
  const user = await getAuthedUser(req);
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  let body: { sessionId?: string; page?: ReportPageInput };
  try { body = await req.json(); } catch { body = {}; }

  if (!body.sessionId || !body.page) {
    return NextResponse.json({ error: 'Missing sessionId or page' }, { status: 400 });
  }

  const supabase = createServiceSupabase();

  // Fetch current pages, verify ownership
  const { data: session } = await supabase
    .from('report_sessions')
    .select('id, user_id, pages')
    .eq('id', body.sessionId)
    .single();

  if (!session || session.user_id !== user.id) {
    return NextResponse.json({ error: 'Session not found' }, { status: 404 });
  }

  const existing: ReportPageInput[] = (session.pages as ReportPageInput[]) ?? [];
  const now = new Date().toISOString();

  // Upsert by page_num
  const updated = [
    ...existing.filter((p) => p.page_num !== body.page!.page_num),
    { ...body.page, updated_at: now },
  ].sort((a, b) => a.page_num - b.page_num);

  const { error } = await supabase
    .from('report_sessions')
    .update({ pages: updated })
    .eq('id', body.sessionId);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ ok: true });
}
