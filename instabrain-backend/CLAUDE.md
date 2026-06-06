# CLAUDE.md — Instabrain Backend (Next.js on Vercel)

This repo is the **Next.js API Routes backend** for Instabrain. It hosts all AI/DB logic (Gemini, Hume, Fish Audio, Deepgram, Supabase) that the iOS Expo client and any future web client call into.

For full product context, language preferences, and competition rules, see the parent CLAUDE.md at `../CLAUDE.md` and the sibling `../instabrain-archive/CLAUDE.md`.

## Graphify Knowledge Graph (auto-use)

A persistent knowledge graph covering the **entire Instabrain project** (406 nodes, 435 edges, 70 communities) lives at `graphify-out/graph.json` via symlink to `../graphify-out/`. Built 2026-04-09 from `instabrain-archive/` + `instabrain-backend/` + `instabrain-ios/` combined. Token cost: ~535× cheaper than re-reading the corpus.

**Auto-use rule:** Before answering questions about API route relationships, DB schema, prompt assembly, or "what calls what" (e.g. "what does `POST /api/mind-post` depend on?", "how is memory recalled?"), query the graph FIRST. If the graph lacks the answer, fall back to Read/Grep.

### Read-only commands (safe from this folder)

- `/graphify query "question"` — BFS traversal, broad neighbor context
- `/graphify query "question" --dfs` — DFS, trace a specific call chain
- `/graphify path "NodeA" "NodeB"` — shortest path between two concepts
- `/graphify explain "NodeName"` — plain-language node + connections (e.g. `/graphify explain "gemini.ts"` reveals prompt assembly wiring)
- `open graphify-out/graph.html` — interactive browser visualization
- Read `graphify-out/GRAPH_REPORT.md` for God Nodes, Surprising Connections, Suggested Questions — skim when starting a new session

### Relevant God Nodes (likely entry points for backend work)

Top hubs the graph identified that matter for this repo:
- `POST()` (5 edges) — API route handlers
- `gemini.ts / chatWithMindPost() / generateSystemPrompt()` — LLM orchestration (`AI Backend Services` community, 24 nodes)
- `fullVADPipeline()` (6 edges) — persona → VAD → emotion tag pipeline root
- `Three-Layer Memory System` + `persona_knowledge_graph` + `pgvector` — persona KG + Memory Optimization Stack hyperedge
- `Voice Pipeline Provider Stack` community (9 nodes) — Deepgram, Fish Audio, Gemini, Hume

Surprising connection worth knowing: `POST() [stripe/checkout]` --calls--> `formatMemories() [memory/recall]` was flagged `[INFERRED]` — verify before trusting, it may be a false positive from the extraction.

### ⚠️ Do NOT run from this folder (would corrupt the parent graph)

The symlink is **bidirectional** — any write from `instabrain-backend/` overwrites the shared state.

- ❌ `/graphify --update` — would rebuild `manifest.json` with only backend files, dropping archive + ios nodes
- ❌ `/graphify` (no args) — full rebuild on subfolder only
- ❌ `/graphify add <url>` — writes to local `./raw/` instead of parent's

**To update or add:** `cd` to the parent `instabrain/` directory first, then run. After major API route additions or schema migrations, ask the founder to re-run `/graphify --update` from the parent so the graph reflects reality.
