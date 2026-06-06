/**
 * ListeningWaves — pixel-art speaker-icon arcs on each side of the avatar's
 * head while the scene is in 'listening' state. Targets image #7 / image
 * #12 ⑤ "聽你說話 / 傾聽中" reference look: clear `((( head )))` cascade,
 * unambiguously OUTSIDE the head, in solid black to match ThinkingDots.
 *
 * Each arc is a curved column of pixel squares — symmetric V-shape offsets
 * so the row closest to (cy) peaks outward and the top/bottom rows curl
 * back toward the head, giving the recognisable parenthesis silhouette.
 *
 * Three arcs per ear with decreasing height (5 → 3 → 1) draw an
 * outward-decaying sound wave. Staggered fade-pulse animation makes the
 * three arcs cascade from head outward.
 */
import { Rect } from '@shopify/react-native-skia';
import React from 'react';
import {
  cancelAnimation,
  useDerivedValue,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';

import { M } from '@/constants/theme';

interface Props {
  active: boolean;
  /** Avatar head horizontal centre (canvas coords). */
  cx: number;
  /** Avatar head vertical centre. */
  cy: number;
}

const PX = 5;              // larger square for legibility (was 4 — too subtle)
const HEAD_HALF_W = 50;    // 32 head + 18 margin so the inner arc clearly clears the cheek
const ARC_GAP = 10;        // horizontal gap between successive arcs
const STAGGER_MS = 220;    // delay between adjacent arcs — cascade speed

// (rows, curveAmt) per arc, inner → outer.
const ARC_CONFIGS = [
  { rows: 5, curveAmt: 2 }, // ▌ shape, tallest, closest to head
  { rows: 3, curveAmt: 1 }, // smaller arc
  { rows: 1, curveAmt: 0 }, // single pixel "tail" furthest from head
] as const;

// V-shape curve: pixel at row i is offset by (curveAmt - distFromCentre)
// outward in x. Result for (5, 2): [0, 1, 2, 1, 0] — middle row peaks
// furthest from the head, top/bottom curl back, drawing a `)` silhouette
// on the right ear (mirror to get `(` on the left).
function buildArcOffsets(rows: number, curveAmt: number): number[] {
  const peak = (rows - 1) / 2;
  return Array.from({ length: rows }, (_, i) =>
    Math.max(0, curveAmt - Math.abs(i - peak)),
  );
}

interface ArcProps {
  active: boolean;
  /** x coordinate of the row closest to the head (column 0 of the curve). */
  baseX: number;
  /** +1 = right ear (curve peak extends rightward), -1 = left ear (mirror). */
  side: 1 | -1;
  cy: number;
  rows: number;
  curveAmt: number;
  delay: number;
}

function Arc({ active, baseX, side, cy, rows, curveAmt, delay }: ArcProps) {
  const v = useSharedValue(0);

  React.useEffect(() => {
    if (active) {
      // Same envelope shape ThinkingDots uses: fade-in, fade-out, hold,
      // looped indefinitely. Staggering across arcs makes the cascade
      // visibly travel outward instead of all three pulsing in unison.
      v.value = withDelay(
        delay,
        withRepeat(
          withSequence(
            withTiming(1, { duration: 300 }),
            withTiming(0, { duration: 300 }),
            withTiming(0, { duration: 260 }),
          ),
          -1,
        ),
      );
    } else {
      cancelAnimation(v);
      v.value = withTiming(0, { duration: 150 });
    }
  }, [active, delay, v]);

  const opacity = useDerivedValue(() => v.value);
  const offsets = React.useMemo(
    () => buildArcOffsets(rows, curveAmt),
    [rows, curveAmt],
  );

  const startY = cy - (rows * PX) / 2;
  return (
    <>
      {offsets.map((dx, i) => (
        <Rect
          key={i}
          x={baseX + side * dx * PX}
          y={startY + i * PX}
          width={PX}
          height={PX}
          color={M.ink}
          opacity={opacity}
        />
      ))}
    </>
  );
}

export function ListeningWaves({ active, cx, cy }: Props) {
  // Cumulative base x positions for the 3 arcs on each ear. Inner arc's
  // base sits at HEAD_HALF_W from cx; each subsequent arc steps outward
  // by its predecessor's curve depth + ARC_GAP so they never touch.
  let rightBase = cx + HEAD_HALF_W;
  let leftBase = cx - HEAD_HALF_W - PX; // pixel WIDTH is PX → left arc's rightmost edge sits at -HEAD_HALF_W

  return (
    <>
      {ARC_CONFIGS.map((cfg, i) => {
        const rBase = rightBase;
        const lBase = leftBase;
        // Advance bases by this arc's max horizontal extent + gap for next iter
        rightBase += cfg.curveAmt * PX + ARC_GAP + PX;
        leftBase -= cfg.curveAmt * PX + ARC_GAP + PX;
        return (
          <React.Fragment key={i}>
            <Arc
              active={active}
              baseX={rBase}
              side={1}
              cy={cy}
              rows={cfg.rows}
              curveAmt={cfg.curveAmt}
              delay={i * STAGGER_MS}
            />
            <Arc
              active={active}
              baseX={lBase}
              side={-1}
              cy={cy}
              rows={cfg.rows}
              curveAmt={cfg.curveAmt}
              delay={i * STAGGER_MS}
            />
          </React.Fragment>
        );
      })}
    </>
  );
}
