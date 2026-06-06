import React from 'react';
import { StyleSheet, View } from 'react-native';

import type { ScenarioId } from '@/constants/scenarios';
import { M } from '@/constants/theme';

import { PixelText } from '../ui/PixelText';

/**
 * V1 佔位版：每個情境用不同的 ASCII pixel 圖示 + 色塊分區
 * V2 會換成真實 8-bit 像素藝術（320×240 PNG）
 */
const ART: Record<ScenarioId, { icon: string; tint: string }> = {
  general: { icon: '▦▦▦\n▦ ◉ ▦\n▦▦▦', tint: M.paper },
  interview: { icon: '┌─┐\n│◉│\n└─┘\n▐▐', tint: M.paper },
  report: { icon: '▁▃▅▇\n└──┘\n ▲  ', tint: M.paper },
  friends: { icon: '▦▦▦\n▦ ◉ ▦\n▦▦▦', tint: M.paper },
};

export interface SceneBackgroundProps {
  scenarioId: ScenarioId;
}

export function SceneBackground({ scenarioId }: SceneBackgroundProps) {
  const art = ART[scenarioId];

  return (
    <View style={[styles.frame, { backgroundColor: art.tint }]}>
      <View style={styles.inner}>
        <PixelText variant="title" style={styles.icon}>
          {art.icon}
        </PixelText>
      </View>
      <View style={styles.floor} />
    </View>
  );
}

const styles = StyleSheet.create({
  frame: {
    width: '100%',
    aspectRatio: 4 / 3,
    borderWidth: 2,
    borderColor: M.ink,
    overflow: 'hidden',
    position: 'relative',
  },
  inner: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  icon: {
    fontSize: 32,
    lineHeight: 36,
    textAlign: 'center',
    color: M.ink,
  },
  floor: {
    height: 8,
    backgroundColor: M.ink,
  },
});
