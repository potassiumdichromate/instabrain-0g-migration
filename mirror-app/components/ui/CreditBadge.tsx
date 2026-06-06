import React from 'react';
import { StyleSheet, View } from 'react-native';

import { BORDER, M } from '@/constants/theme';

import { PixelText } from './PixelText';

export interface CreditBadgeProps {
  balance: number | null;
  allowance?: number;
}

// Image #7 point ① — top-nav credits redesign:
// before: tiny progress bar + ◉ + number + "CREDIT" label
// after:  ◉ + progress bar + "678 / 1200" so the daily quota is explicit
// and the bar visually anchors it. Tone colour still drives the dot + bar
// fill so low-balance state stays unambiguous.
export function CreditBadge({ balance, allowance = 1200 }: CreditBadgeProps) {
  if (balance === null) return null;

  const pct = Math.max(0, Math.min(1, balance / allowance));
  const tone =
    balance === 0 ? 'empty' :
    balance < 20 ? 'critical' :
    balance < 100 ? 'low' :
    'ok';

  const color =
    tone === 'empty' ? '#C00' :
    tone === 'critical' ? '#C00' :
    tone === 'low' ? '#C86B00' :
    M.ink;

  const dotColor = tone === 'ok' ? M.accent : color;

  return (
    <View style={styles.wrap}>
      <PixelText variant="caption" style={[styles.coin, { color: dotColor }]}>◉</PixelText>
      <View style={styles.barTrack}>
        <View style={[styles.barFill, { width: `${pct * 100}%`, backgroundColor: dotColor }]} />
      </View>
      <PixelText variant="caption" style={[styles.num, { color }]}>
        {balance}
        <PixelText variant="caption" style={styles.allowance}> / {allowance}</PixelText>
      </PixelText>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  barTrack: {
    width: 48,
    height: 8,
    borderWidth: BORDER,
    borderColor: M.ink,
    backgroundColor: M.paper,
  },
  barFill: {
    height: '100%',
  },
  num: {
    color: M.ink,
    letterSpacing: 1,
    fontSize: 11,
    fontWeight: '700',
  },
  allowance: {
    color: M.inkHalf,
    letterSpacing: 0.5,
    fontSize: 10,
    fontWeight: '400',
  },
  coin: {
    color: M.accent,
    fontSize: 14,
  },
});
