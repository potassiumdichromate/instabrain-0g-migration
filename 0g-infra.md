# 0G Infrastructure — Complete Reference

**Generated:** 2026-06-06  
**Sources:** docs.0g.ai (exhaustive fetch)  
**Purpose:** Migration planning for Instabrain + Mirror App Web3 integration

---

## 1. What is 0G?

**0G (Zero Gravity)** is the first decentralized AI Layer 1 chain. It orchestrates hardware resources (storage, compute, GPUs) and software assets (data, models) to handle AI workloads at scale — purpose-built to bridge Web2 AI capabilities and Web3 decentralization.

**Core thesis:** AI inference stays centralized (necessary for speed), but ownership, memory, and identity move on-chain.

**Modular architecture — four independent services:**

| Component | Function | Use standalone? |
|---|---|---|
| **0G Chain** | EVM-compatible L1 for AI transactions | Yes |
| **0G Storage** | Decentralized file/data storage | Yes — no chain needed |
| **0G Compute** | Decentralized GPU inference marketplace | Yes |
| **0G DA** | Data Availability layer for rollups/chains | Yes |

Key advantage: **you don't need all four**. Pick what you need. Existing Ethereum/Solana apps can integrate 0G Storage or Compute without migrating chains.

---

## 2. 0G Chain

### Network Details

| Parameter | Mainnet | Testnet |
|---|---|---|
| Chain ID | 16661 | 16600 |
| Token | 0G | 0G |
| RPC | `https://evmrpc.0g.ai` | `https://evmrpc-testnet.0g.ai` |
| Storage Indexer | `https://indexer-storage-turbo.0g.ai` | `https://indexer-storage-testnet-turbo.0g.ai` |
| Explorer | `https://chainscan.0g.ai` | `https://chainscan-newton.0g.ai` |
| Faucet | N/A | `https://faucet.0g.ai` |

3rd-party RPCs (production): QuickNode, ThirdWeb, Ankr

### Technical Properties
- **EVM-compatible**: Solidity code deploys without changes
- **11,000 TPS per shard** (current), sub-second finality
- **CometBFT consensus** (optimized Tendermint) — BFT, proof-of-stake
- Modular: consensus layer separate from execution layer (independent upgrades)
- Future: DAG-based consensus, multiple parallel shards

### Smart Contracts (Mainnet)
| Contract | Address |
|---|---|
| 0G Storage Flow | `0x62D4144dB0F0a6fBBaeb6296c785C71B3D57C526` |
| 0G Storage Mine | `0xCd01c5Cd953971CE4C2c9bFb95610236a7F414fe` |
| 0G Storage Reward | `0x457aC76B58ffcDc118AABD6DbC63ff9072880870` |
| Compute Payment Layer (Mainnet) | `0xA3b15Bd2aD18BFB6b5f92D8AA9F444Dd59d1cE32` |
| Compute Payment Layer (Testnet) | `0x0AD9690e0b34aB2d493DE02cDF149ee34f6C9939` |
| DA Entrance (Testnet) | `0x857C0A28A8634614BB2C96039Cf4a20AFF709Aa9` |
| DA Signers | `0x0000000000000000000000000000000000001000` |

---

## 3. 0G Storage

### How It Works
Files uploaded to 0G Storage are split into segments, encoded with erasure coding, distributed across storage nodes worldwide, and anchored on-chain via Merkle root hash. The root hash IS the content identifier (equivalent to a CID).

- **Two networks**: **Turbo** (faster, higher fees) and **Standard** (slower, lower fees)
- **Retrieval**: By root hash, with optional Merkle proof verification
- **Max file size**: Limited by practical considerations (GB-TB scale)
- **Max DA blob**: 32,505,852 bytes (~31MB)
- **Encryption**: Built-in AES-256 and ECIES client-side encryption (v1.2.6+)
- **Key-Value storage**: 0G-KV layer for mutable key-value data

