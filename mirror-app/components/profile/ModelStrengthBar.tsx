import React from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';

import { M } from '@/constants/theme';

import { PixelBar } from '../ui/PixelBar';
import { PixelText } from '../ui/PixelText';

export interface ModelStrengthBarProps {
  /** 0 - 1 */
  progress: number;
  /** seconds until next LV */
  secondsToNext: number;
}

function formatSec(n: number): string {
  const m = Math.floor(n / 60);
  const s = Math.floor(n % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function ModelStrengthBar({ progress, secondsToNext }: ModelStrengthBarProps) {
  const { t } = useTranslation();
  const pct = Math.round(progress * 100);

  return (
    <View style={styles.wrap}>
      <View style={styles.row}>
        <PixelText variant="caption" style={styles.label}>
          {t('profile.modelStrength')}
        </PixelText>
        <PixelText variant="caption" style={styles.pct}>
          {pct}%
        </PixelText>
      </View>
      <PixelBar progress={progress} cells={16} height={16} />
      <PixelText variant="caption" style={styles.next}>
        {t('profile.levelUp')} {formatSec(secondsToNext)}
      </PixelText>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 6 },
  row: { flexDirection: 'row', justifyContent: 'space-between' },
  label: { color: M.ink, letterSpacing: 1 },
  pct: { color: M.ink },
  next: { color: '#00000099' },
});
