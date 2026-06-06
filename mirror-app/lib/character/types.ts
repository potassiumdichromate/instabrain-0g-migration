/**
 * MirrorCharacter — schema for an LLM-generated avatar.
 *
 * The avatar is rendered by parameterized Skia primitives (see
 * components/stage/MirrorAvatar.tsx). This schema is the contract between:
 *   • The /api/character/generate endpoint (Gemini structured output)
 *   • The Skia renderer (one branch per attribute → Rect/RoundedRect ops)
 *   • The mirror_characters DB table (`schema jsonb`)
 *
 * Design rules:
 *   • Every attribute is a closed enum (no free-form strings) so Gemini's
 *     JSON schema can constrain output and the renderer never receives
 *     unknown values.
 *   • Colors are explicit hex literals chosen to match the existing pixel
 *     palette (M.ink / M.paper / M.accent in constants/theme.ts) — adding
 *     new colors should be a deliberate visual decision, not LLM guess.
 *   • The "mouth" attribute is intentionally absent: mouth state is driven
 *     by the avatar's animation (idle/listening/thinking/speaking) and must
 *     not be customizable, otherwise the talking animation breaks.
 */

// ─── Color palettes ──────────────────────────────────────────────────────────
// Each palette is a fixed array so the renderer can map enum → hex without
// validation, and the LLM can pick from a curated list (no neon green hair).

export const SKIN_TONES = ['light', 'medium', 'tan', 'deep'] as const;
export type SkinTone = typeof SKIN_TONES[number];

export const HAIR_STYLES = ['short', 'long', 'buzz', 'curly', 'bun', 'mohawk', 'bald'] as const;
export type HairStyle = typeof HAIR_STYLES[number];

export const HAIR_COLORS = ['black', 'brown', 'blonde', 'red', 'gray', 'purple', 'pink', 'blue'] as const;
export type HairColor = typeof HAIR_COLORS[number];

export const EYE_SHAPES = ['round', 'almond', 'sleepy', 'wide'] as const;
export type EyeShape = typeof EYE_SHAPES[number];

export const EYE_COLORS = ['brown', 'black', 'blue', 'green', 'gray'] as const;
export type EyeColor = typeof EYE_COLORS[number];

export const BROW_STYLES = ['flat', 'arched', 'thick', 'thin'] as const;
export type BrowStyle = typeof BROW_STYLES[number];

export const GLASSES = ['none', 'round', 'square', 'sunglasses'] as const;
export type Glasses = typeof GLASSES[number];

export const FACIAL_HAIR = ['none', 'mustache', 'goatee', 'full_beard'] as const;
export type FacialHair = typeof FACIAL_HAIR[number];

export const OUTFIT_STYLES = ['tee', 'hoodie', 'suit', 'jacket', 'turtleneck'] as const;
export type OutfitStyle = typeof OUTFIT_STYLES[number];

export const OUTFIT_COLORS = ['black', 'white', 'navy', 'red', 'olive', 'beige', 'pink'] as const;
export type OutfitColor = typeof OUTFIT_COLORS[number];

export const ACCESSORIES = ['none', 'earring', 'headphones', 'cap', 'bowtie'] as const;
export type Accessory = typeof ACCESSORIES[number];

export const EXPRESSION_BIASES = ['neutral', 'cool', 'cheerful', 'serious'] as const;
export type ExpressionBias = typeof EXPRESSION_BIASES[number];

// ─── Tie / accent stripe ─────────────────────────────────────────────────────
// Controls the shape + color of the vertical accent between suit lapels.
// "tie" = slim stripe (brand default), "bowtie" = bow at collar,
// "scarf" = wider wrapped piece, "none" = hidden.

export const TIE_STYLES = ['tie', 'bowtie', 'scarf', 'none'] as const;
export type TieStyle = typeof TIE_STYLES[number];

