/**
 * Renders the demo video's frames, scene by scene, timed to the voiceover.
 *
 *   npm run build in apps/web (no base path), then scripts/video/voiceover.mts, then:
 *   CHROMIUM_PATH=/opt/pw-browsers/chromium node video/render.mjs [scene ...] [--preview=1.5,8]
 *
 * Card scenes are video/scenes.html; site scenes are the real static demo build with a
 * scripted camera, highlight rings and callouts. Every frame is seeked, not recorded in
 * real time, so animations land exactly on the voice cues whatever the machine speed.
 * Frames: video/frames/<scene>/00001.jpg (1920x1080). video/assemble.mjs makes the MP4.
 */
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Playwright is installed globally here (resolved by require, not by import).
const { chromium } = createRequire(import.meta.url)('playwright');

const here = path.dirname(fileURLToPath(import.meta.url));
// Shared with scripts/video/assemble.mts: frame rate, lead-in before the voice, hold after it.
const timeline = JSON.parse(await readFile(path.join(here, 'timeline.json'), 'utf8'));
const FPS = timeline.fps;
const PRE = timeline.pre;
const POST = timeline.post;
const FADE = 0.3;

const outDir = path.join(here, '..', 'apps', 'web', 'out');
const framesDir = path.join(here, 'frames');
const manifest = JSON.parse(await readFile(path.join(here, '.cache', 'manifest.json'), 'utf8'));

const args = process.argv.slice(2);
const preview = args.find((a) => a.startsWith('--preview='))?.slice(10).split(',').map(Number);
const only = args.filter((a) => !a.startsWith('--'));
if (!existsSync(path.join(outDir, 'index.html'))) throw new Error('build the site first: cd apps/web && npm run build (no NEXT_PUBLIC_BASE_PATH)');

// ---- static server: the demo build at /, the video cards at /__video/ ----
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json', '.txt': 'text/plain' };
const srv = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://x');
  const p = decodeURIComponent(url.pathname);
  const base = p.startsWith('/__video/') ? here : outDir;
  const rel = p.startsWith('/__video/') ? p.slice('/__video'.length) : p;
  // Like GitHub Pages: a directory without its slash redirects to it.
  if (!rel.endsWith('/') && path.extname(rel) === '' && existsSync(path.join(base, rel, 'index.html'))) {
    res.writeHead(301, { location: `${p}/${url.search}` });
    return void res.end();
  }
  const file = rel.endsWith('/') ? `${rel}index.html` : rel;
  try {
    const d = await readFile(path.join(base, file));
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] ?? 'application/octet-stream' });
    res.end(d);
  } catch {
    res.writeHead(404);
    res.end();
  }
});
// VIDEO_PORT lets several renderers run side by side, each with its own scenes.
const PORT = Number(process.env.VIDEO_PORT ?? 4177);
await new Promise((r) => srv.listen(PORT, r));
const B = `http://localhost:${PORT}`;

// ---- in-page helpers for site scenes (rings, callouts, fade, camera) ----
const OVERLAY_CSS = `
  html { scroll-behavior: auto !important; scrollbar-width: none; }
  ::-webkit-scrollbar { display: none; }
  .__ring { position: absolute; pointer-events: none; border-radius: 14px; border: 3px solid var(--c);
    box-shadow: 0 0 0 4px color-mix(in srgb, var(--c) 25%, transparent), 0 0 30px color-mix(in srgb, var(--c) 45%, transparent); z-index: 50; }
  .__callout { position: fixed; left: 50%; top: 64px; width: 620px; margin-left: -310px; z-index: 60;
    background: rgba(20, 26, 21, .97); border: 2px solid var(--c); border-radius: 16px; padding: 18px 22px;
    box-shadow: 0 18px 60px rgba(0,0,0,.6); color: #e6e6df; font: 17px/1.45 Inter, system-ui, sans-serif; }
  .__callout.bottom { top: auto; bottom: 104px; }
  .__callout h4 { margin: 0 0 8px; font-size: 14px; letter-spacing: .14em; text-transform: uppercase; color: var(--c); }
  .__callout .row { display: flex; gap: 12px; align-items: baseline; margin-top: 6px; }
  .__callout .k { width: 92px; flex: none; color: #9aa39a; }
  .__callout code { font: 16px "DejaVu Sans Mono", ui-monospace, monospace; }
  #__fade { position: fixed; inset: 0; background: #000; z-index: 100; pointer-events: none; }
`;

