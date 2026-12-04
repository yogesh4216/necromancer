/**
 * Records the README demo as video: the static site in demo mode (bundled real reports;
 * live rituals disabled). Build without a base path first.
 * Frames are screenshots (no Playwright video, so no Playwright-specific ffmpeg needed).
 * Usage: npm run build && node e2e/record-demo.mjs
 *   then: ffmpeg -framerate 8 -i e2e/video/frame-%04d.png -vf "split[a][b];[a]palettegen[p];[b][p]paletteuse" ../../docs/media/demo.gif
 */
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import { readFile, mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.join(here, '..', 'out');
const vidDir = path.join(here, 'video');
await rm(vidDir, { recursive: true, force: true });
await mkdir(vidDir, { recursive: true });
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json' };
const srv = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://x');
  const p = decodeURIComponent(url.pathname);
  // Like GitHub Pages: a directory path without its slash is redirected to it. Next's
  // router falls back to a full load of the slashless URL when an RSC payload is served
  // as text/plain, as Pages does.
  if (!p.endsWith('/') && path.extname(p) === '' && existsSync(path.join(outDir, p, 'index.html'))) {
    res.writeHead(301, { location: `${p}/${url.search}` });
    return void res.end();
  }
  const file = p.endsWith('/') ? `${p}index.html` : p;
  try {
    const d = await readFile(path.join(outDir, file));
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] ?? 'application/octet-stream' });
    res.end(d);
  } catch {
    res.writeHead(404); res.end();
  }
});
await new Promise((r) => srv.listen(4176, r));

// CHROMIUM_PATH: use an already-installed Chromium instead of Playwright's download.
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
const ctx = await browser.newContext({ viewport: { width: 960, height: 600 } });
const page = await ctx.newPage();
const B = 'http://localhost:4176';
let frame = 0;
const FRAME_MS = 125; // 8 fps
/** Hold the current view for `ms`, capturing a frame every FRAME_MS. */
const wait = async (ms) => {
  for (let t = 0; t < ms; t += FRAME_MS) {
    frame++;
    await page.screenshot({ path: path.join(vidDir, `frame-${String(frame).padStart(4, '0')}.png`) });
  }
};

// The graveyard: real runs first.
await page.goto(B + '/', { waitUntil: 'networkidle' }); await wait(2500);
await page.mouse.wheel(0, 420); await wait(2000);
// A verified soul: properties held on every seeded sample.
await page.getByRole('link', { name: /lodash\.pick/ }).first().click(); await page.waitForURL(/\/report\/\?pkg=lodash\.pick$/); await page.waitForLoadState('networkidle'); await wait(2500);
await page.mouse.wheel(0, 520); await wait(2500);
// A corrupted soul: the ritual caught a rewrite that changed behaviour.
await page.goto(B + '/report/?pkg=safe-eval', { waitUntil: 'networkidle' }); await wait(2200);
await page.mouse.wheel(0, 520); await wait(1200);
const why = page.getByRole('button', { name: /show why/ }).first();
if ((await why.count()) > 0) { await why.click(); await wait(3500); }
// Summon: the static site cannot run a ritual; it shows the local command.
await page.getByRole('link', { name: 'Summon' }).click(); await page.waitForURL(/\/summon\/$/); await page.waitForLoadState('networkidle'); await wait(4000);
await ctx.close(); await browser.close(); srv.close();
console.log(`recorded ${frame} frames in ${vidDir}`);
