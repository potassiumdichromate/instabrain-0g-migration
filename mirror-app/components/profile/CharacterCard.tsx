/**
 * Profile portrait — renders the same Mirror avatar from the scenario
 * stage, scaled down. Replaces the old ASCII placeholder.
 *
 * Uses Skia's <Canvas> with a <Group transform=[scale]> wrapper so the
 * 128×160 stage sprite fits the smaller profile thumbnail without
 * touching MirrorAvatar's internal pixel grid.
 */

import { Canvas, Group } from '@shopify/react-native-skia';
import React from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';

import { BORDER, M } from '@/constants/theme';
import type { MirrorCharacter } from '@/lib/character/types';

import {
  AVATAR_SPRITE_HEIGHT,
  AVATAR_SPRITE_WIDTH,
  MirrorAvatar,
} from '../stage/MirrorAvatar';
import { PixelText } from '../ui/PixelText';

export interface CharacterCardProps {
  lv: number;
  description?: string;
  character?: MirrorCharacter;
  name?: string;
}

const FRAME_W = 180;
const FRAME_H = 200;

export function CharacterCard({ lv, description, character, name }: CharacterCardProps) {
  const { t } = useTranslation();
  const desc = description ?? t('profile.defaultDescription');

  // Scale the 128×160 sprite to fit the frame with a small inset.
  const inset = 12;
  const targetW = FRAME_W - inset * 2;
  const targetH = FRAME_H - inset * 2;
  const scale = Math.min(targetW / AVATAR_SPRITE_WIDTH, targetH / AVATAR_SPRITE_HEIGHT);
  const renderW = AVATAR_SPRITE_WIDTH * scale;
  const renderH = AVATAR_SPRITE_HEIGHT * scale;
  const offsetX = (FRAME_W - renderW) / 2;
  const offsetY = (FRAME_H - renderH) / 2;

  return (
    <View style={styles.wrap}>
      <View style={[styles.portraitFrame, { width: FRAME_W, height: FRAME_H }]}>
        <Canvas style={{ width: FRAME_W, height: FRAME_H }}>
          <Group transform={[{ translateX: offsetX }, { translateY: offsetY }, { scale }]}>
            <MirrorAvatar state="idle" x={0} y={0} character={character} />
          </Group>
        </Canvas>
      </View>
      {name && (
        <PixelText variant="caption" style={styles.characterName}>
          {name.toUpperCase()}
        </PixelText>
      )}
      <PixelText variant="title" style={styles.lv}>
        {t('profile.level')} {lv}
      </PixelText>
      <PixelText variant="body" style={styles.desc}>
        &quot;{desc}&quot;
      </PixelText>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    alignItems: 'center',
    gap: 10,
  },
  portraitFrame: {
    borderWidth: BORDER,
    borderColor: M.ink,
    backgroundColor: M.paper,
    overflow: 'hidden',
  },
  characterName: {
    color: M.accent,
    letterSpacing: 2,
    fontSize: 11,
  },
  lv: {
    color: M.ink,
  },
  desc: {
    color: M.ink,
    textAlign: 'center',
    paddingHorizontal: 16,
  },
});
