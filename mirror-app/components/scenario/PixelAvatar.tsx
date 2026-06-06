import React from 'react';
import { StyleSheet, View } from 'react-native';

import type { ScenarioId } from '@/constants/scenarios';
import { M } from '@/constants/theme';

import { PixelText } from '../ui/PixelText';

/**
 * V1 佔位：簡單 ASCII 像素頭像，依情境切換配件
 * V2 換成真實 pixel spritesheet（32×32）
 */
const OUTFITS: Record<ScenarioId, string> = {
  general: '┌─┐\n│◉◉│\n└┬┘',
  interview: '┌─┐\n│◉◉│\n│▼│\n└┬┘',
  report: '┌─┐\n│◉◉│\n│▤│\n└┬┘',
  friends: '┌─┐\n│◉◉│\n└┬┘',
};

export function PixelAvatar({ scenarioId, size = 64 }: { scenarioId: ScenarioId; size?: number }) {
  return (
    <View style={[styles.box, { width: size, height: size }]}>
      <PixelText variant="title" style={styles.art}>
        {OUTFITS[scenarioId]}
      </PixelText>
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  art: {
    fontSize: 14,
    lineHeight: 16,
    textAlign: 'center',
    color: M.ink,
  },
});
