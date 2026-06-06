# Reviewer Notes — Mirror

This is what you paste into:
- **TestFlight → Test Information → Beta App Review → Notes** (for first external testing review)
- **App Store Connect → App Information → App Review → Notes** (for first App Store submission)

Apple reviewers spend **~10 minutes** on a first-pass review. Make their job easy: tell them exactly what to do, what to look for, and how to access gated features. Reviews fail because reviewers got lost, not because apps are bad.

---

## TL;DR for the reviewer (paste this section verbatim — ASCII-clean, ASC-safe)

> WARNING: ASC's text fields reject characters like `<`, `>`, em-dashes `—`, en-dashes `–`, arrows `←` `→`, and bullet `•`. The block below uses ONLY plain ASCII punctuation. Do not "improve" the formatting before pasting.

```
Mirror is an AI speech coach. Users record a spoken answer to an interview or practice prompt; the app transcribes it, scores it with an LLM, and replays an optimized version in the user's own cloned voice.

The app requires:
- Microphone permission (NSMicrophoneUsageDescription is set; prompted on first record action)
- Internet connectivity (all AI inference is server-side, hosted on Vercel)

DEMO ACCOUNT:
The Sign-In Information field above contains a fully equipped account with a voice signature, 4000+ credits, and existing interview history. Please use those credentials.

WALKTHROUGH (5 minutes):
1. Sign in with the credentials in the Sign-In Information field.
2. Tap any avatar on the Home tab. A starter prompt will load.
3. Tap the microphone button. Allow microphone access when iOS prompts.
4. Speak for 10 to 15 seconds. Tap stop.
5. Wait about 5 seconds. The app shows your transcript, a score, an optimized rewrite, and a "Play optimized" button. Tap it to hear the rewrite in your own voice.
6. Optional: explore the Studio tab > Voice Signature, Session History, Account.

ACCOUNT DELETION (Apple Guideline 5.1.1(v)):
Studio (Settings) tab > Account > Delete account > confirm dialog. The deletion flow is functional and tested.

IMPORTANT: Please do NOT actually execute the deletion. The demo account is the developer's primary account with real data. Please verify the UI surfaces (button is reachable, confirm dialog appears, destructive language is clear) only. Thank you.

EXPORT COMPLIANCE:
Mirror uses only HTTPS / TLS (standard, exempt). app.json declares ios.config.usesNonExemptEncryption = false. No proprietary cryptography.

THIRD-PARTY DATA PROCESSORS (declared in privacy policy):
- Supabase (database, storage, auth)
- Vercel (backend hosting)
- Deepgram (speech-to-text)
- Fish Audio (voice cloning and TTS)
- Google Gemini (LLM)
- Hume AI (voice expression analysis)

CONTENT MODERATION:
All UGC is users' own voice and text and is private to their account by default. There is no public feed, no UGC sharing, no comments from other users in this build.

CONTACT IF SOMETHING BREAKS DURING REVIEW:
allcare.rickray@gmail.com -- I will respond within a few hours.

Thank you for the review!
```

### Developer-only setup checklist (NOT for paste; remove before any review submission)

These notes are for you (Rick), not Apple. Do all of these BEFORE submitting:

1. Create or confirm the demo account exists with: voice signature set up, 50+ credits, ran through onboarding once.
2. Put the demo email + password into App Store Connect "Sign-In Information" field (NOT in the Notes block above).
3. Update the credit count number in the Notes block above if it has changed materially.
4. If you switched the demo from a personal account to a dedicated reviewer account, also remove the "developer's primary account" warning paragraph.

---

## Common rejection causes for apps like Mirror, and how this build avoids them

| Guideline | Risk | Mitigation in current build |
|---|---|---|
| 2.1 — Information Needed | Reviewer can't sign in | Demo account + walkthrough above |
| 2.5.1 — Software Requirements | Crashes on first launch | TypeScript clean, iOS bundle export passes; tested on iPhone 13 + iPhone 15 |
| 4.0 — Design / Minimum Functionality | "It's just a chatbot" | Voice cloning + your-voice-replay is a real differentiator; describe in reviewer notes |
| 5.1.1(i) — Privacy Policy | No policy URL | URL added in App Information |
| 5.1.1(v) — Account Deletion | Hidden / impossible to delete | Surfaced under Studio → Account → Delete account; tested |
| 5.1.2 — Data Use & Sharing | Voice not declared | Privacy Nutrition Label declares Audio + User Content collection |
| 5.1.5 — Location & Health Data | (n/a) | Mirror collects neither |

---

## What if Apple still rejects?

Most first-time rejections we'd expect for Mirror:

1. **"We could not log in with the credentials you provided."** → reviewer typo, or the account got deleted by an aggressive cleanup cron. **Fix**: re-create the demo account, reply with screenshots of the working sign-in.

2. **"Your privacy policy doesn't address voice data specifically."** → unlikely with current PRIVACY_POLICY.md, but if so, point Apple to the table in Section 1 ("Voice recordings ... Supabase Storage, private bucket scoped to your user ID").

3. **"Account deletion was not accessible."** → screen-record the path Studio → Account → Delete, attach to the resolution.

4. **"App requires microphone access without a clear purpose statement."** → app.json has `NSMicrophoneUsageDescription`. If Apple wants more explicit wording, change to: `"Mirror records your voice only when you tap a record button so it can transcribe, score, and replay an optimized version of your answer in your own voice."`

Each rejection cycle is ~24h. Two cycles is normal. Three+ means something structural — call me.

---

## How to publish PRIVACY_POLICY.md and SUPPORT.md as public URLs

Apple needs **public URLs**, not file links. Cheapest, fastest: GitHub Pages.

```bash
# 1. Create a fresh public repo for the policy + support page
mkdir -p ~/Documents/mirror-legal && cd ~/Documents/mirror-legal
git init
cp /Users/rick_sanchez/Documents/NTU/NTUCS_AI/2026_Summer_Programs/2026NTUAI_Builders_Challenge/instabrain/mirror-app/record/app-store/PRIVACY_POLICY.md privacy.md
cp /Users/rick_sanchez/Documents/NTU/NTUCS_AI/2026_Summer_Programs/2026NTUAI_Builders_Challenge/instabrain/mirror-app/record/app-store/SUPPORT.md support.md
echo "# Mirror legal" > README.md
git add . && git commit -m "Mirror privacy policy + support page"

# 2. Create the repo on GitHub
gh repo create mirror-legal --public --source=. --push

# 3. Enable GitHub Pages (one of these)
# Option A: gh CLI
gh api -X POST repos/rick-ray-wldd/mirror-legal/pages -f source[branch]=main -f source[path]=/
# Option B: Settings → Pages → Source: main / (root) → Save

# 4. Wait ~1 minute, then your URLs are:
# https://rick-ray-wldd.github.io/mirror-legal/privacy   (will render privacy.md)
# https://rick-ray-wldd.github.io/mirror-legal/support
```

If you want prettier rendering (CSS, navigation), drop in a Jekyll theme — but plain markdown rendered by GitHub Pages is enough for App Review.
