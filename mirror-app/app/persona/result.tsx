/**
 * /persona/result — modal that pops after calibration finalize succeeds.
 *
 * Reads the freshly-upserted voice_signatures row and renders:
 *   • Pace / Energy arc badges
 *   • Big Five 5 bars
 *   • Top-6 vocal behaviour tags
 * Plus a kicker reward ("MIRROR 認識的你 ✦") and a single 'done' CTA.
 */

import { useCanvasRef } from '@shopify/react-native-skia';
// expo-file-system v19+ moved the EncodingType / writeAsStringAsync API to
// the /legacy sub-entry; importing from the root export gives an `undefined`
// EncodingType and crashes the share flow with "Cannot read property 'Base64'
// of undefined". All other places in this app use the legacy import too.
import * as FileSystem from 'expo-file-system/legacy';
import { useLocalSearchParams, useRouter } from 'expo-router';
import * as Sharing from 'expo-sharing';
import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { PentagonChart } from '@/components/stage/VoiceFingerprintPanel';
import { PixelText } from '@/components/ui/PixelText';
import { BORDER, M } from '@/constants/theme';
import { loadActiveCharacter } from '@/lib/character/api';
import type { MirrorCharacter } from '@/lib/character/types';
import { fetchVoiceSignature, type VoiceSignature } from '@/lib/voice';

// DB stores canonical English IDs. We map them to i18n keys here so the
// label adapts to the user's locale at render time.
const PACE_KEY: Record<string, string> = {
  'slow':          'pace_slow',
  'measured':      'pace_measured',
  'slow-measured': 'pace_slow',
  'brisk':         'pace_brisk',
  'variable':      'pace_variable',
  'unknown':       'pace_unknown',
};

const ARC_KEY: Record<string, string> = {
  'rising':      'arc_rising',
  'falling':     'arc_falling',
  'flat':        'arc_flat',
  'oscillating': 'arc_oscillating',
  'unknown':     'arc_unknown',
};

const TAG_KEY: Record<string, string> = {
  'hesitating':         'tag_hesitating',
  'thoughtful':         'tag_thoughtful',
  'measured':           'tag_measured',
  'emphasis':           'tag_emphasis',
  'soft':               'tag_soft',
  'rushed':             'tag_rushed',
  'loud':               'tag_loud',
  'warmth':             'tag_warm',
  'warm':               'tag_warm',
  'chuckle':            'tag_chuckle',
  'laughter':           'tag_laughter',
  'pause':              'tag_pause',
  'directness':         'tag_directness',
};

