# Mirror — Design System

> Single source of truth for all visual & interaction design.
> 如果這份文件跟程式碼衝突，以這份為準。
> Last updated: 2026-04-17
> Status: v0.1 MVP spec（驗證於 `experiments/exp-01` + `exp-02`）

---

## 0. 核心美學定位

**Voice RPG / Digital Pet Hybrid**
> 「你不是在用 AI，你是在養自己的 8-bit 數位化身。」

**參考圖譜**（`doc/design_ref/`）：
- BROKEN SWORDS — 黑線白底 RPG 卡片結構（**排版骨架**）
- JUNO 像素 — 純像素人物 + Inventory Box（**視覺質地**）
- Tamagotchi Lisa — 頂部屬性槽 + 中央主角（**Profile 佈局**）
- POLA APEX — 臉本身就是雷達圖（V2 功能，V1 先不做 warp）
- Game Boy 地圖 — 每個情境獨立像素場景（改用旋轉盤切換）

---

## 1. 色彩系統（Monochrome + 1 Accent）

```
--mirror-bg:       #EFEBDE   主背景（溫潤米黃，像老紙）
--mirror-ink:      #1A1A1A   文字 / 線條 / 邊框
--mirror-accent:   #FF4A1C   互動狀態、錄音紅點、warning
--mirror-muted:    #BFB8A5   disabled、次要資訊
--mirror-shade:    #2A2A2A   次級文字

/* Easter Egg：Simulation 波形用 Game Boy 綠 */
--mirror-gb-dark:  #0F380F
--mirror-gb-mid:   #306230
--mirror-gb-light: #8BAC0F
--mirror-gb-bg:    #9BBC0F
```

**守則**：主畫面 99% 只用 3 個顏色（bg / ink / accent）。漸層零。陰影零（除了指定的硬投影）。

---

## 2. 字型系統

| 用途 | 西文字型 | 中文字型 | Fallback |
|------|---------|---------|---------|
| 標題 / 按鈕 | Pixeloid Sans / Determination | Fusion Pixel 12px | `ui-monospace` / `monospace` |
| 計時 / 數字 | DSEG7 Classic（7-segment） | — | `monospace` |
| 段落 | Pixeloid Mono | Fusion Pixel 12px | `monospace` |

字型檔放 `assets/fonts/`，透過 `expo-font` 載入。
V1 fallback：拿到授權前用 `ui-monospace` + `monospace`，字型名集中在 `constants/typography.ts` 便於後續替換。

**絕對不可用**：Inter / SF Pro / Roboto / Noto Sans / Google Sans。

---

## 3. 線條 / 形狀守則

- 邊框：**2px 實心 ink**（不是 1px 淡灰）
- 圓角：**全部 0 px**（直角）
- 陰影：`2px 2px 0 ink`（硬投影像素風）
- 按下 → 陰影消失 + 位移 2px（物理按鈕感）
- Icon：24×24 或 32×32 pixel grid，**不用 Material icon / SF Symbol 主題色版**

---

## 4. App 架構（極簡 2-Tab）

```
Scenario Tab         Profile Tab
  ├─ 主產品           ├─ Mirror Character + LV
  ├─ 5 情境切換       ├─ 錄音 CTA
  ├─ 錄音 / 對比      ├─ Recent Takes
  └─ Script 內嵌      └─ Unlocks
```

**捨棄**：Home / Script Studio / Simulation 獨立頁面 → 全部內嵌為 Scenario 頁的「狀態」。

---

## 5. Scenario 頁（主產品畫面）

### 5.1 Layout

```
┌──────────────────────────────┐
│  ◐ ray · LV 3           ⚙    │ ← 頂列 36px
├──────────────────────────────┤
│                              │
│      ░░░░░░░░░░░░░░░         │
│      ░▒ 像素場景背景 ▒░      │ ← 320×240 像素藝術
│      ░▒  + 角色立繪  ▒░      │   5 情境各一張
│      ░░░░░░░░░░░░░░░         │
│                              │
│  "Say anything."             │ ← 情境提示（i18n）
│                              │
├──────────────────────────────┤
│  ┌────────────────────────┐  │
│  │ Type or tap mic...     │  │ ← 輸入框
│  │                  🎤    │  │
│  └────────────────────────┘  │
├──────────────────────────────┤
│  ╭──────────────────────╮    │
│  │ ▼  INTERVIEW         │    │ ← 旋轉刻度盤 (Option B)
│  │ · · ─ · · ·          │    │
│  ╰──────────────────────╯    │
│       [tab bar]              │
└──────────────────────────────┘
```

### 5.2 5 情境定義

