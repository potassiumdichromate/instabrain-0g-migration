# CLAUDE.md — Instabrain + Mirror App Master Memory

**Project:** Mirror App (AI Voice Companion + Coaching)  
**Repos:** `instabrain-backend` (Next.js API) + `mirror-app` (Expo/React Native)  
**Target:** Web3 migration to 0G ecosystem for 0G Foundation pitch  
**Last Updated:** 2026-06-06

---

## What This Project Does

**Mirror** is a voice-first AI companion app. Core loop:
1. User records voice (expo-av M4A)
2. Gemini 2.5 Flash/Pro transcribes + extracts 40 canonical acoustic personality tags
3. Big Five personality model derived from tag patterns over time
4. AI "Mirror" replies in the user's own cloned voice (Fish Audio S2-Pro), with the user's speech patterns, with memories from past sessions
5. Use cases: interview coaching (Mirror plays optimized version of you), daily voice journaling, friends feature (chat with others' Mirror personas)

**The moat:** Voice as identity layer — raw M4A → Gemini multimodal → structured personality + episodic memory. No traditional STT provider needed.

**Status:** Live production app. Real users. Stripe billing ($7.99/mo, $59.99/yr). EAS distribution on iOS. Active development.

---

## Current Tech Stack

### instabrain-backend (Next.js 16 on Vercel)
- **Framework:** Next.js 16.2.1, App Router, API routes only
- **Language:** TypeScript 5.x strict
- **Auth:** Supabase Auth + Bearer JWT (`getAuthedUser()` validates each request via Supabase network call)
- **DB:** Supabase / PostgreSQL with pgvector + RLS
- **Storage:** Supabase Storage (`voice-captions` bucket — private, service-role writes)
- **AI Inference:** Google Gemini 2.5 Flash (primary) + 2.5 Pro (cold-start/interview)
- **Emotion:** Hume AI batch prosody REST API
- **TTS/Voice:** Fish Audio S2-Pro (TTS + voice cloning)
- **Payments:** Stripe ($7.99/mo, $59.99/yr)
- **Push:** Expo Push API (plain HTTPS)
- **Deploy:** Vercel (serverless, max 30–300s per route)

### mirror-app (React Native / Expo SDK 54)
- **Framework:** Expo 54 + Expo Router 6
- **Language:** TypeScript 5.9
- **Auth:** Supabase Auth (email/password + Apple + Google)
- **Audio:** expo-av (record M4A, play Fish TTS)
- **Graphics:** @shopify/react-native-skia (pixel avatar)
- **i18n:** i18next — EN, zh-TW, JA
- **Push:** expo-notifications
- **Styling:** NativeWind 5
- **Distribution:** Expo EAS Build + OTA Updates

### Target Stack (Post-0G Migration)
- **Auth:** Privy (`@privy-io/expo`) → embedded wallets, replaces Supabase Auth
- **Storage:** 0G Storage (voice clips + memories + personas) — ECIES encrypted
- **Compute:** 0G Compute Router (verifiable AI inference, OpenAI-compatible)
- **Identity:** ERC-7857 iNFT on 0G Chain (Chain ID: 16661) — persona ownership
- **Chain:** 0G Mainnet (`https://evmrpc.0g.ai`) — smart contracts + payments
- **DB:** Supabase stays as hot cache/index (not source of truth)
- **Inference:** Gemini 2.5 Flash kept as primary (quality), 0G Compute as verifiable path

---

## 0G Integration Map

| App Feature | 0G Service | Implementation |
|---|---|---|
| Voice audio files | **0G Storage** | ECIES-encrypted upload; rootHash replaces Supabase path |
| Episodic memories | **0G Storage** (content) + Supabase (index/rootHashes) | Hybrid — Supabase for fast query, 0G for content |
| Persona system prompt | **0G Storage** (encrypted) + **ERC-7857 iNFT** (ownership) | Persona minted as NFT; Supabase 72h cache |
| AI chat replies | **0G Compute Router** (verifiable) + Gemini (quality fallback) | `verify_tee: true` → `tee_verified` badge in UI |
| Creator identity | **0G Chain** + **Privy** | Embedded wallet auto-provisioned at signup |
| Persona marketplace | **ERC-7857 iNFT** + `authorizeUsage()` | Creator earns per interaction |
| Conversation archives | **0G DA** | Large blob archiving post-session |
| Interview certification | **0G Chain** (SBT) | On-chain achievement anchor |
| Voice clone audio | **0G Storage** (ECIES) | User-owned clone data |

---

## Privy Auth Setup Notes

**Package:** `@privy-io/expo` (mobile) + Privy dashboard at privy.io  
**App ID:** Set in `EXPO_PUBLIC_PRIVY_APP_ID`  
**Embedded wallet:** Auto-provisioned for every user (EVM, chain 16661)  
**OAuth:** Google, Apple → Privy → embedded wallet (no seed phrase UX)

**Token validation (backend):**
```typescript
// src/lib/privy-auth.ts
import { PrivyClient } from '@privy-io/server-auth';
const privy = new PrivyClient(process.env.PRIVY_APP_ID!, process.env.PRIVY_APP_SECRET!);

export async function verifyPrivyToken(token: string) {
  const claims = await privy.verifyAuthToken(token);
  return { id: claims.userId, walletAddress: claims.linkedAccounts
    .find(a => a.type === 'wallet')?.address ?? null };
}
```

**Dual auth during migration:** `getAuthedUser()` tries Privy JWT first, falls back to Supabase JWT for legacy sessions.

**Wallet → 0G Chain connection:**
```typescript
// Switch to 0G Mainnet
await embeddedWallet.switchChain(16661);
const signer = await provider.getSigner();
```

---

## Architecture Decisions and WHY

| Decision | Rationale |
|---|---|
| Keep Gemini 2.5 Flash as primary inference | No 0G Compute model matches quality for zh-TW/EN/JA multilingual chat. Hybrid: Gemini for quality, 0G Compute for verifiability |
| Keep Fish Audio S2-Pro | No decentralized TTS with bracket emotion tag support exists yet |
| Keep Supabase as cache/index | 20-40ms Supabase queries vs 100-200ms 0G Storage reads. Supabase stays for hot path; 0G for ownership + archive |
| ECIES encryption for voice/memory | User's wallet public key encrypts data. Instabrain literally cannot read user data. GDPR-compliant by design |
| ERC-7857 over ERC-721 | Standard ERC-721 can't transfer AI intelligence. ERC-7857 re-encrypts persona data for new owner on transfer |
| Privy over direct MetaMask | Consumer app — users won't install MetaMask. Privy embedded wallets = Web2 UX + Web3 ownership |
| 72h TTL Supabase persona cache | 0G Storage reads ~150ms on cache miss. Cache hit ~15ms. 72h covers 99% of sessions without staleness risk |
| 0G Storage Turbo indexer | Turbo is faster/higher fees. At our scale (<10K DAU) cost difference is negligible vs latency benefit |

---

## Key File Locations

### instabrain-backend
```
src/lib/voice/auth.ts         — Bearer JWT validation (getAuthedUser)
src/lib/voice/storage.ts      — Supabase Storage upload (→ migrate to 0G)
src/lib/voice/caption.ts      — Gemini audio captioning logic
src/lib/voice/types.ts        — All TypeScript types for voice pipeline
src/lib/credits.ts            — Credit system (1 credit = $0.001, LUFY costs)
src/lib/gemini.ts             — Gemini client + system prompt assembly
src/lib/stripe.ts             — Stripe client + plan definitions
src/lib/supabase-api.ts       — createApiSupabase() + createServiceSupabase()
src/lib/notifications.ts      — Expo Push helper
src/lib/coaching/             — Persona prompt generation (Big Five → system prompt)
src/middleware.ts             — Next.js middleware (auth redirect)

src/app/api/voice/caption/route.ts      — Core: audio → Gemini → DB insert
src/app/api/chat/reply/route.ts         — Core: persona + memories → Gemini → reply
src/app/api/memory/extract/route.ts     — Core: transcript → Gemini → memories
src/app/api/memory/recall/route.ts      — Core: LUFY recall with time-weighting
src/app/api/persona/calibrate/route.ts  — Voice fingerprint → persona system prompt
src/app/api/calibration/finalize/route.ts — End calibration, write persona + KG
src/app/api/interview/session/*/        — Interview coaching pipeline
src/app/api/scenario/optimize/route.ts  — VAD tag injection + text rewriting

supabase/migrations/                     — All SQL schema definitions
```

### mirror-app
```
lib/api.ts               — authedFetch() — all HTTP calls with Bearer JWT
lib/voice.ts             — captionVoiceClip(), TTS, voice signature, friends
lib/memory.ts            — extractMemoryFromCaption(), recallMemories()
lib/chat.ts              — chatReply(), chatReplyWithText(), friendChatReply()
lib/interview.ts         — Interview profile + session management
lib/audio.ts             — useAudioPlayer() hook
lib/env.ts               — ENV config (SUPABASE_URL, API_URL)
lib/supabase.ts          — Supabase client (AsyncStorage session)
lib/character/types.ts   — MirrorCharacter schema (pixel avatar)
lib/character/api.ts     — loadActiveCharacter(), saveCharacter()

constants/scenarios.ts   — Scenario definitions (general/interview/report/friends)
constants/theme.ts       — M.ink, M.paper, M.accent design tokens
constants/unlocks.ts     — XP/level system (lvFromSeconds)

app/(tabs)/index.tsx     — Main screen (voice input + chat + avatar)
app/(tabs)/profile.tsx   — Profile (stats, credits, characters)
app/sign-in.tsx          — Auth screen (email + Apple + Google)
app/studio.tsx           — Settings (locale, account management)
app/onboarding/          — 6-screen onboarding flow
app/interview-setup.tsx  — Interview target configuration

components/stage/MirrorAvatar.tsx      — Skia pixel avatar (Idle/Listen/Think/Speak)
components/scenario/VoiceInput.tsx     — Mic button + recording state machine
components/scenario/InteractiveStage.tsx — Main stage orchestration
```

---

## Environment Variables

### instabrain-backend (current + new)
```bash
# ── Current ──────────────────────────────────────────────────
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_ANON_KEY=
SUPABASE_SERVICE_ROLE_KEY=
GEMINI_API_KEY=
HUME_API_KEY=
HUME_SECRET_KEY=
FISH_AUDIO_API_KEY=
STRIPE_SECRET_KEY=
STRIPE_WEBHOOK_SECRET=
STRIPE_PRO_MONTHLY_PRICE_ID=
STRIPE_PRO_YEARLY_PRICE_ID=
NEXT_PUBLIC_APP_URL=
MIRROR_INVITE_BASE_URL=
MIRROR_TESTFLIGHT_URL=

# ── New (0G + Privy) ─────────────────────────────────────────
PRIVY_APP_ID=
PRIVY_APP_SECRET=

ZERO_G_RPC_URL=https://evmrpc.0g.ai
ZERO_G_PRIVATE_KEY=               # Backend signer wallet
ZERO_G_WALLET_ADDRESS=            # Derived from above
ZERO_G_STORAGE_INDEXER=https://indexer-storage-turbo.0g.ai
ZERO_G_STORAGE_FLOW_CONTRACT=0x62D4144dB0F0a6fBBaeb6296c785C71B3D57C526

ZERO_G_ROUTER_BASE_URL=https://router-api.0g.ai/v1
ZERO_G_ROUTER_API_KEY=sk-          # Server-side ONLY

INFT_CONTRACT_ADDRESS=             # MirrorPersonaINFT (deploy first)
```

### mirror-app (current + new)
```bash
EXPO_PUBLIC_SUPABASE_URL=
EXPO_PUBLIC_SUPABASE_ANON_KEY=
EXPO_PUBLIC_API_URL=
EXPO_PUBLIC_PRIVY_APP_ID=          # New
```

---

## 0G SDK Packages to Install

```bash
# instabrain-backend
npm install @0gfoundation/0g-storage-ts-sdk ethers
npm install @0gfoundation/0g-compute-ts-sdk
npm install @privy-io/server-auth

# mirror-app
npm install @privy-io/expo
```

---

## 0G Mainnet Endpoints

| Service | URL |
|---|---|
| Chain RPC | `https://evmrpc.0g.ai` |
| Chain ID | 16661 |
| Storage Indexer (Turbo) | `https://indexer-storage-turbo.0g.ai` |
| Compute Router | `https://router-api.0g.ai/v1` |
| Chain Explorer | `https://chainscan.0g.ai` |
| Compute Dashboard | `https://pc.0g.ai` |

## 0G Mainnet Contract Addresses

| Contract | Address |
|---|---|
| Storage Flow | `0x62D4144dB0F0a6fBBaeb6296c785C71B3D57C526` |
| Storage Mine | `0xCd01c5Cd953971CE4C2c9bFb95610236a7F414fe` |
| Storage Reward | `0x457aC76B58ffcDc118AABD6DbC63ff9072880870` |
| Compute Payment Layer | `0xA3b15Bd2aD18BFB6b5f92D8AA9F444Dd59d1cE32` |

---

## iNFT Contract Deployment Notes

**Contract:** `MirrorPersonaINFT.sol` (ERC-7857)  
**Deploy to:** 0G Chain (16661) — same chain as Storage  
**Oracle required:** TEE oracle for transfer verification  
**GitHub reference:** `https://github.com/0gfoundation/0g-agent-nft/tree/eip-7857-draft`

**Deployment checklist:**
1. Deploy to 0G testnet (16600) first
2. Security audit (recommend before any mainnet deployment)
3. Verify on ChainScan: `https://chainscan.0g.ai`
4. Store deployed address in `INFT_CONTRACT_ADDRESS` env var
5. Call `authorizeUsage()` to grant Instabrain backend wallet chat-execution rights

**Minting flow:**
1. Load persona JSON from `creator_personas`
2. Encrypt with user's wallet public key (ECIES via 0G Storage SDK)
3. Upload encrypted persona to 0G Storage → get `rootHash`
4. Call `INFT.mint(userWallet, rootHash, metadataHash)`
5. Store `tokenId` + `rootHash` in Supabase `creator_personas`

---

## Migration Phase Summary + Status

| Phase | What | Status |
|---|---|---|
| Phase 1 | Privy Auth + 0G Chain connection | 🔴 Not started |
| Phase 2 | 0G Storage — voice audio + memory index | 🔴 Not started |
| Phase 3 | 0G Compute Router — verifiable inference | 🔴 Not started |
| Phase 4 | ERC-7857 iNFT — persona ownership + marketplace | 🔴 Not started |
| Phase 5 | 0G DA — memory content migration + archives | 🔴 Not started |

**Analysis complete:** `analyse.md` ✅  
**0G Infrastructure researched:** `0g-infra.md` ✅  
**Migration plan written:** `migration.md` ✅

---

## DO NOTs — Based on 0G Limitations

- **DO NOT** use `indexer.download()` in browser environments — it uses `fs.appendFileSync`. Use `indexer.downloadToBlob()` instead
- **DO NOT** ship 0G Compute Router API keys (`sk-...`) to the client/mobile app — anyone with the key can drain the deposited balance
- **DO NOT** use 0G DA as a primary read path for real-time chat — DA is for archiving (80-200ms reads), not interactive responses
- **DO NOT** use `peekHeader()` assumption — always call it before `downloadToBlob()` on encrypted files (wrong key returns ciphertext silently, not an error)
- **DO NOT** store root hashes without a backup — 0G Storage has no lookup by user/content, only by hash
- **DO NOT** skip the TEE oracle for iNFT transfers — without oracle, transfers revert
- **DO NOT** deploy iNFT to mainnet without security audit — ERC-7857 is still on draft branch
- **DO NOT** remove Supabase auth entirely in Phase 1 — dual-path auth required during migration for existing users
- **DO NOT** use 0G Compute as the only inference path — no model currently matches Gemini quality for zh-TW/JA/EN multilingual chat with bracket emotion tags
- **DO NOT** run 0G DA encoder without RTX 4090 — use 0G's managed DA network for MVP

---

## Credit Cost Reference

```
caption_flash:       6   credits  ($0.006) — Gemini 2.5 Flash audio caption
caption_pro:        17   credits  ($0.017) — Gemini 2.5 Pro (interview/cold-start)
memory_extract:      1   credit   ($0.001) — episodic memory extraction
memory_recall:       1   credit   ($0.001) — ranked memory recall
kg_update:           6   credits  ($0.006) — Big Five + knowledge graph refresh
tts_per_1k_chars:   10   credits  ($0.010) — Fish Audio TTS per 1000 chars
voice_clone:        50   credits  ($0.050) — Fish Audio voice clone retrain
scenario_optimize:   8   credits  ($0.008) — VAD tag injection + text rewrite
profile_parse:       4   credits  ($0.004) — parse interview goal
resume_parse:        4   credits  ($0.004) — parse resume
draft_generate:      4   credits  ($0.004) — 60-90s answer draft
followup_question:   2   credits  ($0.002) — single follow-up question
interview_compare:   2   credits  ($0.002) — delta tips between takes
interview_report:    4   credits  ($0.004) — end-of-session report
character_generate:  5   credits  ($0.005) — pixel avatar schema
```

Default: 2000 credits / 14-day cycle. Pro plan: higher allowance.

---

## LUFY Memory Score Formula

```
retention_score = 2.13 × importance
                + 1.50 × emotional_arousal
                + 0.63 × max(0, recall_count − 1)
                − 2.25 × unused_count
```

Time-weighted recall (JS): 60% importance + 40% recency (30-day half-life).
Populated via `deduct_credits_atomic()` PostgreSQL RPC.

---

## Glossary of 0G Terms

| Term | Definition |
|---|---|
| **rootHash** | Merkle root hash of a file on 0G Storage — the CID equivalent |
| **Turbo indexer** | Faster 0G Storage network (higher fees, recommended) |
| **Standard indexer** | Slower 0G Storage network (lower fees) |
| **Router** | 0G Compute managed endpoint — `router-api.0g.ai` — OpenAI-compatible |
| **Payment Layer** | Shared on-chain balance contract for all 0G products |
| **neuron** | Smallest unit of 0G token (1e18 neuron = 1 0G) |
| **TEE** | Trusted Execution Environment — secure hardware enclave for verifiable compute |
| **verify_tee** | 0G Compute Router flag — synchronously verify TEE signature on inference |
| **tee_verified** | Boolean in `x_0g_trace` — whether TEE attestation passed |
| **x_0g_trace** | Metadata block on every Router response — provider, billing, attestation |
| **ERC-7857** | iNFT standard — NFTs that carry encrypted AI intelligence |
| **iNFT** | Intelligent NFT — tokenized AI agent with secure transfer mechanism |
| **Agentic ID** | 0G framework giving AI agents on-chain wallet identities |
| **ECIES** | Elliptic Curve Integrated Encryption Scheme — asymmetric encryption using wallet keypair |
| **0G DA** | Data Availability layer — guarantees data is always accessible, used by rollups |
| **Privy** | Auth provider — embedded crypto wallets with Web2 UX (Google/Apple SSO) |
| **MemData** | 0G Storage SDK class for uploading in-memory buffers (no disk write) |
| **ZgFile** | 0G Storage SDK class for uploading files from filesystem |
| **LUFY** | Memory scoring algorithm (usage + recency + emotional weight) |
| **Big Five (OCEAN)** | Openness, Conscientiousness, Extraversion, Agreeableness, Neuroticism |
| **canonical tags** | 40 acoustic event labels Mirror uses (e.g. [pause][emphasis][laugh]) |

---

## Reference URLs (Organized by Topic)

### 0G Core Concepts
- Overview: https://docs.0g.ai/introduction/understanding-0g
- Chain: https://docs.0g.ai/concepts/chain
- Compute: https://docs.0g.ai/concepts/compute
- Storage: https://docs.0g.ai/concepts/storage
- DA: https://docs.0g.ai/concepts/da
- iNFT concept: https://docs.0g.ai/concepts/inft

### 0G Developer Hub
- Getting Started: https://docs.0g.ai/developer-hub/getting-started
- Mainnet Overview: https://docs.0g.ai/developer-hub/mainnet/mainnet-overview
- Deploy Contracts: https://docs.0g.ai/developer-hub/building-on-0g/contracts-on-0g/deploy-contracts

### 0G Storage
- TypeScript SDK: https://docs.0g.ai/developer-hub/building-on-0g/storage/sdk
- Storage CLI: https://docs.0g.ai/developer-hub/building-on-0g/storage/storage-cli
- TS Starter Kit: https://github.com/0gfoundation/0g-storage-ts-starter-kit

### 0G Compute
- Overview: https://docs.0g.ai/developer-hub/building-on-0g/compute-network/overview
- Quickstart: https://docs.0g.ai/developer-hub/building-on-0g/compute-network/router/quickstart
- Authentication: https://docs.0g.ai/developer-hub/building-on-0g/compute-network/router/authentication
- Deposits & Billing: https://docs.0g.ai/developer-hub/building-on-0g/compute-network/router/account/deposits
- Models: https://docs.0g.ai/developer-hub/building-on-0g/compute-network/router/models
- Chat Completions: https://docs.0g.ai/developer-hub/building-on-0g/compute-network/router/features/chat-completions
- Verifiable Execution: https://docs.0g.ai/developer-hub/building-on-0g/compute-network/router/features/verifiable-execution
- Routing: https://docs.0g.ai/developer-hub/building-on-0g/compute-network/router/routing

### 0G iNFT / ERC-7857
- Overview: https://docs.0g.ai/developer-hub/building-on-0g/inft/inft-overview
- Integration Guide: https://docs.0g.ai/developer-hub/building-on-0g/inft/integration
- ERC-7857 Standard: https://docs.0g.ai/developer-hub/building-on-0g/inft/erc7857
- GitHub (sample contracts): https://github.com/0gfoundation/0g-agent-nft/tree/eip-7857-draft

### 0G DA
- Integration: https://docs.0g.ai/developer-hub/building-on-0g/da-integration
- Deep Dive: https://docs.0g.ai/developer-hub/building-on-0g/da-deep-dive

### Agentic ID
- Examples: https://github.com/0gfoundation/agenticID-examples

### Privy
- Expo SDK: https://docs.privy.io/guide/expo
- Server Auth: https://docs.privy.io/guide/server-auth

### Explorers
- Chain: https://chainscan.0g.ai
- Storage: https://storagescan.0g.ai
- Ecosystem: https://explorer.0g.ai/mainnet/home
