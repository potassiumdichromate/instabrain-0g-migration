import React from 'react';
import { StyleSheet, View } from 'react-native';

import { BORDER, M } from '@/constants/theme';

export interface PixelBarProps {
  /** 0 - 1 */
  progress: number;
  cells?: number;
  color?: string;
  height?: number;
}

export function PixelBar({
  progress,
  cells = 12,
  color = M.ink,
  height = 14,
}: PixelBarProps) {
  const clamped = Math.max(0, Math.min(1, progress));
  const filled = Math.round(clamped * cells);

  return (
    <View style={[styles.frame, { height }]}>
      {Array.from({ length: cells }).map((_, i) => {
        const active = i < filled;
        return (
          <View
            key={i}
            style={[
              styles.cell,
              { backgroundColor: active ? color : 'transparent', height: height - 4 },
              i < cells - 1 ? styles.cellGap : null,
            ]}
          />
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  frame: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: BORDER,
    borderColor: M.ink,
    backgroundColor: M.bg,
    padding: 2,
  },
  cell: {
    flex: 1,
  },
  cellGap: {
    marginRight: 2,
  },
});
