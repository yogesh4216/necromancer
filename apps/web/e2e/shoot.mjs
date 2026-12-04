/**
 * Screenshot every page of the static export for visual review.
 * Serves out/ on a local port, then captures 1280x800 PNGs into e2e/shots/.
 */
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.join(here, '..', 'out');
const shotsDir = path.join(here, 'shots');
await mkdir(shotsDir, { recursive: true });

const MIME = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
  '.png': 'image/png',
  '.txt': 'text/plain',
};

const server = createServer(async (req, res) => {
  try {
    let urlPath = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname);
    if (urlPath === '/') urlPath = '/index.html';
    const candidates = [
      urlPath,
      urlPath.endsWith('/') ? `${urlPath}index.html` : null,
      `${urlPath}.html`,
      urlPath === '/' ? 'index.html' : null,
    ].filter(Boolean);
    for (const c of candidates) {
      try {
        const data = await readFile(path.join(outDir, c));
        res.writeHead(200, { 'content-type': MIME[path.extname(c)] ?? 'application/octet-stream' });
        res.end(data);
        return;
      } catch {
        /* try next */
      }
    }
    res.writeHead(404);
    res.end('not found');
  } catch {
    res.writeHead(500);
    res.end('error');
  }
});

await new Promise((resolve) => server.listen(4173, resolve));

// CHROMIUM_PATH: use an already-installed Chromium instead of Playwright's download.
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });

const targets = [
  ['graveyard', 'http://localhost:4173/'],
  ['summon', 'http://localhost:4173/summon'],
  ['ritual', 'http://localhost:4173/ritual?job=demo-x&pkg=hoek'],
  ['report-pending', 'http://localhost:4173/report?pkg=safe-eval'],
  ['report-corrupted-sample', 'http://localhost:4173/report?pkg=demo-defaults'],
];

for (const [name, url] of targets) {
  await page.goto(url, { waitUntil: 'networkidle' });
  await page.waitForTimeout(600);
  await page.screenshot({ path: path.join(shotsDir, `${name}.png`), fullPage: true });
  console.log(`shot ${name}`);
}

// keyboard reachability check: tab through the graveyard
await page.goto('http://localhost:4173/', { waitUntil: 'networkidle' });
const focusTrace = [];
for (let i = 0; i < 4; i++) {
  await page.keyboard.press('Tab');
  focusTrace.push(await page.evaluate(() => document.activeElement?.textContent?.slice(0, 40)));
}
console.log('tab order sample:', JSON.stringify(focusTrace));

await browser.close();
server.close();
console.log('done');
