# Instabrain + Mirror App — Web3 Migration Plan

**Generated:** 2026-06-06  
**Stack Target:** 0G Storage + 0G Compute + ERC-7857 iNFT + Privy Auth + 0G Chain  
**Purpose:** Pitch to 0G Foundation — comprehensive migration roadmap

---

## Section 1: Feature Mapping

Every feature in the current app mapped to its Web3 implementation.

### 1.1 Authentication

| Current | 0G/Web3 Implementation | Service | Migration Type |
|---|---|---|---|
| Supabase Auth (email/password) | **Privy** — wallet-based identity, embedded wallets via Google/Apple SSO | Privy | Full replacement |
| Apple OAuth → Supabase session | Privy social login → embedded wallet auto-provisioned | Privy | Full replacement |
| Google OAuth → Supabase session | Same — Privy handles Google, provisions wallet | Privy | Full replacement |
| JWT Bearer token (Supabase) | Privy JWT → wallet signature → backend auth | Privy | Full replacement |
| `getAuthedUser()` — Supabase network call per request | `verifyPrivyToken()` — JWT verification (no network call, stateless) | Privy | Performance upgrade |

**Result:** Every user gets a crypto wallet automatically (embedded wallet via Privy). No seed phrase UX friction. Users who upgrade to a full wallet can export and use their identity anywhere.

### 1.2 Voice Captions + Audio Storage

