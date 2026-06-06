/**
 * POST /api/memory/recall
 *
 * Two input shapes:
 *
 *   A) Mind Post scoped (legacy):
 *      Body: { mindPostId, userId, currentMessage }
 *      No auth, no credit charge. Returns top-5 relevant memories scoped
 *      to one mind post.
 *
 *   B) User scoped (mirror-app):
 *      Body: { currentMessage, limit? }
 *      Bearer auth required. Recalls across ALL of the user's episodic
 *      memories, ranked by retention_score (LUFY). Charges
 *      CREDIT_COST.memory_recall.
 *
 * Both paths increment recall_count + last_recalled_at on returned rows
 * so they resist decay.
 */

import { NextRequest, NextResponse } from 'next/server';
import { GoogleGenAI } from '@google/genai';
import { createServerSupabase } from '@/lib/supabase-server';
import { createApiSupabase, createServiceSupabase } from '@/lib/supabase-api';
import { getAuthedUser } from '@/lib/voice/auth';
import {
  chargeCredits,
  CREDIT_COST,
  InsufficientCreditsError,
} from '@/lib/credits';

type MemoryRow = {
  id: string;
  memory_type: string;
  content: string;
  importance: number;
  recall_count: number;
};

export async function POST(request: NextRequest) {
  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  // Path A — legacy Mind Post scoped. No auth, no credit (matches existing callers).
  if (typeof body.mindPostId === 'string' && typeof body.userId === 'string') {
    return recallForMindPost(body as { mindPostId: string; userId: string; currentMessage: string });
  }

  // Path B — user scoped (mirror-app). Bearer auth + credit charge.
  return recallForUser(request, body as { currentMessage?: string; limit?: number });
}

// ──────────────────────────────────────────────────────────────────────────────
async function recallForMindPost(body: { mindPostId: string; userId: string; currentMessage: string }) {
  const { mindPostId, userId, currentMessage } = body;
  if (!mindPostId || !userId || !currentMessage) {
    return NextResponse.json({ error: 'Missing required fields' }, { status: 400 });
  }

  const supabase = await createServerSupabase();
  const { data: memories } = await supabase
    .from('mind_post_memories')
    .select('id, memory_type, content, importance, recall_count')
    .eq('mind_post_id', mindPostId)
    .eq('user_id', userId)
    .order('importance', { ascending: false })
    .limit(50);

  return respondWithMemories(supabase, memories ?? [], currentMessage);
}

// ──────────────────────────────────────────────────────────────────────────────
async function recallForUser(
  request: NextRequest,
  body: { currentMessage?: string; limit?: number },
) {
  const user = await getAuthedUser(request);
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const currentMessage = body.currentMessage;
  if (!currentMessage) {
    return NextResponse.json({ error: 'Missing currentMessage' }, { status: 400 });
  }
  const limit = Math.min(Math.max(body.limit ?? 5, 1), 10);

  let charge;
  try {
    charge = await chargeCredits({
      userId: user.id,
      operation: 'memory_recall',
      amount: CREDIT_COST.memory_recall,
    });
  } catch (e) {
    if (e instanceof InsufficientCreditsError) {
      return NextResponse.json(
        { error: 'INSUFFICIENT_CREDITS', balance: e.balance, resets_at: e.resets_at },
        { status: 402 },
      );
    }
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }

  const supabase = createServiceSupabase();
  // Pull top 50 by retention_score (LUFY generated column) — Gemini selector narrows to `limit`.
  const { data: memories } = await supabase
    .from('mind_post_memories')
    .select('id, memory_type, content, importance, recall_count')
    .eq('user_id', user.id)
    .order('retention_score', { ascending: false, nullsFirst: false })
    .limit(50);

  return respondWithMemories(supabase, memories ?? [], currentMessage, limit, {
    'X-Credits-Remaining': String(charge.balance_after),
    'X-Credits-Resets-At': charge.resets_at,
  });
}

// ──────────────────────────────────────────────────────────────────────────────
async function respondWithMemories(
  supabase: ReturnType<typeof createApiSupabase>,
  memories: MemoryRow[],
  currentMessage: string,
  limit = 5,
  extraHeaders: Record<string, string> = {},
) {
  if (!memories.length) {
    return NextResponse.json({ recalled: [], context: '' }, { headers: extraHeaders });
  }

  let selected: MemoryRow[];
  if (memories.length <= limit) {
    selected = memories;
  } else {
    const genai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY! });
    const memoryList = memories
      .map((m, i) => `${i}. [${m.memory_type}] ${m.content} (importance: ${m.importance})`)
      .join('\n');

    try {
      const response = await genai.models.generateContent({
        model: 'gemini-2.5-flash',
        contents: [{
          role: 'user',
          parts: [{
            text: `Given the user's message, select the most relevant memories (max ${limit}).

Current message: "${currentMessage}"

Available memories:
${memoryList}

Output JSON: {"selected": [0, 3, 7]}
If nothing relevant, return {"selected": []}`,
          }],
        }],
        config: { responseMimeType: 'application/json', maxOutputTokens: 100 },
      });

      const selection = JSON.parse(response.text || '{"selected": []}');
      selected = ((selection.selected ?? []) as number[])
        .filter((i) => i >= 0 && i < memories.length)
        .map((i) => memories[i]);
    } catch (e) {
      console.error('Memory selector failed, falling back to top-N by importance:', e);
      selected = memories.slice(0, limit);
    }
  }

  if (selected.length > 0) {
    // Increment recall_count + last_recalled_at in one batch.
    // Reset unused_count to 0 because this memory was just used.
    await Promise.all(
      selected.map((m) =>
        supabase
          .from('mind_post_memories')
          .update({
            last_recalled_at: new Date().toISOString(),
            recall_count: (m.recall_count ?? 0) + 1,
            unused_count: 0,
          })
          .eq('id', m.id),
      ),
    );
  }

  return NextResponse.json(
    { recalled: selected, context: formatMemories(selected) },
    { headers: extraHeaders },
  );
}

function formatMemories(memories: MemoryRow[]): string {
  if (!memories.length) return '';
  const lines = memories.map((m) => `- [${m.memory_type}] ${m.content}`);
  return `\n\nYou remember these things about this user from past conversations:\n${lines.join('\n')}\nUse these memories naturally — reference them when relevant but don't force them.`;
}
