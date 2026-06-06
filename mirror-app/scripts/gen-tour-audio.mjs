/**
 * gen-tour-audio.mjs
 * Generates pre-recorded MP3 files for the OnboardingTour steps using the
 * Fish Audio TTS API (guide voice). Run once; commit the output files.
 *
 * Usage:  node scripts/gen-tour-audio.mjs
 */

import { writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');

const API_KEY = 'ce3fb7e23bcd463dbde97ba33119663e';
const GUIDE_VOICE_ID = '8038793935664a0da53776db6265ad9b';
const TTS_URL = 'https://api.fish.audio/v1/tts';

const STEPS = {
  zh: [
    '嗨，我是 Mirror。現在你聽到的是引導員的聲音，等你錄完幾段對話我就會切成你自己的聲音，到時候會像你在跟自己對話那樣。',
    '日誌就是你的語音日記。每次記錄，我都會更了解你，你的聲音模型也會越來越像你本人。',
    '面試模擬可以練習你的開場稿，我會用你的聲音念一版優化版，再給你具體的小建議。',
    '報告場景會幫你把講話的重點整理得更有條理，適合在簡報前先順過一次。',
    '其實啊，你隨時可以點一下我的頭像，我會丟一個簡單的問題給你，讓你有東西可以講。',
    '就這樣，準備好的話，先試著點麥克風講一段你今天的事吧。',
  ],
  en: [
    "Hey, I'm Mirror. Right now you're hearing my guide voice — once you record a few conversations I'll switch to your own cloned voice, and it'll feel like you talking to yourself.",
    "Casual chat is your voice diary. Every conversation we have, I learn more about your personality and your voice model gets sharper.",
    "Mock interview helps you practice an opening pitch — I'll read an optimized version back in your voice and give you specific tips.",
    "The report scenario helps you tighten up structure before a presentation, so your points land cleaner.",
    "You can tap my avatar anytime — I'll throw out a simple question so you always have something to talk about.",
    "That's it. When you're ready, tap the mic and tell me about your day.",
  ],
};

async function generateOne(text, outPath) {
  console.log(`  → ${outPath.split('/assets/')[1]}`);
  const res = await fetch(TTS_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${API_KEY}`,
      'Content-Type': 'application/json',
      model: 's2-pro',
    },
    body: JSON.stringify({
      text,
      format: 'mp3',
      mp3_bitrate: 128,
      latency: 'balanced',
      reference_id: GUIDE_VOICE_ID,
    }),
  });

  if (!res.ok) {
    const err = await res.text();
    throw new Error(`Fish Audio ${res.status}: ${err}`);
  }

  const buf = Buffer.from(await res.arrayBuffer());
  writeFileSync(outPath, buf);
  console.log(`     ✓ ${buf.length} bytes`);
}

async function main() {
  for (const [locale, steps] of Object.entries(STEPS)) {
    const dir = join(ROOT, 'assets', 'sounds', 'tour', locale);
    mkdirSync(dir, { recursive: true });
    console.log(`\n[${locale}]`);
    for (let i = 0; i < steps.length; i++) {
      const outPath = join(dir, `step${i + 1}.mp3`);
      await generateOne(steps[i], outPath);
      // Small delay to avoid rate-limiting
      await new Promise((r) => setTimeout(r, 400));
    }
  }
  console.log('\n✅ All tour audio files generated.');
  console.log('Next: uncomment require() lines in OnboardingTour.tsx STATIC_AUDIO map.');
}

main().catch((e) => { console.error(e); process.exit(1); });
