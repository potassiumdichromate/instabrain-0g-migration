import AsyncStorage from '@react-native-async-storage/async-storage';
import { useRouter } from 'expo-router';
import React, { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { PixelText } from '@/components/ui/PixelText';
import { INTERESTS } from '@/constants/calibration';
import { ONBOARDING_STORAGE_KEY } from '@/constants/onboarding';
import { BORDER, M } from '@/constants/theme';
import { acceptReferralCode, activateReferralReward } from '@/lib/referrals';
import { supabase } from '@/lib/supabase';
import { markOnboardingComplete } from '@/lib/useOnboarding';

const MAX_INTERESTS = 3;

export default function YourNameScreen() {
  const router = useRouter();
  const { t } = useTranslation();
  const [displayName, setDisplayName] = useState('');
  const [interests, setInterests] = useState<string[]>([]);
  const [referralCode, setReferralCode] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    (async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;
      const { data } = await supabase.from('users').select('display_name, interests, username, email').eq('id', user.id).maybeSingle();
      if (!data) return;
      setDisplayName((data.display_name as string) || (data.username as string) || (data.email as string)?.split('@')[0] || '');
      setInterests((data.interests as string[]) ?? []);
    })().catch(() => {});
  }, []);

  const toggleInterest = (id: string) => {
    setInterests((prev) => prev.includes(id) ? prev.filter((x) => x !== id) : prev.length < MAX_INTERESTS ? [...prev, id] : prev);
  };

  const canSubmit = useMemo(() => displayName.trim().length > 0 && interests.length > 0, [displayName, interests]);

  const submit = async () => {
    if (!canSubmit || saving) return;
    setSaving(true);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Not authenticated');

      const stored = await AsyncStorage.getItem(ONBOARDING_STORAGE_KEY);
      const { goalId, pains } = stored ? JSON.parse(stored) : { goalId: null, pains: [] };

      const { error } = await supabase.from('users').update({
        display_name: displayName.trim(),
        interests,
        primary_goal: goalId ?? 'curious',
        onboarding_completed: true,
        onboarding_step: 2,
      }).eq('id', user.id);
      if (error) throw error;

      // Eagerly update the layout gate so aha.tsx can navigate to tabs
      // without the gate intercepting (DB round-trip hasn't propagated yet).
      markOnboardingComplete();

      if (referralCode.trim()) {
        try {
          await acceptReferralCode(referralCode.trim(), 'onboarding_your_name');
          await activateReferralReward('onboarding_complete');
        } catch (e) {
          console.warn('[referrals] onboarding referral failed:', (e as Error).message);
        }
      } else {
        void activateReferralReward('onboarding_complete').catch(() => {});
      }

      router.push('/onboarding/mic-prime' as never);
    } catch (e) {
      Alert.alert(t('onboarding.saveFail'), (e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
          <View style={styles.progress}>
            <PixelText variant="caption" style={styles.progressText}>2 / 2</PixelText>
          </View>

          <View style={styles.header}>
            <PixelText variant="title" style={styles.title}>{t('onboarding.yourNameTitle')}</PixelText>
          </View>

          <View style={styles.field}>
            <PixelText variant="caption" style={styles.label}>{t('onboarding.nameLabel')}</PixelText>
            <TextInput
              value={displayName}
              onChangeText={setDisplayName}
              placeholder={t('onboarding.yourNamePlaceholder')}
              placeholderTextColor="#00000055"
              style={styles.input}
              maxLength={24}
            />
          </View>

          <View style={styles.field}>
            <PixelText variant="caption" style={styles.label}>
              {t('onboarding.interestsLabel', { max: MAX_INTERESTS, n: interests.length })}
            </PixelText>
            <PixelText variant="caption" style={styles.subLabel}>{t('onboarding.interestsHint')}</PixelText>
            <View style={styles.chips}>
              {INTERESTS.map((opt) => {
                const sel = interests.includes(opt.id);
                const disabled = !sel && interests.length >= MAX_INTERESTS;
                return (
                  <Pressable key={opt.id} onPress={() => toggleInterest(opt.id)} disabled={disabled}
                    style={[styles.chip, sel && styles.chipSel, disabled && { opacity: 0.3 }]}>
                    <PixelText variant="caption" style={[styles.chipText, sel && styles.chipTextSel]}>
                      {opt.emoji} {t(`interests.${opt.id}`, { defaultValue: opt.label })}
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
              onChangeText={(t) => setReferralCode(t.toUpperCase())}
              placeholder="M123ABC"
              placeholderTextColor="#00000055"
              autoCapitalize="characters"
              autoCorrect={false}
              style={styles.input}
              maxLength={16}
            />
          </View>

          <Pressable onPress={submit} disabled={!canSubmit || saving}
            style={[styles.cta, (!canSubmit || saving) && { opacity: 0.4 }]}>
            <PixelText variant="title" style={styles.ctaText}>
              {saving ? t('onboarding.submitBusy') : t('onboarding.yourNameCta')}
            </PixelText>
          </Pressable>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: M.bg },
  body: { padding: 24, paddingBottom: 40, gap: 20 },
  progress: { alignItems: 'flex-end' },
  progressText: { color: M.inkHalf, fontSize: 11, letterSpacing: 2 },
  header: { gap: 6 },
  title: { color: M.ink, letterSpacing: 3 },
  field: { gap: 8 },
  label: { color: M.ink, letterSpacing: 1, fontSize: 12 },
  subLabel: { color: M.inkHalf, fontSize: 10, lineHeight: 14 },
  input: { borderWidth: BORDER, borderColor: M.ink, backgroundColor: M.paper, fontFamily: 'monospace', fontSize: 14, color: M.ink, paddingHorizontal: 12, paddingVertical: 10 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 4 },
  chip: { paddingHorizontal: 12, paddingVertical: 9, borderWidth: BORDER, borderColor: M.ink, backgroundColor: M.paper },
  chipSel: { backgroundColor: M.accent },
  chipText: { color: M.ink, fontSize: 12, letterSpacing: 0.5 },
  chipTextSel: { color: M.paper },
  cta: { marginTop: 8, borderWidth: BORDER, borderColor: M.ink, backgroundColor: M.accent, paddingVertical: 16, alignItems: 'center' },
  ctaText: { color: M.paper, letterSpacing: 3 },
});
