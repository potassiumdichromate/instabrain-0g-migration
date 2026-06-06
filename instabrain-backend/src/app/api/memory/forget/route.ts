import { NextRequest, NextResponse } from "next/server";
import { createApiSupabase } from "@/lib/supabase-api";

// LUFY forgetting curve (arXiv:2409.12524)
// Original weights: a1=2.13, a2=2.87, a3=1.50, a4=0.63, a5=2.25
// Simplified for MVP: drop perplexity (a2), keep importance, arousal, strength, unused

const FORGETTING_THRESHOLD = 0.1; // Below this retention, delete the memory
const HOURS_PER_WEEK = 168; // Scaling factor for time units

interface MemoryRow {
  id: string;
  memory_type: string;
  content: string;
  importance: number;
  emotional_arousal: number | null;
  recall_count: number;
  created_at: string;
  last_recalled_at: string | null;
}

function calculateRetention(memory: MemoryRow): number {
  // Skip milestones — they never decay (Skjuve 2023: deep memories persist)
  if (memory.memory_type === "milestone") return 1.0;

  const hoursSinceRecall = memory.last_recalled_at
    ? (Date.now() - new Date(memory.last_recalled_at).getTime()) / 3600000
    : (Date.now() - new Date(memory.created_at).getTime()) / 3600000;

  const arousal = memory.emotional_arousal ?? 0.5;
  const recallCount = memory.recall_count ?? 0;

  // Memory strength (simplified from LUFY's 6-dim to 3-dim for MVP)
  // a1=2.13 (importance), a3=1.50 (arousal), a4=0.63 (recall strength), a5=2.25 (unused penalty)
  const S =
    2.13 * memory.importance +
    1.5 * arousal +
    0.63 * Math.max(0, recallCount - 1) -
    2.25 * Math.max(0, 3 - recallCount); // Penalize never-recalled memories

  const clampedS = Math.max(S, 0.1);

  // Ebbinghaus forgetting curve: P(t) = e^(-t / (0.33 * S * scale))
  const retentionProbability = Math.exp(
    -hoursSinceRecall / (0.33 * clampedS * HOURS_PER_WEEK)
  );

  return retentionProbability;
}

export async function POST(req: NextRequest) {
  try {
    const { mindPostId, userId } = await req.json();

    if (!mindPostId || !userId) {
      return NextResponse.json(
        { error: "Missing mindPostId or userId" },
        { status: 400 }
      );
    }

    const supabase = createApiSupabase();

    const { data: memories, error } = await supabase
      .from("mind_post_memories")
      .select(
        "id, memory_type, content, importance, emotional_arousal, recall_count, created_at, last_recalled_at"
      )
      .eq("mind_post_id", mindPostId)
      .eq("user_id", userId);

    if (error || !memories) {
      return NextResponse.json(
        { error: "Failed to fetch memories" },
        { status: 500 }
      );
    }

    let deleted = 0;
    let decayed = 0;
    let preserved = 0;

    for (const memory of memories as MemoryRow[]) {
      const retention = calculateRetention(memory);

      if (memory.memory_type === "milestone") {
        preserved++;
        continue;
      }

      if (retention < FORGETTING_THRESHOLD) {
        // Memory has decayed below threshold — delete it
        await supabase.from("mind_post_memories").delete().eq("id", memory.id);
        deleted++;
      } else if (retention < 0.8) {
        // Decay the importance proportionally
        await supabase
          .from("mind_post_memories")
          .update({ importance: memory.importance * retention })
          .eq("id", memory.id);
        decayed++;
      } else {
        preserved++;
      }
    }

    return NextResponse.json({
      total: memories.length,
      deleted,
      decayed,
      preserved,
    });
  } catch (error) {
    console.error("Forgetting mechanism error:", error);
    return NextResponse.json(
      { error: "Forgetting mechanism failed" },
      { status: 500 }
    );
  }
}
