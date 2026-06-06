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
  cx: number;
  y: number;
}

const DOT = 6;
const GAP = 6;

interface DotProps {
  active: boolean;
  x: number;
  y: number;
  delay: number;
}

function Dot({ active, x, y, delay }: DotProps) {
  const v = useSharedValue(0);

  React.useEffect(() => {
    if (active) {
      v.value = withDelay(
        delay,
        withRepeat(
          withSequence(
            withTiming(1, { duration: 300 }),
            withTiming(0, { duration: 300 }),
            withTiming(0, { duration: 300 }),
          ),
          -1,
        ),
      );
    } else {
      cancelAnimation(v);
      v.value = withTiming(0, { duration: 150 });
    }
  }, [active, delay, v]);

  const offsetY = useDerivedValue(() => y - v.value * 8);
  const w = useDerivedValue(() => DOT + v.value * 2);

  return <Rect x={x} y={offsetY} width={w} height={DOT} color={M.ink} />;
}

export function ThinkingDots({ active, cx, y }: Props) {
  const total = 3 * DOT + 2 * GAP;
  const startX = cx - total / 2;

  return (
    <>
      <Dot active={active} x={startX} y={y} delay={0} />
      <Dot active={active} x={startX + DOT + GAP} y={y} delay={150} />
      <Dot active={active} x={startX + 2 * (DOT + GAP)} y={y} delay={300} />
    </>
  );
}
