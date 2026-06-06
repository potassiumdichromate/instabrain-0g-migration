# App Store Connect Listing — Mirror

This file is the canonical source for everything you copy-paste into App Store Connect (and TestFlight Test Information). Update this and re-paste; never edit ASC directly without backporting here.

---

## App identity

| Field | Value | Notes |
|---|---|---|
| Bundle ID | `com.instabrain.mirror` | locked, do not change |
| SKU | `com.instabrain.mirror` | use bundle id for SKU |
| **Apple ID** | **`6764643543`** | Apple-assigned permanent app ID; future App Store URL = `https://apps.apple.com/app/id6764643543` |
| Display name (locked at creation) | `Mirror - AI Speech Coach` | shown as title in App Store |
| Primary language | English (U.S.) | |
| Localizations | Traditional Chinese (zh-Hant), Japanese (ja) | match in-app i18n |

### Display name suggestions (pick one — must be ≤30 chars, unique on App Store)

1. **Mirror — AI Speech Coach** *(recommended; 26 chars, clear category)*
2. **Mirror Voice Practice** *(21 chars, broader)*
3. **Mirror Interview AI** *(20 chars, narrower but very searchable)*
4. **Mirror.AI** *(short, brand-forward)*

Run `xcrun simctl` or check `https://apps.apple.com/search?term=Mirror+AI+Speech` before locking the choice — Apple rejects exact-match dupes.

### Subtitle (≤30 chars)

| Language | Variant A *(recommended)* | Variant B |
|---|---|---|
| en-US | `AI interview & speech coach` | `Practice in your own voice` |
| zh-Hant | `AI 面試與口語練習教練` | `用你自己的聲音練習` |
| ja | `AI面接・スピーチコーチ` | `自分の声で練習する` |

### Promotional text (≤170 chars; can change without re-review)

**en-US**
> Practice job interviews, presentations, and tough conversations with AI that hears your answer, scores it, and replays an optimized version in your own voice.

**zh-Hant**
> 用 AI 練習工作面試、簡報和重要對話。它會聽你的回答、給你評分、再用你自己的聲音播放優化後的版本。

**ja**
> 面接・プレゼン・難しい会話の練習に。AIがあなたの回答を聞いて評価し、あなた自身の声で最適化されたバージョンを再生します。

---

## Description (en-US, 4000 chars max)

```
Mirror is an AI speech coach that helps you practice job interviews, presentations, and conversations you've been avoiding — in your own voice.

How it works
1. Record your spoken answer to a question
2. Mirror transcribes, scores, and rewrites it for clarity, structure, and confidence
3. Hear the optimized version played back in your own cloned voice — so the upgrade feels reachable, not foreign

Why your own voice matters
Most coaching apps tell you what to say. Mirror shows you how it would sound coming from you. The gap between "what I said" and "what I could have said" disappears the moment you hear it.

Features
• Voice signature: build your personal voice model in 30 seconds
• Mock interview flow: behavioral, technical, case prompts (English / 中文 / 日本語)
• Side-by-side replay: your original answer next to the optimized version
• Session history: review every round, every score, every rewrite
• Privacy-first: voice files are private to your account, never used to train shared models

Use cases
• Job seekers preparing for FAANG / consulting / banking interviews
• Founders rehearsing pitches and investor calls
• Students practicing for IELTS / TOEFL speaking sections
• Anyone preparing a difficult one-on-one conversation

Privacy
Your voice samples are stored privately in your account. You can delete every byte from inside the app at any time (Studio → Account → Delete account). We don't sell data, run ads, or share your voice with anyone outside the AI providers we depend on (full details in our privacy policy).

Mirror is built by a solo founder. Every feature ships because it makes the practice better — nothing because it's growth-hackable. If you have feedback, email us; we read everything.

Languages: English, Traditional Chinese, Japanese
Requires: iOS 17+, microphone access
```

## Description (zh-Hant, 4000 chars max)

