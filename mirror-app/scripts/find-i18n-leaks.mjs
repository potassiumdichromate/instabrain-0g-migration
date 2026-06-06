#!/usr/bin/env node
/**
 * Lint: find hardcoded CJK strings in JSX/TS that should be in i18n.
 *
 * Usage:
 *   cd mirror-app
 *   node scripts/find-i18n-leaks.mjs           # report only
 *   node scripts/find-i18n-leaks.mjs --strict  # exit 1 on any leak (CI use)
 *
 * Heuristic:
 *   - Scan app/, components/, lib/ recursively (excluding lib/i18n/locales/)
 *   - Flag any source line containing CJK characters [一-鿿]
 *   - Skip comments (lines starting with // or *)
 *   - Skip lines already inside a t('...') call
 *   - Skip URL strings
 *
 * Output: file:line  …context… (alphabetically sorted by file)
 *
 * Why this exists:
 *   When we add a 3rd language (e.g. ja, ko), the only sustainable workflow
 *   is "lint catches every CJK string still in code, we fix in one pass,
 *   then translation is just adding one more locale file". Without this we
 *   have to manually grep + recheck every screen each time.
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const SCAN_DIRS = ['app', 'components', 'lib', 'constants'];
const SKIP_PATHS = [
  'lib/i18n/locales',          // translation files SHOULD have CJK
  'lib/coaching',              // backend prompt strings
  'experiments',               // local research
  'node_modules',
  '.expo',
];
const SKIP_FILE_NAMES = new Set([
  'find-i18n-leaks.mjs',       // this script
]);

const CJK = /[一-鿿]/;
const URL_RE = /https?:\/\//;
const TFN_RE = /\bt\(\s*['"`]/;            // already inside t('...')
const COMMENT_RE = /^\s*(\/\/|\*|\/\*)/;

const args = process.argv.slice(2);
const strict = args.includes('--strict');

function* walk(dir) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name);
    if (SKIP_PATHS.some((s) => p.includes(s))) continue;
    if (SKIP_FILE_NAMES.has(ent.name)) continue;
    if (ent.isDirectory()) yield* walk(p);
    else if (/\.(tsx?|jsx?|mjs)$/.test(ent.name)) yield p;
  }
}

const leaks = [];
for (const dir of SCAN_DIRS) {
  const full = path.join(ROOT, dir);
  if (!fs.existsSync(full)) continue;
  for (const file of walk(full)) {
    const text = fs.readFileSync(file, 'utf8');
    text.split('\n').forEach((line, i) => {
      if (!CJK.test(line)) return;
      if (COMMENT_RE.test(line)) return;
      // If the only CJK on this line is inside a t() call, skip
      // (rough check — strips t('...'|"..."|`...`) chunks then re-tests)
      const stripped = line.replace(/\bt\(\s*[`'"][^`'"]*[`'"][^)]*\)/g, '');
      if (!CJK.test(stripped)) return;
      if (URL_RE.test(line)) return;
      const rel = path.relative(ROOT, file);
      leaks.push({ file: rel, line: i + 1, text: line.trim().slice(0, 100) });
    });
  }
}

leaks.sort((a, b) => (a.file === b.file ? a.line - b.line : a.file.localeCompare(b.file)));

if (leaks.length === 0) {
  console.log('✓ No hardcoded CJK leaks found.');
  process.exit(0);
}

console.log(`⚠ Found ${leaks.length} hardcoded CJK strings (potential i18n leaks):\n`);
let lastFile = '';
for (const l of leaks) {
  if (l.file !== lastFile) {
    console.log(`\n  ${l.file}`);
    lastFile = l.file;
  }
  console.log(`    L${String(l.line).padStart(4, ' ')}  ${l.text}`);
}
console.log(`\n${leaks.length} total.\n`);

if (strict) process.exit(1);
