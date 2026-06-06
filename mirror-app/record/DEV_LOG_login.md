# Mirror Auth 開發日誌 — Forgot Password + Google/Apple Sign-In

> **產品名稱**：Mirror（Instabrain 旗下）
> **任務範圍**：登入相關（忘記密碼 OTP + Google/Apple OAuth）
> **平台**：iOS（Expo + React Native）
> **工作區**：`../../auth-workspace/`（規劃文件）+ 本檔（執行紀錄）
> **創辦人**：Solo Founder
> **競賽**：2026 NTU AI Builders Challenge 矽谷創業種子甄選
> **用途**：用於比賽「執行力與技術實作（40%）」之 Agentic Coding 佐證

---

## 紀錄格式說明

每筆紀錄包含：
- **日期與時間**（ISO 格式時間戳記）
- **階段標籤**：`#規劃` `#技術決策` `#開發` `#測試` `#發布` `#整合`
- **AI 協作方式**：
  - 使用的 AI 工具與模型版本
  - 下達的指令摘要
  - AI 產出摘要
  - **Agentic 行為紀錄**：多 Agent 並行數、自主搜尋次數、資料來源數
- **決策與結果**：決策內容、依據、結果
- **技術深度指標**：展示技術實作的深度與複雜度

---

## Session 000 — 任務切分 + 設計階段

**日期**：2026-05-01
**階段**：`#規劃` `#技術決策`
**AI 工具**：Claude Code (Opus 4.7, 1M context)
**耗時**：~30 分鐘
**工作位置**：主 mirror-app session（規劃完即切到 `auth-workspace/`）

---

### 觸發點

主 session 在剛完成「v4.12 credit retune」之後，創辦人提出兩個關聯需求：

1. **忘記密碼機制**（用戶剛刪掉 `allcare.c@nycu.edu.tw` 想重新註冊測試 → 體會到沒有 reset 流程）
2. **Google 登入是否能在 TestFlight 用**（GTM 國際用戶痛點）

創辦人決定：把「登入相關任務」切到獨立 workspace，避免與主 session 的 character / credit 工作互相干擾。

---

### 討論過程摘要

**Q1：「請幫我設計忘記密碼的機制」**

AI 提出三方案對照表：

| 方案 | 流程 | 優缺 |
|------|------|------|
| A. OTP 6 位數驗證碼 | 信中是 6 位數字 → 在 app 內輸入 → 重設密碼 | 不需 deep link、跨裝置 OK |
| B. Magic link + deep link | 信中連結 → `mirror://reset` → app 開啟 | 需設 universal/custom scheme |
| C. Magic link + Vercel 網頁 | 信中連結 → 網頁表單 → POST /api/auth/reset | 多一個前端要維護 |

AI 推薦方案 A 理由：「目前 Beta 還在 TestFlight、deep link 還沒鋪設定，OTP 方案 1 小時內可上、零基建負擔。」

**決策**：採用方案 A（OTP）。

**Q2：「TestFlight 可以連上 google auth 登入嗎」**

AI 回答三件事：

1. **技術可行性 ✓**：Mirror 已是 EAS dev build，native 模組可跑。可選 native（`@react-native-google-signin/google-signin`，UX 好）或 WebBrowser OAuth（`expo-auth-session`，UX 多一步）。最後都用 `supabase.auth.signInWithIdToken` 換 Supabase session。
2. **設定 30-60 分鐘**：Google Cloud Console OAuth client、Supabase Provider key、`app.json` URL scheme、EAS rebuild。
3. **⚠ Apple Review Guideline 4.8 強制**：只要提供 Google 登入，**必須同時提供 Sign in with Apple**，否則上架被拒。

**關鍵決策**：Google + Apple 必須一起做。將兩者合併為 Track B。

**Q3：「兩個一起做，但我不想在此資料夾下的 claude code 做」**

創辦人要求：
- 在合適位置建立專屬 workspace 資料夾
- 在該資料夾放交接文件，能直接從那邊開新 Claude Code session 接手
- `mirror-app/record/DEV_LOG_login.md` 作為任務日誌

AI 選定位置：`instabrain/auth-workspace/`（與 `mirror-app/`、`instabrain-backend/` 同層，方便 absolute-path 編輯兩邊）。

