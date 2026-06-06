import * as Notifications from 'expo-notifications';
import { useRouter } from 'expo-router';
import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Linking, Pressable, ScrollView, StyleSheet, Switch, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { PixelText } from '@/components/ui/PixelText';
import { BORDER, M } from '@/constants/theme';
import { reconcileSchedule } from '@/lib/notifications/schedule';
import {
  DEFAULT_NOTIFICATIONS,
  loadPreferences,
  savePreferences,
  type InterviewCadence,
  type NotificationPrefs,
} from '@/lib/storage/preferences';

// Preset time chips. Keep small — settings should feel decisive, not
// open-ended. Users who want odd hours can ask, but most pick from these.
const JOURNAL_TIMES: Array<{ label: string; hour: number }> = [
  { label: '8 AM',  hour: 8 },
  { label: '12 PM', hour: 12 },
  { label: '7 PM',  hour: 19 },
  { label: '9 PM',  hour: 21 },
  { label: '10 PM', hour: 22 },
];

const INTERVIEW_TIMES: Array<{ label: string; hour: number }> = [
  { label: '7 AM', hour: 7 },
  { label: '9 AM', hour: 9 },
  { label: '12 PM', hour: 12 },
  { label: '7 PM', hour: 19 },
];

const CADENCE_OPTIONS: InterviewCadence[] = ['mwf', 'weekdays', 'daily'];

type PermStatus = 'undetermined' | 'granted' | 'denied' | 'provisional';

