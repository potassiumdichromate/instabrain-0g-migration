import AsyncStorage from '@react-native-async-storage/async-storage';
import { Canvas } from '@shopify/react-native-skia';
import { useRouter } from 'expo-router';
import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Image, Pressable, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { NotificationPrimingSheet } from '@/components/NotificationPrimingSheet';
import { PixelText } from '@/components/ui/PixelText';
import {
  AVATAR_SPRITE_HEIGHT,
  AVATAR_SPRITE_WIDTH,
  MirrorAvatar,
} from '@/components/stage/MirrorAvatar';
import { BORDER, M } from '@/constants/theme';
import { SERIN_CHARACTER } from '@/lib/character/types';
import { reconcileSchedule } from '@/lib/notifications/schedule';
import { loadPreferences } from '@/lib/storage/preferences';
import { useOnboardingAudio } from '@/lib/useOnboardingAudio';

// One-shot key — only show the priming sheet on the user's first
// aha experience. After accept/decline they shouldn't see it again.
const PRIMING_SEEN_KEY = 'mirror.notifications.primingSeen';

type Side = 'before' | 'after';

const AHA_AUDIO: Record<string, { before: number; after: number }> = {
  'zh-TW': {
    before: require('@/assets/sounds/onboarding/zh/aha_interview_before.mp3'),
    after:  require('@/assets/sounds/onboarding/zh/aha_interview_after.mp3'),
  },
  en: {
    before: require('@/assets/sounds/onboarding/en/aha_interview_before.mp3'),
    after:  require('@/assets/sounds/onboarding/en/aha_interview_after.mp3'),
  },
};

const MIC_ICON = require('@/assets/images/mic.png');

const AVATAR_SCALE = 0.95; // make Mirror avatar larger now that frames are gone
const AVATAR_BOX_W = AVATAR_SPRITE_WIDTH * AVATAR_SCALE;
const AVATAR_BOX_H = AVATAR_SPRITE_HEIGHT * AVATAR_SCALE;

const MIC_ART = 140;