```
Mirror 是一款 AI 語音教練，幫你用「自己的聲音」練習工作面試、簡報，還有那些你一直在逃避的對話。

怎麼運作
1. 錄下你對某個問題的口語回答
2. Mirror 會轉錄、評分，並重寫成更清晰、有結構、更有自信的版本
3. 用你自己 clone 出來的聲音播放優化版本——讓「更好的自己」聽起來不遙遠

為什麼非你的聲音不可
多數面試 App 只告訴你該說什麼。Mirror 讓你親耳聽到「如果我這樣回答會是什麼感覺」。當「我剛剛說的」與「我本來可以說的」用同一個聲音呈現，差距就具體了。

功能
• 聲音簽章：30 秒建立你個人的語音模型
• 模擬面試：行為題、技術題、案例題（英 / 中 / 日 三語）
• 雙版本對比：原始回答與優化版本並排回放
• 練習歷程：每一輪、每一個評分、每一次重寫都留底
• 隱私優先：你的語音檔案私屬於你的帳號，不會被用來訓練共用模型

適合誰用
• 準備 FAANG / 顧問業 / 投資銀行面試的求職者
• 想練習 pitch、投資人對談的創業者
• 準備 IELTS / TOEFL 口說的學生
• 任何要進行困難一對一對話的人

隱私說明
你的語音樣本私存於你的帳號。你隨時可以在 App 內一鍵刪除全部資料（Studio → Account → Delete account）。我們不販售資料、不投廣告，也不會把你的聲音分享給除了我們依賴的 AI 服務商以外的任何人（完整細節見隱私政策）。

Mirror 由獨立開發者打造。每一個功能上線都是因為「真的讓練習變更好」，不是因為它「容易做成長駭客」。有任何回饋歡迎來信，我會親自讀。

支援語言：英文、繁體中文、日文
系統需求：iOS 17+、麥克風授權
```

## Description (ja, 4000 chars max)

```
Mirror は、就職面接・プレゼンテーション・避けてきた難しい会話を「自分の声で」練習できるAIスピーチコーチです。

使い方
1. 質問への回答を音声で録音する
2. Mirror が文字起こしし、採点し、より明確で構造的かつ自信のある表現に書き換える
3. クローンされたあなたの声で最適化バージョンを再生 — より良い自分の姿が手の届く距離に

なぜ「あなたの声」が重要か
多くのコーチングアプリは「何を言うべきか」を教えます。Mirror は「もしあなたが言ったらどう聞こえるか」を見せます。「自分が言ったこと」と「自分が言えたこと」の差が、初めて具体になります。

主な機能
• Voice Signature: 30秒であなた専用の音声モデルを構築
• 模擬面接フロー: 行動・技術・ケース問題（英・中・日）
• サイドバイサイド再生: 元の回答と最適化版を並べて聴き比べ
• セッション履歴: ラウンド・スコア・書き換えをすべて記録
• プライバシー第一: 音声データはあなたのアカウントに非公開保存

おすすめの使用シーン
• FAANG・コンサル・投資銀行の面接準備
• ピッチや投資家との対話を練習する起業家
• IELTS / TOEFL のスピーキング対策
• 重要な1対1の会話を控えている人

プライバシーについて
音声サンプルはあなたのアカウントに非公開で保存されます。アプリ内からいつでも全データを削除できます (Studio → Account → Delete account)。データの販売・広告掲載・第三者への音声共有は行いません (詳細はプライバシーポリシー)。

Mirror は個人開発者が作っています。「練習を本当に良くする」から機能を実装します。フィードバックはメールでどうぞ — 全部読みます。

対応言語: 英語、繁体字中国語、日本語
動作環境: iOS 17 以上、マイクへのアクセス許可
```

---

## Keywords (≤100 chars total per locale, comma-separated, no spaces after commas)

| Locale | Keywords |
|---|---|
| en-US | `interview,practice,AI coach,speech,job,career,voice,TTS,prep,communication,FAANG,IELTS` |
| zh-Hant | `面試,口說,AI教練,演講,工作,職涯,語音,練習,FAANG,雅思,簡報,自我介紹` |
| ja | `面接,スピーチ,AIコーチ,就活,IELTS,TOEFL,プレゼン,音声練習,キャリア` |

> Don't repeat words from the title/subtitle — Apple already indexes those. Don't put plural forms (Apple stems automatically).

---

## Categories

| Field | Value |
|---|---|
| Primary category | **Education** |
| Secondary category | **Productivity** |

(Alternative: Primary = Productivity, Secondary = Business — pick whichever bucket your competition is thinner in. Education is usually safer for AI tutoring.)

---

## Age rating questionnaire (typical answers for Mirror)

| Question | Answer |
|---|---|
| Cartoon or fantasy violence | None |
| Realistic violence | None |
| Sexual content / nudity | None |
| Profanity | None |
| Alcohol / tobacco / drug use | None |
| Mature/suggestive themes | None |
| Horror / fear themes | None |
| Gambling | None |
| Unrestricted web access | **No** |
| User-generated content | **Yes (your own voice recordings)** — but private to user |
| Made for kids | **No** |

