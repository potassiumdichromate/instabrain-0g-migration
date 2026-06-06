import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';

import { PixelText } from '@/components/ui/PixelText';
import { BORDER, M } from '@/constants/theme';
import { fetchCreditBalance, type CreditBalance } from '@/lib/voice';

const OP_COLOR: Record<string, string> = {
  caption_flash: '#5C7CFA',
  caption_pro: '#845EF7',
  scenario_optimize: M.accent,
  memory_extract: '#37B24D',
  memory_recall: '#82C91E',
  chat_reply: '#F59F00',
  tts: '#E64980',
  voice_clone: '#FA5252',
  kg_update: '#15AABF',
  profile_parse: '#BE4BDB',
  interview_playback: '#12B886',
  feedback_reward: '#2B8A3E',
  referral_reward_inviter: '#0CA678',
  referral_reward_invitee: '#20C997',
};

function relativeReset(iso: string, t: (k: string, opts?: Record<string, unknown>) => string): string {
  const ms = new Date(iso).getTime() - Date.now();
  if (ms <= 0) return t('credits.resetSoon');
  const days = Math.floor(ms / 86_400_000);
  if (days >= 1) return t('credits.resetDays', { n: days });
  const hours = Math.floor(ms / 3_600_000);
  return t('credits.resetHours', { n: hours });
}

interface CreditsPanelProps {
  refreshKey?: number;
}

export function CreditsPanel({ refreshKey = 0 }: CreditsPanelProps) {
  const { t } = useTranslation();
  const [data, setData] = useState<CreditBalance | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setError(null);
    fetchCreditBalance()
      .then(setData)
      .catch((e) => setError(e?.message ?? String(e)));
  }, [refreshKey]);

  if (error) {
    return (
      <View style={styles.wrap}>
        <PixelText variant="caption" style={{ color: '#900' }}>{t('credits.loadFail')}：{error}</PixelText>
      </View>
    );
  }
  if (!data) {
    return (
      <View style={styles.wrap}>
        <PixelText variant="caption" style={{ color: M.inkHalf }}>{t('credits.loading')}</PixelText>
      </View>
    );
  }

  const pct = Math.max(0, Math.min(1, data.balance / data.monthly_allowance));

  // Aggregate recent_usage by operation for stacked bar
  const byOp: Record<string, number> = {};
  const positiveUsage = (data.recent_usage ?? []).filter((row) => row.credits_charged > 0);
  const adjustments = (data.recent_usage ?? []).filter((row) => row.credits_charged < 0);
  for (const row of positiveUsage) {
    byOp[row.operation] = (byOp[row.operation] ?? 0) + row.credits_charged;
  }
  const totalSpent = Object.values(byOp).reduce((a, b) => a + b, 0);
  const segments = Object.entries(byOp).sort((a, b) => b[1] - a[1]);

  return (
    <View style={styles.wrap}>
      <View style={styles.headerRow}>
        <PixelText variant="caption" style={styles.label}>CREDITS</PixelText>
        <PixelText variant="caption" style={styles.resetText}>
          {relativeReset(data.resets_at, t)}
        </PixelText>
      </View>

      {/* Big balance + progress bar */}
      <View style={styles.balanceRow}>
        <PixelText variant="title" style={styles.balanceText}>
          {data.balance}
        </PixelText>
        <PixelText variant="caption" style={styles.allowText}>
          / {data.monthly_allowance}
        </PixelText>
      </View>
      <View style={styles.barTrack}>
        <View style={[styles.barFill, { width: `${pct * 100}%` }]} />
      </View>

      {/* Stacked usage breakdown */}
      {segments.length > 0 && (
        <>
          <PixelText variant="caption" style={[styles.label, { marginTop: 16 }]}>
            {t('credits.recentUsage', { spent: totalSpent })}
          </PixelText>
          <View style={styles.stackedBar}>
            {segments.map(([op, amount]) => (
              <View
                key={op}
                style={{
                  flex: amount,
                  backgroundColor: OP_COLOR[op] ?? M.inkHalf,
                }}
              />
            ))}
          </View>

          {/* Legend */}
          <View style={styles.legend}>
            {segments.map(([op, amount]) => (
              <View key={op} style={styles.legendItem}>
                <View
                  style={[
                    styles.legendSwatch,
                    { backgroundColor: OP_COLOR[op] ?? M.inkHalf },
                  ]}
                />
                <PixelText variant="caption" style={styles.legendText}>
                  {t(`ops.${op}`, { defaultValue: op })} · {amount}
                </PixelText>
              </View>
            ))}
          </View>
        </>
      )}

      {adjustments.length > 0 && (
        <View style={styles.adjustments}>
          {adjustments.slice(0, 3).map((row) => (
            <View key={`${row.operation}-${row.created_at}`} style={styles.adjustmentRow}>
              <PixelText variant="caption" style={styles.adjustmentText}>
                {t(`ops.${row.operation}`, { defaultValue: row.operation })} · +{Math.abs(row.credits_charged)}
              </PixelText>
            </View>
          ))}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    borderWidth: BORDER,
    borderColor: M.ink,
    backgroundColor: M.paper,
    padding: 14,
    gap: 8,
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  label: {
    color: M.ink,
    letterSpacing: 3,
    fontSize: 11,
  },
  resetText: {
    color: M.inkHalf,
    fontSize: 10,
  },
  balanceRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 6,
  },
  balanceText: {
    color: M.ink,
    fontSize: 24,
    letterSpacing: 0.5,
    lineHeight: 30,
  },
  allowText: {
    color: M.inkHalf,
    fontSize: 12,
    lineHeight: 24,
  },
  barTrack: {
    height: 10,
    borderWidth: BORDER,
    borderColor: M.ink,
    backgroundColor: M.paper,
    overflow: 'hidden',
  },
  barFill: {
    height: '100%',
    backgroundColor: M.accent,
  },
  stackedBar: {
    height: 14,
    flexDirection: 'row',
    borderWidth: BORDER,
    borderColor: M.ink,
    overflow: 'hidden',
  },
  legend: {
    marginTop: 8,
    gap: 4,
  },
  legendItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  legendSwatch: {
    width: 10,
    height: 10,
    borderWidth: 1,
    borderColor: M.ink,
  },
  legendText: {
    color: M.ink,
    fontSize: 11,
  },
  adjustments: {
    marginTop: 8,
    gap: 4,
  },
  adjustmentRow: {
    alignSelf: 'flex-start',
    borderWidth: 1,
    borderColor: '#2B8A3E',
    backgroundColor: '#EBF7ED',
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  adjustmentText: {
    color: '#2B8A3E',
    fontSize: 10,
    letterSpacing: 1,
  },
});
