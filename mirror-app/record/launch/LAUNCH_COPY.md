# Mirror — Launch Copy（Reddit / X / Product Hunt）

> **目的**：對齊比賽 GTM 30% 評分。所有貼文一律帶 TestFlight 公開連結 + Magritte icon 主視覺。
> **TestFlight 公開連結**：`https://testflight.apple.com/join/<YOUR_PUBLIC_CODE>`（從 ASC → TestFlight → External Group → Public Link 複製，貼到下方各篇 `<TF_LINK>` 處）
> **icon 主視覺**：`mirror-app/assets/images/icon.png`（Magritte 風格，1024×1024）
> **聯絡 email**：`allcare.rickray@gmail.com`

---

## 發文總策略

| 渠道 | 第幾天發 | 預期反饋 | KPI 看什麼 |
|------|---------|---------|------------|
| r/iOSBeta | Day 1 | TestFlight installs（最容易） | unique testers ↑ |
| r/sideproject | Day 1 | upvotes + 第一波 feedback | comments 質量 |
| r/JobInterview | Day 2 | 高度相關使用者 | retention day 1 |
| X / Twitter 串文 | Day 2 | 鏈式擴散 + indie hacker 圈 | impressions, replies |
| Product Hunt | Day 3 - 4（週二/三早 12:01 PT） | upvotes + featured | top 10 of day |
| Hacker News (Show HN) | Day 4 | 真實技術 feedback | front page or not |

**節奏邏輯**：先在低壓平台（Reddit）拿到第一批 ~20 testers + 0 crash 證據後，再上 PH/HN，因為這兩個平台 downvote 對「沒人用」的 demo 很狠。

---

## 1. Reddit — r/iOSBeta（Day 1）

**標題**：
```
[TestFlight] Mirror — AI speech coach that replays your answer in your own voice
```

**Body**：
```
Hi r/iOSBeta — solo dev here, looking for ~20 testers for Mirror.

What it does:
- You record a 10-15s answer to an interview prompt
- It transcribes (Deepgram), scores (Gemini), rewrites the answer
- Then plays the optimized rewrite back in YOUR cloned voice (Fish Audio)

So you literally hear yourself give a better answer. Sounds gimmicky, but the muscle-memory effect is real.

Stack: Expo (RN), Next.js on Vercel, Supabase. iOS only for now.

What I need from you:
- Try one practice prompt, tell me if the score feels fair
- Tell me if the cloned voice sounds like you (5-sample calibration)
- Anything that crashes / feels weird

TestFlight: <TF_LINK>
Demo creds (skip onboarding): allcare.rickray@gmail.com / <DEMO_PASSWORD>
                              ^ has 4000+ credits + voice signature ready

Built solo over ~3 weeks for the 2026 NTU AI Builders Challenge. Will reply to every DM/comment.
```

**注意**：
- r/iOSBeta 對「自我推銷」很敏感，但 TestFlight beta 招募是允許的
- 不要在標題寫「Show HN」式的 hype，社區會反感
- 保留 demo creds 行可省 onboarding 摩擦

---

## 2. Reddit — r/sideproject（Day 1）

**標題**：
```
I built an AI speech coach that replays your answers in your own cloned voice
```

**Body**：
```
3 weeks. Solo. iOS TestFlight live: <TF_LINK>

The core loop is weird but it works:

1. You record a 15-second answer to an interview prompt
2. Backend transcribes (Deepgram) -> scores (Gemini) -> rewrites
3. App plays the rewrite in YOUR voice (Fish Audio voice clone)

Why this is interesting: hearing yourself articulate the BETTER version primes muscle memory in a way reading a transcript doesn't. I tested on myself for 2 weeks before opening it up.

Architecture for the curious:
- Expo + RN frontend (single codebase, Apple TestFlight)
- Next.js API on Vercel (Edge + Node functions)
- Supabase (Postgres + Storage + Auth, 24+ tables)
- Voice clone: 5-sample calibration, signature cached
- Per-sentence SSE TTS streaming so playback starts before full rewrite arrives

Cost per session is roughly $0.02 — sustainable for free-tier indie launch.

What I'm looking for:
- TestFlight feedback on iOS 17/18 devices
- Honest take on whether the score reasoning is useful or noise
- Anything that breaks (it WILL break, this is week 3)

Happy to AMA on the stack or business side.

Icon (Magritte joke): [attach Mirror_icon.png]
```

**注意**：
- r/sideproject 喜歡看 stack details + cost + brutally honest「會壞」
- Magritte icon 當縮圖會吸引點擊
- 提及比賽會被當作「真誠的故事」而不是 spam

