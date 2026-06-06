# Personality Protocol — Onchain Identity Standard

**Version:** 1.0  
**Status:** Design Phase  
**Depends on:** architecture.md, 0g-integration.md

---

## 1. Overview

The Personality Protocol defines how a human's AI identity is structured, owned, and made portable across applications. A **PersonaIdentity** is:

- Owned by the creator (NFT on EVM chain)
- Verifiable by any third party (hash stored onchain)
- Portable across apps (Instabrain, Mirror, future agents)
- Evolvable (versioned snapshots on 0G DA)

This replaces the current `creator_personas` Supabase table as the source of truth.

---

## 2. Identity Structure

### 2.1 Full PersonaIdentity Schema

```typescript
// src/lib/types-protocol.ts

export interface PersonaIdentity {
  // ── Onchain Identity ───────────────────────────────────────────
  tokenId:          string;       // ERC-721 token ID (minted on PersonaIdentityRegistry)
  ownerAddress:     string;       // creator's wallet address
  registryAddress:  string;       // contract address (chain-specific)
  chainId:          number;
  mintedAt:         string;       // ISO timestamp of first mint

  // ── Offchain Snapshot (stored on 0G DA, hash onchain) ──────────
  snapshotCID:      string;       // 0G rootHash of latest PersonaSnapshot
  snapshotVersion:  number;       // increments on each update
  contentHash:      string;       // SHA-256 of snapshotCID content (integrity)

  // ── Human-readable metadata (stored in NFT tokenURI) ───────────
  displayName:      string;
  avatarHash:       string | null;  // IPFS CID or 0G rootHash of avatar image
  tags:             string[];       // e.g. ["#founder", "#musician", "#직장인"]
  detectedLanguage: "zh-TW" | "zh-CN" | "en" | "ja";
  isPublic:         boolean;
  createdAt:        string;
}

export interface PersonaSnapshot {
  // ── Core Prompt System ─────────────────────────────────────────
  baseSystemPrompt:   string;       // The actor instruction (400 words max)
  personaProfile:     PersonaProfile;  // Full profile (see below)
  personalityRadar:   PersonalityRadar;

  // ── VAD Profile (derived from Big Five) ────────────────────────
  vadProfile: {
    valence:    number;   // -1 to 1
    arousal:    number;   // -1 to 1
    dominance:  number;   // -1 to 1
  };

  // ── Voice Identity ─────────────────────────────────────────────
  voiceSignatureHash: string | null;   // hash pointer to voice model ref
  speechStyle:        SpeechStyle;

  // ── Access Control ─────────────────────────────────────────────
  accessTier:   "public" | "followers" | "token_gated" | "private";
  pricePerMsg:  number;   // in USDC (0 = free)
  pricePerVoice: number;

  // ── Versioning ─────────────────────────────────────────────────
  schemaVersion:  "2.0";
  snapshotAt:     string;
}

export interface PersonaProfile {
  speechStyle:         SpeechStyle;
  personalityTraits:   PersonalityTraits;
  personalityAnchors:  string[];          // behavioral rules (specific, actionable)
  antiPatterns:        string[];          // things this person NEVER says/does
  topicsOfPassion:     string[];
  voiceFingerprint:    VoiceFingerprint;
  thinkingPatterns:    ThinkingPatterns;
  personalityEssence:  PersonalityEssence;
  detectedLanguage:    string;
  dimensionEvidence:   Record<string, DimensionEvidence>;
}

export interface PersonalityRadar {
  expressiveness:       number;   // 1-10
  curiosity:            number;
  warmth:               number;
  directness:           number;
  openness_to_challenge: number;
  emotional_depth:      number;
  analytical_tendency:  number;
  humor:                number;
}

export interface SpeechStyle {
  pace:                 "slow" | "moderate" | "fast";
  energy:               "low" | "moderate" | "high";
  sentenceLength:       string;
  fillerWords:          string[];
  openingPatterns:      string[];
  closingPatterns:      string[];
  vocabularyLevel:      "formal" | "mixed" | "casual" | "very_casual";
  usesAnalogies:        boolean;
  usesRhetoricalQuestions: boolean;
}

export interface PersonalityTraits {
  communicationStyle:   "balanced" | "assertive" | "passive" | "aggressive";
  conflictResponse:     "argue" | "acknowledge_then_counter" | "deflect" | "avoid";
  thinkingStructure:    "conclusion_first" | "buildup" | "dialectical" | "stream_of_consciousness";
  humorType:            "self_deprecating" | "roasting" | "dry_wit" | "absurdist" | "minimal";
  emotionExpression:    "direct_labeling" | "descriptive" | "through_tone" | "suppressive";
  // Numeric dimensions (mirror PersonalityRadar, kept in sync)
  expressiveness:       number;
  curiosity_level:      number;
  warmth:               number;
  directness:           number;
  openness_to_challenge: number;
  emotional_depth:      number;
  analytical_tendency:  number;
  humor:                number;
}
```