→ expected rating: **17+ Infrequent/Mild** (because of UGC). If you don't want 17+, set the user-generated content answer to "Yes, but moderated" and explain in app review notes.

---

## Privacy nutrition label (App Privacy section)

You'll be asked which of these you collect, and whether they're linked to identity / used for tracking. **Mirror's answers**:

| Data type | Collected? | Linked to user? | Used for tracking? |
|---|---|---|---|
| Email | Yes | Yes | No |
| Name | Optional | Yes | No |
| Audio data (voice recordings) | Yes | Yes | No |
| User content (transcripts, generated text) | Yes | Yes | No |
| Crash data | Yes | No | No |
| Performance data | Yes | No | No |
| Diagnostic data | Yes | No | No |
| Precise location | No | — | — |
| Coarse location | No | — | — |
| Photos | No | — | — |
| Contacts | No | — | — |
| Health & fitness | No | — | — |
| Financial info | No | — | — |
| Search history | No | — | — |
| Browsing history | No | — | — |
| Device ID | No | — | — |
| Advertising data | No | — | — |

Purposes for the data we collect: **App functionality**, **Analytics** (only crash/performance/diagnostics), **Personalization** (your voice clone for your own use). **Not** for third-party advertising.

---

## App Privacy "Tracking" question

> Does this app or any third-party SDKs in this app track users (link user data to data from other companies' apps/sites for ad/analytics purposes)?

**Answer: No** — Mirror does not use any tracking SDKs. It does not need ATT prompt.

---

## Screenshots checklist (5 sizes Apple wants)

| Required size | Device | How to capture |
|---|---|---|
| 6.7" iPhone | iPhone 15 Pro Max | Run app on simulator → Cmd+S → save PNG |
| 6.5" iPhone | iPhone 11 Pro Max / 14 Plus | same |
| 5.5" iPhone | iPhone 8 Plus | same (Apple still wants this) |
| 12.9" iPad Pro | iPad Pro 12.9" | only if your app supports tablet (currently `supportsTablet: false`, so SKIP) |
| 11" iPad Pro | (skip) | |

Five screenshots per device, suggested:
1. Hero: home screen with avatars / starting prompt
2. Voice Signature calibration screen
3. Live interview round (mid-recording)
4. Optimized reply playback (your voice waveform + transcript)
5. Session history with scores

---

## What's New (v1.0 first release)

```
Mirror's first public release.

• Practice spoken interview, presentation, and conversation answers
• AI scores your delivery and rewrites for clarity + confidence
• Hear the optimized version replayed in your own cloned voice
• Session history with side-by-side comparisons
• English, 繁體中文, 日本語

Made by a solo founder. Email feedback goes to the same person who built it.
```

---

## URLs (live)

| Field | Value | Status |
|---|---|---|
| Marketing URL | *(empty — optional)* | not used |
| **Support URL** | `https://rick-ray-wldd.github.io/mirror-legal/support` | ✅ live |
| **Privacy Policy URL** | `https://rick-ray-wldd.github.io/mirror-legal/privacy` | ✅ live |

Hosted at https://github.com/rick-ray-wldd/mirror-legal (separate public repo).
First build verified 2026-04-30: all 6 URL variants (`/`, `/privacy`, `/privacy.html`, `/privacy.md`, `/support`, `/support.html`) return HTTP 200.

---

## TestFlight Test Information (External Testing > Beta App Review)

This is **separate from App Store description**. Apple's beta reviewers + your testers see this.

> ⚠️ **ASC text fields reject** characters like `<`, `>`, em-dashes `—`, en-dashes `–`, arrows `←` `→`, bullet `•`, tilde `~`, and curly quotes. The blocks below are **ASCII-safe** — paste verbatim. Do not "improve" the formatting.

### Beta App Description (en-US, ≤4000 chars) — ASCII-clean

```
Mirror is an AI speech coach that helps you practice spoken interviews, presentations, and difficult conversations in your own cloned voice. Record an answer; the app transcribes it, scores it with an LLM, and replays an optimized version played back in YOUR voice -- so the upgrade feels reachable, not foreign.

This is a closed external beta. We are stress-testing:
- Voice signature setup quality
- Mock interview flow across behavioral, technical, and case prompts
- AI feedback quality in English, Traditional Chinese, and Japanese
- TTS latency and voice fidelity on real devices

Built by a solo founder. Every email gets read.

Privacy: voice files are private to your account, never used to train shared models. Account deletion is in-app at Studio > Account > Delete account.
```

### Beta App Description (zh-Hant, ≤4000 chars) — ASCII-clean

```
Mirror 是一款 AI 語音教練，幫你用「自己 clone 出來的聲音」練習工作面試、簡報、難開口的對話。錄一段回答，App 會轉錄、用 LLM 評分，再把優化版本「用你自己的聲音」播給你聽，讓「更好的自己」聽起來真的可達成。

這是封閉式公測階段，我們正在壓力測試：
- 聲音簽章建立的品質
- 行為題、技術題、案例題的模擬面試流程
- 英文、繁體中文、日文 三語言的 AI 回饋品質
- 真機上 TTS latency 與聲音擬真度

由獨立開發者打造。每一封來信我都會親自讀。

隱私：你的語音檔案私屬於你的帳號，不會用於訓練共用模型。帳號刪除入口在 App 內：Studio > Account > Delete account。
```

### What to Test (en-US, ≤4000 chars) — ASCII-clean

```
Thanks for testing Mirror! Please walk through these flows and let me know what breaks or feels wrong.

PRIORITY (please test these first):
1. Sign up and microphone permission (should prompt only on first record action).
2. Voice Signature calibration: Studio > Voice Signature > Calibrate. Read 3 to 4 prompts in a quiet room. Note: how natural does the cloned playback sound?
3. Mock interview round: Home tab > tap any avatar > record a 10 to 15 second answer to the prompt. Wait about 5 seconds. Listen to the optimized playback in your voice.
4. Switch language (Studio > Language: English, Traditional Chinese, Japanese). Re-run the interview round in the new language.

ALSO TRY:
- Session History (Studio > Session History): can you find your previous rounds?
- Account deletion (Studio > Account > Delete account): try it on a throwaway account; you should be signed out and unable to log back in.

KNOWN LIMITS (don't report these as bugs):
- First response per session takes 5 to 10 seconds (LLM cold start).
- Voice clone quality depends on calibration audio (background noise hurts it).
- Some interview prompts are still being refined; weird ones welcome to be flagged.

REPORTING BUGS:
Use TestFlight's built-in feedback (screenshot a frozen screen, write 1 to 2 lines). Or email me directly: allcare.rickray@gmail.com (subject: Mirror beta).

Thank you for the time!
```

### What to Test (zh-Hant, ≤4000 chars) — ASCII-clean

```
感謝參與 Mirror 公測！麻煩你跑下面這些流程，遇到任何卡住或覺得怪的地方告訴我。

優先測試（請先跑這幾項）：
1. 註冊與麥克風權限（應該只有在你第一次按錄音時才會跳）
2. Voice Signature 校準：Studio > Voice Signature > Calibrate。在安靜的房間讀 3 至 4 個提示。請告訴我：clone 出來的聲音聽起來自然嗎？
3. 模擬面試一輪：首頁 > 點任一頭像 > 錄 10 至 15 秒回答 > 等 5 秒 > 聽用「你自己的聲音」播的優化版本
4. 切換語言（Studio > Language: 英文、繁體中文、日文），用新語言再跑一次面試

也歡迎試：
- 練習歷程（Studio > Session History）：能找到你之前的回合嗎？
- 帳號刪除（Studio > Account > Delete account）：拿一個測試帳號試刪，應該會自動登出且無法再登入

已知限制（這些不用回報為 bug）：
- 每個 session 第一次回應要等 5 至 10 秒（LLM 冷啟動）
- 聲音 clone 品質受校準音訊影響（背景噪音會降低）
- 部分面試提示還在優化中，怪怪的提示歡迎標記

回報 Bug：
用 TestFlight 內建回饋（截圖加 1 至 2 行說明）。或直接 email：allcare.rickray@gmail.com（主旨「Mirror beta」）

謝謝你撥空！
```

### Feedback Email
`allcare.rickray@gmail.com`

### Marketing URL (optional, can leave blank for beta)
*(empty)*

### Privacy Policy URL (same as App Store)
`https://rick-ray-wldd.github.io/mirror-legal/privacy`

### License Agreement
*Use Apple's standard EULA (default).*

---

## Build version policy

- `version` (CFBundleShortVersionString) — semver: `1.0.0`, `1.0.1`, ...
  - Bump on App Store submission
  - Bump on TestFlight when functional change is meaningful
- `buildNumber` (CFBundleVersion) — monotonic integer: `1`, `2`, ...
  - Bumped automatically by EAS (`autoIncrement: true` in eas.json production profile)
  - Each TestFlight upload gets a new buildNumber

Current: `1.0.0 (1)`. Next TestFlight push: `1.0.0 (2)`.
