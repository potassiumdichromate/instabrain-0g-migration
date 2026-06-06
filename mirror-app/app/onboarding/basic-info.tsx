/**
 * Onboarding screen 2/2 — display name + 3 interests.
 * Persists to users.display_name + users.interests + sets onboarding_completed=true,
 * then router.replace('/(tabs)') so the tab screen detects voiceId === null and
 * automatically starts the calibration flow.
 */

import { useRouter } from 'expo-router';
import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Alert,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { PixelText } from '@/components/ui/PixelText';
import { INTERESTS } from '@/constants/calibration';
import { PRIMARY_GOALS } from '@/constants/onboarding';
import { BORDER, M } from '@/constants/theme';
import { acceptReferralCode, activateReferralReward } from '@/lib/referrals';
import { supabase } from '@/lib/supabase';

const MAX_INTERESTS = 3;

export default function BasicInfoScreen() {
  const router = useRouter();
  const { t } = useTranslation();
  const [displayName, setDisplayName] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [primaryGoal, setPrimaryGoal] = useState<string | null>(null);
  const [referralCode, setReferralCode] = useState('');
  const [saving, setSaving] = useState(false);

  // Pre-fill from current users row in case user re-entered onboarding.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user || cancelled) return;
      const { data } = await supabase
        .from('users')
        .select('display_name, interests, username, email')
        .eq('id', user.id)
        .maybeSingle();
      if (cancelled || !data) return;
      setDisplayName(
        (data.display_name as string)
        || (data.username as string)
        || (data.email as string)?.split('@')[0]
        || '',
      );
      setPicked((data.interests as string[]) ?? []);
      // primary_goal isn't on the existing select; refetch separately to avoid
      // breaking the existing query when this column might be missing.
      const { data: row } = await supabase
        .from('users')
        .select('primary_goal')
        .eq('id', user.id)
        .maybeSingle();
      if (!cancelled && row?.primary_goal) setPrimaryGoal(row.primary_goal as string);
    })().catch(() => {});
    return () => { cancelled = true; };
  }, []);

  const toggle = (id: string) => {
    setPicked((prev) =>
      prev.includes(id)
        ? prev.filter((x) => x !== id)
        : prev.length < MAX_INTERESTS ? [...prev, id] : prev,
    );
  };

  const canSubmit = displayName.trim().length > 0 && picked.length > 0 && !!primaryGoal;

  const submit = async () => {
    if (!canSubmit) return;
    setSaving(true);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Not authenticated');
      const { error } = await supabase
        .from('users')
        .update({
          display_name: displayName.trim(),
          interests: picked,
          primary_goal: primaryGoal,
          onboarding_completed: true,
          onboarding_step: 2,
        })
        .eq('id', user.id);
      if (error) throw error;
      // Handle referral code if entered, then activate any pending reward.
      if (referralCode.trim()) {
        try {
          await acceptReferralCode(referralCode.trim(), 'onboarding_basic_info');
          await activateReferralReward('onboarding_complete');
        } catch (e) {
          console.warn('[referrals] onboarding referral failed:', (e as Error).message);
        }
      } else {
        void activateReferralReward('onboarding_complete').catch(() => {});
      }
      router.replace('/(tabs)' as never);
    } catch (e) {
      Alert.alert(t('onboarding.saveFail'), (e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={{ flex: 1 }}
      >
        <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
          <View style={styles.header}>
            <PixelText variant="caption" style={styles.kicker}>
              步驟 1/2 · ~30s
            </PixelText>
            <PixelText variant="title" style={styles.title}>{t('onboarding.basicInfoTitle')}</PixelText>
          </View>

          <View style={styles.field}>
            <PixelText variant="caption" style={styles.label}>{t('onboarding.nameLabel')}</PixelText>
            <TextInput
              value={displayName}
              onChangeText={setDisplayName}
              placeholder={t('onboarding.namePlaceholder')}
              placeholderTextColor="#00000055"
              style={styles.input}
              maxLength={24}
            />
          </View>

          <View style={styles.field}>
            <PixelText variant="caption" style={styles.label}>
              {t('onboarding.interestsLabel', { max: MAX_INTERESTS, n: picked.length })}
            </PixelText>
            <PixelText variant="caption" style={styles.subLabel}>
              {t('onboarding.interestsHint')}
            </PixelText>
            <View style={styles.chips}>
              {INTERESTS.map((opt) => {
                const sel = picked.includes(opt.id);
                const disabled = !sel && picked.length >= MAX_INTERESTS;
                return (
                  <Pressable
                    key={opt.id}
                    onPress={() => toggle(opt.id)}
                    disabled={disabled}
                    style={[
                      styles.chip,
                      sel && styles.chipSel,
                      disabled && { opacity: 0.35 },
                    ]}
                  >
                    <PixelText variant="caption" style={[styles.chipText, sel && styles.chipTextSel]}>
                      {opt.emoji} {t(`interests.${opt.id}`, { defaultValue: opt.label })}
                    </PixelText>
                  </Pressable>
                );
              })}
            </View>
          </View>

          <View style={styles.field}>
            <PixelText variant="caption" style={styles.label}>
              {t('onboarding.primaryGoalLabel')}
            </PixelText>
            <View style={styles.chips}>
              {PRIMARY_GOALS.map((opt) => {
                const sel = primaryGoal === opt.id;
                return (
                  <Pressable
                    key={opt.id}
                    onPress={() => setPrimaryGoal(opt.id)}
                    style={[styles.chip, sel && styles.chipSel]}
                  >
                    <PixelText variant="caption" style={[styles.chipText, sel && styles.chipTextSel]}>
                      {t(`onboarding.${opt.i18nKey}`)}
                    </PixelText>
                  </Pressable>
                );
              })}
            </View>
          </View>

          <View style={styles.field}>
            <PixelText variant="caption" style={styles.label}>{t('onboarding.referralCodeLabel')}</PixelText>
            <PixelText variant="caption" style={styles.subLabel}>{t('onboarding.referralCodeHint')}</PixelText>
            <TextInput
              value={referralCode}
              onChangeText={(text) => setReferralCode(text.toUpperCase())}
              placeholder="M123ABC"
              placeholderTextColor="#00000055"
              autoCapitalize="characters"
              autoCorrect={false}
              style={styles.input}
              maxLength={16}
            />
          </View>

          <Pressable
            onPress={submit}
            disabled={!canSubmit || saving}
            style={[styles.cta, (!canSubmit || saving) && { opacity: 0.4 }]}
          >
            <PixelText variant="title" style={styles.ctaText}>
              {saving ? t('onboarding.submitBusy') : t('onboarding.finish')}
            </PixelText>
          </Pressable>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: M.bg },
  body: { padding: 24, gap: 22, paddingBottom: 40 },
  header: { gap: 6 },
  kicker: { color: M.accent, letterSpacing: 2, fontSize: 10 },
  title: { color: M.ink, letterSpacing: 3 },
  field: { gap: 8 },
  label: { color: M.ink, letterSpacing: 1, fontSize: 12 },
  subLabel: { color: M.inkHalf, fontSize: 10, lineHeight: 14 },
  input: {
    borderWidth: BORDER,
    borderColor: M.ink,
    backgroundColor: M.paper,
    fontFamily: 'monospace',
    fontSize: 14,
    color: M.ink,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 4 },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderWidth: BORDER,
    borderColor: M.ink,
    backgroundColor: M.paper,
  },
  chipSel: { backgroundColor: M.accent, borderColor: M.ink },
  chipText: { color: M.ink, fontSize: 12, letterSpacing: 1 },
  chipTextSel: { color: M.paper },
  cta: {
    marginTop: 12,
    borderWidth: BORDER,
    borderColor: M.ink,
    backgroundColor: M.accent,
    paddingVertical: 14,
    alignItems: 'center',
  },
  ctaText: { color: M.paper, letterSpacing: 3 },
});
