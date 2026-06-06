import fs from "node:fs";

const FISH = process.env.FISH_AUDIO_API_KEY;
const voiceId = fs.readFileSync("voice_id.txt","utf8").trim();
const hi = JSON.parse(fs.readFileSync("conf_10.json","utf8"));

// Fish S2-Pro 的 bracket tag 是 point marker，不支援 [/tag] 結尾形式。
// LLM 自行加了 [/emphasis] [/loud]，會被當純文字唸出來。全部刪掉。
const clean = hi.tagged.replace(/\[\/[a-z-]+\]/g, "");
fs.writeFileSync("conf_10_clean_tagged.txt", clean);
console.log("CLEANED TAGGED:\n" + clean);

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
if (!r.ok) { console.error("error:", r.status, await r.text()); process.exit(1); }
const buf = Buffer.from(await r.arrayBuffer());
fs.writeFileSync("confidence_10.wav", buf);
console.log(`✓ confidence_10.wav regenerated (${buf.length} bytes)`);
