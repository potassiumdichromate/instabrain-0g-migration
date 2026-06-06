/**
 * calibrate-joker-full.mjs
 *
 * Computation-only script (no Supabase SDK needed).
 * Outputs all results to calibrate-joker-results.json for MCP-based DB insertion.
 *
 * Pipeline:
 *   Phase 1 — Fish Audio  : re-train voice clone with all MP4s → new voice_id
 *   Phase 2 — Transcribe  : Gemini Files API → plain_transcript per clip
 *   Phase 3 — Persona     : aggregate transcripts → Gemini persona calibration
 *   Phase 4 — Memories    : Gemini memory extraction per transcript
 *
 * Usage:
 *   cd instabrain-backend
 *   node scripts/calibrate-joker-full.mjs
 *
 * Requires: ffmpeg in PATH, .env.local with GEMINI_API_KEY + FISH_AUDIO_API_KEY
 */

import { execSync } from 'child_process';
import {
  readdirSync, statSync, readFileSync, mkdirSync,
  existsSync, rmSync, writeFileSync,
} from 'fs';
import { join, dirname, basename } from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, FileState } from '@google/genai';
import crypto from 'crypto';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');
const SAMPLES_DIR = join(ROOT, '..', 'mirror-app', 'experiments', 'joker-voice-samples');
const TMP_DIR = join(__dirname, '.tmp-calibrate-audio');
const RESULTS_PATH = join(__dirname, 'calibrate-joker-results.json');

const JOKER_UID = 'd9352591-3226-4d67-8924-77b3d2282faa';

// ── Load env ──────────────────────────────────────────────────────────────────

const envContent = readFileSync(join(ROOT, '.env.local'), 'utf-8');
const getEnv = (key) => {
  const m = envContent.match(new RegExp(`${key}\\s*=\\s*["']?([^"'\\n\\\\]+)`));
  return m ? m[1].trim() : (process.env[key] ?? '');
};

const GEMINI_API_KEY = getEnv('GEMINI_API_KEY');
const FISH_API_KEY   = getEnv('FISH_AUDIO_API_KEY');

for (const [k, v] of [['GEMINI_API_KEY', GEMINI_API_KEY], ['FISH_AUDIO_API_KEY', FISH_API_KEY]]) {
  if (!v) { console.error(`❌  Missing env: ${k}`); process.exit(1); }
}
console.log('✅  Env loaded (Gemini + Fish Audio)');

const ai = new GoogleGenAI({ apiKey: GEMINI_API_KEY });

// ── Helpers ───────────────────────────────────────────────────────────────────

function sep(label) { console.log(`\n${'═'.repeat(60)}\n  ${label}\n${'═'.repeat(60)}`); }

async function waitForActive(file, timeoutMs = 90_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const f = await ai.files.get({ name: file.name });
    if (f.state === FileState.ACTIVE) return f;
    if (f.state === FileState.FAILED) throw new Error(`Gemini file ${f.name} processing failed`);
    await new Promise(r => setTimeout(r, 2000));
  }
  throw new Error(`Gemini file ${file.name} timed out`);
}

function getMp4Duration(mp4Path) {
  try {
    return parseFloat(
      execSync(`ffprobe -v error -show_entries format=duration -of csv=p=0 "${mp4Path}"`,
        { stdio: ['pipe', 'pipe', 'pipe'] }).toString().trim()
    ) || 0;
  } catch { return 0; }
}

// ── Phase 1: Fish Audio ───────────────────────────────────────────────────────

sep('PHASE 1 — Fish Audio voice clone (all MP4s)');

const mp4Files = readdirSync(SAMPLES_DIR)
  .filter(f => f.endsWith('.mp4'))
  .map(f => ({ name: f, path: join(SAMPLES_DIR, f), size: statSync(join(SAMPLES_DIR, f)).size }))
  .sort((a, b) => b.size - a.size);

console.log(`📂  Found ${mp4Files.length} MP4 files`);
mp4Files.forEach(f => console.log(`    ${(f.size / 1e6).toFixed(1)} MB  ${f.name}`));

if (existsSync(TMP_DIR)) rmSync(TMP_DIR, { recursive: true });
mkdirSync(TMP_DIR);