---

## 3. NFT Contract Design

### 3.1 PersonaIdentityRegistry.sol

```solidity
// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import "@openzeppelin/contracts/access/Ownable.sol";

/**
 * @title PersonaIdentityRegistry
 * @notice ERC-721 NFT registry for Instabrain personality identities.
 *         Each token represents one creator's AI persona.
 *         The actual personality data lives on 0G DA (snapshotCID).
 *         This contract stores only hashes and ownership.
 */
contract PersonaIdentityRegistry is ERC721, Ownable {

    struct PersonaRecord {
        string  snapshotCID;    // 0G rootHash of latest PersonaSnapshot
        bytes32 contentHash;    // SHA-256 of snapshot content (integrity)
        uint256 snapshotVersion;
        uint256 mintedAt;
        uint256 lastUpdatedAt;
        bool    isPublic;
        uint96  pricePerMsg;    // in USDC wei (6 decimals)
        uint96  pricePerVoice;
    }

    // tokenId → PersonaRecord
    mapping(uint256 => PersonaRecord) public personas;

    // walletAddress → tokenId (one persona per wallet)
    mapping(address => uint256) public walletToToken;

    // tokenId → approved apps (for cross-app portability)
    mapping(uint256 => mapping(address => bool)) public approvedApps;

    uint256 private _nextTokenId = 1;

    event PersonaMinted(
        uint256 indexed tokenId,
        address indexed owner,
        string  snapshotCID
    );

    event PersonaUpdated(
        uint256 indexed tokenId,
        string  newSnapshotCID,
        uint256 version
    );

    event AppApproved(uint256 indexed tokenId, address indexed app);

    constructor() ERC721("Instabrain Persona", "PERSONA") Ownable(msg.sender) {}

    /**
     * @notice Mint a new persona NFT. One per wallet.
     */
    function mintPersona(
        string  calldata snapshotCID,
        bytes32          contentHash,
        bool             isPublic,
        uint96           pricePerMsg,
        uint96           pricePerVoice
    ) external returns (uint256 tokenId) {
        require(walletToToken[msg.sender] == 0, "PersonaRegistry: already minted");

        tokenId = _nextTokenId++;
        _safeMint(msg.sender, tokenId);

        personas[tokenId] = PersonaRecord({
            snapshotCID:     snapshotCID,
            contentHash:     contentHash,
            snapshotVersion: 1,
            mintedAt:        block.timestamp,
            lastUpdatedAt:   block.timestamp,
            isPublic:        isPublic,
            pricePerMsg:     pricePerMsg,
            pricePerVoice:   pricePerVoice
        });

        walletToToken[msg.sender] = tokenId;

        emit PersonaMinted(tokenId, msg.sender, snapshotCID);
    }

    /**
     * @notice Update persona snapshot (creator only).
     *         Increments version — old 0G snapshots remain accessible for history.
     */
    function updatePersona(
        string  calldata newSnapshotCID,
        bytes32          newContentHash,
        bool             isPublic,
        uint96           pricePerMsg,
        uint96           pricePerVoice
    ) external {
        uint256 tokenId = walletToToken[msg.sender];
        require(tokenId != 0, "PersonaRegistry: no persona");
        require(ownerOf(tokenId) == msg.sender, "PersonaRegistry: not owner");

        PersonaRecord storage record = personas[tokenId];
        record.snapshotCID     = newSnapshotCID;
        record.contentHash     = newContentHash;
        record.snapshotVersion += 1;
        record.lastUpdatedAt   = block.timestamp;
        record.isPublic        = isPublic;
        record.pricePerMsg     = pricePerMsg;
        record.pricePerVoice   = pricePerVoice;

        emit PersonaUpdated(tokenId, newSnapshotCID, record.snapshotVersion);
    }

    /**
     * @notice Approve a third-party app to use this persona.
     *         Enables cross-app portability.
     */
    function approveApp(address app) external {
        uint256 tokenId = walletToToken[msg.sender];
        require(tokenId != 0, "PersonaRegistry: no persona");
        approvedApps[tokenId][app] = true;
        emit AppApproved(tokenId, app);
    }

    /**
     * @notice Verify a persona record's integrity.
     *         Returns false if snapshotCID content hash doesn't match.
     */
    function verifyIntegrity(
        uint256 tokenId,
        bytes32 expectedHash
    ) external view returns (bool) {
        return personas[tokenId].contentHash == expectedHash;
    }

    function getPersona(uint256 tokenId) external view returns (PersonaRecord memory) {
        return personas[tokenId];
    }

    function getTokenByWallet(address wallet) external view returns (uint256) {
        return walletToToken[wallet];
    }
}
```

