import fs from "node:fs";

const KEY = process.env.FISH_AUDIO_API_KEY;
const audio = fs.readFileSync("source.m4a");
const caption = JSON.parse(fs.readFileSync("caption.json", "utf8"));

const fd = new FormData();
fd.append("voices", new Blob([audio], { type: "audio/mp4" }), "ray_interview.m4a");
fd.append("texts", caption.plain_transcript);
fd.append("title", "Ray Mirror Interview (40s)");
fd.append("visibility", "private");
fd.append("type", "tts");
fd.append("train_mode", "fast");

const r = await fetch("https://api.fish.audio/model", {
  method: "POST",
  headers: { Authorization: `Bearer ${KEY}` },
  body: fd,
});
if (!r.ok) { console.error("clone error:", r.status, await r.text()); process.exit(1); }
const j = await r.json();
const voiceId = j._id || j.id;
fs.writeFileSync("voice_id.txt", voiceId);
console.log("voiceId:", voiceId);
