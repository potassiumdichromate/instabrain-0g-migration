/**
 * POST /api/referrals/share
 *
 * Logs a share intent for GTM analytics. This never grants credits by itself.
 */

import { NextRequest, NextResponse } from 'next/server';
import { createServiceSupabase } from '@/lib/supabase-api';
import { getAuthedUser } from '@/lib/voice/auth';

export async function POST(req: NextRequest) {
  const user = await getAuthedUser(req);
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  let body: { channel?: unknown; metadata?: unknown };
  try {
    body = await req.json();
  } catch {
    body = {};
  }

  const channel = typeof body.channel === 'string' && body.channel.trim()
    ? body.channel.trim().slice(0, 60)
    : 'native_share';

  const supabase = createServiceSupabase();
  const { data: codeData, error: codeError } = await supabase.rpc('ensure_referral_code', {
    p_user_id: user.id,
  });
  if (codeError) return NextResponse.json({ error: codeError.message }, { status: 500 });

  const code = String(codeData ?? '');
  const { error } = await supabase.from('referral_share_events').insert({
    user_id: user.id,
    referral_code: code,
    channel,
    metadata: isRecord(body.metadata) ? body.metadata : {},
  });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  return NextResponse.json({ logged: true, code });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
