/**
 * PentagonChart — Skia-only 5-axis radar chart.
 *
 * Everything (pentagon, axis labels, value numbers, center avatar) is drawn
 * inside a single Skia <Canvas> so the chart can be captured to a PNG via
 * `canvasRef.makeImageSnapshot()` for image sharing — no react-native-view-shot
 * native dependency required.
 *
 * Fonts: tries to bind a real system typeface (PingFang TC on iOS — covers
 * both CJK + Latin glyphs) so labels don't render with the bitmap-default
 * fallback. If no system FontMgr is available, labels are skipped rather
 * than rendered with a broken font.
 */

import {
  Canvas,
  Group,
  Path,
  Skia,
  Text as SkText,
  type SkFont,
  type CanvasRef,
} from '@shopify/react-native-skia';
import React, { useMemo, type RefObject } from 'react';
import { StyleSheet, View } from 'react-native';

import { M } from '@/constants/theme';
import type { MirrorCharacter } from '@/lib/character/types';

import { MirrorAvatar, AVATAR_SPRITE_HEIGHT, AVATAR_SPRITE_WIDTH } from './MirrorAvatar';

// ─── Geometry ─────────────────────────────────────────────────────────────────
export const PENTAGON_CW = 320;
const CW = PENTAGON_CW;
const CX = 160;
const CY = 160;
const R_OUTER = 100;
const R_LABEL = 132;    // pushed further out — leaves breathing room from the polygon edge
const R_AVATAR = 42;
const GRID_FRACS = [0.25, 0.5, 0.75, 1.0];

const AV_SCALE = (R_AVATAR * 2 * 0.92) / AVATAR_SPRITE_HEIGHT;
const AV_TX = CX - (AVATAR_SPRITE_WIDTH * AV_SCALE) / 2;
const AV_TY = CY - (AVATAR_SPRITE_HEIGHT * AV_SCALE) / 2;

function ptAt(r: number, i: number) {
  const a = -Math.PI / 2 + (i * 2 * Math.PI) / 5;
  return { x: CX + r * Math.cos(a), y: CY + r * Math.sin(a) };
}

const LABEL_POSITIONS = Array.from({ length: 5 }, (_, i) => ptAt(R_LABEL, i));

// Static Skia paths — built once at module load
const GRID_PATH = (() => {
  const p = Skia.Path.Make();
  GRID_FRACS.forEach(frac => {
    for (let i = 0; i < 5; i++) {
      const { x, y } = ptAt(R_OUTER * frac, i);
      if (i === 0) p.moveTo(x, y); else p.lineTo(x, y);
    }
    p.close();
  });
  return p;
})();

const SPOKES_PATH = (() => {
  const p = Skia.Path.Make();
  for (let i = 0; i < 5; i++) {
    const { x, y } = ptAt(R_OUTER, i);
    p.moveTo(CX, CY);
    p.lineTo(x, y);
  }
  return p;
})();

const OUTER_PATH = (() => {
  const p = Skia.Path.Make();
  for (let i = 0; i < 5; i++) {
    const { x, y } = ptAt(R_OUTER, i);
    if (i === 0) p.moveTo(x, y); else p.lineTo(x, y);
  }
  p.close();
  return p;
})();

// ─── Font loading ─────────────────────────────────────────────────────────────
// Resolve a system typeface that covers both CJK + Latin glyphs. On iOS,
// PingFang TC is the standard zh-TW UI font and renders Latin numerals/
// letters cleanly too — so we use it for ALL locales in this chart to keep
// kerning consistent. Falls through family names until one matches; if all
// fail, returns null and labels render with Skia's bitmap default.
const FALLBACK_FAMILIES = [
  'PingFang TC',
  'PingFang SC',
  'Hiragino Sans GB',
  'Heiti TC',
  'Helvetica Neue',
  'Helvetica',
  'System',
];

let cachedLabelFont: SkFont | null | undefined;
let cachedValueFont: SkFont | null | undefined;

function loadFonts() {
  if (cachedLabelFont !== undefined) return;
  try {
    const mgr = Skia.FontMgr.System();
    let labelTypeface = null;
    for (const family of FALLBACK_FAMILIES) {
      try {
        const tf = mgr.matchFamilyStyle(family, { weight: 600, slant: 0, width: 5 });
        if (tf) { labelTypeface = tf; break; }
      } catch { /* try next */ }
    }
    let valueTypeface = null;
    for (const family of FALLBACK_FAMILIES) {
      try {
        const tf = mgr.matchFamilyStyle(family, { weight: 500, slant: 0, width: 5 });
        if (tf) { valueTypeface = tf; break; }
      } catch { /* try next */ }
    }
    cachedLabelFont = labelTypeface ? Skia.Font(labelTypeface, 13) : null;
    cachedValueFont = valueTypeface ? Skia.Font(valueTypeface, 12) : null;
  } catch {
    cachedLabelFont = null;
    cachedValueFont = null;
  }
}

