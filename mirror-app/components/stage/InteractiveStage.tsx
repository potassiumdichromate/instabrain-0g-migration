import { Canvas, Circle, Group, Rect } from '@shopify/react-native-skia';
import React from 'react';
import { Animated, Easing, Pressable, StyleSheet, View } from 'react-native';

import { PixelText } from '@/components/ui/PixelText';
import type { ScenarioId } from '@/constants/scenarios';
import { BORDER, M } from '@/constants/theme';

import type { MirrorCharacter } from '@/lib/character/types';
import type { SceneState } from '@/lib/stage/sceneState';

import { MirrorAvatar, AVATAR_SPRITE_HEIGHT, AVATAR_SPRITE_WIDTH } from './MirrorAvatar';
import { SceneBackdrop } from './SceneBackdrop';
import { SpeechBubble } from './SpeechBubble';
import { StatHUD, type MirrorStats } from './StatHUD';
import { ThinkingDots } from './ThinkingDots';
import { ListeningWaves } from './ListeningWaves';
import { WaveformBars } from './WaveformBars';

interface Props {
  scenarioId: ScenarioId;
  state: SceneState;
  stats: MirrorStats;
  /** When set + state==='speaking', render this text inside the speech bubble
   *  instead of the placeholder dots. Drives the sentence-by-sentence reveal. */
  bubbleText?: string | null;
  /** Optional action surface rendered inside the Mirror frame. */
  actionSlot?: React.ReactNode;
  /** Compact controls that should stay near the avatar area's top-right. */
  cornerSlot?: React.ReactNode;
  /** v4.10: schema-driven character. When omitted, MirrorAvatar falls back
   *  to DEFAULT_CHARACTER so the stage still renders. */
  character?: MirrorCharacter | null;
  /** User-facing avatar tap action. Kept separate from the frame so Skia
   *  canvas touch handling cannot swallow the onboarding-promised affordance. */
  onAvatarPress?: () => void;
  /** Dev: tap the stage to cycle states for quick visual testing. */
  onCycleStateForDev?: () => void;
}

const STAGE_ASPECT = 4 / 5; // w/h

