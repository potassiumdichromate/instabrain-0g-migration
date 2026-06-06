/**
 * GET /api/report/session/list
 *
 * Returns up to 10 saved report sessions for the authenticated user,
 * newest first. Only returns saved_to_profile=true sessions.
 */
import { NextRequest, NextResponse } from 'next/server';
import { getAuthedUser } from '@/lib/voice/auth';
import { createServiceSupabase } from '@/lib/supabase-api';

export const maxDuration = 10;

export async function GET(req: NextRequest) {
  const user = await getAuthedUser(req);
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const supabase = createServiceSupabase();
  const { data, error } = await supabase
    .from('report_sessions')
    .select('id, title, source_lang, target_lang, pages, status, total_credits_spent, created_at, completed_at')
    .eq('user_id', user.id)
    .eq('saved_to_profile', true)
    .order('completed_at', { ascending: false })
    .limit(10);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ sessions: data ?? [] });
}
