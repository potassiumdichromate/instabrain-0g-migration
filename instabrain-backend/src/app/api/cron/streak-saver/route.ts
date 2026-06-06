/**
 * POST /api/cron/streak-saver — daily cron at 13:30 UTC (= 21:30 Asia/Taipei).
 *
 * Sends a "your streak is at risk" push to users whose local time is 21:30
 * AND who journaled yesterday AND have NOT journaled today (yet). One nudge
 * per qualifying user per evening.
 *
 * Hobby-tier Vercel allows daily-only crons, so MVP covers Asia/Taipei
 * primary market well (21:30 local). For Tokyo it lands at 22:30 (slightly
 * late but still useful). en/ja users in other timezones will get partial
 * coverage until we upgrade to Pro and switch to hourly cron.
 *
 * Logic per qualifying user:
 *   1. Local hour (Intl.DateTimeFormat in user timezone) must be 21.
 *   2. They have a voice_captions row whose `created_at::date in user TZ`
 *      equals yesterday's local date.
 *   3. They have NO voice_captions whose `created_at::date in user TZ`
 *      equals today's local date.
 *   4. Streak length is computed as the consecutive-day streak ending
 *      "yesterday in user TZ" for the {{streak}} template variable.
 *
 * Push uses Expo's push service (https://exp.host/--/api/v2/push/send) so
 * we don't have to manage APNs directly. interruptionLevel "timeSensitive"
 * pierces iOS Focus modes — justified because the user opted into streak
 * tracking, so the nudge is meaningful even during quiet hours.
 *
 * Auth: CRON_SECRET bearer (set by Vercel cron automatically).
 *
 * Cost: free (HTTP push only, no LLM).
 */

import { NextRequest, NextResponse } from 'next/server';
import { createServiceSupabase } from '@/lib/supabase-api';

export const maxDuration = 60;

const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send';
const PUSH_BATCH_SIZE = 100;

// Inline templates — server can't depend on the mobile app's i18n bundle.
// Keep these in sync with mirror-app/lib/i18n/locales/*.ts notifications.streak_saver
// (10 entries each). When mobile copy changes, mirror it here too.
type Template = { title: string; body: string };
type LocaleKey = 'zh-TW' | 'en' | 'ja';

const STREAK_SAVER_POOL: Record<LocaleKey, Template[]> = {
  'zh-TW': [
    { title: '30 分鐘 streak 就斷了', body: '60 秒紀錄，留住第 {{streak}} 天。' },
    { title: '今晚是第 {{streak}} 天', body: '兩分鐘，保住連續紀錄。' },
    { title: '差一點點就到下一天了', body: '一句話也算。' },
    { title: '第 {{streak}} 天的紀錄還沒做', body: '剩 30 分鐘，60 秒就夠。' },
    { title: 'streak 第 {{streak}} 天', body: '今天說一句，明天感謝自己。' },
    { title: '{{streak}} 天連續紀錄，差一段就斷', body: '60 秒，現在。' },
    { title: '你的 {{streak}} 天還沒結束', body: '兩分鐘讓今天算。' },
    { title: '堅持了 {{streak}} 天', body: '今晚也別放棄，60 秒就好。' },
    { title: '再 30 分鐘換日', body: '今天還沒紀錄，現在還來得及。' },
    { title: '第 {{streak}} 天，倒數中', body: '一段聲音，留住今天。' },
  ],
  en: [
    { title: '30 minutes left on your streak.', body: '60 seconds saves day {{streak}}.' },
    { title: 'Tonight is day {{streak}}.', body: 'Two minutes keeps it alive.' },
    { title: 'One step from the next day.', body: 'One sentence counts.' },
    { title: "Day {{streak}} isn't recorded yet.", body: '30 mins left — 60 seconds is enough.' },
    { title: 'Streak day {{streak}}.', body: 'One line tonight, thanks from tomorrow.' },
    { title: '{{streak}}-day streak about to break.', body: '60 seconds. Right now.' },
    { title: "Your {{streak}} days aren't over yet.", body: 'Two minutes makes today count.' },
    { title: '{{streak}} days strong.', body: "Don't drop it tonight — 60 seconds." },
    { title: '30 minutes to midnight.', body: "Today's blank. Still time." },
    { title: 'Day {{streak}}, counting down.', body: 'One voice note keeps it.' },
  ],
  ja: [
    { title: 'あと30分でストリークが切れます。', body: '60秒の録音で{{streak}}日目を守れる。' },
    { title: '今夜は{{streak}}日目。', body: '2分で連続記録をキープ。' },
    { title: 'あと少しで次の日。', body: 'ひと言でも記録になる。' },
    { title: '{{streak}}日目の記録、まだです。', body: 'あと30分、60秒で十分。' },
    { title: 'ストリーク{{streak}}日目。', body: '今日ひと言、明日の自分が感謝する。' },
    { title: '{{streak}}日連続記録、もう少しで途切れる。', body: '60秒、今すぐ。' },
    { title: 'あなたの{{streak}}日はまだ終わっていない。', body: '2分で今日を残す。' },
    { title: '{{streak}}日続けてきた。', body: '今夜も諦めないで、60秒だけ。' },
    { title: 'あと30分で日付が変わる。', body: '今日の録音、まだ間に合う。' },
    { title: '{{streak}}日目、カウントダウン中。', body: '声ひとつで今日を残せる。' },
  ],
};

