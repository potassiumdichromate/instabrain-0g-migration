import React from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';

import { UNLOCKS } from '@/constants/unlocks';
import { M } from '@/constants/theme';

import { PixelText } from '../ui/PixelText';

const TYPE_ICON: Record<string, string> = {
  character: '◯',
  scenario: '▦',
  wardrobe: '♦',
  audio: '♪',
  feature: '✦',
};

export function UnlocksGrid({ userLv }: { userLv: number }) {
  const { t } = useTranslation();

  return (
    <View style={styles.wrap}>
      {UNLOCKS.map((u) => {
        const unlocked = u.lv <= userLv;
        return (
          <View key={u.nameKey} style={styles.row}>
            <PixelText
              variant="caption"
              style={[styles.icon, { color: unlocked ? M.ink : '#00000040' }]}
            >
              {TYPE_ICON[u.type] ?? '·'}
            </PixelText>
            <PixelText
              variant="caption"
              style={[styles.label, { color: unlocked ? M.ink : '#00000040' }]}
            >
              {t(u.nameKey)}
            </PixelText>
            <PixelText
              variant="caption"
              style={[styles.lv, { color: unlocked ? M.accent : '#00000040' }]}
            >
              LV {u.lv}
            </PixelText>
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 4 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 2,
  },
  icon: { width: 20 },
  label: { flex: 1 },
  lv: { letterSpacing: 1 },
});
