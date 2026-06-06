# Payment System — x402 Pay-Per-Interaction Protocol

**Version:** 1.0  
**Status:** Design Phase  
**Depends on:** architecture.md, personality-protocol.md

---

## 1. Overview

The x402 protocol is an HTTP-native micropayment standard (HTTP 402 Payment Required). It enables **machine-readable, per-request payments** without user friction — no popups, no wallet confirmations per message.

**Why x402 for Instabrain:**

| Requirement | Stripe | x402 |
|---|---|---|
| Pay per message (~$0.001) | ❌ (min $0.50) | ✅ |
| Pay per voice call (~$0.005) | ❌ | ✅ |
| Creator receives directly | ❌ (platform collects) | ✅ |
| No subscription required | ❌ | ✅ |
| Programmable depth unlocks | ❌ | ✅ |
| AI agent-to-agent payments | ❌ | ✅ |

---

## 2. x402 Flow — How It Works

```
┌─────────────┐         ┌──────────────────┐        ┌──────────────────┐
│  iOS Client │         │  Backend (Vercel) │        │ x402 Facilitator │
└──────┬──────┘         └────────┬─────────┘        └────────┬─────────┘
       │                         │                            │
       │ POST /api/chat          │                            │
       │ (no payment header)     │                            │
       │ ───────────────────────►│                            │
       │                         │                            │
       │ 402 Payment Required    │                            │
       │ X-Payment-Required:     │                            │
       │   {amount, currency,    │                            │
       │    payTo, scheme}       │                            │
       │ ◄───────────────────────│                            │
       │                         │                            │
       │ Sign payment proof      │                            │
       │ (wallet signs amount    │                            │
       │  + nonce locally)       │                            │
       │                         │                            │
       │ POST /api/chat          │                            │
       │ X-Payment: {proof}      │                            │
       │ ───────────────────────►│                            │
       │                         │ verify(proof)              │
       │                         │ ───────────────────────────►
       │                         │                            │
       │                         │ {valid: true, txHash}      │
       │                         │ ◄───────────────────────────
       │                         │                            │
       │ SSE: chat response      │                            │
       │ ◄───────────────────────│                            │
       │                         │                            │
```

**Key insight:** The wallet signs once per session (or per N messages via prepaid balance). No per-message popup.

---

## 3. Pricing Model

### 3.1 Per-Interaction Pricing

```typescript
// src/lib/x402-config.ts

export const PRICING = {
  // Base prices (in USDC, 6 decimal places)
  MESSAGE_BASE:       0.001,   // $0.001 per text message
  VOICE_BASE:         0.005,   // $0.005 per voice exchange
  DEPTH_UNLOCK:       0.010,   // $0.01 per depth tier unlock (gates 0→2, 2→4, etc.)

  // Influencer multipliers
  TIER_MULTIPLIERS: {
    standard: 1.0,
    premium:  5.0,   // $0.005 per message
    elite:    50.0,  // $0.05 per message
  },

  // Revenue splits (creator share %)
  CREATOR_SPLITS: {
    free:     0.00,   // platform covers AI cost, creator earns nothing
    standard: 0.60,   // 60% to creator
    premium:  0.70,
    elite:    0.80,
  },

  // Prepaid balance tiers (user deposits upfront for session)
  PREPAID_TIERS: [
    { label: "Starter",  usdcAmount: 0.10,  messages: 100 },
    { label: "Regular",  usdcAmount: 0.50,  messages: 500 },
    { label: "Deep",     usdcAmount: 2.00,  messages: 2000 },
  ],
} as const;
```

### 3.2 Dynamic Pricing Rules

| Scenario | Price |
|---|---|
| Standard public persona, text | $0.001 |
| Standard public persona, voice | $0.005 |
| Premium creator persona, text | $0.005 |
| Premium creator, voice | $0.025 |
| Elite influencer, text | $0.050 |
| Elite influencer, voice | $0.250 |
| Depth unlock (per tier) | $0.010 |
| Depth unlock (Elite tier) | $0.050 |

---

## 4. Backend Middleware — x402 Verification

### 4.1 `src/lib/x402.ts`