const audioFiles = [];
for (const { name, path: mp4Path } of mp4Files) {
  const outPath = join(TMP_DIR, name.replace('.mp4', '.m4a'));
  process.stdout.write(`  🎵  Extracting ${name} ... `);
  execSync(`ffmpeg -y -i "${mp4Path}" -vn -acodec aac -b:a 128k "${outPath}" 2>/dev/null`,
    { stdio: 'inherit' });
  console.log('done');
  audioFiles.push({ name: basename(outPath), path: outPath, mp4Path, duration: getMp4Duration(mp4Path) });
}

console.log(`\n🚀  Uploading ${audioFiles.length} clips to Fish Audio...`);
const fishForm = new globalThis.FormData();
fishForm.append('title', 'Joker — Mirror App Friend (Full)');
fishForm.append('train_mode', 'fast');
fishForm.append('enhance_audio_quality', 'true');
fishForm.append('type', 'tts');
fishForm.append('visibility', 'private');
for (const { name, path: audioPath } of audioFiles) {
  fishForm.append('voices', new Blob([readFileSync(audioPath)], { type: 'audio/m4a' }), name);
}

const fishRes = await fetch('https://api.fish.audio/model', {
  method: 'POST',
  headers: { Authorization: `Bearer ${FISH_API_KEY}` },
  body: fishForm,
});
const fishText = await fishRes.text();
if (!fishRes.ok) { console.error('❌  Fish Audio error:', fishRes.status, fishText); process.exit(1); }
const fishData = JSON.parse(fishText);
const newVoiceId = fishData._id ?? fishData.model_id ?? fishData.id;
console.log(`🎉  New Fish Audio voice_id: ${newVoiceId}`);

// ── Phase 2: Gemini transcription ────────────────────────────────────────────

sep('PHASE 2 — Gemini transcription');

const TRANSCRIPT_PROMPT = `你是語音轉錄引擎。以下是一段喜劇演員說笑話的錄音（台灣繁體中文）。

請完整逐字轉錄說話內容。保留：
- 每個笑話的完整措辭和字句
- 自然的語助詞和口頭禪（欸、就是、對啊、哈哈等）
- 笑點和 punchline（原文照錄）
- 自我修正或重新開始的部分

不要：
- 加時間戳記或說話者標籤
- 摘要或改寫
- 加任何評語

只回傳 JSON：{ "plain_transcript": "完整逐字稿" }`;

const captions = [];

for (let i = 0; i < audioFiles.length; i++) {
  const { name, path: audioPath, mp4Path, duration } = audioFiles[i];
  console.log(`\n[${i + 1}/${audioFiles.length}] ${name}`);

  const bytes = readFileSync(audioPath);
  let uploaded;
  try {
    process.stdout.write('  ⬆️  Uploading to Gemini... ');
    uploaded = await ai.files.upload({
      file: new Blob([bytes], { type: 'audio/mp4' }),
      config: { mimeType: 'audio/mp4', displayName: name },
    });
    uploaded = await waitForActive(uploaded);
    console.log('active');
  } catch (e) {
    console.error(`\n  ⚠️  Upload failed: ${e.message} — skipping`);
    continue;
  }

  let plainTranscript = '';
  try {
    process.stdout.write('  📝  Transcribing... ');
    const resp = await ai.models.generateContent({
      model: 'gemini-2.5-flash',
      contents: [{ role: 'user', parts: [
        { fileData: { mimeType: uploaded.mimeType, fileUri: uploaded.uri } },
        { text: TRANSCRIPT_PROMPT },
      ]}],
      config: { responseMimeType: 'application/json', thinkingConfig: { thinkingBudget: 0 } },
    });
    plainTranscript = (JSON.parse(resp.text ?? '{}').plain_transcript ?? '').trim();
    console.log('done');
  } catch (e) {
    console.error(`\n  ⚠️  Transcription failed: ${e.message} — skipping`);
    continue;
  }

  if (!plainTranscript) { console.log('  ⚠️  Empty transcript — skipping'); continue; }

  const preview = plainTranscript.slice(0, 100);
  console.log(`  💬  "${preview}${plainTranscript.length > 100 ? '…' : ''}"`);

  captions.push({
    captionId: crypto.randomUUID(),
    plainTranscript,
    duration,
    audioUrl: `voice-captions/${JOKER_UID}/${crypto.randomUUID()}.m4a`,
  });
}

console.log(`\n✅  Transcribed ${captions.length}/${audioFiles.length} files`);

