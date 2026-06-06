# 20-Day Execution Plan — Instabrain Decentralised Personality Protocol

**Version:** 1.0  
**Start Date:** Day 1 (whenever you begin)  
**Team Assumption:** 1-2 full-stack devs + 1 smart contract dev (can be same person)  
**Risk Level:** Medium — no full rewrite, 80% code reuse

---

## Guiding Principles

1. **Never break prod.** Every change is additive or behind a feature flag.
2. **Database first.** Schema changes before code changes.
3. **Parallel infra.** 0G + chain run alongside Supabase (not replacing it yet).
4. **Ship working slices.** End of each week = something that runs end-to-end.
5. **Test on testnet.** No mainnet until Day 18.

---

## Week 1 — Days 1–7: Foundation & Backend Refactor

**Goal:** Backend becomes architecture-ready for decentralisation. No UX changes. No blockchain yet.

---

### Day 1: Codebase Audit + Schema Prep

**Morning (4h)**
- [ ] Read all existing routes thoroughly (chat, memory/*, persona/*)
- [ ] Document every Supabase table used (columns, indexes, row counts)
- [ ] Map all `supabase.from(...)` calls that will need to change
- [ ] Create a feature flag system: `src/lib/flags.ts`

```typescript
// src/lib/flags.ts
export const FLAGS = {
  USE_0G_MEMORY:    process.env.FEAT_0G_MEMORY    === "true",
  USE_CHAIN_PERSONA: process.env.FEAT_CHAIN_PERSONA === "true",
  USE_X402_PAYMENT:  process.env.FEAT_X402_PAYMENT  === "true",
} as const;
```

**Afternoon (4h)**
- [ ] Write and run Supabase migration: `memory_cid_index` table (see memory-system.md §3.3)
- [ ] Write and run Supabase migration: `persona_cache` table
- [ ] Write and run Supabase migration: `payment_log` table
- [ ] Write and run Supabase migration: add `wallet_address` column to `users` table
- [ ] Add `archive_cids` column to `conversations` table

**Deliverable:** All new DB tables live in Supabase. No code changes.

---

### Day 2: 0G SDK Integration + Test

**Full Day (8h)**
- [ ] Install `@0glabs/0g-ts-sdk` and `ethers`
- [ ] Create `src/lib/0g-client.ts` (see 0g-integration.md §3.2)
- [ ] Create `scripts/test-0g-upload.ts` (see 0g-integration.md §9)
- [ ] Get 0G testnet tokens from faucet
- [ ] Run upload test → verify retrieval
- [ ] Create `src/lib/0g-resilient.ts` (fallback strategy)
- [ ] Add `ZERO_G_*` env vars to `.env.local` and Vercel dashboard

**Deliverable:** Can upload JSON to 0G, retrieve it, verify hash. Test script passes.

---

### Day 3: Memory System Refactor (Extract)

**Full Day (8h)**
- [ ] Create `src/lib/memory-hash.ts` (`hashMemoryContent`, `verifyChunkIntegrity`)
- [ ] Create `src/lib/types-0g.ts` (MemoryChunk, ConversationChunk schemas)
- [ ] Refactor `src/app/api/memory/extract/route.ts`:
  - Keep Gemini extraction logic IDENTICAL
  - Add `if (FLAGS.USE_0G_MEMORY)` branch:
    - Store chunk on 0G
    - Index CID in `memory_cid_index`
  - Else: keep current Supabase insert (unchanged fallback)
- [ ] Write unit tests for hash functions
- [ ] Test extract route with `USE_0G_MEMORY=true` in local dev

**Deliverable:** Memory extraction writes to 0G when flag is on. Falls back to Supabase when off.

---

### Day 4: Memory System Refactor (Recall)

**Full Day (8h)**
- [ ] Refactor `src/app/api/memory/recall/route.ts`:
  - Keep Gemini ranking logic IDENTICAL
  - Add `if (FLAGS.USE_0G_MEMORY)` branch:
    - Fetch CID index from Supabase
    - Batch fetch chunks from 0G DA
    - Verify integrity (`verifyChunkIntegrity`)
    - Run Gemini ranking on retrieved chunks
  - Else: keep current path (unchanged)
- [ ] Implement graceful fallback (0G timeout → Supabase content cache)
- [ ] Load test: simulate 50 CIDs, measure retrieval latency
- [ ] Target: <300ms for 50 CID batch on testnet

**Deliverable:** Memory recall works end-to-end through 0G. Latency within budget.

---

### Day 5: Persona Abstraction Layer

**Full Day (8h)**
- [ ] Create `src/lib/types-protocol.ts` (PersonaIdentity, PersonaSnapshot, full type system)
- [ ] Create `src/lib/persona-0g.ts` (`pushPersonaSnapshot`, `fetchPersonaSnapshot`)
- [ ] Create `src/lib/persona-resolver.ts`:
  - `resolvePersona(creatorId)` — cache-first, stateless
  - For now: reads from Supabase (not chain yet — chain comes Day 9)
  - But outputs `PersonaSnapshot` type (protocol-conformant)
- [ ] Update `assemble4LayerPrompt()` in `/api/chat/route.ts`:
  - Accept `PersonaSnapshot` from resolver instead of raw Supabase data
  - All 4 layers still assembled the same way — just source changes
- [ ] Test chat end-to-end with new resolver

**Deliverable:** `assemble4LayerPrompt()` is now source-agnostic. Ready for chain resolver.

---

### Day 6: Conversation Archiver + Memory Export

**Full Day (8h)**
- [ ] Create `src/lib/memory-chunker.ts` (`chunkConversation`, `SEGMENT_SIZE=6`)
- [ ] Create `src/app/api/memory/archive/route.ts`:
  - Chunk conversation messages
  - Upload all chunks to 0G DA
  - Store CIDs in `conversations.archive_cids`
  - Delete old messages from Supabase (keep last 10)
- [ ] Create `src/app/api/memory/export/route.ts`:
  - Return all user memory chunks as JSON download
  - Verify ownership (userId check)
- [ ] Update `src/app/api/memory/forget/route.ts`:
  - Delete from `memory_cid_index` instead of `mind_post_memories`
- [ ] Test archive → export flow

**Deliverable:** Full memory lifecycle works. User can export and delete memories.

---

### Day 7: Buffer + Integration Test

**Full Day (8h)**
- [ ] End-to-end integration test:
  1. Create a mind post
  2. Start conversation (chat)
  3. Extract memories → verify they land on 0G
  4. New conversation → recall memories → verify from 0G
  5. Archive conversation → verify CIDs stored
  6. Export memories → verify JSON correct
- [ ] Fix any issues found
- [ ] Write `docs/runbook-week1.md` (what changed, how to test, how to roll back)
- [ ] Enable `FEAT_0G_MEMORY=true` on staging environment

**Week 1 Deliverable:** Memory system is fully decentralised (0G) on staging. Backend is source-agnostic for persona data.

---

## Week 2 — Days 8–14: Identity + Payments + Agent System

**Goal:** NFT identity minting live. x402 payment layer active. Influencer tier designed.

---

### Day 8: Smart Contract Setup

**Full Day (8h)**
- [ ] Set up Hardhat or Foundry project in `/contracts/`
- [ ] Write `PersonaIdentityRegistry.sol` (see personality-protocol.md §3.1)
- [ ] Write `InteractionEscrow.sol` (see payment-x402.md §5.1)
- [ ] Write basic tests for both contracts (mint, update, deposit, deduct)
- [ ] Deploy both contracts to testnet
- [ ] Save contract addresses to `.env.local`

```
Directory structure:
contracts/
├── src/
│   ├── PersonaIdentityRegistry.sol
│   └── InteractionEscrow.sol
├── test/
│   ├── PersonaIdentityRegistry.t.sol
│   └── InteractionEscrow.t.sol
└── hardhat.config.ts (or foundry.toml)
```

**Deliverable:** Both contracts deployed on testnet. Tests pass.

---

### Day 9: Chain Persona Resolver

**Full Day (8h)**
- [ ] Create `src/lib/chain.ts` (see personality-protocol.md §4.1):
  - `resolvePersona(creatorId)` — reads from chain + 0G
  - Cache result in `persona_cache` Supabase table (72h TTL)
  - Integrity verification (hash check)
- [ ] Update `src/lib/persona-resolver.ts`:
  - If `FLAGS.USE_CHAIN_PERSONA`: call `chain.ts` resolver
  - Else: Supabase fallback (unchanged)
- [ ] Create `src/app/api/persona/mint/route.ts` (see personality-protocol.md §5):
  - Generate PersonaSnapshot from calibration data
  - Push to 0G DA
  - Mint NFT (backend signs on behalf of user — gasless UX for now)
- [ ] Test: calibrate persona → mint → resolve → verify in /api/chat

**Deliverable:** Personas can be minted as NFTs. Chain resolver works in /api/chat.

---

### Day 10: Persona Update + Sync Routes

**Full Day (8h)**
- [ ] Create `src/app/api/persona/sync/route.ts`:
  - Pull latest PersonaRecord from chain
  - Fetch PersonaSnapshot from 0G DA
  - Verify integrity
  - Update `persona_cache`
- [ ] Update `src/app/api/persona/update/route.ts`:
  - If persona has been minted: update onchain (call `updatePersona()`)
  - Else: update Supabase as before (backwards compatible)
- [ ] Create `src/app/api/persona/approve-app/route.ts`:
  - Let creator approve third-party apps to use their persona
- [ ] Add background cron: refresh `persona_cache` for any record >60h old

**Deliverable:** Full persona lifecycle onchain. Existing calibrate flow still works.

---

### Day 11: x402 Payment Middleware

**Full Day (8h)**
- [ ] Create `src/lib/x402.ts` (see payment-x402.md §4.1):
  - `verifyX402Payment()`
  - `paymentRequired()`
  - `buildMessageRequirement()`
- [ ] Create `src/lib/x402-config.ts` (pricing constants)
- [ ] Create `src/lib/payment-log.ts` (logPayment())
- [ ] Create Supabase table: `payment_log` (if not done Day 1)
- [ ] Update `/api/chat/route.ts`:
  - Add `if (FLAGS.USE_X402_PAYMENT)` block
  - If persona.pricePerMsg > 0: verify payment or return 402
  - Log successful payment

**Note:** For Day 11, use a mock x402 facilitator — real facilitator integration is Day 12.

**Deliverable:** x402 gate works in /api/chat. Returns 402 for paid personas, accepts mock payment header.

---

### Day 12: x402 Facilitator + Escrow Integration

**Full Day (8h)**
- [ ] Research and integrate a real x402 facilitator (Coinbase x402 or build simple one)
- [ ] Update `src/lib/x402.ts` to call real facilitator endpoint
- [ ] Create backend escrow deduction helper: `src/lib/escrow.ts`
  - `deductInteraction(user, creator, amount, nonce)` — calls `InteractionEscrow.deductForInteraction()`
  - Signs with backend wallet
  - Stores nonce to prevent replay
- [ ] Update `/api/chat` to call escrow deduction after successful payment verify
- [ ] Create `src/app/api/payments/balance/route.ts`: check user's prepaid balance
- [ ] Create `src/app/api/payments/deposit/route.ts`: initiate deposit flow

**Deliverable:** Full x402 payment flow working on testnet. Paid personas require payment. Creator earnings accumulate in escrow.

---

### Day 13: Influencer Agent System

**Full Day (8h)**
- [ ] Create `src/lib/influencer-tier.ts`:
  - InfluencerTier type definition
  - `getInfluencerTier(creatorId)` — checks chain for tier status
  - `computePrice(basePricePerMsg, tier)` — applies multiplier
- [ ] Create `src/app/api/influencer/register/route.ts`:
  - Creator registers as influencer (admin-approved initially)
  - Tier stored onchain (add to PersonaIdentityRegistry or separate contract)
- [ ] Create `src/app/api/influencer/stats/route.ts`:
  - Total interactions, total earned, top fans
  - Read from `payment_log` + onchain
- [ ] Update `/api/chat` pricing to use `computePrice()` for influencer personas
- [ ] Add `requiresHold` check: if influencer requires token hold, verify before serving

**Deliverable:** Influencer tier system works. Premium pricing applied. Token-gated access works.

---

### Day 14: Buffer + Week 2 Integration Test

**Full Day (8h)**
- [ ] End-to-end flow:
  1. Mint persona NFT ✓
  2. Resolve persona from chain ✓
  3. Start paid conversation (x402) ✓
  4. Memories extracted → 0G ✓
  5. Next conversation → memories recalled → 0G ✓
  6. Creator earnings accumulate in escrow ✓
  7. Creator withdraws earnings ✓
- [ ] Fix any issues
- [ ] Enable `FEAT_CHAIN_PERSONA=true` + `FEAT_X402_PAYMENT=true` on staging
- [ ] Write `docs/runbook-week2.md`

**Week 2 Deliverable:** Full decentralised stack working on testnet. Payments flowing. Personas onchain.

---

## Week 3 — Days 15–20: Marketplace + Polish + Mainnet

**Goal:** Marketplace live. System hardened. Mainnet deployment.

---

### Day 15: Marketplace Contract

**Full Day (8h)**
- [ ] Write `PersonaMarketplace.sol`:
  - Gift assets to personalities (send USDC → creator gets it, sender gets receipt NFT)
  - Interaction rights trading (buy N-message access tokens for a creator)
  - Token-gated access (hold access token → skip payment per message)
- [ ] Deploy to testnet
- [ ] Write tests

```solidity
// Key functions:
function giftCreator(uint256 personaTokenId, uint256 usdcAmount, string calldata message) external;
function buyAccessTokens(uint256 personaTokenId, uint256 count) external returns (uint256 tokenId);
function hasAccess(address user, uint256 personaTokenId) external view returns (bool);
```

**Deliverable:** Marketplace contract deployed and tested.

---

### Day 16: Marketplace API Routes

**Full Day (8h)**
- [ ] Create `src/app/api/marketplace/gift/route.ts`:
  - Send gift with optional message
  - Creator receives USDC, giver gets receipt
- [ ] Create `src/app/api/marketplace/access/buy/route.ts`:
  - Buy N-message access tokens for a creator
- [ ] Create `src/app/api/marketplace/access/check/route.ts`:
  - Check if user has valid access tokens for a creator
- [ ] Update `/api/chat` payment check:
  - If user has valid access token → skip per-message payment
- [ ] Create `src/app/api/marketplace/leaderboard/route.ts`:
  - Top gifted creators, top earning creators

**Deliverable:** Marketplace fully functional via API.

---

### Day 17: Mirror App Connection

**Full Day (8h)**
- [ ] Create `src/lib/vad-shared.ts`:
  - Move VAD pipeline from `instabrain-backend/src/lib/vad.ts` to shared location
  - This is the code that's currently duplicated in mirror-app
- [ ] Create `src/app/api/mirror/rewrite/route.ts`:
  - Accept: transcript + personaId + scenarioId
  - Resolve persona from chain (uses existing resolver)
  - Apply 3-layer Mirror pipeline (text rewrite + strategic tags + VAD)
  - Return: optimised tagged text + Fish TTS audio
- [ ] This route is x402-enabled (Mirror users pay per Take)
- [ ] Test with mirror-app (connect mirror-app to this route)

**Deliverable:** Mirror app now calls backend for AI pipeline instead of doing it locally. Shared VAD. x402 payments.

---

### Day 18: Security Hardening + Mainnet Prep

**Full Day (8h)**
- [ ] Security audit checklist:
  - [ ] All payment routes verify ownership (user_id from session, not request body)
  - [ ] Replay attack prevention (nonces in escrow contract)
  - [ ] Integrity checks on all 0G fetches
  - [ ] Rate limiting on all AI routes (existing or new)
  - [ ] No private keys in logs or error messages
  - [ ] Supabase RLS policies updated for new tables
- [ ] Choose mainnet chain (Base L2 recommended — low fees, USDC native, EVM)
- [ ] Deploy contracts to Base mainnet
- [ ] Configure mainnet RPC + contract addresses in Vercel
- [ ] Full test run on mainnet (use real USDC, small amounts)

**Deliverable:** Contracts on mainnet. Security review passed.

---

### Day 19: iOS App Updates

**Full Day (8h)**
- [ ] Update `instabrain-ios`:
  - Add wallet connection (Coinbase Wallet SDK or WalletConnect)
  - Add `lib/payments.ts` (`depositBalance`, `getBalance`)
  - Show balance indicator in UI
  - Handle 402 responses from backend (prompt to deposit)
  - Show persona NFT status on profile screen
  - Add "Mint your persona" CTA after calibration
- [ ] Update `mirror-app`:
  - Connect to `/api/mirror/rewrite` instead of local pipeline
  - Add wallet connect for Mirror Takes payments
- [ ] Test both apps against mainnet backend

**Deliverable:** iOS apps handle payments and show onchain persona status.

---

### Day 20: Final Testing + Launch

**Full Day (8h)**
- [ ] Full regression test of all existing features (nothing should be broken)
- [ ] Load test: 100 concurrent /api/chat requests → verify latency + 0G hold
- [ ] Enable all flags in production:
  - `FEAT_0G_MEMORY=true`
  - `FEAT_CHAIN_PERSONA=true`
  - `FEAT_X402_PAYMENT=true`
- [ ] Monitor dashboards:
  - Vercel function logs
  - Supabase query performance
  - 0G DA node status
  - Contract events (Etherscan/Basescan)
- [ ] Document known limitations + next sprint items
- [ ] Write `docs/post-launch-runbook.md`

**Week 3 Deliverable:** Full system live on mainnet. Both apps updated. Marketplace active.

---

## Summary Table

| Day | Focus | Key Output |
|-----|-------|-----------|
| 1 | Audit + DB schema | New Supabase tables, feature flags |
| 2 | 0G SDK | Upload/download working, test passes |
| 3 | Memory extract | Extract → 0G DA |
| 4 | Memory recall | Recall ← 0G DA |
| 5 | Persona abstraction | Source-agnostic prompt assembly |
| 6 | Archive + export | Conversation archive on 0G, user export |
| 7 | Week 1 integration | End-to-end memory flow on staging |
| 8 | Smart contracts | Both contracts deployed on testnet |
| 9 | Chain persona resolver | Persona from NFT in /api/chat |
| 10 | Persona update/sync | Full persona lifecycle onchain |
| 11 | x402 middleware | Payment gate in /api/chat |
| 12 | Escrow integration | Real payments flowing |
| 13 | Influencer system | Premium tiers + token-gated access |
| 14 | Week 2 integration | Full decentralised stack on staging |
| 15 | Marketplace contract | Gift + access tokens deployed |
| 16 | Marketplace APIs | Gift, buy, leaderboard routes |
| 17 | Mirror connection | Mirror app on backend pipeline |
| 18 | Security + mainnet | Contracts on Base mainnet |
| 19 | iOS updates | Wallet + payment UI in both apps |
| 20 | Launch | Everything live, flags enabled |

---

## Risk Register

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| 0G DA node slowness (>3s) | Medium | Medium | Fallback to Supabase cache (Day 2) |
| Contract bug after deploy | Low | High | Thorough testing Days 8-9, audit Day 18 |
| x402 facilitator unavailable | Medium | High | Mock facilitator fallback + Stripe bridge |
| Gemini API throttling under load | Low | Medium | Rate limit + queue (existing pattern) |
| iOS wallet UX friction | High | Medium | Default to Supabase flow, wallet optional |
| 0G testnet instability | High | Low | All core logic tested locally first |

---

## Dev Responsibilities (2-person team)

**Dev A — Backend + Infra:**
- Days 1-7: Memory system (Days 2-6)
- Days 8-12: Contract deploy + chain integration
- Days 15-16: Marketplace
- Day 18: Security + mainnet

**Dev B — Protocol + Frontend:**
- Days 1-7: Schema + flags (Day 1) + Persona abstraction (Day 5)
- Days 9-14: Persona resolver + x402 + influencer
- Day 17: Mirror app connection
- Days 19-20: iOS updates + launch

---

## Environment Variables Checklist

Before Day 2:
```
ZERO_G_RPC_URL=https://evmrpc-testnet.0g.ai
ZERO_G_DA_ENDPOINT=https://rpc-storage-testnet.0g.ai
ZERO_G_PRIVATE_KEY=<backend wallet private key>
```

Before Day 8:
```
EVM_RPC_URL=<testnet RPC>
PERSONA_REGISTRY_ADDRESS=<deployed contract>
MARKETPLACE_ADDRESS=<deployed contract>
CHAIN_ID=<testnet chain ID>
```

Before Day 11:
```
X402_FACILITATOR_URL=<facilitator endpoint>
X402_NETWORK=<network name>
USDC_CONTRACT_ADDRESS=<USDC on testnet>
PROTOCOL_WALLET_ADDRESS=<protocol fee wallet>
```

Before Day 18:
```
# Update all above to mainnet values
EVM_RPC_URL=https://mainnet.base.org
CHAIN_ID=8453
```
