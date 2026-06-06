# System Architecture — Instabrain Decentralised Personality Protocol

**Version:** 2.0 (Onchain Evolution)  
**Status:** Design Phase  
**Last Updated:** 2026-04-24

---

## 1. Executive Summary

Instabrain is evolving from a centralised AI persona app into a **Decentralised Onchain Personality Protocol**. This document covers the full system design — before and after — including data flow, integration points, and component responsibilities.

The core thesis: **compute stays centralised, ownership moves onchain**.

We do NOT decentralise inference (too slow, too expensive). We decentralise:
- Identity (who owns the personality)
- Memory (where conversation history lives)
- Monetisation (who earns from interactions)

---

## 2. Current Architecture (v1 — Centralised)

```
┌─────────────────────────────────────────────────────────┐
│                    CLIENT LAYER                          │
│  instabrain-ios (Expo/RN)    mirror-app (Expo/RN)       │
│  ┌─────────────────────┐    ┌──────────────────────┐    │
│  │ Supabase Auth        │    │ AsyncStorage (local)  │    │
│  │ SSE streaming chat   │    │ VAD pipeline (duped)  │    │
│  │ Voice: Deepgram STT  │    │ Fish TTS             │    │
│  └──────────┬──────────┘    └──────────────────────┘    │
└─────────────┼───────────────────────────────────────────┘
              │ REST / SSE
              ▼
┌─────────────────────────────────────────────────────────┐
│              BACKEND LAYER (Next.js on Vercel)           │
│                                                          │
│  /api/chat ──────────► assemble4LayerPrompt()           │
│  /api/memory/extract ─► Gemini extraction               │
│  /api/memory/recall ──► Gemini relevance ranking        │
│  /api/persona/calibrate► Gemini persona generation      │
│  /api/analyze-emotion ► Hume AI prosody                 │
│  /api/test/fish-tts ──► Fish Audio S2-Pro               │
│  /api/stripe/* ───────► Stripe payments                 │
│                                                          │
│  lib/vad.ts ──────────► VAD → Fish tags (pure fn)      │
│  lib/gemini.ts ────────► Gemini streaming wrapper       │
│  lib/hume.ts ──────────► Hume batch job wrapper         │
└──────────────────┬──────────────────────────────────────┘
                   │ SQL / REST
                   ▼
┌─────────────────────────────────────────────────────────┐
│                   SUPABASE (Centralised)                 │
│                                                          │
│  Tables:                                                 │
│  • users              (profile, plan, streak)            │
│  • creator_personas   (base_system_prompt, JSON blob)   │
│  • mind_posts         (system_prompt, emotion_data)     │
│  • mind_post_memories (content, importance, type)       │
│  • conversations      (memory_summary, depth_score)     │
│  • messages           (individual chat messages)        │
│  • voice_signatures   (Big Five from voice analysis)    │
│  • voice_captions     (tagged transcripts)              │
└─────────────────────────────────────────────────────────┘
```

### Current Data Flow (Chat Request)

```
iOS App
  │
  ├─ POST /api/memory/recall {mindPostId, userId, currentMessage}
  │     └─► Supabase: SELECT from mind_post_memories
  │     └─► Gemini: rank relevant memories
  │     └─► returns: memoryContext string
  │
  └─ POST /api/chat {mindPostId, userId, messages, depthScore, memoryContext}
        └─► Supabase: SELECT creator_personas (base_system_prompt)
        └─► Supabase: SELECT mind_posts (system_prompt, creator_id)
        └─► assemble4LayerPrompt() → finalPrompt string
        └─► Gemini 2.5 Flash: streaming inference
        └─► SSE stream → iOS app
```

### Problems with v1

1. **Persona lock-in**: Creator's personality lives in Instabrain's DB. If the app shuts down, the identity is gone.
2. **Memory centralisation**: User's conversation memories are owned by the platform, not the user.
3. **Single monetisation path**: Only Stripe. Creator earns nothing per-interaction.
4. **No portability**: Persona cannot be used in other apps or agents.
5. **Trust requirement**: Users must trust Instabrain to not alter the persona.

---

## 3. Target Architecture (v2 — Decentralised Personality Protocol)

