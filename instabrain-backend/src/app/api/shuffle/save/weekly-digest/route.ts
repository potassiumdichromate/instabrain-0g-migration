/**
 * GET /api/shuffle/save/weekly-digest
 *
 * Returns the number of people who saved the current user's card this week.
 * Does NOT reveal who saved them — only an aggregate count.
 * B uses this to see their "appeal" without knowing specific savers.
 */

import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { getAuthedUser } from '@/lib/voice/auth';

function getServiceClient() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false, autoRefreshToken: false } }
  );
}

export async function GET(req: Request) {
  const user = await getAuthedUser(req as never);
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const supabase = getServiceClient();
  const oneWeekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();

  const { count } = await supabase
    .from('profile_saves')
    .select('*', { count: 'exact', head: true })
    .eq('saved_id', user.id)
    .gt('created_at', oneWeekAgo);

  return NextResponse.json({ count: count ?? 0 });
}
