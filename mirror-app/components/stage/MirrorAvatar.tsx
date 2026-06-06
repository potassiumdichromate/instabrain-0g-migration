import { Group, Rect } from '@shopify/react-native-skia';
import React from 'react';
import {
  useDerivedValue,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';

import { M } from '@/constants/theme';
import {
  DEFAULT_CHARACTER,
  EYE_HEX,
  HAIR_HEX,
  OUTFIT_HEX,
  SKIN_HEX,
  type CustomAccessory,
  type MirrorCharacter,
  type SlotName,
  type TieStyle,
} from '@/lib/character/types';

import type { SceneState } from '@/lib/stage/sceneState';

interface Props {
  state: SceneState;
  /** Top-left anchor of the 128×160 sprite box. */
  x: number;
  y: number;
  /** Breathing offset shared across other overlays. */
  breathY?: SharedValue<number>;
  /** v4.10: schema-driven character to render. Falls back to DEFAULT_CHARACTER
   *  (matches the original hardcoded look) so legacy callers keep working. */
  character?: MirrorCharacter;
}

const PX = 8; // pixel unit (8 → 16*8 = 128 wide sprite)
const ACC_CELL = PX / 2; // 4px per pixel-grid cell → 16×16 grid = 64×64 px
const ACC_GRID_SIZE = 16;

// Screen-space anchor points for each slot (avatar grid col/row).
// The pixel grid centers on (col*PX, row*PX) relative to the avatar origin.
const SLOT_ANCHORS: Record<SlotName, { col: number; row: number }> = {
  head_top:    { col: 8, row: 1 },
  forehead:    { col: 8, row: 4 },
  left_ear:    { col: 1, row: 7 },
  right_ear:   { col: 15, row: 7 },
  nose:        { col: 8, row: 8 },
  chin:        { col: 8, row: 11 },
  neck:        { col: 8, row: 13 },
  chest:       { col: 8, row: 17 },
  left_cheek:  { col: 3, row: 8 },
  right_cheek: { col: 13, row: 8 },
};

/**
 * 16×20 pixel-art avatar built from Skia rects. Schema-driven: each visual
 * attribute (hair, eyes, glasses, outfit…) is rendered by a dedicated layer
 * function reading the MirrorCharacter prop. Mouth is intentionally NOT
 * customizable — it's the speaking-animation surface and must stay
 * predictable across all characters.
 *
 * Animated features:
 *  - mouth height: 1px (closed) ↔ 4px (open) when `speaking`
 *  - eye height:   2px (open) → ~0px blink every ~3s when `idle`
 *  - vertical breath: gentle sine on whole sprite
 */
export function MirrorAvatar({ state, x, y, breathY, character }: Props) {
  const c: MirrorCharacter = character ?? DEFAULT_CHARACTER;
  const mouthOpen = useSharedValue(0);
  const blink = useSharedValue(0);
  const localBreath = useSharedValue(0);
  const breath = breathY ?? localBreath;

  // mouth: loops open/close while speaking
  React.useEffect(() => {
    if (state === 'speaking') {
      mouthOpen.value = withRepeat(
        withSequence(
          withTiming(1, { duration: 160 }),
          withTiming(0.3, { duration: 160 }),
          withTiming(0.8, { duration: 140 }),
          withTiming(0.2, { duration: 180 }),
        ),
        -1,
      );
    } else {
      mouthOpen.value = withTiming(0, { duration: 120 });
    }
  }, [state, mouthOpen]);

  // blink: idle only
  React.useEffect(() => {
    if (state === 'idle') {
      blink.value = withRepeat(
        withSequence(
          withTiming(0, { duration: 2600 }),
          withTiming(1, { duration: 90 }),
          withTiming(0, { duration: 90 }),
        ),
        -1,
      );
    } else {
      blink.value = withTiming(0, { duration: 80 });
    }
  }, [state, blink]);

  // breath: always on
  React.useEffect(() => {
    breath.value = withRepeat(
      withSequence(
        withTiming(-2, { duration: 1600 }),
        withTiming(2, { duration: 1600 }),
      ),
      -1,
      true,
    );
  }, [breath]);

  const transform = useDerivedValue(() => [{ translateY: breath.value }]);

  // mouth/eyes animated dims
  const mouthH = useDerivedValue(() => 1 * PX + mouthOpen.value * 3 * PX);
  const mouthY = useDerivedValue(() => y + 9 * PX - (mouthH.value - PX) / 2);
  const eyeH = useDerivedValue(() => (1 - blink.value) * 2 * PX + 1);

  const INK = M.ink;
  const skin = SKIN_HEX[c.skin];
  const hairCol = HAIR_HEX[c.hair.color];
  const eyeCol = EYE_HEX[c.eyes.color];
  const outfitCol = OUTFIT_HEX[c.outfit.color];

  // helper: build a solid block (non-animated)
  const block = (col: number, row: number, w: number, h: number, color: string, key?: string) => (
    <Rect
      key={key ?? `${col}-${row}-${w}-${h}-${color}`}
      x={x + col * PX}
      y={y + row * PX}
      width={w * PX}
      height={h * PX}
      color={color}
    />
  );

  return (
    <Group transform={transform}>
      {/* HAIR — top + sides depend on style */}
      {renderHair(c.hair.style, hairCol, block)}

      {/* HEAD silhouette (always ink outline) */}
      {block(1, 3, 14, 1, INK, 'head-top')}
      {block(1, 4, 1, 8, INK, 'head-l')}
      {block(14, 4, 1, 8, INK, 'head-r')}
      {block(2, 12, 12, 1, INK, 'head-bot')}

      {/* SKIN fill */}
      {block(2, 3, 12, 1, skin, 'skin-top')}
      {block(2, 4, 12, 8, skin, 'skin-fill')}

      {/* BROWS */}
      {renderBrows(c.brows, INK, block)}

      {/* EYES — animated blink. eyeCol used for iris-style eyes. */}
      <Rect x={x + 4 * PX} y={y + 6 * PX + 2} width={2 * PX} height={eyeH} color={eyeCol} />
      <Rect x={x + 10 * PX} y={y + 6 * PX + 2} width={2 * PX} height={eyeH} color={eyeCol} />

      {/* GLASSES — overlay on top of eyes */}
      {renderGlasses(c.glasses, INK, block)}

      {/* FACIAL HAIR */}
      {renderFacialHair(c.facial_hair, hairCol, block)}

      {/* MOUTH (animated open/close) — never customized */}
      <Rect
        x={x + 6 * PX}
        y={mouthY}
        width={4 * PX}
        height={mouthH}
        color={INK}
      />

      {/* NECK */}
      {block(6, 13, 4, 1, INK, 'neck-edge')}
      {block(7, 13, 2, 1, skin, 'neck-skin')}

      {/* OUTFIT */}
      {renderOutfit(c.outfit.style, outfitCol, INK, block)}

      {/* TIE / ACCENT STRIPE — style + color from c.tie; falls back to the
          original orange stripe so old DB rows without a tie field look the same. */}
      {renderTie(c.tie?.style ?? 'tie', c.tie?.color ?? M.accent, block)}

      {/* ACCESSORY (cap / headphones / earring) — skip bowtie when a tie field
          is explicitly set so both paths don't double-render at the collar. */}
      {renderAccessory(c.accessory, INK, block, c.tie?.style)}

      {/* CUSTOM PIXEL-GRID ACCESSORIES — LLM-generated; centered on slot anchors. */}
      {renderCustomAccessories(c.custom_accessories, x, y)}

      {/* subtle cloth highlight */}
      <Rect x={x + 3 * PX} y={y + 16 * PX} width={PX} height={2 * PX} color={'#ffffff15'} />
    </Group>
  );
}

// ─── Layer renderers ─────────────────────────────────────────────────────────
// Each one is a pure function: (attribute, color, block helper) → ReactNode.
// Adding a new style is local — touch only the relevant function.

type BlockFn = (col: number, row: number, w: number, h: number, color: string, key?: string) => React.ReactNode;

function renderHair(style: MirrorCharacter['hair']['style'], color: string, block: BlockFn) {
  switch (style) {
    case 'bald':
      return null;
    case 'short':
      return [
        block(4, 0, 8, 1, color, 'h-1'),
        block(3, 1, 10, 1, color, 'h-2'),
        block(2, 2, 12, 1, color, 'h-3'),
        // short side cover
        block(2, 3, 2, 2, color, 'h-l'),
        block(12, 3, 2, 2, color, 'h-r'),
      ];
    case 'long':
      return [
        block(4, 0, 8, 1, color, 'h-1'),
        block(3, 1, 10, 1, color, 'h-2'),
        block(2, 2, 12, 1, color, 'h-3'),
        // long sides drape down to chin
        block(2, 3, 2, 9, color, 'h-l'),
        block(12, 3, 2, 9, color, 'h-r'),
        // back layer below jaw
        block(1, 12, 1, 2, color, 'h-bl'),
        block(14, 12, 1, 2, color, 'h-br'),
      ];
    case 'buzz':
      return [
        // thin layer, no sides
        block(4, 1, 8, 1, color, 'h-1'),
        block(3, 2, 10, 1, color, 'h-2'),
      ];
    case 'curly':
      return [
        // wider cap with notched edges → reads as curls
        block(3, 0, 10, 1, color, 'h-1'),
        block(2, 1, 12, 2, color, 'h-2'),
        block(1, 2, 1, 1, color, 'h-l-curl'),
        block(14, 2, 1, 1, color, 'h-r-curl'),
        block(2, 3, 2, 2, color, 'h-l'),
        block(12, 3, 2, 2, color, 'h-r'),
      ];
    case 'bun':
      return [
        // bun visible above head
        block(6, 0, 4, 1, color, 'bun-top'),
        block(5, 0, 1, 1, color, 'bun-l'),
        block(10, 0, 1, 1, color, 'bun-r'),
        // base hair
        block(4, 1, 8, 1, color, 'h-1'),
        block(3, 2, 10, 1, color, 'h-2'),
        block(2, 3, 2, 2, color, 'h-l'),
        block(12, 3, 2, 2, color, 'h-r'),
      ];
    case 'mohawk':
      return [
        // narrow strip up top
        block(7, 0, 2, 1, color, 'm-1'),
        block(7, 1, 2, 1, color, 'm-2'),
        block(6, 2, 4, 1, color, 'm-3'),
      ];
  }
}

function renderBrows(style: MirrorCharacter['brows'], color: string, block: BlockFn) {
  switch (style) {
    case 'flat':
      return [block(4, 5, 2, 1, color, 'b-l'), block(10, 5, 2, 1, color, 'b-r')];
    case 'thick':
      return [block(4, 5, 2, 1, color, 'b-l1'), block(10, 5, 2, 1, color, 'b-r1'),
              block(4, 4, 2, 1, color, 'b-l2'), block(10, 4, 2, 1, color, 'b-r2')];
    case 'thin':
      return [block(4, 5, 2, 1, color, 'b-l')];  // single thin bar visual hint
    case 'arched':
      return [block(4, 5, 1, 1, color, 'b-l1'), block(5, 4, 1, 1, color, 'b-l2'),
              block(10, 4, 1, 1, color, 'b-r1'), block(11, 5, 1, 1, color, 'b-r2')];
  }
}

function renderGlasses(g: MirrorCharacter['glasses'], color: string, block: BlockFn) {
  if (g === 'none') return null;
  if (g === 'round' || g === 'square') {
    // frames: 3-wide × 3-tall around each eye, with bridge between
    return [
      // left frame
      block(3, 6, 3, 1, color, 'g-lt'),
      block(3, 7, 1, 1, color, 'g-ll'),
      block(5, 7, 1, 1, color, 'g-lr'),
      block(3, 8, 3, 1, color, 'g-lb'),
      // right frame
      block(10, 6, 3, 1, color, 'g-rt'),
      block(10, 7, 1, 1, color, 'g-rl'),
      block(12, 7, 1, 1, color, 'g-rr'),
      block(10, 8, 3, 1, color, 'g-rb'),
      // bridge
      block(6, 7, 4, 1, color, 'g-br'),
    ];
  }
  // sunglasses — solid dark squares
  return [
    block(3, 6, 3, 3, color, 'sg-l'),
    block(10, 6, 3, 3, color, 'sg-r'),
    block(6, 7, 4, 1, color, 'sg-br'),
  ];
}

function renderFacialHair(f: MirrorCharacter['facial_hair'], color: string, block: BlockFn) {
  switch (f) {
    case 'none':
      return null;
    case 'mustache':
      return [block(6, 8, 4, 1, color, 'm-1')];
    case 'goatee':
      return [block(7, 10, 2, 2, color, 'g-1')];
    case 'full_beard':
      return [
        block(3, 9, 10, 1, color, 'fb-1'),
        block(3, 10, 10, 2, color, 'fb-2'),
      ];
  }
}

function renderOutfit(style: MirrorCharacter['outfit']['style'], color: string, ink: string, block: BlockFn) {
  // common base — body block
  const base = [
    block(3, 14, 10, 1, ink, 'o-edge1'),
    block(2, 15, 12, 1, ink, 'o-edge2'),
    block(1, 16, 14, 4, color, 'o-body'),
  ];
  switch (style) {
    case 'tee':
      // round neckline, no lapels
      return [
        ...base,
        block(7, 14, 2, 1, color, 'o-neck'),
      ];
    case 'hoodie':
      return [
        ...base,
        // hood arches behind shoulders
        block(2, 14, 2, 1, color, 'o-hood-l'),
        block(12, 14, 2, 1, color, 'o-hood-r'),
        // drawstring hint
        block(7, 17, 1, 2, ink, 'o-string'),
      ];
    case 'suit':
      return [
        ...base,
        // lapels
        block(5, 15, 1, 4, ink, 'o-lapel-l'),
        block(10, 15, 1, 4, ink, 'o-lapel-r'),
      ];
    case 'jacket':
      return [
        ...base,
        // single zipper line
        block(7, 16, 1, 4, ink, 'o-zip'),
      ];
    case 'turtleneck':
      return [
        ...base,
        // collar above shoulders
        block(6, 13, 4, 1, color, 'o-collar1'),
        block(6, 14, 4, 1, color, 'o-collar2'),
      ];
  }
}

function renderTie(style: TieStyle, color: string, block: BlockFn): React.ReactNode {
  switch (style) {
    case 'none':
      return null;
    case 'bowtie':
      return [
        block(6, 13, 1, 1, color, 'tie-bt-l'),
        block(7, 13, 2, 1, color, 'tie-bt-c'),
        block(9, 13, 1, 1, color, 'tie-bt-r'),
      ];
    case 'scarf':
      return [
        block(5, 12, 6, 1, color, 'tie-sc-top'),
        block(5, 13, 6, 1, color, 'tie-sc-mid'),
        block(6, 14, 4, 2, color, 'tie-sc-drape'),
      ];
    case 'tie':
      return [
        block(7, 15, 2, 1, color, 'tie-1'),
        block(7, 16, 2, 1, color, 'tie-2'),
        block(7, 17, 2, 1, color, 'tie-3'),
        block(7, 18, 2, 1, color, 'tie-4'),
      ];
  }
}

function renderCustomAccessories(
  accessories: CustomAccessory[] | undefined,
  ax: number,
  ay: number,
): React.ReactNode {
  if (!accessories?.length) return null;
  return accessories.flatMap((acc, ai) => {
    const anchor = SLOT_ANCHORS[acc.slot];
    const gridPx = ACC_GRID_SIZE * ACC_CELL;
    const ox = ax + anchor.col * PX - gridPx / 2;
    const oy = ay + anchor.row * PX - gridPx / 2;
    const cells: React.ReactNode[] = [];
    for (let r = 0; r < acc.grid.length && r < ACC_GRID_SIZE; r++) {
      const row = acc.grid[r];
      if (!row) continue;
      for (let c = 0; c < row.length && c < ACC_GRID_SIZE; c++) {
        if (row[c] === 1) {
          cells.push(
            <Rect
              key={`acc-${ai}-${r}-${c}`}
              x={ox + c * ACC_CELL}
              y={oy + r * ACC_CELL}
              width={ACC_CELL}
              height={ACC_CELL}
              color={acc.color}
            />,
          );
        }
      }
    }
    return cells;
  });
}

function renderAccessory(
  a: MirrorCharacter['accessory'],
  color: string,
  block: BlockFn,
  tieStyle?: TieStyle,
) {
  // Skip bowtie when the character has an explicit tie field set — renderTie handles it.
  if (a === 'bowtie' && tieStyle !== undefined) return null;
  switch (a) {
    case 'none':
      return null;
    case 'earring':
      return [block(13, 9, 1, 1, M.accent, 'a-er')];
    case 'headphones':
      return [
        block(3, 1, 10, 1, color, 'a-hp-band'),
        block(1, 6, 1, 3, color, 'a-hp-l'),
        block(14, 6, 1, 3, color, 'a-hp-r'),
      ];
    case 'cap':
      return [
        block(3, 0, 10, 1, color, 'a-cap-1'),
        block(2, 1, 12, 1, color, 'a-cap-2'),
        block(1, 2, 5, 1, color, 'a-cap-brim'),
      ];
    case 'bowtie':
      // Backward compat: old rows without a tie field — render with brand accent.
      return [
        block(6, 13, 1, 1, M.accent, 'a-bt-l'),
        block(7, 13, 2, 1, M.accent, 'a-bt-c'),
        block(9, 13, 1, 1, M.accent, 'a-bt-r'),
      ];
  }
}

export const AVATAR_SPRITE_WIDTH = 16 * PX;
export const AVATAR_SPRITE_HEIGHT = 20 * PX;