// Best-guess locale from IANA timezone. Falls back to en. Replace this
// with a proper `users.locale` column on a future migration.
function localeFromTimezone(tz: string): LocaleKey {
  if (tz.startsWith('Asia/Tokyo')) return 'ja';
  if (tz.startsWith('Asia/Taipei') || tz.startsWith('Asia/Hong_Kong')
      || tz.startsWith('Asia/Shanghai') || tz.startsWith('Asia/Macau')) return 'zh-TW';
  return 'en';
}

function getLocalHour(tz: string, now: Date): number {
  try {
    const s = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hour: 'numeric',
      hour12: false,
    }).format(now);
    // Intl can emit "24" for midnight; normalize.
    const h = parseInt(s, 10);
    return h === 24 ? 0 : h;
  } catch {
    return -1;
  }
}

function getLocalDate(tz: string, now: Date): string {
  // YYYY-MM-DD in the user's timezone.
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const y = parts.find((p) => p.type === 'year')?.value ?? '1970';
  const m = parts.find((p) => p.type === 'month')?.value ?? '01';
  const d = parts.find((p) => p.type === 'day')?.value ?? '01';
  return `${y}-${m}-${d}`;
}

function addDays(yyyymmdd: string, delta: number): string {
  const [y, m, d] = yyyymmdd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + delta);
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

function fillTemplate(t: Template, vars: { streak: number }): Template {
  const sub = (s: string) => s.replace(/\{\{streak\}\}/g, String(vars.streak));
  return { title: sub(t.title), body: sub(t.body) };
}

interface CandidateUser {
  id: string;
  expo_push_token: string;
  timezone: string;
  notification_prefs: { streakSaverEnabled?: boolean } | null;
}

interface ExpoPushMessage {
  to: string;
  title: string;
  body: string;
  sound: 'default';
  priority: 'high';
  _displayInForeground: true;
  data: Record<string, unknown>;
  // iOS only; passed straight through by Expo.
  _category?: string;
  interruptionLevel?: 'passive' | 'active' | 'timeSensitive' | 'critical';
}

async function sendExpoBatch(messages: ExpoPushMessage[]): Promise<void> {
  for (let i = 0; i < messages.length; i += PUSH_BATCH_SIZE) {
    const chunk = messages.slice(i, i + PUSH_BATCH_SIZE);
    try {
      await fetch(EXPO_PUSH_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'Accept-Encoding': 'gzip, deflate',
        },
        body: JSON.stringify(chunk),
      });
    } catch {
      // Push failures are non-fatal — the daily Journal reminder will
      // catch them tomorrow anyway.
    }
  }
}