export default function PersonaResultScreen() {
  const router = useRouter();
  const { t, i18n } = useTranslation();
  const params = useLocalSearchParams<{ sampleCount?: string }>();
  const [sig, setSig] = useState<VoiceSignature | null>(null);
  const [loading, setLoading] = useState(true);
  const [character, setCharacter] = useState<MirrorCharacter | null>(null);
  const [sharing, setSharing] = useState(false);
  const canvasRef = useCanvasRef();

  // Resolve canonical English IDs from DB → localised label via i18n.
  const localeTag = i18n.language === 'en' ? 'en-US' : 'zh-TW';
  const prettyPace = (v: string | null | undefined) => {
    if (!v) return '—';
    const key = PACE_KEY[v];
    return key ? t(`signature.${key}`) : v.replace(/-/g, ' ');
  };
  const prettyArc = (v: string | null | undefined) => {
    if (!v) return '—';
    const key = ARC_KEY[v];
    return key ? t(`signature.${key}`) : v.replace(/-/g, ' ');
  };
  const prettyTag = (v: string) => {
    const key = TAG_KEY[v];
    return key ? t(`signature.${key}`) : v.replace(/-/g, ' ');
  };

  useEffect(() => {
    fetchVoiceSignature()
      .then((s) => setSig(s))
      .finally(() => setLoading(false));
    loadActiveCharacter()
      .then((row) => { if (row) setCharacter(row.schema); })
      .catch(() => {});
  }, []);

  const close = () => {
    if (router.canGoBack()) router.back();
    else router.replace('/(tabs)' as never);
  };

  const sampleCount = sig?.sample_count ?? Number(params.sampleCount ?? 0) ?? 0;
  const big5 = sig?.big_five ?? null;
  const topTags = Object.entries(sig?.canonical_tag_distribution ?? {})
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6);
  const maxTag = topTags[0]?.[1] ?? 1;

  // Capture the Skia pentagon Canvas as a PNG and pass it to the system
  // share sheet. The Canvas embeds pentagon + labels + center avatar in a
  // single surface so makeImageSnapshot() returns a self-contained image
  // (no react-native-view-shot native dep required → ships via OTA).
  const handleShareImage = useCallback(async () => {
    if (sharing) return;
    setSharing(true);
    try {
      const snap = canvasRef.current?.makeImageSnapshot();
      if (!snap) throw new Error('snapshot_failed');
      const base64 = snap.encodeToBase64();
      const uri = `${FileSystem.cacheDirectory}voice-fingerprint.png`;
      await FileSystem.writeAsStringAsync(uri, base64, {
        encoding: FileSystem.EncodingType.Base64,
      });
      if (!(await Sharing.isAvailableAsync())) {
        Alert.alert(t('chat.sharingUnavailable'));
        return;
      }
      await Sharing.shareAsync(uri, {
        mimeType: 'image/png',
        dialogTitle: t('signature.headerTitle'),
      });
    } catch (e) {
      Alert.alert(t('signature.shareFail'), (e as Error).message);
    } finally {
      setSharing(false);
    }
  }, [sharing, canvasRef, t]);

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <ScrollView contentContainerStyle={styles.body}>
        <View style={styles.header}>
          <PixelText variant="caption" style={styles.kicker}>
            {t('signature.headerKicker')}
          </PixelText>
          <PixelText variant="title" style={styles.title}>
            {t('signature.headerTitle')}
          </PixelText>
          <PixelText variant="caption" style={styles.sub}>
            {sampleCount} {t('signature.sampleSuffix')} · {sig?.last_refreshed_at ? new Date(sig.last_refreshed_at).toLocaleString(localeTag) : '—'}
          </PixelText>
        </View>

        {loading ? (
          <View style={styles.loading}>
            <ActivityIndicator size="large" color={M.accent} />
            <PixelText variant="caption" style={styles.loadingText}>
              {t('signature.loading')}
            </PixelText>
          </View>
        ) : (
          <>
            {/* Pace / Arc — only show when at least one has a real value.
                Calibration-only users stay 'unknown' because the short Q&A
                clips don't carry enough temporal energy events to vote. */}
            {(sig?.pace_profile && sig.pace_profile !== 'unknown') ||
             (sig?.energy_arc   && sig.energy_arc   !== 'unknown') ? (
              <View style={styles.row}>
                {sig?.pace_profile && sig.pace_profile !== 'unknown' && (
                  <Badge label={t('signature.paceLabel')} value={prettyPace(sig.pace_profile)} />
                )}
                {sig?.energy_arc && sig.energy_arc !== 'unknown' && (
                  <Badge label={t('signature.arcLabel')} value={prettyArc(sig.energy_arc)} />
                )}
              </View>
            ) : null}

            {/* Big Five (OCEAN) — pentagon radar replacing the legacy 5-bar
                section. Renders ONLY when calibration has produced big_five
                values; new accounts pre-calibration see the loading caption
                (same gate as the original Bar component). The Skia Canvas
                is captured to PNG for the image share button. */}
            <View style={styles.section}>
              <View style={styles.sectionHeader}>
                <PixelText variant="caption" style={styles.sectionTitle}>
                  {t('signature.bigFiveSection')}
                </PixelText>
                {big5 && (
                  <Pressable
                    onPress={handleShareImage}
                    hitSlop={6}
                    disabled={sharing}
                    style={[styles.shareBtn, sharing && { opacity: 0.5 }]}
                  >
                    <PixelText variant="caption" style={styles.shareBtnText}>
                      ↑ {t('signature.radarShare')}
                    </PixelText>
                  </Pressable>
                )}
              </View>
              {big5 ? (
                <PentagonChart
                  character={character}
                  canvasRef={canvasRef}
                  axes={[
                    { label: t('signature.bf_axis_openness'),          value: big5.openness / 100 },
                    { label: t('signature.bf_axis_conscientiousness'), value: big5.conscientiousness / 100 },
                    { label: t('signature.bf_axis_extraversion'),      value: big5.extraversion / 100 },
                    { label: t('signature.bf_axis_agreeableness'),     value: big5.agreeableness / 100 },
                    { label: t('signature.bf_axis_neuroticism'),       value: big5.neuroticism / 100 },
                  ]}
                />
              ) : (
                <PixelText variant="caption" style={styles.muted}>
                  {t('signature.bigFiveLoading')}
                </PixelText>
              )}
            </View>

            {/* Vocal behaviours */}
            <Section title={t('signature.behaviourSection')}>
              {topTags.length === 0 ? (
                <PixelText variant="caption" style={styles.muted}>
                  {sampleCount > 0
                    ? t('signature.behaviourPending')
                    : t('signature.behaviourEmpty')}
                </PixelText>
              ) : (
                <View style={{ gap: 8 }}>
                  {topTags.map(([tag, n]) => (
                    <TagBar key={tag} label={prettyTag(tag)} fraction={n / maxTag} count={n} />
                  ))}
                </View>
              )}
            </Section>
          </>
        )}

        <Pressable onPress={close} style={styles.done}>
          <PixelText variant="title" style={styles.doneText}>{t('signature.finishCta')}</PixelText>
        </Pressable>
      </ScrollView>
    </SafeAreaView>
  );
}

