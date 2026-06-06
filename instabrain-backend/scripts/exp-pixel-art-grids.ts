/**
 * exp-pixel-art-grids.ts
 *
 * One-shot experiment: ask Gemini 2.5 Flash to generate small binary pixel-art
 * grids at 4 different sizes (12, 16, 20, 24) for the same set of prompts, then
 * print each result as ASCII so we can eyeball which grid size is the sweet
 * spot for the Mirror character custom-accessory feature.
 *
 *   Run:  cd instabrain-backend && npx tsx scripts/exp-pixel-art-grids.ts
 *
 * Reads GEMINI_API_KEY from .env.local automatically (Next.js convention).
 */

import { GoogleGenAI, Type } from '@google/genai';
import { readFileSync, writeFileSync } from 'fs';
import { resolve } from 'path';

// ─── Manual .env.local loader (no dotenv dep needed) ─────────────────────────
function loadEnvLocal() {
  try {
    const envPath = resolve(process.cwd(), '.env.local');
    const raw = readFileSync(envPath, 'utf-8');
    for (const line of raw.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq === -1) continue;
      const key = trimmed.slice(0, eq).trim();
      let val = trimmed.slice(eq + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      // Vercel's `vercel env pull` writes multiline values with literal `\n`
      // sequences inside double-quoted strings. Unescape them so API keys
      // (which definitely have no real newlines) come out clean.
      val = val.replace(/\\n/g, '\n').trim();
      if (!process.env[key]) process.env[key] = val;
    }
  } catch (e) {
    console.warn('[env] could not load .env.local:', (e as Error).message);
  }
}
loadEnvLocal();

// ─── Test matrix ─────────────────────────────────────────────────────────────
const PROMPTS = [
  { zh: '皇冠', en: 'a simple iconic crown' },
  { zh: '星星', en: 'a 5-pointed star' },
  { zh: '愛心', en: 'a heart shape' },
  { zh: '太陽眼鏡', en: 'sunglasses' },
  { zh: '鼻環', en: 'a small nose ring (single ring)' },
  { zh: '皇冠頭巾', en: 'a bandana headband' },
];

const SIZES = [12, 16, 20, 24];

interface Result {
  prompt: string;
  size: number;
  grid: number[][] | null;
  raw: string;
  durationMs: number;
  error?: string;
}

// ─── Single call ─────────────────────────────────────────────────────────────
async function generateGrid(
  genai: GoogleGenAI,
  description: { zh: string; en: string },
  size: number,
): Promise<Result> {
  const t0 = Date.now();
  const sysPrompt = `You generate small monochrome pixel-art icons as binary grids.

Rules:
- The grid is exactly ${size} rows × ${size} columns.
- Each cell is 0 (empty) or 1 (filled).
- Draw a clear, iconic, recognizable silhouette of the requested object.
- Center the object. Leave some empty padding around it.
- Prefer bold outlines and simple shapes — this is pixel art, not photography.
- Output ONLY valid JSON matching the schema. No prose, no markdown.`;

  const userMsg = `Draw: ${description.zh} (${description.en})

Output a ${size}×${size} binary grid (array of ${size} arrays, each containing ${size} integers 0 or 1).`;

  try {
    const response = await genai.models.generateContent({
      model: 'gemini-2.5-flash',
      contents: [{ role: 'user', parts: [{ text: userMsg }] }],
      config: {
        systemInstruction: sysPrompt,
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            grid: {
              type: Type.ARRAY,
              items: {
                type: Type.ARRAY,
                items: { type: Type.INTEGER },
              },
            },
          },
          required: ['grid'],
        },
        thinkingConfig: { thinkingBudget: 0 },
        maxOutputTokens: 4000,
        temperature: 0.4,
      },
    });

    const raw = (response.text ?? '').trim();
    const parsed = JSON.parse(raw);
    const grid = parsed.grid as number[][] | null;
    return {
      prompt: description.zh,
      size,
      grid,
      raw,
      durationMs: Date.now() - t0,
    };
  } catch (e) {
    return {
      prompt: description.zh,
      size,
      grid: null,
      raw: '',
      durationMs: Date.now() - t0,
      error: (e as Error).message,
    };
  }
}

