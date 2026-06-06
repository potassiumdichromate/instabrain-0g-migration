# Mirror

> Hear a better you.
> Part of the Instabrain family of voice-first apps.

Mirror turns your voice into a coach. Speak what you're about to say — in a job interview, on a first date, during a pitch — and hear the same words spoken back to you by a cloned, confidence-tuned version of your own voice.

---

## Quick start

```bash
npm install
npm run start
```

Then scan the QR code in Expo Go (iPhone / Android).

Requires Node 18+ and Expo Go installed on your device.

---

## Repo layout

```
mirror-app/
├── app/                     Expo Router screens (2 tabs)
├── components/              UI primitives + scenario/profile components
├── constants/               Theme, scenarios, typography
├── lib/                     i18n, storage helpers
├── locales/                 zh-TW.json + en.json
├── doc/                     DESIGN_SYSTEM.md + ARCHITECTURE.md
├── experiments/             Standalone voice optimization experiments
└── record/                  Developer log (DEV_LOG_mirror.md)
```

---

## Design source of truth

- [`doc/DESIGN_SYSTEM.md`](./doc/DESIGN_SYSTEM.md) — Visual + interaction
- [`doc/ARCHITECTURE.md`](./doc/ARCHITECTURE.md) — Three-layer voice pipeline (VAD + Text Rewrite + Strategic Tag)
- [`record/DEV_LOG_mirror.md`](./record/DEV_LOG_mirror.md) — Chronological development log

---

## Status

v0.1 MVP scaffold — 2 tabs, 5 scenarios, rotating dial, i18n. Voice pipeline hookup pending. See `doc/ARCHITECTURE.md` §11.
