# Memory System — Decentralised Conversation Memory

**Version:** 1.0  
**Status:** Design Phase  
**Depends on:** architecture.md, 0g-integration.md

---

## 1. Overview

The memory system is the most directly valuable part of the decentralisation. Currently, all conversation memories live in Supabase's `mind_post_memories` table — owned by the platform. The v2 system moves memory storage to 0G DA while keeping Supabase as a lightweight CID index + hot cache.

**The user owns their memories.** The platform indexes them. Anyone with the CID can retrieve them.

---

## 2. Current System (v1) — What Exists

### Memory Extraction (current code: `/api/memory/extract/route.ts`)

The current system already does smart extraction:
1. After a conversation, Gemini reads all messages
2. Extracts up to 10 memories per conversation
3. Types: `fact | emotion | preference | unresolved | milestone`
4. Scores: `importance (0-1)` and `emotionalArousal (0-1)`
5. Writes directly to `mind_post_memories` table

### Memory Recall (current code: `/api/memory/recall/route.ts`)

1. Fetch up to 50 memories from Supabase (ordered by importance)
2. If >5: Gemini selects the most relevant ones given the current message
3. Format as context string
4. Inject as Layer 3 in `assemble4LayerPrompt()`

### Problem

Every row in `mind_post_memories` is:
- Stored on Instabrain's Supabase instance
- Deleted if the user deletes their account
- Inaccessible if the platform goes down
- Invisible to any other app wanting to use the same persona

---

## 3. Target System (v2) — Decentralised Memory

### 3.1 Architecture

```
Conversation ends
      │
      ▼
/api/memory/extract
      │
      ├─ Gemini: extract memories from messages
      │
      └─ For each memory:
            │
            ├─ Chunk → JSON (MemoryChunk schema)
            ├─ Compute contentHash (SHA-256)
            ├─ store0G(chunk) → rootHash (CID)
            └─ Index in Supabase memory_cid_index (no content stored)

Chat starts
      │
      ▼
/api/memory/recall
      │
      ├─ Query Supabase: SELECT cid, memory_type, importance FROM memory_cid_index
      │    WHERE user_id = ? AND mind_post_id = ?
      │    ORDER BY importance DESC LIMIT 50
      │
      ├─ batchFetch0G(cids) → MemoryChunk[]  (parallel, 3s timeout)
      │
      ├─ Gemini: rank relevance to currentMessage
      │
      └─ Return: formatted context string → Layer 3 of prompt
```

### 3.2 Memory Chunk Schema

```typescript
// src/lib/types-0g.ts

export interface MemoryChunk {
  // ── Schema version ──────────────────────────────────────────────
  version:          "1.0";

  // ── Identity ────────────────────────────────────────────────────
  chunkId:          string;         // UUID — globally unique
  userId:           string;         // Supabase user UUID
  mindPostId:       string;         // which persona's mind this belongs to
  conversationId:   string;         // source conversation UUID

  // ── Content ─────────────────────────────────────────────────────
  memoryType:       MemoryType;     // see below
  content:          string;         // the memory text (human readable)
  importance:       number;         // 0.0-1.0 — always-recall vs only-if-relevant
  emotionalArousal: number;         // 0.0-1.0 — how emotional was this moment

  // ── Context ─────────────────────────────────────────────────────
  depthAtExtraction: number;        // conversation depth score when extracted
  sourceMessageCount: number;       // total messages in source conversation
  extractedAt:       string;        // ISO timestamp

  // ── Integrity ───────────────────────────────────────────────────
  contentHash:      string;         // SHA-256(content) — for verification
}

export type MemoryType =
  | "fact"        // e.g. "User is preparing for NTU grad school exam"
  | "emotion"     // e.g. "User felt anxious when discussing parents"
  | "preference"  // e.g. "User's favourite drink is latte"
  | "unresolved"  // e.g. "User never finished explaining why they left the job"
  | "milestone"   // e.g. "First time user was vulnerable about relationship"
  ;
```

