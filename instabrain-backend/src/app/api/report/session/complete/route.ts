/**
 * POST /api/report/session/complete
 *
 * Marks a report session as completed.
 * Body: { sessionId, save?: boolean }
 * Returns: { ok: true }
 */
import { NextRequest, NextResponse } from 'next/server';
import { getAuthedUser } from '@/lib/voice/auth';
import { createServiceSupabase } from '@/lib/supabase-api';

export const maxDuration = 10;

export async function POST(req: NextRequest) {
  const user = await getAuthedUser(req);
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  let body: { sessionId?: string; save?: boolean };
  try { body = await req.json(); } catch { body = {}; }

  if (!body.sessionId) {
    return NextResponse.json({ error: 'Missing sessionId' }, { status: 400 });
  }

  const supabase = createServiceSupabase();

  const { data: session } = await supabase
    .from('report_sessions')
    .select('id, user_id')
    .eq('id', body.sessionId)
    .single();

  if (!session || session.user_id !== user.id) {
    return NextResponse.json({ error: 'Session not found' }, { status: 404 });
  }

  const { error } = await supabase
    .from('report_sessions')
    .update({
      status: 'completed',
      completed_at: new Date().toISOString(),
      saved_to_profile: body.save === true,
    })
    .eq('id', body.sessionId);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ ok: true });
}
