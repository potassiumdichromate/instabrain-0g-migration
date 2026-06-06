/**
 * Profile Survey — optional demographic questionnaire post-onboarding.
 * Awards 50 credits on first completion. Accessible from Studio.
 * Data saved to users table; same columns as the old about-you onboarding step.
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
import {
  AGE_RANGES,
  GENDERS,
  NATIONALITIES,
  OCCUPATIONS,
  REFERRAL_SOURCES,
  type OptionDef,
} from '@/constants/onboarding';
import { BORDER, M } from '@/constants/theme';
import { authedFetch } from '@/lib/api';

type SectionKey = 'ageRange' | 'gender' | 'nationality' | 'occupation' | 'referralSource';

export default function ProfileSurveyScreen() {
  const router = useRouter();
  const { t } = useTranslation();
  const [picked, setPicked] = useState<Record<SectionKey, string | null>>({
    ageRange: null,
    gender: null,
    nationality: null,
    occupation: null,
    referralSource: null,
  });
  const [nationalityOther, setNationalityOther] = useState('');
  const [saving, setSaving] = useState(false);
  const [alreadyDone, setAlreadyDone] = useState(false);
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    authedFetch<{ submitted: boolean }>({ path: '/api/account/profile-survey', method: 'GET' })
      .then(({ data }) => { if (data.submitted) setAlreadyDone(true); })
      .catch(() => {})
      .finally(() => setChecking(false));
  }, []);

  const allAnswered = (Object.values(picked) as (string | null)[]).every((v) => v !== null);
  const select = (key: SectionKey, id: string) => setPicked((p) => ({ ...p, [key]: id }));

  const submit = async () => {
    if (!allAnswered || saving) return;
    setSaving(true);
    try {
      const { data } = await authedFetch<{ creditsAwarded: number; alreadySubmitted: boolean }>({
        path: '/api/account/profile-survey',
        body: {
          ageRange: picked.ageRange,
          gender: picked.gender,
          nationality: picked.nationality,
          nationalityOther: nationalityOther.trim() || null,
          occupation: picked.occupation,
          referralSource: picked.referralSource,
        },
      });
      if (data.alreadySubmitted) {
        Alert.alert(t('profileSurvey.alreadyDoneTitle'), t('profileSurvey.alreadyDoneBody'));
      } else {
        Alert.alert(
          t('profileSurvey.doneTitle'),
          t('profileSurvey.doneBody', { credits: data.creditsAwarded }),
          [{ text: 'OK', onPress: () => router.back() }],
        );
      }
    } catch (e) {
      Alert.alert(t('onboarding.saveFail'), (e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  if (checking) return null;

  if (alreadyDone) {
    return (
      <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
        <View style={styles.doneWrap}>
          <PixelText variant="title" style={styles.doneIcon}>✓</PixelText>
          <PixelText variant="body" style={styles.doneText}>{t('profileSurvey.alreadyDoneBody')}</PixelText>
          <Pressable onPress={() => router.back()} style={styles.backBtn}>
            <PixelText variant="caption" style={styles.backBtnText}>{t('common.back')}</PixelText>
          </Pressable>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
          <View style={styles.header}>
            <PixelText variant="caption" style={styles.kicker}>{t('profileSurvey.kicker')}</PixelText>
            <PixelText variant="title" style={styles.title}>{t('profileSurvey.title')}</PixelText>
            <PixelText variant="caption" style={styles.sub}>{t('profileSurvey.sub')}</PixelText>
            <View style={styles.rewardBadge}>
              <PixelText variant="caption" style={styles.rewardText}>{t('profileSurvey.reward')}</PixelText>
            </View>
          </View>

          <Section
            label={t('onboarding.ageLabel')}
            options={AGE_RANGES}
            selected={picked.ageRange}
            onSelect={(id) => select('ageRange', id)}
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
            selected={picked.referralSource}
            onSelect={(id) => select('referralSource', id)}
            t={t}
          />

          <Pressable
            onPress={submit}
            disabled={!allAnswered || saving}
            style={[styles.cta, (!allAnswered || saving) && { opacity: 0.4 }]}
          >
            <PixelText variant="title" style={styles.ctaText}>
              {saving ? t('onboarding.submitBusy') : t('profileSurvey.submit')}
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
              style={[styles.chip, sel && styles.chipSel, isUndisclosed && !sel && styles.chipMuted]}
            >
              <PixelText
                variant="caption"
                style={[styles.chipText, sel && styles.chipTextSel, isUndisclosed && !sel && styles.chipTextMuted]}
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
  header: { gap: 8 },
  kicker: { color: M.accent, letterSpacing: 2, fontSize: 10 },
  title: { color: M.ink, letterSpacing: 3 },
  sub: { color: M.inkHalf, fontSize: 10, lineHeight: 14 },
  rewardBadge: {
    alignSelf: 'flex-start',
    backgroundColor: M.accent,
    paddingHorizontal: 10,
    paddingVertical: 5,
    marginTop: 2,
  },
  rewardText: { color: M.paper, fontSize: 11, letterSpacing: 1 },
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
  doneWrap: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 16, padding: 32 },
  doneIcon: { color: M.accent, fontSize: 48 },
  doneText: { color: M.ink, textAlign: 'center' },
  backBtn: {
    borderWidth: BORDER,
    borderColor: M.ink,
    paddingHorizontal: 20,
    paddingVertical: 10,
    marginTop: 8,
  },
  backBtnText: { color: M.ink, letterSpacing: 2 },
});
