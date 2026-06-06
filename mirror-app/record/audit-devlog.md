# /goal 提示詞：用 Claude Code + Codex CLI 產出競賽「產品實踐報告書 PDF」素材

> **本檔結構**：
> - 【A 區】精簡 /goal 入口 prompt（≤3000 字元，用來貼進 `/goal`）
> - 【B 區】完整執行 spec（Claude Code 開始工作後會被指示讀這段）
>
> **使用方式**：
> 1. `cd /Users/rick_sanchez/Documents/NTU/NTUCS_AI/2026_Summer_Programs/2026NTUAI_Builders_Challenge/instabrain/mirror-app`
> 2. `claude`
> 3. 在對話框輸入 `/goal`，按 Enter
> 4. 把【A 區】分隔線「✂️A」之後 ~ 「✂️A 結束」之前的整段內容貼進去送出
> 5. 前 2 輪務必人工監看每維度打分，與你的直覺不符 → Ctrl+C 停下，回頭調【B 區】RUBRIC
>
> **最終交件**：2026 NTU AI Builders Challenge 矽谷創業種子甄選競賽「產品實踐報告書 PDF（≤10 頁）」

---

# 【A 區】精簡 /goal 入口（≤3000 字元，貼進 /goal）

✂️A —— 以下整段貼進 Claude Code 的 /goal ——

把我 Instabrain / Mirror 專案的所有 dev_log / marketing 紀錄 / launch 紀錄整合成「10 頁以內 PDF 產品實踐報告書」的結構化原稿素材，分配對齊 NTU 競賽 40/30/30 評分（執行力 40% / GTM 30% / Traction 30%）。

【完整 spec 在這裡，動工前先 Read 完整段】
`/Users/rick_sanchez/Documents/NTU/NTUCS_AI/2026_Summer_Programs/2026NTUAI_Builders_Challenge/instabrain/mirror-app/record/audit-devlog.md`
從「# 【B 區】完整執行 spec」到檔尾，包含：AUDIT TARGETS（4 個路徑 + 大檔分段策略）、CODEX EXEC SKILL（已驗證的 `codex exec --sandbox read-only --skip-git-repo-check -m gpt-5.5` 呼叫範本與分工原則）、PDF 頁面骨架 P1-P10、3 維度 RUBRIC、CONSTRAINTS、ITERATION POLICY、ERROR HANDLING、DONE CRITERIA。

【產出位置】
`record/.review/$(date +%F)_pdf-report-source.md`

【主控分工】
- Claude Code 主控：規劃、讀小檔（<30 KB）、彙整、整稿、對 rubric 打勾
- 委派 codex exec：審查 4 個大檔（DEV_LOG_mirror.md 358K、DEV_LOG_IB_ios.md 183K、COPY_READY.md 62K、DEV_LOG_marketing.md 43K）、抽取 quote、抽取 traction 數字

