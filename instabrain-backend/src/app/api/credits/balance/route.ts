/**
 * GET /api/credits/balance
 *
 * Returns the caller's current credit balance, monthly allowance, individual
 * reset timestamp, and the 10 most recent ledger entries (for UX display).
 *
 * Auto-initializes a user_credits row with 1000 credits and a 30-day window
 * on first access. No separate sign-up hook needed.
 */

import { NextRequest, NextResponse } from 'next/server';
import { getAuthedUser } from '@/lib/voice/auth';
import { getCreditBalance } from '@/lib/credits';
import { createServiceSupabase } from '@/lib/supabase-api';

export async function GET(req: NextRequest) {
  const user = await getAuthedUser(req);
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  let balance;
  try {
    balance = await getCreditBalance(user.id);
  } catch (e) {
    return NextResponse.json(
      { error: (e as Error).message },
      { status: 500 },
    );
  }

  const supabase = createServiceSupabase();
  const { data: ledger } = await supabase
    .from('credit_ledger')
    .select('operation, credits_charged, balance_after, created_at')
    .eq('user_id', user.id)
    .order('created_at', { ascending: false })
    .limit(10);

  return NextResponse.json({
    balance: balance.balance,
    monthly_allowance: balance.monthly_allowance,
    resets_at: balance.resets_at,
    plan: balance.plan,
    recent_usage: ledger ?? [],
  });
}
