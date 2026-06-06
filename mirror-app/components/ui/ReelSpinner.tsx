import React, { useEffect, useRef } from 'react';
import { Animated, Easing, StyleSheet, View } from 'react-native';

import { BORDER, M } from '@/constants/theme';

export function ReelSpinner({ size = 32 }: { size?: number }) {
  const rot = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.loop(
      Animated.timing(rot, {
        toValue: 1,
        duration: 1000,
        easing: Easing.linear,
        useNativeDriver: true,
      })
    ).start();
  }, [rot]);

  const spin = rot.interpolate({
    inputRange: [0, 1],
    outputRange: ['0deg', '360deg'],
  });

  return (
    <Animated.View
      style={[
        styles.reel,
        {
          width: size,
          height: size,
          borderRadius: size / 2,
          transform: [{ rotate: spin }],
        },
      ]}
    >
      <View style={[styles.spoke, { width: size * 0.7, height: 2 }]} />
      <View style={[styles.spoke, { width: 2, height: size * 0.7 }]} />
      <View
        style={[
          styles.hub,
          { width: size * 0.22, height: size * 0.22, borderRadius: size * 0.11 },
        ]}
      />
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  reel: {
    borderWidth: BORDER,
    borderColor: M.ink,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: M.paper,
  },
  spoke: {
    position: 'absolute',
    backgroundColor: M.ink,
  },
  hub: {
    backgroundColor: M.ink,
  },
});