【硬性約束】
1. 只讀，不改任何專案檔，唯一寫檔是上述 .review 報告
2. 不執行 git commit/push、vercel deploy、eas build、npm install
3. 不輸出任何 API key / token / .env 內容，只能寫「在 X 檔載入」
4. Codex 一律 `--sandbox read-only --skip-git-repo-check`
5. 所有引用必須附絕對 file:line 或 commit hash
6. 排除 node_modules / *.bak.* / experiments/*.zip
7. 報告內**禁止出現**：「在這個快速變化的時代」「隨著專案演進」「整體而言」「綜上所述」「持續改善」「快速迭代」 — 出現即 fail

【DONE 條件（缺一不可）】
- [ ] 報告檔存在於 `record/.review/`
- [ ] 涵蓋 P1-P10 全部區塊（缺資料就明寫「資料缺口」）
- [ ] 3 維度 rubric 在報告底部全部 ✅
- [ ] ≥15 個 file:line 或 commit hash 引用
- [ ] ≥3 個真實用戶/KOL quote、≥3 個技術反覆案例、≥5 個 traction 數字
- [ ] 底部 changelog 至少有「第 1 輪：…」

【開工順序】
1. 先 Read 上面那個 audit-devlog.md 的【B 區】整段
2. 用 Bash 列出 4 個 target 路徑下所有 .md（排 node_modules）、用 wc -l 標出 >1000 行的大檔
3. 把 Codex 呼叫批次計畫貼出來給我看
4. **等我按 Enter 確認後**才開跑 codex exec（避免 token 爆掉）

✂️A 結束 ——

---

# 【B 區】完整執行 spec（Claude Code 動工前要 Read 整段）

✂️B —— 以下是 Claude Code 主控的完整工作手冊 ——

/goal 用 Claude Code 主控、Codex CLI（read-only sandbox）為審查引擎，把我 Instabrain / Mirror 專案的所有 dev_log、marketing 紀錄、launch 紀錄整合成一份「10 頁以內 PDF 產品實踐報告書」的**結構化原稿素材**，可以直接交給排版工具（Gamma / Keynote / Canva）做最後一哩。

=== FINAL DELIVERABLE（最終要交給 NTU）===
- 一份 ≤10 頁 PDF：**產品實踐報告書**
- 評分維度與頁數建議（不必硬切 4/3/3，但 token / 篇幅大致按此分配）：
  | 維度 | 佔比 | 建議頁數 | 必要素材 |
  |---|---|---|---|
  | 執行力與技術實作 | 40% | 約 4 頁 | Agentic Coding 全程紀錄、技術決策反覆、功能實現速度、迭代節奏 |
  | 市場進入策略 (GTM) | 30% | 約 3 頁 | 社群獲客邏輯（Reddit / X / IG / FB / Product Hunt / KOL）、真實回饋蒐集、市場痛點驗證 |
  | 數據實績 (Traction) | 30% | 約 3 頁 | 用戶下載 / 啟用 / 留存、付費轉換、Credits 經濟、KOL 觸及數據 |
- 其餘空間：封面 / TOC / Closing CTA（自行壓縮在總 10 頁內）

=== OUTCOME（這一輪 /goal 結束時要產出的具體檔案）===
在 `/Users/rick_sanchez/Documents/NTU/NTUCS_AI/2026_Summer_Programs/2026NTUAI_Builders_Challenge/instabrain/mirror-app/record/.review/$(date +%F)_pdf-report-source.md` 產出：

```
# 產品實踐報告書 — 原稿素材（YYYY-MM-DD）

## 📄 P1 — 封面 / One-Liner
…

## 📄 P2-P5 — 執行力與技術實作（40%）
### P2 Agentic Coding 工作流（Claude Code Opus + Codex CLI + …）
### P3 功能實現速度 timeline（從 0 → App Store 上架）
### P4 技術決策反覆案例（≥3 個，引用 commit hash + DEV_LOG 行號）
### P5 迭代節奏與工程指標（commits/天、PR/週、未完成 TODO 風險表）

## 📄 P6-P8 — 市場進入策略 GTM（30%）
### P6 獲客通路 map（Reddit / X / IG / FB / Product Hunt / KOL）
### P7 真實回饋蒐集機制（App 內問卷 / TestFlight / KOL 回饋）
### P8 市場痛點驗證證據（引用具體用戶留言或 NPS 文字）

## 📄 P9-P10 — 數據實績 Traction（30%）
### P9 下載 / 啟用 / 留存 / Calibration 完成率
### P10 付費 & Credits 經濟、KOL 觸及與轉換、未來 12 週成長計畫

---
## 📎 附錄
- 引用清單（≥15 個 file:line 或 commit hash）
- Codex 審查迭代 changelog
- 4 維度 rubric 打勾證明
```

每個 P 段落都要：
- 列出 PDF 排版時要呈現的 3-5 個 bullet
- 附 1-2 個可視化建議（圖表類型 + 資料來源）
- 標註資料缺口（哪裡需要你自己補上：截圖、影片連結、未追蹤的數字）

=== AUDIT TARGETS（要餵給 Codex 的所有來源）===

主要審查路徑（全部 .md 都要被讀過）：
1. `/Users/rick_sanchez/Documents/NTU/NTUCS_AI/2026_Summer_Programs/2026NTUAI_Builders_Challenge/instabrain/mirror-app/record`（11 個 md，含 DEV_LOG_login/mirror/upload、PLAN_friends_feature、app-store/、launch/）
2. `/Users/rick_sanchez/Documents/NTU/NTUCS_AI/2026_Summer_Programs/2026NTUAI_Builders_Challenge/instabrain/mirror-app-marketing/record`（4 個 md，DEV_LOG_marketing、DEV_LOG_jokecamp 為主）
3. `/Users/rick_sanchez/Documents/NTU/NTUCS_AI/2026_Summer_Programs/2026NTUAI_Builders_Challenge/instabrain/mirror-app-marketing`（65 個 md，含 00_app_context、01_strategy、03_copy_bank、05_channels、07_metrics、09_meeting_notes）— **排除 node_modules**
4. `/Users/rick_sanchez/Documents/NTU/NTUCS_AI/2026_Summer_Programs/2026NTUAI_Builders_Challenge/instabrain/instabrain-ios/record`（2 個 md，DEV_LOG_IB_ios 為主）

⚠️ 大檔警告（Codex **必須分段讀，不准跳段**）：
- `mirror-app/record/DEV_LOG_mirror.md` — **358 KB**
- `instabrain-ios/record/DEV_LOG_IB_ios.md` — **183 KB**
- `mirror-app-marketing/03_copy_bank/COPY_READY.md` — 62 KB
- `mirror-app-marketing/record/DEV_LOG_marketing.md` — 43 KB

輔助對照：
- `git log --stat --pretty=format:'%h %ad %s' --date=short`（mirror-app repo）
- `git log` of marketing repo / ios repo（若是獨立 repo）

=== CODEX EXEC SKILL（Claude Code 主控時要用的標準呼叫手冊）===

**已驗證**：`codex-cli 0.128.0` 可用，路徑 `/opt/homebrew/bin/codex`，read-only sandbox smoke test 通過。

**標準呼叫範本**（Claude Code 用 Bash 工具執行）：

```bash
# 短 prompt → 直接當參數
codex exec \
  --sandbox read-only \
  --skip-git-repo-check \
  -m gpt-5.5 \
  "<PROMPT 內容>"

# 長 prompt → 用 heredoc 從 stdin 餵
codex exec \
  --sandbox read-only \
  --skip-git-repo-check \
  -m gpt-5.5 <<'CODEX_EOF'
<多行 PROMPT 內容>
CODEX_EOF
```

**分工原則**（重要：不要全部丟給 Codex 一次跑完）：
- **Claude Code 自己做**：列檔案清單、讀 <30 KB 的小檔、彙整 Codex 各輪輸出、對照 rubric 打勾、寫最終報告
- **委派給 Codex 做**：
  - 一次審查一個大檔（DEV_LOG_mirror、DEV_LOG_IB_ios、COPY_READY、DEV_LOG_marketing 各一次）
  - 抽取技術反覆案例（要附 file:line）
  - 抽取 GTM 通路與真實用戶 quote
  - 抽取 Traction 數字（任何出現的下載數、CR、留存、NPS）

**每次呼叫 Codex 時的 prompt 模板**：
```
你是 read-only 審查助手。
任務：從 <檔案絕對路徑> 抽取以下資訊：
  1. <具體要找的 3-5 件事>
每筆都要附 file:line 引用。
若檔案超過 50 KB，分段讀並在輸出開頭寫「已分 N 段讀完，總行數 X」。
禁止：修改任何檔案、執行 git 操作、輸出任何 API key / .env 內容。
輸出格式：純 Markdown bullet list。
```

**分段策略**（給 358 KB 的 DEV_LOG_mirror 用）：
- Codex 一次最多吃 ~50 KB → 大檔分 6-8 段
- 每段呼叫一次 `codex exec`，Claude Code 主控記錄每段的「起始行 / 結束行 / 主要內容」
- 全部跑完後，Claude Code 自己彙整成 timeline + 反覆案例表
- **驗證**：主控必須在報告中寫「DEV_LOG_mirror.md 共 X 行，已分 N 段，每段起訖：…」，否則視為跳段失敗

=== RUBRIC（每輪 Claude Code 都要對照打分，3 個維度全過才能停）===

▶ 維度 1：執行力與技術實作素材（對應 PDF 40%）
- ✅ Agentic Coding 工作流圖：標出 Claude Code / Codex / MCP / Cursor 等工具的分工
- ✅ 從 0 → App Store 上架的 timeline，至少 6 個 milestone，每個附 commit hash 或 DEV_LOG 行號
- ✅ 至少 3 個「先做 A、後改 B」的技術反覆案例（引用原始 + 後續證據）
- ✅ 工程指標：總 commits 數、平均每週 commits、未完成 TODO 數與嚴重度分布
- ❌ 不接受「持續迭代」「快速開發」這類空話

▶ 維度 2：GTM 素材（對應 PDF 30%）
- ✅ 列出**實際做過**的獲客通路（不是計劃，而是已執行）：每個通路要有「做了什麼動作 / 觸及多少人 / 收到什麼回饋」
- ✅ 引用至少 3 條真實用戶 / KOL / TestFlight 測試者的回饋原文（文字 quote + 來源檔案）
- ✅ 市場痛點驗證：把 APP_FEATURE_OVERVIEW / 00_app_context 內的 target use case 對應到實際蒐集到的痛點證據
- ❌ 不接受只列「打算做什麼」，只列「已做過什麼」

▶ 維度 3：Traction 數據（對應 PDF 30%）
- ✅ 把 dev_log / marketing log 裡所有出現過的數字抓出來：下載、啟用、Calibration 完成、Credits 消耗、付費、KOL 觸及、留存
- ✅ 每個數字附**來源 file:line** 與**數據截止日期**
- ✅ 若某類數據缺失，明寫「目前無數據追蹤，建議補裝 X」
- ✅ 給出未來 4 週 / 12 週成長預測（基於已有數據外推，不憑空想像）
- ❌ 不接受未標日期或未標來源的數字

=== CONSTRAINTS（嚴格禁止）===
- 只讀，絕不修改任何專案檔案，**除了**寫 `record/.review/` 那一份報告
- 不執行 git commit / git push / vercel deploy / eas build / npm install
- 不洩任何 API key、token、Supabase URL、Fish Audio key、.env 內容 — 只能寫「在 X 檔載入」
- Codex 一律帶 `--sandbox read-only --skip-git-repo-check`
- 引用一律用絕對 `file:line` 或 commit hash，禁止模糊敘述
- 不准 Codex 自己決定要不要寫檔，所有寫檔由 Claude Code 主控用 Write/Edit 工具進行
- 排除 `node_modules/`、`*.bak.*`、`experiments/` 下的 zip

=== ITERATION POLICY ===
每跑完一輪 Codex 子任務：
1. Claude Code 主控讀完 Codex 輸出
2. 對照 3 個維度 rubric 逐項打 ✅ / ❌
3. 任一維度沒過 → 寫**具體** feedback（不是「再加強」，要明說「維度 2 只抓到 1 條真實 quote，目標 3 條，請從 `mirror-app-marketing/09_meeting_notes/serin_reels_feedback_v1.md` 再撈」）
4. 用調整後的 prompt 再餵 Codex
5. 在報告底部維護 changelog：「第 N 輪：改了什麼 / 為什麼 / 哪個維度變綠」

=== ERROR HANDLING（這幾種狀況立刻停下回報，不要硬幹）===
- 連續 3 輪同個維度都沒過 → 停，告訴使用者具體卡哪
- Codex 回報 sandbox error / network error / context overflow → 停，貼完整錯誤
- 累計 Codex token 用量超過 80 萬 → 停，回報目前進度與剩餘缺口
- 大檔分段時，任何一段 Codex 拒讀或回 timeout → 停，不准跳段
- 找不到任何 Traction 數據（連一個下載數都沒有）→ 停，回報「無 Traction 證據可寫」讓使用者決定要不要先補追蹤

=== DONE CRITERIA（所有為真才停）===
- [ ] `record/.review/YYYY-MM-DD_pdf-report-source.md` 存在
- [ ] 檔案結構覆蓋 P1-P10 所有區塊（即使某些 P 寫「資料缺口：…」也算）
- [ ] 3 維度 rubric 在報告底部都有 ✅ 證明
- [ ] 至少 15 個絕對 file:line 或 commit hash 引用
- [ ] 至少 3 個真實 quote、3 個技術反覆案例、5 個 traction 數字
- [ ] 報告底部 changelog 至少有「第 1 輪：…」
- [ ] 報告中**沒有**出現以下廢話：「在這個快速變化的時代」「隨著專案演進」「整體而言」「綜上所述」「持續改善」「快速迭代」（這些字串若出現 → 自動 fail）

=== 開工指示 ===
請你（Claude Code 主控）開始時先：
1. 用 Bash 列出 4 個 audit target 路徑下所有 .md 檔（排除 node_modules）→ 印出完整檔案清單給使用者看
2. 用 `wc -l` 統計每個檔案行數，標出哪些 >1000 行需要分段
3. 規劃 Codex 呼叫批次（建議：先 4 個大檔各跑 1 輪 → 再跑小檔彙總 → 最後跑 GTM/Traction 專題抽取）
4. 把計畫貼出來給使用者過目，**等使用者按一次 Enter 確認後再開跑** Codex（避免 token 爆炸）

✂️B 結束 ——

---

## 改寫建議（如果第一次跑完不滿意）

| 改哪 | 什麼狀況要改 |
|---|---|
| RUBRIC 維度 1-3 的「具體不要」 | 評審打勾跟你親眼看不一致 |
| DONE CRITERIA 的數字（15 引用 / 3 quote / 5 數字）| 跑出來太少 → 提高最低數 |
| ITERATION POLICY 的 feedback 範例 | Codex 反覆繞圈 → 把回饋句型寫更死 |
| ERROR HANDLING 的 80 萬 token 上限 | 預算不夠 → 降到 30-50 萬 |
| 開工指示的「等使用者按 Enter 確認」| 想全自動跑 → 把這條刪掉 |

## 為什麼這份 prompt 這樣寫

- **FINAL DELIVERABLE / OUTCOME / RUBRIC / CONSTRAINTS / ITERATION / ERROR HANDLING / DONE** ← agentic prompting 7 要素
- **內嵌 CODEX EXEC SKILL** ← 把工具呼叫方式寫死，避免 Claude Code 每次發明新調用法
- **分工原則寫清楚** ← Codex 負責讀大檔抽資料，Claude Code 負責主控與整稿，避免 token 爆炸
- **大檔分段 + 主控驗證** ← 解 358 KB DEV_LOG_mirror 不被跳段的問題
- **3 維度直接對應競賽 40/30/30 評分** ← 不再做「技術反覆 / TODO / 上架風險」這種跟交件無關的審查
- **禁止廢話起手式清單** ← 把 AI 常犯的句型列死
- **開工前等使用者確認** ← 避免一下 token 爆炸燒掉預算
