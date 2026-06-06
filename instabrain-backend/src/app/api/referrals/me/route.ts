/**
 * GET /api/referrals/me
 *
 * Returns the caller's referral code, share URL, current invite status, and
 * lightweight traction stats for the Profile invite card.
 */

import { NextRequest, NextResponse } from 'next/server';
import { createServiceSupabase } from '@/lib/supabase-api';
import { getAuthedUser } from '@/lib/voice/auth';

// 2026-05-01: 10 → 999999 → 50 (final). Kept in sync with the RPC's
// v_monthly_cap so the `remainingThisMonth` field the client shows matches
// what the RPC will actually enforce when activate fires.
const MONTHLY_REWARD_CAP = 50;

interface ReferralInviteRow {
  status: string;
  rewarded_at: string | null;
  inviter_credit_awarded: number;
  invitee_credit_awarded: number;
}

interface AcceptedInviteRow {
  code: string;
  status: string;
  inviter_credit_awarded: number;
  invitee_credit_awarded: number;
}

export async function GET(req: NextRequest) {
  const user = await getAuthedUser(req);
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const supabase = createServiceSupabase();
  const { data: codeData, error: codeError } = await supabase.rpc('ensure_referral_code', {
    p_user_id: user.id,
  });
  if (codeError) return NextResponse.json({ error: codeError.message }, { status: 500 });

  const code = String(codeData ?? '');
  const appUrl = process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, '');
  const baseUrl = (process.env.MIRROR_INVITE_BASE_URL ?? (appUrl ? `${appUrl}/invite` : 'https://mirror.app/invite'))
    .replace(/\/$/, '');

  const [{ data: invites }, { data: acceptedInvite }, { data: shareEvents }] = await Promise.all([
    supabase
      .from('referral_invites')
      .select('status, rewarded_at, inviter_credit_awarded, invitee_credit_awarded')
      .eq('inviter_user_id', user.id),
    supabase
      .from('referral_invites')
      .select('code, status, inviter_credit_awarded, invitee_credit_awarded')
      .eq('invitee_user_id', user.id)
      .maybeSingle(),
    supabase
      .from('referral_share_events')
      .select('id')
      .eq('user_id', user.id),
  ]);

  const inviteRows = (invites ?? []) as ReferralInviteRow[];
  const rewardedThisMonth = inviteRows.filter((row) => {
    if (!row.rewarded_at) return false;
    const rewardedAt = new Date(row.rewarded_at);
    const now = new Date();
    return rewardedAt.getUTCFullYear() === now.getUTCFullYear()
      && rewardedAt.getUTCMonth() === now.getUTCMonth();
  }).length;

  return NextResponse.json({
    code,
    inviteUrl: `${baseUrl}/${code}`,
    reward: {
      inviterCredits: 500,
      inviteeCredits: 200,
      monthlyCap: MONTHLY_REWARD_CAP,
      remainingThisMonth: Math.max(0, MONTHLY_REWARD_CAP - rewardedThisMonth),
    },
    stats: {
      accepted: inviteRows.length,
      rewarded: inviteRows.filter((row) => row.status === 'rewarded').length,
      shared: shareEvents?.length ?? 0,
    },
    acceptedInvite: acceptedInvite ? {
      code: (acceptedInvite as AcceptedInviteRow).code,
      status: (acceptedInvite as AcceptedInviteRow).status,
      inviteeCreditsAwarded: (acceptedInvite as AcceptedInviteRow).invitee_credit_awarded,
    } : null,
  });
}
