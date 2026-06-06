/**
 * Locale mapping helpers shared across TTS / LLM call sites.
 *
 * Mirror locales: 'en' | 'zh-TW' | 'ja'
 *
 * - Fish Audio s2-pro `language`: ISO codes 'en' | 'zh' | 'ja'
 * - Gemini prompt label (for "respond in X" instructions): 'English' | '繁體中文' | '日本語'
 *
 * Centralise here so a new locale doesn't have to update 5 call sites.
 *
 * Mirror of mirror-app/lib/locale.ts — keep in sync.
 */

export type SupportedLocaleCode = 'en' | 'zh-TW' | 'ja';

export function normaliseLocale(input: string | null | undefined): SupportedLocaleCode {
  if (!input) return 'en';
  const lower = input.toLowerCase();
  if (lower.startsWith('ja')) return 'ja';
  if (lower.startsWith('zh')) return 'zh-TW';
  return 'en';
}

export function fishLanguageCode(locale: SupportedLocaleCode): 'en' | 'zh' | 'ja' {
  return locale === 'ja' ? 'ja' : locale === 'zh-TW' ? 'zh' : 'en';
}

export function geminiLanguageLabel(locale: SupportedLocaleCode): string {
  return locale === 'ja' ? '日本語' : locale === 'zh-TW' ? '繁體中文' : 'English';
}

/**
 * Heuristic language detection from text content. Use when the caller
 * didn't pass an explicit `locale` (e.g. tts-stream with legacy clients).
 * Counts CJK chars; >=30% Japanese-specific kana → ja, else >=10% CJK → zh-TW.
 */
export function detectLocaleFromText(text: string): SupportedLocaleCode {
  if (!text) return 'en';
  let kana = 0;
  let cjk = 0;
  for (const ch of text) {
    const code = ch.charCodeAt(0);
    // Hiragana 3040-309F, Katakana 30A0-30FF — Japanese-specific
    if ((code >= 0x3040 && code <= 0x309F) || (code >= 0x30A0 && code <= 0x30FF)) {
      kana += 1;
    }
    // CJK Unified Ideographs 4E00-9FFF
    if (code >= 0x4E00 && code <= 0x9FFF) {
      cjk += 1;
    }
  }
  const total = [...text].length;
  if (total === 0) return 'en';
  if (kana / total >= 0.05) return 'ja';
  if ((cjk + kana) / total >= 0.10) return 'zh-TW';
  return 'en';
}
