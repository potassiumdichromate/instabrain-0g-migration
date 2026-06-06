/**
 * A/B: Moderate (level 7) vs Full exp-02 Assertive (level 9)
 *
 * Goal: compare on the USER'S latest interview caption whether the new
 * "natural + clearer" level-7 treatment sounds more like themselves than
 * the current "textbook declamation" level-9 output.
 *
 *   moderate_7.wav   — 2-3 [emphasis]; no [loud]; no [measured]; temp 0.55
 *   full_9.wav       — 5-6 [emphasis] + [loud] climax + [measured] prefix; temp 0.3
 *
 * Both go through the same voice clone (reference_id), same Fish S2-Pro TTS,
 * same Gemini 2.5-flash model. Only the prompt block + tag injection differ.
 *
 * Run:
 *   cd instabrain/mirror-app/experiments/exp-04
 *   GEMINI_API_KEY=... FISH_AUDIO_API_KEY=... node ab_level7_vs_level9.mjs
 */

import fs from 'node:fs';
import path from 'node:path';

const GEMINI = process.env.GEMINI_API_KEY;
const FISH   = process.env.FISH_AUDIO_API_KEY;
if (!GEMINI || !FISH) {
  console.error('Missing GEMINI_API_KEY or FISH_AUDIO_API_KEY');
  process.exit(1);
}

const HERE = path.dirname(new URL(import.meta.url).pathname);
const sample = JSON.parse(fs.readFileSync(path.join(HERE, 'sample.json'), 'utf8'));
const ORIGINAL = sample.plain_transcript.trim();
const VOICE_ID = sample.voice_id;

const HEDGES = [
  '其實', '可能', '我想', '好像', '應該',
  '還有', '然後', '希望', '想要', '試試看',
  '覺得', '差不多', '吧', '啦', '之類的',
  '基本上', '老實說',
];

// ─── Prompt builders ─────────────────────────────────────────────────────────

function buildPromptLevel(level) {
  const isFull = level >= 9;
  const hedgeRule = isFull
    ? `完全刪除這些 hedge tokens：${HEDGES.join('、')}`
    : `刪除大部分 hedge（原文有出現的才刪，目的是更清楚），可保留 1-2 個最自然的，讓節奏像你平常講話`;
  const emphasisCount = isFull ? '5-6' : '2-3';
  const loudHint = isFull
    ? '挑 optimized 裡最重要的一整句宣言（通常是結尾），逐字複製。會被包進 [loud][/loud]'
    : 'null — moderate 版不用 [loud]';
  const naturalityHint = isFull
    ? '這是強信版 — 主動動詞、宣告結尾、字數±15%'
    : '目標是「更清楚但還是你」，不是演講稿。保留你原本講話的節奏感、個性與轉折。字數±20%';

  return `你是面試教練。使用者的口語練習原文如下。你的工作：改寫成更清楚、更自信的版本，保留事實與個人風格。

原文：
"""
${ORIGINAL}
"""

強度校準 = ${level} / 10 ${isFull ? '(強信版)' : '(自然清晰版)'}

規則：
  • ${hedgeRule}
  • 弱動詞「想要 / 希望 / 覺得 / 試試看」→ 換強動詞「是 / 正在 / 專注 / 確信 / 研究」
  • ${naturalityHint}
  • 保留所有事實，不准捏造名字 / 數字 / 公司
  • 輸出同語言（中文→中文）
  • 純口語散文，不要 bullet / markdown / bracket tag

emphasis_terms：
  • 挑 ${emphasisCount} 個你最想讓聽眾記住的關鍵字（1-6 字，必須是 optimized 裡有的）
  • 偏好：人名 / 機構名 / 數字 / 動詞短語

loud_segment：
  ${loudHint}

adjustments：4-6 條具體編輯（「刪除 3 處 hedge：『然後』『其實』」這種）

只輸出 JSON。`;
}

// ─── Tag injectors (mirrors the real backend tagInjector.ts) ─────────────────

