/**
 * GET /api/match/cleanup
 *
 * Vercel Cron job — runs daily at UTC 00:00 (configured in vercel.json).
 *
 * Finds all matches in `pending_review` status whose `expires_at` has passed,
 * marks them `closed_by_timeout`, and sends a "旅程結束" push notification
 * to the initiator.
 *
 * Security: Vercel automatically adds `Authorization: Bearer <CRON_SECRET>` to
 * cron-triggered requests. We verify it here to prevent public abuse.
 */

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { sendPushToUser, NOTIF_TIMEOUT } from '@/lib/notifications';

function getServiceClient() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false, autoRefreshToken: false } }
  );
}

export async function GET(req: NextRequest) {
  // Verify Vercel cron secret (set CRON_SECRET env var in Vercel dashboard)
  const authHeader = req.headers.get('authorization');
  const cronSecret = process.env.CRON_SECRET;
  if (cronSecret && authHeader !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const supabase = getServiceClient();
  const now = new Date().toISOString();

  // Find expired matches
  const { data: expired, error: fetchErr } = await supabase
    .from('voice_matches')
    .select('id, initiator_id')
    .eq('status', 'pending_review')
    .lt('expires_at', now);

  if (fetchErr) {
    console.error('[cleanup] fetch error:', fetchErr.message);
    return NextResponse.json({ error: fetchErr.message }, { status: 500 });
  }

  if (!expired || expired.length === 0) {
    return NextResponse.json({ closed: 0, message: 'No expired matches found' });
  }

  const ids = expired.map((m) => m.id);

  // Bulk update to closed_by_timeout
  const { error: updateErr } = await supabase
    .from('voice_matches')
    .update({ status: 'closed_by_timeout' })
    .in('id', ids);

  if (updateErr) {
    console.error('[cleanup] update error:', updateErr.message);
    return NextResponse.json({ error: updateErr.message }, { status: 500 });
  }

  // Send timeout notifications to initiators (fire-and-forget)
  const notifPromises = expired.map((m) => sendPushToUser(m.initiator_id, NOTIF_TIMEOUT));
  await Promise.allSettled(notifPromises);

  // Also send 48h reminders: find matches sealed 48h+ ago where B hasn't opened yet
  const fortyEightHoursAgo = new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString();
  const { data: unread } = await supabase
    .from('voice_matches')
    .select('id, target_id')
    .eq('status', 'pending_review')
    .lt('initiator_sealed_at', fortyEightHoursAgo)
    .is('target_opened_at', null);

  if (unread && unread.length > 0) {
    const reminderPromises = unread.map((m) =>
      sendPushToUser(m.target_id, {
        title: '他的聲音還在等你 🎙',
        body: '有人留下了 8 段話，想等你來聽。',
        sound: 'default',
        data: { matchId: m.id, screen: 'review' },
      })
    );
    await Promise.allSettled(reminderPromises);
  }

  return NextResponse.json({
    closed: expired.length,
    reminders_sent: unread?.length ?? 0,
  });
}