export async function POST(req: NextRequest) {
  const authHeader = req.headers.get('authorization') ?? '';
  const expected = `Bearer ${process.env.CRON_SECRET ?? ''}`;
  if (!process.env.CRON_SECRET || authHeader !== expected) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const supabase = createServiceSupabase();
  const now = new Date();

  // Pull candidate users in one shot. Index `idx_users_streak_saver_eligible`
  // makes this efficient: only users with push tokens AND streak-saver opt-in.
  const { data: candidates, error } = await supabase
    .from('users')
    .select('id, expo_push_token, timezone, notification_prefs')
    .not('expo_push_token', 'is', null);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  const messages: ExpoPushMessage[] = [];
  let evaluated = 0;
  let skippedHour = 0;
  let skippedOptOut = 0;
  let skippedAlreadyJournaled = 0;
  let skippedNoStreak = 0;

  for (const u of (candidates ?? []) as CandidateUser[]) {
    evaluated += 1;
    const tz = u.timezone || 'Asia/Taipei';
    if (u.notification_prefs?.streakSaverEnabled === false) {
      skippedOptOut += 1;
      continue;
    }
    // Only fire when user's local hour is 21 (covers 21:00 - 21:59 window;
    // the cron at :30 hits the middle of the hour).
    const hour = getLocalHour(tz, now);
    if (hour !== 21) {
      skippedHour += 1;
      continue;
    }
    const today = getLocalDate(tz, now);
    const yesterday = addDays(today, -1);

    // 1. Did they journal today? Skip if yes.
    const { count: todayCount } = await supabase
      .from('voice_captions')
      .select('id', { count: 'exact', head: true })
      .eq('creator_id', u.id)
      .gte('created_at', `${today}T00:00:00Z`)
      .lt('created_at', `${addDays(today, 1)}T00:00:00Z`);
    if ((todayCount ?? 0) > 0) {
      skippedAlreadyJournaled += 1;
      continue;
    }

    // 2. Did they journal yesterday? If no streak to save, skip.
    const { count: yestCount } = await supabase
      .from('voice_captions')
      .select('id', { count: 'exact', head: true })
      .eq('creator_id', u.id)
      .gte('created_at', `${yesterday}T00:00:00Z`)
      .lt('created_at', `${today}T00:00:00Z`);
    if ((yestCount ?? 0) === 0) {
      skippedNoStreak += 1;
      continue;
    }

    // 3. Compute the streak length — count back consecutive days from
    // yesterday. Cap the lookback at 30 days to bound the query cost.
    let streak = 1;
    let cursor = yesterday;
    for (let i = 0; i < 30; i += 1) {
      const prev = addDays(cursor, -1);
      const { count } = await supabase
        .from('voice_captions')
        .select('id', { count: 'exact', head: true })
        .eq('creator_id', u.id)
        .gte('created_at', `${prev}T00:00:00Z`)
        .lt('created_at', `${cursor}T00:00:00Z`);
      if ((count ?? 0) === 0) break;
      streak += 1;
      cursor = prev;
    }

    const locale = localeFromTimezone(tz);
    const pool = STREAK_SAVER_POOL[locale];
    const tpl = pool[Math.floor(Math.random() * pool.length)];
    const filled = fillTemplate(tpl, { streak });

    messages.push({
      to: u.expo_push_token,
      title: filled.title,
      body: filled.body,
      sound: 'default',
      priority: 'high',
      _displayInForeground: true,
      interruptionLevel: 'timeSensitive',
      data: {
        deepLink: 'mirror://journal/record',
        channel: 'streak_saver',
        streak,
      },
    });
  }

  await sendExpoBatch(messages);

  return NextResponse.json({
    evaluated,
    sent: messages.length,
    skippedHour,
    skippedOptOut,
    skippedAlreadyJournaled,
    skippedNoStreak,
  });
}
