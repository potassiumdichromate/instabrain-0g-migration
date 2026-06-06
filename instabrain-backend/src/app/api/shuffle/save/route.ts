/**
 * POST /api/shuffle/save   — A saves B's card (silent boost, no notification to B)
 * DELETE /api/shuffle/save?savedId=xxx — A unsaves B
 *
 * Design: Save is a 30-day silent boost. B never knows who saved them —
 * they only see an aggregate weekly count via /api/shuffle/save/weekly-digest.
 * If both A→B and B→A exist (mutual save), is_mutual=true on both rows,
 * adding a stronger +5 boost in shuffle ranking.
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

// POST /api/shuffle/save
// Body: { savedId: string }
export async function POST(req: NextRequest) {
  const user = await getAuthedUser(req);
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  let savedId: string;
  try {
    const body = await req.json();
    savedId = body.savedId;
  } catch {
    return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
  }

  if (!savedId) return NextResponse.json({ error: 'savedId is required' }, { status: 400 });
  if (savedId === user.id) return NextResponse.json({ error: 'Cannot save yourself' }, { status: 400 });

  const supabase = getServiceClient();
  const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();

  // Upsert A→B save row
  const { error } = await supabase.from('profile_saves').upsert(
    { saver_id: user.id, saved_id: savedId, expires_at: expiresAt, is_mutual: false },
    { onConflict: 'saver_id,saved_id' }
  );
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  // Check if B has also saved A (mutual detection)
  const { data: reverseRow } = await supabase
    .from('profile_saves')
    .select('id')
    .eq('saver_id', savedId)
    .eq('saved_id', user.id)
    .gt('expires_at', new Date().toISOString())
    .maybeSingle();

  if (reverseRow) {
    // Mutual! Update is_mutual on both rows
    await Promise.all([
      supabase.from('profile_saves')
        .update({ is_mutual: true })
        .eq('saver_id', user.id).eq('saved_id', savedId),
      supabase.from('profile_saves')
        .update({ is_mutual: true })
        .eq('saver_id', savedId).eq('saved_id', user.id),
    ]);
    return NextResponse.json({ saved: true, mutual: true });
  }

  return NextResponse.json({ saved: true, mutual: false });
}

// DELETE /api/shuffle/save?savedId=xxx
export async function DELETE(req: NextRequest) {
  const user = await getAuthedUser(req);
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const savedId = req.nextUrl.searchParams.get('savedId');
  if (!savedId) return NextResponse.json({ error: 'savedId query param is required' }, { status: 400 });

  const supabase = getServiceClient();

  // If this was a mutual save, clear is_mutual on the reverse row too
  const { data: ownRow } = await supabase
    .from('profile_saves')
    .select('is_mutual')
    .eq('saver_id', user.id).eq('saved_id', savedId)
    .maybeSingle();

  await supabase.from('profile_saves')
    .delete()
    .eq('saver_id', user.id).eq('saved_id', savedId);

  if (ownRow?.is_mutual) {
    await supabase.from('profile_saves')
      .update({ is_mutual: false })
      .eq('saver_id', savedId).eq('saved_id', user.id);
  }

  return NextResponse.json({ unsaved: true });
}