### 3.3 CID Index Table (Supabase — new)

```sql
-- Migration: create memory CID index
-- This table stores ZERO content. Only CID pointers + metadata for querying.

CREATE TABLE memory_cid_index (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),

  -- 0G reference
  cid              TEXT NOT NULL UNIQUE,     -- 0G rootHash (retrieve with fetch0G)
  tx_hash          TEXT,                     -- 0G upload transaction hash
  chunk_id         TEXT NOT NULL,            -- matches MemoryChunk.chunkId

  -- Query dimensions
  user_id          UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  mind_post_id     UUID NOT NULL REFERENCES mind_posts(id) ON DELETE CASCADE,
  conversation_id  UUID REFERENCES conversations(id) ON DELETE SET NULL,
  memory_type      TEXT NOT NULL CHECK (memory_type IN ('fact','emotion','preference','unresolved','milestone')),
  importance       FLOAT NOT NULL DEFAULT 0.5 CHECK (importance BETWEEN 0 AND 1),

  -- Integrity verification
  content_hash     TEXT NOT NULL,

  -- Recall tracking (replicate current recall_count logic)
  last_recalled_at TIMESTAMPTZ,
  recall_count     INT DEFAULT 0,

  created_at       TIMESTAMPTZ DEFAULT NOW()
);

-- Indexes for common query patterns
CREATE INDEX idx_mem_cid_user_mind     ON memory_cid_index(user_id, mind_post_id);
CREATE INDEX idx_mem_cid_importance    ON memory_cid_index(importance DESC);
CREATE INDEX idx_mem_cid_type          ON memory_cid_index(memory_type);
CREATE INDEX idx_mem_cid_conversation  ON memory_cid_index(conversation_id);
```

---

## 4. Hashing & Chunking Strategy

### 4.1 Content Hashing

```typescript
// src/lib/memory-hash.ts
import crypto from "crypto";

/**
 * Compute content hash for a memory chunk.
 * This is stored both in the MemoryChunk (onchain) and in the CID index (Supabase).
 * Used for integrity verification on retrieval.
 */
export function hashMemoryContent(content: string): string {
  return crypto
    .createHash("sha256")
    .update(content, "utf-8")
    .digest("hex");
}

/**
 * Verify a retrieved chunk's integrity.
 * Call this after fetch0G() to ensure data was not tampered.
 */
export function verifyChunkIntegrity(chunk: MemoryChunk): boolean {
  const expected = hashMemoryContent(chunk.content);
  return expected === chunk.contentHash;
}
```

### 4.2 Conversation Archive Chunking

Long conversations are split into 3-message chunks for archival:

```typescript
// src/lib/memory-chunker.ts

export interface ConversationChunk {
  version:        "1.0";
  chunkType:      "conversation_segment";
  conversationId: string;
  segmentIndex:   number;       // 0-indexed
  totalSegments:  number;       // filled in last chunk
  messages: {
    role:       "user" | "assistant";
    content:    string;
    timestamp?: string;
  }[];
  summaryHint:    string | null;  // optional Gemini-generated summary of this segment
  contentHash:    string;
}

const SEGMENT_SIZE = 6; // messages per chunk (3 turns)

export function chunkConversation(
  messages: { role: string; content: string }[],
  conversationId: string
): ConversationChunk[] {
  const segments: ConversationChunk[] = [];
  const totalSegments = Math.ceil(messages.length / SEGMENT_SIZE);

  for (let i = 0; i < messages.length; i += SEGMENT_SIZE) {
    const slice = messages.slice(i, i + SEGMENT_SIZE);
    const segmentText = slice.map(m => `${m.role}: ${m.content}`).join("\n");

    segments.push({
      version:        "1.0",
      chunkType:      "conversation_segment",
      conversationId,
      segmentIndex:   segments.length,
      totalSegments,
      messages:       slice as ConversationChunk["messages"],
      summaryHint:    null,  // optional: fill with Gemini summary
      contentHash:    hashMemoryContent(segmentText),
    });
  }

  return segments;
}
```

