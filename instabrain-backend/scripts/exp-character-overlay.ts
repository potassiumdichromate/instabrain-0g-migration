/**
 * exp-character-overlay.ts
 *
 * Renders side-by-side comparison: same accessory rendered as
 * (A) LLM-generated 16×16 pixel grid  vs  (B) emoji at same slot,
 * both overlaid on a Mirror-avatar look-alike head.
 *
 *   Run:  cd instabrain-backend && npx tsx scripts/exp-character-overlay.ts
 *
 * Output: scripts/exp-character-overlay-output.html
 */

import { GoogleGenAI, Type } from '@google/genai';
import { readFileSync, writeFileSync } from 'fs';
import { resolve } from 'path';

// ─── env loader (handles vercel env pull's escaped \n) ───────────────────────
function loadEnvLocal() {
  try {
    const raw = readFileSync(resolve(process.cwd(), '.env.local'), 'utf-8');
    for (const line of raw.split('\n')) {
      const t = line.trim();
      if (!t || t.startsWith('#')) continue;
      const eq = t.indexOf('=');
      if (eq === -1) continue;
      const key = t.slice(0, eq).trim();
      let val = t.slice(eq + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      val = val.replace(/\\n/g, '\n').trim();
      if (!process.env[key]) process.env[key] = val;
    }
  } catch (e) { console.warn('[env]', (e as Error).message); }
}
loadEnvLocal();

const GRID_SIZE = 16;
const MAX_RETRIES = 2;

// Slot positions on the 16×20 avatar grid (in avatar-grid coords, 1 cell = 8 device px).
// Mirror's animation zones (eyes y=6-9, mouth y=10-11) MUST be avoided.
const SLOTS = {
  head_top:   { x: 8,  y: 1,  desc: '頭頂上方' },
  forehead:   { x: 8,  y: 4,  desc: '額頭中央' },
  nose:       { x: 8,  y: 9,  desc: '鼻子位置' },     // borderline w/ mouth, use carefully
  left_ear:   { x: 2,  y: 6,  desc: '左耳' },
  right_ear:  { x: 14, y: 6,  desc: '右耳' },
  neck:       { x: 8,  y: 13, desc: '脖子' },
  chest:      { x: 8,  y: 16, desc: '胸口' },
} as const;
type SlotName = keyof typeof SLOTS;

const PROMPTS: { description: string; slot: SlotName }[] = [
  { description: '皇冠',   slot: 'head_top' },
  { description: '鼻環',   slot: 'nose' },
  { description: '蝴蝶結', slot: 'neck' },
];

// ─── LLM calls ───────────────────────────────────────────────────────────────
async function generateGrid(genai: GoogleGenAI, description: string): Promise<{ grid: number[][] | null; raw: string; err?: string }> {
  const sysPrompt = `You generate small monochrome pixel-art icons as binary grids.

Rules:
- The grid is exactly ${GRID_SIZE} rows × ${GRID_SIZE} columns.
- Each cell is 0 (empty) or 1 (filled).
- Draw a clear, iconic, recognizable silhouette of the requested object.
- Center the object. Leave 1-2 rows of empty padding at top and bottom.
- Aim for 20-40% filled cells. NEVER return an all-zero grid.
- Bold outlines, simple shapes — pixel art aesthetic.
- Output ONLY valid JSON matching the schema.`;

  try {
    const r = await genai.models.generateContent({
      model: 'gemini-2.5-flash',
      contents: [{ role: 'user', parts: [{ text: `Draw: ${description}. Output a ${GRID_SIZE}×${GRID_SIZE} binary grid.` }] }],
      config: {
        systemInstruction: sysPrompt,
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: { grid: { type: Type.ARRAY, items: { type: Type.ARRAY, items: { type: Type.INTEGER } } } },
          required: ['grid'],
        },
        thinkingConfig: { thinkingBudget: 0 },
        maxOutputTokens: 4000,
        temperature: 0.4,
      },
    });
    const raw = (r.text ?? '').trim();
    const parsed = JSON.parse(raw);
    return { grid: parsed.grid ?? null, raw };
  } catch (e) {
    return { grid: null, raw: '', err: (e as Error).message };
  }
}

async function pickEmoji(genai: GoogleGenAI, description: string): Promise<{ emoji: string; err?: string }> {
  try {
    const r = await genai.models.generateContent({
      model: 'gemini-2.5-flash',
      contents: [{ role: 'user', parts: [{ text: `Pick the single most fitting emoji to represent: ${description}. Reply with EXACTLY one emoji character, nothing else.` }] }],
      config: {
        systemInstruction: 'You output exactly one emoji and nothing else. No words, no quotes, no explanations.',
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: { emoji: { type: Type.STRING } },
          required: ['emoji'],
        },
        thinkingConfig: { thinkingBudget: 0 },
        maxOutputTokens: 100,
        temperature: 0.2,
      },
    });
    const raw = (r.text ?? '').trim();
    const parsed = JSON.parse(raw);
    return { emoji: String(parsed.emoji ?? '').trim() };
  } catch (e) {
    return { emoji: '?', err: (e as Error).message };
  }
}

