import fs from "node:fs";
import path from "node:path";

const KEY = process.env.GEMINI_API_KEY;
if (!KEY) {
  console.error("GEMINI_API_KEY missing — run with: node --env-file=../../../instabrain-backend/.env.local run.mjs");
  process.exit(1);
}

const ROOT = path.resolve(import.meta.dirname);
const CLIPS_DIR = path.resolve(ROOT, "../../../instabrain-backend/scripts/validation-clips");
const GT_PATH = path.join(CLIPS_DIR, "ground-truth.json");

const BUDGET_USD = 1.5;
const COST_PER_SEC = { pro: 0.017 / 60, flash: 0.006 / 60 };

const VOCABULARIES = {
  V0_Control: [
    "thoughtful","excited","melancholy","nervous","warm","cold",
    "whisper","pause","chuckle","laugh","sigh","inhale","exhale",
    "emphasis","hesitating","rushed","measured",
    "soft","loud",
    "rising-intonation","falling-intonation","flat-intonation",
  ],
  V1_Minimal_12: [
    "whisper","pause","chuckle","emphasis","sigh","excited","melancholy",
    "thoughtful","hesitating","measured","soft","loud",
  ],
  V2_Expanded_25: [
    "thoughtful","excited","melancholy","nervous","warm","cold",
    "whisper","pause","chuckle","laugh","sigh","inhale","exhale",
    "emphasis","hesitating","rushed","measured",
    "soft","loud",
    "rising-intonation","falling-intonation","flat-intonation",
    "analytical","assertive","filler-um","declarative",
  ],
  V3_Ultra_7: [
    "whisper","pause","chuckle","emphasis","sigh","excited","melancholy",
  ],
};

const EQUIVALENCE = {
  emphasis: "stress", excited: "stress",
  pause: "pause-ish", thoughtful: "pause-ish", hesitating: "pause-ish",
  whisper: "quiet", soft: "quiet",
  sigh: "breath", exhale: "breath",
  chuckle: "laughter", laugh: "laughter",
};
const classOf = (tag) => EQUIVALENCE[tag?.toLowerCase?.()] ?? tag?.toLowerCase?.() ?? "";
const toSec = (t) => {
  const m = /^(\d+):(\d+)$/.exec(t ?? "");
  return m ? +m[1] * 60 + +m[2] : NaN;
};

function buildPrompt(vocab) {
  return `You are a voice style annotator. Listen to the audio and re-emit its transcript with inline style tags at positions where you hear the corresponding acoustic event.

Rules:
1. Prefer tags from this canonical list: ${vocab.join(", ")}
2. Every tag must include a timestamp in [MM:SS] format immediately before it.
3. Output strict JSON only — no prose, no markdown fences:
{
  "plain_transcript": "...",
  "tagged_transcript": "[00:03][thoughtful] So I ... [00:07][pause] [00:12][whisper] but honestly ...",
  "events": [
    {"time": "00:03", "tag": "thoughtful", "evidence": "slow onset, falling F0"}
  ]
}
4. The 'evidence' field must briefly describe the acoustic cue you heard.

═══════════════════════════════════════════════════════════════════════════════
STRESS DISAMBIGUATION — READ THIS CAREFULLY
═══════════════════════════════════════════════════════════════════════════════

The tags [emphasis] and [excited] are NOT interchangeable.

[emphasis] — ONE WORD or SHORT PHRASE (1-3 syllables) when amplitude/pitch/duration jumps on that one word. The 'text' field MUST identify the stressed word.
[excited] — WHOLE UTTERANCE OR LONG PHRASE (5+ syllables) of high-energy delivery.

If you detect a single stressed word, you MUST use [emphasis], not [excited].

═══════════════════════════════════════════════════════════════════════════════
GENERAL PRECISION RULES
═══════════════════════════════════════════════════════════════════════════════

5. If unsure about ANY tag, do NOT insert it. Precision matters more than recall — except for [emphasis], which is high-importance.
6. For pause-like events: distinguish [pause] (silence) from [thoughtful] (vocalized hum like 嗯...) from [hesitating] (filled, halting delivery).
7. The transcript MUST be 繁體中文 if the audio is Mandarin.`;
}