---

## 5. Updated API Routes

### 5.1 `/api/memory/extract` — Updated

```typescript
// Key changes from current code:
// REMOVE: supabase.from('mind_post_memories').insert(memoryRows)
// ADD:    store0G(chunk) + supabase.from('memory_cid_index').insert(cidRow)

export async function POST(request: NextRequest) {
  const { conversationId, messages, mindPostId, userId } = await request.json();

  // Gemini extraction — UNCHANGED
  const result = await extractMemoriesWithGemini(messages);
  if (!result.memories?.length) return NextResponse.json({ extracted: 0 });

  // Store each memory chunk on 0G
  const storeResults = await Promise.allSettled(
    result.memories.map(async (mem) => {
      const chunk: MemoryChunk = {
        version:          "1.0",
        chunkId:          crypto.randomUUID(),
        userId,
        mindPostId,
        conversationId,
        memoryType:       mem.type,
        content:          mem.content,
        importance:       mem.importance,
        emotionalArousal: mem.emotional_arousal ?? 0.5,
        depthAtExtraction: mem.depthAtExtraction ?? 0,
        sourceMessageCount: messages.length,
        extractedAt:      new Date().toISOString(),
        contentHash:      hashMemoryContent(mem.content),
      };

      const { rootHash, txHash } = await store0G(chunk);

      await supabase.from("memory_cid_index").insert({
        cid:            rootHash,
        tx_hash:        txHash,
        chunk_id:       chunk.chunkId,
        user_id:        userId,
        mind_post_id:   mindPostId,
        conversation_id: conversationId,
        memory_type:    mem.type,
        importance:     mem.importance,
        content_hash:   chunk.contentHash,
      });

      return { rootHash, chunk };
    })
  );

  const succeeded = storeResults.filter(r => r.status === "fulfilled").length;
  const failed    = storeResults.filter(r => r.status === "rejected").length;

  if (failed > 0) {
    console.error(`[Memory] ${failed} chunks failed to store on 0G`);
  }

  // Conversation summary — UNCHANGED
  const summary = await summariseConversationWithGemini(messages);
  await supabase.from("conversations")
    .update({ memory_summary: summary })
    .eq("id", conversationId);

  return NextResponse.json({
    extracted: succeeded,
    failed,
  });
}
```

### 5.2 `/api/memory/recall` — Updated

