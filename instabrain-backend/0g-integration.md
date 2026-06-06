# 0G Network Integration — Decentralised Memory & Storage Layer

**Version:** 1.0  
**Status:** Design Phase  
**Depends on:** architecture.md

---

## 1. Why 0G?

0G (Zero Gravity) is an AI-native decentralised storage + DA (Data Availability) network built specifically for high-throughput AI workloads. It is chosen over IPFS/Filecoin/Arweave because:

| Requirement | 0G | IPFS | Arweave |
|---|---|---|---|
| Sub-second read latency | ✅ | ❌ | ❌ |
| AI-optimised throughput | ✅ | ❌ | ❌ |
| Programmable DA layer | ✅ | ❌ | ❌ |
| EVM-compatible | ✅ | ❌ | ✅ |
| Pay-per-use storage | ✅ | ❌ | ❌ (permanent) |

Our use case requires **fast reads** (memory recall during chat, <200ms) and **AI-scale throughput** (voice transcripts, conversation archives). 0G's DA layer is purpose-built for this.

---

## 2. What We Store on 0G

| Data Type | Size Estimate | Frequency | Priority |
|---|---|---|---|
| Memory chunks (extracted facts) | ~500 bytes each | After every conversation | HIGH |
| Conversation archives | ~5-20KB per session | Post-conversation | MEDIUM |
| Persona snapshots (versioned JSON) | ~3-8KB each | On persona update | HIGH |
| Voice transcripts (caption data) | ~1-3KB per clip | On voice upload | MEDIUM |
| Mind Post system prompts (hash) | ~2KB | On post creation | HIGH |

---

## 3. 0G SDK Integration

### 3.1 Install

```bash
npm install @0glabs/0g-ts-sdk ethers
```

### 3.2 Client Setup — `src/lib/0g-client.ts`

```typescript
import { ZgFile, Indexer, getFlowContract } from "@0glabs/0g-ts-sdk";
import { ethers } from "ethers";

const ZERO_G_RPC        = process.env.ZERO_G_RPC_URL!;
const ZERO_G_DA         = process.env.ZERO_G_DA_ENDPOINT!;
const ZERO_G_PRIV_KEY   = process.env.ZERO_G_PRIVATE_KEY!;

// Provider + signer (backend wallet)
const provider = new ethers.JsonRpcProvider(ZERO_G_RPC);
const signer   = new ethers.Wallet(ZERO_G_PRIV_KEY, provider);
const indexer  = new Indexer(ZERO_G_DA);

export interface StoreResult {
  rootHash: string;   // SHA-256 merkle root — this is the CID equivalent
  txHash:   string;   // onchain transaction confirming the upload
}

/**
 * Store arbitrary JSON payload on 0G DA.
 * Returns a rootHash (used as the CID for retrieval).
 */
export async function store0G(payload: unknown): Promise<StoreResult> {
  const bytes   = Buffer.from(JSON.stringify(payload), "utf-8");
  const zgFile  = await ZgFile.fromBuffer(bytes);
  const [tree, err] = await zgFile.merkleTree();

  if (err || !tree) throw new Error(`Merkle tree error: ${err}`);

  const rootHash = tree.rootHash();

  // Upload to 0G DA
  const [txHash, uploadErr] = await indexer.upload(
    zgFile,
    ZERO_G_RPC,
    signer
  );

  if (uploadErr) throw new Error(`0G upload error: ${uploadErr}`);

  return { rootHash, txHash };
}

/**
 * Retrieve JSON payload from 0G DA by rootHash.
 */
export async function fetch0G<T = unknown>(rootHash: string): Promise<T> {
  const [buffer, err] = await indexer.download(rootHash, true);

  if (err || !buffer) throw new Error(`0G fetch error: ${err}`);

  return JSON.parse(buffer.toString("utf-8")) as T;
}

/**
 * Batch fetch multiple CIDs in parallel.
 * Falls back gracefully — returns null for failed fetches (degraded mode).
 */
export async function batchFetch0G<T = unknown>(
  rootHashes: string[]
): Promise<(T | null)[]> {
  return Promise.all(
    rootHashes.map((hash) =>
      fetch0G<T>(hash).catch((e) => {
        console.error(`[0G] Failed to fetch ${hash}:`, e.message);
        return null;
      })
    )
  );
}
```

---

## 4. Memory Chunk Storage

### 4.1 Chunk Schema

Every memory extracted from a conversation is stored as a structured chunk:

