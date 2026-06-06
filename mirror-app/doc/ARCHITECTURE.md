# Mirror — Voice Personality Pipeline Architecture

> Last updated: 2026-04-17
> Status: Design draft, validated by `experiments/exp-01` & `exp-02`

---

## 0. 核心主張

Mirror 的語音個性化系統由**三層正交模組**組成，跟現有 Instabrain 的 VAD pipeline **疊加**而非取代：

| Layer | 職責 | 改動 | 對應實驗驗證 |
|-------|------|------|------------|
| **L1 Text Rewrite** | 重寫遣詞（hedge / 強動詞 / 語域） | **新增** | `exp-02/03_optimize.mjs` |
| **L2 Strategic Tag** | 策略性插入 Fish bracket tag（非 preserve） | **新增** | `exp-02/05_confidence_ab.mjs`<br>`exp-02/07_humor_ab.mjs` |
| **L3 VAD Pipeline** | Big Five → 8-dim → VAD → 2-4 情緒 tags | **不動**（既有 `vad.ts`） | `instabrain-backend/src/lib/vad.ts` |

原 VAD pipeline **一行不動**。新能力透過 L1/L2 疊加。

---

## 1. 全景資料流

```mermaid
flowchart TD
    U[使用者 Slider<br/>confidence / warmth / humor] --> META[Meta-Slider Resolver]

    META -->|"(a) 推回 Big Five delta"| BF[Big Five<br/>5 raw traits]
    META -->|"(b) 觸發 rewrite"| L1
    META -->|"(c) 指定 tag 陣營"| L2

    subgraph EXISTING["既有 VAD Pipeline (不動)"]
      BF --> DIMS[PersonaDimensions 8D]
      DIMS --> PVAD[personaToVAD]
      PVAD --> VAD[VAD Vector]
      MF[Mind Filter] -.->|applyFilterOffset| VAD
      HUME[Hume Emotions] -.->|humeToVADOffset| VAD
      VAD --> VTAG[vadToFishTags]
      VTAG --> AMBIENT_TAGS["2-4 情緒 tags<br/>excited / laugh / whisper / sigh"]
    end

    subgraph NEW["新 Mirror 層"]
      SCRIPT[Script Input<br/>文字 or 語音] --> L1[L1 Text Rewrite<br/>Gemini + register rules]
      L1 --> PLAIN[optimized_plain]
      PLAIN --> L2[L2 Strategic Tag<br/>定位 emphasis / measured / warm]
      L2 --> TAGGED[optimized_tagged]
    end

    AMBIENT_TAGS --> MERGE[Tag Merge<br/>VAD ambient + L2 strategic]
    TAGGED --> MERGE
    MERGE --> FISH[Fish Audio S2-Pro TTS<br/>+ voice clone reference_id]
    FISH --> WAV[optimal_personality.wav]
```

---

## 2. 為什麼是三層

### L3 VAD 的強項與極限

**能做**：
- ✅ 決定整段「情緒色調」（開心 / 冷靜 / 憂鬱 / 激動）
- ✅ 跨 Mind Filter 做場景切換（`casual` vs `vulnerable`）
- ✅ 融入 Hume 即時情緒（`humeToVADOffset()`）

**做不到**（`exp-02` 已證實）：
- ❌ 改動文字遣詞（「想要打造」→「正在開發」）
- ❌ 精準定位 `[emphasis]` 在哪個字上
- ❌ 主動**刪除** `[hesitating]` / `[thoughtful]`（VAD 只加不減）
- ❌ 輸出 5+ 個 tag（`vadToFishTags()` 有 `.slice(0, 4)`）

### L1 Text Rewrite 填補 ❌ 第 1 項
### L2 Strategic Tag 填補 ❌ 第 2-4 項

---

## 3. Meta-Slider → Big Five Delta 映射

使用者拉動 Tier 1 slider 時，**不直接改 PersonaDimensions**，而是推回 Big Five：

