# Instabrain + Mirror App — Deep Codebase Analysis

**Generated:** 2026-06-06  
**Repos:** `instabrain-backend` (Next.js API) + `mirror-app` (Expo/React Native)

---

## 1. Full Tech Stack Breakdown

### instabrain-backend (Next.js 16 on Vercel)

| Layer | Technology | Notes |
|---|---|---|
| Framework | Next.js 16.2.1 | App Router, API Routes only (minimal UI) |
| Language | TypeScript 5.x strict | |
| Auth | Supabase Auth | Email/password + Apple + Google OAuth. Bearer JWT on all API routes |
| Database | Supabase / PostgreSQL | RLS-enforced, pgvector for memory embeddings |
| Storage | Supabase Storage | `voice-captions` bucket for raw M4A/MP3 audio |
| AI — Text | Google Gemini 2.5 Flash + Pro | `@google/genai ^1.47.0` |
| AI — Emotion | Hume AI | Batch prosody REST API (polls for completion) |
| AI — TTS | Fish Audio S2-Pro | REST API. Voice cloning + TTS with bracket emotion tags |
| Payments | Stripe | `stripe ^21.0.1`. Plans: $7.99/mo, $59.99/yr |
| Push | Expo Push API | Plain HTTPS. Tokens in `users.expo_push_token` |
| Deployment | Vercel | Serverless functions, max 30–300s per route |

### mirror-app (React Native / Expo SDK 54)

| Layer | Technology | Notes |
|---|---|---|
| Framework | Expo 54 + Expo Router 6 | File-based routing, tabs + stack |
| Language | TypeScript 5.9 | |
| Auth | Supabase Auth | Email/password + Apple + Google OAuth |
| State | React state + AsyncStorage | No Redux/Zustand |
| Audio Record | expo-av | M4A format, multipart FormData to backend |
| Audio Play | expo-av | Plays Fish TTS audio |
| Graphics | @shopify/react-native-skia | Pixel avatar rendering |
| i18n | i18next + react-i18next | EN, zh-TW, JA |
| Push | expo-notifications | Token → Supabase |
| Styling | NativeWind 5 (TailwindCSS for RN) | |
| Distribution | Expo EAS Build + Updates | OTA updates |

---

## 2. Architecture Diagram

```
╔══════════════════════════════════════════════════════════════╗
║                   mirror-app (iOS/Android)                    ║
║                                                               ║
║  Supabase Auth (AsyncStorage)                                 ║
║  expo-av record → multipart POST to backend                   ║
║  expo-av play  ← Fish TTS audio from backend                  ║
║  Skia MirrorAvatar (pixel avatar, animated states)            ║
║  lib/api.ts::authedFetch() — Bearer JWT auto-inject           ║
╚════════════════════╤══════════════════════════════════════════╝
                     │ HTTPS REST + multipart FormData
                     │ Authorization: Bearer <supabase_jwt>
                     ▼
╔══════════════════════════════════════════════════════════════╗
║        instabrain-backend (Next.js 16, Vercel Serverless)    ║
║                                                               ║
║  Auth: getAuthedUser() — validates Bearer JWT via Supabase   ║
║                                                               ║
║  /api/voice/caption        Gemini 2.5 Flash/Pro audio cap    ║
║  /api/voice/transcript     Gemini fast transcript             ║
║  /api/voice/tts            Fish S2-Pro one-shot              ║
║  /api/voice/tts-stream     Fish S2-Pro SSE                   ║
║  /api/voice/clone-*        Fish voice cloning                ║
║  /api/voice/signature/*    Big Five personality refresh      ║
║  /api/chat/reply           Persona+memory → Gemini → reply   ║
║  /api/chat/reply-stream    Same, SSE                         ║
║  /api/chat/friend-reply    Demo friend (Ray persona)         ║
║  /api/memory/extract       Gemini memory extraction          ║
║  /api/memory/recall        Gemini relevance ranking          ║
║  /api/persona/calibrate    Voice fingerprint → system prompt ║
║  /api/calibration/finalize End calibration → write persona   ║
║  /api/interview/session/*  Start/draft/followup/compare/rpt  ║
║  /api/scenario/optimize*   VAD tag injection + text rewrite  ║
║  /api/match/*              Voice match system                ║
║  /api/credits/balance      Credit balance                    ║
║  /api/stripe/*             Checkout + webhook                ║
║  /api/character/generate   LLM pixel avatar                  ║
║  /api/analyze-emotion      Hume AI prosody                   ║
╚══════╤═════════════════════╤══════════════════════╤══════════╝
       │                     │                      │
       ▼                     ▼                      ▼
 ┌──────────────┐  ┌──────────────────┐  ┌────────────────────┐
 │  SUPABASE    │  │  GOOGLE GEMINI   │  │  EXTERNAL AI APIs  │
 │              │  │                  │  │                    │
 │  PostgreSQL  │  │  2.5 Flash       │  │  Fish Audio S2-Pro │
 │  Auth        │  │  2.5 Pro         │  │  Hume AI (prosody) │
 │  Storage     │  │  Audio caption   │  │  Expo Push         │
 │  RLS + RPC   │  │  Text generation │  │  Stripe            │
 │  pgvector    │  │  JSON schema out │  │                    │
 └──────────────┘  └──────────────────┘  └────────────────────┘
```

