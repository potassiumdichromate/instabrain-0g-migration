import AsyncStorage from '@react-native-async-storage/async-storage';

import { lvFromSeconds } from '@/constants/unlocks';

export interface Take {
  id: string;
  createdAt: number; // epoch ms
  durationSec: number;
  localUri: string; // file:// path — may be cleared after server-side caption
  title?: string;
  scenarioId?: string;
  // Caption metadata (populated after /api/voice/caption returns)
  captionId?: string;
  transcript?: string;
  dominantTags?: string[];
  pace?: string;
  energyArc?: string;
}

const KEY = 'mirror.takes';

export async function listTakes(): Promise<Take[]> {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    if (!raw) return [];
    return JSON.parse(raw) as Take[];
  } catch {
    return [];
  }
}

export async function addTake(t: Omit<Take, 'id' | 'createdAt'>): Promise<Take> {
  const take: Take = { ...t, id: String(Date.now()), createdAt: Date.now() };
  const list = await listTakes();
  list.unshift(take);
  await AsyncStorage.setItem(KEY, JSON.stringify(list));
  return take;
}

export async function removeTake(id: string): Promise<void> {
  const list = await listTakes();
  await AsyncStorage.setItem(KEY, JSON.stringify(list.filter((t) => t.id !== id)));
}

export async function totalSeconds(): Promise<number> {
  const list = await listTakes();
  return list.reduce((sum, t) => sum + t.durationSec, 0);
}

export async function currentLv(): Promise<number> {
  return lvFromSeconds(await totalSeconds());
}
