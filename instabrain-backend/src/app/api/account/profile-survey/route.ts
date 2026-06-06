/**
 * GET /api/account/profile-survey  — check if user already submitted
 * POST /api/account/profile-survey — save demographics + award 50 credits (one-time)
 *
 * Demographics saved to users table (same columns as the old about-you onboarding step).
 * Idempotency: profile_survey_done_at timestamp acts as the completion flag.
 */

import { NextRequest, NextResponse } from 'next/server';
import { createServiceSupabase } from '@/lib/supabase-api';
import { getAuthedUser } from '@/lib/voice/auth';

const REWARD = 50;

const VALID_AGE_RANGES = new Set(['under_20', '20_29', '30_39', '40_plus', 'undisclosed']);
const VALID_GENDERS = new Set(['male', 'female', 'other', 'undisclosed']);
const VALID_NATIONALITIES = new Set(['tw', 'us', 'cn', 'cat', 'jp', 'kr', 'in', 'sg', 'other', 'undisclosed']);
const VALID_OCCUPATIONS = new Set(['student_hs', 'student_undergrad', 'student_grad', 'professional', 'freelancer', 'other', 'undisclosed']);
const VALID_REFERRAL_SOURCES = new Set(['instagram', 'threads', 'facebook', 'dcard', 'friend', 'school', 'other', 'undisclosed']);

export async function GET(req: NextRequest) {
  const user = await getAuthedUser(req);
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const supabase = createServiceSupabase();
  const { data } = await supabase
    .from('users')
    .select('profile_survey_done_at')
    .eq('id', user.id)
    .maybeSingle();

  return NextResponse.json({
    submitted: Boolean(data?.profile_survey_done_at),
    submittedAt: data?.profile_survey_done_at ?? null,
    creditsAwarded: data?.profile_survey_done_at ? REWARD : 0,
  });
}

export async function POST(req: NextRequest) {
  const user = await getAuthedUser(req);
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const { ageRange, gender, nationality, nationalityOther, occupation, referralSource } = body;

  if (!VALID_AGE_RANGES.has(String(ageRange))) return NextResponse.json({ error: 'Invalid ageRange' }, { status: 400 });
  if (!VALID_GENDERS.has(String(gender))) return NextResponse.json({ error: 'Invalid gender' }, { status: 400 });
  if (!VALID_NATIONALITIES.has(String(nationality))) return NextResponse.json({ error: 'Invalid nationality' }, { status: 400 });
  if (!VALID_OCCUPATIONS.has(String(occupation))) return NextResponse.json({ error: 'Invalid occupation' }, { status: 400 });
  if (!VALID_REFERRAL_SOURCES.has(String(referralSource))) return NextResponse.json({ error: 'Invalid referralSource' }, { status: 400 });

  const supabase = createServiceSupabase();

  // Idempotency check
  const { data: existing } = await supabase
    .from('users')
    .select('profile_survey_done_at')
    .eq('id', user.id)
    .maybeSingle();

  if (existing?.profile_survey_done_at) {
    const { data: creditRow } = await supabase
      .from('user_credits')
      .select('balance')
      .eq('user_id', user.id)
      .maybeSingle();
    return NextResponse.json({
      alreadySubmitted: true,
      creditsAwarded: 0,
      balance: creditRow?.balance ?? 0,
    });
  }

  // Save demographics to users table
  const { error: updateErr } = await supabase
    .from('users')
    .update({
      age_range: ageRange,
      gender,
      nationality,
      nationality_other: nationality === 'other' && typeof nationalityOther === 'string' && nationalityOther.trim()
        ? nationalityOther.trim()
        : null,
      occupation,
      referral_source: referralSource,
      profile_survey_done_at: new Date().toISOString(),
    })
    .eq('id', user.id);

  if (updateErr) return NextResponse.json({ error: updateErr.message }, { status: 500 });

  // Ensure user_credits row exists
  await supabase
    .from('user_credits')
    .upsert(
      { user_id: user.id, resets_at: new Date(Date.now() + 14 * 24 * 3600 * 1000).toISOString() },
      { onConflict: 'user_id', ignoreDuplicates: true },
    );

  // Award credits
  const { data: creditRow } = await supabase
    .from('user_credits')
    .select('balance')
    .eq('user_id', user.id)
    .maybeSingle();

  const newBalance = (creditRow?.balance ?? 0) + REWARD;

  await supabase
    .from('user_credits')
    .update({ balance: newBalance, updated_at: new Date().toISOString() })
    .eq('user_id', user.id);

  await supabase.from('credit_ledger').insert({
    user_id: user.id,
    operation: 'profile_survey_reward',
    credits_charged: -REWARD,
    balance_after: newBalance,
    metadata: { source: 'profile_survey_form', credits_granted: REWARD },
  });

  return NextResponse.json(
    { alreadySubmitted: false, creditsAwarded: REWARD, balance: newBalance },
    { headers: { 'X-Credits-Remaining': String(newBalance) } },
  );
}