---

## 3. All Integrations Mapped

| Service | Purpose | Auth Method |
|---|---|---|
| Supabase | Auth, PostgreSQL, Storage, RLS | Anon key (client) + Service role key (server) |
| Google Gemini 2.5 Flash | Chat replies, memory, persona gen, optimizer, avatar | `GEMINI_API_KEY` |
| Google Gemini 2.5 Pro | Cold-start audio captioning, interview captioning | Same key |
| Hume AI | Voice emotion/prosody analysis (8 emotions) | `HUME_API_KEY`, `HUME_SECRET_KEY` |
| Fish Audio S2-Pro | TTS with emotion bracket tags, voice cloning | `FISH_AUDIO_API_KEY` |
| Stripe | Pro subscription billing | `STRIPE_SECRET_KEY`, webhook secret |
| Expo Push | Mobile push notifications | Expo anon push (no server auth) |
| Apple Auth | OAuth sign-in (iOS) | Apple client ID |
| Google Auth | OAuth sign-in | `EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID` |
| Deepgram | STT — referenced in architecture but NOT yet wired | Not configured |
| Vercel | Hosting + serverless functions | Deploy target |

---

## 4. Data Flow — Core Voice Loop

```
User speaks into mic (expo-av M4A)
  │
  ▼ POST /api/voice/caption (multipart: audio + mode + scenario_id + duration_sec)
  │   OR /api/voice/transcript (fast path — transcript only)
  │
  ▼ instabrain-backend:
    1. Verify Bearer JWT
    2. Charge credits (Flash=6, Pro=17)
    3. Upload audio → Supabase Storage: {userId}/{captionId}.m4a
    4. Gemini audio captioning → ProcessedCaption:
         plain_transcript, tagged_transcript, events[], canonical_tags, style_signature
    5. Insert voice_captions row
    6. Return VoiceCaptionResponse + X-Credits-Remaining header
  │
  ├── [async] POST /api/memory/extract { captionId }
  │     Gemini extracts 0-5 episodic memories → mind_post_memories
  │
  └── POST /api/chat/reply { captionId, history, locale }
        1. Charge credits (memory_recall=1)
        2. Load transcript from voice_captions
        3. Load top-5 memories (LUFY time-weighted score)
        4. Load creator_persona (base_system_prompt)
        5. Load 3 voice sample transcripts (last 60 days)
        6. Build prompt: persona + voice_samples + memories + transcript
        7. Gemini 2.5 Flash → JSON { reply: "[laugh] spoken reply [pause]" }
        8. Return { reply (tagged for TTS), reply_display (clean for UI) }
  │
  ▼ POST /api/voice/tts { text: tagged_reply, voiceId }
    Fish Audio S2-Pro → raw MP3 → expo-av plays it
    Skia avatar animates (listening/thinking/speaking)
```

---

## 5. Auth System

**Mobile (Bearer JWT):**
- `mirror-app/lib/api.ts::authedFetch()` — reads `supabase.auth.getSession()`, injects `Authorization: Bearer <jwt>`
- `instabrain-backend/src/lib/voice/auth.ts::getAuthedUser()` — validates token via `supabase.auth.getUser(token)` (network call per request)
- Returns `{ id, email }` used for all DB scoping