| Key | zh-TW | en | 場景背景主題 | 預設 slider |
|-----|-------|-----|------------|-----------|
| `general` | 閒聊 | General | 空房間、一張椅子 | balanced |
| `interview` | 面試 | Interview | 辦公桌、對面空椅 | conf↑↑ direct↑ humor↓ |
| `networking` | 交友 | Networking | 雞尾酒杯 + 窗戶 | warmth↑↑ humor↑ |
| `pitch` | 提案 | Pitch | 舞台 + 聚光燈 | conf↑↑↑ direct↑↑ pace↑ |
| `confession` | 深聊 | Confession | 咖啡桌 + 蠟燭 | warmth↑↑ emo_depth↑↑ |

### 5.3 旋轉刻度盤（Option B - Radio Dial）

- 水平 scroll + snap
- 每個情境經過中心 → `Haptics.selectionAsync()` + 8-bit click
- 中心選中 = 粗體 + `▼` 指標
- 兩側 = `--mirror-muted` 灰字
- 切換時場景背景 opacity 300ms 淡出淡入
- 切換完成 → placeholder 文字 + slider 預設值同步

### 5.4 狀態機

```
idle (等輸入)
  ↓ 輸入文字或長按 mic
recording
  ↓ release
bouncing (Gemini + Fish 處理，reel 旋轉動畫)
  ↓ done
playback (Mirror Take + 比對選項)
  ↓ tap '我也要錄一次'
your-take
  ↓
comparing (上下分割對比)
  ↓ done → archive
```

---

## 6. Profile 頁（動機設計）

### 6.1 Layout

```
┌──────────────────────────────┐
│  ← BACK                      │
├──────────────────────────────┤
│       YOUR MIRROR             │
│                              │
│      ┌────────────┐           │
│      │ ░██████░   │  LV 3    │
│      │ ░█◉██◉█░   │          │
│      │ ░██▄▄██░   │          │
│      └────────────┘           │
│                              │
│  "Thoughtful, measured,       │ ← 1-sentence persona（LLM 生成）
│   slightly guarded."          │
│                              │
├──────────────────────────────┤
│  MODEL STRENGTH              │
│  ████████░░  80%             │ ← 誘因 1：完整度
│                              │
│  ┌─────────────────────────┐ │
│  │  LEVEL UP IN 00:45       │ │ ← 誘因 2：具體目標
│  │    ▶ TAP TO RECORD       │ │
│  └─────────────────────────┘ │
│                              │
│  ① Read prompt (30s)         │ ← 誘因 3：方法清單
│  ② Free talk (60s)           │
│  ③ Story (90s)               │
├──────────────────────────────┤
│  RECENT TAKES                │ ← 誘因 4：自建檔案
│  ▸ APR 17 · 00:42 · dad talk │
│  ▸ APR 15 · 01:20 · rant     │
├──────────────────────────────┤
│  ADJUST PERSONA   ▸ expand   │ ← 收起，避免喧賓奪主
│                              │
│  UNLOCKS                     │ ← 誘因 5：解鎖物
│  🎤 Mic skin (LV 5)          │
│  🧥 Interview outfit (LV 3)  │
│  💿 Confession mixtape (LV 8)│
└──────────────────────────────┘
```

### 6.2 等級系統

| LV | Model Strength | 累積時長 | 解鎖 |
|----|---------------|---------|-----|
| 1 | 0-20% | 0-1 min | （起始） |
| 2 | 20-40% | 1-3 min | Confidence slider |
| 3 | 40-60% | 3-6 min | Interview outfit + Humor slider |
| 4 | 60-75% | 6-10 min | Warmth slider + Networking pack |
| 5 | 75-85% | 10-15 min | Mic skin variants + Pitch stage |
| 6 | 85-92% | 15-22 min | Advanced sliders (directness, emo_depth) |
| 7 | 92-97% | 22-30 min | Confession mixtape theme |
| 8 | 97-100% | 30+ min | Full model — all unlocked |

### 6.3 "Thoughtful, measured..." 自動生成

- 每次錄音完成觸發 Gemini Flash
- Input：`voice_signature.big_five` + `style_signature`
- Output：≤ 12 字 1 句中英雙語描述
- 顯示在中央像素頭像下方
- Profile 每次打開重新抓（避免過期）

---

## 7. i18n 系統

### 7.1 技術棧

- `expo-localization`（偵測系統 locale）
- `i18next` + `react-i18next`（zh-TW / en）
- 選擇存 `AsyncStorage['mirror.locale']`

### 7.2 切換入口

1. 首次開啟：跟系統 locale（`zh-TW` 優先，否則 `en`）
2. Profile → ⚙ Settings → Language：手動切換
3. 切換立即生效，不重啟

### 7.3 檔案結構

```
locales/
  ├── en.json
  └── zh-TW.json

lib/i18n.ts
```

### 7.4 Key Namespace

```
common       - back, next, cancel, save, settings, language
scenario     - general, interview, networking, pitch, confession
prompts      - general: "Say anything." / interview: ...
profile      - your_mirror, model_strength, level_up_in, tap_to_record
unlocks      - mic_skin, interview_outfit, confession_mixtape
states       - idle, recording, bouncing, playback, comparing
```

