import { Audio } from 'expo-av';
import { useRouter } from 'expo-router';
import React, { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Image, Pressable, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { PixelText } from '@/components/ui/PixelText';
import { BORDER, M } from '@/constants/theme';
import { useOnboardingAudio } from '@/lib/useOnboardingAudio';

const NARRATION: Record<string, number | null> = {
  'zh-TW': require('@/assets/sounds/onboarding/zh/s4_mic.mp3'),
  en: require('@/assets/sounds/onboarding/en/s4_mic.mp3'),
};

const MIC_3D = require('@/assets/images/mic_3d.png');

export default function MicPrimeScreen() {
  const router = useRouter();
  const { t, i18n } = useTranslation();
  const { playAsset, stop } = useOnboardingAudio();
  const locale = i18n.language.startsWith('en') ? 'en' : 'zh-TW';

  useEffect(() => {
    const asset = NARRATION[locale];
    if (asset) void playAsset(asset);
    return () => { void stop(); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const enable = async () => {
    await stop();
    await Audio.requestPermissionsAsync();
    router.push('/onboarding/aha' as never);
  };

  const skip = async () => {
    await stop();
    router.push('/onboarding/aha' as never);
  };

  const BULLETS = ['micBullet1', 'micBullet2'] as const;

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <View style={styles.body}>
        <View style={styles.heading}>
          <PixelText variant="title" style={styles.kicker}>✦ STEP 4 / 4</PixelText>
          <PixelText variant="title" style={styles.title}>{t('onboarding.micTitle')}</PixelText>
          <PixelText variant="caption" style={styles.sub}>{t('onboarding.micSub')}</PixelText>
        </View>

        {/* Big centered mic hero (transparent PNG) */}
        <View style={styles.heroArt}>
          <Image source={MIC_3D} style={styles.heroImg} resizeMode="contain" />
          <View style={styles.heroBadge}>
            <PixelText variant="caption" style={styles.heroBadgeText}>REC</PixelText>
            <View style={styles.heroBadgeDot} />
          </View>
        </View>

        <View style={styles.bullets}>
          {BULLETS.map((key, i) => (
            <View key={key} style={styles.bulletRow}>
              <View style={styles.bulletNum}>
                <PixelText variant="caption" style={styles.bulletNumText}>{`0${i + 1}`}</PixelText>
              </View>
              <PixelText variant="caption" style={styles.bulletText}>{t(`onboarding.${key}`)}</PixelText>
            </View>
          ))}
        </View>

        <View style={styles.actions}>
          <Pressable onPress={enable} style={styles.cta}>
            <PixelText variant="title" style={styles.ctaText}>{t('onboarding.micCta')}</PixelText>
          </Pressable>
          <Pressable onPress={skip} hitSlop={12}>
            <PixelText variant="caption" style={styles.skip}>{t('onboarding.micSkip')}</PixelText>
          </Pressable>
        </View>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: M.bg },
  body: { flex: 1, paddingHorizontal: 24, paddingVertical: 32, justifyContent: 'space-between' },

  heading: { gap: 10 },
  kicker: { color: M.accent, fontSize: 11, letterSpacing: 3 },
  title: { color: M.ink, letterSpacing: 2, fontSize: 22 },
  sub: { color: M.inkHalf, lineHeight: 20, fontSize: 13 },

  heroArt: {
    alignSelf: 'center',
    width: 260,
    height: 260,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  heroImg: { width: '100%', height: '100%' },
  heroBadge: {
    position: 'absolute',
    top: 16,
    right: 6,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 8,
    paddingVertical: 4,
    backgroundColor: M.accent,
  },
  heroBadgeText: { color: M.paper, fontSize: 10, letterSpacing: 2 },
  heroBadgeDot: { width: 7, height: 7, backgroundColor: M.paper, borderRadius: 3.5 },

  bullets: { gap: 14, paddingHorizontal: 4 },
  bulletRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  bulletNum: {
    width: 30,
    height: 24,
    borderWidth: BORDER,
    borderColor: M.ink,
    backgroundColor: M.paper,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
  },
  bulletNumText: { color: M.ink, fontSize: 11, letterSpacing: 1 },
  bulletText: { flex: 1, color: M.ink, fontSize: 13, lineHeight: 20 },

  actions: { gap: 14, alignItems: 'center' },
  cta: {
    width: '100%',
    borderWidth: BORDER,
    borderColor: M.ink,
    backgroundColor: M.accent,
    paddingVertical: 16,
    alignItems: 'center',
  },
  ctaText: { color: M.paper, letterSpacing: 4 },
  skip: { color: M.inkHalf, letterSpacing: 1, textDecorationLine: 'underline' },
});
