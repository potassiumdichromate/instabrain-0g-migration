import fs from "node:fs";

const GEMINI = process.env.GEMINI_API_KEY;
const FISH = process.env.FISH_AUDIO_API_KEY;
const caption = JSON.parse(fs.readFileSync("caption.json","utf8"));
const voiceId = fs.readFileSync("voice_id.txt","utf8").trim();
const original = caption.plain_transcript.trim();

/**
 * Humor dial 實際在控制什麼：
 *
 * L1 文字層（語域 register + 框架 framing）
 *   humor=0:  正式/書面/公事公辦；不加自我調侃；不用 contraction
 *   humor=10: 口語/輕鬆/self-aware；加幽默括號式旁白；不加新事實
 *   共同限制：不可新增原文沒有的成就或人物
 *
 * L2 韻律層（Fish S2-Pro tag 陣營）
 *   低幽默陣營: [cold] [measured] [flat-intonation] [falling-intonation]
 *   高幽默陣營: [warm] [chuckle] [excited] [rising-intonation] + 節制的 [emphasis]
 *
 * 控制變因：
 *   ✓ voice clone 相同（Ray 40s sample）
 *   ✓ Fish TTS 參數相同（預設 temperature/top_p）
 *   ✗ 只改 L1 + L2
 */

const SYS_HUMOR = (level) => `你是 Mirror 的「幽默感 dial」優化器。
當前 humor 設定 = ${level} / 10

【語義】
 0 = 冷靜正式：專業、書面、零幽默、沒有溫度
10 = 溫暖風趣：口語、自我覺察、偶爾玩笑、有人味但不油膩

【內容保真硬規則 — 兩邊都要遵守】
- 不可新增原文沒有的事實、職稱、成就、故事
- 核心事實必須保留：姓名、學校、科系、實驗室、在做語音模型、希望符合公司期待
- 不可把面試自我介紹變成脫口秀

【文字層 L1】
humor=0:
  - 使用書面正式詞彙（「本人」「致力於」「目前就讀」「貴公司」）
  - 不用 contraction、不用「啦/耶/欸」、不用口語尾巴
  - 結構規整、邏輯嚴謹、一句一事實
  - 去掉任何「親和」感

humor=10:
  - 口語化詞彙（「我」取代「本人」）
  - 容許 1 個自嘲/自我覺察的小玩笑，但必須基於原文事實
    例：研究人機互動 → 「所以對，我是那種天天跟電腦講話也樂在其中的人」
  - 容許溫暖收尾：「希望有機會聊聊」「很期待跟大家認識」之類（不加新事實，是社交 phrasing）
  - 保留 contraction 與輕鬆節奏
  - 禁止網路梗、emoji、翻白眼語氣、冒犯性玩笑

【韻律層 L2 — Fish S2-Pro bracket tag】
humor=0:
  - 必用 [measured] 開頭 × 1
  - 必用 [cold] 或 [flat-intonation] × 1
  - 句尾維持自然（不主動標 falling-intonation，Fish 會處理）
  - 禁用: [warm] [chuckle] [laugh] [excited] [rising-intonation]

humor=10:
  - 開頭用 [warm] × 1（溫暖起手）
  - 若有自嘲句 → 該句後接 [chuckle] × 1（最多 2）
  - 1 個 [excited] 放在最有興致的那句（通常是講自己在做什麼）
  - 禁用: [cold] [flat-intonation] [measured] [hesitating]
  - 不可連續兩個 [chuckle]

【輸出格式 — 一行 JSON，不要 markdown，不要 closing tags 如 [/warm]】
{
  "level": ${level},
  "plain": "改寫後純文字",
  "tagged": "含 Fish bracket tag 的文字，tag 只出現一次做 point marker，絕對不要 [/xxx]",
  "logic_applied": ["具體做了什麼（≤4 條中文）"]
}`;

async function optimize(level) {
  const body = {
    contents: [{ parts: [{ text: `原文：\n${original}\n\n輸出 JSON。` }] }],
    systemInstruction: { parts: [{ text: SYS_HUMOR(level) }] },
    generationConfig: { responseMimeType: "application/json", temperature: 0.5 },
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
  // 防呆：若 LLM 仍冒出 [/tag]，在送出前 sanitize
  const clean = text.replace(/\[\/[a-z-]+\]/g, "");
  const body = {
    text: clean,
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
  return { size: buf.length, tagged: clean };
}

console.log("=== HUMOR A/B ===\n");

const lo = await optimize(0);
fs.writeFileSync("humor_0.json", JSON.stringify(lo, null, 2));
console.log(`[humor = 0]`);
console.log("PLAIN :", lo.plain);
console.log("TAGGED:", lo.tagged);
console.log("LOGIC :");
for (const l of lo.logic_applied) console.log("  -", l);

const hi = await optimize(10);
fs.writeFileSync("humor_10.json", JSON.stringify(hi, null, 2));
console.log(`\n[humor = 10]`);
console.log("PLAIN :", hi.plain);
console.log("TAGGED:", hi.tagged);
console.log("LOGIC :");
for (const l of hi.logic_applied) console.log("  -", l);

console.log("\n=== SYNTHESIZING ===\n");
const r0  = await tts(lo.tagged, "humor_0.wav");
console.log(`✓ humor_0.wav   (${r0.size} bytes)`);
const r10 = await tts(hi.tagged, "humor_10.wav");
console.log(`✓ humor_10.wav  (${r10.size} bytes)`);
