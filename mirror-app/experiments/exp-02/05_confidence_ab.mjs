import fs from "node:fs";

const GEMINI = process.env.GEMINI_API_KEY;
const FISH = process.env.FISH_AUDIO_API_KEY;
const caption = JSON.parse(fs.readFileSync("caption.json","utf8"));
const voiceId = fs.readFileSync("voice_id.txt","utf8").trim();
const original = caption.plain_transcript.trim();

/**
 * Confidence 在這個系統裡實際控制「兩個層」：
 *   L1 文字層：改寫方向（加/去 hedge、弱/強動詞、試探/宣告）
 *   L2 韻律層：Fish S2-Pro bracket tag 的「陣營」選擇
 *       低自信陣營: [hesitating] [thoughtful] [pause] [soft] [nervous]
 *       高自信陣營: [measured] [emphasis] [loud]（搭配 sentence-final falling）
 *
 * 這次做純粹 A/B：其他全部固定（同 voice clone、同 Fish 預設 TTS 參數），
 * 只讓 confidence = 0 vs confidence = 10。
 */

const SYS_CONFIDENCE = (level) => `你是 Mirror 的「自信度 dial」優化器。
當前 confidence 設定 = ${level} / 10

【意義】
  0 = 極度不自信：試探、猶豫、退縮、不敢斷言，充滿 hedge
 10 = 極度自信：宣告、直述、強動詞、無 hedge、聲學上強調關鍵字

【文字層規則 L1】
confidence=0:
  - 大量插入 hedge：「其實」「可能」「我想」「好像」「應該」「還有」「然後」
  - 弱動詞:「想要」「希望」「覺得」「試試看」
  - 句尾留尾巴：「吧」「之類的」「啦」
  - 容許語法鬆散、重複、插入 filler
  - 可比原文長 +30%（加了 hedge）

confidence=10:
  - 完全刪除 hedge（「然後」「還有」「希望」「想要」等）
  - 強動詞 + 明確主語：「是」「正在」「負責」「確信」
  - 直述句結尾，不加尾巴
  - 字數 ±15% 以內
  - 保留原文所有事實，禁止加料

【韻律層規則 L2 — 你必須輸出 Fish S2-Pro bracket tags 在適當位置】
confidence=0:
  - 至少 3 個 [hesitating] 在子句開頭
  - 至少 2 個 [thoughtful] 在事實宣告前
  - 至少 2 個 [soft] 標記整段低聲
  - 至少 1 個 [pause]
  - 禁用: [measured] [emphasis] [loud] [excited]

confidence=10:
  - 開頭插 1 個 [measured]
  - 4-6 個 [emphasis] 落在身份關鍵詞（名字/學校/實驗室/專題名/動詞）
  - 1 個 [loud] 標記最重要的自我宣言（「正在開發」「確信」之類）
  - 禁用: [hesitating] [thoughtful] [pause] [soft] [nervous]

【輸出 — 一行 JSON】
{
  "level": ${level},
  "plain": "改寫後純文字",
  "tagged": "改寫後含 bracket tag 的文字（直接餵 Fish TTS）",
  "logic_applied": ["具體做了什麼（≤4 條中文）"]
}`;

async function optimize(level) {
  const body = {
    contents: [{ parts: [{ text: `原文：\n${original}\n\n輸出 JSON。` }] }],
    systemInstruction: { parts: [{ text: SYS_CONFIDENCE(level) }] },
    generationConfig: { responseMimeType: "application/json", temperature: 0.3 },
  };
  const r = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${GEMINI}`,
    { method:"POST", headers:{"Content-Type":"application/json"}, body: JSON.stringify(body) }
  );
  const j = await r.json();
  if (!r.ok) { console.error(JSON.stringify(j,null,2)); process.exit(1); }
  return JSON.parse(j.candidates?.[0]?.content?.parts?.[0]?.text ?? "{}");
}

async function tts(text, outFile) {
  // 重點：其他變數全部 Fish 預設（不傳 temperature / top_p）
  const body = {
    text,
    reference_id: voiceId,
    format: "wav",
    latency: "balanced",
    chunk_length: 200,
  };
  const r = await fetch("https://api.fish.audio/v1/tts", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${FISH}`,
      "Content-Type": "application/json",
      model: "s2-pro",
    },
    body: JSON.stringify(body),
  });
  if (!r.ok) { console.error(outFile, "error:", r.status, await r.text()); process.exit(1); }
  const buf = Buffer.from(await r.arrayBuffer());
  fs.writeFileSync(outFile, buf);
  return buf.length;
}

console.log("=== RUNNING CONFIDENCE A/B ===\n");

const lo = await optimize(0);
fs.writeFileSync("conf_0.json", JSON.stringify(lo, null, 2));
console.log(`[confidence = 0]`);
console.log("PLAIN :", lo.plain);
console.log("TAGGED:", lo.tagged);
console.log("LOGIC :");
for (const l of lo.logic_applied) console.log("  -", l);

const hi = await optimize(10);
fs.writeFileSync("conf_10.json", JSON.stringify(hi, null, 2));
console.log(`\n[confidence = 10]`);
console.log("PLAIN :", hi.plain);
console.log("TAGGED:", hi.tagged);
console.log("LOGIC :");
for (const l of hi.logic_applied) console.log("  -", l);

console.log("\n=== SYNTHESIZING ===\n");
const sz0  = await tts(lo.tagged, "confidence_0.wav");
console.log(`✓ confidence_0.wav   (${sz0} bytes)`);
const sz10 = await tts(hi.tagged, "confidence_10.wav");
console.log(`✓ confidence_10.wav  (${sz10} bytes)`);