```typescript
// src/lib/types-0g.ts

export interface MemoryChunk {
  // Identity
  version:          "1.0";
  chunkId:          string;           // UUID — unique per memory
  userId:           string;           // who created this memory
  mindPostId:       string;           // which persona this memory belongs to
  conversationId:   string;           // source conversation

  // Content
  memoryType:       "fact" | "emotion" | "preference" | "unresolved" | "milestone";
  content:          string;           // the actual memory text
  importance:       number;           // 0.0 - 1.0
  emotionalArousal: number;           // 0.0 - 1.0

  // Integrity
  contentHash:      string;           // SHA-256 of content field
  createdAt:        string;           // ISO timestamp
  sourceMessages:   number;           // message count at extraction time
}
```

### 4.2 Write Flow — Memory Extraction

```typescript
// Replacement for: supabase.from('mind_post_memories').insert(memoryRows)
// New flow in: src/app/api/memory/extract/route.ts

import { store0G } from "@/lib/0g-client";
import { createApiSupabase } from "@/lib/supabase-api";
import crypto from "crypto";

async function storeMemoryChunks(
  memories: ExtractedMemory[],
  { conversationId, mindPostId, userId }: MemoryContext
): Promise<void> {
  const supabase = createApiSupabase();

  const storePromises = memories.map(async (mem) => {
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
      contentHash:      crypto.createHash("sha256").update(mem.content).digest("hex"),
      createdAt:        new Date().toISOString(),
      sourceMessages:   mem.sourceMessages ?? 0,
    };

    // 1. Upload to 0G DA
    const { rootHash, txHash } = await store0G(chunk);

    // 2. Index CID in Supabase (lightweight — no content stored here)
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
      created_at:     chunk.createdAt,
    });
  });

  await Promise.all(storePromises);
}
```

### 4.3 Supabase Index Schema (new table)

```sql
-- Migration: add memory CID index table
CREATE TABLE memory_cid_index (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  cid             TEXT NOT NULL UNIQUE,       -- 0G rootHash
  tx_hash         TEXT,                       -- onchain confirmation tx
  chunk_id        TEXT NOT NULL,              -- UUID from chunk
  user_id         UUID NOT NULL,
  mind_post_id    UUID NOT NULL,
  conversation_id UUID,
  memory_type     TEXT NOT NULL,
  importance      FLOAT NOT NULL DEFAULT 0.5,
  content_hash    TEXT NOT NULL,              -- for integrity verification
  last_recalled_at TIMESTAMPTZ,
  recall_count    INT DEFAULT 0,
  created_at      TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX idx_memory_cid_user_mind ON memory_cid_index(user_id, mind_post_id);
CREATE INDEX idx_memory_cid_importance ON memory_cid_index(importance DESC);
```

---

## 5. Memory Recall Flow

```typescript
// Replacement for: supabase.from('mind_post_memories').select(...)
// New flow in: src/app/api/memory/recall/route.ts

import { batchFetch0G } from "@/lib/0g-client";
import { createApiSupabase } from "@/lib/supabase-api";

async function recall0GMemories(
  mindPostId: string,
  userId:     string,
  currentMessage: string
): Promise<string> {
  const supabase = createApiSupabase();

  // Step 1: Fetch CID index from Supabase (fast — just metadata)
  const { data: cidIndex } = await supabase
    .from("memory_cid_index")
    .select("cid, memory_type, importance, recall_count")
    .eq("mind_post_id", mindPostId)
    .eq("user_id", userId)
    .order("importance", { ascending: false })
    .limit(50);

  if (!cidIndex?.length) return "";

  // Step 2: Fetch chunk content from 0G DA (parallel)
  const chunks = await batchFetch0G<MemoryChunk>(
    cidIndex.map((r) => r.cid)
  );

  // Step 3: Filter nulls (0G fetch failures — degraded mode)
  const validChunks = chunks
    .map((chunk, i) => chunk ? { ...chunk, cid: cidIndex[i].cid } : null)
    .filter(Boolean) as (MemoryChunk & { cid: string })[];

  if (validChunks.length <= 5) {
    // Short-circuit: return all
    return formatChunksAsContext(validChunks);
  }

  // Step 4: Gemini relevance ranking (unchanged logic)
  const memoryList = validChunks
    .map((c, i) => `${i}. [${c.memoryType}] ${c.content} (importance: ${c.importance})`)
    .join("\n");

  // ... Gemini ranking call (identical to current code) ...

  return formatChunksAsContext(selected);
}
```

