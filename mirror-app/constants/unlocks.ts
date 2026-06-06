/**
 * LV / Unlock system — see doc/DESIGN_SYSTEM.md §9
 * LV = floor(sqrt(total_seconds / 30))
 */

export interface Unlock {
  lv: number;
  /** i18n key → unlocks.[id].name */
  nameKey: string;
  type: 'character' | 'scenario' | 'wardrobe' | 'audio' | 'feature';
}

export const UNLOCKS: readonly Unlock[] = [
  { lv: 1, nameKey: 'unlocks.character.name', type: 'character' },
  { lv: 2, nameKey: 'unlocks.interview.name', type: 'scenario' },
  { lv: 3, nameKey: 'unlocks.suit.name', type: 'wardrobe' },
  { lv: 4, nameKey: 'unlocks.report.name', type: 'scenario' },
  { lv: 5, nameKey: 'unlocks.theme.name', type: 'audio' },
  { lv: 7, nameKey: 'unlocks.glowMic.name', type: 'wardrobe' },
  { lv: 8, nameKey: 'unlocks.friends.name', type: 'feature' },
  { lv: 9, nameKey: 'unlocks.portraitWarp.name', type: 'feature' },
  { lv: 10, nameKey: 'unlocks.archivePro.name', type: 'feature' },
] as const;

export function secondsForLv(lv: number): number {
  return lv * lv * 30;
}

export function lvFromSeconds(seconds: number): number {
  if (seconds < 30) return 0;
  return Math.floor(Math.sqrt(seconds / 30));
}

export function secondsToNextLv(seconds: number): number {
  const currentLv = lvFromSeconds(seconds);
  return secondsForLv(currentLv + 1) - seconds;
}

export function lvProgress(seconds: number): number {
  const currentLv = lvFromSeconds(seconds);
  const current = secondsForLv(currentLv);
  const next = secondsForLv(currentLv + 1);
  if (next === current) return 1;
  return Math.min(1, Math.max(0, (seconds - current) / (next - current)));
}
