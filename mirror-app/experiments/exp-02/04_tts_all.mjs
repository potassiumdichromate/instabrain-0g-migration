import fs from "node:fs";

const KEY = process.env.FISH_AUDIO_API_KEY;
const caption = JSON.parse(fs.readFileSync("caption.json","utf8"));
const optimized = JSON.parse(fs.readFileSync("optimized.json","utf8"));
const voiceId = fs.readFileSync("voice_id.txt","utf8").trim();

async function tts({ text, outFile, referenceId, temperature, top_p, label }) {
  const body = { text, format: "wav", latency: "balanced", chunk_length: 200 };
  if (referenceId) body.reference_id = referenceId;
  if (temperature !== undefined) body.temperature = temperature;
  if (top_p !== undefined) body.top_p = top_p;

  const r = await fetch("https://api.fish.audio/v1/tts", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${KEY}`,
      "Content-Type": "application/json",
      model: "s2-pro",
    },
    body: JSON.stringify(body),
  });
  if (!r.ok) { console.error(`${label} error:`, r.status, await r.text()); process.exit(1); }
  const buf = Buffer.from(await r.arrayBuffer());
  fs.writeFileSync(outFile, buf);
  console.log(`✓ ${label.padEnd(32)} → ${outFile} (${buf.length} bytes)`);
}

// Output 2: stock voice + original plain (對照組：證明光靠 TTS 做不成 Mirror)
await tts({
  label: "tts.wav (stock)",
  outFile: "tts.wav",
  text: caption.plain_transcript,
});

// Output 3: voice_signature_tts.wav — 既有 pipeline（Ray 聲音 + 保留 Ray 原本的韻律節奏）
await tts({
  label: "voice_signature_tts.wav (existing)",
  outFile: "voice_signature_tts.wav",
  text: caption.tagged_transcript,
  referenceId: voiceId,
});

// Output 4: optimal_personality.wav — 新 pipeline
//   (a) 文字已被重寫為自信版本 (optimized.optimized_plain)
//   (b) prosody tag 是策略性插入（[measured] 開頭 + [emphasis] 關鍵名詞），
//       而非 preserve Ray 原本的 [thoughtful]/[pause]/[hesitating]
//   (c) temperature 0.5 / top_p 0.65：降低 variance，讓輸出更穩定果斷
await tts({
  label: "optimal_personality.wav (new)",
  outFile: "optimal_personality.wav",
  text: optimized.optimized_tagged,
  referenceId: voiceId,
  temperature: 0.5,
  top_p: 0.65,
});