async function callGemini({ modelKey, audioBytes, vocab, attempt = 1 }) {
  const model = modelKey === "pro" ? "gemini-2.5-pro" : "gemini-2.5-flash";
  const body = {
    contents: [{
      parts: [
        { inline_data: { mime_type: "audio/mp4", data: audioBytes.toString("base64") } },
        { text: buildPrompt(vocab) },
      ],
    }],
    generationConfig: { responseMimeType: "application/json", temperature: 0.2 },
  };
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${KEY}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 180_000); // 3 min per call
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    clearTimeout(timer);
    const j = await res.json();
    if (!res.ok) return { error: j, parsed: null, raw: "" };
    const txt = j.candidates?.[0]?.content?.parts?.[0]?.text ?? "";
    let parsed = null;
    try { parsed = JSON.parse(txt); } catch { /* swallow */ }
    return { raw: txt, parsed, error: null };
  } catch (e) {
    clearTimeout(timer);
    if (attempt < 3) {
      const wait = 1500 * attempt;
      console.log(`    retry ${attempt + 1}/3 after ${wait}ms (${e.message ?? e.name})`);
      await new Promise((r) => setTimeout(r, wait));
      return callGemini({ modelKey, audioBytes, vocab, attempt: attempt + 1 });
    }
    return { error: { message: String(e?.message ?? e), name: e?.name }, parsed: null, raw: "" };
  }
}

function scoreClip({ gtEvents, predEvents, relaxed }) {
  const WIN = relaxed ? 2.0 : 1.0;
  const matchTag = relaxed
    ? (a, b) => classOf(a) === classOf(b)
    : (a, b) => a?.toLowerCase?.() === b?.toLowerCase?.();

  const gt = gtEvents.map((e) => ({ ...e, t: toSec(e.time) })).filter((e) => !isNaN(e.t));
  const pred = (predEvents ?? []).map((e) => ({ ...e, t: toSec(e.time) })).filter((e) => !isNaN(e.t));

  const gtUsed = new Array(gt.length).fill(false);
  const predUsed = new Array(pred.length).fill(false);
  let tp = 0;

  // Greedy: for each GT event, find closest unused prediction with matching tag class within window
  for (let i = 0; i < gt.length; i++) {
    let best = -1, bestDt = Infinity;
    for (let j = 0; j < pred.length; j++) {
      if (predUsed[j]) continue;
      if (!matchTag(gt[i].tag, pred[j].tag)) continue;
      const dt = Math.abs(gt[i].t - pred[j].t);
      if (dt <= WIN && dt < bestDt) { best = j; bestDt = dt; }
    }
    if (best >= 0) { gtUsed[i] = true; predUsed[best] = true; tp++; }
  }

  const fn = gtUsed.filter((x) => !x).length;
  const fp = predUsed.filter((x) => !x).length;
  return { tp, fp, fn };
}