---

## 4. Persona Resolution — Backend

### 4.1 `src/lib/chain.ts` — Contract Client

```typescript
import { ethers } from "ethers";
import { fetch0G } from "@/lib/0g-client";
import { createApiSupabase } from "@/lib/supabase-api";
import type { PersonaSnapshot } from "@/lib/types-protocol";

const REGISTRY_ABI = [
  "function getPersona(uint256 tokenId) view returns (tuple(string snapshotCID, bytes32 contentHash, uint256 snapshotVersion, uint256 mintedAt, uint256 lastUpdatedAt, bool isPublic, uint96 pricePerMsg, uint96 pricePerVoice))",
  "function getTokenByWallet(address wallet) view returns (uint256)",
  "function verifyIntegrity(uint256 tokenId, bytes32 expectedHash) view returns (bool)",
];

const provider = new ethers.JsonRpcProvider(process.env.EVM_RPC_URL!);
const registry = new ethers.Contract(
  process.env.PERSONA_REGISTRY_ADDRESS!,
  REGISTRY_ABI,
  provider
);

const CACHE_TTL_MS = 72 * 60 * 60 * 1000; // 72 hours

/**
 * Resolve persona for a given creatorId (mapped to wallet address).
 * Cache-first strategy:
 *   1. Supabase cache (72h TTL)
 *   2. Onchain + 0G DA
 */
export async function resolvePersona(
  creatorId: string
): Promise<PersonaSnapshot | null> {
  const supabase = createApiSupabase();

  // 1. Check cache
  const { data: cached } = await supabase
    .from("persona_cache")
    .select("*")
    .eq("creator_id", creatorId)
    .single();

  if (cached && Date.now() - new Date(cached.cached_at).getTime() < CACHE_TTL_MS) {
    return cached.snapshot as PersonaSnapshot;
  }

  // 2. Get wallet address for creatorId
  const { data: user } = await supabase
    .from("users")
    .select("wallet_address")
    .eq("id", creatorId)
    .single();

  if (!user?.wallet_address) return null;

  // 3. Fetch from chain
  const tokenId = await registry.getTokenByWallet(user.wallet_address);
  if (!tokenId || tokenId.toString() === "0") return null;

  const record = await registry.getPersona(tokenId);

  // 4. Fetch snapshot from 0G DA
  const snapshot = await fetch0G<PersonaSnapshot>(record.snapshotCID);

  // 5. Verify integrity
  const contentHash = ethers.keccak256(
    ethers.toUtf8Bytes(JSON.stringify(snapshot))
  );
  if (contentHash !== record.contentHash) {
    console.error(`[Chain] Integrity check FAILED for tokenId ${tokenId}`);
    return null;
  }

  // 6. Update cache
  await supabase.from("persona_cache").upsert({
    creator_id:       creatorId,
    token_id:         tokenId.toString(),
    snapshot_cid:     record.snapshotCID,
    snapshot_version: Number(record.snapshotVersion),
    snapshot:         snapshot,
    cached_at:        new Date().toISOString(),
  });

  return snapshot;
}
```

