# Instabrain + Mirror App — 0G Web3 Migration

Full codebase analysis and Web3 migration plan for integrating the Instabrain + Mirror App AI voice companion into the 0G ecosystem.

## Repos

- **`instabrain-backend/`** — Next.js 16 API (Vercel serverless). All AI/DB logic: Gemini, Fish Audio, Hume AI, Supabase, Stripe.
- **`mirror-app/`** — React Native / Expo 54 mobile app. Voice recording, Skia avatar, interview coaching, multilingual (EN/zh-TW/JA).

## Analysis Documents

| File | Contents |
|---|---|
| `analyse.md` | Full tech stack breakdown, architecture diagrams, all integrations, data flow, auth system, AI/ML components, gaps |
| `0g-infra.md` | Complete 0G infrastructure reference — Chain, Storage, Compute, DA, iNFT, Agentic ID, SDK examples, mainnet endpoints |
| `migration.md` | Feature-by-feature migration plan, Privy auth integration, architecture redesign, 0G enhancements, implementation roadmap, pitch talking points |
| `CLAUDE.md` | Master memory file — project overview, full stack, 0G integration map, env vars, SDK packages, all reference URLs, glossary |

## Target Stack

- **Auth:** Privy (embedded wallets, Web2 UX)
- **Storage:** 0G Storage (voice audio, memories, personas — ECIES encrypted)
- **Compute:** 0G Compute Router (verifiable AI inference, TEE-attested)
- **Identity:** ERC-7857 iNFT on 0G Chain (persona ownership + marketplace)
- **Chain:** 0G Mainnet (Chain ID: 16661)

## Quick Links

- 0G Docs: https://docs.0g.ai
- 0G Compute Dashboard: https://pc.0g.ai
- 0G Chain Explorer: https://chainscan.0g.ai
- iNFT Standard (ERC-7857): https://docs.0g.ai/developer-hub/building-on-0g/inft/erc7857