| Current | 0G/Web3 Implementation | Service | Migration Type |
|---|---|---|---|
| Raw M4A → Supabase Storage bucket `voice-captions` | Raw M4A → **0G Storage** (encrypted ECIES with user's wallet public key) | 0G Storage | Full migration |
| `audio_url: "userId/captionId.m4a"` path in DB | `audio_root_hash: "0x..."` Merkle root hash stored in Supabase index | 0G Storage | Schema change |
| Service-role Supabase key for writes | Backend signer wallet signs 0G Storage upload | 0G Storage | Auth change |
| User cannot access audio without backend | User can download their own audio with wallet private key → ECIES decryption | 0G Storage | Privacy upgrade |

**New voice storage flow:**
```typescript
// lib/0g-voice-storage.ts
import { Indexer, MemData } from '@0gfoundation/0g-storage-ts-sdk';

async function uploadVoiceClip(audioBytes: Uint8Array, userWalletPubKey: string) {
  const memData = new MemData(audioBytes);
  const [tx, err] = await indexer.upload(memData, RPC_URL, backendSigner, {
    encryption: { type: 'ecies', recipientPubKey: userWalletPubKey }
  });
  return { rootHash: tx.rootHash, txHash: tx.txHash };
}
```

### 1.3 Episodic Memory System

| Current | 0G/Web3 Implementation | Service | Migration Type |
|---|---|---|---|
| `mind_post_memories` PostgreSQL table (content stored) | **Hybrid**: Supabase = index only, **0G Storage** = content | 0G Storage | Hybrid |
| Memory recall via pgvector + Gemini text ranking | Same ranking, but content fetched from 0G Storage by root hash | 0G Storage | Augmented |
| Memories lost if Supabase churns | Memories survive — user owns root hashes on-chain | 0G Storage | Ownership upgrade |
| 30-day credit cycle reset | Credits tracked on-chain (optional) | 0G Chain | Enhancement |

**Migration schema (Supabase `mind_post_memories` → index table):**
```sql
-- Add to existing table
ALTER TABLE mind_post_memories
  ADD COLUMN storage_root_hash TEXT,     -- 0G Storage rootHash
  ADD COLUMN storage_tx_hash TEXT,       -- on-chain confirmation
  ADD COLUMN content_hash TEXT;          -- SHA-256 of plaintext content (integrity)

-- Remove content column (migrate data first, then drop)
-- ALTER TABLE mind_post_memories DROP COLUMN content; -- Phase 3 only
```

### 1.4 Creator Persona (AI System Prompt)

| Current | 0G/Web3 Implementation | Service | Migration Type |
|---|---|---|---|
| `creator_personas` table: `base_system_prompt TEXT` | Persona JSON → encrypted on **0G Storage** → rootHash in Supabase | 0G Storage | Hybrid |
| Persona "owned" by Instabrain platform | Persona minted as **ERC-7857 iNFT** — owned by creator's wallet | 0G Chain + iNFT | Ownership revolution |
| No persona portability | Persona usable in any 0G-compatible app — portable, tradeable, licenseable | 0G Chain | Business model change |
| No version history | Each persona update = new rootHash version (immutable history on 0G Storage) | 0G Storage | Provenance |

### 1.5 AI Chat Inference

| Current | 0G/Web3 Implementation | Service | Migration Type |
|---|---|---|---|
| Gemini 2.5 Flash (centralized Google API) | **Primary**: Gemini (keep for quality) + **0G Compute Router** (fallback + verifiable) | 0G Compute | Hybrid |
| No proof of which model ran | `verify_tee: true` → `x_0g_trace.tee_verified` in every response | 0G Compute | Verifiability |
| User must trust Instabrain ran the right persona | TEE attestation proves which model + persona was used | 0G Compute | Trust upgrade |
| Fixed Gemini pricing | 0G Compute: pay-per-token, market-driven, potentially cheaper | 0G Compute | Cost reduction |
| Revenue: only Stripe subscription | On-chain micropayment per inference → creator gets cut | 0G Compute + Chain | New revenue model |

**Hybrid inference routing:**
```typescript
// lib/inference-router.ts
async function routeInference(prompt: string, useVerifiable = false) {
  if (useVerifiable) {
    // Use 0G Compute Router for verifiable execution
    const client = new OpenAI({
      baseURL: "https://router-api.0g.ai/v1",
      apiKey: process.env.ZERO_G_ROUTER_API_KEY,
    });
    return client.chat.completions.create({
      model: "zai-org/GLM-5-FP8",
      messages: [...],
      verify_tee: true,  // TEE-backed, cryptographically provable
    });
  } else {
    // Default: Gemini 2.5 Flash (better quality for zh-TW/EN/JA right now)
    return geminiClient.generateContent({...});
  }
}
```

### 1.6 TTS / Voice Cloning

| Current | 0G/Web3 Implementation | Service | Migration Type |
|---|---|---|---|
| Fish Audio S2-Pro (centralized) | **Keep Fish Audio** for quality (0G STT/TTS not yet competitive) | Fish Audio | No change (MVP) |
| Fish voice ID stored in `users.voice_id` | Fish voice ID + **0G Storage rootHash of original clone audio** | 0G Storage | Augmented |
| Voice clone data not user-owned | Clone audio encrypted on 0G Storage, accessible only to wallet owner | 0G Storage | Privacy upgrade |

### 1.7 Credit / Payment System

| Current | 0G/Web3 Implementation | Service | Migration Type |
|---|---|---|---|
| PostgreSQL `user_credits` table | Credits stay in Supabase (fast, no gas for every op) | Supabase | No change (MVP) |
| `credit_ledger` audit table | Optional: publish ledger to 0G Storage for tamper-proof audit | 0G Storage | Enhancement |
| Stripe only ($7.99/mo) | **Stripe + on-chain payment** (deposit 0G tokens for compute) | 0G Chain | Additive |
| No creator revenue share | Creator wallet receives micropayment per chat interaction | 0G Chain | New feature |
| Credit reset on Instabrain's schedule | User can top up with 0G tokens any time, no cycle | 0G Chain | UX improvement |

### 1.8 Interview Coaching

| Current | 0G/Web3 Implementation | Service | Migration Type |
|---|---|---|---|
| Interview sessions in Supabase | Session metadata in Supabase, session transcript on 0G Storage | 0G Storage | Hybrid |
| No provenance on interview scores | Interview report + score anchored to 0G Storage rootHash | 0G Storage | Verifiability |
| Interview practice uses Gemini | Could use 0G Compute for verifiable "AI coach" certification | 0G Compute | Enhancement |
| No ownership of practice history | All interview takes archived to user-controlled 0G Storage | 0G Storage | Data sovereignty |

### 1.9 Voice Matching System

| Current | 0G/Web3 Implementation | Service | Migration Type |
|---|---|---|---|
| `voice_matches` table (not fully built) | Match metadata on Supabase, voice clips on 0G Storage | 0G Storage | Hybrid |
| Future: personas chat with each other | **iNFT personas can be licensed** to interact: creator earns per match | ERC-7857 iNFT | Business model |

### 1.10 Notifications + Streaks

| Current | 0G/Web3 Implementation | Service | Migration Type |
|---|---|---|---|
| Expo Push API | **Keep as-is** (push infra works fine) | Expo | No change |
| Streak in Supabase `users.mind_streak` | Keep in Supabase; on-chain streak milestones as NFT achievements | 0G Chain | Additive |

---

## Section 2: Privy Auth Integration

### Why Privy
Privy solves the core Web3 UX problem: users shouldn't need MetaMask or seed phrases. Privy:
- Creates embedded wallets automatically for email/Google/Apple login
- Manages key custody (MPC-based, recoverable)
- Provides React Native SDK (`@privy-io/expo`)
- Returns a signed JWT from which a wallet address is derived
- Users can later export to external wallets (Metamask, Coinbase)

### Auth Flow (New)
```
User taps "Sign in with Apple" (mirror-app)
  │
  ▼
Privy handles OAuth → provisions embedded wallet (EVM)
  → Returns: { userId, walletAddress, privyJwt }
  │
  ▼
mirror-app sends:
  POST /api/... 
  Authorization: Bearer <privyJwt>
  X-Wallet-Address: 0x...
  │
  ▼
instabrain-backend:
  const { userId } = await verifyPrivyToken(privyJwt);
  const walletAddress = req.headers['x-wallet-address'];
  // No network call — JWT verification is local
  │
  ▼
Supabase maps: auth_id (Privy userId) → internal user_id → wallet_address
```

### Wallet Connection to 0G
```typescript
// lib/0g-wallet.ts
import { usePrivy, useWallets } from '@privy-io/expo';
import { ethers } from 'ethers';

export async function get0GWalletSigner() {
  const { wallets } = useWallets();
  const embeddedWallet = wallets.find(w => w.walletClientType === 'privy');
  
  // Get EIP-1193 provider from Privy embedded wallet
  const provider = await embeddedWallet.getEthereumProvider();
  const web3Provider = new ethers.BrowserProvider(provider);
  
  // Switch to 0G network
  await embeddedWallet.switchChain(16661);  // 0G Mainnet
  
  return web3Provider.getSigner();
}
```

### Privy → 0G Compute Payment
```typescript
// User wants to pay for compute directly (on-chain credits)
async function depositComputeCredits(amount: bigint) {
  const signer = await get0GWalletSigner();
  const paymentContract = new ethers.Contract(
    '0xA3b15Bd2aD18BFB6b5f92D8AA9F444Dd59d1cE32',  // 0G Payment Layer (mainnet)
    PAYMENT_ABI,
    signer
  );
  const tx = await paymentContract.deposit({ value: amount });
  await tx.wait();
}
```

### Dual Auth During Transition
Support both old (Supabase JWT) and new (Privy JWT) during migration:
```typescript
// instabrain-backend/src/lib/auth.ts
export async function getAuthedUser(req: Request) {
  const header = req.headers.get('authorization') ?? '';
  if (!header.startsWith('Bearer ')) return null;
  const token = header.slice(7).trim();

  // Try Privy first (new wallets)
  if (token.startsWith('privy-')) {
    return verifyPrivyToken(token);
  }
  
  // Fall back to Supabase JWT (existing users)
  return verifySupabaseToken(token);
}
```

---

## Section 3: Architecture Redesign

### New System Architecture

```
╔══════════════════════════════════════════════════════════════════╗
║                    mirror-app (iOS/Android)                       ║
║                                                                   ║
║  Privy Auth (@privy-io/expo)                                      ║
║   → embedded wallet (EVM, chain 16661)                            ║
║   → Privy JWT + wallet address sent on every API call             ║
║                                                                   ║
║  Voice Pipeline (unchanged):                                      ║
║   expo-av record → multipart POST → backend → Fish TTS play       ║
║                                                                   ║
║  New: on-chain balance display, iNFT persona management           ║
╚════════════════════╤══════════════════════════════════════════════╝
                     │ HTTPS + Privy JWT + wallet address
                     ▼
╔══════════════════════════════════════════════════════════════════╗
║     instabrain-backend (Next.js 16, Vercel — STATELESS LAYER)    ║
║                                                                   ║
║  Auth: verifyPrivyToken() — local JWT, no network call            ║
║  Credits: Supabase deduct_credits_atomic() — kept as-is           ║
║                                                                   ║
║  /api/voice/caption → Gemini audio caption                        ║
║       └→ upload to 0G Storage (encrypted for user wallet)         ║
║       └→ store rootHash in Supabase voice_captions                ║
║                                                                   ║
║  /api/chat/reply  → load persona from 0G Storage (cached Supabase)║
║       └→ load memories: Supabase index → 0G Storage content       ║
║       └→ Gemini inference (primary) or 0G Compute (verifiable)    ║
║       └→ Fish TTS (unchanged)                                     ║
║                                                                   ║
║  /api/memory/extract → Gemini extract → store in 0G Storage       ║
║       └→ index in Supabase (rootHash, importance, metadata)        ║
║                                                                   ║
║  /api/persona/mint-inft → encrypt persona → 0G Storage            ║
║       └→ mint ERC-7857 iNFT → creator wallet                      ║
║       └→ cache in Supabase creator_personas (72h TTL)             ║
║                                                                   ║
║  /api/persona/authorize → grant chat access without ownership     ║
║       └→ iNFT.authorizeUsage(tokenId, callerWallet, permissions)  ║
╚══════╤═════════════════════╤════════════════════════╤═════════════╝
       │                     │                        │
       ▼                     ▼                        ▼
 ┌──────────────┐  ┌──────────────────────┐  ┌───────────────────┐
 │  SUPABASE    │  │   0G INFRASTRUCTURE  │  │  EXTERNAL APIs    │
 │  (Hot cache  │  │                      │  │                   │
 │  + index)    │  │  0G Storage:         │  │  Fish Audio S2Pro │
 │              │  │  - voice clips       │  │  Gemini 2.5 Flash │
 │  Auth bridge │  │  - memory content    │  │  Privy (auth)     │
 │  rootHash    │  │  - persona snapshots │  │  Stripe           │
 │  index       │  │  - clone audio       │  │  Expo Push        │
 │  Supabase    │  │                      │  │                   │
 │  credits     │  │  0G Compute Router:  │  │                   │
 │  (72h TTL    │  │  - verifiable chat   │  │                   │
 │  persona     │  │  - fallback inference│  │                   │
 │  cache)      │  │                      │  │                   │
 │              │  │  0G Chain (16661):   │  │                   │
 │              │  │  - ERC-7857 iNFT     │  │                   │
 │              │  │  - Payment Layer     │  │                   │
 └──────────────┘  └──────────────────────┘  └───────────────────┘
```

### Data Flow — New Chat Request

```
Client → POST /api/chat/reply (Privy JWT + wallet)
  │
  ├─ verifyPrivyToken() [local, ~1ms]
  ├─ chargeCredits() [Supabase RPC, ~20ms]
  │
  ├─ [parallel]
  │   ├─ Supabase: SELECT voice_captions WHERE id = captionId [~20ms]
  │   ├─ Supabase: SELECT mind_post_memories (rootHashes only) ORDER BY retention_score [~25ms]
  │   └─ Supabase: SELECT creator_personas (72h cache hit) [~15ms]
  │
  ├─ [if cache miss on persona]:
  │   └─ 0G Storage: download by rootHash → decrypt → cache in Supabase [~150ms]
  │
  ├─ 0G Storage: batch fetch memory content by rootHashes [~100-200ms parallel]
  │   └─ Fallback: Supabase `content` column (if still populated during migration)
  │
  ├─ assemble4LayerPrompt() [unchanged logic, ~1ms]
  ├─ Gemini 2.5 Flash inference [~300-800ms]
  └─ Return reply + X-Credits-Remaining

Latency budget (cache hit): ~400-700ms before first token (comparable to today)
Latency budget (cache miss): ~550-900ms (acceptable with SSE streaming)
```

### Smart Contract Requirements

**MirrorPersonaINFT.sol (ERC-7857 implementation):**
```solidity
contract MirrorPersonaINFT is ERC721, ERC7857 {
    // Maps tokenId → 0G Storage rootHash of encrypted persona
    mapping(uint256 => string) public personaStorageHash;
    
    // Maps tokenId → creator wallet (original creator, immutable)
    mapping(uint256 => address) public originalCreator;
    
    // Revenue split: per-chat royalty to original creator
    uint256 public constant CREATOR_ROYALTY_BPS = 500;  // 5%
    
    // Authorized chat sessions: tokenId → caller → expiry
    mapping(uint256 => mapping(address => uint256)) public chatAuthorizations;
    
    function mintPersona(
        string calldata storageRootHash,
        bytes32 metadataHash,
        address oracle
    ) external returns (uint256 tokenId);
    
    function authorizeChatSession(
        uint256 tokenId,
        address chatContract,
        uint256 expiresAt,
        uint256 maxInteractions
    ) external;  // Owner grants chat access to Instabrain backend wallet
}
```

**Which backend services remain vs get replaced:**

| Service | Status | Reason |
|---|---|---|
| Gemini 2.5 Flash (inference) | **Keep** | Best quality for zh-TW/EN/JA; no viable 0G Compute equivalent yet |
| Fish Audio S2-Pro (TTS) | **Keep** | No decentralized TTS option with comparable quality |
| Hume AI (emotion) | **Keep** | No equivalent in 0G Compute catalog |
| Supabase PostgreSQL | **Keep as cache/index** | Real-time query performance; demoted from source of truth |
| Supabase Auth | **Phase out** → Privy | Better wallet UX |
| Supabase Storage (audio) | **Migrate** → 0G Storage | Decentralization, user ownership |
| Stripe | **Keep + add 0G tokens** | Existing users; add crypto for new |
| Vercel hosting | **Keep** | API layer stays centralized (inference coordination) |

---

## Section 4: 0G-Specific Feature Enhancements

These are the killer features that make Mirror genuinely BETTER on 0G — not just equivalent.

### 4.1 Verifiable Mirror Identity (iNFT)
**Current:** Creator's persona lives in Instabrain's database. If the app shuts down, the personality is gone.

**With iNFT:** The creator's AI persona is minted as an ERC-7857 token on 0G Chain. It:
- Outlives the Instabrain app
- Can be used in any 0G-compatible platform
- Can be traded/sold/licensed in an open marketplace
- Carries cryptographic proof of authorship (original creator wallet = permanent royalty address)

**Pitch line:** *"Your Mirror persona isn't a profile in our database. It's a digital asset you own forever."*

### 4.2 Provable AI Replies (TEE Attestation)
**Current:** Users must trust that Mirror is actually running their persona prompt. We could swap the persona, add instructions, or manipulate replies.

**With 0G Compute `verify_tee: true`:** Every Mirror reply carries a TEE attestation proving:
- Exactly which model ran (e.g., `zai-org/GLM-5-FP8`)
- Exactly which provider hardware processed it
- The input → output integrity is cryptographically signed

**Feature: "Verified Reply" badge in UI.** Users can tap a reply and see the on-chain proof. Trust without trusting Instabrain.

**Pitch line:** *"Mirror's replies are cryptographically verified — not by us, but by the hardware that ran them."*

### 4.3 User-Owned Memory (Decentralized Memory Storage)
**Current:** Every memory is a row in our Postgres table. We own the data.

**With 0G Storage:** 
- Each memory chunk is encrypted with the user's wallet public key
- Stored on 0G Storage (decentralized, permanent)
- User can download all memories at any time with their private key
- GDPR-compliant by design: data is user-controlled, not platform-controlled
- Memory survives even if Instabrain shuts down

**Feature: "Export Your Memories"** — one-tap download of all memories as encrypted JSON, decryptable with their Privy wallet.

### 4.4 Persona Marketplace (AI-as-a-Service)
**Current:** Revenue = Stripe subscription only. Creator earns nothing per interaction.

**With ERC-7857 `authorizeUsage()`:**
- Creator lists their Mirror persona on a marketplace
- Other users pay (in 0G tokens) to have conversations with creator's AI
- Smart contract automatically splits revenue: 95% to creator, 5% to platform
- Creator's persona IS the product — tokenized, traceable, monetizable

**Feature: "Become a Creator"** — turn your Mirror persona into a subscription product. Fans pay to chat with your AI twin.

### 4.5 Interview Certification (On-Chain Achievement)
**Current:** Interview practice reports are just PDFs. No verifiable proof of skill.

**With 0G Storage + Chain:**
- Interview session report anchored to 0G Storage rootHash
- On-chain certificate (SBT — Soulbound Token) minted for score milestones
- Employers can verify: "This person passed Mirror's advanced interview benchmark on [date] with score [X]" — cryptographically

**Feature: "Share Your Achievement"** — LinkedIn-shareable on-chain interview certification.

### 4.6 AI-Powered Voice Matching (Trust Layer)
**Current:** Voice matching is just a social feature.

**With iNFT + 0G Compute:**
- Both personas verified as genuine (iNFT ownership) before a match
- The match itself runs on verifiable compute (TEE) — both parties know exactly what AI is processing
- Match transcript archived to both users' 0G Storage (each owns their copy)
- Fake/bot personas provably impossible (no iNFT = no match)

### 4.7 Agentic Mirror (Autonomous Operation)
**Current:** Mirror only responds when the user opens the app.

**With 0G Agentic ID:**
- Mirror persona gets its own wallet (Agentic ID)
- Mirror can proactively send voice memos (scheduled, autonomous)
- Mirror can interact with other Mirror agents (conversation between AI twins)
- Mirror wallet receives payments directly when others interact with the persona
- All autonomous actions are signed by Mirror's wallet (verifiable, not impersonatable)

---

## Section 5: Implementation Roadmap

### Phase 1: Foundation — Privy Auth + 0G Chain Connection
**Duration:** 1-2 weeks  
**Goal:** Users have wallets. App connects to 0G Chain. No features broken.

**Tasks:**
- Install `@privy-io/expo` in mirror-app
- Replace `sign-in.tsx` Apple/Google flows with Privy equivalents
- Update `lib/supabase.ts` → `lib/auth.ts` (Privy JWT + wallet address)
- Backend: create `src/lib/privy-auth.ts` — `verifyPrivyToken()` using Privy public JWKS
- Backend: update `getAuthedUser()` to support both Supabase JWT (legacy) + Privy JWT
- Add `wallet_address TEXT` column to Supabase `users` table
- Configure 0G Mainnet (16661) in Privy dashboard
- Test: existing users can still log in; new users get embedded wallets

**Files to change:**
- `mirror-app/app/sign-in.tsx`
- `mirror-app/lib/supabase.ts` → split into `lib/auth.ts` + `lib/supabase.ts`
- `instabrain-backend/src/lib/voice/auth.ts`
- `instabrain-backend/src/middleware.ts`

**New files:**
- `instabrain-backend/src/lib/privy-auth.ts`
- `instabrain-backend/src/lib/0g-wallet.ts`

**Complexity:** Medium — auth is core, requires careful dual-path testing

---

### Phase 2: Storage Migration — Voice Audio + Memory
**Duration:** 2-3 weeks  
**Goal:** New voice clips stored on 0G Storage. Memory content indexed (not yet migrated).

**Tasks:**
- Install `@0gfoundation/0g-storage-ts-sdk` in instabrain-backend
- Create `src/lib/0g-storage.ts`:
  - `uploadEncrypted(bytes, recipientPubKey)` → rootHash
  - `downloadDecrypted(rootHash, privateKey)` → bytes
  - `batchFetch(rootHashes)` → parallel fetch with fallback
- Modify `src/app/api/voice/caption/route.ts`:
  - Replace `uploadVoiceClip()` with `upload0G()` 
  - Store rootHash in `voice_captions.audio_root_hash` (add column)
  - Keep `audio_url` populated during transition (dual-write)
- Add `storage_root_hash` + `content_hash` to `mind_post_memories` (index only for now)
- Create `src/app/api/memory/export/route.ts` — download all memories as encrypted ZIP
- Fallback: if 0G Storage fails, fall back to Supabase Storage (3s timeout)

**Files to change:**
- `instabrain-backend/src/lib/voice/storage.ts`
- `instabrain-backend/src/app/api/voice/caption/route.ts`
- `instabrain-backend/src/app/api/voice/transcript/route.ts`
- Supabase migrations (new columns)

**New files:**
- `instabrain-backend/src/lib/0g-storage.ts`
- `instabrain-backend/src/app/api/memory/export/route.ts`

**Complexity:** Medium — storage is well-understood, main risk is 0G SDK stability

---

### Phase 3: Compute Migration — Verifiable AI Inference
**Duration:** 1-2 weeks  
**Goal:** Chat replies optionally use 0G Compute Router. Verifiable reply badge in UI.

**Tasks:**
- Configure 0G Compute Router API key in backend env
- Create `src/lib/0g-compute.ts`:
  - `verifiableChat(messages, systemPrompt)` → reply + teeProof
  - Falls back to Gemini if 0G Compute fails or latency > 2s
- Modify `/api/chat/reply`: add `useVerifiable: boolean` flag
  - If `useVerifiable: true` and user has on-chain balance → route to 0G Compute
  - Add `tee_verified: boolean` to response payload
- mirror-app: display "Verified" badge on replies with `tee_verified: true`
- Track: which users want verifiable replies (user preference in Supabase)
- deposit 0G tokens to Payment Layer for backend API key

**Files to change:**
- `instabrain-backend/src/app/api/chat/reply/route.ts`
- `instabrain-backend/src/app/api/chat/reply-stream/route.ts`
- `mirror-app/components/stage/SpeechBubble.tsx` (add verified badge)

**New files:**
- `instabrain-backend/src/lib/0g-compute.ts`

**Complexity:** Low — OpenAI-compatible API, minimal code change. Main risk: model quality vs Gemini

---

### Phase 4: iNFT / Persona Ownership
**Duration:** 3-4 weeks  
**Goal:** Creators can mint their Mirror persona as an ERC-7857 iNFT. Marketplace V1.

**Tasks:**
- Write `MirrorPersonaINFT.sol` (ERC-7857) — Foundry/Hardhat
- Deploy to 0G Chain testnet (16600) → audit → mainnet (16661)
- Create `src/app/api/persona/mint-inft/route.ts`:
  - Load persona from creator_personas
  - Encrypt with creator's wallet public key via ECIES on 0G Storage
  - Mint iNFT to creator wallet
  - Store tokenId + rootHash in creator_personas
- Create `src/app/api/persona/authorize-chat/route.ts`:
  - `authorizeUsage(tokenId, backendWallet, permissions)` for Instabrain to run chat
- mirror-app: "Mint My Mirror" screen in Studio tab
- mirror-app: show iNFT ownership badge on profile
- Smart contract: royalty split for licensed persona usage

**New files:**
- `contracts/MirrorPersonaINFT.sol`
- `instabrain-backend/src/app/api/persona/mint-inft/route.ts`
- `instabrain-backend/src/app/api/persona/authorize-chat/route.ts`
- `mirror-app/app/persona/mint.tsx`
- `instabrain-backend/src/lib/contracts.ts`

**Complexity:** High — smart contract development, audit required, new UX flows

---

### Phase 5: DA Integration + Memory Content Migration
**Duration:** 2-3 weeks  
**Goal:** Full memory content on 0G Storage. Conversation archives on 0G DA.

**Tasks:**
- Migrate existing `mind_post_memories.content` → 0G Storage (batch upload script)
- Remove `content` column from DB (replace with `storage_root_hash` as source of truth)
- Create `/api/memory/recall` 0G-native path:
  - Supabase: fetch top-50 rootHashes by retention_score
  - 0G Storage: parallel fetch content (with 3s timeout fallback to deprecated content column)
  - Gemini: relevance ranking (unchanged)
- Conversation archive: post-conversation, async job archives to 0G Storage
- Large voice session archives → 0G DA blobs (>1MB sessions)
- `src/lib/0g-da.ts` — DA client wrapper for large blob submission

**New files:**
- `instabrain-backend/src/lib/0g-da.ts`
- `scripts/migrate-memories-to-0g.ts`

**Complexity:** Medium-high — data migration at scale, fallback logic critical

---

## Section 6: Pitch Talking Points

### Why Mirror + 0G is a Perfect Match

**1. Voice IS the blockchain of identity**
Mirror's core innovation: raw audio → Gemini multimodal → structured personality. This is *exactly* what 0G was built for. AI-scale data (voice, memory, persona) that needs decentralized storage + verifiable compute. We're not "adding blockchain" — we're completing the stack we always needed.

**2. We showcase all four 0G pillars in one app**
- **0G Storage**: Every voice clip, memory chunk, and persona snapshot decentralized
- **0G Compute**: Every Mirror reply optionally TEE-attested and verifiable
- **0G Chain + iNFT**: Creator personas as owned AI agents (ERC-7857)
- **0G DA**: Conversation archives with guaranteed availability

Most projects pick one. We use all four — and each one makes the product meaningfully better, not just more decentralized for the sake of it.

**3. iNFT is our killer feature, not a gimmick**
We have a persona that:
- Is generated from 100+ hours of real human voice data
- Carries OCEAN personality scores from acoustic analysis
- Has episodic memory from thousands of conversations
- Sounds exactly like the creator (voice clone)

That is an intelligent agent. It should be an iNFT. ERC-7857 was built for exactly this. Mirror makes the most sophisticated real-world iNFT use case possible.

**4. Verifiable AI for a trust-critical product**
Mirror's value prop is: *"This AI is you."* That claim requires trust. TEE attestation removes the trust requirement — cryptographic proof that the AI ran the right persona, unmodified, on verified hardware. This makes Mirror the first AI companion with **provable authenticity**.

**5. Decentralized user data as a distribution advantage**
Privacy-first markets (Taiwan, Japan, Germany) actively resist AI apps that own user data. With 0G Storage + ECIES encryption:
- Users' voice data is encrypted with their wallet key — Instabrain literally can't read it
- GDPR-compliant by design (user controls decryption key)
- Marketing message: *"We can't sell your data because we can't read it."*

### Which 0G Features Mirror Showcases Best

| 0G Feature | Mirror Use Case | Impact Level |
|---|---|---|
| **0G Storage (ECIES encrypted)** | User-owned voice audio + memories | Very High |
| **ERC-7857 iNFT** | Tradeable AI persona | Very High |
| **0G Compute TEE verification** | Provably authentic Mirror replies | High |
| **Agentic ID** | Mirror as autonomous AI agent | High |
| **0G Chain** | Persona ownership + micropayments | Medium |
| **0G DA** | Conversation archive availability | Medium |
| **AI Alignment Nodes** | Mirror persona consistency verification | Low (future) |

### Unique Value Proposition for 0G Foundation

**Mirror is the reference implementation for iNFT-powered AI companions.** We prove:

1. You can build a real consumer product (not a demo) on 0G
2. iNFTs can represent complex, evolving AI agents (not just static metadata)
3. Verifiable AI inference changes user trust dynamics in consumer apps
4. Decentralized storage + user-controlled encryption is UX-compatible at scale
5. The tech stack (Privy + 0G Storage + 0G Compute + ERC-7857) is production-ready

**The ask from 0G Foundation:**
- Ecosystem grant to cover 0G Storage fees for early users (subsidy through growth)
- Technical collaboration on optimizing 0G Compute for multilingual chat (zh-TW/JA/EN)
- Co-marketing: Mirror as flagship iNFT showcase on 0G ecosystem page
- Priority access to new 0G Compute models (audio transcription would complete our pipeline)

**The offer to 0G Foundation:**
- Open-source the 0G integration layer (reusable template for other AI app builders)
- Case study: measurable user data sovereignty metrics
- Workshop: "Building Consumer AI on 0G" for other ecosystem developers
- First production-scale iNFT deployment with real users

---

## Appendix: Files Reference

### instabrain-backend files to create
```
src/lib/privy-auth.ts          # Privy JWT verification
src/lib/0g-storage.ts          # 0G Storage upload/download wrapper
src/lib/0g-compute.ts          # 0G Compute Router client
src/lib/0g-da.ts               # 0G DA blob client
src/lib/contracts.ts           # EVM contract interactions
src/app/api/persona/mint-inft/route.ts
src/app/api/persona/authorize-chat/route.ts
src/app/api/memory/export/route.ts
```

### mirror-app files to create
```
lib/auth.ts                    # Privy auth (replaces supabase auth logic)
lib/0g-wallet.ts               # Wallet connection to 0G Chain
app/persona/mint.tsx           # "Mint My Mirror" screen
app/persona/manage.tsx         # iNFT management
```

### Supabase migrations to add
```sql
ALTER TABLE users ADD COLUMN wallet_address TEXT UNIQUE;
ALTER TABLE voice_captions ADD COLUMN audio_root_hash TEXT;
ALTER TABLE mind_post_memories ADD COLUMN storage_root_hash TEXT;
ALTER TABLE mind_post_memories ADD COLUMN content_hash TEXT;
ALTER TABLE creator_personas ADD COLUMN storage_root_hash TEXT;
ALTER TABLE creator_personas ADD COLUMN inft_token_id TEXT;
ALTER TABLE creator_personas ADD COLUMN inft_chain_id INT;
```