// ─── Pretty-print a grid as ASCII ────────────────────────────────────────────
function renderAscii(grid: number[][] | null, size: number): string {
  if (!grid) return '(no grid)';
  const lines: string[] = [];
  // Top border
  lines.push('┌' + '─'.repeat(size * 2) + '┐');
  for (let r = 0; r < grid.length; r++) {
    let line = '│';
    const row = grid[r] ?? [];
    for (let c = 0; c < size; c++) {
      const v = row[c];
      line += v === 1 ? '██' : '··';
    }
    line += '│';
    lines.push(line);
  }
  // Bottom border
  lines.push('└' + '─'.repeat(size * 2) + '┘');
  return lines.join('\n');
}

// ─── Validation (same heuristic the prod renderer would use) ────────────────
function validateGrid(grid: number[][] | null, size: number): {
  ok: boolean;
  filled: number;
  reason?: string;
} {
  if (!grid) return { ok: false, filled: 0, reason: 'null grid' };
  if (grid.length !== size) {
    return { ok: false, filled: 0, reason: `wrong row count: ${grid.length} (expected ${size})` };
  }
  let filled = 0;
  for (let r = 0; r < size; r++) {
    const row = grid[r];
    if (!Array.isArray(row) || row.length !== size) {
      return { ok: false, filled, reason: `row ${r} has wrong length: ${row?.length}` };
    }
    for (let c = 0; c < size; c++) {
      const v = row[c];
      if (v !== 0 && v !== 1) {
        return { ok: false, filled, reason: `row ${r} col ${c} non-binary: ${v}` };
      }
      if (v === 1) filled++;
    }
  }
  // Heuristic quality bands
  const total = size * size;
  const ratio = filled / total;
  if (ratio < 0.05) return { ok: false, filled, reason: `too sparse (${(ratio * 100).toFixed(1)}%)` };
  if (ratio > 0.7) return { ok: false, filled, reason: `too dense (${(ratio * 100).toFixed(1)}%)` };
  return { ok: true, filled };
}

// ─── Main ────────────────────────────────────────────────────────────────────
async function main() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    console.error('GEMINI_API_KEY not found in .env.local');
    process.exit(1);
  }
  const genai = new GoogleGenAI({ apiKey });

  console.log('═'.repeat(80));
  console.log('Pixel-Art Grid Experiment — Mirror character custom accessories');
  console.log('═'.repeat(80));
  console.log(`Prompts: ${PROMPTS.length} | Sizes: ${SIZES.join(', ')} | Total calls: ${PROMPTS.length * SIZES.length}\n`);

  const results: Result[] = [];

  // Sequential to avoid rate-limit noise + keep output ordered
  for (const prompt of PROMPTS) {
    for (const size of SIZES) {
      process.stdout.write(`[${prompt.zh.padEnd(8, ' ')}] size=${size}  ...  `);
      const r = await generateGrid(genai, prompt, size);
      const v = validateGrid(r.grid, size);
      const status = v.ok ? '✓' : '✗';
      const note = v.ok
        ? `filled=${v.filled} (${((v.filled / (size * size)) * 100).toFixed(1)}%)`
        : `FAIL: ${v.reason}` + (r.error ? ` — err=${r.error.slice(0, 200)}` : '') + (r.raw ? ` — raw=${r.raw.slice(0, 200)}` : '');
      console.log(`${status}  ${r.durationMs}ms  ${note}`);
      results.push(r);
    }
  }

  // ─── Print all grids grouped by prompt ────────────────────────────────────
  console.log('\n' + '═'.repeat(80));
  console.log('VISUAL OUTPUT (grouped by prompt, smallest → largest)');
  console.log('═'.repeat(80));

  for (const prompt of PROMPTS) {
    console.log(`\n┄┄┄ ${prompt.zh} (${prompt.en}) ┄┄┄`);
    for (const size of SIZES) {
      const r = results.find((x) => x.prompt === prompt.zh && x.size === size);
      if (!r) continue;
      const v = validateGrid(r.grid, size);
      console.log(`\n  ▸ size ${size}×${size}  ${v.ok ? '✓' : '✗ ' + (v.reason ?? '')}`);
      console.log(renderAscii(r.grid, size).split('\n').map((line) => '    ' + line).join('\n'));
    }
  }

  // ─── Summary table ────────────────────────────────────────────────────────
  console.log('\n' + '═'.repeat(80));
  console.log('SUMMARY');
  console.log('═'.repeat(80));
  console.log(`prompt`.padEnd(12, ' ') + SIZES.map((s) => `size${s}`.padStart(10, ' ')).join('') + '  avg ms');
  for (const prompt of PROMPTS) {
    const row = results.filter((r) => r.prompt === prompt.zh);
    const cells = SIZES.map((s) => {
      const r = row.find((x) => x.size === s);
      if (!r) return 'n/a'.padStart(10, ' ');
      const v = validateGrid(r.grid, s);
      const sym = v.ok ? '✓' : '✗';
      const fill = v.ok ? `${((v.filled / (s * s)) * 100).toFixed(0)}%` : 'fail';
      return `${sym} ${fill}`.padStart(10, ' ');
    }).join('');
    const avgMs = Math.round(row.reduce((sum, r) => sum + r.durationMs, 0) / row.length);
    console.log(prompt.zh.padEnd(12, ' ') + cells + `  ${avgMs}ms`);
  }

  // ─── HTML output ──────────────────────────────────────────────────────────
  const html = renderHtml(results);
  const outPath = resolve(process.cwd(), 'scripts/exp-pixel-art-grids-output.html');
  writeFileSync(outPath, html);
  console.log(`\nHTML preview: ${outPath}`);
  console.log(`Open with:   open ${outPath}\n`);

  console.log('Done.\n');
}

