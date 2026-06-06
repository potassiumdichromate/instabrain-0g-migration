/**
 * InferenceProgress — animated progress bar + rotating stage label for any
 * LLM-backed operation that takes 2-30s (intelligent parse, resume parse,
 * draft generation, etc). LLMs don't emit real progress events, so this is
 * "perceived progress": the bar starts fast, decelerates, and caps at ~92%
 * until the caller unmounts it (= operation completed).
 *
 * Why not just an ActivityIndicator: a spinner gives the user no sense of
 * "is this 5 seconds away or 30 seconds away". The animated bar + rotating
 * stage labels (e.g. "送出中..." → "Mirror 推理中..." → "整理結果...")
 * answer that question without lying about progress data we don't have.
 */

import React, { useEffect, useRef, useState } from 'react';
import { Animated, Easing, StyleSheet, View } from 'react-native';

import { PixelText } from './PixelText';
import { BORDER, M } from '@/constants/theme';

interface Props {
  /** Rotating stage labels (cycled every ~stageRotateMs). 1 entry = static. */
  stages: string[];
  /** How long (sec) for the bar to approach ~92% — calibrate to typical
   *  inference budget. Default 30s matches Gemini 2.5 Flash p99. */
  estimatedSeconds?: number;
  /** ms per stage rotation. Default 2200ms feels human-paced. */
  stageRotateMs?: number;
}

export function InferenceProgress({
  stages,
  estimatedSeconds = 30,
  stageRotateMs = 2200,
}: Props) {
  const widthAnim = useRef(new Animated.Value(0)).current;
  const [stageIdx, setStageIdx] = useState(0);

  useEffect(() => {
    widthAnim.setValue(0);
    // Easing.out(exp) gives a "fast-then-slow" curve: bar shoots forward
    // for the first few seconds (gives the user immediate feedback that
    // something is happening), then asymptotes toward the 92% cap so it
    // never visually completes before the operation actually does.
    Animated.timing(widthAnim, {
      toValue: 1,
      duration: estimatedSeconds * 1000,
      easing: Easing.out(Easing.exp),
      useNativeDriver: false,
    }).start();
  }, [estimatedSeconds, widthAnim]);

  useEffect(() => {
    if (stages.length <= 1) return;
    const interval = setInterval(() => {
      setStageIdx((i) => (i + 1) % stages.length);
    }, stageRotateMs);
    return () => clearInterval(interval);
  }, [stages.length, stageRotateMs]);

  const width = widthAnim.interpolate({ inputRange: [0, 1], outputRange: ['6%', '92%'] });

  return (
    <View style={styles.wrap}>
      <View style={styles.rail}>
        <Animated.View style={[styles.fill, { width }]} />
      </View>
      <PixelText variant="caption" style={styles.label}>
        {stages[stageIdx] ?? stages[0]}
      </PixelText>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 6, marginTop: 12 },
  rail: {
    height: 6, borderWidth: BORDER, borderColor: M.ink, backgroundColor: M.bg,
    overflow: 'hidden',
  },
  fill: { height: '100%', backgroundColor: M.accent },
  label: { color: M.accent, fontSize: 10, letterSpacing: 1, textAlign: 'center' },
});
