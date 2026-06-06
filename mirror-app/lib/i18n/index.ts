import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Localization from 'expo-localization';
import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';

import en from './locales/en';
import ja from './locales/ja';
import zhTW from './locales/zh-TW';

const STORAGE_KEY = 'mirror.locale';

/** v3 (Day 5, 2026-04-26): added 'ja' for Japanese support — used by both
 *  the UI language picker and the cross-lingual interview practice flow. */
export type SupportedLocale = 'en' | 'zh-TW' | 'ja';

function detectInitialLocale(): SupportedLocale {
  const locales = Localization.getLocales();
  const tag = (locales[0]?.languageTag ?? 'en').toLowerCase();
  if (tag.startsWith('zh')) return 'zh-TW';
  if (tag.startsWith('ja')) return 'ja';
  return 'en';
}

export async function bootstrapI18n(): Promise<SupportedLocale> {
  // AsyncStorage on Expo Go new-arch occasionally hangs; race with a 2s
  // timeout so bootstrap can finish even when the native module is slow.
  let stored: SupportedLocale | null = null;
  try {
    stored = (await Promise.race([
      AsyncStorage.getItem(STORAGE_KEY),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 2000)),
    ])) as SupportedLocale | null;
  } catch {
    /* fall through to device-detected locale */
  }
  // v3: validate stored value (legacy may not be in new union)
  const validStored: SupportedLocale | null =
    stored === 'en' || stored === 'zh-TW' || stored === 'ja' ? stored : null;
  const initial = validStored ?? detectInitialLocale();

  await i18n.use(initReactI18next).init({
    resources: {
      en: { translation: en },
      'zh-TW': { translation: zhTW },
      ja: { translation: ja },
    },
    lng: initial,
    fallbackLng: 'en',
    interpolation: { escapeValue: false },
    compatibilityJSON: 'v3',
  });

  return initial;
}

export async function setLocale(locale: SupportedLocale): Promise<void> {
  await AsyncStorage.setItem(STORAGE_KEY, locale);
  await i18n.changeLanguage(locale);
}

export default i18n;