### TypeScript SDK

**Install:**
```bash
npm install @0gfoundation/0g-storage-ts-sdk ethers
```

**Upload in-memory data (our primary use case):**
```typescript
import { ZgFile, Indexer, MemData } from '@0gfoundation/0g-storage-ts-sdk';
import { ethers } from 'ethers';

const RPC_URL = 'https://evmrpc.0g.ai';  // mainnet
const INDEXER_RPC = 'https://indexer-storage-turbo.0g.ai';  // mainnet turbo

const provider = new ethers.JsonRpcProvider(RPC_URL);
const signer = new ethers.Wallet(PRIVATE_KEY, provider);
const indexer = new Indexer(INDEXER_RPC);

// Upload JSON data (memory buffer — no disk write needed)
const data = new TextEncoder().encode(JSON.stringify(payload));
const memData = new MemData(data);
const [tree, treeErr] = await memData.merkleTree();
if (treeErr) throw new Error(`Merkle tree error: ${treeErr}`);
const rootHash = tree.rootHash();

const [tx, uploadErr] = await indexer.upload(memData, RPC_URL, signer);
if (uploadErr) throw new Error(`Upload error: ${uploadErr}`);

// rootHash is the CID — store it in your index
console.log('Stored with rootHash:', rootHash);
```

**Download:**
```typescript
// With proof verification
const err = await indexer.download(rootHash, outputPath, true);

// To blob (encrypted files)
const [blob, dlErr] = await indexer.downloadToBlob(rootHash, {
  proof: true,
  decryption: { privateKey },  // for ECIES
});
```

**Encrypted upload (ECIES — encrypt for wallet owner):**
```typescript
const wallet = new ethers.Wallet(privateKey, provider);
const recipientPubKey = ethers.SigningKey.computePublicKey(
  wallet.signingKey.publicKey, true
);

const file = await ZgFile.fromFilePath('./data.json');
const [tx, err] = await indexer.upload(file, rpcUrl, signer, {
  encryption: { type: 'ecies', recipientPubKey },
});

// Download + decrypt
const [blob, dlErr] = await indexer.downloadToBlob(rootHash, {
  proof: true,
  decryption: { privateKey },
});
```

### Cost Estimate (Mirror App at Scale)
- Store memory chunk (~500 bytes): ~$0.000001
- Store persona snapshot (~5KB): ~$0.00001  
- Fetch 50 memory chunks (~25KB): ~$0.00005
- At 10K DAU × 5 conversations/day: **~$0.15–$0.30/day** total storage I/O

---

## 4. 0G Compute Network

### What It Is
A decentralized GPU marketplace for AI inference. Think: Uber for compute. GPU owners list hardware, developers send requests, smart contract escrow handles payment. 90% cheaper than AWS/Google.

### Key Components
- **Router** (`router-api.0g.ai`): Managed endpoint — deposit once, use all models. OpenAI-compatible API.
- **Direct**: Raw provider access with per-provider sub-accounts
- **Payment Layer**: Shared on-chain balance contract covering all 0G products

### Router API — Quick Integration
**Base URL:** `https://router-api.0g.ai/v1`  
**Auth:** `Authorization: Bearer sk-YOUR_API_KEY`  
**Fully OpenAI-compatible** — drop-in replacement for existing AI calls.

**Setup:**
1. Visit `pc.0g.ai` → connect wallet → deposit 0G tokens to Payment Layer
2. Dashboard → API Keys → create key (starts with `sk-`)
3. Replace `api.openai.com` with `router-api.0g.ai` in your client

**Chat completions (streaming):**
```typescript
import OpenAI from "openai";

const client = new OpenAI({
  baseURL: "https://router-api.0g.ai/v1",
  apiKey: "sk-YOUR_API_KEY",  // server-side only
});

const response = await client.chat.completions.create({
  model: "zai-org/GLM-5-FP8",  // or any model from catalog
  messages: [
    { role: "system", content: "..." },
    { role: "user", content: "..." }
  ],
  stream: true,
  temperature: 0.7,
  max_tokens: 1024,
});
```