function siteHelpers() {
  const MOSS = '#7ee08a';
  const BLOOD = '#e06a6a';
  window.__total = 0;
  window.__camera = [];
  /** Keyframes for an element that appears at `inAt` and (optionally) leaves at `outAt`. */
  const show = (el, inAt, outAt, from = 'translateY(16px) scale(.98)') => {
    const T = window.__total;
    const k = (t) => Math.min(1, Math.max(0, t / T));
    const frames = [
      { offset: 0, opacity: 0, transform: from },
      { offset: k(inAt), opacity: 0, transform: from },
      { offset: k(inAt + 0.45), opacity: 1, transform: 'none' },
    ];
    if (outAt !== undefined) {
      frames.push({ offset: k(outAt), opacity: 1, transform: 'none' }, { offset: k(outAt + 0.4), opacity: 0, transform: 'none' });
    }
    frames.push({ offset: 1, opacity: frames.at(-1).opacity, transform: 'none' });
    let last = 0;
    for (const f of frames) last = f.offset = Math.max(last, f.offset);
    el.animate(frames, { duration: T * 1000, fill: 'both' }).pause();
  };
  const find = (target) => {
    if (target instanceof Element) return target;
    if (target.startsWith('text:')) {
      const want = target.slice(5);
      const all = [...document.querySelectorAll('body *')].filter((e) => e.children.length === 0 || e.tagName === 'P');
      const el = all.find((e) => e.textContent.trim() === want) ?? all.find((e) => e.textContent.includes(want));
      if (el === undefined) throw new Error(`no element with text ${want}`);
      return el;
    }
    const el = document.querySelector(target);
    if (el === null) throw new Error(`no element ${target}`);
    return el;
  };
  window.__ring = (target, at, { color = 'moss', pad = 8, closest } = {}) => {
    let el = find(target);
    if (closest !== undefined) el = el.closest(closest) ?? el;
    const r = el.getBoundingClientRect();
    const ring = document.createElement('div');
    ring.className = '__ring';
    ring.style.setProperty('--c', color === 'blood' ? BLOOD : MOSS);
    Object.assign(ring.style, { left: `${r.left + scrollX - pad}px`, top: `${r.top + scrollY - pad}px`, width: `${r.width + 2 * pad}px`, height: `${r.height + 2 * pad}px` });
    document.body.appendChild(ring);
    show(ring, at, undefined, 'scale(1.06)');
  };
  window.__callout = (html, at, outAt, color = 'moss', place = 'top') => {
    const box = document.createElement('div');
    box.className = place === 'bottom' ? '__callout bottom' : '__callout';
    box.style.setProperty('--c', color === 'blood' ? BLOOD : MOSS);
    box.innerHTML = html;
    document.body.appendChild(box);
    show(box, at, outAt);
  };
  /** Camera: at `at`, glide over `dur` seconds so `target`'s top sits `margin` px below the top. */
  window.__move = (target, at, { dur = 1.3, margin = 70 } = {}) => {
    const top = target === 0 ? 0 : find(target).getBoundingClientRect().top + scrollY - margin;
    const max = document.documentElement.scrollHeight - innerHeight;
    window.__camera.push({ at, dur, y: Math.max(0, Math.min(max, top)) });
    window.__camera.sort((a, b) => a.at - b.at);
  };
  window.__cameraY = (t) => {
    let y = 0;
    for (const m of window.__camera) {
      if (t < m.at) break;
      const p = Math.min(1, (t - m.at) / m.dur);
      const e = p < 0.5 ? 4 * p * p * p : 1 - (-2 * p + 2) ** 3 / 2;
      y = y + (m.y - y) * e;
    }
    return y;
  };
}

