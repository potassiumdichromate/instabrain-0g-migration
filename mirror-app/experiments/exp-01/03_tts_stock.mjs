import fs from "node:fs";

const KEY = process.env.FISH_AUDIO_API_KEY;
const optimized = fs.readFileSync("transcript_optimized.txt", "utf8").trim();

// stock voice = 不給 reference_id，讓 Fish Audio S2-Pro 用預設中文 voice
const body = {
  text: optimized,
  format: "wav",
  latency: "balanced",
  chunk_length: 200,
};

const r = await fetch("https://api.fish.audio/v1/tts", {
  method: "POST",
  headers: {
    Authorization: `Bearer ${KEY}`,
    "Content-Type": "application/json",
    model: "s2-pro",
  },
  body: JSON.stringify(body),
});

if (!r.ok) {
  console.error("Fish TTS error:", r.status, await r.text());
  process.exit(1);
}
const buf = Buffer.from(await r.arrayBuffer());
fs.writeFileSync("tts.wav", buf);
console.log(`tts.wav written (${buf.length} bytes)`);
