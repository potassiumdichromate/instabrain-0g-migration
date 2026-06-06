import { useRouter } from 'expo-router';
import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Pressable, ScrollView, StyleSheet, Switch, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { PixelButton } from '@/components/ui/PixelButton';
import { PixelText } from '@/components/ui/PixelText';
import { BORDER, M } from '@/constants/theme';
import { deleteAccount } from '@/lib/account';
import { authedFetch } from '@/lib/api';
import { setLocale, type SupportedLocale } from '@/lib/i18n';
import { loadPreferences, savePreferences, type Preferences } from '@/lib/storage/preferences';
import { supabase } from '@/lib/supabase';
import { useSession } from '@/lib/useSession';

export default function StudioScreen() {
  const { t, i18n } = useTranslation();
  const router = useRouter();
  const { session } = useSession();
  const [prefs, setPrefs] = useState<Preferences | null>(null);
  const [deletingAccount, setDeletingAccount] = useState(false);
  const [profileSurveyDone, setProfileSurveyDone] = useState(false);

  const signOut = async () => {
    await supabase.auth.signOut();
    router.back();
  };

  const confirmDeleteAccount = () => {
    Alert.alert(
      t('studio.deleteAccountTitle'),
      t('studio.deleteAccountBody'),
      [
        { text: t('studio.deleteAccountCancel'), style: 'cancel' },
        {
          text: t('studio.deleteAccountConfirm'),
          style: 'destructive',
          onPress: async () => {
            setDeletingAccount(true);
            try {
              const result = await deleteAccount();
              await supabase.auth.signOut();
              const warningText = result.warnings?.length
                ? `\n\n${t('studio.deleteAccountWarnings', { count: result.warnings.length })}`
                : '';
              Alert.alert(
                t('studio.deleteAccountDoneTitle'),
                `${t('studio.deleteAccountDoneBody')}${warningText}`,
              );
              router.replace('/sign-in' as never);
            } catch (e) {
              Alert.alert(t('studio.deleteAccountFailTitle'), (e as Error).message);
            } finally {
              setDeletingAccount(false);
            }
          },
        },
      ],
    );
  };

  useEffect(() => {
    loadPreferences().then(setPrefs);
  }, []);

  useEffect(() => {
    authedFetch<{ submitted: boolean }>({ path: '/api/account/profile-survey', method: 'GET' })
      .then(({ data }) => setProfileSurveyDone(data.submitted))
      .catch(() => {});
  }, []);

  if (!prefs) return null;

  const update = async (patch: Partial<Preferences>) => {
    const next = { ...prefs, ...patch };
    setPrefs(next);
    await savePreferences(patch);
  };

  const switchLocale = async (loc: SupportedLocale) => {
    await setLocale(loc);
    await update({ locale: loc });
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <View style={styles.topbar}>
        <Pressable onPress={() => router.back()}>
          <PixelText variant="title" style={styles.brand}>
            ← {t('common.back')}
          </PixelText>
        </Pressable>
        <PixelText variant="title" style={styles.brand}>
          {t('studio.title')}
        </PixelText>
        <View style={{ width: 40 }} />
      </View>

      {/* Wrapped in ScrollView so the ACCOUNT section (with SIGN OUT) is
       *  reachable on shorter devices. Without it the 5 sections × ~80px
       *  + 24px gaps overflowed the screen and the SIGN OUT button got
       *  clipped off the bottom — that's why "logout 不見了". */}
      <ScrollView contentContainerStyle={styles.body}>
        {/* Language */}
        <View style={styles.section}>
          <PixelText variant="caption" style={styles.sectionTitle}>
            {t('profile.language')}
          </PixelText>
          <View style={styles.row}>
            <PixelButton
              label="EN"
              variant={i18n.language === 'en' ? 'primary' : 'ghost'}
              onPress={() => switchLocale('en')}
            />
            <PixelButton
              label="繁中"
              variant={i18n.language === 'zh-TW' ? 'primary' : 'ghost'}
              onPress={() => switchLocale('zh-TW')}
            />
            <PixelButton
              label="日本語"
              variant={i18n.language === 'ja' ? 'primary' : 'ghost'}
              onPress={() => switchLocale('ja')}
            />
          </View>
        </View>

        {/* Sound */}
        <View style={styles.section}>
          <PixelText variant="caption" style={styles.sectionTitle}>
            {t('studio.sound')}
          </PixelText>
          <View style={styles.toggleRow}>
            <PixelText variant="body">8-bit clicks & SFX</PixelText>
            <Switch
              value={prefs.soundEnabled}
              onValueChange={(v) => update({ soundEnabled: v })}
              trackColor={{ true: M.ink, false: '#00000040' }}
              thumbColor={M.bg}
            />
          </View>
        </View>

        {/* Haptics */}
        <View style={styles.section}>
          <PixelText variant="caption" style={styles.sectionTitle}>
            {t('studio.haptics')}
          </PixelText>
          <View style={styles.toggleRow}>
            <PixelText variant="body">Vibration</PixelText>
            <Switch
              value={prefs.hapticsEnabled}
              onValueChange={(v) => update({ hapticsEnabled: v })}
              trackColor={{ true: M.ink, false: '#00000040' }}
              thumbColor={M.bg}
            />
          </View>
        </View>

        {/* Voice fingerprint */}
        <View style={styles.section}>
          <View style={styles.toggleRow}>
            <PixelText variant="body" style={{ flex: 1, paddingRight: 12 }}>
              {t('studio.voiceFingerprint')}
            </PixelText>
            <Switch
              value={prefs.voiceFingerprintOnLaunch}
              onValueChange={(v) => update({ voiceFingerprintOnLaunch: v })}
              trackColor={{ true: M.ink, false: '#00000040' }}
              thumbColor={M.bg}
            />
          </View>
        </View>

        {/* Notifications */}
        <View style={styles.section}>
          <PixelText variant="caption" style={styles.sectionTitle}>
            {t('notifications.settings.title')}
          </PixelText>
          <Pressable
            onPress={() => router.push('/notifications-settings' as never)}
            style={styles.surveyBtn}
          >
            <PixelText variant="caption" style={styles.surveyBtnText}>
              {t('notifications.settings.title')} →
            </PixelText>
          </Pressable>
        </View>

        {/* Profile Survey */}
        <View style={styles.section}>
          <PixelText variant="caption" style={styles.sectionTitle}>
            {t('profileSurvey.entryLabel')}
          </PixelText>
          <PixelText variant="caption" style={styles.accountHint}>
            {profileSurveyDone ? t('profileSurvey.alreadyDoneBody') : t('profileSurvey.entryHint')}
          </PixelText>
          {profileSurveyDone ? (
            <PixelText variant="caption" style={styles.surveyDoneText}>
              {t('profileSurvey.entryDone')}
            </PixelText>
          ) : (
            <Pressable
              onPress={() => router.push('/profile-survey' as never)}
              style={styles.surveyBtn}
            >
              <PixelText variant="caption" style={styles.surveyBtnText}>
                {t('profileSurvey.entryBtn')}
              </PixelText>
            </Pressable>
          )}
        </View>

        {/* Account */}
        {session && (
          <View style={styles.section}>
            <PixelText variant="caption" style={styles.sectionTitle}>ACCOUNT</PixelText>
            <PixelText variant="caption" style={{ color: M.inkHalf }}>
              {session.user.email ?? session.user.id}
            </PixelText>
            <PixelButton label="SIGN OUT" variant="ghost" onPress={signOut} />
            <PixelText variant="caption" style={styles.accountHint}>
              {t('studio.deleteAccountHint')}
            </PixelText>
            <Pressable
              onPress={confirmDeleteAccount}
              disabled={deletingAccount}
              style={[styles.deleteBtn, deletingAccount && styles.disabled]}
            >
              <PixelText variant="caption" style={styles.deleteBtnText}>
                {deletingAccount ? t('studio.deleteAccountBusy') : t('studio.deleteAccount')}
              </PixelText>
            </Pressable>
          </View>
        )}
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
  body: { padding: 16, gap: 24 },
  section: { gap: 10 },
  sectionTitle: {
    color: M.ink,
    letterSpacing: 2,
    fontWeight: '700',
  },
  row: { flexDirection: 'row', gap: 10 },
  accountHint: {
    color: M.inkHalf,
    lineHeight: 18,
  },
  surveyBtn: {
    borderWidth: BORDER,
    borderColor: M.accent,
    backgroundColor: M.accent,
    paddingVertical: 10,
    paddingHorizontal: 14,
    alignSelf: 'flex-start',
  },
  surveyBtnText: { color: M.paper, letterSpacing: 1 },
  surveyDoneText: { color: M.accent, letterSpacing: 1 },
  deleteBtn: {
    borderWidth: BORDER,
    borderColor: '#9B1C1C',
    backgroundColor: '#FFF1F1',
    paddingVertical: 10,
    paddingHorizontal: 12,
    alignItems: 'center',
  },
  deleteBtnText: {
    color: '#9B1C1C',
    fontWeight: '700',
    letterSpacing: 1,
  },
  disabled: {
    opacity: 0.55,
  },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 12,
    borderWidth: BORDER,
    borderColor: M.ink,
    backgroundColor: M.paper,
  },
});