function reEscape(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

function wrapTerm(text, term, tag) {
  if (!term) return text;
  const alreadyWrapped = new RegExp(`\\[${tag}\\][^\\[]*${reEscape(term)}[^\\[]*\\[/${tag}\\]`);
  if (alreadyWrapped.test(text)) return text;
  return text.replace(new RegExp(reEscape(term)), `[${tag}]${term}[/${tag}]`);
}

function stripTags(text, tagNames) {
  let out = text;
  for (const t of tagNames) {
    out = out.replace(new RegExp(`\\[\\/?${reEscape(t)}\\]`, 'g'), '');
  }
  return out.replace(/\s{2,}/g, ' ').trim();
}

function injectModerate(text, terms) {
  let out = stripTags(text, ['hesitating', 'thoughtful', 'soft', 'rushed', 'loud', 'measured']);
  for (const t of terms.slice(0, 3)) out = wrapTerm(out, t, 'emphasis');
  return out.trim();
}

function injectFull(text, terms, loudSegment) {
  let out = stripTags(text, ['hesitating', 'thoughtful', 'soft', 'rushed']);
  for (const t of terms.slice(0, 6)) out = wrapTerm(out, t, 'emphasis');
  let climax = (loudSegment || '').trim();
  if (!climax) {
    const m = out.match(/([^。.!?]+[。.!?])\s*$/);
    climax = m ? m[1].trim() : '';
  }
  if (climax && !/\[loud\]/.test(out) && out.includes(climax)) {
    out = out.replace(climax, `[loud] ${climax} [/loud]`);
  }
  if (!/^\s*\[measured\]/.test(out)) out = `[measured] ${out}`;
  return out.replace(/\s{2,}/g, ' ').trim();
}

// ─── Gemini call ─────────────────────────────────────────────────────────────

async function optimize(level) {
  const isFull = level >= 9;
  const body = {
    contents: [{ parts: [{ text: buildPromptLevel(level) }] }],
    generationConfig: {
      responseMimeType: 'application/json',
      temperature: isFull ? 0.3 : 0.55,
      maxOutputTokens: 4096,
      responseSchema: {
        type: 'OBJECT',
        properties: {
          optimized:      { type: 'STRING' },
          adjustments:    { type: 'ARRAY', items: { type: 'STRING' } },
          emphasis_terms: { type: 'ARRAY', items: { type: 'STRING' } },
          loud_segment:   { type: 'STRING', nullable: true },
        },
        required: ['optimized', 'adjustments', 'emphasis_terms'],
      },
    },
  };
  const r = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${GEMINI}`,
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) },
  );
  const j = await r.json();
  if (!r.ok) {
    console.error('Gemini error:', JSON.stringify(j, null, 2));
    process.exit(1);
  }
  return JSON.parse(j.candidates?.[0]?.content?.parts?.[0]?.text ?? '{}');
}

// ─── Fish Audio TTS ──────────────────────────────────────────────────────────

async function tts(text, outFile) {
  const body = {
    text,
    reference_id: VOICE_ID,
    format: 'wav',
    latency: 'balanced',
    chunk_length: 200,
  };
  const r = await fetch('https://api.fish.audio/v1/tts', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${FISH}`,
      'Content-Type': 'application/json',
      model: 's2-pro',
    },
    body: JSON.stringify(body),
  });
  if (!r.ok) {
    console.error(outFile, 'error:', r.status, await r.text());
    process.exit(1);
  }
  const buf = Buffer.from(await r.arrayBuffer());
  fs.writeFileSync(path.join(HERE, outFile), buf);
  return buf.length;
}

// ─── Main ────────────────────────────────────────────────────────────────────

console.log('=== A/B: Moderate (7) vs Full exp-02 (9) ===\n');
console.log('ORIGINAL:');
console.log(ORIGINAL);
console.log('\n---\n');

// Level 7 — moderate
const lvl7 = await optimize(7);
const tagged7 = injectModerate(lvl7.optimized, lvl7.emphasis_terms ?? []);
fs.writeFileSync(path.join(HERE, 'moderate_7.json'), JSON.stringify({ ...lvl7, tagged: tagged7 }, null, 2));
console.log('[LEVEL 7 — MODERATE]');
console.log('PLAIN :', lvl7.optimized);
console.log('TAGGED:', tagged7);
console.log('TERMS :', lvl7.emphasis_terms);
console.log('LOGIC :');
for (const a of lvl7.adjustments) console.log('  -', a);

// Level 9 — full exp-02 style
const lvl9 = await optimize(9);
const tagged9 = injectFull(lvl9.optimized, lvl9.emphasis_terms ?? [], lvl9.loud_segment);
fs.writeFileSync(path.join(HERE, 'full_9.json'), JSON.stringify({ ...lvl9, tagged: tagged9 }, null, 2));
console.log('\n[LEVEL 9 — FULL exp-02]');
console.log('PLAIN :', lvl9.optimized);
console.log('TAGGED:', tagged9);
console.log('TERMS :', lvl9.emphasis_terms);
console.log('LOUD  :', lvl9.loud_segment);
console.log('LOGIC :');
for (const a of lvl9.adjustments) console.log('  -', a);

console.log('\n=== Synthesizing ===');
const sz0 = await tts(ORIGINAL, 'original.wav');
console.log(`✓ original.wav     (${sz0} bytes)`);
const sz7 = await tts(tagged7, 'moderate_7.wav');
console.log(`✓ moderate_7.wav   (${sz7} bytes)`);
const sz9 = await tts(tagged9, 'full_9.wav');
console.log(`✓ full_9.wav       (${sz9} bytes)`);

console.log('\nListen side-by-side in Finder:');
console.log(`  open ${path.join(HERE, 'original.wav')}`);
console.log(`  open ${path.join(HERE, 'moderate_7.wav')}`);
console.log(`  open ${path.join(HERE, 'full_9.wav')}`);
