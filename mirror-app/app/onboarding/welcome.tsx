import * as WebBrowser from 'expo-web-browser';
import { useRouter } from 'expo-router';
import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { PixelText } from '@/components/ui/PixelText';
import { BORDER, M } from '@/constants/theme';
import { setLocale, type SupportedLocale } from '@/lib/i18n';
import { useOnboardingAudio } from '@/lib/useOnboardingAudio';
import { supabase } from '@/lib/supabase';

const PRIVACY_URL = 'https://rick-ray-wldd.github.io/mirror-legal/privacy';

const NARRATION: Record<string, number | null> = {
  'zh-TW': require('@/assets/sounds/onboarding/zh/s1_welcome.mp3'),
  en: require('@/assets/sounds/onboarding/en/s1_welcome.mp3'),
};

export default function WelcomeScreen() {
  const router = useRouter();
  const { t, i18n } = useTranslation();
  const [switching, setSwitching] = useState(false);
  const { playAsset, stop } = useOnboardingAudio();
  const currentLang = (i18n.language.startsWith('en') ? 'en' : 'zh-TW') as SupportedLocale;

  useEffect(() => {
    const asset = NARRATION[currentLang];
    if (asset) void playAsset(asset);
    return () => { void stop(); };
  // Only play on mount, not on lang switch
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const choose = async (lng: SupportedLocale) => {
    if (lng === currentLang || switching) return;
    setSwitching(true);
    try {
      await setLocale(lng);
      supabase.auth.updateUser({ data: { preferred_locale: lng } }).catch(() => {});
    } finally {
      setSwitching(false);
    }
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <ScrollView contentContainerStyle={styles.body} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
        <View style={styles.langRow}>
          {(['zh-TW', 'en'] as SupportedLocale[]).map((lng) => (
            <Pressable
              key={lng}
              onPress={() => choose(lng)}
              disabled={switching}
              style={[styles.langBtn, currentLang === lng && styles.langBtnActive]}
            >
              <PixelText variant="caption" style={[styles.langBtnText, currentLang === lng && styles.langBtnTextActive]}>
                {lng === 'zh-TW' ? '繁中' : 'English'}
              </PixelText>
            </Pressable>
          ))}
        </View>

        <View style={styles.hero}>
          <PixelText variant="title" style={styles.brand}>MIRROR</PixelText>
          <PixelText variant="title" style={styles.headline}>{t('onboarding.v2Headline')}</PixelText>
          <PixelText variant="caption" style={styles.sub}>{t('onboarding.v2Sub')}</PixelText>
        </View>

        <View style={styles.steps}>
          {(['v2Step1', 'v2Step2', 'v2Step3'] as const).map((key, i) => (
            <View key={key} style={styles.stepRow}>
              <View style={styles.stepNum}>
                <PixelText variant="caption" style={styles.stepNumText}>{i + 1}</PixelText>
              </View>
              <PixelText variant="caption" style={styles.stepText}>{t(`onboarding.${key}`)}</PixelText>
            </View>
          ))}
        </View>

        <View style={styles.privacyBox}>
          <PixelText variant="caption" style={styles.privacyBody}>{t('onboarding.privacyBody')}</PixelText>
          <Pressable onPress={() => WebBrowser.openBrowserAsync(PRIVACY_URL)} hitSlop={8}>
            <PixelText variant="caption" style={styles.privacyLink}>{t('onboarding.privacyLink')}</PixelText>
          </Pressable>
        </View>

        <Pressable onPress={() => router.push('/onboarding/goal' as never)} style={styles.cta}>
          <PixelText variant="title" style={styles.ctaText}>{t('onboarding.cta')}</PixelText>
        </Pressable>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: M.bg },
  body: { flexGrow: 1, paddingHorizontal: 28, paddingTop: 24, paddingBottom: 40, gap: 28 },
  langRow: { flexDirection: 'row', gap: 8 },
  langBtn: { flex: 1, paddingVertical: 10, borderWidth: BORDER, borderColor: M.ink, backgroundColor: M.paper, alignItems: 'center' },
  langBtnActive: { backgroundColor: M.accent },
  langBtnText: { color: M.ink, fontSize: 12, letterSpacing: 2 },
  langBtnTextActive: { color: M.paper },
  hero: { gap: 10, alignItems: 'flex-start' },
  brand: { color: M.inkHalf, letterSpacing: 6, fontSize: 13 },
  headline: { color: M.ink, letterSpacing: 2, lineHeight: 32 },
  sub: { color: M.accent, letterSpacing: 1 },
  steps: { gap: 14 },
  stepRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  stepNum: { width: 22, height: 22, borderWidth: BORDER, borderColor: M.ink, backgroundColor: M.ink, alignItems: 'center', justifyContent: 'center' },
  stepNumText: { color: M.paper, fontSize: 11, fontWeight: '700' },
  stepText: { flex: 1, color: M.ink, fontSize: 13, lineHeight: 20 },
  privacyBox: { borderWidth: BORDER, borderColor: M.inkHalf, backgroundColor: M.paper, padding: 14, gap: 8 },
  privacyBody: { color: M.ink, fontSize: 11, lineHeight: 17 },
  privacyLink: { color: M.accent, fontSize: 11, letterSpacing: 1, textDecorationLine: 'underline' },
  cta: { marginTop: 'auto', borderWidth: BORDER, borderColor: M.ink, backgroundColor: M.accent, paddingVertical: 16, alignItems: 'center' },
  ctaText: { color: M.paper, letterSpacing: 4 },
});