```
┌────────────────────────────────────────────────────────────────────┐
│                         CLIENT LAYER                                │
│  instabrain-ios                      mirror-app                     │
│  ┌────────────────────────────┐     ┌──────────────────────────┐   │
│  │ Supabase Auth + Wallet Auth│     │ Wallet Auth              │   │
│  │ SSE streaming              │     │ Voice pipeline           │   │
│  │ x402 payment headers       │     │ x402 micropayments       │   │
│  └────────────┬───────────────┘     └─────────────┬────────────┘   │
└───────────────┼─────────────────────────────────────┼──────────────┘
                │ REST / SSE + x402 headers           │
                ▼                                     ▼
┌────────────────────────────────────────────────────────────────────┐
│            ORCHESTRATION BACKEND (Next.js on Vercel)               │
│                          [STATELESS]                               │
│                                                                    │
│  Middleware: x402PaymentVerifier (per-route)                       │
│                                                                    │
│  /api/chat           → resolvePersonaFromChain()                   │
│                        + fetch0GMemory()                           │
│                        + assemble4LayerPrompt() [unchanged]        │
│                        + Gemini streaming                          │
│                                                                    │
│  /api/memory/extract → chunk() + push0G() + indexCID()            │
│  /api/memory/recall  → fetch0GChunks() + Gemini ranking           │
│  /api/persona/mint   → generatePersona() + mintNFT()              │
│  /api/persona/sync   → readNFT() + cache in Supabase              │
│  /api/analyze-emotion→ Hume AI [unchanged]                        │
│  /api/fish-tts       → Fish Audio [unchanged]                     │
│  /api/marketplace/*  → token-gated access + onchain escrow        │
│                                                                    │
│  lib/vad.ts          [UNCHANGED — pure function]                  │
│  lib/gemini.ts       [UNCHANGED]                                  │
│  lib/0g-client.ts    [NEW — DA layer read/write]                  │
│  lib/chain.ts        [NEW — contract interactions]                │
│  lib/x402.ts         [NEW — payment verification middleware]      │
└──────┬──────────────────────────────┬──────────────────┬──────────┘
       │                              │                  │
       ▼                              ▼                  ▼
┌──────────────┐        ┌─────────────────────┐  ┌────────────────┐
│  SUPABASE    │        │   0G DA LAYER        │  │  EVM CHAIN     │
│  (Cache/Index│        │   (Memory Storage)   │  │  (Identity +   │
│   only)      │        │                      │  │   Payments)    │
│              │        │  • Memory chunks      │  │                │
│  • CID index │        │  • Conversation       │  │  • PersonaNFT  │
│  • User prefs│        │    archive            │  │  • x402 escrow │
│  • Supabase  │        │  • Voice transcripts  │  │  • Marketplace │
│    Auth      │        │  • Persona snapshots  │  │    contract    │
│  • Hot cache │        │                      │  │  • Creator     │
│    (72h TTL) │        │  Read via:           │  │    revenue     │
│              │        │  0G DA API + CID hash│  │    splits      │
└──────────────┘        └─────────────────────┘  └────────────────┘
```

---

## 4. Component Responsibilities (v2)

### 4.1 Orchestration Backend (Next.js) — Stateless

The backend becomes a **pure orchestration layer**. Its job:
- Verify payment (x402 header check)
- Resolve persona hash → fetch from chain/cache
- Resolve memory CIDs → fetch from 0G DA
- Assemble 4-layer prompt (logic unchanged)
- Route to AI models (Gemini, Fish, Hume, Deepgram)
- Stream response back to client

**It stores NOTHING permanently.** All writes go to 0G DA or onchain.

### 4.2 Supabase — Cache + Index Only

Supabase is demoted from "source of truth" to "hot cache + index".

| Data | Old Role | New Role |
|---|---|---|
| `creator_personas` | Source of truth | 72h cache of onchain NFT data |
| `mind_post_memories` | Source of truth | CID index (points to 0G chunks) |
| `conversations` | Full storage | Metadata only (CID pointer, depth score) |
| `messages` | Full storage | Last 10 messages cache for UI speed |
| `users` | Full profile | Auth session + wallet address mapping |