// ─── HTML renderer ───────────────────────────────────────────────────────────
function renderHtml(results: Result[]): string {
  const rowsBy: Record<string, Result[]> = {};
  for (const r of results) {
    (rowsBy[r.prompt] ??= []).push(r);
  }
  const cellPx = 12; // each pixel cell renders this big in the HTML preview

  const promptSections = Object.entries(rowsBy).map(([prompt, rows]) => {
    const cards = rows.map((r) => {
      const v = validateGrid(r.grid, r.size);
      const status = v.ok
        ? `<span class="ok">✓ ${((v.filled / (r.size * r.size)) * 100).toFixed(0)}% filled</span>`
        : `<span class="fail">✗ ${v.reason ?? 'fail'}</span>`;
      const gridHtml = r.grid
        ? `<div class="grid" style="grid-template-columns: repeat(${r.size}, ${cellPx}px); width: ${r.size * cellPx}px;">${
            r.grid.flatMap((row, ri) => row.map((cell, ci) => `<i class="${cell ? 'on' : 'off'}" title="${ri},${ci}"></i>`)).join('')
          }</div>`
        : `<div class="empty">(no grid)</div>`;
      return `
        <div class="card">
          <div class="meta">
            <strong>${r.size}×${r.size}</strong>
            <span class="time">${r.durationMs}ms</span>
            ${status}
          </div>
          ${gridHtml}
        </div>`;
    }).join('');
    return `
      <section>
        <h2>${prompt}</h2>
        <div class="cards">${cards}</div>
      </section>`;
  }).join('');

  return `<!doctype html>
<html lang="zh-TW">
<head>
<meta charset="utf-8" />
<title>Mirror — Pixel-art Grid Experiment</title>
<style>
  body { font-family: -apple-system, sans-serif; background: #f5f3ec; color: #111; margin: 0; padding: 24px; }
  h1 { letter-spacing: 4px; }
  h2 { letter-spacing: 2px; margin: 32px 0 12px; padding-bottom: 6px; border-bottom: 2px solid #111; }
  .meta { display: flex; gap: 12px; align-items: center; margin-bottom: 8px; font-size: 12px; }
  .time { color: #888; }
  .ok { color: #2B8A3E; }
  .fail { color: #C00; }
  .cards { display: flex; flex-wrap: wrap; gap: 24px; }
  .card { padding: 12px; border: 2px solid #111; background: #fff; }
  .grid { display: grid; gap: 0; }
  .grid i { display: block; width: ${cellPx}px; height: ${cellPx}px; }
  .grid i.on { background: #111; }
  .grid i.off { background: transparent; }
  .empty { color: #888; padding: 12px; }
  .legend { margin-top: 12px; color: #666; font-size: 12px; }
</style>
</head>
<body>
  <h1>MIRROR · PIXEL-ART GRID EXPERIMENT</h1>
  <p class="legend">Each accessory rendered at 4 LLM-generated grid sizes. Cell size = ${cellPx}px (would be smaller in production).</p>
  ${promptSections}
</body>
</html>`;
}

main().catch((e) => {
  console.error('FATAL:', e);
  process.exit(1);
});