```typescript
import { NextRequest, NextResponse } from "next/server";

export interface PaymentRequirement {
  scheme:   "exact";
  network:  string;     // e.g. "base-sepolia" or "polygon"
  maxAmountRequired: string;   // USDC wei (6 decimals)
  resource: string;    // the API path being paid for
  payTo:    string;    // split: {creator wallet + protocol wallet}
  asset:    string;    // USDC contract address
  extra?: {
    name:        string;
    version:     string;
    description: string;
  };
}

export interface PaymentProof {
  scheme:    "exact";
  network:   string;
  payload: {
    signature: string;      // EIP-712 signed payment
    authorization: string;  // signed amount + nonce + recipient
  };
}

/**
 * Extract and verify x402 payment from request headers.
 * Returns null if no payment, throws if payment is invalid.
 */
export async function verifyX402Payment(
  req: NextRequest,
  requirement: PaymentRequirement
): Promise<{ valid: boolean; txHash?: string; paidAmount?: string } | null> {
  const paymentHeader = req.headers.get("X-Payment");
  if (!paymentHeader) return null;

  let proof: PaymentProof;
  try {
    proof = JSON.parse(Buffer.from(paymentHeader, "base64").toString("utf-8"));
  } catch {
    throw new Response("Invalid X-Payment header encoding", { status: 400 });
  }

  // Verify with x402 facilitator
  const res = await fetch(`${process.env.X402_FACILITATOR_URL}/verify`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ payment: proof, requirement }),
  });

  if (!res.ok) {
    throw new Response("Payment verification failed", { status: 402 });
  }

  return res.json();
}

/**
 * Return 402 Payment Required response with payment details.
 */
export function paymentRequired(requirement: PaymentRequirement): Response {
  return new Response("Payment Required", {
    status: 402,
    headers: {
      "Content-Type":      "application/json",
      "X-Payment-Required": Buffer.from(JSON.stringify(requirement)).toString("base64"),
      "Access-Control-Expose-Headers": "X-Payment-Required",
    },
  });
}

/**
 * Build PaymentRequirement for a chat message.
 */
export function buildMessageRequirement(
  creatorWallet: string,
  priceUSDC: number,
  resource: string
): PaymentRequirement {
  const protocolWallet = process.env.PROTOCOL_WALLET_ADDRESS!;
  const usdcContract   = process.env.USDC_CONTRACT_ADDRESS!;
  const network        = process.env.X402_NETWORK!;

  // Convert to USDC wei (6 decimals)
  const amountWei = Math.floor(priceUSDC * 1_000_000).toString();

  return {
    scheme:             "exact",
    network,
    maxAmountRequired:  amountWei,
    resource,
    payTo:              creatorWallet,   // in v2: split contract address
    asset:              usdcContract,
    extra: {
      name:        "Instabrain Interaction Payment",
      version:     "1.0",
      description: `Pay-per-message for AI persona interaction`,
    },
  };
}
```

### 4.2 Applying to `/api/chat` Route

```typescript
// src/app/api/chat/route.ts — updated with x402

import { verifyX402Payment, paymentRequired, buildMessageRequirement } from "@/lib/x402";
import { resolvePersona } from "@/lib/chain";

export async function POST(req: NextRequest) {
  const body = await req.json();
  const { mindPostId, userId, messages } = body;

  // 1. Resolve persona (from chain/cache)
  const persona = await resolvePersona(body.creatorId);

  // 2. Check if this persona requires payment
  if (persona && persona.pricePerMsg > 0) {
    const requirement = buildMessageRequirement(
      body.creatorWallet,
      persona.pricePerMsg,
      `/api/chat/${mindPostId}`
    );

    const payment = await verifyX402Payment(req, requirement);

    if (!payment) {
      // No payment header — return 402 with instructions
      return paymentRequired(requirement);
    }

    if (!payment.valid) {
      return new Response("Payment invalid or insufficient", { status: 402 });
    }

    // Payment valid — log for revenue tracking
    void logPayment({
      conversationId: body.conversationId,
      userId,
      creatorId:      body.creatorId,
      amountUSDC:     persona.pricePerMsg,
      txHash:         payment.txHash,
      type:           "message",
    });
  }

  // 3. Continue with normal chat flow (UNCHANGED)
  const finalPrompt = await assemble4LayerPrompt(body);
  const stream = await chatWithMindPost(finalPrompt, messages);

  // ... SSE streaming (identical to current) ...
}
```

---

## 5. Prepaid Balance System

