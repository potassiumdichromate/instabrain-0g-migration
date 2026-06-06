import fs from "node:fs";

const KEY = process.env.GEMINI_API_KEY;
const original = fs.readFileSync("transcript_original.txt", "utf8").trim();

const systemPrompt = `你是 "Mirror" 的表達優化器。任務：在**完全保留原意與事實**的前提下，把使用者原本的一句話重寫成「更自信」版本。

【自信化規則 — 硬性】
1. 語氣：把試探/猶豫語氣 (「其實…」「可能…」「我想…」「好像…」) 改為直述句
2. 填充詞：去掉不必要的虛詞（「呃」「那個」「就是」）但允許保留 1 個自然口頭禪
3. 動詞：弱動詞改強動詞（「沒有看過」→「還沒讀過」「選擇不讀」依語境）
4. 主語：被動/隱藏主語改為明確「我」
5. 結構：一句話以「事實陳述 → 立場」順序組織
6. 長度：不可超過原句字數 +30%
7. 嚴禁：不新增原文沒有的資訊、立場或情緒

【輸出格式】
只輸出一行 JSON，欄位：
{
  "optimized": "優化後中文",
  "adjustments": ["做了什麼調整的條列（中文、簡短、≤5 條）"]
}
不要 markdown code fence，不要解釋。`;

const body = {
  contents: [{ parts: [{ text: `原句：${original}\n\n請輸出 JSON。` }] }],
  systemInstruction: { parts: [{ text: systemPrompt }] },
  generationConfig: { temperature: 0.4, responseMimeType: "application/json" }
};

const r = await fetch(
  `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${KEY}`,
  { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }
);
const j = await r.json();
if (!r.ok) { console.error(JSON.stringify(j, null, 2)); process.exit(1); }
const raw = j.candidates?.[0]?.content?.parts?.[0]?.text?.trim() ?? "";
const parsed = JSON.parse(raw);
fs.writeFileSync("transcript_optimized.txt", parsed.optimized);
fs.writeFileSync("adjustments.json", JSON.stringify(parsed, null, 2));
console.log("OPTIMIZED:\n" + parsed.optimized);
console.log("\nADJUSTMENTS:");
for (const a of parsed.adjustments) console.log("  -", a);
