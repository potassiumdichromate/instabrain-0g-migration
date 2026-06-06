import { Rect } from '@shopify/react-native-skia';
import React from 'react';
import {
  cancelAnimation,
  useDerivedValue,
  useSharedValue,
  withRepeat,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';

import { M } from '@/constants/theme';

interface Props {
  active: boolean;
  cx: number;
  baselineY: number;
}

const BARS = 8;
const BAR_W = 6;
const GAP = 4;
const MAX_H = 40;

/** Gauss-ish envelope: taller in center, shorter at edges. */
const envelope = (i: number) => {
  const mid = (BARS - 1) / 2;
  const d = Math.abs(i - mid) / mid;
  return 1 - 0.5 * d * d;
};

interface BarProps {
  active: boolean;
  x: number;
  baselineY: number;
  index: number;
}

function Bar({ active, x, baselineY, index }: BarProps) {
  const osc = useSharedValue(0);

  React.useEffect(() => {
    if (active) {
      const period = 280 + (index % 4) * 90;
      osc.value = withRepeat(withTiming(1, { duration: period }), -1, true);
    } else {
      cancelAnimation(osc);
      osc.value = withTiming(0, { duration: 220 });
    }
  }, [active, index, osc]);

  const env = envelope(index);
  const h = useDerivedValue(() => Math.max(2, osc.value * MAX_H * env));
  const y = useDerivedValue(() => baselineY - h.value);

  return <Rect x={x} y={y} width={BAR_W} height={h} color={M.ink} />;
}

export function WaveformBars({ active, cx, baselineY }: Props) {
  const totalWidth = BARS * BAR_W + (BARS - 1) * GAP;
  const startX = cx - totalWidth / 2;

  return (
    <>
      {Array.from({ length: BARS }).map((_, i) => (
        <Bar
          key={i}
          active={active}
          x={startX + i * (BAR_W + GAP)}
          baselineY={baselineY}
          index={i}
        />
      ))}
    </>
  );
}
