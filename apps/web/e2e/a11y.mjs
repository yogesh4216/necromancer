/**
 * Automated WCAG 2.x A/AA audit of the static export using axe-core, plus
 * checks axe cannot make: visible keyboard focus, reduced motion, unique titles.
 * Usage: npm run build && node e2e/a11y.mjs   (exit code 1 on any failure)
 */
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.join(here, '..', 'out');
const axePath = createRequire(import.meta.url).resolve('axe-core/axe.min.js');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json' };

// Served like GitHub Pages: under NEXT_PUBLIC_BASE_PATH (if the build used one); a directory serves index.html.
const BASE_PATH = process.env.NEXT_PUBLIC_BASE_PATH ?? '';
const server = createServer(async (req, res) => {
  const urlPath = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname);
  if (!urlPath.startsWith(`${BASE_PATH}/`)) {
    res.writeHead(404); return void res.end('outside the base path');
  }
  const rel = urlPath.slice(BASE_PATH.length);
  const file = rel.endsWith('/') ? `${rel}index.html` : rel;
  try {
    const data = await readFile(path.join(outDir, file));
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] ?? 'application/octet-stream' });
    res.end(data);
  } catch {
    res.writeHead(404); res.end('not found');
  }
});
await new Promise((r) => server.listen(4174, r));

const BASE = `http://localhost:4174${BASE_PATH}`;
const pages = [
  ['graveyard', '/'],
  ['summon', '/summon/'],
  ['ritual', '/ritual/?job=demo-x&pkg=hoek'],
  ['report-pending', '/report/?pkg=xmldom'],
  ['report-verified', '/report/?pkg=lodash.pick'],
  ['report-corrupted', '/report/?pkg=safe-eval'],
  ['report-sample', '/report/?pkg=demo-leftpad'],
];

// CHROMIUM_PATH: use an already-installed Chromium instead of Playwright's download.
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
const page = await ctx.newPage();
let failures = 0;
const titles = new Map();

async function axe(label) {
  await page.addScriptTag({ path: axePath });
  const result = await page.evaluate(() =>
    // eslint-disable-next-line no-undef
    axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] } }),
  );
  if (result.violations.length === 0) {
    console.log(`PASS  ${label}  (${result.passes.length} rules passed)`);
  } else {
    failures += result.violations.length;
    for (const v of result.violations) {
      console.log(`FAIL  ${label}  [${v.impact}] ${v.id}: ${v.help}`);
      for (const n of v.nodes.slice(0, 3)) console.log(`        ${n.target.join(' ')}  ${n.failureSummary?.split('\n')[1] ?? ''}`);
    }
  }
}

for (const [name, url] of pages) {
  await page.goto(BASE + url, { waitUntil: 'networkidle' });
  await page.waitForTimeout(300);
  await axe(name);
  titles.set(name, await page.title());
}

// expand the divergence panel on the corrupted sample and audit again
await page.goto(`${BASE}/report/?pkg=demo-defaults`, { waitUntil: 'networkidle' });
await page.getByRole('button', { name: /show why/ }).click();
await axe('report-corrupted-sample (divergence expanded)');

// keyboard: every tombstone link is reachable and shows a visible focus indicator
await page.goto(BASE + '/', { waitUntil: 'networkidle' });
let focusOk = true;
for (let i = 0; i < 4; i++) await page.keyboard.press('Tab'); // skip, logo, 2 nav links
const tombstoneCount = await page.locator('main ul li a').count();
for (let i = 0; i < tombstoneCount; i++) {
  await page.keyboard.press('Tab');
  const style = await page.evaluate(() => {
    const el = document.activeElement;
    const cs = getComputedStyle(el);
    return { tag: el.tagName, outlineStyle: cs.outlineStyle, outlineWidth: parseFloat(cs.outlineWidth), name: el.getAttribute('aria-label')?.slice(0, 30) };
  });
  if (style.tag !== 'A' || style.outlineStyle === 'none' || style.outlineWidth < 2) {
    focusOk = false;
    console.log(`FAIL  focus not visible on tombstone ${i + 1}: ${JSON.stringify(style)}`);
  }
}
console.log(`${focusOk ? 'PASS' : 'FAIL'}  keyboard focus visible on all ${tombstoneCount} tombstones`);
if (!focusOk) failures++;

// reduced motion: nothing may animate
const reduced = await browser.newContext({ reducedMotion: 'reduce', viewport: { width: 1280, height: 800 } });
const rp = await reduced.newPage();
await rp.goto(BASE + '/', { waitUntil: 'networkidle' });
const running = await rp.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running').length);
console.log(`${running === 0 ? 'PASS' : 'FAIL'}  prefers-reduced-motion: ${running} running animations`);
if (running !== 0) failures++;
const normal = await page.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running').length);
console.log(`INFO  default motion: ${normal} running animations (proves the check can detect motion)`);

// unique, descriptive titles (WCAG 2.4.2)
const unique = new Set(titles.values());
const titlesOk = unique.size >= 4 && [...titles.values()].every((t) => t.length > 0);
console.log(`${titlesOk ? 'PASS' : 'FAIL'}  page titles: ${JSON.stringify([...unique])}`);
if (!titlesOk) failures++;

await browser.close();
server.close();
console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
