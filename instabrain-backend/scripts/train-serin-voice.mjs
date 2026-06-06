/**
 * train-serin-voice.mjs
 *
 * Extract audio from Serin's MP4 reels → upload to Fish Audio → get voice_id.
 * Output: prints the new voice_id. DB update done via MCP after this runs.
 *
 * Run: node scripts/train-serin-voice.mjs
 * Requires: ffmpeg in PATH, .env.local with FISH_AUDIO_API_KEY
 */

import { execSync } from 'node:child_process';
import { readFileSync, readdirSync, statSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { join, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from 'dotenv';

const __dirname = fileURLToPath(new URL('.', import.meta.url));
config({ path: join(__dirname, '..', '.env.local') });

const FISH_API_KEY = process.env.FISH_AUDIO_API_KEY;
if (!FISH_API_KEY) { console.error('❌  Missing FISH_AUDIO_API_KEY in .env.local'); process.exit(1); }

const SAMPLES_DIR = '/Users/rick_sanchez/Documents/NTU/NTUCS_AI/2026_Summer_Programs/2026NTUAI_Builders_Challenge/instabrain/mirror-app/experiments/serin-voice-samples';
const TMP_DIR = join(__dirname, 'tmp_serin_audio');

const sep = (msg) => console.log(`\n${'─'.repeat(60)}\n  ${msg}\n${'─'.repeat(60)}`);

sep('SERIN — Fish Audio voice clone training');

// Find all MP4s, sort largest first
const mp4Files = readdirSync(SAMPLES_DIR)
  .filter(f => f.endsWith('.mp4'))
  .map(f => ({ name: f, path: join(SAMPLES_DIR, f), size: statSync(join(SAMPLES_DIR, f)).size }))
  .sort((a, b) => b.size - a.size);

console.log(`📂  Found ${mp4Files.length} MP4 files:`);
mp4Files.forEach(f => console.log(`    ${(f.size / 1e6).toFixed(1)} MB  ${f.name}`));

// Extract audio
if (existsSync(TMP_DIR)) rmSync(TMP_DIR, { recursive: true });
mkdirSync(TMP_DIR);

// Fish Audio limit: 270 seconds total. Measure each clip and trim if needed.
function getDuration(filePath) {
  try {
    return parseFloat(execSync(
      `ffprobe -v quiet -show_entries format=duration -of csv=p=0 "${filePath}"`,
      { encoding: 'utf8' }
    ).trim());
  } catch { return 0; }
}

const MAX_TOTAL_SEC = 265; // stay safely under 270s limit
const durations = mp4Files.map(f => getDuration(f.path));
const totalRaw = durations.reduce((a, b) => a + b, 0);
console.log(`\n⏱   Raw total duration: ${totalRaw.toFixed(1)}s (limit 270s)`);

// If over limit, trim the longest clip proportionally
let trimSeconds = durations.slice(); // per-file cap (null = no trim)
if (totalRaw > MAX_TOTAL_SEC) {
  const excess = totalRaw - MAX_TOTAL_SEC;
  const longestIdx = durations.indexOf(Math.max(...durations));
  trimSeconds[longestIdx] = durations[longestIdx] - excess;
  console.log(`✂️   Trimming "${mp4Files[longestIdx].name}" to ${trimSeconds[longestIdx].toFixed(1)}s`);
}

const audioFiles = [];
for (let i = 0; i < mp4Files.length; i++) {
  const { name, path: mp4Path } = mp4Files[i];
  const outPath = join(TMP_DIR, name.replace('.mp4', '.m4a'));
  const trimFlag = trimSeconds[i] < durations[i] ? `-t ${trimSeconds[i].toFixed(0)}` : '';
  process.stdout.write(`  🎵  Extracting ${name}${trimFlag ? ` (trimmed to ${trimSeconds[i].toFixed(0)}s)` : ''} ... `);
  execSync(`ffmpeg -y -i "${mp4Path}" ${trimFlag} -vn -acodec aac -b:a 128k "${outPath}" 2>/dev/null`);
  const size = statSync(outPath).size;
  console.log(`done (${(size / 1e6).toFixed(1)} MB)`);
  audioFiles.push({ name: basename(outPath), path: outPath });
}

// Upload to Fish Audio
console.log(`\n🚀  Uploading ${audioFiles.length} clips to Fish Audio...`);
const fishForm = new globalThis.FormData();
fishForm.append('title', 'Serin — Mirror App Friend');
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
if (!fishRes.ok) {
  console.error('❌  Fish Audio error:', fishRes.status, fishText);
  process.exit(1);
}
const fishData = JSON.parse(fishText);
const newVoiceId = fishData._id ?? fishData.model_id ?? fishData.id;

sep('RESULT');
console.log(`🎉  Serin voice_id: ${newVoiceId}`);
console.log(`\n📋  Run this SQL to update the DB:`);
console.log(`    UPDATE public.users SET voice_id = '${newVoiceId}' WHERE id = '34b6fe13-c957-4269-9d55-4d77771a0845';`);

// Cleanup tmp
rmSync(TMP_DIR, { recursive: true });
console.log('\n✅  Done. Temp audio files removed.');