/** Site scenes: what the camera does, and when, from the voice cues (seconds from scene start). */
const SITE = {
  graveyard: {
    url: '/',
    async direct(page, c) {
      await page.evaluate(({ c }) => {
        __move('#done-h', c[0].start + 0.9, { margin: 24 });
        const cards = [...document.querySelectorAll('section[aria-labelledby="done-h"] a')];
        cards.forEach((card, i) =>
          __ring(card, c[1].start + 0.4 + i * 0.7, { color: card.textContent.includes('corrupted') ? 'blood' : 'moss', pad: 5 }),
        );
      }, { c });
    },
  },
  pick: {
    url: '/report/?pkg=lodash.pick',
    async direct(page, c) {
      await page.evaluate(({ c }) => {
        const d0 = c[0].end - c[0].start;
        __ring('text:soul verified ✅', c[0].start + 0.5, { closest: 'p', pad: 6 });
        __move('#props-h', c[0].start + 0.55 * d0, { margin: 40 });
        __ring('section[aria-labelledby="props-h"] tbody tr', c[0].start + 0.75 * d0, { pad: 4 });
        __move('#vuln-h', c[1].start, { margin: 30 });
        __ring('text:Claims not accepted', c[1].start + 0.45 * (c[1].end - c[1].start), { closest: 'div', color: 'blood', pad: 6 });
      }, { c });
    },
  },
  set: {
    url: '/report/?pkg=lodash.set',
    async direct(page, c) {
      await page.evaluate(({ c }) => {
        __ring('text:soul verified ✅', c[0].start + 0.2, { closest: 'p', pad: 6 });
        __move('#props-h', c[1].start - 0.2, { margin: 40 });
        __ring('section[aria-labelledby="props-h"] tbody tr', c[1].start + 1.0, { pad: 4 });
        __callout(
          '<h4>Mutation is behaviour</h4>' +
            '<div class="row"><span class="k">samples</span><span><b>38 of 50</b>: <code>set()</code> wrote into the object it was given</span></div>' +
            '<div class="row"><span class="k">rewrite</span><span>the same return value and the same writes, every time</span></div>',
          c[1].start + 0.25 * (c[1].end - c[1].start),
          undefined,
          'moss',
          'bottom',
        );
      }, { c });
    },
  },
  safeeval: {
    url: '/report/?pkg=safe-eval',
    async direct(page, c) {
      await page.evaluate(({ c }) => {
        __ring('text:soul corrupted ❌', c[0].start + 0.4, { closest: 'p', color: 'blood', pad: 6 });
        __move('text:eval = undefined;', c[1].start, { margin: 170 });
        __ring('text:eval = undefined;', c[1].start + 0.6 * (c[1].end - c[1].start), { closest: 'tr', color: 'blood', pad: 2 });
        __callout(
          '<h4>The same input, both versions</h4>' +
            '<div class="row"><span class="k">input</span><code>safeEval("(2) * 4")</code></div>' +
            '<div class="row"><span class="k">original</span><code>8</code></div>' +
            '<div class="row"><span class="k">rewrite</span><code>SyntaxError: Unexpected eval or arguments in strict mode</code></div>',
          c[2].start - 0.1,
          c[3].start + 0.2,
          'blood',
        );
        __move('#props-h', c[3].start, { margin: 40 });
      }, { c });
    },
    /** After the click opens the divergence, ring it. */
    actions: (c) => [
      {
        at: c[3].start + 0.6,
        async run(page, t) {
          await page.getByRole('button', { name: /show why/ }).first().click();
          await page.evaluate(({ at }) => __ring('text:The outputs differ on this input:', at, { closest: 'td', color: 'blood', pad: 2 }), { at: t + 0.15 });
        },
      },
    ],
  },
  summon: {
    url: '/summon/',
    async direct(page, c) {
      await page.evaluate(({ c }) => {
        const d0 = c[0].end - c[0].start;
        __move('text:Live rituals are disabled on this demo site.', c[0].start, { margin: 40 });
        __ring('text:Live rituals are disabled on this demo site.', c[0].start + 0.5, { closest: 'div', pad: 6 });
        __ring('pre', c[0].start + 0.62 * d0, { pad: 4 });
        __callout(
          '<h4>Production design · not deployed</h4>' +
            '<div class="row"><span class="k">pipeline</span><span>API Gateway → Step Functions → six Lambda steps</span></div>' +
            '<div class="row"><span class="k">model</span><span>Amazon Bedrock, billed per call (the demo used Gemini’s free tier)</span></div>' +
            '<div class="row"><span class="k">status</span><span>CDK synthesized and unit-tested; never deployed</span></div>',
          c[1].start + 0.2,
          undefined,
          'moss',
          'bottom',
        );
      }, { c });
    },
  },
};

