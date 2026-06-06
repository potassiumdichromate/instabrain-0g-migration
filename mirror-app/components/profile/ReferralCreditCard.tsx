import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, Share, StyleSheet, TextInput, View } from 'react-native';

import { PixelText } from '@/components/ui/PixelText';
import { BORDER, M } from '@/constants/theme';
import {
  acceptReferralCode,
  activateReferralReward,
  fetchReferralStatus,
  logReferralShare,
  type ReferralStatus,
} from '@/lib/referrals';

interface Props {
  onCreditsChanged?: () => void;
}

export function ReferralCreditCard({ onCreditsChanged }: Props) {
  const [status, setStatus] = useState<ReferralStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [codeInput, setCodeInput] = useState('');
  const [message, setMessage] = useState<string | null>(null);

  const refresh = async () => {
    const next = await fetchReferralStatus();
    setStatus(next);
  };

  useEffect(() => {
    let alive = true;
    fetchReferralStatus()
      .then((next) => {
        if (alive) setStatus(next);
      })
      .catch((e) => {
        if (alive) setMessage((e as Error).message);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => { alive = false; };
  }, []);

  const handleShare = async () => {
    if (!status) return;
    setBusy(true);
    setMessage(null);
    try {
      await logReferralShare('native_share');
      await Share.share({
        message: [
          '推薦你試試 Mirror，用語音克隆自己的聲音來練面試和口說表達。',
          `用我的邀請碼可以免費拿 credits：${status.code}`,
          '',
          'iOS 下載（TestFlight）：',
          'https://testflight.apple.com/join/cstcmGqk',
        ].join('\n'),
      });
      await refresh();
    } catch (e) {
      setMessage((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleAccept = async () => {
    const code = codeInput.trim().toUpperCase();
    if (!code) {
      Alert.alert('', '請輸入邀請碼。');
      return;
    }
    setBusy(true);
    setMessage(null);
    try {
      await acceptReferralCode(code, 'profile_card');
      const reward = await activateReferralReward('profile_card');
      if (reward.status === 'rewarded') {
        setMessage(`邀請碼已套用，你獲得 ${reward.inviteeCreditsAwarded} credits。`);
        onCreditsChanged?.();
      } else if (reward.status === 'already_rewarded') {
        setMessage('你已經領過邀請獎勵。');
      } else if (reward.status === 'monthly_cap_reached') {
        setMessage('邀請人本月獎勵已達上限，這次沒有發放 credits。');
      } else {
        setMessage('邀請碼已套用，完成 onboarding 後會自動嘗試發放獎勵。');
      }
      setCodeInput('');
      await refresh();
    } catch (e) {
      setMessage((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const rewarded = status?.stats.rewarded ?? 0;
  const remaining = status?.reward.remainingThisMonth ?? 0;

  return (
    <View style={styles.wrap}>
      <View style={styles.headerRow}>
        <View style={{ flex: 1 }}>
          <PixelText variant="caption" style={styles.kicker}>INVITE · CREDITS</PixelText>
          <PixelText variant="caption" style={styles.title}>邀請好友 → 拿 500 ◉</PixelText>
        </View>
        {loading ? (
          <ActivityIndicator color={M.accent} />
        ) : (
          <Pressable
            onPress={() => setExpanded((v) => !v)}
            style={[styles.smallBtn, expanded && styles.smallBtnMuted]}
          >
            <PixelText variant="caption" style={[styles.smallBtnText, expanded && styles.smallBtnTextMuted]}>
              {expanded ? '收合' : '邀請'}
            </PixelText>
          </Pressable>
        )}
      </View>

      {!expanded && (
        <View style={styles.compactRow}>
          <PixelText variant="caption" style={styles.compactText}>好友完成 onboarding</PixelText>
          <View style={styles.dot} />
          <PixelText variant="caption" style={styles.rewardText}>你 +500</PixelText>
          <View style={styles.dot} />
          <PixelText variant="caption" style={styles.rewardText}>好友 +200</PixelText>
        </View>
      )}

      {expanded && status && (
        <View style={styles.body}>
          <View style={styles.rewardBanner}>
            <PixelText variant="caption" style={styles.rewardBannerText}>
              每位好友完成 onboarding · 你 +500 ◉ · 好友 +200 ◉
            </PixelText>
          </View>
          <View style={styles.codeBox}>
            <View>
              <PixelText variant="caption" style={styles.codeLabel}>你的邀請碼</PixelText>
              <PixelText variant="title" style={styles.codeText}>{status.code}</PixelText>
            </View>
            <Pressable onPress={handleShare} disabled={busy} style={[styles.shareBtn, busy && styles.disabled]}>
              <PixelText variant="caption" style={styles.shareBtnText}>
                {busy ? '處理中…' : '分享'}
              </PixelText>
            </Pressable>
          </View>

          <View style={styles.statsRow}>
            <Stat label="成功邀請" value={`${rewarded}`} />
            <Stat label="本月可獎勵" value={`${remaining}/${status.reward.monthlyCap}`} />
            <Stat label="分享次數" value={`${status.stats.shared}`} />
          </View>

          {status.acceptedInvite ? (
            <View style={styles.acceptedBox}>
              <PixelText variant="caption" style={styles.acceptedText}>
                已套用邀請碼 · {status.acceptedInvite.status === 'rewarded' ? `已領 ${status.acceptedInvite.inviteeCreditsAwarded} credits` : '等待啟用'}
              </PixelText>
            </View>
          ) : (
            <View style={styles.acceptBlock}>
              <PixelText variant="caption" style={styles.acceptLabel}>有朋友的邀請碼？</PixelText>
              <View style={styles.inputRow}>
                <TextInput
                  value={codeInput}
                  onChangeText={(text) => setCodeInput(text.toUpperCase())}
                  placeholder="M123ABC"
                  placeholderTextColor={M.inkHalf}
                  autoCapitalize="characters"
                  autoCorrect={false}
                  style={styles.input}
                />
                <Pressable onPress={handleAccept} disabled={busy} style={[styles.applyBtn, busy && styles.disabled]}>
                  <PixelText variant="caption" style={styles.applyBtnText}>套用</PixelText>
                </Pressable>
              </View>
            </View>
          )}
        </View>
      )}

      {message && (
        <PixelText variant="caption" style={styles.message}>{message}</PixelText>
      )}
    </View>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.stat}>
      <PixelText variant="caption" style={styles.statValue}>{value}</PixelText>
      <PixelText variant="caption" style={styles.statLabel}>{label}</PixelText>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    borderWidth: BORDER,
    borderColor: M.ink,
    backgroundColor: M.paper,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 8,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  kicker: {
    color: M.accent,
    fontSize: 10,
    letterSpacing: 2,
  },
  title: {
    color: M.ink,
    fontSize: 12,
    letterSpacing: 1,
    marginTop: 3,
  },
  smallBtn: {
    borderWidth: BORDER,
    borderColor: M.accent,
    backgroundColor: M.accent,
    paddingHorizontal: 11,
    paddingVertical: 7,
  },
  smallBtnMuted: {
    borderColor: M.ink,
    backgroundColor: M.bg,
  },
  smallBtnText: {
    color: M.paper,
    fontSize: 11,
    letterSpacing: 1,
  },
  smallBtnTextMuted: {
    color: M.ink,
  },
  compactRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  compactText: {
    color: M.inkHalf,
    fontSize: 10,
    letterSpacing: 1,
  },
  rewardText: {
    color: M.accent,
    fontSize: 10,
    letterSpacing: 1,
  },
  dot: {
    width: 4,
    height: 4,
    backgroundColor: M.inkHalf,
  },
  body: {
    gap: 10,
  },
  rewardBanner: {
    borderWidth: BORDER,
    borderColor: M.accent,
    backgroundColor: '#FFF1ED',
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  rewardBannerText: {
    color: M.accent,
    fontSize: 11,
    letterSpacing: 1,
    textAlign: 'center',
  },
  codeBox: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderWidth: BORDER,
    borderColor: M.ink,
    backgroundColor: M.bg,
    padding: 10,
    gap: 10,
  },
  codeLabel: {
    color: M.inkHalf,
    fontSize: 9,
    letterSpacing: 1,
  },
  codeText: {
    color: M.ink,
    fontSize: 18,
    letterSpacing: 2,
    marginTop: 2,
  },
  shareBtn: {
    borderWidth: BORDER,
    borderColor: M.ink,
    backgroundColor: M.ink,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  shareBtnText: {
    color: M.paper,
    fontSize: 11,
    letterSpacing: 1,
  },
  statsRow: {
    flexDirection: 'row',
    gap: 6,
  },
  stat: {
    flex: 1,
    borderWidth: BORDER,
    borderColor: M.inkHalf,
    backgroundColor: M.bg,
    paddingVertical: 8,
    alignItems: 'center',
    gap: 3,
  },
  statValue: {
    color: M.ink,
    fontSize: 13,
    letterSpacing: 1,
  },
  statLabel: {
    color: M.inkHalf,
    fontSize: 9,
  },
  acceptedBox: {
    borderWidth: BORDER,
    borderColor: '#2B8A3E',
    backgroundColor: '#EBF7ED',
    padding: 9,
  },
  acceptedText: {
    color: '#2B8A3E',
    fontSize: 10,
    letterSpacing: 1,
  },
  acceptBlock: {
    gap: 6,
  },
  acceptLabel: {
    color: M.ink,
    fontSize: 11,
    letterSpacing: 1,
  },
  inputRow: {
    flexDirection: 'row',
    gap: 6,
  },
  input: {
    flex: 1,
    borderWidth: BORDER,
    borderColor: M.ink,
    backgroundColor: M.bg,
    color: M.ink,
    paddingHorizontal: 10,
    paddingVertical: 9,
    fontSize: 13,
    letterSpacing: 1,
  },
  applyBtn: {
    borderWidth: BORDER,
    borderColor: M.ink,
    backgroundColor: M.ink,
    paddingHorizontal: 12,
    justifyContent: 'center',
  },
  applyBtnText: {
    color: M.paper,
    fontSize: 11,
    letterSpacing: 1,
  },
  disabled: {
    opacity: 0.5,
  },
  message: {
    color: M.inkHalf,
    fontSize: 10,
    lineHeight: 15,
  },
});
