import React from 'react';
import { StyleSheet, View, ViewProps, ViewStyle } from 'react-native';

import { BORDER, M } from '@/constants/theme';

export interface PixelFrameProps extends ViewProps {
  raised?: boolean;
  fill?: string;
  padding?: number;
  style?: ViewStyle;
}

export function PixelFrame({
  raised = true,
  fill = M.paper,
  padding = 12,
  style,
  children,
  ...rest
}: PixelFrameProps) {
  return (
    <View style={[styles.wrap, style]} {...rest}>
      {raised && <View style={styles.shadow} />}
      <View style={[styles.box, { backgroundColor: fill, padding }]}>
        {children}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: 'relative' },
  shadow: {
    position: 'absolute',
    top: 2,
    left: 2,
    right: -2,
    bottom: -2,
    backgroundColor: M.ink,
  },
  box: {
    borderWidth: BORDER,
    borderColor: M.ink,
  },
});
