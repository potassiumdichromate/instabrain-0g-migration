/**
 * Local notification scheduling for Mirror.
 *
 * Responsibilities:
 *   - Schedule the daily journal reminder at user-chosen local time.
 *   - Schedule the interview-practice reminder per chosen cadence.
 *   - Pick template copy from the i18n pool, respecting a 5-day
 *     novelty-decay window per channel so the same line doesn't
 *     repeat too quickly.
 *
 * Streak-saver and milestone pushes are NOT scheduled locally —
 * they originate from the server-side cron (see backend
 * /api/cron/streak-saver/route.ts) because they depend on session
 * state computed at 21:30 local.
 *
 * Deep links:
 *   - journal-reminder → mirror://journal/record
 *   - interview-reminder → mirror://interview/start
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';

import i18n from '@/lib/i18n';
import type { InterviewCadence, NotificationPrefs } from '@/lib/storage/preferences';

const HISTORY_KEY = 'mirror.notifications.history';
const HISTORY_WINDOW_MS = 5 * 24 * 60 * 60 * 1000; // 5 days
const SCHEDULED_IDS_KEY = 'mirror.notifications.scheduledIds';

type Channel =
  | 'journal_warm'
  | 'journal_curious'
  | 'journal_letgo'
  | 'interview_warm'
  | 'interview_curious';

type Template = { title: string; body: string };

interface HistoryEntry {
  channel: Channel;
  index: number;
  at: number; // epoch ms
}

async function loadHistory(): Promise<HistoryEntry[]> {
  try {
    const raw = await AsyncStorage.getItem(HISTORY_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw) as HistoryEntry[];
    const cutoff = Date.now() - HISTORY_WINDOW_MS;
    return arr.filter((e) => e.at >= cutoff);
  } catch {
    return [];
  }
}

async function appendHistory(entry: HistoryEntry): Promise<void> {
  const hist = await loadHistory();
  hist.push(entry);
  await AsyncStorage.setItem(HISTORY_KEY, JSON.stringify(hist));
}

/**
 * Pick a template index from the channel's pool, avoiding any indices
 * the user has seen in the last 5 days. Falls back to a random pick
 * if every template in the pool has been seen recently (rare).
 */
export async function pickTemplate(channel: Channel): Promise<{ index: number; tpl: Template }> {
  const pool = i18n.t(`notifications.${channel}`, { returnObjects: true }) as Template[];
  if (!Array.isArray(pool) || pool.length === 0) {
    return { index: 0, tpl: { title: 'Mirror', body: '' } };
  }
  const hist = await loadHistory();
  const seenIndices = new Set(hist.filter((h) => h.channel === channel).map((h) => h.index));
  const fresh = pool.map((_, i) => i).filter((i) => !seenIndices.has(i));
  const pickFrom = fresh.length > 0 ? fresh : pool.map((_, i) => i);
  const idx = pickFrom[Math.floor(Math.random() * pickFrom.length)];
  return { index: idx, tpl: pool[idx] };
}

async function persistScheduledId(id: string): Promise<void> {
  try {
    const raw = await AsyncStorage.getItem(SCHEDULED_IDS_KEY);
    const ids = raw ? (JSON.parse(raw) as string[]) : [];
    ids.push(id);
    await AsyncStorage.setItem(SCHEDULED_IDS_KEY, JSON.stringify(ids));
  } catch {
    /* non-fatal */
  }
}

async function clearScheduledIds(): Promise<string[]> {
  try {
    const raw = await AsyncStorage.getItem(SCHEDULED_IDS_KEY);
    const ids = raw ? (JSON.parse(raw) as string[]) : [];
    await AsyncStorage.removeItem(SCHEDULED_IDS_KEY);
    return ids;
  } catch {
    return [];
  }
}

/** Cancel every Mirror-scheduled local notification. */
export async function cancelAllScheduled(): Promise<void> {
  const ids = await clearScheduledIds();
  await Promise.all(
    ids.map((id) => Notifications.cancelScheduledNotificationAsync(id).catch(() => {})),
  );
  // Belt-and-braces: also clear anything we don't track (e.g. orphans
  // from prior install/version).
  await Notifications.cancelAllScheduledNotificationsAsync().catch(() => {});
}

/**
 * Schedule the daily journal reminder at `hour:minute` local time.
 * Uses a fresh template pick on each call — re-call this whenever the
 * user changes the time or first enables the channel.
 */
export async function scheduleJournalDaily(hour: number, minute: number): Promise<string | null> {
  if (hour < 0 || hour > 23) return null;
  const { tpl, index } = await pickTemplate('journal_warm');
  const id = await Notifications.scheduleNotificationAsync({
    content: {
      title: tpl.title,
      body: tpl.body,
      sound: 'default',
      data: { deepLink: 'mirror://journal/record', channel: 'journal_warm', index },
    },
    trigger: {
      type: Notifications.SchedulableTriggerInputTypes.DAILY,
      hour,
      minute,
    },
  });
  await persistScheduledId(id);
  await appendHistory({ channel: 'journal_warm', index, at: Date.now() });
  return id;
}

const CADENCE_WEEKDAYS: Record<InterviewCadence, number[]> = {
  // weekdays are 1=Sun..7=Sat per Expo. Map our semantics:
  mwf:      [2, 4, 6],          // Mon / Wed / Fri
  weekdays: [2, 3, 4, 5, 6],    // Mon-Fri
  daily:    [1, 2, 3, 4, 5, 6, 7],
};

/**
 * Schedule interview-practice reminders for the chosen cadence at
 * `hour:minute` local time. Each cadence weekday gets its own
 * weekly-repeating trigger.
 */
export async function scheduleInterviewCadence(
  cadence: InterviewCadence,
  hour: number,
  minute: number,
): Promise<string[]> {
  if (hour < 0 || hour > 23) return [];
  const ids: string[] = [];
  for (const weekday of CADENCE_WEEKDAYS[cadence]) {
    const { tpl, index } = await pickTemplate('interview_warm');
    const id = await Notifications.scheduleNotificationAsync({
      content: {
        title: tpl.title,
        body: tpl.body,
        sound: 'default',
        data: { deepLink: 'mirror://interview/start', channel: 'interview_warm', index },
      },
      trigger: {
        type: Notifications.SchedulableTriggerInputTypes.WEEKLY,
        weekday,
        hour,
        minute,
      },
    });
    await persistScheduledId(id);
    await appendHistory({ channel: 'interview_warm', index, at: Date.now() });
    ids.push(id);
  }
  return ids;
}

/**
 * Master reconcile: cancel everything currently scheduled, then
 * re-schedule based on the user's current preferences. Call this:
 *   - After NotificationPrefs is updated in the Settings page.
 *   - On app cold start (so reinstall / version bump rebuilds the
 *     schedule from saved prefs).
 */
export async function reconcileSchedule(prefs: NotificationPrefs): Promise<void> {
  await cancelAllScheduled();
  // Skip if permission isn't granted — Expo will throw on schedule
  // when not authorized.
  const settings = await Notifications.getPermissionsAsync();
  if (!settings.granted) return;
  if (prefs.journalEnabled) {
    await scheduleJournalDaily(prefs.journalHour, prefs.journalMinute);
  }
  if (prefs.interviewEnabled) {
    await scheduleInterviewCadence(prefs.interviewCadence, prefs.interviewHour, prefs.interviewMinute);
  }
}
