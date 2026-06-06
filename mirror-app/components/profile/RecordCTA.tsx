import * as Haptics from 'expo-haptics';
import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, View } from 'react-native';

import { BORDER, M } from '@/constants/theme';

import { PixelText } from '../ui/PixelText';

export interface RecordCTAProps {
  onPress?: () => void;
  recording?: boolean;
}

export function RecordCTA({ onPress, recording }: RecordCTAProps) {
  const { t } = useTranslation();
  const [pressed, setPressed] = useState(false);

  const handle = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    onPress?.();
  };

  return (
    <View style={styles.wrap}>
      <View style={[styles.shadow, pressed ? styles.shadowFlat : styles.shadowRaised]} />
      <Pressable
        onPress={handle}
        onPressIn={() => setPressed(true)}
        onPressOut={() => setPressed(false)}
        style={[
          styles.btn,
          {
            transform: [
              { translateX: pressed ? 3 : 0 },
              { translateY: pressed ? 3 : 0 },
            ],
            backgroundColor: recording ? M.accent : M.ink,
          },
        ]}
      >
        <PixelText variant="title" style={styles.txt}>
          {recording ? '■  STOP' : `▶  ${t('profile.tapToRecord')}`}
        </PixelText>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: 'relative' },
  shadow: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: M.ink,
  },
  shadowRaised: { top: 3, left: 3 },
  shadowFlat: { top: 0, left: 0 },
  btn: {
    borderWidth: BORDER,
    borderColor: M.ink,
    paddingVertical: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  txt: {
    color: M.bg,
    letterSpacing: 2,
  },
});