| Slider | Big Five 映射（每 +1 slider） |
|--------|----------------------------|
| **confidence** | C +3, N −3, E +2 |
| **warmth** | A +4, E +1 |
| **humor** | O +3, E +2 |
| directness | C +3, A −2 |
| emotional_depth | N +2, O +2, C −1 |

然後讓 `bigFiveToDimensions()` → `personaToVAD()` 自己走下去，**VAD 層完全不知道上面多了 slider**。

```typescript
// mirror-app/lib/persona/meta-slider.ts  (新檔)
export function metaSliderToBigFive(
  base: BigFiveInput,
  deltas: { confidence?: number; warmth?: number; humor?: number }
): BigFiveInput {
  const d = deltas;
  return {
    openness:          clamp(base.openness          + 3 * (d.humor ?? 0)),
    conscientiousness: clamp(base.conscientiousness + 3 * (d.confidence ?? 0)),
    extraversion:      clamp(base.extraversion      + 2 * (d.confidence ?? 0)
                                                     + 1 * (d.warmth ?? 0)
                                                     + 2 * (d.humor ?? 0)),
    agreeableness:     clamp(base.agreeableness     + 4 * (d.warmth ?? 0)),
    neuroticism:       clamp(base.neuroticism       - 3 * (d.confidence ?? 0)),
  };
}
```

---

## 4. L1 Text Rewrite 介面

```typescript
// mirror-app/lib/persona/rewrite.ts  (新檔)
export interface RewriteInput {
  plain_transcript: string;   // 從 voice caption 來
  current_style: StyleSignature;  // Gemini caption 輸出
  target: { confidence?: number; warmth?: number; humor?: number };
  scenario?: 'interview' | 'dating' | 'confession' | 'pitch' | 'casual';
}

export interface RewriteOutput {
  optimized_plain: string;
  text_changes: string[];     // 給 UI 顯示「做了什麼改動」
  persona_delta: { from: string; to: string };
}
```

**硬性不變量**（所有 rewrite 共用）：
- 不新增原文沒有的事實
- 保留 ≤1 個自然口頭禪
- 字數 ±30% 以內
- 不改專有名詞（姓名、學校、公司）

---

## 5. L2 Strategic Tag 介面

```typescript
// mirror-app/lib/persona/strategic-tag.ts  (新檔)
export interface StrategicTagInput {
  optimized_plain: string;
  target: { confidence?: number; warmth?: number; humor?: number };
  ambient_tags_from_vad: string[];   // L3 輸出的 2-4 個情緒 tag
}

export interface StrategicTagOutput {
  tagged: string;           // 餵給 Fish 的最終字串
  strategy: string[];       // 給 UI 顯示「這個 tag 為什麼放這」
}
```

**Tag 陣營總表**（驗證於 exp-02）：

| 軸 | Low 陣營 | High 陣營 |
|---|---|---|
| confidence | `hesitating` `thoughtful` `pause` `soft` | `measured` `emphasis` `loud` |
| warmth | `cold` `flat-intonation` | `warm` `chuckle` |
| humor | `cold` `measured` `flat-intonation` | `warm` `chuckle` `excited` |

**Sanitization**（必做）：送出前用 `/\[\/[a-z-]+\]/g` 清掉 LLM 可能誤加的 closing tag（Fish S2-Pro 不支援）。

---

## 6. Merge Strategy（L2 strategic + L3 ambient）

兩邊都可能輸出 tag，需要合併規則：

```
優先序：L2 Strategic > L3 VAD Ambient

1. L2 輸出的 [emphasis] 落在具體位置（詞後） — 保留
2. L3 的 ambient tag 沒有位置 — 插在句首作情緒 seasoning
3. 若同一位置出現衝突（L2=[measured], L3=[excited]）— L2 贏
4. 總 tag 數上限 = 8（Fish S2-Pro 建議）
```

---

## 7. Tag 到 Fish TTS 的最終調用