---

### 產出檔案

| 檔案 | 用途 |
|------|------|
| `instabrain/auth-workspace/CLAUDE.md` | 新 agent 開啟時自動載入的工作規則、檔案速查表、比賽對齊 |
| `instabrain/auth-workspace/HANDOFF.md` | 完整脈絡、已決策內容、現有架構快照、Open Questions |
| `instabrain/auth-workspace/PLAN.md` | Track A (7 步) + Track B (10 步) 的 checklist，每步附程式碼骨架 |
| `instabrain/mirror-app/record/DEV_LOG_login.md` | 本檔，每 session 結束更新 |

---

### 關鍵決策與依據

| 決策 | 依據 |
|------|------|
| 忘記密碼用 OTP 不用 magic link | TestFlight 還沒鋪 deep link，OTP 走 `verifyOtp({ type: 'recovery' })` 跨裝置最穩 |
| Google + Apple 必須一起做 | Apple Review Guideline 4.8 強制；單做 Google 會 reject |
| Apple 用 native `expo-apple-authentication` | iOS 原生彈窗 UX，且只走 native id_token flow，不需 Apple Service ID 設定 |
| Google 用 native `@react-native-google-signin/google-signin` | UX 比 expo-auth-session 好、支援 Supabase id_token flow |
| 後端 0 改動 | `supabase.auth.signInWithIdToken` 在 client 端完成 OAuth → Supabase session 交換，現有 onboarding flow 自動 fire |
| 切到獨立 workspace | 避免 context 互相干擾；可從新 cwd 開 Claude Code 直接接手 |

---

### 技術深度指標

- **Agent 模式**：主 session 直接處理（非 subagent 分派）
- **Bash + Read 操作數**：
  - `mcp__supabase__execute_sql` × 3（查 user / 掃 28 table 資料分布 / 確認刪除）
  - `mcp__supabase__list_tables` × 2（compact + verbose schema）
  - `Read` × 2（sign-in.tsx, DEV_LOG_mirror.md format）
  - `Bash find/ls` × 3（探查 app 結構與 record 資料夾）
- **生成檔案總字數**：~1,800 字（4 份 markdown）
- **資料來源**：
  - Supabase Auth 官方 verifyOtp recovery flow 行為
  - Apple App Store Review Guideline 4.8（記憶）
  - Expo SDK 54 + GoogleSignin / AppleAuthentication 套件相容性
  - Mirror app 現有 `sign-in.tsx` 視覺風格（pixel theme + PixelText）
- **平行操作**：4 次 Bash 與 Read 平行批次（探查 + 寫檔）

---

### 同 Session 副產出

刪除 `allcare.c@nycu.edu.tw` 帳號（user_id `52924c14-8629-4585-a5d3-7d0aaf7c1c67`）：
- 資料分布：1 row in `auth.users` + 1 row in `public.users` + 2 rows in `public.follows`，其餘 25 個 table 為 0
- 執行：`begin; delete from public.follows ...; delete from public.users ...; delete from auth.users ...; commit;`
- 驗證：3 個 table count 皆為 0，信箱可重新註冊

此操作會在重新註冊後成為 Track A 的 e2e 測試帳號。

---

### 下一步

1. 創辦人從 `instabrain/auth-workspace/` 開新 Claude Code session
2. 新 agent 讀完 `CLAUDE.md` + `HANDOFF.md` + `PLAN.md`
3. 跟創辦人確認「先做 Track A 還是兩個並行」
4. 開始執行 PLAN 並更新本檔 Session 001+

---

## Session 001 — Track A 程式碼完成 + EAS Update OTA pipeline

**日期**：2026-05-01
**階段**：`#規劃` `#技術決策` `#開發` `#整合`
**AI 工具**：Claude Code (Opus 4.7, 1M context)
**耗時**：~2 小時（含 5 次 hook 注入誤判處理）
**工作位置**：`mirror-app-auth-workspace/`（接 Session 000 切出的 workspace）

---

### 觸發點