function Badge({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.badge}>
      <PixelText variant="caption" style={styles.badgeKicker}>{label}</PixelText>
      <PixelText variant="caption" style={styles.badgeValue}>{value}</PixelText>
    </View>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <View style={styles.section}>
      <PixelText variant="caption" style={styles.sectionTitle}>{title}</PixelText>
      {children}
    </View>
  );
}

function Bar({ label, v }: { label: string; v: number }) {
  const pct = Math.max(0, Math.min(100, v));
  return (
    <View style={{ gap: 4 }}>
      <View style={styles.barRow}>
        <PixelText variant="caption" style={styles.barLabel}>{label}</PixelText>
        <PixelText variant="caption" style={styles.barNum}>{pct}</PixelText>
      </View>
      <View style={styles.barTrack}>
        <View style={[styles.barFill, { width: `${pct}%` }]} />
      </View>
    </View>
  );
}

function TagBar({ label, fraction, count }: { label: string; fraction: number; count: number }) {
  const w = Math.max(4, Math.min(100, fraction * 100));
  return (
    <View style={{ gap: 4 }}>
      <View style={styles.barRow}>
        <PixelText variant="caption" style={styles.barLabel}>{label}</PixelText>
        <PixelText variant="caption" style={styles.barNum}>×{count}</PixelText>
      </View>
      <View style={styles.tagTrack}>
        <View style={[styles.tagFill, { width: `${w}%` }]} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: M.bg },
  body: { padding: 20, gap: 18 },
  header: { gap: 4, alignItems: 'center', paddingTop: 8 },
  kicker: { color: M.accent, letterSpacing: 3, fontSize: 10 },
  title: { color: M.ink, letterSpacing: 4 },
  sub: { color: M.inkHalf, fontSize: 11 },
  loading: { alignItems: 'center', paddingVertical: 32, gap: 12 },
  loadingText: { color: M.ink, letterSpacing: 1 },
  row: { flexDirection: 'row', gap: 10 },
  badge: {
    flex: 1,
    borderWidth: BORDER,
    borderColor: M.ink,
    backgroundColor: M.paper,
    padding: 10,
    gap: 4,
  },
  badgeKicker: { color: M.inkHalf, fontSize: 9, letterSpacing: 2 },
  badgeValue: { color: M.ink, fontSize: 13, letterSpacing: 1, textTransform: 'capitalize' },
  section: {
    borderWidth: BORDER,
    borderColor: M.ink,
    backgroundColor: M.paper,
    padding: 14,
    gap: 10,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  sectionTitle: { color: M.accent, letterSpacing: 3, fontSize: 11 },
  shareBtn: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderWidth: BORDER,
    borderColor: M.ink,
    backgroundColor: M.bg,
  },
  shareBtnText: {
    fontSize: 9,
    letterSpacing: 1,
    color: M.ink,
    fontWeight: '700',
  },
  muted: { color: M.inkHalf, fontSize: 11 },
  barRow: { flexDirection: 'row', justifyContent: 'space-between' },
  barLabel: { color: M.ink, fontSize: 11, letterSpacing: 1 },
  barNum: { color: M.ink, fontSize: 11 },
  barTrack: {
    height: 8,
    borderWidth: BORDER,
    borderColor: M.ink,
    backgroundColor: M.bg,
  },
  barFill: { height: '100%', backgroundColor: M.accent },
  tagTrack: {
    height: 6,
    borderWidth: BORDER,
    borderColor: M.ink,
    backgroundColor: M.bg,
  },
  tagFill: { height: '100%', backgroundColor: M.ink },
  done: {
    marginTop: 8,
    borderWidth: BORDER,
    borderColor: M.ink,
    backgroundColor: M.accent,
    paddingVertical: 14,
    alignItems: 'center',
  },
  doneText: { color: M.paper, letterSpacing: 4 },
});