export function InteractiveStage({
  scenarioId,
  state,
  stats,
  bubbleText,
  actionSlot,
  cornerSlot,
  character,
  onAvatarPress,
  onCycleStateForDev,
}: Props) {
  const [size, setSize] = React.useState({ w: 0, h: 0 });
  const tapScale = React.useRef(new Animated.Value(1)).current;
  const hasActionSlot = !!actionSlot;
  const avatarPressHandler = onAvatarPress ?? onCycleStateForDev;

  const cx = size.w / 2;
  const cy = size.h * (hasActionSlot ? 0.42 : 0.52);

  const avatarX = cx - AVATAR_SPRITE_WIDTH / 2;
  const avatarY = cy - AVATAR_SPRITE_HEIGHT / 2;

  // layout for overlays, relative to avatar
  const floorY = hasActionSlot ? avatarY + AVATAR_SPRITE_HEIGHT + 14 : size.h - 26;
  // Bubble grows when text is present. Long TTS chunks are paginated by
  // useStreamingSpeak, so the stage keeps a stable 4-line bubble instead of
  // clipping or forcing the avatar down.
  const hasText = state === 'speaking' && !!bubbleText;
  const bubbleW = hasText ? Math.min(size.w - 16, hasActionSlot ? 292 : 320) : 140;
  const bubbleH = hasText ? 96 : 54;
  const bubbleX = hasText ? cx - bubbleW / 2 : cx + 24;
  const bubbleY = avatarY - bubbleH - 4;
  const handleAvatarTap = React.useCallback(() => {
    if (!avatarPressHandler) return;
    tapScale.stopAnimation();
    tapScale.setValue(1);
    Animated.sequence([
      Animated.timing(tapScale, {
        toValue: 0.91,
        duration: 85,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      }),
      Animated.spring(tapScale, {
        toValue: 1,
        friction: 4,
        tension: 180,
        useNativeDriver: true,
      }),
    ]).start();
    avatarPressHandler();
  }, [avatarPressHandler, tapScale]);

  return (
    <View style={styles.frame}>
      <View
        style={styles.canvasWrap}
        onLayout={(e) =>
          setSize({
            w: e.nativeEvent.layout.width,
            h: e.nativeEvent.layout.height,
          })
        }
      >
        {size.w > 0 && (
          <Animated.View
            pointerEvents="none"
            style={[StyleSheet.absoluteFill, { transform: [{ scale: tapScale }] }]}
          >
            <Canvas style={StyleSheet.absoluteFill}>
              <SceneBackdrop scenarioId={scenarioId} width={size.w} height={size.h} />

              {/* avatar shadow ellipse */}
              <Group>
                <Rect
                  x={cx - 42}
                  y={floorY - 8}
                  width={84}
                  height={8}
                  color={'#00000022'}
                />
                <Circle cx={cx} cy={floorY - 4} r={44} color={'#00000010'} />
              </Group>

              <MirrorAvatar state={state} x={avatarX} y={avatarY} character={character ?? undefined} />

              {/* listening → 8-bar EQ under avatar + Image #7 ⑤ "聽你說話"
               *  pose: radiating sound arcs flanking the avatar's head so
               *  the listening state reads as "Mirror is hearing you" not
               *  just "EQ is dancing below". */}
              <WaveformBars
                active={state === 'listening'}
                cx={cx}
                baselineY={floorY - 8}
              />
              {/* Head vertical centre: sprite head occupies rows 1–9 of
               *  20 → centre ≈ row 5 ≈ 0.25 of the bbox. Anchor the side
               *  arcs there so the `((( ))` cascade reads at eye-level. */}
              <ListeningWaves
                active={state === 'listening'}
                cx={cx}
                cy={avatarY + AVATAR_SPRITE_HEIGHT * 0.25}
              />

              {/* thinking → 3 dots above head */}
              <ThinkingDots
                active={state === 'thinking'}
                cx={cx}
                y={avatarY - 14}
              />

              {/* speaking → bubble */}
              <SpeechBubble
                active={state === 'speaking'}
                showDots={!hasText}
                x={bubbleX}
                y={bubbleY}
                width={bubbleW}
                height={bubbleH}
              />
            </Canvas>
          </Animated.View>
        )}

        {avatarPressHandler && size.w > 0 && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Ask Mirror a question"
            hitSlop={12}
            onPress={handleAvatarTap}
            style={[
              styles.avatarTapTarget,
              {
                left: avatarX - 28,
                top: avatarY - 28,
                width: AVATAR_SPRITE_WIDTH + 56,
                height: AVATAR_SPRITE_HEIGHT + 72,
              },
            ]}
          />
        )}

        {/* Speech bubble text overlay — RN view positioned over Skia bubble */}
        {hasText && size.w > 0 && (
          <View
            pointerEvents="none"
            style={[
              styles.bubbleTextOverlay,
              {
                left: bubbleX + 6,
                top: bubbleY + 6,
                width: bubbleW - 12,
                height: bubbleH - 12,
              },
            ]}
          >
            <PixelText variant="caption" style={styles.bubbleText} numberOfLines={4}>
              {bubbleText}
            </PixelText>
          </View>
        )}

        {/* state label (absolute, outside canvas).
            v4.4 (2026-04-27) — hide when speech bubble has text. The bubble
            itself is the "Mirror is speaking" indicator; the SPEAKING badge
            became redundant AND visually collided with the right edge of
            the wide speech bubble (text overlapped the badge). */}
        {!hasText && state !== 'idle' && (
          <View style={styles.stateTag} pointerEvents="none">
            <PixelText variant="caption" style={styles.stateText}>
              {state.toUpperCase()}
            </PixelText>
          </View>
        )}
        {cornerSlot && (
          <View pointerEvents="box-none" style={styles.cornerSlot}>
            {cornerSlot}
          </View>
        )}
      </View>

      {actionSlot && (
        <View pointerEvents="box-none" style={styles.actionSlot}>
          {actionSlot}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  frame: {
    borderWidth: BORDER,
    borderColor: M.ink,
    backgroundColor: M.paper,
    aspectRatio: STAGE_ASPECT,
    overflow: 'hidden',
    position: 'relative',
  },
  canvasWrap: {
    flex: 1,
    position: 'relative',
  },
  avatarTapTarget: {
    position: 'absolute',
    backgroundColor: 'transparent',
  },
  bubbleTextOverlay: {
    position: 'absolute',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  bubbleText: {
    color: M.ink,
    fontSize: 13,
    lineHeight: 18,
    textAlign: 'center',
  },
  stateTag: {
    position: 'absolute',
    top: 6,
    right: 8,
    paddingHorizontal: 6,
    paddingVertical: 2,
    backgroundColor: M.ink,
  },
  stateText: {
    color: M.paper,
    letterSpacing: 2,
    fontSize: 9,
  },
  cornerSlot: {
    position: 'absolute',
    top: 34,
    right: 8,
    alignItems: 'flex-end',
  },
  actionSlot: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 10,
  },
});
