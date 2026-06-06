import { authedFetch } from './api';

export interface EpisodicMemory {
  id: string;
  memory_type: 'fact' | 'emotion' | 'preference' | 'unresolved' | 'milestone';
  content: string;
  importance: number;
  emotional_arousal?: number;
}

export async function extractMemoryFromCaption(captionId: string) {
  return authedFetch<{ extracted: number; memories: EpisodicMemory[] }>({
    path: '/api/memory/extract',
    body: { captionId },
  });
}

export async function recallMemories(currentMessage: string, limit = 5) {
  return authedFetch<{ recalled: EpisodicMemory[]; context: string }>({
    path: '/api/memory/recall',
    body: { currentMessage, limit },
  });
}
