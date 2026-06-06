import { Group, LinearGradient, Rect, vec } from '@shopify/react-native-skia';
import React from 'react';

import type { ScenarioId } from '@/constants/scenarios';
import { M } from '@/constants/theme';

interface Props {
  scenarioId: ScenarioId;
  width: number;
  height: number;
}

/** Per-scenario tint palette. Keeps Mirror's warm-paper aesthetic but
 *  shifts the backdrop so switching scenarios feels like a different room. */
const PALETTE: Record<ScenarioId, [string, string]> = {
  general: ['#F5F1E4', '#E8E0C8'],     // neutral paper tone
  interview: ['#EFEBE0', '#CFC8B0'],   // office beige
  report: ['#EEF1F5', '#C8D4E0'],      // boardroom cool
  friends: ['#F0EDE5', '#D8D0BC'],     // warm conversational
};

const FLOOR_H = 26;

/** Sunburst-ish radial lines + floor strip. */
export function SceneBackdrop({ scenarioId, width, height }: Props) {
  const [top, bottom] = PALETTE[scenarioId] ?? PALETTE.general;

  // radiating lines: alternating tints from center
  const rays = React.useMemo(() => {
    const cx = width / 2;
    const cy = height * 0.4;
    const n = 16;
    const out: { x1: number; y1: number; x2: number; y2: number }[] = [];
    const R = Math.max(width, height);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      out.push({
        x1: cx,
        y1: cy,
        x2: cx + Math.cos(a) * R,
        y2: cy + Math.sin(a) * R,
      });
    }
    return out;
  }, [width, height]);

  return (
    <Group>
      {/* gradient backdrop */}
      <Rect x={0} y={0} width={width} height={height}>
        <LinearGradient
          start={vec(0, 0)}
          end={vec(0, height)}
          colors={[top, bottom]}
        />
      </Rect>

      {/* soft sunburst wedges */}
      {rays.map((r, i) => (
        <Rect
          key={i}
          x={width / 2 - 1}
          y={0}
          width={2}
          height={height}
          color={i % 2 === 0 ? '#ffffff22' : '#00000008'}
          transform={[
            { rotate: (i / rays.length) * Math.PI * 2 },
            { translateY: -height * 0.1 },
          ]}
          origin={vec(width / 2, height * 0.4)}
        />
      ))}

      {/* floor ink strip */}
      <Rect x={0} y={height - FLOOR_H} width={width} height={2} color={M.ink} />
      <Rect
        x={0}
        y={height - FLOOR_H + 2}
        width={width}
        height={FLOOR_H - 2}
        color={'#00000008'}
      />
    </Group>
  );
}