**0G Router Extensions (optional flags):**
```typescript
{
  "model": "zai-org/GLM-5-FP8",
  "messages": [...],
  "verify_tee": true,   // Synchronously verify TEE attestation — adds tee_verified to response
  "provider": {         // Optional: pin to specific provider
    "address": "0xd9966..."
  }
}
```

**Response includes `x_0g_trace`:**
```json
{
  "x_0g_trace": {
    "request_id": "uuid",
    "provider": "0xd9966...",
    "billing": {
      "input_cost":  "19000000000000",
      "output_cost": "1916800000000000",
      "total_cost":  "1935800000000000"
    },
    "tee_verified": true
  }
}
```

### Models
**Current featured model:** `zai-org/GLM-5-FP8` (128K context, supports streaming, tool calling, JSON mode, reasoning tokens)  
**Full catalog:** `GET https://router-api.0g.ai/v1/models`  
**Service types:** `chatbot`, `text-to-image`, `speech-to-text`

Capability flags vary per model — check before using tool calling or vision. Sending unsupported features returns 400.

### Billing
```
total_cost = (input_tokens × prompt_price) + (output_tokens × completion_price)
```
- Prices in **neuron per token** (1e18 neuron = 1 0G)
- Deposit to Payment Layer contract: `0xA3b15Bd2aD18BFB6b5f92D8AA9F444Dd59d1cE32` (mainnet)
- Balance check: `GET /v1/account/balance` with API key
- Usage history: `GET /v1/account/usage/history`

### Verifiable Execution (TEE)
Every provider runs inside a **Trusted Execution Environment (TEE)**. Providers sign responses cryptographically. Two verification modes:

1. **Router-verified** (`verify_tee: true`): Router checks TEE signature, returns `tee_verified: true/false`
2. **Independent verification** via `@0gfoundation/0g-compute-ts-sdk`:
```typescript
import { createZGComputeNetworkBroker } from "@0gfoundation/0g-compute-ts-sdk";
const broker = await createZGComputeNetworkBroker(wallet);
const isValid = await broker.inference.processResponse(providerAddress, chatID);
```

**This is the killer feature for Mirror**: AI replies can carry cryptographic proof of which model ran them, on which hardware, with what result. Users can verify Mirror's AI outputs are genuine.

### Audio Transcription (STT)
Available via Router as a service type — check `GET /v1/models?service_type=speech-to-text` for available STT providers. Could replace Fish Audio transcription or add a decentralized STT layer.

---

## 5. 0G DA (Data Availability)

### What It Is
A data availability layer for rollups, appchains, and high-frequency data pipelines. Guarantees that data is always accessible. Used by OP Stack, Arbitrum Nitro, and other rollup frameworks.

**Primary use case for Mirror:** Archiving voice transcripts and conversation data at scale — ensuring data is always retrievable even if Supabase is unavailable.

