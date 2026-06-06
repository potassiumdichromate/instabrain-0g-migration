import { Canvas, Group } from '@shopify/react-native-skia';
import React from 'react';
import { StyleSheet, View } from 'react-native';

import { BORDER, M } from '@/constants/theme';
import { DEFAULT_CHARACTER, type MirrorCharacter } from '@/lib/character/types';

import { AVATAR_SPRITE_HEIGHT, AVATAR_SPRITE_WIDTH, MirrorAvatar } from './MirrorAvatar';

/**
 * Small static avatar — used in profile lists and the create-character preview.
 *
 * Notes:
 *  - state is hardcoded to 'idle' so we don't burn an unused mouth-anim loop
 *    per row (a profile with 3 characters would otherwise spin 3 RAF loops).
 *  - The 128×160 sprite is downscaled via a Skia <Group transform={[{scale}]}>
 *    rather than redrawing every Rect at a smaller PX — cheap and visually
 *    identical to the full-size avatar.
 */
interface Props {
  character: MirrorCharacter | null | undefined;
  /** Side length of the square frame. Default 64. */
  size?: number;
  active?: boolean;
}

export function MiniAvatarPreview({ character, size = 64, active = false }: Props) {
  const c = character ?? DEFAULT_CHARACTER;
  const scale = Math.min(size / AVATAR_SPRITE_WIDTH, size / AVATAR_SPRITE_HEIGHT);
  // Center the scaled sprite inside the frame.
  const tx = (size - AVATAR_SPRITE_WIDTH * scale) / 2;
  const ty = (size - AVATAR_SPRITE_HEIGHT * scale) / 2;
  return (
    <View style={[styles.frame, { width: size, height: size }, active && styles.frameActive]}>
      <Canvas style={StyleSheet.absoluteFill}>
        <Group transform={[{ translateX: tx }, { translateY: ty }, { scale }]}>
          <MirrorAvatar state="idle" x={0} y={0} character={c} />
        </Group>
      </Canvas>
    </View>
  );
}

const styles = StyleSheet.create({
  frame: {
    borderWidth: BORDER,
    borderColor: M.ink,
    backgroundColor: M.paper,
    overflow: 'hidden',
  },
  frameActive: {
    borderColor: M.accent,
  },
});
