/**
 * Assembles the demo video from video/frames/ (video/render.mjs) and the voiceover
 * (scripts/video/voiceover.mts): one H.264 stream, one loudness-normalized voice track,
 * burned-in captions, plus a separate .srt.
 *
 *   npx tsx scripts/video/assemble.mts
 *
 * Output: video/out/necromancer-demo.mp4 and video/out/necromancer-demo.srt
 */
import { execFile } from 'node:child_process';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { z } from 'zod';
import { assSubtitles, srtSubtitles, videoCues } from './timing.mjs';

const run = promisify(execFile);
const videoDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../video');
const outDir = path.join(videoDir, 'out');
const W = 1920;
const H = 1080;

const timelineSchema = z.object({ fps: z.number().int().positive(), pre: z.number().nonnegative(), post: z.number().nonnegative() });
const cueSchema = z.object({ text: z.string(), start: z.number(), end: z.number() });
const manifestSchema = z.object({
  scenes: z
    .array(z.object({ id: z.string(), audio: z.string(), duration: z.number().positive(), cues: z.array(cueSchema) }))
    .min(1),
});

async function ffmpeg(args: string[]): Promise<void> {
  try {
    await run('ffmpeg', ['-hide_banner', '-v', 'error', '-y', ...args], { maxBuffer: 64 * 1024 * 1024 });
  } catch (err) {
    const stderr = typeof err === 'object' && err !== null && 'stderr' in err ? String(err.stderr) : '';
    throw new Error(`ffmpeg ${args.slice(-1)[0] ?? ''} failed: ${stderr.trim().slice(-600)}`);
  }
}

async function main(): Promise<void> {
  const timeline = timelineSchema.parse(JSON.parse(await readFile(path.join(videoDir, 'timeline.json'), 'utf8')));
  const manifest = manifestSchema.parse(JSON.parse(await readFile(path.join(videoDir, '.cache', 'manifest.json'), 'utf8')));
  await mkdir(outDir, { recursive: true });

  // Frame counts are the source of truth for each scene's length.
  const scenes = [];
  for (const s of manifest.scenes) {
    const frames = (await readdir(path.join(videoDir, 'frames', s.id))).filter((f) => f.endsWith('.jpg')).length;
    const expected = Math.round((timeline.pre + s.duration + timeline.post) * timeline.fps);
    if (frames !== expected) throw new Error(`${s.id}: ${frames} frames, expected ${expected}; re-run video/render.mjs ${s.id}`);
    scenes.push({ ...s, frames });
  }
  const seconds = (n: number) => (n / timeline.fps).toFixed(3);

  // Video: every scene's frames, in order, as one stream.
  console.log(`video: ${scenes.length} scenes, ${scenes.reduce((n, s) => n + s.frames, 0)} frames`);
  const segments: string[] = [];
  for (const s of scenes) {
    const seg = path.join(outDir, `seg-${s.id}.mp4`);
    await ffmpeg(['-framerate', String(timeline.fps), '-i', path.join(videoDir, 'frames', s.id, '%05d.jpg'), '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-pix_fmt', 'yuv420p', '-r', String(timeline.fps), seg]);
    segments.push(`file '${seg}'`);
  }
  const concatFile = path.join(outDir, 'segments.txt');
  await writeFile(concatFile, `${segments.join('\n')}\n`);
  const silent = path.join(outDir, 'video-only.mp4');
  await ffmpeg(['-f', 'concat', '-safe', '0', '-i', concatFile, '-c', 'copy', silent]);

  // Audio: each clip after the lead-in, padded to its scene's exact length, then joined.
  console.log('audio: voice track');
  const inputs = scenes.flatMap((s) => ['-i', path.join(videoDir, s.audio)]);
  const delayMs = Math.round(timeline.pre * 1000);
  const chains = scenes.map((s, i) => `[${i}:a]aresample=48000,adelay=${delayMs}:all=1,apad,atrim=0:${seconds(s.frames)}[a${i}]`);
  const joined = `${scenes.map((_, i) => `[a${i}]`).join('')}concat=n=${scenes.length}:v=0:a=1,loudnorm=I=-16:TP=-1.5:LRA=11,aresample=48000[out]`;
  const voice = path.join(outDir, 'voice.wav');
  await ffmpeg([...inputs, '-filter_complex', [...chains, joined].join(';'), '-map', '[out]', '-ac', '2', voice]);

  // Captions.
  const cues = videoCues(scenes, timeline.fps, timeline.pre);
  const ass = path.join(outDir, 'captions.ass');
  await writeFile(ass, assSubtitles(cues, W, H));
  await writeFile(path.join(outDir, 'necromancer-demo.srt'), srtSubtitles(cues));

  // Final: burn the captions in, add the voice.
  console.log('final: captions + voice');
  const final = path.join(outDir, 'necromancer-demo.mp4');
  await ffmpeg([
    '-i', silent, '-i', voice,
    '-vf', `ass=${ass}:fontsdir=/usr/share/fonts/opentype/inter`,
    '-map', '0:v', '-map', '1:a',
    '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '192k', '-shortest', '-movflags', '+faststart',
    final,
  ]);
  const total = scenes.reduce((n, s) => n + s.frames, 0) / timeline.fps;
  console.log(`wrote ${path.relative(process.cwd(), final)} (${total.toFixed(1)} s) and necromancer-demo.srt`);
}

main().catch((err: unknown) => {
  console.error(`assemble failed: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
});
