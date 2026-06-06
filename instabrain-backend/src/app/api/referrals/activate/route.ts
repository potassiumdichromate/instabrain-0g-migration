/**
 * POST /api/referrals/activate
 *
 * Attempts to reward an accepted referral after the invitee completes a valid
 * activation event. MVP eligibility = users.onboarding_completed === true.
 */

import { NextRequest, NextResponse } from 'next/server';
import { createServiceSupabase } from '@/lib/supabase-api';
import { getAuthedUser } from '@/lib/voice/auth';

interface RewardRpcRow {
  status: string;
  inviter_credits_awarded: number;
  invitee_credits_awarded: number;
  invitee_balance_after: number;
  inviter_balance_after: number;
}

export async function POST(req: NextRequest) {
  const user = await getAuthedUser(req);
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  let body: { source?: unknown; metadata?: unknown };
  try {
    body = await req.json();
  } catch {
    body = {};
  }

  const source = typeof body.source === 'string' && body.source.trim()
    ? body.source.trim().slice(0, 80)
    : 'manual_activation';

  const supabase = createServiceSupabase();
  const { data: userRow, error: userErr } = await supabase
    .from('users')
    .select('onboarding_completed')
    .eq('id', user.id)
    .maybeSingle();

  if (userErr) return NextResponse.json({ error: userErr.message }, { status: 500 });
  if (!userRow?.onboarding_completed) {
    return NextResponse.json({
      status: 'not_eligible',
      reason: 'onboarding_not_completed',
      inviterCreditsAwarded: 0,
      inviteeCreditsAwarded: 0,
    });
  }

  const { data, error } = await supabase.rpc('reward_referral_activation', {
    p_invitee_user_id: user.id,
    p_activation_source: source,
    p_metadata: isRecord(body.metadata) ? body.metadata : {},
  });

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const row = (Array.isArray(data) ? data[0] : data) as RewardRpcRow | undefined;
  if (!row) return NextResponse.json({ error: 'Referral activation failed' }, { status: 500 });

  return NextResponse.json({
    status: row.status,
    inviterCreditsAwarded: Number(row.inviter_credits_awarded ?? 0),
    inviteeCreditsAwarded: Number(row.invitee_credits_awarded ?? 0),
    inviteeBalance: Number(row.invitee_balance_after ?? 0),
    inviterBalance: Number(row.inviter_balance_after ?? 0),
  }, {
    headers: row.invitee_balance_after
      ? { 'X-Credits-Remaining': String(row.invitee_balance_after) }
      : undefined,
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
