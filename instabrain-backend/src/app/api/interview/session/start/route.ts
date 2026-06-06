/**
 * POST /api/interview/session/start
 *
 * Body: { interviewProfileId }
 * Returns: { sessionId }
 *
 * Creates a new interview_sessions row tied to the user + the chosen
 * interview_profile. Costs 0 credits — practice attempts are billed
 * separately by /score and /followup.
 */
import { NextRequest, NextResponse } from 'next/server';
import { getAuthedUser } from '@/lib/voice/auth';
import { createServiceSupabase } from '@/lib/supabase-api';

export const maxDuration = 10;

export async function POST(req: NextRequest) {
  const user = await getAuthedUser(req);
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  let body: { interviewProfileId?: string; practiceLang?: 'en' | 'zh-TW' | 'ja' };
  try { body = await req.json(); } catch { body = {}; }
  if (!body.interviewProfileId) {
    return NextResponse.json({ error: 'Missing interviewProfileId' }, { status: 400 });
  }
  const practiceLang: 'en' | 'zh-TW' | 'ja' | null =
    body.practiceLang === 'en' ? 'en'
    : body.practiceLang === 'ja' ? 'ja'
    : body.practiceLang === 'zh-TW' ? 'zh-TW'
    : null;

  const supabase = createServiceSupabase();

  // Verify the profile is the user's
  const { data: profile } = await supabase
    .from('interview_profiles')
    .select('id, creator_id')
    .eq('id', body.interviewProfileId)
    .maybeSingle();
  if (!profile || profile.creator_id !== user.id) {
    return NextResponse.json({ error: 'Interview profile not found' }, { status: 404 });
  }

  const { data: session, error } = await supabase
    .from('interview_sessions')
    .insert({
      user_id: user.id,
      interview_profile_id: body.interviewProfileId,
      current_phase: 'draft',
      practice_lang: practiceLang,
    })
    .select('id')
    .single();

  if (error || !session) {
    return NextResponse.json({ error: error?.message ?? 'Insert failed' }, { status: 500 });
  }

  return NextResponse.json({ sessionId: session.id });
}