### 4.3 0G DA Layer — Decentralised Memory

All long-form data that was previously in Postgres rows now lives in 0G DA:
- Memory chunks (extracted from conversations)
- Full conversation archives
- Voice transcripts (caption data)
- Persona snapshots (versioned)

Each item stored as JSON → compressed → uploaded → CID returned → CID indexed in Supabase.

### 4.4 EVM Smart Contracts — Identity + Money

Three contracts:

1. **PersonaIdentityRegistry** — ERC-721 NFT per creator. Stores personality hash on-chain.
2. **InteractionEscrow** — x402-compatible escrow for per-message / per-voice payments.
3. **PersonaMarketplace** — Gift assets, trade interaction rights, token-gated access.

---

## 5. Data Flow Comparison

### Before (v1) — Chat Request

```
Client → POST /api/chat
  └─ Supabase: 3 DB queries (persona, mind_post, memories)
  └─ assemble4LayerPrompt()
  └─ Gemini streaming
  └─ SSE → Client

Latency: ~300-600ms before first token
Ownership: Platform owns everything
```

### After (v2) — Chat Request

```
Client → POST /api/chat (with x402 payment header)
  └─ x402Verifier: verify payment proof (~20ms)
  └─ resolvePersona(): check Supabase cache → hit? use it : fetch from chain + cache
  └─ fetch0GMemory(): resolve CIDs → fetch chunks from 0G DA → Gemini rank
  └─ assemble4LayerPrompt() [IDENTICAL LOGIC]
  └─ Gemini streaming
  └─ SSE → Client
  └─ async: updateDepthScore() + push memory delta to 0G

Latency: ~400-700ms before first token (cache hit: ~350ms)
Ownership: Creator owns NFT, user owns memory chunks, platform owns nothing
```

---

## 6. Security Model

| Threat | Mitigation |
|---|---|
| Fake payment header | x402 signature verification against chain state |
| Persona spoofing | NFT ownership check before any persona resolution |
| Memory tampering | SHA-256 content hash stored onchain, verified on fetch |
| Creator impersonation | Wallet signature required for persona mint/update |
| Cold cache attack | Supabase cache with 72h TTL + background refresh cron |
| 0G DA unavailability | Fallback to Supabase cache (degraded mode, logged) |

---

## 7. Environment Variables (v2 additions)

```bash
# Existing (unchanged)
GEMINI_API_KEY=...
HUME_API_KEY=...
FISH_AUDIO_API_KEY=...
SUPABASE_URL=...
SUPABASE_SERVICE_KEY=...

# New — 0G Integration
ZERO_G_RPC_URL=https://evmrpc-testnet.0g.ai
ZERO_G_DA_ENDPOINT=https://da-rpc.0g.ai
ZERO_G_PRIVATE_KEY=...          # backend signer wallet (for writes)
ZERO_G_STORAGE_CONTRACT=0x...   # 0G storage contract address

# New — Chain / Identity
EVM_RPC_URL=https://...         # target EVM chain RPC
PERSONA_REGISTRY_ADDRESS=0x...  # PersonaIdentityRegistry contract
MARKETPLACE_ADDRESS=0x...       # PersonaMarketplace contract
CHAIN_ID=...

# New — x402
X402_FACILITATOR_URL=https://...  # x402 payment facilitator
X402_PRICE_PER_MESSAGE=0.001      # in USDC
X402_PRICE_PER_VOICE=0.005
X402_PRICE_DEPTH_UNLOCK=0.01
```

---

## 8. Deployment Architecture

```
Vercel Edge (Next.js API routes)
  │
  ├── /api/chat          → max 30s, streaming
  ├── /api/persona/*     → max 120s (Gemini calibration)
  ├── /api/memory/*      → max 30s
  └── /api/marketplace/* → max 10s

0G Network
  ├── DA nodes (memory chunks, persona snapshots)
  └── Storage contract (CID registration)

EVM Chain (TBD: Base L2 / Polygon / 0G EVM)
  ├── PersonaIdentityRegistry.sol
  ├── InteractionEscrow.sol
  └── PersonaMarketplace.sol

Supabase (cache + auth)
  └── Existing schema + new CID index tables
```
