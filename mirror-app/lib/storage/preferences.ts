import AsyncStorage from '@react-native-async-storage/async-storage';

import type { SupportedLocale } from '@/lib/i18n';

export type InterviewCadence = 'mwf' | 'weekdays' | 'daily';

export interface NotificationPrefs {
  journalEnabled: boolean;
  journalHour: number;        // 0-23, default 21 (9 PM)
  journalMinute: number;      // 0-59, default 0
  streakSaverEnabled: boolean;
  interviewEnabled: boolean;
  interviewCadence: InterviewCadence;
  interviewHour: number;      // 0-23, default 9 (9 AM)
  interviewMinute: number;    // 0-59, default 0
}

export interface Preferences {
  locale: SupportedLocale;
  soundEnabled: boolean;
  hapticsEnabled: boolean;
  voiceFingerprintOnLaunch: boolean;
  notifications: NotificationPrefs;
}

const KEY = 'mirror.preferences';

export const DEFAULT_NOTIFICATIONS: NotificationPrefs = {
  journalEnabled: true,
  journalHour: 21,
  journalMinute: 0,
  streakSaverEnabled: true,
  interviewEnabled: false,
  interviewCadence: 'mwf',
  interviewHour: 9,
  interviewMinute: 0,
};

const DEFAULT: Preferences = {
  locale: 'en',
  soundEnabled: true,
  hapticsEnabled: true,
  voiceFingerprintOnLaunch: true,
  notifications: DEFAULT_NOTIFICATIONS,
};

export async function loadPreferences(): Promise<Preferences> {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    if (!raw) return DEFAULT;
    const parsed = JSON.parse(raw);
    return {
      ...DEFAULT,
      ...parsed,
      notifications: { ...DEFAULT_NOTIFICATIONS, ...(parsed.notifications ?? {}) },
    };
  } catch {
    return DEFAULT;
  }
}

type PreferencesPatch = Partial<Omit<Preferences, 'notifications'>> & {
  notifications?: Partial<NotificationPrefs>;
};

export async function savePreferences(p: PreferencesPatch): Promise<void> {
  const current = await loadPreferences();
  const next: Preferences = { ...current, ...p, notifications: current.notifications };
  if (p.notifications) {
    next.notifications = { ...current.notifications, ...p.notifications };
  }
  await AsyncStorage.setItem(KEY, JSON.stringify(next));
}
