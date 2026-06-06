/**
 * POST /api/interview/session/complete
 *
 * Body: { sessionId, save?: boolean, endedReason?: 'completed' | 'user_aborted' | 'timeout' }
 *
 * v3 (2026-04-26): no more composite_stars / phase_2_attempts / phase_3_followups.
 * Just records when the session ended, why, and whether to save it to profile.
 * Session report is generated separately via /api/interview/session/report.
 *
 * Costs 0 credits (just bookkeeping).
 */
import { NextRequest, NextResponse } from 'next/server';
import { getAuthedUser } from '@/lib/voice/auth';
import { createServiceSupabase } from '@/lib/supabase-api';

export const maxDuration = 10;

const MAX_SAVED_SESSIONS = 10;

export async function POST(req: NextRequest) {
  const user = await getAuthedUser(req);
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  let body: { sessionId?: string; save?: boolean; endedReason?: 'completed' | 'user_aborted' | 'timeout' };
  try { body = await req.json(); } catch { body = {}; }
  if (!body.sessionId) return NextResponse.json({ error: 'Missing sessionId' }, { status: 400 });

  const supabase = createServiceSupabase();
  const { data: session } = await supabase
    .from('interview_sessions')
    .select('id, user_id')
    .eq('id', body.sessionId)
    .maybeSingle();
  if (!session || session.user_id !== user.id) {
    return NextResponse.json({ error: 'Session not found' }, { status: 404 });
  }

  await supabase
    .from('interview_sessions')
    .update({
      current_phase: 'complete',
      completed_at: new Date().toISOString(),
      ended_reason: body.endedReason ?? 'completed',
      saved_to_profile: !!body.save,
    })
    .eq('id', body.sessionId);

  if (body.save) {
    const { data: saved } = await supabase
      .from('interview_sessions')
      .select('id, completed_at')
      .eq('user_id', user.id)
      .eq('saved_to_profile', true)
      .order('completed_at', { ascending: false });
    if (saved && saved.length > MAX_SAVED_SESSIONS) {
      const evictIds = saved.slice(MAX_SAVED_SESSIONS).map((r) => r.id as string);
      if (evictIds.length > 0) {
        await supabase
          .from('interview_sessions')
          .update({ saved_to_profile: false })
          .in('id', evictIds);
      }
    }
  }

  return NextResponse.json({ saved: !!body.save });
}
