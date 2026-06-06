import React from 'react';
import { Text, TextProps, StyleSheet } from 'react-native';

import { FONTS, M } from '@/constants/theme';

type Variant = 'title' | 'body' | 'numeric' | 'caption';

export interface PixelTextProps extends TextProps {
  variant?: Variant;
  /** explicit language hint — otherwise detect via character set */
  lang?: 'en' | 'zh';
}

function looksChinese(input: unknown): boolean {
  if (typeof input !== 'string') return false;
  return /[\u4e00-\u9fff]/.test(input);
}

const SIZES: Record<Variant, { size: number; line: number }> = {
  title: { size: 16, line: 22 },
  body: { size: 13, line: 18 },
  numeric: { size: 20, line: 24 },
  caption: { size: 11, line: 15 },
};

export function PixelText({
  variant = 'body',
  lang,
  style,
  children,
  ...rest
}: PixelTextProps) {
  const isZh = lang ? lang === 'zh' : looksChinese(children);
  const fontFamily =
    variant === 'numeric'
      ? FONTS.numeric
      : variant === 'title'
      ? FONTS.pixelTitle
      : isZh
      ? FONTS.pixelZh
      : FONTS.pixelEn;

  const { size, line } = SIZES[variant];

  return (
    <Text
      {...rest}
      style={[
        styles.base,
        { fontFamily, fontSize: size, lineHeight: line },
        style,
      ]}
    >
      {children}
    </Text>
  );
}

const styles = StyleSheet.create({
  base: {
    color: M.ink,
    includeFontPadding: false,
  },
});