// ─── Custom accessory slots ──────────────────────────────────────────────────
// 10 safe positions that pixel-grid accessories can occupy without
// overlapping the animated eye / mouth surfaces.

export const SLOT_NAMES = [
  'head_top', 'forehead', 'left_ear', 'right_ear',
  'nose', 'chin', 'neck', 'chest', 'left_cheek', 'right_cheek',
] as const;
export type SlotName = typeof SLOT_NAMES[number];

export interface CustomAccessory {
  slot: SlotName;
  /** 16×16 binary grid — 1 = filled with `color`, 0 = transparent. */
  grid: number[][];
  color: string; // hex, e.g. "#E45A2C"
}

// ─── Schema ──────────────────────────────────────────────────────────────────

export interface MirrorCharacter {
  skin: SkinTone;
  hair: { style: HairStyle; color: HairColor };
  eyes: { shape: EyeShape; color: EyeColor };
  brows: BrowStyle;
  glasses: Glasses;
  facial_hair: FacialHair;
  outfit: { style: OutfitStyle; color: OutfitColor };
  accessory: Accessory;
  expression_bias: ExpressionBias;
  /** Accent stripe / collar piece. Optional for backward compat with old DB rows. */
  tie?: { style: TieStyle; color: string };
  /** LLM-generated pixel-grid accessories keyed by slot position. */
  custom_accessories?: CustomAccessory[];
}

// ─── Default — matches the original hardcoded avatar (蔡秉叡-like) ────────────
// Used as the fallback when no character is selected and as the base
// reference for "in the style of the default Mirror" generation requests.
export const DEFAULT_CHARACTER: MirrorCharacter = {
  skin: 'medium',
  hair: { style: 'short', color: 'black' },
  eyes: { shape: 'round', color: 'black' },
  brows: 'flat',
  glasses: 'none',
  facial_hair: 'none',
  outfit: { style: 'suit', color: 'black' },
  accessory: 'none',
  expression_bias: 'neutral',
  tie: { style: 'tie', color: '#E45A2C' },
};

// Onboarding example persona — mirrored from the real Serin account
// (laiserin1212@gmail.com) in mirror_characters so the aha demo matches
// her actual avatar instead of a hand-tuned approximation.
export const SERIN_CHARACTER: MirrorCharacter = {
  skin: 'light',
  hair: { style: 'long', color: 'black' },
  eyes: { shape: 'almond', color: 'black' },
  brows: 'flat',
  glasses: 'none',
  facial_hair: 'none',
  outfit: { style: 'tee', color: 'beige' },
  accessory: 'none',
  expression_bias: 'cheerful',
  tie: { style: 'scarf', color: '#E45A2C' },
};

// ─── Color resolver — single source of truth for hex values ──────────────────
// The renderer should ONLY read colors via these maps; never hardcode hex
// inline. This keeps the palette swappable from one file.

export const SKIN_HEX: Record<SkinTone, string> = {
  light: '#F5DDC4',
  medium: '#E0BDA0',
  tan: '#C99774',
  deep: '#7C4F35',
};

export const HAIR_HEX: Record<HairColor, string> = {
  black: '#1A1A1A',
  brown: '#5C3A24',
  blonde: '#E8C77A',
  red: '#A8401E',
  gray: '#A0A0A0',
  purple: '#6E3A8A',
  pink: '#D87BB0',
  blue: '#3A5DA8',
};

export const EYE_HEX: Record<EyeColor, string> = {
  brown: '#4A2C1A',
  black: '#1A1A1A',
  blue: '#2D5DA8',
  green: '#3A7A4A',
  gray: '#7A7A7A',
};

export const OUTFIT_HEX: Record<OutfitColor, string> = {
  black: '#1A1A1A',
  white: '#F5F1E0',
  navy: '#1F3354',
  red: '#A82424',
  olive: '#5A6638',
  beige: '#C9B58D',
  pink: '#D87BB0',
};
