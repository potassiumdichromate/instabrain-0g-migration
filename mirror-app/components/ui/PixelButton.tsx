import * as Haptics from 'expo-haptics';
import React, { useState } from 'react';
import { Pressable, StyleSheet, View, ViewStyle } from 'react-native';

import { BORDER, M, SPACE } from '@/constants/theme';

import { PixelText } from './PixelText';

export interface PixelButtonProps {
  onPress?: () => void;
  label: string;
  variant?: 'primary' | 'ghost';
  size?: 'md' | 'lg';
  disabled?: boolean;
  style?: ViewStyle;
}

export function PixelButton({
  onPress,
  label,
  variant = 'primary',
  size = 'md',
  disabled,
  style,
}: PixelButtonProps) {
  const [pressed, setPressed] = useState(false);

  const handle = () => {
    if (disabled) return;
    Haptics.selectionAsync();
    onPress?.();
  };

  const bg = variant === 'primary' ? M.ink : M.paper;
  const fg = variant === 'primary' ? M.bg : M.ink;
  const padV = size === 'lg' ? SPACE.s3 : SPACE.s2;
  const padH = size === 'lg' ? SPACE.s4 : SPACE.s3;

  return (
    <View style={[styles.wrap, style]}>
      <View
        style={[
          styles.shadow,
          !pressed && !disabled ? styles.shadowRaised : styles.shadowFlat,
        ]}
      />
      <Pressable
        onPress={handle}
        onPressIn={() => setPressed(true)}
        onPressOut={() => setPressed(false)}
        disabled={disabled}
        style={[
          styles.btn,
          {
            backgroundColor: bg,
            paddingVertical: padV,
            paddingHorizontal: padH,
            opacity: disabled ? 0.5 : 1,
            transform: [{ translateX: pressed ? 2 : 0 }, { translateY: pressed ? 2 : 0 }],
          },
        ]}
      >
        <PixelText variant={size === 'lg' ? 'title' : 'body'} style={{ color: fg }}>
          {label}
        </PixelText>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    position: 'relative',
  },
  shadow: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: M.ink,
  },
  shadowRaised: {
    top: 2,
    left: 2,
  },
  shadowFlat: {
    top: 0,
    left: 0,
  },
  btn: {
    borderWidth: BORDER,
    borderColor: M.ink,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
