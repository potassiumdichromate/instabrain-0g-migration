import fs from "node:fs";

const KEY = process.env.GEMINI_API_KEY;
if (!KEY) throw new Error("GEMINI_API_KEY missing");

const CANONICAL_TAGS = [
  "thoughtful","excited","melancholy","nervous","warm","cold",
  "whisper","pause","chuckle","laugh","sigh","inhale","exhale",
  "emphasis","hesitating","rushed","measured",
  "soft","loud",
  "rising-intonation","falling-intonation","flat-intonation",
];

const VOICE_CAPTION_PROMPT = `You are a voice style annotator. Listen to the audio and re-emit its transcript with inline style tags at positions where you hear the corresponding acoustic event.

Rules:
1. Prefer tags from: ${CANONICAL_TAGS.join(", ")}
2. Every tag must include a timestamp in [MM:SS] format immediately before it.
3. Output strict JSON only:
{
  "plain_transcript": "...",
  "tagged_transcript": "[00:03][thoughtful] So I ... [00:07][pause]...",
  "events": [{"time":"00:03","tag":"thoughtful","evidence":"slow onset, falling F0"}],
  "style_signature": { "dominant_tags": ["..."], "pace": "slow|measured|brisk|variable", "energy_arc": "rising|falling|flat|oscillating" }
}
4. Transcript MUST be 繁體中文 if audio is Mandarin.
5. [emphasis] = single word stress. [excited] = whole-utterance high arousal.
6. Distinguish [pause] (silence) from [thoughtful] (hum) from [hesitating] (halting).`;

const bytes = fs.readFileSync("source.m4a");
const b64 = bytes.toString("base64");

const body = {
  contents: [{
    parts: [
      { inline_data: { mime_type: "audio/mp4", data: b64 } },
      { text: VOICE_CAPTION_PROMPT },
    ]
  }],
  generationConfig: { responseMimeType: "application/json", temperature: 0.2 },
};

const r = await fetch(
  `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${KEY}`,
  { method:"POST", headers:{"Content-Type":"application/json"}, body: JSON.stringify(body) }
);
const j = await r.json();
if (!r.ok) { console.error(JSON.stringify(j,null,2)); process.exit(1); }
const txt = j.candidates?.[0]?.content?.parts?.[0]?.text ?? "";
const caption = JSON.parse(txt);
fs.writeFileSync("caption.json", JSON.stringify(caption, null, 2));
console.log("PLAIN TRANSCRIPT:\n" + caption.plain_transcript);
console.log("\nTAGGED TRANSCRIPT:\n" + caption.tagged_transcript);
console.log("\nSTYLE SIGNATURE:", JSON.stringify(caption.style_signature));
console.log("\nEVENTS:", caption.events?.length ?? 0, "—", (caption.events ?? []).map(e => e.tag).join(", "));