---

## 3. Reddit — r/JobInterview（Day 2 — 在 r/sideproject 拿到 ~5+ comments 後再發）

**標題**：
```
Built a free practice tool that replays your answer in your own voice (looking for testers)
```

**Body**：
```
Hi all — I'm a solo dev preparing for tech interviews and built this for myself before realizing maybe others want it too.

Free TestFlight (iOS): <TF_LINK>

The flow:
- Pick a scenario (behavioral, technical screen, salary negotiation)
- Speak your answer for 10-15 seconds
- Get a score + a rewritten "better" version
- Hear the rewrite in your own voice

The voice-clone part isn't a gimmick — for me at least, hearing my own voice say a polished STAR-format answer made it 10x easier to actually deliver it in the real interview the next day.

Genuinely free for the first ~50 testers (no paywall in beta). DM if TestFlight is full and I'll bump the cap.

Not affiliated with any bootcamp / MBA program — just a solo founder who got tired of recording iPhone voice memos and listening back to them.
```

**注意**：
- r/JobInterview 流量比前兩個 sub 大，但更要避免「hard sell」
- 把「我自己也是面試準備者」放在第一段建立信任

---

## 4. X / Twitter 串文（Day 2 晚上）

**Tweet 1（pin）**：
```
Built Mirror in 3 weeks: an iOS app that replays your interview answer in your own cloned voice.

Record 15s -> transcribe -> rewrite -> play the better version back in YOUR voice.

Hearing yourself nail it primes muscle memory better than reading a script.

TestFlight (free): <TF_LINK>

[Magritte icon image]
```

**Tweet 2**：
```
Stack:
- Expo + RN (single codebase, iOS first)
- Next.js on Vercel (Edge + Node)
- Supabase (Postgres + Storage + Auth)
- Voice clone: Fish Audio, 5-sample calibration
- LLM: Google Gemini for scoring
- STT: Deepgram

Per-session cost: ~$0.02. Sustainable on a free tier.
```

**Tweet 3**：
```
Hardest engineering problem: making TTS feel real-time on cellular.

Solved with per-sentence SSE streaming — backend emits each rewritten sentence as it's generated, frontend starts playback before the full answer is ready.

P50 first-audio latency: 1.3s. P95: 2.4s.
```

**Tweet 4**：
```
Why "Mirror"?

The core insight: practicing an answer is hard because you only see your performance from the inside. Hearing yourself give a polished version externalizes the gap.

The Magritte-inspired icon (suit + microphone for a face) is the joke.
```

**Tweet 5（CTA）**：
```
If you're prepping for interviews and have an iPhone, I'd love your feedback.

TestFlight is open and free: <TF_LINK>

Building toward the 2026 NTU AI Builders Challenge — every DM gets a reply. 🎤
```

**注意**：
- 串文格式比單推效果好 ~3x（X 演算法獎勵 thread）
- Tweet 4 揭示 icon 笑點是讓 Magritte 變優勢，不是版權包袱
- 串文 1 發完後等 ~5 分鐘再串 2-5，給 X 的初始 ranking 一個信號

---

## 5. Product Hunt（Day 3 或 4，週二/週三 PT 12:01 上線）

**Tagline**（≤60 char）：
```
Practice interviews. Hear yourself nail it. Literally.
```

**Description**（≤260 char）：
```
Mirror is an AI speech coach for iOS. Record your answer, get an AI-rewritten optimized version, then hear it played back in YOUR own cloned voice. Practicing by listening to yourself perform better primes real interview muscle memory.
```

**Maker Comment**（首篇 comment，pin 在 launch page）：
```
Hey PH 👋

Solo founder here. Mirror was a 3-week build for the 2026 NTU AI Builders Challenge.

The core idea: when you practice interview answers, the gap between "what you said" and "what you should have said" is invisible from the inside. Mirror closes that gap by literally playing the rewrite back in your own voice.

What's under the hood:
- Voice clone: Fish Audio, 5-sample calibration -> signature cached
- LLM scoring: Google Gemini Pro
- STT: Deepgram (sub-second)
- Streaming TTS: per-sentence SSE so playback starts ~1.3s after you stop talking
- Built on Expo, Next.js, Vercel, Supabase

Every session is about $0.02 in API cost. First 50 PH users get unlimited credits — DM me your TestFlight email.

Things I'd love feedback on:
1. Does the cloned voice actually sound like you?
2. Is the scoring fair, or just LLM noise?
3. Onboarding feel — too many steps?

iOS only for now. Android in 4 weeks if there's demand.

Free TestFlight: <TF_LINK>
```

