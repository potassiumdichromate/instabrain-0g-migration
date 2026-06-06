/**
 * POST /api/memory/decay — daily cron.
 *
 * Sweeps ALL users' episodic memories and applies the LUFY forgetting curve:
 *
 *   1. Bump unused_count by 1 for memories not recalled in the last 24h.
 *      (Higher unused_count → lower retention_score on next read.)
 *   2. For each non-milestone memory, compute current retention probability:
 *        P(t) = exp(-hours_elapsed / (0.33 * max(S, 0.1) * 168))
 *      where S is the generated retention_score column.
 *      - P < 0.1  → delete (forgotten)
 *      - 0.1..0.8 → decay importance ← importance * P
 *      - P >= 0.8 → preserve
 *
 * Auth: CRON_SECRET bearer token. Vercel Cron adds this automatically via
 *   the `headers` field in vercel.json cron config. Local: set header
 *   manually (`curl -H "Authorization: Bearer $CRON_SECRET"`).
 *
 * Cost: free (no LLM calls, all DB). Scales linearly with memory count.
 */

import { NextRequest, NextResponse } from 'next/server';
import { createServiceSupabase } from '@/lib/supabase-api';

// Vercel cron can be slow on large sweeps; raise the limit.
export const maxDuration = 300;

const FORGETTING_THRESHOLD = 0.1;
const HOURS_PER_WEEK = 168;
const BATCH_SIZE = 1000;

interface MemoryRow {
  id: string;
  memory_type: string;
  importance: number;
  emotional_arousal: number | null;
  recall_count: number;
  unused_count: number;
  created_at: string;
  last_recalled_at: string | null;
}

function retentionProbability(m: MemoryRow): number {
  if (m.memory_type === 'milestone') return 1.0;

  const hoursSince = m.last_recalled_at
    ? (Date.now() - new Date(m.last_recalled_at).getTime()) / 3_600_000
    : (Date.now() - new Date(m.created_at).getTime()) / 3_600_000;

  const S =
    2.13 * m.importance
    + 1.50 * (m.emotional_arousal ?? 0.3)
    + 0.63 * Math.max(0, m.recall_count - 1)
    - 2.25 * m.unused_count;

  const clampedS = Math.max(S, 0.1);
  return Math.exp(-hoursSince / (0.33 * clampedS * HOURS_PER_WEEK));
}

export async function POST(req: NextRequest) {
  // Auth — cron secret bearer.
  const authHeader = req.headers.get('authorization') ?? '';
  const expected = `Bearer ${process.env.CRON_SECRET ?? ''}`;
  if (!process.env.CRON_SECRET || authHeader !== expected) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const supabase = createServiceSupabase();

  // Batched fetch-and-update pass. PostgREST cannot do `col = col + 1` in a
  // single UPDATE, so we fetch BATCH_SIZE rows at a time, compute retention
  // and unused-count increment client-side, and push back per-row updates.
  let offset = 0;
  let totalDeleted = 0;
  let totalDecayed = 0;
  let totalBumped = 0;
  let totalPreserved = 0;
  let totalSeen = 0;

  for (;;) {
    const { data: batch, error } = await supabase
      .from('mind_post_memories')
      .select('id, memory_type, importance, emotional_arousal, recall_count, unused_count, created_at, last_recalled_at')
      .neq('memory_type', 'milestone')
      .range(offset, offset + BATCH_SIZE - 1);

    if (error) {
      return NextResponse.json(
        { error: `Decay fetch failed: ${error.message}` },
        { status: 500 },
      );
    }
    if (!batch || batch.length === 0) break;
    totalSeen += batch.length;

    const toDelete: string[] = [];
    const toBump: string[] = [];
    const toDecay: { id: string; newImportance: number; bumpUnused: boolean }[] = [];

    for (const row of batch as MemoryRow[]) {
      const unusedBump = !row.last_recalled_at || new Date(row.last_recalled_at).getTime() < Date.now() - 24 * 3_600_000;
      const P = retentionProbability(row);
      if (P < FORGETTING_THRESHOLD) {
        toDelete.push(row.id);
      } else if (P < 0.8) {
        toDecay.push({ id: row.id, newImportance: row.importance * P, bumpUnused: unusedBump });
      } else if (unusedBump) {
        toBump.push(row.id);
        totalPreserved++;
      } else {
        totalPreserved++;
      }
    }

    if (toDelete.length) {
      await supabase.from('mind_post_memories').delete().in('id', toDelete);
      totalDeleted += toDelete.length;
    }
    // Bump unused_count on preserved-but-unused memories.
    for (const id of toBump) {
      await supabase
        .from('mind_post_memories')
        .update({ unused_count: (batch.find((r) => r.id === id) as MemoryRow).unused_count + 1 })
        .eq('id', id);
    }
    totalBumped += toBump.length;
    // Decay importance.
    for (const d of toDecay) {
      const row = batch.find((r) => r.id === d.id) as MemoryRow;
      await supabase
        .from('mind_post_memories')
        .update({
          importance: d.newImportance,
          unused_count: d.bumpUnused ? row.unused_count + 1 : row.unused_count,
        })
        .eq('id', d.id);
    }
    totalDecayed += toDecay.length;

    if (batch.length < BATCH_SIZE) break;
    offset += BATCH_SIZE;
  }

  return NextResponse.json({
    scanned: totalSeen,
    deleted: totalDeleted,
    decayed: totalDecayed,
    bumped: totalBumped,
    preserved: totalPreserved,
  });
}
