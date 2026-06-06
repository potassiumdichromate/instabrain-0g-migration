/**
 * OnboardingTour — one-time guided intro spoken in Mirror's GUIDE voice.
 *
 * Triggers after voice calibration is complete and the welcome speech has
 * fired. Walks the user through what each scenario is for, framing chat
 * specifically as a "voice diary" that improves the model over time.
 *
 * UX shape:
 *   • Semi-transparent overlay across the bottom 40% of the screen
 *   • Mirror speaks the current step through the stable guide voice
 *   • "下一步" enabled once Mirror finishes speaking
 *   • "略過" exits at any time and stores the done flag
 *
 * Persistence: AsyncStorage flag `mirror.onboardingTour.done.${userId}`
 * — never auto-shows again for that user. Per-user (not global) so a
 * different account on the same device gets its own first run.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import { Audio } from 'expo-av';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';

import { PixelText } from '@/components/ui/PixelText';
import { BORDER, M } from '@/constants/theme';

// ─── Pre-recorded audio map ──────────────────────────────────────────────────
// Place recorded .mp3 files in assets/sounds/tour/{zh,en}/ and uncomment the
// corresponding require() lines. The app plays static audio when available,
// and falls back to live TTS when no file is present (null).
//
// Recording script: speak each tour.tour_step*_* i18n string aloud, save as
// mono MP3 @ 44.1kHz. Files: step1.mp3 … step6.mp3
const STATIC_AUDIO: Record<string, Record<string, any | null>> = {
  'zh-TW': {
    tour_step1_welcome:    require('@/assets/sounds/tour/zh/step1.mp3'),
    tour_step2_chat_diary: require('@/assets/sounds/tour/zh/step2.mp3'),
    tour_step3_interview:  require('@/assets/sounds/tour/zh/step3.mp3'),
    tour_step4_report:     require('@/assets/sounds/tour/zh/step4.mp3'),
    tour_step5_avatar_tap: require('@/assets/sounds/tour/zh/step5.mp3'),
    tour_step6_ready:      require('@/assets/sounds/tour/zh/step6.mp3'),
  },
  en: {
    tour_step1_welcome:    require('@/assets/sounds/tour/en/step1.mp3'),
    tour_step2_chat_diary: require('@/assets/sounds/tour/en/step2.mp3'),
    tour_step3_interview:  require('@/assets/sounds/tour/en/step3.mp3'),
    tour_step4_report:     require('@/assets/sounds/tour/en/step4.mp3'),
    tour_step5_avatar_tap: require('@/assets/sounds/tour/en/step5.mp3'),
    tour_step6_ready:      require('@/assets/sounds/tour/en/step6.mp3'),
  },
};

const TOUR_STEPS = [
  'tour_step1_welcome',
  'tour_step2_chat_diary',
  'tour_step3_interview',
  'tour_step4_report',
  'tour_step5_avatar_tap',
  'tour_step6_ready',
] as const;

export interface OnboardingTourProps {
  userId: string | null;
  // Suppress while user is mid-flow (calibration, mock interview)
  suppressed: boolean;
  speak: (text: string) => Promise<void> | void;
  stopSpeak: () => Promise<void> | void;
  audioStatus: 'idle' | 'loading' | 'playing' | 'paused' | 'error';
}

const flagKey = (userId: string) => `mirror.onboardingTour.done.${userId}`;

export function OnboardingTour({
  userId, suppressed, speak, stopSpeak, audioStatus,
}: OnboardingTourProps) {
  const { t, i18n } = useTranslation();
  const [shouldShow, setShouldShow] = useState(false);
  const [stepIdx, setStepIdx] = useState(0);
  const [hasFinishedSpeaking, setHasFinishedSpeaking] = useState(false);
  const [checking, setChecking] = useState(true);
  // Tracks the expo-av Sound object for static-audio playback so we can
  // stop it when the user taps Next / Skip before the clip finishes.
  const staticSoundRef = useRef<Audio.Sound | null>(null);

  // Read the persisted flag once we have a userId
  useEffect(() => {
    if (!userId) { setChecking(false); return; }
    let cancelled = false;
    AsyncStorage.getItem(flagKey(userId))
      .then((v) => { if (!cancelled) setShouldShow(v !== '1'); })
      .catch(() => { if (!cancelled) setShouldShow(true); })
      .finally(() => { if (!cancelled) setChecking(false); });
    return () => { cancelled = true; };
  }, [userId]);

  const visible = !checking && shouldShow && !suppressed && userId !== null;

  // Track when audio actually finishes — drives the "下一步" enabled state
  useEffect(() => {
    if (audioStatus === 'idle' && visible) {
      setHasFinishedSpeaking(true);
    }
  }, [audioStatus, visible]);

  // Stop any currently-playing static audio clip.
  const stopStaticSound = useCallback(async () => {
    const s = staticSoundRef.current;
    if (!s) return;
    staticSoundRef.current = null;
    try {
      await s.stopAsync();
      await s.unloadAsync();
    } catch { /* already unloaded */ }
  }, []);

  // Speak the current step: prefer a pre-recorded static asset, fall back to
  // live TTS. Static assets play via expo-av directly so they don't hit the
  // TTS API — always instant and network-free.
  const speakStep = useCallback(async (idx: number) => {
    setHasFinishedSpeaking(false);
    await stopStaticSound();

    const locale = i18n.language.startsWith('en') ? 'en' : 'zh-TW';
    const stepKey = TOUR_STEPS[idx];
    const source = STATIC_AUDIO[locale]?.[stepKey] ?? null;

    if (source !== null) {
      try {
        const { sound } = await Audio.Sound.createAsync(source);
        staticSoundRef.current = sound;
        sound.setOnPlaybackStatusUpdate((status) => {
          if (!status.isLoaded) return;
          if (status.didJustFinish) {
            staticSoundRef.current = null;
            sound.unloadAsync().catch(() => {});
            setHasFinishedSpeaking(true);
          }
        });
        await sound.playAsync();
        return; // static audio playing — skip TTS
      } catch {
        // File failed to load; fall through to TTS below.
        staticSoundRef.current = null;
      }
    }

    // TTS fallback — used when no static file is configured for this step.
    const text = t(`tour.${stepKey}`);
    void speak(text);
  }, [speak, stopStaticSound, t, i18n.language]);

  // Kick off step 1 the first time the tour becomes visible
  useEffect(() => {
    if (visible && stepIdx === 0 && !hasFinishedSpeaking && audioStatus === 'idle') {
      void speakStep(0);
    }
    // Intentionally narrow deps — only fires on initial reveal
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  const persistDone = useCallback(async () => {
    if (!userId) return;
    await AsyncStorage.setItem(flagKey(userId), '1').catch(() => {});
  }, [userId]);

  const handleSkip = useCallback(async () => {
    void stopStaticSound();
    void stopSpeak();
    await persistDone();
    setShouldShow(false);
  }, [stopSpeak, stopStaticSound, persistDone]);

  const handleNext = useCallback(() => {
    // Tap = stop current audio (static or TTS), advance immediately.
    // Slow readers let it play out; fast readers blow through without waiting.
    void stopStaticSound();
    void stopSpeak();
    if (stepIdx + 1 >= TOUR_STEPS.length) {
      void handleSkip(); // last step → done
      return;
    }
    const nextIdx = stepIdx + 1;
    setStepIdx(nextIdx);
    void speakStep(nextIdx);
  }, [stepIdx, speakStep, handleSkip, stopSpeak, stopStaticSound]);

  const stepText = useMemo(() => t(`tour.${TOUR_STEPS[stepIdx]}`), [t, stepIdx]);

  if (!visible) return null;

  const isLast = stepIdx + 1 === TOUR_STEPS.length;

  return (
    <View pointerEvents="box-none" style={styles.overlay}>
      <View style={styles.card}>
        <View style={styles.header}>
          <PixelText variant="caption" style={styles.kicker}>
            ✨ {t('tour.kicker', { current: stepIdx + 1, total: TOUR_STEPS.length })}
          </PixelText>
          <Pressable onPress={handleSkip} hitSlop={8}>
            <PixelText variant="caption" style={styles.skipText}>
              {t('tour.skip')}
            </PixelText>
          </Pressable>
        </View>

        <PixelText variant="body" style={styles.body}>
          {stepText}
        </PixelText>

        <View style={styles.actions}>
          {!hasFinishedSpeaking && audioStatus !== 'idle' && (
            <View style={styles.speakingHint}>
              <ActivityIndicator color={M.accent} size="small" />
              <PixelText variant="caption" style={styles.speakingHintText}>
                {t('tour.speaking')}
              </PixelText>
            </View>
          )}
          <Pressable
            onPress={handleNext}
            style={styles.nextBtn}
          >
            <PixelText variant="caption" style={styles.nextBtnText}>
              {isLast ? t('tour.done') : t('tour.next')}
            </PixelText>
          </Pressable>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    position: 'absolute',
    left: 0, right: 0, bottom: 0,
    paddingHorizontal: 16, paddingBottom: 16,
  },
  card: {
    backgroundColor: M.paper,
    borderWidth: BORDER, borderColor: M.ink,
    padding: 14, gap: 10,
    shadowColor: M.ink,
    shadowOffset: { width: 2, height: 2 },
    shadowOpacity: 1, shadowRadius: 0,
    elevation: 8,
  },
  header: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
  },
  kicker: { color: M.accent, letterSpacing: 1, fontSize: 11 },
  skipText: { color: M.inkHalf, fontSize: 11, letterSpacing: 1 },
  body: { color: M.ink, fontSize: 14, lineHeight: 20 },
  actions: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    marginTop: 4,
  },
  speakingHint: {
    flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1,
  },
  speakingHintText: { color: M.accent, fontSize: 11 },
  nextBtn: {
    paddingVertical: 10, paddingHorizontal: 18,
    backgroundColor: M.accent,
    alignItems: 'center', justifyContent: 'center',
  },
  nextBtnDisabled: { opacity: 0.4 },
  nextBtnText: { color: M.paper, fontSize: 12, letterSpacing: 2 },
});
