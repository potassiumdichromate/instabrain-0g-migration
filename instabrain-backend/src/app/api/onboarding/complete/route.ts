/**
 * POST /api/onboarding/complete
 *
 * Called after voice-intro recording. Syncs profile data to profile_cards
 * and marks onboarding_completed = true.
 */

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { getAuthedUser } from '@/lib/voice/auth';

function getServiceClient() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false, autoRefreshToken: false } }
  );
}

export async function POST(req: NextRequest) {
  const user = await getAuthedUser(req);
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const supabase = getServiceClient();

  // 取得用戶資料
  const { data: userData, error: userErr } = await supabase
    .from('users')
    .select('*')
    .eq('id', user.id)
    .single();

  if (userErr || !userData) return NextResponse.json({ error: 'User not found' }, { status: 404 });

  // 驗證必要欄位
  const requiredFields = ['age', 'gender', 'looking_for'];
  for (const field of requiredFields) {
    if (!userData[field]) {
      return NextResponse.json({ error: `Missing required field: ${field}` }, { status: 400 });
    }
  }

  // 同步到 profile_cards（UPSERT）
  const { error: cardError } = await supabase
    .from('profile_cards')
    .upsert({
      user_id: user.id,
      age: userData.age,
      gender: userData.gender,
      university: userData.university ?? null,
      mbti: userData.mbti ?? null,
      interests: userData.interests ?? [],
      relationship_goal: userData.relationship_goal ?? null,
      bio: userData.bio ?? null,
      is_active: true,
    }, { onConflict: 'user_id' });

  if (cardError) return NextResponse.json({ error: cardError.message }, { status: 500 });

  // 標記 onboarding 完成
  const { error: updateErr } = await supabase
    .from('users')
    .update({ onboarding_completed: true, onboarding_step: 8 })
    .eq('id', user.id);

  if (updateErr) return NextResponse.json({ error: updateErr.message }, { status: 500 });

  return NextResponse.json({ success: true });
}
