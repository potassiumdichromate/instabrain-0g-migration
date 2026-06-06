/**
 * Locale mapping helpers shared across TTS / LLM call sites.
 *
 * Mirror locales: 'en' | 'zh-TW' | 'ja'
 *
 * - Fish Audio s2-pro `language`: ISO codes 'en' | 'zh' | 'ja'
 * - Gemini prompt label (for "respond in X" instructions): 'English' | '繁體中文' | '日本語'
 *
 * Centralise here so a new locale doesn't have to update 5 call sites.
 */

export type SupportedLocaleCode = 'en' | 'zh-TW' | 'ja';

/**
 * Coerce any i18next-resolved language string to one of our 3 supported
 * codes. Accepts loose inputs like 'en-US', 'zh', 'zh-CN', 'ja-JP'.
 */
export function normaliseLocale(input: string | null | undefined): SupportedLocaleCode {
  if (!input) return 'en';
  const lower = input.toLowerCase();
  if (lower.startsWith('ja')) return 'ja';
  if (lower.startsWith('zh')) return 'zh-TW';
  return 'en';
}

/**
 * Fish Audio s2-pro `language` parameter values. Fish accepts ISO short
 * codes ('en', 'zh', 'ja'). Passing this explicitly prevents Fish from
 * defaulting to the voice clone's training language, which is the bug
 * Japanese users hit: their EN-calibrated clone made Fish output English
 * even when fed Japanese text.
 */
export function fishLanguageCode(locale: SupportedLocaleCode): 'en' | 'zh' | 'ja' {
  return locale === 'ja' ? 'ja' : locale === 'zh-TW' ? 'zh' : 'en';
}

/**
 * Human-readable language label injected into Gemini prompts:
 *   "Respond in {{label}}."
 * Use the native script form so the LLM stays in-language even when the
 * surrounding system prompt is English.
 */
export function geminiLanguageLabel(locale: SupportedLocaleCode): string {
  return locale === 'ja' ? '日本語' : locale === 'zh-TW' ? '繁體中文' : 'English';
}