const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
try {
  for (const scene of manifest.scenes) {
    if (only.length > 0 && !only.includes(scene.id)) continue;
    const total = PRE + scene.duration + POST;
    const cues = scene.cues.map((q) => ({ ...q, start: q.start + PRE, end: q.end + PRE }));
    const isCard = scene.visual === 'card';
    // 1920x1080 either way: cards are laid out at 1280x720, the site at 960x540 (larger text).
    const ctx = await browser.newContext(isCard ? { viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1.5 } : { viewport: { width: 960, height: 540 }, deviceScaleFactor: 2 });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    let actions = [];

    if (isCard) {
      await page.goto(`${B}/__video/scenes.html?scene=${scene.id}`, { waitUntil: 'load' });
      await page.evaluate(() => document.fonts.ready);
      // Cards use clip-relative cues and add the lead-in themselves.
      await page.evaluate(({ cues, pre }) => window.setup(cues, pre), { cues: scene.cues, pre: PRE });
    } else {
      const dir = SITE[scene.id];
      if (dir === undefined) throw new Error(`no direction for site scene ${scene.id}`);
      await page.goto(B + dir.url, { waitUntil: 'networkidle' });
      await page.evaluate(() => document.fonts.ready);
      await page.addStyleTag({ content: OVERLAY_CSS });
      await page.evaluate(siteHelpers);
      await page.evaluate((T) => { window.__total = T; }, total);
      await dir.direct(page, cues);
      actions = dir.actions?.(cues) ?? [];
    }
    await page.evaluate(() => {
      const f = document.createElement('div');
      f.id = '__fade';
      Object.assign(f.style, { position: 'fixed', inset: '0', background: '#000', zIndex: '100', pointerEvents: 'none' });
      document.body.appendChild(f);
    });

    const seek = async (t) => {
      for (const a of actions) if (!a.done && t >= a.at) { a.done = true; await a.run(page, t); }
      await page.evaluate(({ t, total, fade, site }) => {
        for (const a of document.getAnimations()) { a.pause(); a.currentTime = t * 1000; }
        if (site) window.scrollTo(0, window.__cameraY(t));
        const o = t < fade ? 1 - t / fade : t > total - fade ? (t - (total - fade)) / fade : 0;
        document.getElementById('__fade').style.opacity = String(Math.min(1, Math.max(0, o)));
      }, { t, total, fade: FADE, site: !isCard });
    };

    if (preview !== undefined) {
      await mkdir(path.join(framesDir, 'preview'), { recursive: true });
      for (const t of preview) {
        await seek(t);
        const file = path.join(framesDir, 'preview', `${scene.id}-${t}.png`);
        await page.screenshot({ path: file });
        console.log(`preview ${file}`);
      }
    } else {
      const dir = path.join(framesDir, scene.id);
      await rm(dir, { recursive: true, force: true });
      await mkdir(dir, { recursive: true });
      const n = Math.round(total * FPS);
      const started = Date.now();
      for (let f = 0; f < n; f++) {
        await seek(f / FPS);
        await page.screenshot({ path: path.join(dir, `${String(f + 1).padStart(5, '0')}.jpg`), type: 'jpeg', quality: 92 });
      }
      console.log(`${scene.id}: ${n} frames (${total.toFixed(2)} s) in ${((Date.now() - started) / 1000).toFixed(0)} s`);
    }
    if (errors.length > 0) throw new Error(`${scene.id}: page errors: ${errors.join('; ')}`);
    await ctx.close();
  }
} finally {
  await browser.close();
  srv.close();
}
