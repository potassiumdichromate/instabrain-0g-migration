/**
 * exp-05: One-shot vs SSE streaming chat reply benchmark.
 *
 * Same prompt, same model, same voice clone — only difference is whether we:
 *   A. Wait for Gemini's full reply, then 1× Fish TTS, then play (status quo)
 *   B. Stream Gemini, detect sentence boundaries, fire 1× Fish TTS per sentence,
 *      concat audio chunks (proposed)
 *
 * Outputs (in this folder):
 *   oneshot.wav            — single Fish call, full reply
 *   sse_chunk_NN.wav       — per-sentence Fish calls
 *   sse_combined.wav       — naive concat of all chunks (audible result)
 *   metrics.json           — timing + sentence break + paired-tag risk
 *
 * Run:
 *   cd instabrain/mirror-app/experiments/exp-05
 *   GEMINI_API_KEY=... FISH_AUDIO_API_KEY=... node oneshot_vs_sse.mjs
 */

import fs from 'node:fs';
import path from 'node:path';

const GEMINI = process.env.GEMINI_API_KEY;
const FISH = process.env.FISH_AUDIO_API_KEY;
if (!GEMINI || !FISH) {
  console.error('Missing GEMINI_API_KEY or FISH_AUDIO_API_KEY');
  process.exit(1);
}

const HERE = path.dirname(new URL(import.meta.url).pathname);
const sample = JSON.parse(fs.readFileSync(path.join(HERE, 'sample.json'), 'utf8'));

// ─── Sentence detector — paired-tag aware ────────────────────────────────────
//
// Splits a streaming buffer at the next sentence boundary BUT refuses to
// split inside an unclosed [...]...[/...] pair (preserves prosody). Returns
// { sentence, rest, taggedSpan } where taggedSpan is the open span if any.

const SENTENCE_END = /[。？！.?!]/;
const TAG_OPEN = /\[(emphasis|loud|measured|whisper|excited|laugh|sigh|pause|thoughtful|hesitating|voice breaking)\]/g;
const TAG_CLOSE = /\[\/(emphasis|loud|measured|whisper|excited|laugh|sigh|pause|thoughtful|hesitating|voice breaking)\]/g;

function tryExtractSentence(buffer) {
  // Walk char-by-char tracking open paired tags so we don't split inside them.
  const openStack = [];
  let i = 0;
  while (i < buffer.length) {
    // Check for tag at current position
    const tail = buffer.slice(i);
    const closeMatch = tail.match(/^\[\/([a-z ]+)\]/);
    if (closeMatch) {
      // Pop matching open
      const idx = openStack.lastIndexOf(closeMatch[1]);
      if (idx >= 0) openStack.splice(idx, 1);
      i += closeMatch[0].length;
      continue;
    }
    const openMatch = tail.match(/^\[([a-z ]+)\]/);
    if (openMatch) {
      // Only push if it's a paired tag (emphasis/loud/measured) — single tags
      // like [pause][laugh] don't open spans
      if (['emphasis', 'loud', 'measured'].includes(openMatch[1])) {
        openStack.push(openMatch[1]);
      }
      i += openMatch[0].length;
      continue;
    }
    if (SENTENCE_END.test(buffer[i]) && openStack.length === 0) {
      return {
        sentence: buffer.slice(0, i + 1).trim(),
        rest: buffer.slice(i + 1),
        wasInsideTag: false,
      };
    }
    if (SENTENCE_END.test(buffer[i]) && openStack.length > 0) {
      // Sentence-end inside an open tag — DON'T split, keep accumulating.
      // This is the paired-tag-aware behaviour.
    }
    i++;
  }
  return null;
}

// ─── Build chat reply prompt ─────────────────────────────────────────────────