**Web (Cookie-based):**
- `src/middleware.ts` — Supabase SSR middleware, reads/refreshes session cookies

**OAuth:** Apple + Google → Supabase ID token exchange

**Legacy (no auth):** Some routes (mind-post, persona/calibrate legacy path) trust `creatorId` from POST body — no signature verification.

---

## 6. AI/ML Components

### Gemini 2.5 Flash (Primary Inference)
- Chat replies (zh-TW, EN, JA with dedicated system prompts)
- Memory extraction (conversation + voice caption paths)
- Memory recall relevance ranking
- Persona system prompt generation (200-350 words)
- Scenario text optimization (confidence/directness rewriting + Fish S2-Pro tag injection)
- Interview drafts, follow-up questions, session reports
- Pixel avatar schema generation (constrained JSON schema)
- Profile + resume parsing
- Config: `thinkingBudget:0`, `responseSchema`, `safetySettings:BLOCK_NONE`, temp 0.7-1.2

### Gemini 2.5 Pro
- Cold-start voice captioning (highest accuracy, 17 credits)
- Interview practice captioning (long 60-90s clips)

### Gemini Audio Captioning (Novel)
- Raw M4A bytes sent directly to Gemini multimodal API
- Output: plain transcript + tagged transcript (40 canonical acoustic tags) + timestamped events with acoustic evidence
- Drives the entire personality model — no separate STT provider needed

### Big Five from Voice
- `voice/big-five-mapping.ts` — canonical acoustic tags → OCEAN personality scores
- Aggregated in `voice_signatures` table
- Drives persona generation, scenario slider deltas, coaching style

### Hume AI
- Batch prosody job: submit audio → poll → extract top-8 emotions
- Used in legacy mind-post flow; NOT in primary mirror-app voice loop

### Fish Audio S2-Pro
- TTS with emotion bracket tags: [laugh][sigh][pause][whisper][excited][emphasis][thoughtful][hesitating]
- Voice cloning from user's longest cold-start M4A clip → `users.voice_id`
- Language detection for TTS locale routing

### LUFY Memory
```
retention_score = 2.13 × importance + 1.50 × emotional_arousal 
                + 0.63 × max(0, recall_count−1) − 2.25 × unused_count
```
Time-weighted recall in JS: 60% importance + 40% recency (30-day half-life).

---

## 7. Data Storage

### PostgreSQL Tables (Supabase)

| Table | Purpose | Key Fields |
|---|---|---|
| `users` | Profile + state | id, email, plan, mind_streak, expo_push_token, voice_id, invite_code |
| `voice_captions` | Gemini audio analysis | creator_id, audio_url, plain_transcript, tagged_transcript, canonical_tags (jsonb), events (jsonb), style_signature (jsonb), cost_usd, scenario_id |
| `voice_signatures` | Big Five aggregate | creator_id, big_five (jsonb), canonical_tag_distribution, pace_profile |
| `creator_personas` | AI system prompt | user_id, base_system_prompt (400-word AI instructions) |
| `mind_post_memories` | Episodic memory (LUFY) | user_id, type, content, importance, emotional_arousal, retention_score (generated), source_caption_id, embedding (vector 768), unused_count |
| `user_credits` | Credit balance | user_id, balance (int), monthly_allowance, resets_at, plan |
| `credit_ledger` | Audit trail | user_id, operation, credits_charged, balance_after |
| `mirror_characters` | Pixel avatar schema | user_id, schema (MirrorCharacter jsonb), is_active |
| `interview_profiles` | Interview target | creator_id, subtype, target_org, signals[], practice_lang |
| `interview_sessions` | Practice sessions | user_id, interview_profile_id, phase, practice_lang |
| `voice_matches` | User-to-user matching | initiator_id, responder_id, status, rounds_data |
| `persona_knowledge_graph` | KG triples | creator_id, entity, relation, object, embedding (vector) |
| `referrals` | Referral system | code, inviter_id, invitee_id, status |

