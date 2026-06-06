# Mirror — LAUNCH_LOG（Traction 數據紀錄）

> **目的**：對齊比賽「數據實績 30%」評分。提交簡報時，這份 log 會直接生成 traction graph + funnel + retention 圖表。
> **更新節奏**：上線當天每 4 小時一筆 → 第 2-7 天每天 1 筆 → 第 2 週起每週 1 筆。
> **資料來源**：App Store Connect (TestFlight Analytics) + Supabase (用戶/session 數) + Vercel (API 流量) + 各社群平台原生 stats。

---

## 為什麼要記錄 LAUNCH_LOG（核心邏輯）

### 比賽評審看什麼

矽谷投資人看一個早期 demo 只看 3 件事：

| 看的東西 | 問的問題 | 對應的 metric |
|---------|---------|---------------|
| **獲客成本與管道** | 你能不花錢拉到第一批用戶嗎？ | 各 channel 的 install 數 + CAC（時間成本） |
| **產品市場匹配（PMF）** | 用戶用一次後還會回來嗎？ | Day 1 / Day 7 retention |
| **付費意願** | 有人願意掏錢嗎？ | Free → Paid conversion（之後加） |

LAUNCH_LOG 的核心使命就是：**讓你在簡報時可以指著圖表說「上線 X 天拿到 Y 個下載、Z% 留存、W 條真實 user feedback」**。沒有這份 log，你只能說「有些人用了，反應不錯」——這在投資人眼中等於 0。

### 三層 funnel 結構（這是底層邏輯）

```
[1] 觸及（Reach）       —— 多少人看到我的貼文 / launch?
   ↓ click-through rate
[2] 安裝（Install）     —— 多少人點 TestFlight 連結後實際安裝？
   ↓ activation rate
[3] 啟用（Activation）  —— 多少人完成 onboarding + 第一次錄音？
   ↓ retention rate
[4] 留存（Retention）   —— 隔天 / 一週後還會打開？
   ↓ paying conversion
[5] 付費（Paying）      —— 願意買 credits / 訂閱？
```

**每一層往下的 conversion rate 都是一個故事**：
- Reach → Install **低**：文案不夠勾，或 icon/screenshot 沒識別度
- Install → Activation **低**：onboarding 太長或太搞剛
- Activation → Retention **低**：產品本身沒有讓人想回來的理由（PMF 警訊）

紀錄 LAUNCH_LOG 不是為了好看，是為了**找出哪一層 funnel 在漏水**，比賽前 7 天每天迭代修正它。

---

## 怎麼記錄（操作流程）

### 每日紀錄 SOP（5 分鐘 / 天）

1. **打開 ASC TestFlight Analytics** → 抄今日 unique testers / installs
2. **Supabase MCP query** → 跑下面 SQL 抄回 active users 數字
3. **Vercel Dashboard** → API hit count（看 `/api/voice/transcript` 是 activation 的 proxy）
4. **各社群平台**：抄當天 impressions / upvotes / comments
5. **複製下面 Day Template**，貼到 ## Daily Entries 區塊頂端（最新放最上面）

### Supabase SQL queries（每天跑一次）

```sql
-- Q1: 今日新增使用者
SELECT count(*) AS new_users_today
FROM auth.users
WHERE created_at::date = CURRENT_DATE
  AND email != 'allcare.rickray@gmail.com';

-- Q2: 今日 activation（完成第一次錄音）
SELECT count(DISTINCT user_id) AS activated_today
FROM interview_sessions
WHERE created_at::date = CURRENT_DATE
  AND user_id != 'bd77102b-92d0-438d-a2fe-860a09c6be83';

-- Q3: D1 retention（昨天註冊、今天回來的）
WITH yesterday_signups AS (
  SELECT id FROM auth.users
  WHERE created_at::date = CURRENT_DATE - INTERVAL '1 day'
)
SELECT count(DISTINCT user_id) AS d1_retained
FROM interview_sessions
WHERE user_id IN (SELECT id FROM yesterday_signups)
  AND created_at::date = CURRENT_DATE;

-- Q4: D7 retention（一週前註冊、今天還在用）
WITH d7_cohort AS (
  SELECT id FROM auth.users
  WHERE created_at::date = CURRENT_DATE - INTERVAL '7 days'
)
SELECT count(DISTINCT user_id) AS d7_retained
FROM interview_sessions
WHERE user_id IN (SELECT id FROM d7_cohort)
  AND created_at::date = CURRENT_DATE;

-- Q5: 累計總用戶 + 累計總 sessions（趨勢圖用）
SELECT
  (SELECT count(*) FROM auth.users WHERE email != 'allcare.rickray@gmail.com') AS total_users,
  (SELECT count(*) FROM interview_sessions WHERE user_id != 'bd77102b-92d0-438d-a2fe-860a09c6be83') AS total_sessions;
```

要我幫你把這 5 條包成一個 Supabase MCP 一鍵腳本，你只要說「跑 LAUNCH_LOG 今日數據」就好。

---

## Day Template（每日複製貼上）