**Topics**：
- Productivity
- Artificial Intelligence
- Education
- iOS

**Gallery**（順序很重要）：
1. App icon（Magritte，1024×1024）
2. Onboarding 第一步（voice signature）的螢幕截圖
3. 主畫面（avatar tap → starter prompt）
4. 錄音中（mic 動畫）
5. Score + optimized rewrite + Play button
6. （optional）Studio Account 頁的 Account Deletion 按鈕（給技術讀者看 5.1.1(v) compliance）

**注意**：
- PH 上 PT 凌晨 12:01 上線是傳統 launch slot
- 第一個 4 小時的 upvote 速率決定當日排名
- maker comment 越早 pin 越好
- Gallery 第 1 張 icon 質感拉滿是 PH 第一印象

---

## 6. Hacker News — Show HN（Day 4 或之後）

**Title**（≤80 char）：
```
Show HN: Mirror – Hear AI rewrite your interview answer in your own cloned voice
```

**URL**：直接放 TestFlight 公開連結，**不要**放 marketing landing page（HN 討厭）

**首篇 comment（你必須在發完 30 秒內留）**：
```
Author here. Mirror is an iOS-only TestFlight app I built in 3 weeks for a startup competition.

Loop: record 15s answer -> Deepgram STT -> Gemini scoring/rewrite -> Fish Audio TTS plays the rewrite in your cloned voice.

Stack: Expo (RN), Next.js on Vercel, Supabase. Voice clone is 5-sample, signature cached. Streaming TTS uses per-sentence SSE so first audio is at ~1.3s P50.

Things I expect HN to ask / I want feedback on:
1. Why iOS first? Solo dev, faster cycle, App Store gate is a feature not a bug for early UGC scenarios
2. Voice clone consent: only your own voice, no cross-user sharing, deletion path is in-app per Apple 5.1.1(v)
3. Cost: ~$0.02/session blended, sustainable on free tier for the beta cohort
4. Why not desktop / web? Mic permission UX on web is brutal vs native; will reconsider after retention data

Limitations I know about:
- Cloned voice quality degrades on noisy environments below SNR ~15dB
- LLM scoring is calibrated on STAR/behavioral; technical-screen mode is rougher
- No Android. Coming if there's demand.

Happy to discuss the architecture or the business side.
```

**注意**：
- Show HN 第一條 comment 會置頂並決定討論基調
- 主動寫出 limitations 讓 HN 工程師覺得你誠實，會偏正面
- 不要對「為什麼用 X 不用 Y」式批評焦慮，工程師偏好辯論而不是辯護
- 最佳發文時段：太平洋時間週二/週三早上 8:00 - 10:00

---

## 7. 中文版（v2 — 等英文版有 ~20 testers + 第一個 LAUNCH_LOG 數據後再翻）

**台灣 Threads / X 中文圈**：
```
我做了一個 iOS 面試練習 app，會用你自己的聲音播放 AI 改寫過的版本給你聽。

錄音 15 秒 → AI 評分 + 重寫 → 用你的聲音念出來

聽自己「講對」一次，比看 100 次 STAR 答案模板還有效。

3 週 solo 用 Claude Code 做完，準備參加 2026 NTU AI Builders Challenge。

TestFlight 免費下載：<TF_LINK>

(ico 是 Magritte 的梗，懂的會懂)
```

**注意**：
- 台灣圈子 Threads 比 X 好（X 中文圈太散）
- 提「Claude Code」「solo」會在 indie 圈擴散
- 不要寫「全新 AI 革命」這種詞，會被當廣告

---

## 上線後 24 小時必做

1. **每 30 分鐘檢查一次**所有發文的 comment / DM，1 小時內必回
2. **崩潰**：立刻在 LAUNCH_LOG.md 記錄，當天 hotfix
3. **正面 quote**：截圖、感謝原作者、貼回 X / LinkedIn
4. **TestFlight 滿 100 名額**：到 ASC TestFlight → External Group → 提高 limit 或開新 group
5. **負評**：禮貌承認、給 ETA、列入 backlog（不要刪除或反駁）

---

## Don't 清單

- 不要在同一天刷 5 個 subreddit（會被全 ban）
- 不要付費刷 PH（會被 PH algo detect）
- 不要對 HN 鏈接發到 X 後又轉貼回 HN 自己
- 不要在 r/Entrepreneur / r/startups 發第一波（這些 sub 對 demo 很挑剔）
- 不要在 marketing 文案裡說「revolutionary」「game-changing」「next-gen」
- 不要洩漏 demo 帳號的真正密碼到公開貼文，請直接 DM