### Key Facts
- **Max blob size:** 32,505,852 bytes (~31MB per blob)
- **Fee market:** Pay BLOB_PRICE per blob submission
- **Integration:** Runs as Docker container (DA Client + Encoder + Retriever)
- **Hardware needed:** 8GB RAM, 2 CPU, 100MBps bandwidth for Client/Retriever; RTX 4090 GPU for Encoder
- **For Mirror:** Use existing 0G DA network (don't run your own nodes for MVP)

### Integration Path (Mirror)
For Mirror's purposes, DA is used for **large-scale data archiving**, not primary read path:
1. Voice captions archive (post-conversation)
2. Conversation transcripts (long-term memory backup)
3. Persona snapshots (versioned history)

The read path still goes through 0G Storage (faster). DA ensures availability guarantees.

---

## 6. iNFT — ERC-7857 Intelligent NFTs

### What Are iNFTs?
Intelligent NFTs (ERC-7857) are NFTs designed to tokenize AI agents. Unlike ERC-721 (static metadata), iNFTs carry:
- **Encrypted AI intelligence** (model weights, personality data, training history)
- **Secure transfer mechanism**: When ownership transfers, the AI intelligence re-encrypts for the new owner
- **Oracle-verified integrity**: TEE/ZKP oracles validate all transfers
- **Dynamic metadata**: Can evolve as the AI learns

### ERC-7857 vs ERC-721
| Aspect | ERC-721 | ERC-7857 (iNFT) |
|---|---|---|
| Metadata | Static, public URI | Encrypted, private |
| Transfer | Moves tokenId only | Moves tokenId + re-encrypts metadata |
| AI Intelligence | Not applicable | Transfers with token |
| Privacy | None | ECIES/AES encryption |
| Verification | None | Oracle (TEE or ZKP) |

### Transfer Flow
```
1. Encrypt & Commit (seller encrypts AI data, creates hash commitment)
   ↓
2. Oracle Processing (TEE oracle decrypts original metadata securely)
   ↓
3. Re-encrypt for Receiver (oracle re-encrypts with receiver's public key)
   ↓
4. Key Delivery (encrypted decryption key sent to receiver's wallet address)
   ↓
5. Verify & Finalize (smart contract verifies all proofs, executes transfer)
   ↓
6. Access Granted (receiver decrypts with private key → full AI access)
```

### Mirror App iNFT Use Case
**A Mirror persona IS an AI agent** — the Big Five personality, voice signature, episodic memories, and system prompt collectively define an intelligent entity. minting this as an ERC-7857 iNFT:
- Gives the creator **cryptographic ownership** of their AI persona
- Enables **AI agent marketplace** (sell/lease your Mirror persona to others)
- Supports **AI-as-a-Service** (authorize others to use your Mirror without owning it)
- Makes persona **portable**: use your Mirror persona in any 0G-compatible app

### Solidity Interface (Core)
```solidity
// SPDX-License-Identifier: MIT
pragma solidity ^0.8.19;

contract INFT is ERC721, Ownable, ReentrancyGuard {
    mapping(uint256 => bytes32) private _metadataHashes;
    mapping(uint256 => string) private _encryptedURIs;  // 0G Storage rootHash
    mapping(uint256 => mapping(address => bytes)) private _authorizations;
    
    address public oracle;  // TEE oracle for transfer verification

    function mint(
        address to,
        string calldata encryptedURI,  // 0G Storage rootHash of encrypted persona
        bytes32 metadataHash           // SHA-256 of plaintext metadata
    ) external onlyOwner returns (uint256);

    function transfer(
        address from, address to, uint256 tokenId,
        bytes calldata sealedKey,  // encrypted decryption key for new owner
        bytes calldata proof       // oracle proof of valid re-encryption
    ) external nonReentrant;

    function authorizeUsage(
        uint256 tokenId,
        address executor,
        bytes calldata permissions  // JSON: maxRequests, allowedOps, rateLimit
    ) external;  // Delegate access without ownership transfer
}
```

### npm Package
```bash
npm install @0gfoundation/0g-ts-sdk @openzeppelin/contracts ethers hardhat
```

GitHub: `https://github.com/0gfoundation/0g-agent-nft/tree/eip-7857-draft`

---

## 7. Agentic ID

Agentic ID is 0G's framework for giving AI agents verifiable on-chain identities. An agent gets:
- A persistent wallet address (identity)
- On-chain reputation/history
- Cryptographically signed outputs
- Inter-agent communication channels

**GitHub examples:** `https://github.com/0gfoundation/agenticID-examples`

**Mirror App relevance:** Each Mirror persona is an agentic entity. Agentic ID gives the Mirror AI a wallet, letting it:
- Sign its own responses (provenance)
- Receive payments directly (creator revenue share)
- Maintain on-chain reputation across users
- Operate autonomously in future scenarios (scheduling, proactive messaging)

---

## 8. AI Alignment Layer

0G's AI Alignment Nodes are a network of validators that monitor AI model outputs for alignment with declared specifications. Think of it as on-chain reputation for AI models — nodes stake tokens and verify that inference outputs match what providers claimed their models would produce.

**For Mirror:** Could be used to provide cryptographic guarantees that the Mirror AI persona stayed "in character" and didn't deviate from the creator's personality specification. An alignment score on-chain for each Mirror reply.

---

## 9. SDK Packages Summary

```bash
# 0G Storage (TypeScript)
npm install @0gfoundation/0g-storage-ts-sdk ethers

# 0G Compute (TypeScript SDK for independent TEE verification)
npm install @0gfoundation/0g-compute-ts-sdk ethers

# General 0G TypeScript SDK
npm install @0gfoundation/0g-ts-sdk ethers

# 0G Storage (Go)
go get github.com/0gfoundation/0g-storage-client
```

**OpenAI-compatible clients (no 0G SDK needed):**
```bash
npm install openai  # standard OpenAI SDK works with 0G Router
```

---

## 10. Environment Variables (Full Set for Mirror Integration)

```bash
# ── Existing (unchanged) ──────────────────────────────────────
NEXT_PUBLIC_SUPABASE_URL=...
NEXT_PUBLIC_SUPABASE_ANON_KEY=...
SUPABASE_SERVICE_ROLE_KEY=...
GEMINI_API_KEY=...          # Keep for audio captioning (no 0G STT replacement yet)
HUME_API_KEY=...            # Keep for prosody analysis
FISH_AUDIO_API_KEY=...      # Keep for voice cloning + TTS
STRIPE_SECRET_KEY=...

# ── 0G Chain ─────────────────────────────────────────────────
ZERO_G_RPC_URL=https://evmrpc.0g.ai                          # mainnet
ZERO_G_PRIVATE_KEY=0x...    # Backend signer wallet (pays gas + storage fees)
ZERO_G_WALLET_ADDRESS=0x... # Derived from above

# ── 0G Storage ───────────────────────────────────────────────
ZERO_G_STORAGE_INDEXER=https://indexer-storage-turbo.0g.ai   # mainnet turbo
ZERO_G_STORAGE_FLOW_CONTRACT=0x62D4144dB0F0a6fBBaeb6296c785C71B3D57C526

# ── 0G Compute Router ────────────────────────────────────────
ZERO_G_ROUTER_BASE_URL=https://router-api.0g.ai/v1
ZERO_G_ROUTER_API_KEY=sk-...  # Server-side only — never client

# ── iNFT / Smart Contracts ───────────────────────────────────
INFT_CONTRACT_ADDRESS=0x...          # MirrorPersonaINFT (to deploy)
PERSONA_REGISTRY_ADDRESS=0x...       # Optional: PersonaIdentityRegistry

# ── Privy Auth ───────────────────────────────────────────────
PRIVY_APP_ID=...
PRIVY_APP_SECRET=...

# ── Mirror App (Expo) ────────────────────────────────────────
EXPO_PUBLIC_SUPABASE_URL=...
EXPO_PUBLIC_SUPABASE_ANON_KEY=...
EXPO_PUBLIC_API_URL=...
EXPO_PUBLIC_PRIVY_APP_ID=...
```

---

## 11. Mainnet Endpoints Cheat Sheet

| Service | Endpoint |
|---|---|
| 0G Chain RPC | `https://evmrpc.0g.ai` |
| 0G Chain Explorer | `https://chainscan.0g.ai` |
| Storage Indexer (Turbo) | `https://indexer-storage-turbo.0g.ai` |
| Storage Explorer | `https://storagescan.0g.ai` |
| Compute Router API | `https://router-api.0g.ai/v1` |
| Compute Dashboard | `https://pc.0g.ai` |
| Compute Marketplace | `https://compute-marketplace.0g.ai` |
| 0G Hub | `https://hub.0g.ai` |
| Ecosystem Explorer | `https://explorer.0g.ai/mainnet/home` |

---

## 12. Testnet Endpoints

| Service | Endpoint |
|---|---|
| 0G Chain RPC | `https://evmrpc-testnet.0g.ai` |
| Chain ID | 16600 |
| Storage Indexer (Turbo) | `https://indexer-storage-testnet-turbo.0g.ai` |
| Explorer | `https://chainscan-newton.0g.ai` |
| Faucet | `https://faucet.0g.ai` |

---

## 13. Goldsky Indexing

Goldsky is 0G's recommended subgraph/indexing solution for querying on-chain events. Use it to:
- Index iNFT mints, transfers, and authorization events
- Track credit ledger entries on-chain
- Build dashboards of persona ownership

Integration: standard Goldsky webhook + subgraph deploy to `https://api.goldsky.com`.

---

## 14. Gotchas and Limitations

**0G Storage:**
- Root hash must be saved — there's no lookup by user or content, only by hash
- `indexer.download()` uses `fs.appendFileSync` — NOT for browser environments (use `downloadToBlob()`)
- Encrypted files: `peekHeader()` before download — wrong key silently returns ciphertext, not an error
- Turbo vs Standard: same API, different indexer URLs, different cost/speed tradeoff
- Files are immutable once uploaded — no update, only re-upload + new rootHash

**0G Compute Router:**
- API keys are server-side ONLY — anyone with your key can spend your deposited tokens
- Not every model supports streaming, tool calling, or vision — check capability flags first
- Per-key controls (scopes, expiration) not yet available — all keys have full access
- Router balance is separate from Direct (compute-marketplace) sub-accounts
- GLM-5 has thinking tokens on by default — disable with `chat_template_kwargs: {"enable_thinking": false}` if you want lower latency + tokens

**iNFT / ERC-7857:**
- Oracle required for every transfer — if oracle is down, transfers can't execute
- Proofs have limited validity — generate fresh proof per transfer attempt
- Contract still on EIP draft branch — production audit needed before mainnet

**0G DA:**
- Running your own DA nodes requires RTX 4090 GPU for encoder — use managed DA for MVP
- DA is for large blob archiving — not suitable as a primary read path for real-time chat
- Fee is per blob submission — not per retrieval

**General:**
- 0G is mainnet-live but still rapidly evolving — check docs.0g.ai for breaking changes
- No 0G Compute model currently matches Gemini 2.5 Flash quality for Chinese/multilingual chat — hybrid approach recommended
- Storage latency for reads is 80-200ms from 0G DA, 20-40ms from Supabase cache — cache layer essential

---

## 15. Architecture Decision: Hybrid vs Full 0G

**For Mirror's current scale (MVP → 10K DAU), recommended hybrid:**

| Data Layer | Primary | Backup |
|---|---|---|
| Voice audio files | 0G Storage (decentralized) | Supabase (fallback) |
| Episodic memories | Supabase PostgreSQL (hot, fast) + 0G Storage (archive) | — |
| Persona snapshots | 0G Storage (source of truth) | Supabase (72h cache) |
| Conversation messages | Supabase (last 10 for UI speed) | 0G Storage (archive) |
| Credit ledger | Supabase (fast) + optional on-chain log | — |
| User auth | Privy (wallet) + Supabase Auth (legacy) | — |
| AI inference | Gemini 2.5 Flash (primary — quality) + 0G Router (fallback/verifiable) | — |
| Persona ownership | ERC-7857 iNFT on 0G Chain | — |

**Rationale:** Don't migrate everything at once. Lead with what 0G makes genuinely better (ownership, memory portability, verifiable AI) while keeping what's working (Gemini quality, Supabase speed).