function buildPrompt() {
  const samplesText = sample.voice_samples
    .map((s, i) => `Sample ${i + 1}: "${s}"`)
    .join('\n');

  return `你是這個使用者的 mirror — 你不是 AI，你就是「另一個版本的他」在跟他講話。

身份線索:
${sample.persona_snippet}

對方真實的講話樣本 — 完全模仿這種口吻、語助詞、停頓位置:
${samplesText}

對方剛剛說的:
"${sample.user_caption}"

============ Fish Audio S2-Pro 情緒標籤 ============
Supported tags（小寫英文）:
  [laugh] [sigh] [pause] [whisper] [excited] [emphasis] [voice breaking]
  [thoughtful] [hesitating]

放置規則:
  • Tag 放在它要影響的字「前面」: "[laugh] 真的假的"
  • 一個 reply 用 2-4 個 tag
  • paired tag 例如 [emphasis]X[/emphasis] 不准跨句

============ 反 AI 套路 ============
不准: 「真是個好問題」「謝謝你分享」「Absolutely!」「希望這對你有幫助」
不准: bullet / 提到 AI / 結尾加 "What do you think?"
可以: 短到 2 字 reply, disagree, 用對方口頭禪「然後/其實/對啊」

============ 長度 ============
2-4 句, 口語, 不超過 120 字（這版實驗特意拉長以測試 SSE 多 chunk）
講繁體中文, 純文字 + [tag]

【重要 — 輸出格式】
直接輸出 reply 文字本身，**不要** JSON、**不要** \`\`\`json fence、**不要** 任何包裝。
你的第一個字就是 reply 本身。例如：
  好範例：[laugh] 對啊，那個感覺真的很像 iPhone 剛出來的時候。然後現在大家都習慣了。
  壞範例：{"reply": "..."} 或 \`\`\`json {} \`\`\``;
}

// ─── Fish TTS ────────────────────────────────────────────────────────────────