export default function NotificationsSettingsScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  const [prefs, setPrefs] = useState<NotificationPrefs | null>(null);
  const [permStatus, setPermStatus] = useState<PermStatus>('undetermined');

  const refreshPermission = useCallback(async () => {
    const settings = await Notifications.getPermissionsAsync();
    if (settings.granted) {
      setPermStatus(
        settings.ios?.status === Notifications.IosAuthorizationStatus.PROVISIONAL
          ? 'provisional'
          : 'granted',
      );
    } else if (settings.canAskAgain) {
      setPermStatus('undetermined');
    } else {
      setPermStatus('denied');
    }
  }, []);

  useEffect(() => {
    loadPreferences().then((p) => setPrefs(p.notifications));
    void refreshPermission();
  }, [refreshPermission]);

  const update = async (patch: Partial<NotificationPrefs>) => {
    const base: NotificationPrefs = prefs ?? DEFAULT_NOTIFICATIONS;
    const next: NotificationPrefs = { ...base, ...patch };
    setPrefs(next);
    await savePreferences({ notifications: patch });
    // Re-pickle the OS-level schedule whenever any field changes —
    // cheap (~tens of ms) so we don't bother debouncing.
    await reconcileSchedule(next).catch(() => {});
  };

  const cadenceLabel = (c: InterviewCadence): string => {
    switch (c) {
      case 'mwf':       return t('notifications.settings.cadenceMWF');
      case 'weekdays':  return t('notifications.settings.cadenceWeekdays');
      case 'daily':     return t('notifications.settings.cadenceDaily');
    }
  };

  const permStatusLabel = (): string => {
    switch (permStatus) {
      case 'granted':      return t('notifications.settings.permGranted');
      case 'denied':       return t('notifications.settings.permDenied');
      case 'provisional':  return t('notifications.settings.permProvisional');
      case 'undetermined': return t('notifications.settings.permUndetermined');
    }
  };

  const openIOSSettings = () => {
    void Linking.openSettings();
  };

  if (!prefs) return null;

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <View style={styles.topbar}>
        <Pressable onPress={() => router.back()} hitSlop={10}>
          <PixelText variant="title" style={styles.brand}>← {t('common.back')}</PixelText>
        </Pressable>
        <PixelText variant="title" style={styles.brand}>{t('notifications.settings.title')}</PixelText>
        <View style={{ width: 40 }} />
      </View>

      <ScrollView contentContainerStyle={styles.body}>
        {/* Permission status banner */}
        <Pressable
          onPress={permStatus === 'denied' ? openIOSSettings : undefined}
          style={styles.permBanner}
        >
          <PixelText variant="caption" style={styles.permLabel}>
            {t('notifications.settings.hintPermission', { status: permStatusLabel() })}
          </PixelText>
        </Pressable>

        {/* ── Journal Section ─────────────────────────────────────── */}
        <View style={styles.section}>
          <PixelText variant="caption" style={styles.sectionTitle}>
            {t('notifications.settings.sectionJournal')}
          </PixelText>

          <View style={styles.toggleRow}>
            <PixelText variant="body" style={{ flex: 1 }}>
              {t('notifications.settings.labelDailyReminder')}
            </PixelText>
            <Switch
              value={prefs.journalEnabled}
              onValueChange={(v) => update({ journalEnabled: v })}
              trackColor={{ true: M.ink, false: '#00000040' }}
              thumbColor={M.bg}
            />
          </View>

          {prefs.journalEnabled && (
            <>
              <PixelText variant="caption" style={styles.subLabel}>
                {t('notifications.settings.labelTime')}
              </PixelText>
              <View style={styles.chipRow}>
                {JOURNAL_TIMES.map((opt) => (
                  <Pressable
                    key={opt.hour}
                    onPress={() => update({ journalHour: opt.hour, journalMinute: 0 })}
                    style={[
                      styles.chip,
                      prefs.journalHour === opt.hour && styles.chipActive,
                    ]}
                  >
                    <PixelText
                      variant="caption"
                      style={prefs.journalHour === opt.hour ? styles.chipTextActive : styles.chipText}
                    >
                      {opt.label}
                    </PixelText>
                  </Pressable>
                ))}
              </View>
            </>
          )}

          <View style={styles.toggleRow}>
            <View style={{ flex: 1 }}>
              <PixelText variant="body">
                {t('notifications.settings.labelStreakSaver')}
              </PixelText>
              <PixelText variant="caption" style={styles.hint}>
                {t('notifications.settings.hintStreakSaver')}
              </PixelText>
            </View>
            <Switch
              value={prefs.streakSaverEnabled}
              onValueChange={(v) => update({ streakSaverEnabled: v })}
              trackColor={{ true: M.ink, false: '#00000040' }}
              thumbColor={M.bg}
            />
          </View>
        </View>

        {/* ── Interview Section ───────────────────────────────────── */}
        <View style={styles.section}>
          <PixelText variant="caption" style={styles.sectionTitle}>
            {t('notifications.settings.sectionInterview')}
          </PixelText>

          <View style={styles.toggleRow}>
            <PixelText variant="body" style={{ flex: 1 }}>
              {t('notifications.settings.labelPracticeReminder')}
            </PixelText>
            <Switch
              value={prefs.interviewEnabled}
              onValueChange={(v) => update({ interviewEnabled: v })}
              trackColor={{ true: M.ink, false: '#00000040' }}
              thumbColor={M.bg}
            />
          </View>

          {prefs.interviewEnabled && (
            <>
              <PixelText variant="caption" style={styles.subLabel}>
                {t('notifications.settings.labelCadence')}
              </PixelText>
              <View style={styles.chipRow}>
                {CADENCE_OPTIONS.map((c) => (
                  <Pressable
                    key={c}
                    onPress={() => update({ interviewCadence: c })}
                    style={[
                      styles.chip,
                      prefs.interviewCadence === c && styles.chipActive,
                    ]}
                  >
                    <PixelText
                      variant="caption"
                      style={prefs.interviewCadence === c ? styles.chipTextActive : styles.chipText}
                    >
                      {cadenceLabel(c)}
                    </PixelText>
                  </Pressable>
                ))}
              </View>

              <PixelText variant="caption" style={styles.subLabel}>
                {t('notifications.settings.labelTime')}
              </PixelText>
              <View style={styles.chipRow}>
                {INTERVIEW_TIMES.map((opt) => (
                  <Pressable
                    key={opt.hour}
                    onPress={() => update({ interviewHour: opt.hour, interviewMinute: 0 })}
                    style={[
                      styles.chip,
                      prefs.interviewHour === opt.hour && styles.chipActive,
                    ]}
                  >
                    <PixelText
                      variant="caption"
                      style={prefs.interviewHour === opt.hour ? styles.chipTextActive : styles.chipText}
                    >
                      {opt.label}
                    </PixelText>
                  </Pressable>
                ))}
              </View>
            </>
          )}
        </View>

        {/* ── Friends Section (disabled in MVP) ───────────────────── */}
        <View style={[styles.section, styles.sectionDisabled]}>
          <PixelText variant="caption" style={styles.sectionTitle}>
            {t('notifications.settings.sectionFriends')}
          </PixelText>
          <PixelText variant="caption" style={styles.hint}>
            {t('notifications.settings.hintFriendsSoon')}
          </PixelText>
        </View>

        {/* Quiet hours footnote */}
        <PixelText variant="caption" style={styles.footer}>
          {t('notifications.settings.hintQuietHours')}
        </PixelText>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: M.bg },
  topbar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderBottomWidth: BORDER,
    borderBottomColor: M.ink,
  },
  brand: { color: M.ink, letterSpacing: 3 },
  body: { padding: 16, gap: 20, paddingBottom: 40 },
  permBanner: {
    padding: 10,
    borderWidth: BORDER,
    borderColor: M.ink,
    backgroundColor: M.paper,
  },
  permLabel: { color: M.ink, lineHeight: 18 },
  section: { gap: 10 },
  sectionDisabled: { opacity: 0.55 },
  sectionTitle: { color: M.ink, letterSpacing: 2, fontWeight: '700' },
  subLabel: { color: M.inkHalf, letterSpacing: 1, marginTop: 4 },
  hint: { color: M.inkHalf, lineHeight: 18 },
  footer: { color: M.inkHalf, textAlign: 'center', marginTop: 8, lineHeight: 18 },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 12,
    borderWidth: BORDER,
    borderColor: M.ink,
    backgroundColor: M.paper,
    gap: 12,
  },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderWidth: BORDER,
    borderColor: M.ink,
    backgroundColor: M.paper,
  },
  chipActive: { backgroundColor: M.ink },
  chipText: { color: M.ink, letterSpacing: 1 },
  chipTextActive: { color: M.bg, letterSpacing: 1 },
});
