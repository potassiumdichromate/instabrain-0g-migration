/**
 * Two-mode calibration UI:
 *
 *   1. CalibrationTopicPicker — full-screen overlay shown ONLY at the
 *      pick-topic phase. Sits above the entire stage so the avatar isn't
 *      visible (no point — user hasn't started). Grid of 6 chips + skip.
 *
 *   2. CalibrationStrip — thin in-stage strip used for every other phase
 *      (asking / speaking / awaiting / processing / finalizing / error).
 *      Just a kicker + progress dots, no card padding, so it doesn't
 *      compress the Mirror avatar.
 */

import React, { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Animated, Pressable, StyleSheet, View } from 'react-native';

import { PixelText } from '@/components/ui/PixelText';
import { BORDER, M } from '@/constants/theme';

type Phase =
  | 'pick-topic'
  | 'asking'
  | 'speaking'
  | 'awaiting-user'
  | 'processing'
  | 'finalizing'
  | 'done'
  | 'error';

// ─── Topic picker — full overlay ────────────────────────────────────────────

export function CalibrationTopicPicker({
  topics,
  onPick,
  onSkip,
}: {
  topics: string[];
  onPick: (t: string) => void;
  onSkip: () => void;
}) {
  const { t } = useTranslation();
  return (
    <View style={pickerStyles.scrim}>
      <View style={pickerStyles.card}>
        <PixelText variant="caption" style={pickerStyles.kicker}>
          {t('calibration.pickerKicker')}
        </PixelText>
        <PixelText variant="title" style={pickerStyles.title}>
          {t('calibration.pickerTitle')}
        </PixelText>
        <PixelText variant="caption" style={pickerStyles.sub}>
          {t('calibration.pickerSub')}
        </PixelText>

        <View style={pickerStyles.grid}>
          {topics.map((topic) => (
            <Pressable
              key={topic}
              onPress={() => onPick(topic)}
              style={({ pressed }) => [
                pickerStyles.chip,
                pressed && pickerStyles.chipPressed,
              ]}
            >
              <PixelText variant="caption" style={pickerStyles.chipText} numberOfLines={2}>
                {topic}
              </PixelText>
            </Pressable>
          ))}
        </View>

        <Pressable onPress={onSkip} style={pickerStyles.skip}>
          <PixelText variant="caption" style={pickerStyles.skipText}>
            {t('calibration.skipLater')}
          </PixelText>
        </Pressable>
      </View>
    </View>
  );
}

const pickerStyles = StyleSheet.create({
  scrim: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: '#0008',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 16,
    zIndex: 10,
  },
  card: {
    width: '100%',
    maxWidth: 360,
    backgroundColor: M.paper,
    borderWidth: BORDER,
    borderColor: M.ink,
    padding: 16,
    gap: 10,
  },
  kicker: { color: M.accent, letterSpacing: 3, fontSize: 10 },
  title: { color: M.ink, letterSpacing: 2 },
  sub: { color: M.inkHalf, fontSize: 10, lineHeight: 14 },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    marginTop: 6,
  },
  chip: {
    width: '50%',
    padding: 4,
  },
  chipPressed: { opacity: 0.65 },
  chipText: {
    color: M.ink,
    fontSize: 11,
    letterSpacing: 1,
    textAlign: 'center',
    paddingHorizontal: 10,
    paddingVertical: 12,
    borderWidth: BORDER,
    borderColor: M.ink,
    backgroundColor: M.bg,
  },
  skip: {
    alignSelf: 'flex-end',
    marginTop: 4,
  },
  skipText: {
    color: M.inkHalf,
    fontSize: 10,
    letterSpacing: 1,
  },
});

// ─── In-stage strip — thin status row ────────────────────────────────────────