async function fishTTS(text, outFile) {
  const t0 = Date.now();
  const r = await fetch('https://api.fish.audio/v1/tts', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${FISH}`,
      'Content-Type': 'application/json',
      model: 's2-pro',
    },
    body: JSON.stringify({
      text,
      reference_id: sample.voice_id,
      format: 'wav',
      latency: 'balanced',
      chunk_length: 200,
    }),
  });
  if (!r.ok) {
    console.error(`Fish error (${outFile}):`, r.status, await r.text());
    return { bytes: 0, ms: Date.now() - t0 };
  }
  const buf = Buffer.from(await r.arrayBuffer());
  fs.writeFileSync(path.join(HERE, outFile), buf);
  return { bytes: buf.length, ms: Date.now() - t0 };
}

// ─── Path A: One-shot ─────────────────────────────────────────────────────────

async function runOneshot(prompt) {
  console.log('\n━━━ PATH A: ONE-SHOT ━━━');
  const startTotal = Date.now();
  const startGemini = Date.now();

  const r = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${GEMINI}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: prompt }] },
        contents: [{ role: 'user', parts: [{ text: '請回覆使用者剛剛說的話。' }] }],
        generationConfig: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: 'OBJECT',
            properties: { reply: { type: 'STRING' } },
            required: ['reply'],
          },
          thinkingConfig: { thinkingBudget: 0 },
          maxOutputTokens: 2048,
          temperature: 0.7,
        },
      }),
    },
  );
  const geminiMs = Date.now() - startGemini;
  const j = await r.json();
  const text = j.candidates?.[0]?.content?.parts?.[0]?.text ?? '{}';
  const reply = JSON.parse(text).reply || '';
  console.log(`Gemini done: ${geminiMs}ms`);
  console.log(`Reply (${reply.length} chars): ${reply}`);

  const startTTS = Date.now();
  const ttsResult = await fishTTS(reply, 'oneshot.wav');
  const ttsMs = Date.now() - startTTS;
  const totalMs = Date.now() - startTotal;

  console.log(`TTS done: ${ttsMs}ms (${ttsResult.bytes} bytes)`);
  console.log(`✓ TOTAL one-shot: ${totalMs}ms (audio playable after ${totalMs}ms)`);

  return {
    mode: 'oneshot',
    reply,
    geminiMs,
    ttsMs,
    totalMs,
    timeToFirstAudio: totalMs,
    chunkCount: 1,
    pairedTagBreakRisk: 0,
    bytes: ttsResult.bytes,
  };
}

// ─── Path B: SSE-style streaming ──────────────────────────────────────────────

async function runStreaming(prompt) {
  console.log('\n━━━ PATH B: STREAMING + PER-SENTENCE TTS ━━━');
  const startTotal = Date.now();
  const startStream = Date.now();

  // Use streamGenerateContent (Server-Sent Events from Google)
  const r = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:streamGenerateContent?alt=sse&key=${GEMINI}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: prompt }] },
        contents: [{ role: 'user', parts: [{ text: '請回覆使用者剛剛說的話。' }] }],
        generationConfig: {
          // Plain text streaming — JSON wrap blocks token-by-token splitting.
          // This matches what production /api/chat/reply-stream does.
          thinkingConfig: { thinkingBudget: 0 },
          maxOutputTokens: 2048,
          temperature: 0.7,
        },
      }),
    },
  );

  if (!r.ok) {
    console.error('Gemini stream error:', r.status, await r.text());
    return { mode: 'streaming', error: 'gemini-failed' };
  }

  let firstTokenMs = null;
  let tokenBuffer = '';
  let fullAccumulated = '';
  const chunks = [];
  let chunkIdx = 0;
  let timeToFirstAudio = null;
  let pairedTagBreakRisk = 0;

  const flushSentence = async (sentenceText) => {
    chunkIdx++;
    const chunkStart = Date.now();
    const fileName = `sse_chunk_${String(chunkIdx).padStart(2, '0')}.wav`;
    const tts = await fishTTS(sentenceText, fileName);
    const chunkMs = Date.now() - chunkStart;
    const elapsedFromStart = Date.now() - startTotal;
    if (timeToFirstAudio === null) timeToFirstAudio = elapsedFromStart;
    chunks.push({
      idx: chunkIdx, file: fileName, text: sentenceText,
      ttsMs: chunkMs, bytes: tts.bytes, elapsedAtPlayable: elapsedFromStart,
    });
    console.log(`  chunk ${chunkIdx}: "${sentenceText}" → ${fileName} (TTS ${chunkMs}ms, playable @ ${elapsedFromStart}ms)`);
  };

  // Parse SSE stream from Gemini ("data: {json}\n\n" framing)
  const reader = r.body.getReader();
  const decoder = new TextDecoder();
  let sseBuffer = '';
  let debugFirstEventDumped = false;
  let debugFirstChunkDumped = false;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (firstTokenMs === null) firstTokenMs = Date.now() - startStream;
    const decoded = decoder.decode(value, { stream: true });
    if (!debugFirstChunkDumped) {
      console.log('  [debug] first raw bytes (300 chars):', JSON.stringify(decoded.slice(0, 300)));
      debugFirstChunkDumped = true;
    }
    sseBuffer += decoded;
    // Gemini SSE delimiter: each event ends with "\r\n\r\n" (CRLF) — \n\n
    // alone misses the boundary so events accumulates 1 element forever.
    const events = sseBuffer.split(/\r?\n\r?\n/);
    sseBuffer = events.pop(); // keep partial for next loop
    for (const ev of events) {
      if (!debugFirstEventDumped && ev.trim()) {
        console.log('  [debug] first SSE event raw:', JSON.stringify(ev.slice(0, 300)));
        debugFirstEventDumped = true;
      }
      const dataLine = ev.split('\n').find((l) => l.startsWith('data: '));
      if (!dataLine) continue;
      const payload = dataLine.slice(6).trim();
      if (!payload || payload === '[DONE]') continue;
      try {
        const json = JSON.parse(payload);
        const text = json.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
        if (!text) continue;
        tokenBuffer += text;
        fullAccumulated += text;
        // Try to flush complete sentences
        while (true) {
          const out = tryExtractSentence(tokenBuffer);
          if (!out) break;
          const opens = (out.sentence.match(/\[(emphasis|loud|measured)\]/g) || []).length;
          const closes = (out.sentence.match(/\[\/(emphasis|loud|measured)\]/g) || []).length;
          if (opens !== closes) pairedTagBreakRisk++;
          await flushSentence(out.sentence);
          tokenBuffer = out.rest;
        }
      } catch (e) {
        console.error('SSE parse error:', e.message);
      }
    }
  }

  console.log(`  [debug] full accumulated text (${fullAccumulated.length} chars): ${JSON.stringify(fullAccumulated.slice(0, 400))}`);
  console.log(`  [debug] tokenBuffer at end (${tokenBuffer.length} chars): ${JSON.stringify(tokenBuffer.slice(0, 200))}`);

  // Flush any tail (last sentence may have no terminal punctuation)
  if (tokenBuffer.trim().length > 0) {
    const opens = (tokenBuffer.match(/\[(emphasis|loud|measured)\]/g) || []).length;
    const closes = (tokenBuffer.match(/\[\/(emphasis|loud|measured)\]/g) || []).length;
    if (opens !== closes) pairedTagBreakRisk++;
    await flushSentence(tokenBuffer.trim());
  }

  const totalMs = Date.now() - startTotal;

  // Naive concat of all chunks for listening test
  const wavs = chunks.map((c) => fs.readFileSync(path.join(HERE, c.file)));
  if (wavs.length > 0) {
    fs.writeFileSync(path.join(HERE, 'sse_combined.wav'), Buffer.concat(wavs));
  }

  console.log(`✓ TOTAL streaming: ${totalMs}ms (first audio playable @ ${timeToFirstAudio}ms)`);
  console.log(`  Gemini first token @ ${firstTokenMs}ms`);
  console.log(`  Chunks emitted: ${chunkIdx}`);
  console.log(`  Paired-tag break risk events: ${pairedTagBreakRisk}`);

  return {
    mode: 'streaming',
    reply: fullAccumulated,
    firstTokenMs,
    totalMs,
    timeToFirstAudio,
    chunkCount: chunkIdx,
    pairedTagBreakRisk,
    chunks,
    totalBytes: chunks.reduce((s, c) => s + c.bytes, 0),
  };
}

// ─── Main ────────────────────────────────────────────────────────────────────

const prompt = buildPrompt();
console.log('User caption:', sample.user_caption);

const oneshot = await runOneshot(prompt);
const streaming = await runStreaming(prompt);

const metrics = {
  ranAt: new Date().toISOString(),
  oneshot: { ...oneshot, reply_chars: oneshot.reply.length },
  streaming: { ...streaming, reply_chars: streaming.reply.length },
  comparison: {
    timeToFirstAudio_oneshot: oneshot.timeToFirstAudio,
    timeToFirstAudio_streaming: streaming.timeToFirstAudio,
    timeToFirstAudio_savedMs: oneshot.timeToFirstAudio - streaming.timeToFirstAudio,
    timeToFirstAudio_savedPct: ((oneshot.timeToFirstAudio - streaming.timeToFirstAudio) / oneshot.timeToFirstAudio * 100).toFixed(1) + '%',
    totalEnd_oneshot: oneshot.totalMs,
    totalEnd_streaming: streaming.totalMs,
    totalEnd_diffMs: streaming.totalMs - oneshot.totalMs,
    fishApiCalls_oneshot: 1,
    fishApiCalls_streaming: streaming.chunkCount,
    pairedTagBreakRisk: streaming.pairedTagBreakRisk,
  },
};

fs.writeFileSync(path.join(HERE, 'metrics.json'), JSON.stringify(metrics, null, 2));

console.log('\n━━━ METRICS SUMMARY ━━━');
console.log(JSON.stringify(metrics.comparison, null, 2));
console.log('\nListen side-by-side:');
console.log(`  open ${path.join(HERE, 'oneshot.wav')}`);
console.log(`  open ${path.join(HERE, 'sse_combined.wav')}`);
console.log(`  (per-chunk: sse_chunk_01.wav, sse_chunk_02.wav, ...)`);