For better UX — users don't want a wallet confirmation per message. Instead:

```
User deposits 0.10 USDC → gets 100 message credits
Credits stored in InteractionEscrow contract
Each API call: backend verifies credit balance onchain
Backend deducts credit on each successful response
```

### 5.1 InteractionEscrow.sol

```solidity
// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import "@openzeppelin/contracts/access/Ownable.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/**
 * @title InteractionEscrow
 * @notice Prepaid balance system for Instabrain interactions.
 *         Users deposit USDC, backend deducts per interaction.
 *         Creator receives their share automatically.
 */
contract InteractionEscrow is Ownable, ReentrancyGuard {
    IERC20 public immutable usdc;

    // user → available balance (USDC wei)
    mapping(address => uint256) public balances;

    // creatorWallet → accumulated earnings (pending withdrawal)
    mapping(address => uint256) public creatorEarnings;

    // protocol fees accumulated
    uint256 public protocolFees;

    // Approved backend signer (Vercel backend wallet)
    address public backendSigner;

    // Used nonces (prevent replay)
    mapping(bytes32 => bool) public usedNonces;

    uint256 public constant PROTOCOL_SHARE_BPS = 3000;  // 30% in basis points
    uint256 public constant BPS_DENOMINATOR     = 10000;

    event Deposited(address indexed user, uint256 amount);
    event Deducted(address indexed user, address indexed creator, uint256 totalAmount, uint256 creatorShare, uint256 protocolShare);
    event CreatorWithdrew(address indexed creator, uint256 amount);

    constructor(address _usdc, address _backendSigner) Ownable(msg.sender) {
        usdc         = IERC20(_usdc);
        backendSigner = _backendSigner;
    }

    /**
     * @notice User deposits USDC to prepaid balance.
     */
    function deposit(uint256 amount) external nonReentrant {
        usdc.transferFrom(msg.sender, address(this), amount);
        balances[msg.sender] += amount;
        emit Deposited(msg.sender, amount);
    }

    /**
     * @notice Backend deducts from user balance after verified interaction.
     *         Called by backend signer with an EIP-712 signed authorization.
     * @param user            User's wallet address
     * @param creatorWallet   Creator's wallet address (receives creator share)
     * @param amount          Total USDC wei to deduct
     * @param nonce           Unique nonce (prevents replay attacks)
     * @param signature       EIP-712 signature from backendSigner
     */
    function deductForInteraction(
        address user,
        address creatorWallet,
        uint256 amount,
        bytes32 nonce,
        bytes   calldata signature
    ) external nonReentrant {
        // Verify nonce not used
        require(!usedNonces[nonce], "Escrow: nonce already used");
        usedNonces[nonce] = true;

        // Verify backend signature
        bytes32 messageHash = keccak256(abi.encodePacked(
            user, creatorWallet, amount, nonce, block.chainid
        ));
        bytes32 ethHash = keccak256(abi.encodePacked("\x19Ethereum Signed Message:\n32", messageHash));
        address recovered = recoverSigner(ethHash, signature);
        require(recovered == backendSigner, "Escrow: invalid signature");

        // Verify user balance
        require(balances[user] >= amount, "Escrow: insufficient balance");

        // Deduct from user
        balances[user] -= amount;

        // Split: creator + protocol
        uint256 protocolCut = (amount * PROTOCOL_SHARE_BPS) / BPS_DENOMINATOR;
        uint256 creatorCut  = amount - protocolCut;

        creatorEarnings[creatorWallet] += creatorCut;
        protocolFees                   += protocolCut;

        emit Deducted(user, creatorWallet, amount, creatorCut, protocolCut);
    }

    /**
     * @notice Creator withdraws accumulated earnings.
     */
    function withdrawEarnings() external nonReentrant {
        uint256 amount = creatorEarnings[msg.sender];
        require(amount > 0, "Escrow: nothing to withdraw");
        creatorEarnings[msg.sender] = 0;
        usdc.transfer(msg.sender, amount);
        emit CreatorWithdrew(msg.sender, amount);
    }

    function recoverSigner(bytes32 hash, bytes calldata sig) internal pure returns (address) {
        (bytes32 r, bytes32 s, uint8 v) = abi.decode(sig, (bytes32, bytes32, uint8));
        return ecrecover(hash, v, r, s);
    }
}
```