function accumulatePerTag(agg, { gtEvents, predEvents, relaxed }) {
  const WIN = relaxed ? 2.0 : 1.0;
  const matchTag = relaxed
    ? (a, b) => classOf(a) === classOf(b)
    : (a, b) => a?.toLowerCase?.() === b?.toLowerCase?.();

  const gt = gtEvents.map((e) => ({ ...e, t: toSec(e.time) })).filter((e) => !isNaN(e.t));
  const pred = (predEvents ?? []).map((e) => ({ ...e, t: toSec(e.time) })).filter((e) => !isNaN(e.t));

  const gtUsed = new Array(gt.length).fill(false);
  const predUsed = new Array(pred.length).fill(false);

  for (let i = 0; i < gt.length; i++) {
    let best = -1, bestDt = Infinity;
    for (let j = 0; j < pred.length; j++) {
      if (predUsed[j]) continue;
      if (!matchTag(gt[i].tag, pred[j].tag)) continue;
      const dt = Math.abs(gt[i].t - pred[j].t);
      if (dt <= WIN && dt < bestDt) { best = j; bestDt = dt; }
    }
    if (best >= 0) {
      gtUsed[i] = true; predUsed[best] = true;
      const key = relaxed ? classOf(gt[i].tag) : gt[i].tag.toLowerCase();
      agg[key] ??= { tp: 0, fp: 0, fn: 0 };
      agg[key].tp++;
    }
  }
  for (let i = 0; i < gt.length; i++) {
    if (!gtUsed[i]) {
      const key = relaxed ? classOf(gt[i].tag) : gt[i].tag.toLowerCase();
      agg[key] ??= { tp: 0, fp: 0, fn: 0 };
      agg[key].fn++;
    }
  }
  for (let j = 0; j < pred.length; j++) {
    if (!predUsed[j]) {
      const key = relaxed ? classOf(pred[j].tag) : pred[j].tag.toLowerCase();
      agg[key] ??= { tp: 0, fp: 0, fn: 0 };
      agg[key].fp++;
    }
  }
}

function pr({ tp, fp, fn }) {
  const p = tp + fp === 0 ? 0 : tp / (tp + fp);
  const r = tp + fn === 0 ? 0 : tp / (tp + fn);
  const f1 = p + r === 0 ? 0 : (2 * p * r) / (p + r);
  return { p, r, f1 };
}

