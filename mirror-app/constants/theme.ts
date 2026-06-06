/**
 * Mirror design tokens — see doc/DESIGN_SYSTEM.md
 * For non-className contexts (reanimated, inline styles, gestures).
 */

export const M = {
  bg: '#EFEBDE',
  paper: '#F5F1E4',
  ink: '#1A1A1A',
  inkHalf: '#1A1A1A80',
  accent: '#FF4A1C',
  accentTint: '#FF4A1C1A',
  gbGreen: '#9BBC0F',
} as const;

export const BORDER = 2;
export const RADIUS = 0;
export const SHADOW = { offsetX: 2, offsetY: 2, color: M.ink } as const;

export const SPACE = {
  s1: 4,
  s2: 8,
  s3: 16,
  s4: 24,
  s5: 40,
} as const;

/** Font family names — registered via expo-font in app/_layout.tsx */
export const FONTS = {
  pixelTitle: 'PressStart2P',
  pixelEn: 'PixeloidSans',
  pixelZh: 'FusionPixel12',
  numeric: 'DSEG7Classic',
  system: undefined, // fallback
} as const;
