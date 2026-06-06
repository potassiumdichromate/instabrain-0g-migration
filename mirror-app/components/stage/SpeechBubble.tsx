import { Group, Path, Rect, Skia } from '@shopify/react-native-skia';
import React from 'react';
import {
  useDerivedValue,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';

import { M } from '@/constants/theme';

interface Props {
  active: boolean;
  /** When false, draw the bubble but skip the placeholder dots — caller is
   *  rendering real text via an RN overlay above the canvas. */
  showDots?: boolean;
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Classic 8-bit speech bubble: thick black border, paper fill, pointed tail. */
export function SpeechBubble({ active, showDots = true, x, y, width, height }: Props) {
  const scale = useSharedValue(0);

  React.useEffect(() => {
    scale.value = withTiming(active ? 1 : 0, { duration: active ? 180 : 120 });
  }, [active, scale]);

  const transform = useDerivedValue(() => [
    { translateX: x + width / 2 },
    { translateY: y + height / 2 },
    { scale: scale.value },
    { translateX: -(x + width / 2) },
    { translateY: -(y + height / 2) },
  ]);

  const opacity = useDerivedValue(() => scale.value);

  const tail = React.useMemo(() => {
    const p = Skia.Path.Make();
    const tx = x + width * 0.2;
    const ty = y + height;
    p.moveTo(tx, ty);
    p.lineTo(tx + 8, ty);
    p.lineTo(tx + 4, ty + 10);
    p.close();
    return p;
  }, [x, y, width, height]);

  return (
    <Group transform={transform} opacity={opacity}>
      {/* outer ink border */}
      <Rect x={x} y={y} width={width} height={height} color={M.ink} />
      {/* inner paper */}
      <Rect
        x={x + 3}
        y={y + 3}
        width={width - 6}
        height={height - 6}
        color={M.paper}
      />
      {/* text placeholder: three dots — hidden when caller supplies real text */}
      {showDots && (
        <>
          <Rect x={x + width / 2 - 14} y={y + height / 2 - 2} width={5} height={5} color={M.ink} />
          <Rect x={x + width / 2 - 2} y={y + height / 2 - 2} width={5} height={5} color={M.ink} />
          <Rect x={x + width / 2 + 10} y={y + height / 2 - 2} width={5} height={5} color={M.ink} />
        </>
      )}
      {/* tail */}
      <Path path={tail} color={M.ink} />
    </Group>
  );
}