---

## 5. Persona Mint Flow (API)

### `POST /api/persona/mint`

```typescript
// src/app/api/persona/mint/route.ts

import { NextRequest, NextResponse } from "next/server";
import { ethers } from "ethers";
import { pushPersonaSnapshot } from "@/lib/persona-0g";
import crypto from "crypto";

export async function POST(req: NextRequest) {
  const { creatorId, walletAddress, personaData } = await req.json();

  // 1. Build PersonaSnapshot from calibration output
  const snapshot: PersonaSnapshot = {
    baseSystemPrompt:   personaData.baseSystemPrompt,
    personaProfile:     personaData.personaProfile,
    personalityRadar:   personaData.personalityRadar,
    vadProfile:         computeVADProfile(personaData.personalityRadar),
    voiceSignatureHash: personaData.voiceSignatureHash ?? null,
    speechStyle:        personaData.personaProfile.speech_style,
    accessTier:         "public",
    pricePerMsg:        0,
    pricePerVoice:      0,
    schemaVersion:      "2.0",
    snapshotAt:         new Date().toISOString(),
  };

  // 2. Push to 0G DA
  const snapshotCID = await pushPersonaSnapshot(snapshot);

  // 3. Compute content hash
  const contentHash = ethers.keccak256(
    ethers.toUtf8Bytes(JSON.stringify(snapshot))
  );

  // 4. Mint NFT (signed by backend wallet on behalf of user — gasless UX)
  //    In production: use EIP-712 meta-transaction or relayer
  const signer = new ethers.Wallet(
    process.env.ZERO_G_PRIVATE_KEY!,
    new ethers.JsonRpcProvider(process.env.EVM_RPC_URL!)
  );
  const registry = new ethers.Contract(
    process.env.PERSONA_REGISTRY_ADDRESS!,
    REGISTRY_MINT_ABI,
    signer
  );

  const tx = await registry.mintPersona(
    snapshotCID,
    contentHash,
    true,   // isPublic
    ethers.parseUnits("0.001", 6),   // pricePerMsg: $0.001 USDC
    ethers.parseUnits("0.005", 6),   // pricePerVoice: $0.005 USDC
  );
  await tx.wait();

  return NextResponse.json({ snapshotCID, txHash: tx.hash });
}
```

---

## 6. Influencer AI Agent Tier

High-value personalities (influencers, public figures) have an additional `InfluencerTier` attached to their PersonaRecord:

```typescript
export interface InfluencerTier {
  tokenId:        string;
  tier:           "standard" | "premium" | "elite";
  // Premium pricing (overrides base persona pricing)
  pricePerMsg:    number;     // USDC — e.g. $0.05 for elite
  pricePerVoice:  number;     // USDC — e.g. $0.20 for elite
  // Revenue split
  creatorShare:   number;     // percentage — e.g. 70%
  protocolShare:  number;     // percentage — e.g. 30%
  // Access gates
  requiresHold:   string | null;  // token contract address (hold X tokens to access)
  maxDailyUsers:  number | null;  // null = unlimited
  // Stats (onchain)
  totalInteractions: number;
  totalEarned:        string;   // USDC wei
}
```

**Revenue split logic:**
- Free tier personas: 0% creator (platform covers AI cost)
- Standard paid: 60% creator / 40% protocol
- Premium: 70% / 30%
- Elite influencer: 80% / 20%

---

## 7. Cross-App Portability

Any approved app can resolve a PersonaIdentity via the registry:

```typescript
// Another app integrating Instabrain personas:

const tokenId  = await registry.getTokenByWallet(userWallet);
const record   = await registry.getPersona(tokenId);
const snapshot = await fetch0G(record.snapshotCID);

// snapshot.baseSystemPrompt → use directly as system instruction
// snapshot.vadProfile → feed into VAD pipeline for TTS
// snapshot.personalityRadar → display in UI
```

This is the **protocol layer** — the persona is not locked to Instabrain.