// ─── Component ────────────────────────────────────────────────────────────────

export interface PentagonAxis {
  /** Localised label shown next to the vertex, e.g. '開放性' / 'Openness'. */
  label: string;
  /** Normalised 0..1 value */
  value: number;
}

export interface PentagonChartProps {
  /** Exactly 5 axes — order matters (drawn clockwise from top). */
  axes: [PentagonAxis, PentagonAxis, PentagonAxis, PentagonAxis, PentagonAxis];
  character?: MirrorCharacter | null;
  /** Caller-supplied ref used to capture the Canvas as an image (sharing). */
  canvasRef?: RefObject<CanvasRef | null>;
}

export function PentagonChart({ axes, character, canvasRef }: PentagonChartProps) {
  loadFonts();
  const labelFont = cachedLabelFont ?? null;
  const valueFont = cachedValueFont ?? null;

  // Value-fill path
  const valuePath = useMemo(() => {
    const p = Skia.Path.Make();
    axes.forEach(({ value }, i) => {
      const clamped = Math.max(0, Math.min(1, value));
      const { x, y } = ptAt(R_OUTER * clamped, i);
      if (i === 0) p.moveTo(x, y); else p.lineTo(x, y);
    });
    p.close();
    return p;
  }, [axes]);

  return (
    <View style={styles.wrap}>
      <Canvas ref={canvasRef} style={{ width: CW, height: CW, backgroundColor: M.paper }}>
        {/* grid + spokes (faint) */}
        <Path path={GRID_PATH}   color={M.ink}    style="stroke" strokeWidth={0.5} opacity={0.18} />
        <Path path={SPOKES_PATH} color={M.ink}    style="stroke" strokeWidth={0.5} opacity={0.18} />
        {/* value polygon */}
        <Path path={valuePath}   color={M.accent} style="fill"   opacity={0.28} />
        <Path path={valuePath}   color={M.accent} style="stroke" strokeWidth={2} />
        {/* outer pentagon border */}
        <Path path={OUTER_PATH}  color={M.ink}    style="stroke" strokeWidth={1} />
        {/* center avatar — drawn directly on the polygon; the previous
            backdrop disk was removed per user request so the avatar sits
            flush on the chart with the accent fill showing through. */}
        <Group transform={[{ translateX: AV_TX }, { translateY: AV_TY }, { scale: AV_SCALE }]}>
          <MirrorAvatar state="idle" x={0} y={0} character={character ?? undefined} />
        </Group>

        {/* Axis labels + numeric values */}
        {labelFont && valueFont && axes.map(({ label, value }, i) => {
          const lp = LABEL_POSITIONS[i];
          const pct = Math.round(value * 100);
          const valueText = String(pct);
          const labelWidth = labelFont.measureText(label).width;
          const valueWidth = valueFont.measureText(valueText).width;
          // Anchor: right-side vertices → text ends at lp.x (extends left toward edge)
          //         left-side vertices  → text starts at lp.x (extends right toward edge)
          //         top/bottom centers  → centered at lp.x
          const isRight = lp.x > CX + 14;
          const isLeft  = lp.x < CX - 14;
          const labelX = isRight ? lp.x - labelWidth : isLeft ? lp.x : lp.x - labelWidth / 2;
          const valueX = isRight ? lp.x - valueWidth : isLeft ? lp.x : lp.x - valueWidth / 2;
          // Top vertex: stack label + value upward from lp.y; others: center vertically on lp.y
          const isTop = !isRight && !isLeft && lp.y < CY;
          const labelY = isTop ? lp.y - 4  : lp.y - 2;
          const valueY = isTop ? lp.y + 11 : lp.y + 13;
          return (
            <Group key={label}>
              <SkText x={labelX} y={labelY} text={label}     font={labelFont} color={M.ink} />
              <SkText x={valueX} y={valueY} text={valueText} font={valueFont} color={M.ink} opacity={0.85} />
            </Group>
          );
        })}
      </Canvas>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    alignItems: 'center',
    paddingVertical: 6,
  },
});
