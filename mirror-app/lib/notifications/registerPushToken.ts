/**
 * Push token + timezone registration.
 *
 * Called from app/_layout.tsx after the user is authed. Idempotent —
 * upserts the Expo push token and IANA timezone into public.users so
 * the server-side streak-saver cron can target this device.
 *
 * Also pushes the current AsyncStorage NotificationPrefs up to
 * notification_prefs so the cron can check streakSaverEnabled before
 * waking the user.
 */

import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';

import { loadPreferences } from '@/lib/storage/preferences';
import { supabase } from '@/lib/supabase';

let lastSyncedAt = 0;
const SYNC_THROTTLE_MS = 5 * 60 * 1000; // 5 min — avoid hammering on every cold start within the same session

function resolveTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Taipei';
  } catch {
    return 'Asia/Taipei';
  }
}

function resolveProjectId(): string | undefined {
  const fromExtra = Constants.expoConfig?.extra?.eas?.projectId as string | undefined;
  if (fromExtra) return fromExtra;
  return Constants.easConfig?.projectId;
}

export async function registerPushToken(userId: string): Promise<void> {
  if (Date.now() - lastSyncedAt < SYNC_THROTTLE_MS) return;
  lastSyncedAt = Date.now();

  // Only fetch a token if permission is at least provisional. Calling
  // getExpoPushTokenAsync with no permission silently no-ops on iOS but
  // wastes a network round-trip — skip it cleanly.
  const settings = await Notifications.getPermissionsAsync();
  if (!settings.granted) return;

  const projectId = resolveProjectId();
  if (!projectId) return;

  let tokenValue: string | null = null;
  try {
    const { data } = await Notifications.getExpoPushTokenAsync({ projectId });
    tokenValue = data;
  } catch {
    return;
  }
  if (!tokenValue) return;

  const prefs = (await loadPreferences()).notifications;

  await supabase
    .from('users')
    .update({
      expo_push_token: tokenValue,
      timezone: resolveTimezone(),
      notification_prefs: prefs,
    })
    .eq('id', userId);
}