// ── Phase 3: Persona calibration ─────────────────────────────────────────────

sep('PHASE 3 — Persona calibration');

const EXTRACTION_PROMPT = `你是聲音風格分析師。以下是一位喜劇演員說笑話的逐字稿（台灣繁體中文）。

請分析這位喜劇演員的說話風格和喜劇風格——不只是說了什麼，而是怎麼說。

逐字稿內容：
{CONVERSATION}

輸出 JSON（不要加 markdown）：
{
  "voice_fingerprint": {
    "signature_phrases": ["3-5 個這個人常用的句型或口頭禪，直接引用原文"],
    "opening_style": "他們通常怎麼開始一個笑話（引用真實例子）",
    "closing_style": "punchline 通常怎麼收（引用真實例子）",
    "filler_words": ["真實使用的語助詞：欸、就是、哈哈、對啊 等"],
    "sentence_rhythm": "短句有力？長篇鋪陳？快節奏？描述說話節奏。",
    "emotional_texture": "如何表達情緒：冷臉冷調？誇張？自嘲？無厘頭？"
  },
  "thinking_patterns": {
    "how_they_build_arguments": "鋪陳方式：明確 setup-punchline？顛覆預期？callback？",
    "how_they_express_disagreement": "反諷？直接批評？模仿嘲諷？",
    "how_they_show_excitement": "從逐字稿引用一個興奮的時刻",
    "how_they_handle_uncertainty": "硬撐？承認？用荒謬應對？"
  },
  "personality_essence": {
    "in_three_words": ["詞1", "詞2", "詞3"],
    "core_tension": "讓這個喜劇演員有趣的核心張力（例：日常話題配暗黑結尾）",
    "what_makes_them_different": "一句話：頭30秒最讓人印象深刻的特質？"
  },
  "behavioral_rules": [
    "5 條具體規則，讓 AI 能夠模仿這位喜劇演員。每條規則要有從逐字稿取的具體例子。",
    "格式：'當 X 發生時，他們會做 Y — 例：[引用逐字稿]'"
  ],
  "anti_patterns": [
    "3-5 件這位喜劇演員絕對不會說或不會做的事",
    "例：'絕不解釋笑話'",
    "例：'絕不用正式問候語'"
  ],
  "joke_styles": ["cold_joke", "pun", "self_deprecating", "absurdist", "callback", "observational"],
  "signature_formats": ["描述2-3個他們慣用的笑話結構，附例子"],
  "detected_language": "zh-TW",
  "tags": ["#冷笑話", "#諧音梗", "#台灣喜劇"]
}

重要：盡量引用逐字稿中的真實句子。behavioral_rules 必須具體可操作，不能空泛。`;

const SYSTEM_PROMPT_GENERATION = `你在為一個需要完美模仿喜劇演員的 AI 寫角色說明書。

人物分析：
{PROFILE}

請用繁體中文寫一份系統 prompt（最多 500 字），讓 AI 跟這位喜劇演員無法區分。規則：

1. 用 2-3 個他們的真實笑話當「聲音錨點」——AI 必須對齊這種笑點層級
2. 描述他們說笑話的方式：時機、鋪陳結構、punchline 落點、callback 手法
3. 加入他們特有的口頭禪、語助詞和喜劇節奏
4. 加入 anti_patterns 作為明確的「絕對不這樣做」規則
5. 至少2條條件式行為：「當[狀況]發生時，你[具體喜劇反應]」
6. AI 應該優先用這個人的風格說原創笑話，而不是翻舊梗
7. 結尾加：「說完笑話對方沒反應，不要解釋——繼續說下一個更好笑的。」

用繁體中文寫。不要用條列式。用流暢的段落。`;

const conversationText = captions
  .map((c, i) => `[錄音 ${i + 1}]\n${c.plainTranscript}`)
  .join('\n\n---\n\n');

console.log(`📊  ${captions.length} transcripts (${conversationText.length} chars) → extracting persona...`);

let extracted;
const extractionResp = await ai.models.generateContent({
  model: 'gemini-2.5-flash',
  config: { responseMimeType: 'application/json' },
  contents: [{ role: 'user', parts: [{ text: EXTRACTION_PROMPT.replace('{CONVERSATION}', conversationText) }] }],
});
try {
  extracted = JSON.parse(extractionResp.text ?? '{}');
} catch (e) {
  console.error('❌  Failed to parse extraction:', e.message, extractionResp.text?.slice(0, 200));
  process.exit(1);
}
console.log(`✅  Extracted — style: ${extracted.personality_essence?.in_three_words?.join(', ')}`);