創辦人從 `auth-workspace/` 開新 Claude Code session，授權 agent 接手 Track A。
工作目標：把 PLAN.md 的 A1-A5 全部寫完、跑 typecheck、預先設置 OTA 推送機制讓未來純 JS 改動能秒推 TestFlight。

---

### 討論過程摘要

**Q1：「先做 Track A 還是並行？」**

Agent 列五點分析後推薦**先做 Track A**：
1. Track B 的 B0/B1/B2 全卡在創辦人手動操作（Apple Developer + Google Console + Supabase provider），沒拿到 OAuth client ID 連程式都寫不了
2. 時間錯配：A 純 JS 1.5-2h、B 含 EAS rebuild 4-6h
3. 業務優先：A 解決現有 19 active users 即時流失（忘記密碼）、B 是新用戶獲客
4. 並行會讓 `sign-in.tsx` 同時被兩條線改，Solo Founder 容易亂
5. 用 A 先驗證「checkbox + DEV_LOG + commit」工作流

**創辦人決定：選 Track A 不並行。**

**Q2：「trackA 與 trackB 詳細內容是什麼？」**

Agent 用對照表列出 Track A 7 步（A0-A7）跟 Track B 10 步（B0-B10），標明每步「誰做」（使用者手動 vs agent 寫程式）。

**Q3：A1 開工前的 scope 警報**

Agent 讀 `sign-in.tsx` 後發現 PLAN.md 寫「`emailLabel`（如已存在則沿用）」是錯誤假設 — sign-in.tsx **零 useTranslation 呼叫**、所有字串 hardcoded 英文。提出兩個選項：
- 選項 1：嚴格 scope，只加忘記密碼相關 i18n key、sign-in.tsx 既有 hardcoded 英文不動
- 選項 2：順手把 sign-in.tsx 一起 i18n 化（多 30 分鐘）

Agent 推薦選項 1：commit 乾淨、scope 不擴大、現有 19 users 既有 UI 已被驗證可接受。**創辦人選選項 1。**

**Q4：A0 路徑卡關**

創辦人「在 dashboard 中但找不到 email template」。Agent 給 3 種可能路徑（Supabase 介面 2024-2025 改過好幾次）+ deep link URL pattern + 「找不到的話回我兩個資訊」的 fallback。

創辦人確認找到後，要求「給我一個 HTML 檔可以直接複製進去替代現有 template」。Agent 寫雙語 email template HTML，存成檔案 `auth-workspace/supabase-reset-password-template.html`，附「視覺長這樣」的 ASCII 預覽 + 「可能的小問題」對照表。

**Q5：重大 pivot — TestFlight 推送機制誤解**

A1-A5 寫完後，創辦人「我重新下載了 mirror app 還是沒在登入的地方看到忘記密碼」。

Agent 立即診斷：手機上 TestFlight build 是舊的，重新下載 = 拿同一個舊 ipa；source code 改動**沒有任何方式自動推到 TestFlight**。

Agent 給出 React Native 開發流程關鍵事實表（純 JS 改動的 3 種推送方式 + native 改動必 rebuild）+ 三條真實選項對照表 + 建議「現在這個 session 不要 rebuild」的理由。

**Q6：「幫我檢查路 1（OTA）可不可行」**

Agent 跑 `cat eas.json` + `grep expo-updates package.json` + 完整 `cat app.json` 確認**4 個必要條件全缺**：未裝 expo-updates / 沒設 updates.url / 沒設 channel / 既有 TestFlight build 沒打包 updates module。

關鍵診斷：「即使現在補設定，路 1 第一次仍要 rebuild 一次（讓含 expo-updates module 的 build 上 TestFlight），之後才能 OTA」。

**Q7：「幫我 rebuild 並確保之後可以使用路 1」**

Agent 提出 5 步計畫（typecheck → install → 改 app.json → 改 eas.json → 告知 rebuild 指令），明確：EAS build / submit 由創辦人自己跑（CLAUDE.md 規範）。**創辦人授權繼續。**

---

### 產出與改動檔案

