import React from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';

import { M } from '@/constants/theme';
import type { Take } from '@/lib/storage/takes';

import { PixelText } from '../ui/PixelText';

function fmtDate(ms: number): string {
  const d = new Date(ms);
  const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  return `${MONTHS[d.getMonth()]} ${String(d.getDate()).padStart(2, '0')}`;
}

function fmtDur(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function RecentTakesList({ takes }: { takes: Take[] }) {
  const { t } = useTranslation();

  if (takes.length === 0) {
    return (
      <View style={styles.empty}>
        <PixelText variant="caption" style={styles.emptyTxt}>
          {t('profile.noTakes')}
        </PixelText>
      </View>
    );
  }

  return (
    <View style={styles.wrap}>
      {takes.slice(0, 5).map((take) => (
        <View key={take.id} style={styles.row}>
          <PixelText variant="caption">
            ▸ {fmtDate(take.createdAt)} · {fmtDur(take.durationSec)} · {take.title ?? 'untitled'}
          </PixelText>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 4 },
  empty: { paddingVertical: 10 },
  emptyTxt: { color: '#00000077' },
  row: {
    paddingVertical: 3,
  },
});