function gridFilledRatio(grid: number[][] | null): number {
  if (!grid) return 0;
  let n = 0;
  for (const row of grid) for (const c of row) if (c === 1) n++;
  return n / (GRID_SIZE * GRID_SIZE);
}

// ─── Main ────────────────────────────────────────────────────────────────────
async function main() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) { console.error('GEMINI_API_KEY missing'); process.exit(1); }
  const genai = new GoogleGenAI({ apiKey });

  console.log(`Generating ${PROMPTS.length} pixel grids + ${PROMPTS.length} emoji picks...\n`);
  const results: Array<{
    description: string; slot: SlotName; grid: number[][] | null; emoji: string;
    gridAttempts: number; gridFilled: number;
  }> = [];

  for (const p of PROMPTS) {
    process.stdout.write(`[${p.description}]  pixel grid... `);
    let grid: number[][] | null = null;
    let attempts = 0;
    for (let i = 0; i < MAX_RETRIES + 1; i++) {
      attempts++;
      const r = await generateGrid(genai, p.description);
      const ratio = gridFilledRatio(r.grid);
      if (r.grid && ratio >= 0.05 && ratio <= 0.7) { grid = r.grid; break; }
    }
    process.stdout.write(`${grid ? '✓' : '✗'} (${attempts} attempts)  emoji... `);
    const e = await pickEmoji(genai, p.description);
    console.log(`${e.emoji}`);
    results.push({
      description: p.description,
      slot: p.slot,
      grid,
      emoji: e.emoji,
      gridAttempts: attempts,
      gridFilled: gridFilledRatio(grid),
    });
  }

  const outPath = resolve(process.cwd(), 'scripts/exp-character-overlay-output.html');
  writeFileSync(outPath, renderHtml(results));
  console.log(`\nHTML preview: ${outPath}`);
  console.log(`Open with:   open ${outPath}\n`);
}

