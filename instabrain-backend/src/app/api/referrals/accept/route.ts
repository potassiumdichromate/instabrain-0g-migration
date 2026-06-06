/**
 * POST /api/referrals/accept
 *
 * Binds the current user to an inviter's code. This does not necessarily mint
 * credits; the client or backend should call /api/referrals/activate after the
 * invitee completes onboarding / a valid activation event.
 */

import { NextRequest, NextResponse } from 'next/server';
import { createServiceSupabase } from '@/lib/supabase-api';
import { getAuthedUser } from '@/lib/voice/auth';

interface AcceptRpcRow {
  invite_id: string;
  accepted: boolean;
  already_accepted: boolean;
  inviter_user_id: string;
  status: string;
}

export async function POST(req: NextRequest) {
  const user = await getAuthedUser(req);
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  let body: { code?: unknown; source?: unknown };
  try {
    body = await req.json();
  } catch {
    body = {};
  }

  const code = typeof body.code === 'string' ? body.code.trim().toUpperCase() : '';
  if (!code) return NextResponse.json({ error: 'Missing referral code' }, { status: 400 });

  const supabase = createServiceSupabase();
  const { data, error } = await supabase.rpc('accept_referral_invite', {
    p_invitee_user_id: user.id,
    p_code: code,
    p_metadata: {
      source: typeof body.source === 'string' ? body.source : 'manual_entry',
      user_email_domain: user.email?.split('@')[1] ?? null,
    },
  });

  if (error) {
    return NextResponse.json({ error: referralErrorMessage(error.message) }, { status: 400 });
  }

  const row = (Array.isArray(data) ? data[0] : data) as AcceptRpcRow | undefined;
  if (!row) return NextResponse.json({ error: 'Referral accept failed' }, { status: 500 });

  return NextResponse.json({
    inviteId: row.invite_id,
    accepted: row.accepted,
    alreadyAccepted: row.already_accepted,
    status: row.status,
  });
}

function referralErrorMessage(message: string) {
  if (message.includes('REFERRAL_CODE_NOT_FOUND')) return '找不到這組邀請碼。';
  if (message.includes('SELF_REFERRAL_NOT_ALLOWED')) return '不能使用自己的邀請碼。';
  if (message.includes('REFERRAL_CODE_REQUIRED')) return '請輸入邀請碼。';
  return message;
}
