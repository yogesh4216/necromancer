/**
 * Smoke test of the GitHub Pages build: serves out/ under the base path, the way Pages
 * does, and walks the site in Chromium. Fails on any request that 404s, any console
 * error, a report whose badge does not load, or a Summon page that offers a live ritual.
 *
 * Usage (from apps/web):
 *   NEXT_PUBLIC_BASE_PATH=/necromancer npm run build && NEXT_PUBLIC_BASE_PATH=/necromancer node e2e/smoke.mjs
 */
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.join(here, '..', 'out');
const BASE = process.env.NEXT_PUBLIC_BASE_PATH ?? '';
const PORT = 4175;
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json', '.txt': 'text/plain' };

/** Like GitHub Pages: only paths under the base path exist; a directory serves its index.html. */
const server = createServer(async (req, res) => {
  const urlPath = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname);
  if (!urlPath.startsWith(`${BASE}/`)) {
    res.writeHead(404);
    return void res.end('outside the base path');
  }
  const rel = urlPath.slice(BASE.length);
  const file = rel.endsWith('/') ? `${rel}index.html` : rel;
  try {
    const data = await readFile(path.join(outDir, file));
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] ?? 'application/octet-stream' });
    res.end(data);
  } catch {
    res.writeHead(404);
    res.end('not found');
  }
});
await new Promise((r) => server.listen(PORT, r));
const ROOT = `http://localhost:${PORT}${BASE}`;

const failures = [];
const fail = (msg) => {
  failures.push(msg);
  console.log(`  ✗ ${msg}`);
};
const ok = (msg) => console.log(`  ✓ ${msg}`);

// CHROMIUM_PATH: use an already-installed Chromium instead of Playwright's download.
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
const page = await browser.newPage();
page.on('console', (m) => m.type() === 'error' && fail(`console error on ${page.url()}: ${m.text()}`));
page.on('pageerror', (e) => fail(`page error on ${page.url()}: ${e.message}`));
page.on('response', (r) => r.status() >= 400 && fail(`HTTP ${r.status()} for ${r.url()}`));

try {
  console.log(`Smoke test of ${ROOT}/`);

  await page.goto(`${ROOT}/`, { waitUntil: 'networkidle' });
  const reportLinks = await page.$$eval('a[href*="/report/"]', (as) => [...new Set(as.map((a) => a.getAttribute('href')))]);
  if (reportLinks.length === 0) fail('the graveyard lists no reports');
  else ok(`graveyard lists ${reportLinks.length} reports`);
  for (const href of reportLinks) {
    if (!href.startsWith(`${BASE}/report/`)) fail(`report link without the base path: ${href}`);
  }

  for (const href of reportLinks) {
    await page.goto(`http://localhost:${PORT}${href}`, { waitUntil: 'networkidle' });
    const title = await page.locator('h1').first().textContent();
    const badge = page.locator('img[alt^="Badge:"]');
    if ((await badge.count()) > 0) {
      const loaded = await badge.first().evaluate((img) => img.complete && img.naturalWidth > 0);
      if (!loaded) fail(`badge did not load on ${href}`);
      else ok(`${title?.trim()}: page and badge load`);
    } else {
      ok(`${title?.trim()}: page loads (no badge: ritual not run yet)`);
    }
  }

  // Navigation through the client router keeps the base path.
  await page.goto(`${ROOT}/`, { waitUntil: 'networkidle' });
  await page.getByRole('link', { name: /summon/i }).first().click();
  await page.waitForURL(`${ROOT}/summon/`);
  ok('header link reaches /summon/ under the base path');

  const summonText = (await page.locator('main').textContent()) ?? '';
  if (!/Live rituals are disabled/.test(summonText)) fail('Summon page does not say live rituals are disabled');
  else ok('Summon page says live rituals are disabled');
  if (!summonText.includes('scripts/local-pipeline.mts')) fail('Summon page does not show the local command');
  else ok('Summon page shows the local command');
  if ((await page.locator('input#pkg').count()) > 0) fail('Summon page still offers the package form');

  await page.goto(`${ROOT}/ritual/?job=demo-x&pkg=left-pad`, { waitUntil: 'networkidle' });
  const ritualText = (await page.locator('main').textContent()) ?? '';
  if (/Simulation|in progress/i.test(ritualText) || !/Live rituals are disabled/.test(ritualText)) {
    fail('Ritual page still simulates a ritual');
  } else ok('Ritual page simulates nothing');
} finally {
  await browser.close();
  server.close();
}

if (failures.length > 0) {
  console.log(`\n${failures.length} smoke failure(s).`);
  process.exit(1);
}
console.log('\nSmoke test passed.');
