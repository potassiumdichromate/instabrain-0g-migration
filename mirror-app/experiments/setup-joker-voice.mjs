/**
 * setup-joker-voice.mjs
 *
 * Creates a Fish Audio voice clone from the Joker's MP4 screen recordings.
 *
 * Steps:
 *   1. Extract audio from the 7 largest MP4 files → temp .m4a files (ffmpeg)
 *   2. Upload to Fish Audio API → get voice model_id
 *   3. Print the model_id — paste it into Supabase users.voice_id for the Joker
 *
 * Usage:
 *   node experiments/setup-joker-voice.mjs
 *
 * Requires: ffmpeg in PATH, FISH_AUDIO_API_KEY set (reads from backend .env.local)
 */

import { execSync } from 'child_process';
import { createReadStream, readdirSync, statSync, mkdirSync, existsSync, rmSync } from 'fs';
import { join, basename } from 'path';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname } from 'path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');

// ── Read Fish Audio API key from backend .env.local ─────────────────────────
const ENV_PATH = join(ROOT, '..', 'instabrain-backend', '.env.local');
let FISH_API_KEY = process.env.FISH_AUDIO_API_KEY ?? '';

if (!FISH_API_KEY) {
  try {
    const envContent = readFileSync(ENV_PATH, 'utf-8');
    const match = envContent.match(/FISH_AUDIO_API_KEY\s*=\s*["']?([^"'\n\\]+)/);
    if (match) FISH_API_KEY = match[1].trim();
  } catch { /* env file not found */ }
}

if (!FISH_API_KEY) {
  console.error('❌  FISH_AUDIO_API_KEY not found. Set it in env or backend .env.local');
  process.exit(1);
}

console.log(`✅  Fish Audio API key loaded (${FISH_API_KEY.slice(0, 8)}...)`);

// ── Find top 7 largest MP4 files ─────────────────────────────────────────────
const SAMPLES_DIR = join(__dirname, 'joker-voice-samples');
const mp4Files = readdirSync(SAMPLES_DIR)
  .filter((f) => f.endsWith('.mp4'))
  .map((f) => ({ name: f, path: join(SAMPLES_DIR, f), size: statSync(join(SAMPLES_DIR, f)).size }))
  .sort((a, b) => b.size - a.size)
  .slice(0, 7);

console.log(`\n📂  Using ${mp4Files.length} largest MP4 files:`);
mp4Files.forEach((f) => console.log(`  ${(f.size / 1_000_000).toFixed(1)} MB  ${f.name}`));

// ── Extract audio to temp .m4a ───────────────────────────────────────────────
const TMP_DIR = join(__dirname, '.tmp-joker-audio');
if (existsSync(TMP_DIR)) rmSync(TMP_DIR, { recursive: true });
mkdirSync(TMP_DIR);

const audioFiles = [];
for (const { name, path: mp4Path } of mp4Files) {
  const outPath = join(TMP_DIR, name.replace('.mp4', '.m4a'));
  console.log(`\n🎵  Extracting audio: ${name}`);
  execSync(
    `ffmpeg -y -i "${mp4Path}" -vn -acodec aac -b:a 128k "${outPath}" 2>/dev/null`,
    { stdio: 'inherit' }
  );
  audioFiles.push({ name: basename(outPath), path: outPath });
}

console.log(`\n✅  Extracted ${audioFiles.length} audio files to ${TMP_DIR}`);

// ── Upload to Fish Audio API ──────────────────────────────────────────────────
console.log('\n🚀  Uploading to Fish Audio...');

// Node 18+ has built-in FormData and fetch globals
const form = new globalThis.FormData();
form.append('title', 'Joker — Mirror App Friend');
form.append('train_mode', 'fast');
form.append('enhance_audio_quality', 'true');
form.append('type', 'tts');
form.append('visibility', 'private');

for (const { name, path: audioPath } of audioFiles) {
  const blob = new Blob([readFileSync(audioPath)], { type: 'audio/m4a' });
  form.append('voices', blob, name);
}

let modelId = null;
try {
  const response = await fetch('https://api.fish.audio/model', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${FISH_API_KEY}`,
    },
    body: form,
  });

  const text = await response.text();
  if (!response.ok) {
    console.error('❌  Fish Audio API error:', response.status, text);
    process.exit(1);
  }

  const data = JSON.parse(text);
  modelId = data._id ?? data.model_id ?? data.id;
  console.log('\n🎉  Voice clone created!');
  console.log('Full response:', JSON.stringify(data, null, 2));
} catch (e) {
  console.error('❌  Upload failed:', e.message);
  process.exit(1);
}

// ── Cleanup temp files ────────────────────────────────────────────────────────
rmSync(TMP_DIR, { recursive: true });

// ── Print instructions ────────────────────────────────────────────────────────
console.log('\n' + '═'.repeat(60));
console.log('✅  DONE — Fish Audio model_id (voice_id):');
console.log(`\n    ${modelId}\n`);
console.log('Next: paste this voice_id into the command below and run it');
console.log('in Claude (the Supabase MCP will update the Joker user):');
console.log(`
  UPDATE public.users
  SET voice_id = '${modelId}'
  WHERE id = 'd9352591-3226-4d67-8924-77b3d2282faa';
`);
console.log('═'.repeat(60));