export function CalibrationStrip({
  phase,
  roundIdx,
  totalRounds,
  topic,
  bubbleText,
  audioPlaying,
  errorDetail,
  questionText,
}: {
  phase: Exclude<Phase, 'pick-topic' | 'done'>;
  roundIdx: number;
  totalRounds: number;
  topic: string | null;
  /** Live caption from useStreamingSpeak. When present + phase==='speaking',
   *  rendered as a subtitle row so users who can't hear still know what
   *  Mirror is saying (also doubles as a "yes, audio IS playing" signal). */
  bubbleText?: string | null;
  /** True when expo-av reports the TTS clip is actually playing. Drives the
   *  speaker-waves animation. */
  audioPlaying?: boolean;
  /** When phase==='error', the specific error message to surface below the
   *  main strip row so the user knows WHY calibration failed. */
  errorDetail?: string;
  /** The full question text Mirror just asked. Shown persistently during
   *  awaiting-user phase so the user doesn't forget what was asked after
   *  audio stops playing. */
  questionText?: string | null;
}) {
  const { t } = useTranslation();
  const showSpinner = phase === 'asking' || phase === 'processing' || phase === 'finalizing';
  const isError = phase === 'error';
  const round = `${Math.min(roundIdx + 1, totalRounds)}/${totalRounds}`;
  const showSubtitle = phase === 'speaking' && (audioPlaying || !!bubbleText);
  // First-round only: gentle reminder in case the user didn't hear anything
  // (silent ringer override is on, but they may still have volume slider at 0).
  const showVolumeHint = phase === 'speaking' && roundIdx === 0;

  const showQuestionReminder = phase === 'awaiting-user' && !!questionText;

  const label = (() => {
    switch (phase) {
      case 'asking':        return t('calibration.stripAsking', { round });
      case 'speaking':      return t('calibration.stripSpeaking', { round, topic: topic ?? '' });
      case 'awaiting-user': return t('calibration.stripAwaiting', { round });
      case 'processing':    return t('calibration.stripProcessing');
      case 'finalizing':    return t('calibration.stripFinalizing');
      case 'error':         return t('calibration.stripError');
    }
  })();

  return (
    <View style={stripStyles.wrap}>
      <View style={[stripStyles.row, isError && { borderColor: '#C00' }]}>
        <View style={stripStyles.dots}>
          {Array.from({ length: totalRounds }).map((_, i) => (
            <View
              key={i}
              style={[
                stripStyles.dot,
                i < roundIdx && { backgroundColor: M.accent },
              ]}
            />
          ))}
        </View>
        <View style={{ flex: 1 }}>
          <PixelText variant="caption" style={[stripStyles.text, isError && { color: '#900' }]} numberOfLines={1}>
            {label}
          </PixelText>
        </View>
        {showSpinner && <ActivityIndicator size="small" color={M.accent} />}
      </View>

      {showSubtitle && (
        <View style={stripStyles.subtitleRow}>
          <SpeakerWaves active={!!audioPlaying} />
          <View style={{ flex: 1 }}>
            <PixelText variant="caption" style={stripStyles.subtitleText} numberOfLines={2}>
              {bubbleText ?? t('calibration.subtitleSpeaking')}
            </PixelText>
          </View>
        </View>
      )}

      {/* Question reminder — shown when Mirror finished speaking and is
       *  waiting for the user's reply, so they can see what was asked. */}
      {showQuestionReminder && (
        <View style={stripStyles.questionReminderRow}>
          <PixelText variant="caption" style={stripStyles.questionReminderLabel}>
            {t('calibration.questionReminderLabel')}
          </PixelText>
          <PixelText variant="caption" style={stripStyles.questionReminderText} numberOfLines={4}>
            {questionText}
          </PixelText>
        </View>
      )}

      {isError && !!errorDetail && (
        <View style={stripStyles.errorDetailRow}>
          <PixelText variant="caption" style={stripStyles.errorDetailText} numberOfLines={3}>
            {errorDetail}
          </PixelText>
        </View>
      )}

      {showVolumeHint && (
        <PixelText variant="caption" style={stripStyles.volumeHint} numberOfLines={1}>
          {t('calibration.volumeHint')}
        </PixelText>
      )}
    </View>
  );
}

// Three little vertical bars that pulse staggered while audio is playing.
// Pure RN Animated (no extra deps). When `active` flips false, all bars
// settle to the dim baseline.
function SpeakerWaves({ active }: { active: boolean }) {
  const a1 = useRef(new Animated.Value(0.3)).current;
  const a2 = useRef(new Animated.Value(0.3)).current;
  const a3 = useRef(new Animated.Value(0.3)).current;

  useEffect(() => {
    if (!active) {
      a1.setValue(0.3); a2.setValue(0.3); a3.setValue(0.3);
      return;
    }
    const pulse = (val: Animated.Value, delay: number) =>
      Animated.loop(
        Animated.sequence([
          Animated.delay(delay),
          Animated.timing(val, { toValue: 1, duration: 240, useNativeDriver: true }),
          Animated.timing(val, { toValue: 0.3, duration: 240, useNativeDriver: true }),
        ]),
      );
    const loops = [pulse(a1, 0), pulse(a2, 80), pulse(a3, 160)];
    loops.forEach((l) => l.start());
    return () => loops.forEach((l) => l.stop());
  }, [active, a1, a2, a3]);

  return (
    <View style={stripStyles.waves}>
      <Animated.View style={[stripStyles.wave, { height: 6, opacity: a1 }]} />
      <Animated.View style={[stripStyles.wave, { height: 12, opacity: a2 }]} />
      <Animated.View style={[stripStyles.wave, { height: 8, opacity: a3 }]} />
    </View>
  );
}

const stripStyles = StyleSheet.create({
  wrap: { gap: 4 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginHorizontal: 16,
    marginTop: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderWidth: BORDER,
    borderColor: M.accent,
    backgroundColor: '#FFF1ED',
  },
  dots: { flexDirection: 'row', gap: 4 },
  dot: {
    width: 14,
    height: 6,
    borderWidth: BORDER,
    borderColor: M.ink,
    backgroundColor: M.paper,
  },
  text: { color: M.ink, fontSize: 11, letterSpacing: 1 },
  subtitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginHorizontal: 16,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderWidth: BORDER,
    borderColor: M.ink,
    backgroundColor: M.paper,
  },
  subtitleText: { color: M.ink, fontSize: 11, lineHeight: 15 },
  errorDetailRow: {
    marginHorizontal: 16,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderWidth: BORDER,
    borderColor: '#C00',
    backgroundColor: '#FFF0F0',
  },
  errorDetailText: {
    color: '#900',
    fontSize: 10,
    lineHeight: 14,
    letterSpacing: 0.5,
  },
  volumeHint: {
    color: M.inkHalf,
    fontSize: 10,
    letterSpacing: 1,
    marginHorizontal: 16,
    textAlign: 'center',
  },
  questionReminderRow: {
    marginHorizontal: 16,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderWidth: BORDER,
    borderColor: M.ink,
    backgroundColor: M.paper,
    gap: 4,
  },
  questionReminderLabel: {
    color: M.inkHalf,
    fontSize: 9,
    letterSpacing: 1.5,
  },
  questionReminderText: {
    color: M.ink,
    fontSize: 12,
    lineHeight: 17,
  },
  waves: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    width: 14,
    height: 14,
    justifyContent: 'center',
  },
  wave: {
    width: 3,
    backgroundColor: M.accent,
  },
});