### 5.1 Latency Budget

| Step | Expected Latency |
|---|---|
| Supabase CID index query | 20-40ms |
| 0G DA batch fetch (50 CIDs, parallel) | 80-150ms |
| Gemini ranking | 100-200ms |
| **Total recall latency** | **200-390ms** |

Cache-hit path (Supabase hot cache, <10 memories): **20-60ms**

---

## 6. Persona Snapshot Storage

When a creator's persona is minted or updated, a full JSON snapshot is pushed to 0G DA and the rootHash is stored in the NFT metadata.

```typescript
// src/lib/persona-0g.ts

import { store0G, fetch0G } from "@/lib/0g-client";

export interface PersonaSnapshot {
  version:          "1.0";
  creatorId:        string;
  walletAddress:    string;
  baseSystemPrompt: string;
  personaProfile:   PersonaProfile;   // full type from iOS types.ts
  personalityRadar: Record<string, number>;
  vadProfile: {
    valence:    number;
    arousal:    number;
    dominance:  number;
  };
  voiceSignatureHash: string | null;  // hash of voice signature (not the audio)
  snapshotAt:       string;
  schemaVersion:    "2.0";
}

export async function pushPersonaSnapshot(
  persona: PersonaSnapshot
): Promise<string> {
  const { rootHash } = await store0G(persona);
  return rootHash;  // This goes into the NFT metadata + Supabase cache
}

export async function fetchPersonaSnapshot(
  rootHash: string
): Promise<PersonaSnapshot> {
  return fetch0G<PersonaSnapshot>(rootHash);
}
```

---

## 7. Fallback Strategy (Degraded Mode)

0G DA is a network — it can have downtime. The system must degrade gracefully:

```typescript
// src/lib/0g-resilient.ts

export async function resilientFetch0G<T>(
  rootHash: string,
  fallbackFn: () => Promise<T | null>
): Promise<T | null> {
  try {
    // Try 0G first (with 3s timeout)
    const result = await Promise.race([
      fetch0G<T>(rootHash),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("0G timeout")), 3000)
      ),
    ]);
    return result;
  } catch (err) {
    console.warn(`[0G] Falling back to cache: ${err.message}`);
    // Fall back to Supabase cache
    return fallbackFn();
  }
}
```

Fallback hierarchy:
1. **0G DA** (primary, <3s timeout)
2. **Supabase cache** (72h TTL hot cache)
3. **Graceful degradation** (serve without memory, log incident)

---

## 8. Cost Estimate

0G pricing is based on data volume and retrieval frequency.

| Operation | Data Size | Est. Cost |
|---|---|---|
| Store memory chunk | ~500 bytes | ~$0.000001 per chunk |
| Store persona snapshot | ~5KB | ~$0.00001 per snapshot |
| Fetch memory recall (50 chunks) | ~25KB | ~$0.00005 per recall |
| Store conversation archive | ~10KB | ~$0.00002 per session |

**At 10,000 DAU with 5 conversations/day:**
- ~50,000 conversation sessions/day
- ~200,000 memory extractions/day
- ~250,000 memory recalls/day
- **Estimated daily 0G cost: ~$0.15 - $0.30**

This is covered by x402 per-message revenue (see payment-x402.md).

---

## 9. 0G Testnet Setup

```bash
# RPC: https://evmrpc-testnet.0g.ai
# DA RPC: https://rpc-storage-testnet.0g.ai
# Explorer: https://chainscan-newton.0g.ai
# Chain ID: 16600

# Get testnet tokens
# Faucet: https://faucet.0g.ai

# Test upload
npx ts-node scripts/test-0g-upload.ts
```

### Test Script — `scripts/test-0g-upload.ts`

```typescript
import { store0G, fetch0G } from "../src/lib/0g-client";

async function main() {
  const testPayload = {
    test: true,
    timestamp: new Date().toISOString(),
    message: "Hello 0G from Instabrain",
  };

  console.log("Uploading to 0G...");
  const { rootHash, txHash } = await store0G(testPayload);
  console.log("Stored. rootHash:", rootHash);
  console.log("TX:", txHash);

  console.log("Fetching back...");
  const retrieved = await fetch0G(rootHash);
  console.log("Retrieved:", retrieved);
  console.log("Match:", JSON.stringify(retrieved) === JSON.stringify(testPayload));
}

main().catch(console.error);
```