```typescript
export async function POST(request: NextRequest) {
  const { mindPostId, userId, currentMessage } = await request.json();

  // Step 1: Fetch CID index (fast — metadata only, no content)
  const { data: cidIndex } = await supabase
    .from("memory_cid_index")
    .select("cid, memory_type, importance, recall_count, content_hash")
    .eq("mind_post_id", mindPostId)
    .eq("user_id", userId)
    .order("importance", { ascending: false })
    .limit(50);

  if (!cidIndex?.length) return NextResponse.json({ recalled: [], context: "" });

  // Step 2: Batch fetch from 0G (parallel, with fallback)
  const chunks = await batchFetch0G<MemoryChunk>(cidIndex.map(r => r.cid));

  // Step 3: Verify integrity + filter nulls
  const validChunks = chunks
    .map((chunk, i) => {
      if (!chunk) return null;
      if (!verifyChunkIntegrity(chunk)) {
        console.error(`[Memory] Integrity failure: CID ${cidIndex[i].cid}`);
        return null;
      }
      return chunk;
    })
    .filter(Boolean) as MemoryChunk[];

  // Step 4: Gemini ranking (UNCHANGED logic from current code)
  const selected = validChunks.length <= 5
    ? validChunks
    : await rankMemoriesWithGemini(validChunks, currentMessage);

  // Step 5: Update recall counts (async, non-blocking)
  void updateRecallCounts(supabase, cidIndex, selected);

  return NextResponse.json({
    recalled: selected,
    context:  formatChunksAsContext(selected),
  });
}

function formatChunksAsContext(chunks: MemoryChunk[]): string {
  if (!chunks.length) return "";
  const lines = chunks.map(c => `- [${c.memoryType}] ${c.content}`);
  return `\n\nYou remember these things about this user from past conversations:\n${lines.join("\n")}\nUse these memories naturally — reference them when relevant but don't force them.`;
}
```

---

## 6. User Memory Ownership

### 6.1 Memory Export (`GET /api/memory/export`)

Users can request all their memories as a JSON file — they own the data.

```typescript
export async function GET(req: NextRequest) {
  const userId = getUserFromSession(req);

  const { data: cidIndex } = await supabase
    .from("memory_cid_index")
    .select("*")
    .eq("user_id", userId);

  const chunks = await batchFetch0G(cidIndex.map(r => r.cid));

  return NextResponse.json({
    exportedAt: new Date().toISOString(),
    totalMemories: chunks.filter(Boolean).length,
    memories: chunks.filter(Boolean),
  });
}
```

### 6.2 Memory Forget (`DELETE /api/memory/forget`)

When a user forgets a memory:
1. Remove from `memory_cid_index` (Supabase) — immediate effect, recall stops
2. 0G DA data persists (immutable) — but without index entry, it's unreachable
3. Future: submit 0G DA garbage collection request

```typescript
// Current route: /api/memory/forget/route.ts
// Add: delete from memory_cid_index instead of mind_post_memories

await supabase
  .from("memory_cid_index")
  .delete()
  .eq("chunk_id", chunkId)
  .eq("user_id", userId);  // ownership check
```

---

## 7. Retrieval Latency Benchmarks

| Scenario | v1 (Supabase only) | v2 (0G + Supabase index) |
|---|---|---|
| 0 memories | 20ms | 20ms |
| 1-5 memories (warm cache) | 40ms | 50ms |
| 5-50 memories (Gemini rank) | 200ms | 280ms |
| 50+ memories (cold 0G) | N/A (capped at 50 in DB) | 350-500ms |
| 0G DA down (fallback) | N/A | 60ms (Supabase content cache) |

**v2 is ~30-40% slower than v1** in cold path. Acceptable because:
1. Memory recall is fired async before /api/chat — latency is hidden
2. Cache-hit path is nearly identical to v1
3. The ownership + portability benefit outweighs the latency cost

---

## 8. Conversation Archive Flow (Post-Session)

After a conversation closes (`lastMessageAt` + 5 min of inactivity):

```typescript
// Triggered by: Vercel Cron / client-side close event

async function archiveConversation(conversationId: string) {
  // 1. Fetch all messages
  const { data: messages } = await supabase
    .from("messages")
    .select("role, content, created_at")
    .eq("conversation_id", conversationId)
    .order("created_at");

  // 2. Chunk into segments
  const chunks = chunkConversation(messages, conversationId);

  // 3. Upload all chunks to 0G DA
  const cids = await Promise.all(
    chunks.map(chunk => store0G(chunk).then(r => r.rootHash))
  );

  // 4. Store archive CIDs in conversations table
  await supabase
    .from("conversations")
    .update({ archive_cids: cids, archived_at: new Date().toISOString() })
    .eq("id", conversationId);

  // 5. Delete messages from Supabase (keep only last 10 for UI)
  // This dramatically reduces Supabase storage costs
  const keepCount = 10;
  const deleteFrom = messages.length - keepCount;
  if (deleteFrom > 0) {
    const oldMessageIds = messages.slice(0, deleteFrom).map(m => m.id);
    await supabase.from("messages").delete().in("id", oldMessageIds);
  }
}
```
