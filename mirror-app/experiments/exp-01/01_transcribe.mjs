import fs from "node:fs";
import path from "node:path";

const KEY = process.env.GEMINI_API_KEY;
if (!KEY) throw new Error("GEMINI_API_KEY missing");

const audioPath = path.resolve("source.m4a");
const audioB64 = fs.readFileSync(audioPath).toString("base64");

const body = {
  contents: [{
    parts: [
      { inline_data: { mime_type: "audio/mp4", data: audioB64 } },
      { text: "請把這段中文語音逐字轉錄成繁體中文。只輸出純文字逐字稿，不要加任何說明、標點解釋、時間戳或語氣標記。保留原說話者的口語填充詞（例如『呃』『其實』『那個』等）不要美化。" }
    ]
  }]
};

const r = await fetch(
  `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${KEY}`,
  { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }
);
const j = await r.json();
if (!r.ok) { console.error(JSON.stringify(j, null, 2)); process.exit(1); }
const text = j.candidates?.[0]?.content?.parts?.[0]?.text?.trim() ?? "";
fs.writeFileSync("transcript_original.txt", text);
console.log("ORIGINAL:\n" + text);
