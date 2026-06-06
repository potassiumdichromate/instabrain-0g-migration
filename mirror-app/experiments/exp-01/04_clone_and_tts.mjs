import fs from "node:fs";

const KEY = process.env.FISH_AUDIO_API_KEY;
const optimized = fs.readFileSync("transcript_optimized.txt", "utf8").trim();
const refAudio = fs.readFileSync("source.m4a");
const refTranscript = fs.readFileSync("transcript_original.txt", "utf8").trim();

// --- Step A: 建立 voice clone model ---
const fd = new FormData();
fd.append("voices", new Blob([refAudio], { type: "audio/mp4" }), "ray_sample.m4a");
fd.append("texts", refTranscript);
fd.append("title", "Ray Mirror Exp-01");
fd.append("visibility", "private");
fd.append("type", "tts");
fd.append("train_mode", "fast");

const cloneRes = await fetch("https://api.fish.audio/model", {
  method: "POST",
  headers: { Authorization: `Bearer ${KEY}` },
  body: fd,
});
if (!cloneRes.ok) {
  console.error("clone error:", cloneRes.status, await cloneRes.text());
  process.exit(1);
}
const cloneJson = await cloneRes.json();
const voiceId = cloneJson._id || cloneJson.id;
fs.writeFileSync("voice_id.txt", voiceId);
console.log("voiceId:", voiceId);

// --- Step B: 用 Ray 的聲音 + 自信韻律標記合成 ---
// S2-Pro 支援 [bracket] prosody tag。自信腔調 = measured pacing + subtle emphasis + 不要 rushed
const personalityPrompt =
  `[measured] ${optimized.replace("：", "。[emphasis] ")}`;

fs.writeFileSync("tts_text_personality.txt", personalityPrompt);

const ttsBody = {
  text: personalityPrompt,
  reference_id: voiceId,
  format: "wav",
  latency: "balanced",
  chunk_length: 200,
  temperature: 0.65,
  top_p: 0.7,
};

const ttsRes = await fetch("https://api.fish.audio/v1/tts", {
  method: "POST",
  headers: {
    Authorization: `Bearer ${KEY}`,
    "Content-Type": "application/json",
    model: "s2-pro",
  },
  body: JSON.stringify(ttsBody),
});
if (!ttsRes.ok) {
  console.error("tts error:", ttsRes.status, await ttsRes.text());
  process.exit(1);
}
const buf = Buffer.from(await ttsRes.arrayBuffer());
fs.writeFileSync("optimal_personality.wav", buf);
console.log(`optimal_personality.wav written (${buf.length} bytes)`);