export default function AhaScreen() {
  const router = useRouter();
  const { t, i18n } = useTranslation();
  const { playing, playAsset, stop } = useOnboardingAudio();
  const [phase, setPhase] = useState<'loading' | 'demo'>('loading');
  const [playingSide, setPlayingSide] = useState<Side | null>(null);
  const [primingVisible, setPrimingVisible] = useState(false);
  const locale = i18n.language.startsWith('en') ? 'en' : 'zh-TW';
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const primingTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => {
    timerRef.current = setTimeout(() => setPhase('demo'), 1600);
    return () => {
      clearTimeout(timerRef.current);
      clearTimeout(primingTimerRef.current);
      void stop();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Schedule the priming sheet 2s after the cloned-voice "after" track
  // finishes playing — that's the aha emotional peak. One-shot per user
  // via AsyncStorage. Called from playSide's onEnded callback.
  const maybeScheduleAfterPriming = (endedSide: Side) => {
    if (endedSide !== 'after') return;
    AsyncStorage.getItem(PRIMING_SEEN_KEY).then((seen) => {
      if (seen) return;
      primingTimerRef.current = setTimeout(() => setPrimingVisible(true), 2000);
    }).catch(() => {});
  };

  const handlePrimingClose = (granted: boolean) => {
    setPrimingVisible(false);
    void AsyncStorage.setItem(PRIMING_SEEN_KEY, '1').catch(() => {});
    // First-time schedule install: once permission lands (or is provisional),
    // pickle the journal-daily reminder using the default prefs.
    if (granted) {
      void loadPreferences().then((p) => reconcileSchedule(p.notifications)).catch(() => {});
    }
  };

  const playSide = async (side: Side) => {
    if (playing && playingSide === side) {
      await stop();
      setPlayingSide(null);
      return;
    }
    if (playing) await stop();
    const audio = AHA_AUDIO[locale];
    if (!audio) return;
    setPlayingSide(side);
    await playAsset(audio[side], () => {
      setPlayingSide(null);
      maybeScheduleAfterPriming(side);
    });
  };

  const finish = async () => {
    await stop();
    router.replace('/(tabs)' as never);
  };

  if (phase === 'loading') {
    return (
      <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
        <View style={styles.loading}>
          <ActivityIndicator color={M.accent} size="large" />
          <PixelText variant="title" style={styles.loadingTitle}>{t('onboarding.ahaLoading')}</PixelText>
          <PixelText variant="caption" style={styles.loadingSub}>{t('onboarding.ahaLoadingSub')}</PixelText>
        </View>
      </SafeAreaView>
    );
  }

  const isBeforePlaying = playingSide === 'before';
  const isAfterPlaying = playingSide === 'after';

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <View style={styles.body}>
        <View style={styles.head}>
          <PixelText variant="title" style={styles.title}>
            {t('onboarding.ahaTitle')}
          </PixelText>
          <PixelText variant="caption" style={styles.sub}>{t('onboarding.ahaSub')}</PixelText>
        </View>

        {/* Row 1 — raw take. Mic on the left, pill+play on the right. */}
        <View style={[styles.row, styles.rowBefore]}>
          <View style={styles.artLeft}>
            <Image source={MIC_ICON} style={styles.micImg} resizeMode="contain" />
            <View style={[styles.label, styles.labelBefore]}>
              <PixelText variant="caption" style={styles.labelText}>
                {t('onboarding.ahaBeforeLabel')}
              </PixelText>
            </View>
          </View>

          <View style={styles.copyRight}>
            <PixelText variant="caption" style={styles.speaker}>
              {t('onboarding.ahaSpeakerBefore')}
            </PixelText>
            <PixelText
              variant="caption"
              style={styles.transcript}
              numberOfLines={5}
            >
              {t('onboarding.aha_interview_before')}
            </PixelText>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('onboarding.ahaPlayBefore') as string}
              onPress={() => playSide('before')}
              style={styles.pillRow}
              hitSlop={6}
            >
              <View style={styles.pillBefore}>
                <PixelText variant="caption" style={styles.pillText}>
                  {t('onboarding.ahaPlayBefore')}
                </PixelText>
              </View>
              <View style={styles.playIcon}>
                <PixelText variant="caption" style={styles.playIconText}>
                  {isBeforePlaying ? '■' : '▶'}
                </PixelText>
              </View>
            </Pressable>
          </View>
        </View>

        {/* Row 2 — Mirror take. Pill+play on the left, avatar on the right. */}
        <View style={[styles.row, styles.rowAfter]}>
          <View style={styles.copyLeft}>
            <PixelText variant="caption" style={[styles.speaker, styles.speakerAfter]}>
              {t('onboarding.ahaSpeakerAfter')}
            </PixelText>
            <PixelText
              variant="caption"
              style={[styles.transcript, styles.transcriptAfter]}
              numberOfLines={5}
            >
              {t('onboarding.aha_interview_after')}
            </PixelText>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('onboarding.ahaPlayAfter') as string}
              onPress={() => playSide('after')}
              style={styles.pillRow}
              hitSlop={6}
            >
              <View style={[styles.playIcon, styles.playIconAfter]}>
                <PixelText variant="caption" style={[styles.playIconText, styles.playIconTextAfter]}>
                  {isAfterPlaying ? '■' : '▶'}
                </PixelText>
              </View>
              <View style={styles.pillAfter}>
                <PixelText variant="caption" style={[styles.pillText, styles.pillTextAfter]}>
                  {t('onboarding.ahaPlayAfter')}
                </PixelText>
              </View>
            </Pressable>
          </View>

          <View style={styles.artRight}>
            <Canvas style={{ width: AVATAR_BOX_W, height: AVATAR_BOX_H }}>
              <MirrorAvatar
                state={isAfterPlaying ? 'speaking' : 'idle'}
                x={0}
                y={0}
                character={SERIN_CHARACTER}
              />
            </Canvas>
            <View style={[styles.label, styles.labelAfter]}>
              <PixelText variant="caption" style={styles.labelText}>
                {t('onboarding.ahaAfterLabel')}
              </PixelText>
            </View>
          </View>
        </View>

        <View style={styles.actions}>
          <Pressable onPress={finish} style={styles.cta}>
            <PixelText variant="title" style={styles.ctaText}>{t('onboarding.ahaCta')}</PixelText>
          </Pressable>
          <Pressable onPress={finish} hitSlop={12}>
            <PixelText variant="caption" style={styles.skip}>{t('onboarding.ahaSkip')}</PixelText>
          </Pressable>
        </View>
      </View>
      <NotificationPrimingSheet visible={primingVisible} onClose={handlePrimingClose} />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: M.bg },
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 20, paddingHorizontal: 40 },
  loadingTitle: { color: M.ink, letterSpacing: 2, textAlign: 'center' },
  loadingSub: { color: M.inkHalf, textAlign: 'center', lineHeight: 20 },

  body: { flex: 1, paddingHorizontal: 20, paddingVertical: 24, gap: 20, justifyContent: 'space-between' },
  head: { gap: 8 },
  title: { color: M.ink, letterSpacing: 2, fontSize: 28, lineHeight: 36 },
  sub: { color: M.inkHalf, fontSize: 12, lineHeight: 18 },

  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  rowBefore: { marginLeft: -4 },     // slight left bleed → asymmetric
  rowAfter: { marginRight: -4, marginLeft: 8 }, // mirrored offset

  // Art column (mic or avatar) + orange pill label below it.
  artLeft: {
    width: MIC_ART,
    alignItems: 'center',
    gap: 8,
  },
  artRight: {
    width: AVATAR_BOX_W + 12,
    alignItems: 'center',
    gap: 8,
  },
  micImg: { width: MIC_ART, height: MIC_ART },

  label: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    backgroundColor: M.accent,
    borderRadius: 999,
  },
  labelBefore: {},
  labelAfter: {},
  labelText: { color: M.paper, fontSize: 11, letterSpacing: 2 },

  // Copy column (speaker + transcript + play pill).
  copyRight: { flex: 1, gap: 6 },
  copyLeft: { flex: 1, gap: 6 },

  speaker: { color: M.ink, fontSize: 13, letterSpacing: 1, fontWeight: '600' },
  speakerAfter: { color: M.accent },
  transcript: { color: M.inkHalf, fontSize: 11, lineHeight: 17 },
  transcriptAfter: { color: M.ink },

  pillRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 4 },
  pillBefore: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    backgroundColor: M.paper,
    borderRadius: 999,
    borderWidth: BORDER,
    borderColor: M.inkHalf,
  },
  pillAfter: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    backgroundColor: M.paper,
    borderRadius: 999,
    borderWidth: BORDER,
    borderColor: M.accent,
  },
  pillText: { color: M.ink, fontSize: 11, letterSpacing: 1 },
  pillTextAfter: { color: M.accent },

  playIcon: {
    width: 32,
    height: 32,
    borderRadius: 16,
    borderWidth: BORDER,
    borderColor: M.ink,
    backgroundColor: M.paper,
    alignItems: 'center',
    justifyContent: 'center',
  },
  playIconAfter: { borderColor: M.accent, backgroundColor: M.accent },
  playIconText: { color: M.ink, fontSize: 12 },
  playIconTextAfter: { color: M.paper },

  actions: { gap: 12, alignItems: 'center' },
  cta: {
    width: '100%',
    borderWidth: BORDER,
    borderColor: M.ink,
    backgroundColor: M.accent,
    paddingVertical: 16,
    alignItems: 'center',
  },
  ctaText: { color: M.paper, letterSpacing: 3 },
  skip: { color: M.inkHalf, letterSpacing: 1, textDecorationLine: 'underline' },
});
