import AsyncStorage from '@react-native-async-storage/async-storage';
import { useRouter } from 'expo-router';
import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { PixelText } from '@/components/ui/PixelText';
import { ONBOARDING_GOALS, ONBOARDING_PAINS, ONBOARDING_STORAGE_KEY } from '@/constants/onboarding';
import { BORDER, M } from '@/constants/theme';

export default function GoalScreen() {
  const router = useRouter();
  const { t } = useTranslation();
  const [goalId, setGoalId] = useState<string | null>(null);
  const [pains, setPains] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  const togglePain = (id: string) => {
    setPains((prev) => prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]);
  };

  const onContinue = async () => {
    if (!goalId || saving) return;
    setSaving(true);
    try {
      await AsyncStorage.setItem(ONBOARDING_STORAGE_KEY, JSON.stringify({ goalId, pains }));
      router.push('/onboarding/your-name' as never);
    } finally {
      setSaving(false);
    }
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        <View style={styles.progress}>
          <PixelText variant="caption" style={styles.progressText}>1 / 2</PixelText>
        </View>

        <View style={styles.section}>
          <PixelText variant="title" style={styles.sectionTitle}>{t('onboarding.goalTitle')}</PixelText>
          <View style={styles.options}>
            {ONBOARDING_GOALS.map((g) => {
              const sel = goalId === g.id;
              return (
                <Pressable key={g.id} onPress={() => setGoalId(g.id)} style={[styles.option, sel && styles.optionSel]}>
                  <PixelText variant="caption" style={[styles.optionText, sel && styles.optionTextSel]}>
                    {g.emoji}  {t(`onboarding.${g.i18nKey}`)}
                  </PixelText>
                </Pressable>
              );
            })}
          </View>
        </View>

        {goalId !== null && (
          <View style={styles.section}>
            <View style={styles.divider} />
            <PixelText variant="title" style={styles.sectionTitle}>{t('onboarding.painTitle')}</PixelText>
            <PixelText variant="caption" style={styles.hint}>{t('onboarding.painHint')}</PixelText>
            <View style={styles.options}>
              {ONBOARDING_PAINS.map((p) => {
                const sel = pains.includes(p.id);
                return (
                  <Pressable key={p.id} onPress={() => togglePain(p.id)} style={[styles.option, sel && styles.optionSel]}>
                    <PixelText variant="caption" style={[styles.optionText, sel && styles.optionTextSel]}>
                      {sel ? '■' : '□'}  {t(`onboarding.${p.i18nKey}`)}
                    </PixelText>
                  </Pressable>
                );
              })}
            </View>
          </View>
        )}

        <Pressable onPress={onContinue} disabled={!goalId || saving} style={[styles.cta, !goalId && styles.ctaDisabled]}>
          <PixelText variant="title" style={styles.ctaText}>{t('onboarding.goalContinue')}</PixelText>
        </Pressable>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: M.bg },
  body: { flexGrow: 1, padding: 24, paddingBottom: 40, gap: 24 },
  progress: { alignItems: 'flex-end' },
  progressText: { color: M.inkHalf, fontSize: 11, letterSpacing: 2 },
  section: { gap: 14 },
  sectionTitle: { color: M.ink, letterSpacing: 2 },
  hint: { color: M.inkHalf, fontSize: 11, lineHeight: 16, marginTop: -6 },
  divider: { height: BORDER, backgroundColor: M.inkHalf, marginVertical: 4 },
  options: { gap: 8 },
  option: { paddingHorizontal: 14, paddingVertical: 12, borderWidth: BORDER, borderColor: M.ink, backgroundColor: M.paper },
  optionSel: { backgroundColor: M.accent },
  optionText: { color: M.ink, fontSize: 13, letterSpacing: 0.5 },
  optionTextSel: { color: M.paper },
  cta: { marginTop: 'auto', borderWidth: BORDER, borderColor: M.ink, backgroundColor: M.accent, paddingVertical: 16, alignItems: 'center' },
  ctaDisabled: { opacity: 0.3 },
  ctaText: { color: M.paper, letterSpacing: 4 },
});