// ─── HTML renderer ───────────────────────────────────────────────────────────
function renderHtml(results: Awaited<ReturnType<typeof main>> extends infer _ ? Array<{
  description: string; slot: SlotName; grid: number[][] | null; emoji: string; gridAttempts: number; gridFilled: number;
}> : never): string {
  // Avatar = 16×20 grid, 1 cell = 12px in preview
  const PX = 12;
  const AVATAR_W = 16 * PX;
  const AVATAR_H = 20 * PX;
  // Skin/hair colors approximated (Mirror M.ink + medium skin)
  const INK = '#111';
  const SKIN = '#e8c4a0';
  const PAPER = '#f5f3ec';
  const ACCENT = '#E45A2C';

  // Render a simple Mirror-style avatar head as CSS-positioned divs.
  // 16-wide × 20-tall grid. Approximation of the actual Skia avatar.
  function renderAvatarBase(): string {
    const cells: Array<{ x: number; y: number; w: number; h: number; c: string }> = [
      // Hair (top): rows 0-3, cols 2-13
      { x: 2, y: 0, w: 12, h: 1, c: INK },
      { x: 2, y: 1, w: 12, h: 1, c: INK },
      { x: 2, y: 2, w: 12, h: 1, c: INK },
      // Skin face: rows 3-12
      { x: 2, y: 3, w: 12, h: 1, c: SKIN },
      { x: 2, y: 4, w: 12, h: 8, c: SKIN },
      // Eyes: rows 6-7
      { x: 4, y: 6, w: 2, h: 2, c: INK },
      { x: 10, y: 6, w: 2, h: 2, c: INK },
      // Mouth: row 10
      { x: 6, y: 10, w: 4, h: 1, c: INK },
      // Neck
      { x: 7, y: 13, w: 2, h: 1, c: SKIN },
      // Body (jacket)
      { x: 1, y: 14, w: 14, h: 6, c: INK },
      // Tie
      { x: 7, y: 14, w: 2, h: 4, c: ACCENT },
    ];
    return cells.map((c) =>
      `<div style="position:absolute;left:${c.x * PX}px;top:${c.y * PX}px;width:${c.w * PX}px;height:${c.h * PX}px;background:${c.c}"></div>`
    ).join('');
  }

  // Render the LLM pixel grid as overlay at a slot
  function renderPixelOverlay(grid: number[][], slot: SlotName, color = INK): string {
    const slotPos = SLOTS[slot];
    // Center the 16x16 grid around the slot point. Each grid cell renders as PX/2 pixels (8x scale) so the overlay is ~half the avatar size.
    const cellPx = PX / 2;
    const overlayW = GRID_SIZE * cellPx;
    const overlayH = GRID_SIZE * cellPx;
    const left = slotPos.x * PX - overlayW / 2;
    const top = slotPos.y * PX - overlayH / 2;
    const cellsHtml = grid.flatMap((row, ri) =>
      row.map((cell, ci) =>
        cell ? `<div style="position:absolute;left:${ci * cellPx}px;top:${ri * cellPx}px;width:${cellPx}px;height:${cellPx}px;background:${color}"></div>` : ''
      )
    ).join('');
    return `<div style="position:absolute;left:${left}px;top:${top}px;width:${overlayW}px;height:${overlayH}px;">${cellsHtml}</div>`;
  }

  function renderEmojiOverlay(emoji: string, slot: SlotName): string {
    const slotPos = SLOTS[slot];
    const sizePx = 8 * PX;
    const left = slotPos.x * PX - sizePx / 2;
    const top = slotPos.y * PX - sizePx / 2;
    return `<div style="position:absolute;left:${left}px;top:${top}px;width:${sizePx}px;height:${sizePx}px;display:flex;align-items:center;justify-content:center;font-size:${sizePx * 0.85}px;line-height:1;">${emoji}</div>`;
  }

  function renderAvatarBox(extra: string): string {
    return `<div style="position:relative;width:${AVATAR_W}px;height:${AVATAR_H}px;background:${PAPER};border:2px solid ${INK};">${renderAvatarBase()}${extra}</div>`;
  }

  const sections = results.map((r) => {
    const slotInfo = SLOTS[r.slot];
    const pixelOverlay = r.grid ? renderPixelOverlay(r.grid, r.slot) : '<div style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center;color:#999">no grid</div>';
    const emojiOverlay = renderEmojiOverlay(r.emoji, r.slot);

    // Standalone (no avatar) preview of just the accessory
    const standalonePixel = r.grid ? renderPixelOverlay(r.grid, r.slot).replace(/left:[^;]+;top:[^;]+/, 'left:0;top:0') : '';
    const standaloneCellPx = PX / 2;
    const standalonePixelBox = r.grid
      ? `<div style="position:relative;width:${GRID_SIZE * standaloneCellPx}px;height:${GRID_SIZE * standaloneCellPx}px;background:${PAPER};border:1px solid #ccc;">${
          r.grid.flatMap((row, ri) => row.map((cell, ci) => cell
            ? `<div style="position:absolute;left:${ci * standaloneCellPx}px;top:${ri * standaloneCellPx}px;width:${standaloneCellPx}px;height:${standaloneCellPx}px;background:${INK}"></div>`
            : '')).join('')
        }</div>`
      : '<div style="color:#999">no grid</div>';
    const standaloneEmojiBox = `<div style="width:${GRID_SIZE * standaloneCellPx}px;height:${GRID_SIZE * standaloneCellPx}px;background:${PAPER};border:1px solid #ccc;display:flex;align-items:center;justify-content:center;font-size:${GRID_SIZE * standaloneCellPx * 0.8}px;line-height:1;">${r.emoji}</div>`;

    return `
      <section class="prompt-section">
        <h2>${r.description} <span class="meta">slot: ${r.slot} (${slotInfo.desc}) · grid attempts: ${r.gridAttempts} · filled: ${(r.gridFilled * 100).toFixed(0)}%</span></h2>

        <div class="row">
          <div class="variant">
            <h3>(A) Pixel Grid Overlay</h3>
            ${renderAvatarBox(pixelOverlay)}
          </div>
          <div class="variant">
            <h3>(B) Emoji Overlay</h3>
            ${renderAvatarBox(emojiOverlay)}
          </div>
          <div class="variant">
            <h3>Standalone (zoomed)</h3>
            <div style="display:flex;gap:16px;align-items:center;">
              <div style="text-align:center;font-size:11px;color:#666">
                <div style="margin-bottom:4px">pixel</div>
                ${standalonePixelBox}
              </div>
              <div style="text-align:center;font-size:11px;color:#666">
                <div style="margin-bottom:4px">emoji</div>
                ${standaloneEmojiBox}
              </div>
            </div>
          </div>
        </div>
      </section>`;
  }).join('');

  return `<!doctype html>
<html lang="zh-TW">
<head>
<meta charset="utf-8" />
<title>Mirror — Pixel vs Emoji Overlay</title>
<style>
  body { font-family: -apple-system, sans-serif; background: #fafaf6; color: #111; margin: 0; padding: 24px; }
  h1 { letter-spacing: 4px; margin-bottom: 4px; }
  .legend { color: #666; font-size: 13px; margin-bottom: 32px; }
  .prompt-section { margin-bottom: 48px; padding-bottom: 32px; border-bottom: 2px dashed #ccc; }
  h2 { letter-spacing: 2px; margin-bottom: 16px; font-size: 18px; }
  h2 .meta { font-size: 11px; color: #888; letter-spacing: 1px; font-weight: normal; margin-left: 8px; }
  h3 { margin: 0 0 12px; font-size: 12px; letter-spacing: 1px; color: #555; }
  .row { display: flex; gap: 32px; flex-wrap: wrap; align-items: flex-start; }
  .variant { padding: 12px; background: #fff; border: 1px solid #ddd; }
</style>
</head>
<body>
  <h1>MIRROR · OVERLAY COMPARISON</h1>
  <p class="legend">Same accessory rendered as (A) LLM ${GRID_SIZE}×${GRID_SIZE} pixel grid vs (B) emoji at the same slot. Avatar approximation matches the production Skia renderer.</p>
  ${sections}
</body>
</html>`;
}

main().catch((e) => { console.error('FATAL:', e); process.exit(1); });