### Supabase Storage
| Bucket | Path | Access |
|---|---|---|
| `voice-captions` | `{creator_id}/{caption_id}.{ext}` | Private; service-role writes, signed URL reads |

### Device Local Storage
| Store | What |
|---|---|
| AsyncStorage | Supabase auth session (JWT + refresh token) |
| AsyncStorage | User preferences (locale, onboarding state) |
| AsyncStorage | Voice takes log (cumulative seconds → XP/level) |

---

## 8. Credit System

**1 credit = $0.001 underlying cost**

| Operation | Credits | Notes |
|---|---|---|
| caption_flash | 6 | Gemini 2.5 Flash audio caption |
| caption_pro | 17 | Gemini 2.5 Pro (cold-start/interview) |
| memory_extract | 1 | Episodic memory extraction |
| memory_recall | 1 | Ranked recall (pgvector + Gemini) |
| kg_update | 6 | Knowledge graph + Big Five refresh |
| tts_per_1k_chars | 10 | Fish Audio S2-Pro (ceil(chars/1000) × 10) |
| voice_clone | 50 | Fish Audio voice clone retrain |
| scenario_optimize | 8 | L1 rewrite + tag injection |
| profile_parse | 4 | Parse interview goal |
| resume_parse | 4 | Parse resume |
| draft_generate | 4 | 60-90s answer draft |
| followup_question | 2 | Single follow-up |
| interview_compare | 2 | Delta tips between takes |
| interview_report | 4 | End-of-session report |
| character_generate | 5 | Pixel avatar generation |

Default allowance: 2000 credits / 14-day cycle. Pro plan: higher allowance. Atomic deduction via `deduct_credits_atomic()` PostgreSQL RPC with INSUFFICIENT_CREDITS raise.

---

## 9. Gaps and Weaknesses

### Security
- `getAuthedUser()` makes a Supabase network round-trip per request (~50-100ms, not cached)
- No rate limiting on any API route
- Legacy routes trust `creatorId` from POST body — no auth check (impersonation risk)
- Service role key used broadly; any route bug exposes all user data
- No CORS configuration beyond Vercel defaults

### Scalability
- Voice cloning is synchronous — 10-30s blocks serverless function
- No job queue — memory extraction fires as unreliable fire-and-forget from mobile
- pgvector embedding column exists in schema but is NOT populated (Gemini text ranking used instead)
- Cold starts on low-traffic routes

### Data / Ownership
- All user data locked in Supabase — no export, no portability
- Audio files not decentralised — single point of failure
- No content hash verification on stored audio
- Credits fully centralised — no on-chain verifiability
- Persona not portable — can't use Mirror persona in other apps/agents
- No cryptographic ownership proof for voice data

### Monetisation
- Stripe only — no micropayments, no creator revenue share
- No per-interaction monetisation path
- No marketplace for personas

### Planned but Not Implemented
- `ZERO_G_RPC_URL`, `ZERO_G_DA_ENDPOINT` etc. in architecture.md — no SDK code yet
- x402 payment headers — designed, not built
- PersonaIdentityRegistry ERC-721 — designed, not built
- Memory CID index table — designed in 0g-integration.md, not migrated
- Deepgram STT — referenced, no route code
- Friends feature — API exists but feature flag not implemented
- pgvector semantic search — schema ready, no code to populate embeddings

---

## 10. What This App Actually Does (Summary)

**Mirror** is a voice-first AI companion and coaching app. Core loop:

1. **You speak** → Gemini transcribes + analyzes acoustic personality (pace, energy, 40 vocal tags)
2. **Mirror learns you** → Big Five derived from voice; episodic memories extracted from every session
3. **Mirror talks back as you** — in your cloned voice, with your speech patterns, with your memories
4. **Use cases**: interview coaching (Mirror plays the optimized you), daily voice journaling, friends feature (others' Mirror personas)

**Technical moat**: voice as identity layer. Raw M4A → Gemini multimodal → structured personality. No STT provider needed. The acoustic analysis IS the ground truth.

**Status**: Live production app. Real users. Stripe billing. EAS distribution. Not a prototype.

The team has already thought about 0G integration (architecture.md + 0g-integration.md exist) but zero code has been written. This is the right moment to architect the Web3 migration.