```typescript
// mirror-app/lib/tts/fish.ts  (新檔)
const response = await fetch('https://api.fish.audio/v1/tts', {
  method: 'POST',
  headers: {
    Authorization: `Bearer ${FISH_AUDIO_API_KEY}`,
    'Content-Type': 'application/json',
    model: 's2-pro',
  },
  body: JSON.stringify({
    text: sanitize(mergedTagged),    // 清掉 [/tag] closing
    reference_id: userVoiceId,        // Profile 頁設定的 voice clone
    format: 'wav',
    latency: 'balanced',
    chunk_length: 200,
    // temperature / top_p 預設（之前實驗顯示降低會掉 energy）
  }),
});
```

---

## 8. UI 曝露策略（Profile 頁 slider）

### Tier 1 — 永遠可見（3 個）
| Slider | 使用者語意 | 驗證 |
|---|---|---|
| **Confidence** | 自信 / 猶豫 | ✅ exp-02 confidence_0 vs confidence_10 |
| **Warmth** | 溫暖 / 疏離 | 待驗證（下一個 A/B） |
| **Humor** | 風趣 / 正式 | ✅ exp-02 humor_0 vs humor_10 |

### Tier 2 — Advanced 摺疊（預設收起）
- Directness、Emotional Depth、Pace

### Tier 3 — 不讓使用者動（AI 自動推）
- Big Five 5 個 raw 分數（從 voice base 分析出，只顯示不可改）

**理由**見 `doc/persona-slider-ux-rationale.md`（待寫）或本專案 Claude Code 對話 2026-04-17。

---

## 9. 檔案分工

```
instabrain/
├── instabrain-backend/
│   └── src/lib/
│       ├── vad.ts                      ← ✅ 不動（L3 保留）
│       ├── voice/
│       │   ├── big-five-mapping.ts     ← ✅ 不動
│       │   ├── caption.ts              ← ✅ 不動
│       │   ├── post-processing.ts      ← ✅ 不動
│       │   └── aggregate.ts            ← ✅ 不動
│       └── gemini.ts                   ← ✅ 不動
│
└── mirror-app/                         ← 🆕 Mirror 新 app
    ├── lib/
    │   └── persona/
    │       ├── meta-slider.ts          ← 🆕 slider → Big Five delta
    │       ├── rewrite.ts              ← 🆕 L1 Text Rewrite
    │       ├── strategic-tag.ts        ← 🆕 L2 Strategic Tag
    │       └── merge-tags.ts           ← 🆕 L2 × L3 merge
    ├── lib/tts/
    │   └── fish.ts                     ← 🆕 Fish 包裝（含 sanitize）
    ├── app/
    │   ├── profile/                    ← 🆕 Tier 1/2/3 slider UI
    │   ├── script-studio/              ← 🆕 文字 / 語音輸入 → rewrite 預覽
    │   └── simulation/                 ← 🆕 對照 + clone playback
    └── experiments/
        ├── exp-01/                     ← Ray clip-01，confidence rewrite
        ├── exp-02/                     ← interview_test，confidence + humor A/B
        └── (future) exp-03/            ← warmth A/B（待做）
```

---

## 10. 待驗證項目（下一步實驗）

| 實驗 | 目的 | 優先級 |
|---|---|---|
| warmth A/B | 驗證 warmth 與 humor 是否真的正交 | P0 |
| directness A/B | 驗證 directness 與 confidence 是否高度重疊（若重疊 → 不上 Tier 1） | P1 |
| confidence=7 vs 10 | 找出「自信但不 aggressive」的甜蜜點 | P1 |
| Merge 衝突 | L2=`[measured]` vs L3=`[excited]` 在同位置的實際表現 | P2 |
| Scenario overlay | 同一 baseline 在 interview vs dating 的 delta 是否合理 | P2 |

---

## 11. 歷史脈絡

- **既有 voice_signature pipeline** 設計目的是**描述** Ray 現在是誰（Instagram 式的克隆）
- **Mirror 新增的 L1+L2** 設計目的是**規範** Ray 想成為誰（Mirror 式的優化）
- 兩者共用同一個 voice clone / TTS 後端，但**意圖相反**（preserve vs transform）
- 這個設計讓 Mirror 可以無縫接回 Instabrain 生態系（如：Mind Post 時用 preserve，Mirror 練習時用 transform）