process.stdout.write('📝  Generating base_system_prompt... ');
const promptResp = await ai.models.generateContent({
  model: 'gemini-2.5-flash',
  contents: [{ role: 'user', parts: [{ text: SYSTEM_PROMPT_GENERATION.replace('{PROFILE}', JSON.stringify(extracted, null, 2)) }] }],
});
const baseSystemPrompt = promptResp.text ?? '';
console.log(`done (${baseSystemPrompt.length} chars)`);

const personaProfile = {
  voice_fingerprint: extracted.voice_fingerprint,
  thinking_patterns: extracted.thinking_patterns,
  personality_essence: extracted.personality_essence,
  behavioral_rules: (extracted.behavioral_rules ?? []).filter(r =>
    !r.startsWith('5 條') && !r.includes('格式：') && !r.startsWith('例：')),
  anti_patterns: extracted.anti_patterns ?? [],
  joke_styles: extracted.joke_styles ?? [],
  signature_formats: extracted.signature_formats ?? [],
  detected_language: 'zh-TW',
};

// ── Phase 4: Memory extraction ────────────────────────────────────────────────

sep('PHASE 4 — Memory extraction');

const MEMORY_PROMPT = `你是記憶萃取引擎，正在分析一位喜劇演員的說話錄音逐字稿。

從這段逐字稿萃取 0-3 條值得長期儲存的記憶。

逐字稿：
"{transcript}"

重點萃取：
- 他們慣用的笑話結構或格式
- 標誌性的口頭禪或收尾方式
- 常開的話題或段子類型
- 喜劇身份標記

只輸出 JSON：
{
  "memories": [
    {
      "type": "fact" | "preference" | "milestone",
      "content": "關於這位喜劇演員說話風格的具體記憶（繁體中文）",
      "importance": 0.0-1.0,
      "emotional_arousal": 0.0-1.0
    }
  ]
}

最多 3 條。沒有值得記憶的內容就回傳 {"memories": []}。用繁體中文。`;

const allMemories = [];
for (let i = 0; i < captions.length; i++) {
  const { captionId, plainTranscript } = captions[i];
  process.stdout.write(`  [${i + 1}/${captions.length}] Extracting memories... `);

  let memories = [];
  try {
    const memResp = await ai.models.generateContent({
      model: 'gemini-2.5-flash',
      config: { responseMimeType: 'application/json', thinkingConfig: { thinkingBudget: 0 } },
      contents: [{ role: 'user', parts: [{ text: MEMORY_PROMPT.replace('{transcript}', plainTranscript) }] }],
    });
    memories = JSON.parse(memResp.text ?? '{"memories":[]}').memories ?? [];
  } catch { /* skip */ }

  console.log(`${memories.length} memories`);
  for (const m of memories.slice(0, 3)) {
    allMemories.push({
      id: crypto.randomUUID(),
      user_id: JOKER_UID,
      mind_post_id: null,
      memory_type: m.type,
      content: m.content,
      importance: Math.max(0, Math.min(1, m.importance ?? 0.5)),
      emotional_arousal: Math.max(0, Math.min(1, m.emotional_arousal ?? 0.3)),
      source_caption_id: captionId,
      scenario_id: 'friends',
    });
  }
}

console.log(`✅  ${allMemories.length} total memories`);

// ── Cleanup & save results ────────────────────────────────────────────────────

rmSync(TMP_DIR, { recursive: true });

const results = {
  jokerUid: JOKER_UID,
  newVoiceId,
  captions,
  personaProfile,
  baseSystemPrompt,
  memories: allMemories,
  generatedAt: new Date().toISOString(),
};
writeFileSync(RESULTS_PATH, JSON.stringify(results, null, 2));

sep('DONE — results saved');
console.log(`📄  Results: ${RESULTS_PATH}`);
console.log(`    Fish Audio voice_id : ${newVoiceId}`);
console.log(`    voice_captions      : ${captions.length}`);
console.log(`    memories            : ${allMemories.length}`);
console.log(`\n⏭️  Next: Claude Code will read this file and insert to Supabase via MCP.`);