**準則**：locale 內絕不出現 "AI" / "Generated" / "Powered by"。

---

## 8. 元件庫

### 8.1 Primitives (`components/ui/`)

| 元件 | 說明 |
|------|------|
| `PixelFrame` | 2px 黑邊 + 硬投影容器 |
| `PixelButton` | 按下位移 2px 的按鈕 |
| `PixelText` | 自動套 pixel 字型 + ink 色 |
| `PixelBar` | 像素方塊進度條 |
| `PixelIcon` | 32×32 icon wrapper |
| `ReelSpinner` | 磁帶轉動 loading |
| `VUMeter` | 錄音 level 垂直像素方塊 |

### 8.2 Scenario (`components/scenario/`)

| 元件 | 說明 |
|------|------|
| `SceneBackground` | 當前情境的像素背景 |
| `PixelAvatar` | 使用者角色（依情境換裝） |
| `ScenarioDial` | 底部旋轉刻度盤 |
| `VoiceInput` | 輸入框 + 錄音按鈕 |
| `TakePlayer` | Mirror Take 播放器（+ oscilloscope） |

### 8.3 Profile (`components/profile/`)

| 元件 | 說明 |
|------|------|
| `CharacterCard` | 大像素頭像 + LV + 描述 |
| `ModelStrengthBar` | 進度條 + 下次等級倒數 |
| `RecordCTA` | 巨大錄音按鈕 |
| `RecentTakesList` | 歷史錄音清單 |
| `UnlocksGrid` | 解鎖物網格 |

---

## 9. Motion / Haptics / Audio

### 9.1 Haptics (`expo-haptics`)

| 事件 | 類型 |
|------|-----|
| tab 切換 | `selectionAsync` |
| dial 滾過每情境 | `selectionAsync` |
| 錄音開始 | `impactAsync(Medium)` |
| 錄音停止 | `impactAsync(Light)` |
| Level up | `notificationAsync(Success)` |

### 9.2 Sound (`expo-av`, `assets/sounds/`)

| 事件 | 檔案 |
|------|-----|
| App 啟動 | `intro.wav`（2-bar chiptune） |
| dial click | `click.wav` |
| record 開始 | `rec-in.wav` |
| level up | `levelup.wav` |
| 錯誤 | `glitch.wav` |

### 9.3 Animations

- Loading = **reel 旋轉**（2 格像素動畫，30fps）
- Scenario 切換 = **opacity 0→1 300ms ease**
- Recording = **紅點閃爍 + VU meter 隨麥克風動**
- Level up = **頭像擺動 + 煙火像素動畫**

---

## 10. 5 條通用守則

| # | 守則 | 像素化實作 |
|---|------|-----------|
| 1 | 永不說 AI | App 內稱 **Mirror**；系統訊息「Mirror is bouncing your take」 |
| 2 | 物理隱喻 > 抽象 | Take 1/2/3（非 Attempt）；Bounce（非 Generate）；Channel（非 Mode） |
| 3 | 聲音優先 feedback | 每按鈕 8-bit click；錯誤是 glitch 音 |
| 4 | 老派精準時間 | `MM:SS.CS`、`APR 17 · 2026` |
| 5 | 歷史回音 Archive | Profile Recent Takes 永不刪；每卷 auto-title |

---

## 11. V1 MVP 範圍

已驗證：
- ✅ 三層架構（VAD + L1 rewrite + L2 strategic tag）
- ✅ Confidence / Humor dial 聽感差異

V1 待做：
- ✅ 2-tab (Scenario + Profile)
- ✅ 旋轉刻度盤切換情境
- ✅ 5 情境各自像素背景 + 提示語
- ✅ Voice input → Mirror Take 播放
- ✅ 錄音對比 + archive
- ✅ Profile LV + 解鎖
- ✅ i18n zh-TW / en
- ⏳ 像素字型授權（先 fallback monospace）
- ⏳ 8-bit 音效包（先靜音）
- ⏳ 場景背景像素藝術（先線稿佔位）

V2 延伸：
- Voice Portrait（POLA APEX 化像素 warp）
- Wardrobe 自訂化身
- 自訂情境（保存 slider）
- 社群情境庫

---

## 12. 反 AI 自檢清單

PR 前必檢：

- [ ] 沒有紫/青藍漸層
- [ ] 沒有 ✨ / 🧠 / 🤖
- [ ] 沒有 "AI" / "Generated" / "Powered by"
- [ ] 沒有 chat bubble
- [ ] 沒有 3-dot typing indicator
- [ ] 字型不含 Inter / SF Pro / Roboto / Noto Sans
- [ ] 圓角 = 0 px
- [ ] 邊框 ≥ 2 px
- [ ] 陰影 = 硬投影或無

任一項失守 = 方向偏離，需重審。