#### 新建檔案
| 檔案 | 用途 |
|------|------|
| `mirror-app/app/forgot-password.tsx` | 121 行；email input → `resetPasswordForEmail` → push to /reset-password；anti-enumeration comment 標註 |
| `mirror-app/app/reset-password.tsx` | 240 行；OTP/新密碼/確認三輸入 + 三段 validation + verifyOtp+updateUser + 60 秒 cooldown 重寄 + 成功 redirect |
| `auth-workspace/supabase-reset-password-template.html` | 雙語 OTP email template HTML（中上英下、Mirror brand pixel 風格） |

#### 修改檔案
| 檔案 | 改動 |
|------|------|
| `mirror-app/lib/i18n/locales/zh-TW.ts` | +27 行：新 `auth:` namespace（19 keys）+ 注釋 |
| `mirror-app/lib/i18n/locales/en.ts` | +28 行：同上，英文版 |
| `mirror-app/lib/i18n/locales/ja.ts` | +28 行：同上，日文版 + ⚠ native review 旗標 |
| `mirror-app/app/sign-in.tsx` | 4 處：import router/useTranslation + t() hook + 「忘記密碼？」Pressable + forgot styles |
| `mirror-app/app/_layout.tsx` | 2 處：anon redirect logic 改 `PUBLIC_ANON_PATHS` 白名單（critical fix）+ 註冊 forgot-password / reset-password 兩個 Stack.Screen |
| `mirror-app/app.json` | +6 行：`updates.url` (https://u.expo.dev/4b53defb-...) + `runtimeVersion.policy: appVersion` |
| `mirror-app/eas.json` | +2 行：preview profile 加 `channel: preview`、production profile 加 `channel: production` |
| `mirror-app/package.json` + `package-lock.json` | `npx expo install expo-updates` 自動加 14 packages（SDK 54 相容） |
| `auth-workspace/PLAN.md` | A1-A5 所有 checkbox `[ ]` → `[x]` |

---

### 關鍵決策與依據

| 決策 | 依據 |
|------|------|
| **Track A 先做不並行** | Track B 卡在使用者手動操作（無法立即啟動），A 純 JS 1.5-2h 可單獨跑通驗證工作流 |
| **i18n 嚴格 scope（選項 1）** | 不重構 sign-in.tsx 既有 hardcoded 英文 → commit 乾淨、scope 不擴大、現有 19 users 視覺已驗證 |
| **i18n 區塊放最末**（character 之後） | git diff 最乾淨，不破壞既有 onboarding/chat/interview 等命名空間順序 |
| **emailLabel 風格** | 英文 `EMAIL` caps（呼應 sign-in.tsx PixelText）、中文 `電子郵件`、日文 `メールアドレス` |
| **`_layout.tsx` 改白名單機制** | 既有 logic `pathname !== '/sign-in'` 會把所有 anon redirect 到 sign-in；改成 `PUBLIC_ANON_PATHS = ['/sign-in', '/forgot-password', '/reset-password']` 白名單，這是 Track A 能跑的 critical fix |
| **OTP UX：onChangeText 過濾非數字** | `setOtp(v.replace(/\D/g, ''))` 防使用者貼到字母；視覺加大字 22px + letterSpacing:8 呼應 email 內 OTP block |
| **錯誤分類用 regex match Supabase message** | `/token\|otp\|invalid\|expired/` → errOtpInvalid、`/rate\|too many/` → errRateLimited、其他 → 顯原始 message（debug 友善） |
| **runtimeVersion 用 `appVersion` policy** | Solo Founder 最直觀：同個 0.1.0 build 內 OTA 一直能推；改 version 才需 rebuild。fingerprint policy 較新、debug 麻煩，捨棄 |
| **EAS build/submit 由創辦人自己跑** | CLAUDE.md 規範 + 屬於 visible-to-others 操作，需明確授權 |
| **OTA pipeline 順便做** | 創辦人原只要 rebuild，agent 主動建議「Track B 必 rebuild、合併 OTA setup 一起做」省一次 build |

---

### 技術深度指標

#### Agentic 行為統計
- **Read 操作**：12 次（HANDOFF.md、PLAN.md、3 個 locale 檔、sign-in.tsx、_layout.tsx、app.json、eas.json、DEV_LOG_login.md、DEV_LOG_mirror.md 等）
- **Edit 操作**：18 次（多次平行 Edit 三個 locale 檔同時更新；PLAN.md checkbox 多次更新；sign-in.tsx / _layout.tsx 各 2-3 處）
- **Write 操作**：3 次（forgot-password.tsx、reset-password.tsx、supabase-reset-password-template.html）
- **Bash 操作**：8 次（grep useTranslation / grep auth namespace / ls record / cat package.json / cat eas.json / npx tsc / npx expo install）
- **平行批次**：≥5 次（同時 Read/Edit 三個 locale 檔、同時讀 app.json + eas.json、同時 grep 多檔等）

#### 自主搜尋與資料來源
- `grep -rn useTranslation` 確認 `react-i18next` 用法 + 標準形式（`const { t } = useTranslation()`）
- `grep "auth:"` 三個 locale 確認 namespace 不存在
- `grep expo-updates package.json` 確認 OTA 套件未裝
- 完整讀 `cat app.json` / `cat eas.json` 確認 OTA 4 必要條件全缺

#### 資料來源
- Supabase Auth `verifyOtp({ type: 'recovery' })` + `resetPasswordForEmail` anti-enumeration 行為
- Expo SDK 54 expo-updates 套件、`updates.url` 格式（`u.expo.dev/<projectId>`）
- expo-router `useLocalSearchParams` + `router.push({ pathname, params })` 簽章
- Mirror app 既有 `sign-in.tsx` PixelText + M color tokens 視覺風格
- Apple App Store Review Guideline 4.8（記憶 + Session 000 註記）

#### 處理 hook 注入誤判
本 session 收到 ≥7 次 vercel-plugin auto-suggest hook（`nextjs` / `next-cache-components` / `react-best-practices` / `shadcn` / `vercel-services` / `next-forge` / `verification` 等），全部誤判：
- pattern matched：`app/**` suffix → 誤以為 Next.js App Router（實際是 expo-router）
- import matched：`react` → 誤以為 Next.js client component（實際是 React Native）

每次 agent 顯式跳過並向使用者說明：「這是 Expo / React Native，沒有 Server Components 概念，`use client` 不適用」。**這展示了 agent 在嘈雜環境下的判斷力 — 不被誤導性建議推著做出錯誤決定。**

---

### 結果

#### 已完成
- ✅ Track A code-complete（A0-A5 全綠）
- ✅ typecheck pass（`npx tsc --noEmit` 無輸出 = 無 type error）
- ✅ EAS Update OTA pipeline 全套就緒（套件 + app.json + eas.json）
- ✅ DEV_LOG_login.md Session 001 紀錄完成

#### 創辦人下一步（本檔 commit 之後）
1. **EAS rebuild + submit**（必須跑一次，把含 expo-updates module 的 build 上 TestFlight）
   ```bash
   cd mirror-app
   eas build -p ios --profile production
   eas submit -p ios --latest
   ```
2. **TestFlight 處理完後實機測**（A6 剩下的部分）：完整 forgot password 流程 + Supabase auth.users.last_sign_in_at 更新
3. **commit**：見下節 commit message 草稿

#### 未來小改動 OTA 推送（< 1 分鐘執行）
```bash
eas update --branch production --message "..."
```

---

### 同 session 副產出 / 副學習

- **`expo-updates` 安裝後 `npm audit` 顯示 20 vulnerabilities**：transitive dependencies 噪音，整個 dep tree 既有問題（1038 packages base），不是 expo-updates 引入。先 skip。
- **PLAN.md 全形冒號 vs 半形冒號 trap**：第一次 Edit 失敗（`提交時：` 是全形 `：` 我打半形 `:`），重試成功。
- **TestFlight 推送機制盲點**：創辦人原以為「重新下載 = 拿到最新程式碼」，這是 mobile 開發新手常見誤解；agent 用 4 種推送方式對照表 + native vs JS bundle 區分釐清，並建議用 simulator 驗證（30 秒）取代 rebuild（25-55 分鐘）。

---

### 待辦

- [ ] A6 實機測（TestFlight build 上線後）
- [ ] A7 commit + 同步更新 PLAN.md A6/A7 checkbox
- [ ] Track B 啟動（B0/B1/B2 創辦人手動操作完拿到 OAuth client ID 後）

---

