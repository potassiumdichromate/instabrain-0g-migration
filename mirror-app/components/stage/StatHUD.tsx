import React from 'react';
import { StyleSheet, View } from 'react-native';

import { PixelText } from '@/components/ui/PixelText';
import { BORDER, M } from '@/constants/theme';

export interface MirrorStats {
  confidence: number; // 0..1
  warmth: number;
  humor: number;
  clarity: number;
  presence: number;
}

const LABELS: { key: keyof MirrorStats; label: string }[] = [
  { key: 'confidence', label: 'CONF' },
  { key: 'warmth', label: 'WARM' },
  { key: 'humor', label: 'HUMOR' },
  { key: 'clarity', label: 'CLAR' },
  { key: 'presence', label: 'PRES' },
];

interface Props {
  stats: MirrorStats;
}

export function StatHUD({ stats }: Props) {
  return (
    <View style={styles.row}>
      {LABELS.map(({ key, label }) => (
        <View key={key} style={styles.col}>
          <PixelText variant="caption" style={styles.label}>
            {label}
          </PixelText>
          <View style={styles.track}>
            <View
              style={[
                styles.fill,
                { width: `${Math.round(stats[key] * 100)}%` },
              ]}
            />
          </View>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    paddingHorizontal: 4,
    paddingTop: 6,
    paddingBottom: 8,
    gap: 4,
    borderBottomWidth: BORDER,
    borderBottomColor: M.ink,
    backgroundColor: M.paper,
  },
  col: { flex: 1, alignItems: 'center', gap: 3 },
  label: {
    fontSize: 10,
    letterSpacing: 1,
    color: M.ink,
    fontWeight: '700',
  },
  track: {
    width: '100%',
    height: 6,
    borderWidth: 1,
    borderColor: M.ink,
    backgroundColor: M.bg,
    overflow: 'hidden',
  },
  fill: { height: '100%', backgroundColor: M.ink },
});
