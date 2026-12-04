/**
 * Records the README demo as video (demo mode: bundled data, simulated ritual).
 * Usage: npm run build && node e2e/record-demo.mjs && ffmpeg ... (see README script)
 */
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { readFile, mkdir, readdir, rename } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.join(here, '..', 'out');
const vidDir = path.join(here, 'video');
await mkdir(vidDir, { recursive: true });
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json' };
const srv = createServer(async (req, res) => {
  const p = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname); const b = p === '/' ? '/index.html' : p;
  for (const c of [b, `${b}.html`]) { try { const d = await readFile(path.join(outDir, c)); res.writeHead(200, { 'content-type': MIME[path.extname(c)] ?? 'application/octet-stream' }); return void res.end(d); } catch {} }
  res.writeHead(404); res.end();
});
await new Promise((r) => srv.listen(4176, r));

// CHROMIUM_PATH: use an already-installed Chromium instead of Playwright's download.
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
const ctx = await browser.newContext({ viewport: { width: 960, height: 600 }, recordVideo: { dir: vidDir, size: { width: 960, height: 600 } } });
const page = await ctx.newPage();
const B = 'http://localhost:4176';
const wait = (ms) => page.waitForTimeout(ms);

await page.goto(B + '/', { waitUntil: 'networkidle' }); await wait(2500);
await page.mouse.wheel(0, 380); await wait(1800);
await page.mouse.wheel(0, 500); await wait(1800);
await page.getByRole('link', { name: /safe-eval/ }).first().click(); await page.waitForLoadState('networkidle'); await wait(2500);
await page.mouse.wheel(0, 420); await wait(2500);
await page.getByRole('link', { name: 'Summon' }).click(); await page.waitForLoadState('networkidle'); await wait(1200);
await page.getByLabel('npm package name').pressSequentially('safe-eval', { delay: 120 }); await wait(700);
await page.getByRole('button', { name: /Begin the ritual/ }).click(); await page.waitForLoadState('networkidle');
await wait(16000); // 6 simulated steps, one every 2.5 s
await ctx.close(); await browser.close(); srv.close();
const vids = (await readdir(vidDir)).filter((f) => f.endsWith('.webm'));
await rename(path.join(vidDir, vids[vids.length - 1]), path.join(vidDir, 'demo.webm'));
console.log('recorded', path.join(vidDir, 'demo.webm'));