async function main() {
  const gt = JSON.parse(fs.readFileSync(GT_PATH, "utf8"));
  const clips = Object.keys(gt).filter((k) => k.endsWith(".m4a")).sort();
  console.log(`Loaded ${clips.length} clips`);

  const outDir = ROOT;
  const allResults = {};
  let costUsd = 0;

  for (const [vocabName, vocab] of Object.entries(VOCABULARIES)) {
    for (const modelKey of ["pro", "flash"]) {
      const runKey = `${vocabName}__${modelKey}`;
      const outPath = path.join(outDir, `raw-${runKey}.json`);
      if (fs.existsSync(outPath)) {
        console.log(`[SKIP] ${runKey} — already exists at ${path.basename(outPath)}`);
        allResults[runKey] = JSON.parse(fs.readFileSync(outPath, "utf8"));
        continue;
      }
      if (costUsd > BUDGET_USD) {
        console.error(`Budget cap ($${BUDGET_USD}) reached, stopping.`);
        break;
      }

      console.log(`\n=== ${vocabName} × ${modelKey} (vocab size ${vocab.length}) ===`);
      const partialPath = path.join(outDir, `partial-${runKey}.json`);
      const run = fs.existsSync(partialPath)
        ? JSON.parse(fs.readFileSync(partialPath, "utf8"))
        : { vocab_name: vocabName, vocab, model: modelKey, per_clip: {} };

      for (const clipName of clips) {
        if (run.per_clip[clipName]?.parsed) { console.log(`  ${clipName} ... (cached)`); continue; }
        const clipPath = path.join(CLIPS_DIR, clipName);
        if (!fs.existsSync(clipPath)) { console.warn(`  missing ${clipName}`); continue; }
        const bytes = fs.readFileSync(clipPath);
        const approxDur = 30;
        costUsd += approxDur * COST_PER_SEC[modelKey];

        process.stdout.write(`  ${clipName} ... `);
        try {
          const { raw, parsed, error } = await callGemini({ modelKey, audioBytes: bytes, vocab });
          if (error) {
            console.log(`ERROR ${JSON.stringify(error).slice(0, 120)}`);
            run.per_clip[clipName] = { error };
          } else {
            const nEvents = parsed?.events?.length ?? 0;
            console.log(`${nEvents} events`);
            run.per_clip[clipName] = { raw, parsed, gt_events: gt[clipName].events };
          }
        } catch (e) {
          console.log(`FATAL ${e.message ?? e}`);
          run.per_clip[clipName] = { error: { message: String(e?.message ?? e) } };
        }
        // progressive save after every clip
        fs.writeFileSync(partialPath, JSON.stringify(run, null, 2));
      }

      fs.writeFileSync(outPath, JSON.stringify(run, null, 2));
      if (fs.existsSync(partialPath)) fs.unlinkSync(partialPath);
      allResults[runKey] = run;
      console.log(`  saved ${path.basename(outPath)}  (running cost ≈ $${costUsd.toFixed(3)})`);
    }
  }

  // ───── Score ─────
  const summary = [];
  for (const [runKey, run] of Object.entries(allResults)) {
    for (const relaxed of [false, true]) {
      let totalTp = 0, totalFp = 0, totalFn = 0;
      const perTag = {};
      for (const [clipName, clipRun] of Object.entries(run.per_clip)) {
        if (!clipRun.parsed) continue;
        const s = scoreClip({
          gtEvents: clipRun.gt_events ?? [],
          predEvents: clipRun.parsed.events ?? [],
          relaxed,
        });
        totalTp += s.tp; totalFp += s.fp; totalFn += s.fn;
        accumulatePerTag(perTag, {
          gtEvents: clipRun.gt_events ?? [],
          predEvents: clipRun.parsed.events ?? [],
          relaxed,
        });
      }
      const overall = pr({ tp: totalTp, fp: totalFp, fn: totalFn });
      summary.push({
        run: runKey,
        mode: relaxed ? "relaxed" : "strict",
        vocab_size: run.vocab.length,
        tp: totalTp, fp: totalFp, fn: totalFn,
        precision: +overall.p.toFixed(3),
        recall: +overall.r.toFixed(3),
        f1: +overall.f1.toFixed(3),
        per_tag: Object.fromEntries(
          Object.entries(perTag).map(([k, v]) => {
            const m = pr(v);
            return [k, { tp: v.tp, fp: v.fp, fn: v.fn, p: +m.p.toFixed(3), r: +m.r.toFixed(3), f1: +m.f1.toFixed(3) }];
          })
        ),
      });
    }
  }

  fs.writeFileSync(path.join(outDir, "summary.json"), JSON.stringify(summary, null, 2));

  // ───── Markdown summary ─────
  const lines = [];
  lines.push("# Exp-03: Tag Vocabulary Sweep Results\n");
  lines.push(`Estimated cost: $${costUsd.toFixed(3)}\n`);
  lines.push("\n## Overall (F1 sorted within each mode)\n");
  lines.push("| Run | Mode | Vocab size | TP | FP | FN | Precision | Recall | F1 |");
  lines.push("|---|---|---|---|---|---|---|---|---|");
  const sorted = [...summary].sort((a, b) => a.mode.localeCompare(b.mode) || b.f1 - a.f1);
  for (const s of sorted) {
    lines.push(`| ${s.run} | ${s.mode} | ${s.vocab_size} | ${s.tp} | ${s.fp} | ${s.fn} | ${s.precision} | ${s.recall} | ${s.f1} |`);
  }

  // Per-tag cross-variant table (relaxed, Pro only — primary model for cold-start)
  const proRelaxed = summary.filter((s) => s.run.endsWith("__pro") && s.mode === "relaxed");
  const allTags = new Set();
  proRelaxed.forEach((s) => Object.keys(s.per_tag).forEach((k) => allTags.add(k)));
  lines.push("\n\n## Per-tag recall — Pro, relaxed\n");
  lines.push(`| Tag class | ${proRelaxed.map((s) => s.run.replace("__pro","")).join(" | ")} |`);
  lines.push(`|${"---|".repeat(proRelaxed.length + 1)}`);
  for (const tag of [...allTags].sort()) {
    const row = proRelaxed.map((s) => {
      const t = s.per_tag[tag];
      if (!t) return "—";
      return `${t.tp}/${t.tp + t.fn} (r=${t.r})`;
    });
    lines.push(`| ${tag} | ${row.join(" | ")} |`);
  }

  fs.writeFileSync(path.join(outDir, "summary.md"), lines.join("\n"));
  console.log("\nWrote summary.md + summary.json");
  console.log(`\nFinal estimated cost: $${costUsd.toFixed(3)}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
