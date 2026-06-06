import React, { useEffect, useRef, useState } from 'react';
import {
  LayoutChangeEvent,
  NativeScrollEvent,
  NativeSyntheticEvent,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withTiming,
  withSequence,
  withRepeat,
  cancelAnimation,
} from 'react-native-reanimated';

import { BORDER, M } from '@/constants/theme';
import { useAudioPlayer } from '@/lib/audio';
import type { ScenarioOptimizeResult } from '@/lib/scenario';
import { useStreamingSpeak } from '@/lib/useStreamingSpeak';

import { PixelText } from '../ui/PixelText';

export interface CompareCardProps {
  data: ScenarioOptimizeResult;
  /** Cloned voice id (Fish Audio reference). Falls back to default Fish voice
   *  if absent. Set after the user completes cold-start. */
  voiceId?: string | null;
  /** Optional — called when user signals "I want to try again". Parent should
   *  typically clear the compare card and return to the recording stage. */
  onRetry?: () => void;
}

const PAGES = ['ORIGINAL', 'OPTIMIZED'] as const;
type PageIdx = 0 | 1;

export function OptimizedCard({ data, voiceId, onRetry }: CompareCardProps) {
  // Measure the actual pager container — Dimensions.window is wrong here
  // because the card sits inside marginHorizontal:16 + card padding:12, so
  // the visible inner area is window.width − 56, not −32. Right-edge clip
  // we saw came from this miscalculation.
  const [pageWidth, setPageWidth] = useState(0);
  const onPagerLayout = (e: LayoutChangeEvent) => {
    const w = e.nativeEvent.layout.width;
    if (w > 0 && Math.abs(w - pageWidth) > 1) setPageWidth(w);
  };

  const scrollRef = useRef<ScrollView>(null);
  const [page, setPage] = useState<PageIdx>(1); // auto-open on OPTIMIZED so user sees result first

  const originalPlayer = useAudioPlayer();
  const { replay, stop: stopOptimized, hasCachedAudio, audioStatus } = useStreamingSpeak({ voiceId });
  const [ttsBusy, setTtsBusy] = useState(false);

  const playOptimizedTts = async () => {
    const ttsText = data.optimized_tagged || data.optimized;
    if (audioStatus === 'playing') {
      await stopOptimized();
      return;
    }
    setTtsBusy(true);
    try {
      await replay(ttsText);
    } catch (e) {
      console.warn('[OptimizedCard] tts failed:', (e as Error).message);
    } finally {
      setTtsBusy(false);
    }
  };

  // Entrance animation
  const translateY = useSharedValue(40);
  const opacity = useSharedValue(0);
  const pulse = useSharedValue(1);

  // Animations — fire once per mount, never re-trigger on layout changes.
  useEffect(() => {
    translateY.value = withTiming(0, { duration: 260 });
    opacity.value = withTiming(1, { duration: 260 });
    pulse.value = withRepeat(
      withSequence(
        withTiming(1.08, { duration: 600 }),
        withTiming(1, { duration: 600 }),
      ),
      -1,
      true,
    );
    return () => {
      cancelAnimation(translateY);
      cancelAnimation(opacity);
      cancelAnimation(pulse);
    };
  }, [translateY, opacity, pulse]);

  // Scroll to OPTIMIZED page once we know the actual page width.
  useEffect(() => {
    if (pageWidth <= 0) return;
    requestAnimationFrame(() => scrollRef.current?.scrollTo({ x: pageWidth, animated: false }));
  }, [pageWidth]);

  const cardStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: translateY.value }],
    opacity: opacity.value,
  }));
  const scoreStyle = useAnimatedStyle(() => ({
    transform: [{ scale: pulse.value }],
  }));

  const goTo = (idx: PageIdx) => {
    setPage(idx);
    scrollRef.current?.scrollTo({ x: idx * pageWidth, animated: true });
  };

  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const x = e.nativeEvent.contentOffset.x;
    const idx = Math.round(x / pageWidth) as PageIdx;
    if (idx !== page) setPage(idx);
  };

  const playingOriginal = originalPlayer.status === 'playing' && originalPlayer.currentUri === data.original_audio_url;

  return (
    <Animated.View style={[styles.frame, cardStyle]}>
      <View pointerEvents="none" style={styles.shadow} />
      <View style={styles.card}>
        {/* Header — page title + score + chevron-flanked dots */}
        <View style={styles.header}>
          <PixelText
            variant="caption"
            style={[styles.label, page === 1 && styles.labelAccent]}
          >
            {PAGES[page]}
          </PixelText>
          {page === 1 && data.score_label && (
            <Animated.View style={[styles.scoreBadge, scoreStyle]}>
              <PixelText variant="caption" style={styles.scoreText}>
                {data.score_label}
              </PixelText>
            </Animated.View>
          )}
          <View style={{ flex: 1 }} />
          <View style={styles.pagerNav}>
            <Pressable
              onPress={() => goTo(0)}
              disabled={page === 0}
              hitSlop={10}
              style={styles.pagerNavBtn}
            >
              <PixelText variant="caption" style={[styles.pagerNavText, page === 0 && styles.pagerNavTextDim]}>‹</PixelText>
            </Pressable>
            <PixelText variant="caption" style={styles.pageDots}>
              {page === 0 ? '●  ○' : '○  ●'}
            </PixelText>
            <Pressable
              onPress={() => goTo(1)}
              disabled={page === 1}
              hitSlop={10}
              style={styles.pagerNavBtn}
            >
              <PixelText variant="caption" style={[styles.pagerNavText, page === 1 && styles.pagerNavTextDim]}>›</PixelText>
            </Pressable>
          </View>
        </View>

        {/* Horizontal pager: [ORIGINAL, OPTIMIZED] */}
        <View style={styles.pagerWrap} onLayout={onPagerLayout}>
          {pageWidth > 0 && (
          <ScrollView
            ref={scrollRef}
            horizontal
            pagingEnabled
            showsHorizontalScrollIndicator={false}
            onMomentumScrollEnd={onScroll}
            scrollEventThrottle={16}
            style={{ flex: 1 }}
          >
            {/* Page 0 — ORIGINAL */}
            <View style={[styles.page, { width: pageWidth }]}>
              <ScrollView contentContainerStyle={{ paddingBottom: 8 }}>
                <PixelText variant="caption" style={styles.sectionLabel}>
                  你講的
                </PixelText>
                <PixelText variant="caption" style={styles.bodyText}>
                  {data.original || '(no transcript)'}
                </PixelText>
              </ScrollView>
              <Pressable
                onPress={() => {
                  if (!data.original_audio_url) return;
                  if (playingOriginal) void originalPlayer.stop();
                  else void originalPlayer.play(data.original_audio_url);
                }}
                disabled={!data.original_audio_url}
                style={[
                  styles.playBtn,
                  !data.original_audio_url && { opacity: 0.4 },
                  playingOriginal && { backgroundColor: M.accent },
                ]}
              >
                <PixelText variant="caption" style={styles.playText}>
                  {playingOriginal ? '■ STOP' : audioStatus === 'loading' ? '… LOADING' : '▶ 聽原音'}
                </PixelText>
              </Pressable>
            </View>

            {/* Page 1 — OPTIMIZED */}
            <View style={[styles.page, { width: pageWidth }]}>
              <ScrollView contentContainerStyle={{ paddingBottom: 8 }}>
                <PixelText variant="caption" style={styles.sectionLabel}>
                  Mirror 建議
                </PixelText>
                {data.optimization_status === 'fallback_original' && (
                  <View style={styles.warnBox}>
                    <PixelText variant="caption" style={styles.warnText}>
                      ⚠ {data.optimization_warning ?? '優化結果與原文相近，建議再講長一點。'}
                    </PixelText>
                  </View>
                )}
                <PixelText variant="caption" style={styles.bodyText}>
                  {data.optimized}
                </PixelText>
                {data.framework_label && (
                  <View style={styles.frameworkBadge}>
                    <PixelText variant="caption" style={styles.frameworkBadgeText}>
                      框架 · {data.framework_label}
                      {data.audience_label ? `   |   ${data.audience_label}` : ''}
                    </PixelText>
                  </View>
                )}
                {data.intensity_label && (
                  <View style={[styles.frameworkBadge, styles.intensityBadge]}>
                    <PixelText variant="caption" style={styles.frameworkBadgeText}>
                      Mirror 校準 · {data.intensity_label}
                    </PixelText>
                  </View>
                )}
                {data.adjustments?.length > 0 && (
                  <>
                    <View style={styles.divider} />
                    <PixelText variant="caption" style={styles.sectionLabel}>
                      Mirror 對你這次的具體建議
                    </PixelText>
                    {data.adjustments.map((adj, i) => (
                      <PixelText key={i} variant="caption" style={styles.adjItem}>
                        ✦ {adj}
                      </PixelText>
                    ))}
                  </>
                )}
              </ScrollView>
              <Pressable
                onPress={playOptimizedTts}
                disabled={ttsBusy}
                style={[
                  styles.playBtn,
                  ttsBusy && { opacity: 0.5 },
                  audioStatus === 'playing' && { backgroundColor: M.accent },
                ]}
              >
                <PixelText variant="caption" style={styles.playText}>
                  {ttsBusy
                    ? '… GENERATING'
                    : audioStatus === 'playing'
                    ? '■ STOP'
                    : hasCachedAudio(data.optimized_tagged || data.optimized)
                    ? '↻ REPLAY'
                    : '▶ 聽建議'}
                </PixelText>
              </Pressable>
            </View>
          </ScrollView>
          )}
        </View>

        {/* Footer */}
        <View style={styles.footer}>
          <PixelText variant="caption" style={styles.footerHint}>
            {onRetry ? '點麥克風 → 再試一次' : '下次錄音會回到舞台'}
          </PixelText>
        </View>
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  frame: {
    width: '100%',
    minHeight: 460,
    position: 'relative',
  },
  shadow: {
    position: 'absolute',
    top: 3,
    left: 3,
    right: -3,
    bottom: -3,
    backgroundColor: M.ink,
  },
  card: {
    flex: 1,
    borderWidth: BORDER,
    borderColor: M.ink,
    backgroundColor: M.paper,
    padding: 12,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 10,
    paddingBottom: 8,
    borderBottomWidth: BORDER,
    borderBottomColor: M.ink,
  },
  label: {
    color: M.ink,
    letterSpacing: 3,
  },
  labelAccent: {
    color: M.accent,
  },
  scoreBadge: {
    backgroundColor: M.accent,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderWidth: BORDER,
    borderColor: M.ink,
  },
  scoreText: {
    color: M.paper,
    letterSpacing: 1,
    fontSize: 10,
  },
  pageDots: {
    color: M.inkHalf,
    letterSpacing: 2,
    fontSize: 11,
    paddingHorizontal: 6,
  },
  pagerNav: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  pagerNavBtn: {
    width: 22,
    height: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pagerNavText: {
    color: M.ink,
    fontSize: 18,
    lineHeight: 18,
  },
  pagerNavTextDim: {
    color: M.inkHalf,
    opacity: 0.35,
  },
  warnBox: {
    marginBottom: 8,
    padding: 8,
    borderWidth: BORDER,
    borderColor: M.accent,
    backgroundColor: '#FFF1ED',
  },
  warnText: {
    color: M.accent,
    fontSize: 11,
    lineHeight: 15,
  },
  pagerWrap: {
    flex: 1,
    position: 'relative',
  },
  page: {
    paddingHorizontal: 4,
    paddingVertical: 4,
    justifyContent: 'space-between',
  },
  sectionLabel: {
    color: M.inkHalf,
    letterSpacing: 2,
    marginBottom: 6,
    fontSize: 10,
  },
  bodyText: {
    color: M.ink,
    lineHeight: 18,
  },
  divider: {
    height: BORDER,
    backgroundColor: M.inkHalf,
    opacity: 0.3,
    marginVertical: 10,
  },
  adjItem: {
    color: M.accent,
    lineHeight: 17,
    marginBottom: 5,
    fontSize: 12,
  },
  frameworkBadge: {
    marginTop: 8,
    paddingHorizontal: 8,
    paddingVertical: 4,
    backgroundColor: M.ink,
    alignSelf: 'flex-start',
  },
  intensityBadge: {
    marginTop: 4,
    backgroundColor: M.accent,
  },
  frameworkBadgeText: {
    color: M.paper,
    fontSize: 10,
    letterSpacing: 1,
  },
  playBtn: {
    marginTop: 10,
    borderWidth: BORDER,
    borderColor: M.ink,
    backgroundColor: M.paper,
    paddingVertical: 8,
    paddingHorizontal: 12,
    alignItems: 'center',
  },
  playText: {
    color: M.ink,
    letterSpacing: 2,
  },
  footer: {
    marginTop: 8,
    paddingTop: 6,
    borderTopWidth: BORDER,
    borderTopColor: M.inkHalf,
  },
  footerHint: {
    color: M.inkHalf,
    fontSize: 10,
    textAlign: 'center',
    letterSpacing: 1,
  },
});