```markdown
### Day N — YYYY-MM-DD（週X）

**Funnel**

| 層級 | 數字 | 變化（vs 昨天） |
|------|------|----------------|
| Reach（impressions 加總） | XXX | +XX% |
| Install（unique testers cumulative） | XX | +X |
| Activation（first session done） | XX | +X |
| D1 Retention | X / X = X% | ─ |
| D7 Retention | X / X = X% | ─ |
| Paying（之後加） | 0 | ─ |

**Channel breakdown**

| 渠道 | Impressions | Clicks | Installs |
|------|-------------|--------|----------|
| r/iOSBeta | 0 | 0 | 0 |
| r/sideproject | 0 | 0 | 0 |
| r/JobInterview | 0 | 0 | 0 |
| X thread | 0 | 0 | 0 |
| Product Hunt | 0 | 0 | 0 |
| Hacker News | 0 | 0 | 0 |
| 朋友轉發 / DM | 0 | 0 | 0 |

**3 條最有價值的回饋**

1. （username on platform）「原話 quote」 → action item
2. ...
3. ...

**今天我做了什麼（response loop）**

- [ ] 修了 X bug
- [ ] 改了 Y 文案
- [ ] 回了 Z 條 DM

**今天的 1 個觀察 / decision**

> （一句話寫下今天最 surprising 的事）
```

---

## Daily Entries（最新在最上）

<!-- 每天一筆，最新放最上面，往下滾就是時間倒流 -->

### Day 0 — 2026-05-01（公開連結啟用日，尚未發文）

**Status**: TestFlight 公開連結 LIVE，build 0.1.0 (3) Magritte icon 處理中（Apple 約 5-10 分鐘完成）。準備 Day 1 (5/2) 早上發 r/iOSBeta + r/sideproject。

**現有 baseline（不算數，只當 control）**：
- 開發者本人帳號 `allcare.rickray@gmail.com`：4146 credits, 65 sessions
- Internal Team Expo：自動加入
- 外部 testers：0

**Pre-launch checklist**：
- [x] TestFlight 公開連結 URL 取得：`https://testflight.apple.com/join/<待填>`
- [x] DEV_LOG_upload.md Session 002 記錄完成
- [x] LAUNCH_COPY.md 6 平台文案就緒
- [ ] Reddit 帳號 karma > 50（避免被 r/iOSBeta auto-mod 擋）
- [ ] 朋友 5-10 人的 soft-launch（先驗證 funnel，發現問題不損公開信譽）

---

<!-- 範例：實際 Day 1 紀錄會長這樣（先 placeholder，發文後填真數據） -->

### Day 1 — YYYY-MM-DD（範例 placeholder）

**Funnel**

| 層級 | 數字 | 變化 |
|------|------|------|
| Reach | — | — |
| Install | — | — |
| Activation | — | — |
| D1 Retention | n/a | — |
| D7 Retention | n/a | — |

**3 條最有價值的回饋**

1. (placeholder)
2. ...

---

## 比賽日 Final Snapshot 模板

簡報前最後一筆，提交時帶這個 snapshot：

```markdown
### FINAL SNAPSHOT — YYYY-MM-DD（提交日）

**Cumulative numbers (Day 0 → today)**

- Total impressions across channels: XXX,XXX
- Total TestFlight installs: XX
- Total activated users (first session): XX
- Activation rate: XX%
- D1 retention (avg across cohorts): XX%
- D7 retention (avg across cohorts): XX%
- Total interview sessions completed: XXX
- Total minutes of audio processed: XX hours
- Total cost spent on AI APIs: $XX.XX
- Best-performing channel: <name> (XX installs from XX impressions)
- Worst-performing channel: <name>（如何修正的 1 行 reflection）

**Top 3 quotes from real users**（不要自己編）

1. "..." — <user>, <platform>
2. "..."
3. "..."

**3 個我們做了什麼修正**

1. Day X 發現 onboarding 第二步流失 40%，改成 single-tap → 流失降到 12%
2. Day Y 發現 voice clone 在小米/三星沒法用 → 拒絕 Android 早期收斂
3. Day Z 因為 PH launch 流量爆 → upgrade Vercel function timeout

**這份 log 要怎麼用在簡報**

- 第 8 頁（traction）：放 cumulative install 折線圖
- 第 9 頁（PMF 證據）：放 funnel + retention bar chart
- 第 10 頁（GTM）：放 channel breakdown 表格
- 第 11 頁（learning loop）：放上面「3 個我們做了什麼修正」
```

---

## 紀錄原則（重要）

1. **真實 ＞ 漂亮**：D1 retention 30% 是好事，但你寫 70% 投資人會反查 Supabase MCP，被抓到一次信任歸零。寧可低也不要假。
2. **承認失敗**：哪個渠道失敗、為什麼失敗、下一步試什麼，這比「成功故事」對評審更有說服力。
3. **每筆都要有「今天的 1 個觀察」**：data 沒有 insight 等於沒記錄。投資人看 metric 是為了看你的 thinking。
4. **Quote 永遠原文 + 來源**：「Reddit user @xxx：『原話』」比「有用戶說很喜歡」強 100 倍。
5. **不要混入產品功能 todo**：那是 backlog 的事。LAUNCH_LOG 只記 metric + feedback + decision。

---

## 常見問題

**Q: 沒有付費怎麼辦，數據實績不就漏一塊？**
A: 早期 traction 不一定要 paying。投資人對 beta 階段最看重的是 **install → activation → retention**，付費可以放在「下個里程碑」。如果你硬塞付費按鈕反而會殺掉 beta retention。

**Q: 如果第一天只有 5 個 install 怎麼辦？**
A: 5 個願意安裝的人 + 4 條真實 feedback ＞ 50 個 install 但 0 條 feedback。寫得越誠實、迭代越快，下一波擴散更紮實。

**Q: 比賽前一天才開始記得趕快補嗎？**
A: 不要。投資人能聞到「補做的 metric」。寧可 7 天的真實 log 也不要 30 天的虛構 log。今天就是 Day 0，從現在開始。