---

## 6. Payment Logging (`src/lib/payment-log.ts`)

```typescript
export async function logPayment(payload: {
  conversationId?: string;
  userId:          string;
  creatorId:       string;
  amountUSDC:      number;
  txHash?:         string;
  type:            "message" | "voice" | "depth_unlock" | "gift";
}) {
  const supabase = createApiSupabase();
  await supabase.from("payment_log").insert({
    conversation_id: payload.conversationId ?? null,
    user_id:         payload.userId,
    creator_id:      payload.creatorId,
    amount_usdc:     payload.amountUSDC,
    tx_hash:         payload.txHash ?? null,
    payment_type:    payload.type,
    created_at:      new Date().toISOString(),
  });
}
```

### Payment Log Table

```sql
CREATE TABLE payment_log (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id UUID REFERENCES conversations(id) ON DELETE SET NULL,
  user_id         UUID NOT NULL,
  creator_id      UUID NOT NULL,
  amount_usdc     FLOAT NOT NULL,
  tx_hash         TEXT,
  payment_type    TEXT NOT NULL CHECK (payment_type IN ('message','voice','depth_unlock','gift')),
  created_at      TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX idx_payment_log_creator ON payment_log(creator_id, created_at DESC);
CREATE INDEX idx_payment_log_user    ON payment_log(user_id, created_at DESC);
```

---

## 7. Client-Side Integration (iOS)

The iOS app pre-funds a balance using Coinbase Wallet SDK or WalletConnect:

```typescript
// instabrain-ios/lib/payments.ts

import { createWalletClient, parseUnits } from "viem";

const USDC_CONTRACT = process.env.EXPO_PUBLIC_USDC_ADDRESS!;
const ESCROW        = process.env.EXPO_PUBLIC_ESCROW_ADDRESS!;

/**
 * Deposit USDC to prepaid balance.
 * Called once when user wants to start paid interactions.
 */
export async function depositBalance(
  walletClient: WalletClient,
  usdcAmount: number
): Promise<string> {
  const amountWei = parseUnits(usdcAmount.toString(), 6);

  // 1. Approve USDC spend
  const approveTx = await walletClient.writeContract({
    address: USDC_CONTRACT,
    abi: ERC20_ABI,
    functionName: "approve",
    args: [ESCROW, amountWei],
  });
  await waitForTransaction(approveTx);

  // 2. Deposit to escrow
  const depositTx = await walletClient.writeContract({
    address: ESCROW,
    abi: ESCROW_ABI,
    functionName: "deposit",
    args: [amountWei],
  });

  return depositTx;  // txHash
}

/**
 * Check remaining prepaid balance.
 */
export async function getBalance(walletAddress: string): Promise<number> {
  const balanceWei = await publicClient.readContract({
    address: ESCROW,
    abi: ESCROW_ABI,
    functionName: "balances",
    args: [walletAddress],
  });
  return Number(balanceWei) / 1_000_000;  // convert to USDC
}
```

---

## 8. Free Tier Strategy

Not everything is paid. The free tier keeps the app accessible:

| Feature | Free | Paid |
|---|---|---|
| Chat with free public personas | ✅ unlimited | — |
| Voice with free personas | ✅ 10/day | — |
| Chat with paid personas | ❌ | ✅ (per-msg) |
| Create persona (Instabrain) | ✅ | — |
| Mint persona NFT | ❌ | ✅ (one-time gas) |
| Memory export | ✅ | — |
| Advanced Mind Filters | ✅ | — |

The platform subsidises AI cost for free personas using protocol fees collected from paid interactions. This is the **cross-subsidisation flywheel**: elite users pay → funds free tier for regular users → grows user base → attracts more creators → more elite creators → more revenue.

---

## 9. Migration from Stripe

Current Stripe implementation (`/api/stripe/checkout` + `/api/stripe/webhook`) handles:
- Pro plan subscription ($X/month)
- Feature unlocks

**Migration path:**
1. Keep Stripe for pro subscriptions (B2B / power users prefer card)
2. Add x402 for per-interaction micropayments (new revenue stream)
3. Offer conversion: "Deposit $5 USDC → 5000 message credits" as alternative to pro sub
4. Phase out Stripe if on-chain volume justifies it (Phase 3+)

Both systems run in parallel during transition. No breaking changes.
