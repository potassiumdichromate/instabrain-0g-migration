/**
 * Onboarding step 2 — demographic + intent fields for user research.
 * All 5 fields required. Each has an explicit "Prefer not to say" chip so
 * the user can opt out without breaking the required-field contract
 * (we'd rather know they declined than not know whether they were asked).
 *
 * Submit flips users.onboarding_completed = true → onboarding gate releases
 * the user into /(tabs).
 */

import { useRouter } from 'expo-router';
import React, { useEffect, useMemo, useState } from 'react';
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
import {
  AGE_RANGES,
  GENDERS,
  NATIONALITIES,
  OCCUPATIONS,
  REFERRAL_SOURCES,
  type OptionDef,
} from '@/constants/onboarding';
import { BORDER, M } from '@/constants/theme';
import { acceptReferralCode, activateReferralReward } from '@/lib/referrals';
import { supabase } from '@/lib/supabase';

type SectionKey = 'age_range' | 'gender' | 'nationality' | 'occupation' | 'referral_source';

export default function AboutYouScreen() {
  const router = useRouter();
  const { t } = useTranslation();
  const [picked, setPicked] = useState<Record<SectionKey, string | null>>({
    age_range: null,
    gender: null,
    nationality: null,
    occupation: null,
    referral_source: null,
  });
  const [nationalityOther, setNationalityOther] = useState('');
  const [referralCode, setReferralCode] = useState('');
  const [saving, setSaving] = useState(false);

  // Pre-fill from existing user row in case the user re-entered onboarding.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;
      const { data } = await supabase
        .from('users')
        .select('age_range, gender, nationality, nationality_other, occupation, referral_source')
        .eq('id', user.id)
        .maybeSingle();
      if (cancelled || !data) return;
      setPicked({
        age_range: (data.age_range as string) ?? null,
        gender: (data.gender as string) ?? null,
        nationality: (data.nationality as string) ?? null,
        occupation: (data.occupation as string) ?? null,
        referral_source: (data.referral_source as string) ?? null,
      });
      if (data.nationality_other) setNationalityOther(data.nationality_other as string);
    })().catch(() => {});
    return () => { cancelled = true; };
  }, []);

  const allAnswered = useMemo(() => {
    return Object.values(picked).every((v) => v !== null);
  }, [picked]);

  const select = (key: SectionKey, id: string) => {
    setPicked((prev) => ({ ...prev, [key]: id }));
  };

  const submit = async () => {
    if (!allAnswered || saving) {
      if (!allAnswered) Alert.alert('', t('onboarding.incompleteWarning'));
      return;
    }
    setSaving(true);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Not authenticated');
      const payload: Record<string, unknown> = {
        ...picked,
        onboarding_completed: true,
        onboarding_step: 2,
      };
      // Only persist nationality_other when the user actually picked 'other'.
      if (picked.nationality === 'other' && nationalityOther.trim()) {
        payload.nationality_other = nationalityOther.trim();
      } else {
        payload.nationality_other = null;
      }
      const { error } = await supabase.from('users').update(payload).eq('id', user.id);
      if (error) throw error;
      if (referralCode.trim()) {
        try {
          await acceptReferralCode(referralCode.trim(), 'onboarding_about_you');
          await activateReferralReward('onboarding_complete');
        } catch (e) {
          console.warn('[referrals] onboarding referral failed:', (e as Error).message);
        }
      } else {
        // If the user accepted a code elsewhere before finishing onboarding,
        // this safely returns no_referral/already_rewarded when not applicable.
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
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
          <View style={styles.header}>
            <PixelText variant="caption" style={styles.kicker}>
              {t('onboarding.aboutYouKicker')}
            </PixelText>
            <PixelText variant="title" style={styles.title}>{t('onboarding.aboutYouTitle')}</PixelText>
            <PixelText variant="caption" style={styles.sub}>
              {t('onboarding.aboutYouSub')}
            </PixelText>
          </View>

          <Section
            label={t('onboarding.ageLabel')}
            options={AGE_RANGES}
            selected={picked.age_range}
            onSelect={(id) => select('age_range', id)}
            t={t}
          />

          <Section
            label={t('onboarding.genderLabel')}
            options={GENDERS}
            selected={picked.gender}
            onSelect={(id) => select('gender', id)}
            t={t}
          />

          <Section
            label={t('onboarding.nationalityLabel')}
            options={NATIONALITIES}
            selected={picked.nationality}
            onSelect={(id) => select('nationality', id)}
            t={t}
          />
          {picked.nationality === 'other' && (
            <TextInput
              value={nationalityOther}
              onChangeText={setNationalityOther}
              placeholder={t('onboarding.nationalityOtherPlaceholder')}
              placeholderTextColor="#00000055"
              style={styles.input}
              maxLength={40}
            />
          )}

          <Section
            label={t('onboarding.occupationLabel')}
            options={OCCUPATIONS}
            selected={picked.occupation}
            onSelect={(id) => select('occupation', id)}
            t={t}
          />

          <Section
            label={t('onboarding.referralLabel')}
            options={REFERRAL_SOURCES}
            selected={picked.referral_source}
            onSelect={(id) => select('referral_source', id)}
            t={t}
          />

          <View style={styles.field}>
            <PixelText variant="caption" style={styles.fieldLabel}>邀請碼（選填）</PixelText>
            <PixelText variant="caption" style={styles.sub}>
              如果朋友邀請你使用 Mirror，完成 onboarding 後你會獲得 200 credits。
            </PixelText>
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
            disabled={!allAnswered || saving}
            style={[styles.cta, (!allAnswered || saving) && { opacity: 0.4 }]}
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

interface SectionProps {
  label: string;
  options: readonly OptionDef[];
  selected: string | null;
  onSelect: (id: string) => void;
  t: (k: string) => string;
}

function Section({ label, options, selected, onSelect, t }: SectionProps) {
  return (
    <View style={styles.field}>
      <PixelText variant="caption" style={styles.fieldLabel}>{label}</PixelText>
      <View style={styles.chips}>
        {options.map((opt) => {
          const sel = selected === opt.id;
          const isUndisclosed = opt.id === 'undisclosed';
          return (
            <Pressable
              key={opt.id}
              onPress={() => onSelect(opt.id)}
              style={[
                styles.chip,
                sel && styles.chipSel,
                isUndisclosed && !sel && styles.chipMuted,
              ]}
            >
              <PixelText
                variant="caption"
                style={[
                  styles.chipText,
                  sel && styles.chipTextSel,
                  isUndisclosed && !sel && styles.chipTextMuted,
                ]}
                numberOfLines={1}
              >
                {t(`onboarding.${opt.i18nKey}`)}
              </PixelText>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: M.bg },
  body: { padding: 24, gap: 18, paddingBottom: 40 },
  header: { gap: 6 },
  kicker: { color: M.accent, letterSpacing: 2, fontSize: 10 },
  title: { color: M.ink, letterSpacing: 3 },
  sub: { color: M.inkHalf, fontSize: 10, lineHeight: 14 },
  field: { gap: 8 },
  fieldLabel: { color: M.ink, letterSpacing: 1, fontSize: 12 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 4 },
  chip: {
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderWidth: BORDER,
    borderColor: M.ink,
    backgroundColor: M.paper,
  },
  chipSel: { backgroundColor: M.accent, borderColor: M.ink },
  chipMuted: { backgroundColor: '#00000010', borderColor: M.inkHalf },
  chipText: { color: M.ink, fontSize: 11, letterSpacing: 0.5 },
  chipTextSel: { color: M.paper },
  chipTextMuted: { color: M.inkHalf },
  input: {
    borderWidth: BORDER,
    borderColor: M.ink,
    backgroundColor: M.paper,
    fontFamily: 'monospace',
    fontSize: 13,
    color: M.ink,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginTop: -8,
  },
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
