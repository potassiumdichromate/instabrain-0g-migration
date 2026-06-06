# Mirror App — Voice Calibration Architecture

> How a new user goes from "no voice clone" to a fully calibrated Mirror:
> a 5-round spoken conversation that produces a **voice clone** (Fish Audio),
> a **voice signature** (pace / energy / tags), a **Big Five personality
> profile**, and a generated **persona system prompt** used by chat.

All paths below are relative to the repo root. Frontend paths live in this
repo (`mirror-app`); backend paths live in the companion **`instabrain-backend`**
repo (Next.js App Router API) and are prefixed accordingly.

---

## 1. File Map

### Frontend (this repo, Expo / React Native)

| Path | Role |
|------|------|
| `lib/useCalibration.ts` | **Core state machine hook.** Drives the 5-round loop: phase transitions, history accumulation, fetch-question → speak → await-reply cycle, and finalization. |
| `lib/calibration.ts` | **API client layer.** `fetchCalibrationQuestion()`, `finalizeCalibration()`, `regeneratePersona()`, `resetVoiceSignature()`, `fetchSavedColdStartCaptions()`. |
| `constants/calibration.ts` | **Topic seed pool.** `INTERESTS` (12 interest tags with zh-TW / en / ja topic seeds), `calibrationTopicsForUser()` (interests + generic fallbacks → 6 chips), `CALIBRATION_TOTAL_ROUNDS = 5`. |
| `app/(tabs)/index.tsx` | **UI wiring.** Decides when calibration mode is active (`calibrationActive`), instantiates `useCalibration`, routes the user's voice captions into `submitUserReply()`, navigates to `/persona/result` on success. |
| `components/scenario/CalibrationBanner.tsx` | **Calibration UI.** Two modes: `CalibrationTopicPicker` (full-screen 6-chip grid + skip, shown only at `pick-topic`) and `CalibrationStrip` (thin progress strip with dots for all other phases). |
| `app/persona/result.tsx` | Post-calibration result screen (signature / Big Five reveal). |
| `lib/voice.ts` | Voice plumbing shared with the rest of the app: `captionVoiceClip()` (uploads the user's spoken reply → transcript), `VoiceCaption` / `VoiceSignature` / `BigFive` types, `refreshVoiceSignature()`. |
| `lib/useStreamingSpeak.ts` | TTS playback hook. During calibration the app speaks with the **guide voice** (user has no clone yet); after calibration it switches to the user's cloned `voice_id`. |
| `lib/api.ts` | `authedFetch()` — attaches the Supabase JWT, targets `ENV.API_URL`, surfaces `402 INSUFFICIENT_CREDITS` as a typed error, reads `X-Credits-Remaining` headers. |
| `app/(tabs)/profile.tsx` | "Re-calibrate" entry point — calls `resetVoiceSignature()` so the next visit to the home tab re-enters calibration. |

### Backend (`instabrain-backend` repo, Next.js API routes)

| Path | Role |
|------|------|
| `src/app/api/calibration/next-question/route.ts` | **Question generation.** Gemini 2.5 Flash composes the next question from topic + conversation history, following a fixed 5-round strategy. Locale-aware (zh-TW / en / ja system prompts). Topic-aware fallback question bank if the LLM call fails. |
| `src/app/api/calibration/finalize/route.ts` | **Finalization pipeline.** Aggregates captions → Big Five scoring → upserts `voice_signatures` → Fish Audio voice clone → generates persona prompt → returns everything to the client. |
| `src/lib/voice/aggregate.ts` | Pure aggregation: caption rows → pace profile, energy arc, canonical tags, sample count. |
| `src/lib/voice/big-five.ts` | Big Five scoring from concatenated tagged transcripts (Gemini 2.5 Flash, single-model "Phase 1"). |
| `src/lib/coaching/personaPrompt.ts` | Generates Mirror's persona system prompt from signature + memories + profile (Gemini 2.5 Flash). |
| `src/lib/voice/auth.ts` | `getAuthedUser()` — validates the Supabase JWT on every route. |
| `src/app/api/voice/transcript/route.ts`, `src/app/api/voice/caption/route.ts` | Where the user's spoken replies land during calibration (transcription + caption enrichment → `voice_captions` rows). |
| `src/app/api/persona/regenerate/route.ts` | Re-generates the persona prompt from the current signature without re-running calibration. |

---

## 2. End-to-End Flow

```
User opens home tab with NO voice clone (users.voice_id is null)
  │
  ▼
calibrationActive = true  ──►  CalibrationTopicPicker (full-screen overlay)
  │   topics = calibrationTopicsForUser(user.interests, locale)
  │            → up to 6 chips: interest-derived seeds + generic fallbacks,
  │              localized (zh-TW / en / ja)
  ▼
useCalibration.start(topic)
  │
  ▼
┌─── repeat for rounds 0..4 ─────────────────────────────────────────────┐
│ phase: 'asking'                                                        │
│   POST /api/calibration/next-question                                  │
│     { topic, roundIdx, history[], locale }                             │
│     └► Gemini 2.5 Flash + 5-round strategy → { question }              │
│                                                                        │
│ phase: 'speaking'                                                      │
│   speak(question)  → TTS with the GUIDE voice (user has no clone yet)  │
│                                                                        │
│ phase: 'awaiting-user'                                                 │
│   User records a spoken reply → captionVoiceClip()                     │
│     POST /api/voice/transcript (or /api/voice/caption)                 │
│     └► transcription → voice_captions row (audio + transcript + tags)  │
│                                                                        │
│ phase: 'processing'                                                    │
│   submitUserReply(caption) appends { ai: question, user: transcript }  │
│   to history; empty transcripts do NOT advance the round               │
└────────────────────────────────────────────────────────────────────────┘
  │  after history.length >= 5
  ▼
phase: 'finalizing'
  POST /api/calibration/finalize  { locale }
    1. Fetch last 7 voice_captions for the user
    2. aggregateCaptions() → pace_profile, energy_arc, tags, sample_count
    3. scoreBigFive(transcripts)            [best-effort, non-fatal]
    4. UPSERT voice_signatures (keyed on creator_id)
    5. If users.voice_id is null:
         download longest caption audio from Supabase Storage
         → POST https://api.fish.audio/model  (train_mode: fast, private)
         → save returned model id to users.voice_id   [best-effort]
    6. generatePersonaPrompt(signature + top-10 memories + profile, locale)
         → write creator_personas.base_system_prompt  [best-effort]
    7. Return { voice_id, signature, big_five, sample_count }
  │
  ▼
phase: 'done'
  onFinalized() → setVoiceId(newVoiceId) → router.push('/persona/result')
  If voice_id is null (Fish clone silently failed), an error banner tells
  the user to retry cloning from their profile.
  From now on, TTS speaks in the user's cloned voice.
```

## 3. The `useCalibration` State Machine

Defined in `lib/useCalibration.ts`:

```
pick-topic ──start(topic)──► asking ──question received──► speaking
     ▲                          ▲                              │
     │ reset()                  │                              ▼ audio started
     │                          │ submitUserReply         awaiting-user
     │                  (rounds < 5)  ◄──── processing ◄───────┘
     │                                          │ (rounds == 5)
     │                                          ▼
     └── done ◄── finalize success ◄──── finalizing
                                                │ any failure
                                                ▼
                                              error
```

Key behaviors:

- **`roundIdx = history.length`** — only confirmed (non-empty) replies advance.
- Empty transcripts bounce back to `awaiting-user` so the user can retry.
- The hook drives the avatar scene via `onScene` (`thinking` while Gemini
  composes, `speaking` when audio starts, `idle` on error/end) so the
  topic-picker → stage hand-off feels alive.
- All callbacks are held in refs so `fetchAndSpeak` keeps a stable identity
  across renders.

## 4. The 5-Round Question Strategy

Encoded in the system prompt in
`instabrain-backend: src/app/api/calibration/next-question/route.ts`
(three localized variants: zh-TW / en / ja):

| Round | Strategy |
|-------|----------|
| 1 | Light, open-ended question about the chosen topic |
| 2 | Follow up — dig into HOW / WHY |
| 3 | Extend to people around them or a concrete situation |
| 4 | Emotional layer — how does this make you *feel*? |
| 5 | Close with a fun hypothetical |

Prompt rules: 1–3 sentences per turn, react to the previous answer first,
no meta questions ("describe your personality"), **no contrarian phrasing**,
spoken style only (no bullets / markdown / emoji).

## 5. External APIs

| Service | Where | Purpose |
|---------|-------|---------|
| **Gemini 2.5 Flash** (`@google/genai`) | `next-question/route.ts`, `lib/voice/big-five.ts`, `lib/coaching/personaPrompt.ts` | Question generation (JSON schema output, `thinkingBudget: 0`), Big Five scoring, persona prompt generation |
| **Fish Audio** (`POST https://api.fish.audio/model`) | `finalize/route.ts` | Voice cloning from the longest recorded caption (`train_mode: fast`, private). The same Fish account powers TTS playback elsewhere. |
| **Supabase** | everywhere | Auth (JWT on every request), Postgres (tables below), Storage (`voice-captions` bucket — audio downloaded server-side for cloning) |

### Database tables touched

| Table | Usage |
|-------|-------|
| `voice_captions` | One row per spoken reply: audio URL, transcripts (plain + tagged), duration, tags, events, style signature |
| `voice_signatures` | One row per user (upsert on `creator_id`): aggregated pace/energy/tags + Big Five columns |
| `users` | `voice_id` (Fish Audio model id — null ⇒ calibration mode), `interests` (topic seeds), `display_name` |
| `creator_personas` | `base_system_prompt` written by finalize (source: `mirror_calibration`) |
| `mind_post_memories` | Top-10 memories fed into persona prompt generation |

## 6. Design Decisions & Gotchas

- **Calibration is free.** Neither endpoint charges credits — it's part of
  the onboarding experience, covered by the signup allowance.
- **Locale must be passed explicitly** (`body.locale`) from the UI. The
  backend's CJK-ratio heuristic cannot distinguish Japanese from Chinese in
  a short topic string; relying on it once caused JA users to calibrate in
  Chinese — training their voice clone on the wrong language.
- **`thinkingConfig: { thinkingBudget: 0 }` is critical** for question
  generation. Gemini 2.5 Flash's default thinking budget consumed the output
  token cap by round 3 (long history), truncating the JSON and silently
  firing the fallback question every time.
- **Fallbacks are topic-aware.** Every fallback question interpolates the
  user's topic, so even with the LLM down the conversation stays coherent.
- **Finalize degrades gracefully.** Big Five scoring, Fish cloning, and
  persona generation are each best-effort: a failure logs and continues,
  so the signature always lands. The client surfaces a "clone failed, retry
  from profile" banner when `voice_id` comes back null.
- **Guide voice vs. cloned voice.** During calibration (and for any user
  without a `voice_id`) TTS uses a fixed guide voice; the moment finalize
  returns a `voice_id`, playback switches to the user's clone.
- **Re-calibration** = `resetVoiceSignature()` (deletes the
  `voice_signatures` row, nulls `users.voice_id`) → next home-tab visit
  re-enters calibration. `POST /api/persona/regenerate` refreshes only the
  persona prompt without redoing the 5 rounds.
- **Resume support.** `fetchSavedColdStartCaptions()` pulls previously
  recorded cold-start captions so a user can resume without re-recording.
