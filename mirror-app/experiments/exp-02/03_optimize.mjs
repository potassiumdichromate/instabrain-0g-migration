import fs from "node:fs";

const KEY = process.env.GEMINI_API_KEY;
const caption = JSON.parse(fs.readFileSync("caption.json", "utf8"));
const original = caption.plain_transcript.trim();
const currentStyle = caption.style_signature;

/**
 * 新流程（別於既有 voice_signature pipeline）：
 *
 * 既有 pipeline:
 *   - tagged_transcript 描述 Ray 「實際」怎麼講 → 直接餵 Fish TTS
 *   - 保留 Ray 的猶豫、停頓、思考語氣（faithful replay）
 *
 * 新 pipeline 做三件事：
 *   (a) 文字層：LLM 改寫為「自信版本」（保留原意）
 *   (b) 韻律層：不 preserve，改為 prescriptive 策略插 tag
 *       - 刪除 [thoughtful] [hesitating] [pause]-in-middle
 *       - 開頭插 [measured]
 *       - 關鍵名詞（名字、學校、實驗室、專題）插 [emphasis]
 *       - 句尾保留 [falling-intonation]（陳述句不該上揚）
 *   (c) Persona delta: 告訴 LLM 「當前 style = thoughtful/pause/flat，
 *       目標 style = measured/emphasis/steady」，讓 rewrite 針對此差距優化
 */

const sys = `你是 Mirror 的「自信優化器」。你有兩個任務：

任務 A — 文字重寫
在完全保留事實與原意的前提下，把使用者原本的面試自我介紹重寫成更自信版本。
硬性規則：
  1. 去掉試探詞（「然後」「想要」「希望」「還有」作為連接）改為陳述句
  2. 弱動詞改強動詞（「就讀」→「目前為…學生」可保留，但「想要打造」→「正在打造」）
  3. 不新增原文沒有的資訊、成就、年資
  4. 每句主語要明確
  5. 字數 ±30% 以內
  6. 保留「謝謝」結尾

任務 B — 策略性韻律標記
基於分析：使用者當前風格為 ${JSON.stringify(currentStyle)}
目標風格：自信 = measured pacing + emphasis on key claims + no hesitation markers
在重寫後的文字裡，於適當位置插入 Fish Audio S2-Pro bracket tags：
  - 開頭第一句前插 [measured]
  - 身分關鍵詞（名字 / 學校 / 實驗室 / 專題名稱）前插 [emphasis]
  - 句尾不主動加 falling-intonation（Fish 會自然處理陳述句）
  - 禁止插入：[thoughtful] [hesitating] [pause] [nervous]
  - 標記數量上限：4 個 emphasis + 1 個 measured

輸出格式（一行 JSON，無 markdown）：
{
  "optimized_plain": "重寫後純文字",
  "optimized_tagged": "重寫後含韻律標記的文字（直接餵給 Fish TTS）",
  "text_changes": ["做了什麼文字調整（≤5 條中文）"],
  "prosody_strategy": ["為什麼這樣打 tag（≤3 條中文）"],
  "persona_delta": { "from": "thoughtful/pause/flat", "to": "measured/emphasis/steady" }
}`;

const body = {
  contents: [{ parts: [{ text: `原文：\n${original}\n\n請輸出 JSON。` }] }],
  systemInstruction: { parts: [{ text: sys }] },
  generationConfig: { responseMimeType: "application/json", temperature: 0.35 },
};

const r = await fetch(
  `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${KEY}`,
  { method:"POST", headers:{"Content-Type":"application/json"}, body: JSON.stringify(body) }
);
const j = await r.json();
if (!r.ok) { console.error(JSON.stringify(j,null,2)); process.exit(1); }
const out = JSON.parse(j.candidates?.[0]?.content?.parts?.[0]?.text ?? "{}");
fs.writeFileSync("optimized.json", JSON.stringify(out, null, 2));
console.log("=== OPTIMIZED PLAIN ===\n" + out.optimized_plain);
console.log("\n=== OPTIMIZED TAGGED ===\n" + out.optimized_tagged);
console.log("\n=== TEXT CHANGES ===");
for (const c of out.text_changes) console.log("  -", c);
console.log("\n=== PROSODY STRATEGY ===");
for (const s of out.prosody_strategy) console.log("  -", s);
console.log("\n=== PERSONA DELTA ===", out.persona_delta);
