/**
 * Voiceover for the demo video: one Gemini TTS clip per scene of video/script.json,
 * each one transcribed and checked against the script, then timed line by line.
 *
 *   NODE_USE_ENV_PROXY=1 npx tsx --env-file=.env scripts/video/voiceover.mts
 *
 * The key comes only from GEMINI_API_KEY and is never printed. Clips are cached in
 * video/.cache/voice/ by model, voice, style and text, so a re-run costs no calls.
 * Writes video/.cache/manifest.json for video/render.mjs.
 */
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { z } from 'zod';
import { computeDelayMs, parseRetryDelay, capAdvertisedWait } from '../../services/shared/src/llm/backoff.js';
import { redactSecrets } from '../../services/shared/src/llm/redact.js';
import { lineCues, parseSilences, speechSpan, speechText, wordSimilarity, type Cue } from './timing.mjs';

const run = promisify(execFile);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const videoDir = path.join(root, 'video');
const voiceDir = path.join(videoDir, '.cache', 'voice');

const TTS_MODEL = process.env.VIDEO_TTS_MODEL ?? 'gemini-2.5-flash-preview-tts';
const TRANSCRIBE_MODEL = process.env.VIDEO_TRANSCRIBE_MODEL ?? 'gemini-3.5-flash-lite';
const MIN_SIMILARITY = 0.85;
const MAX_ATTEMPTS = 6;
const TTS_TRIES_PER_SCENE = 3;

const scriptSchema = z.object({
  voice: z.string().min(1),
  style: z.string().min(1),
  pronounce: z.record(z.string()),
  scenes: z
    .array(
      z.object({
        id: z.string().regex(/^[a-z0-9-]+$/),
        visual: z.enum(['card', 'site']),
        lines: z.array(z.string().min(1)).min(1),
      }),
    )
    .min(1),
});
type VideoScript = z.infer<typeof scriptSchema>;

const responseSchema = z.object({
  candidates: z
    .array(
      z.object({
        content: z.object({
          parts: z.array(
            z.object({
              text: z.string().optional(),
              inlineData: z.object({ mimeType: z.string(), data: z.string() }).optional(),
            }),
          ),
        }),
      }),
    )
    .min(1),
});

const errorSchema = z.object({
  error: z.object({
    code: z.number().optional(),
    status: z.string().optional(),
    message: z.string().optional(),
    details: z.array(z.object({ retryDelay: z.string().optional() }).passthrough()).optional(),
  }),
});

export interface ManifestScene {
  id: string;
  visual: 'card' | 'site';
  audio: string;
  duration: number;
  speech: { start: number; end: number };
  cues: Cue[];
  transcript: string;
  similarity: number;
}

/** A body that may not be JSON (a proxy's HTML 503, say): undefined instead of a throw. */
function tryJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function apiKey(): string {
  const key = process.env.GEMINI_API_KEY;
  if (key === undefined || key.trim() === '') throw new Error('GEMINI_API_KEY is not set (put it in .env, which is gitignored)');
  return key;
}

/** POST to Gemini generateContent, retrying 429, 5xx and network errors with backoff. */
async function generate(model: string, body: unknown): Promise<z.infer<typeof responseSchema>> {
  const key = apiKey();
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
  let last = '';
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    let status = 0;
    let text = '';
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(180_000),
      });
      status = res.status;
      text = await res.text();
    } catch (err) {
      last = `network error: ${redactSecrets(err instanceof Error ? err.message : String(err), [key])}`;
    }
    if (status === 200) return responseSchema.parse(JSON.parse(text));
    let advertised: number | undefined;
    if (status !== 0) {
      const parsed = errorSchema.safeParse(tryJson(text));
      const e = parsed.success ? parsed.data.error : undefined;
      last = `HTTP ${status}${e?.status !== undefined ? ` ${e.status}` : ''}: ${redactSecrets(e?.message ?? text.slice(0, 200), [key])}`;
      advertised = e?.details?.map((d) => parseRetryDelay(d.retryDelay)).find((d) => d !== undefined);
      if (status !== 429 && status < 500) throw new Error(`${model}: ${last}`);
    }
    if (attempt === MAX_ATTEMPTS - 1) break;
    const wait = advertised !== undefined ? capAdvertisedWait(advertised) : computeDelayMs(attempt, { baseMs: 2000, maxWaitMs: 60_000, jitter: true }, Math.random);
    console.log(`    ⏳ ${model}: ${last.slice(0, 90)}; retry ${attempt + 1} in ${(wait / 1000).toFixed(1)} s`);
    await sleep(wait);
  }
  throw new Error(`${model}: gave up after ${MAX_ATTEMPTS} attempts: ${last}`);
}

/** Ask the TTS model for one clip and save it as a WAV. */
async function synthesize(script: VideoScript, text: string, wavPath: string): Promise<void> {
  const res = await generate(TTS_MODEL, {
    contents: [{ parts: [{ text: `${script.style}: ${text}` }] }],
    generationConfig: {
      responseModalities: ['AUDIO'],
      speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: script.voice } } },
    },
  });
  const audio = res.candidates[0]!.content.parts.find((p) => p.inlineData !== undefined)?.inlineData;
  if (audio === undefined) throw new Error(`${TTS_MODEL} returned no audio`);
  const bytes = Buffer.from(audio.data, 'base64');
  const raw = `${wavPath}.raw`;
  await writeFile(raw, bytes);
  try {
    if (audio.mimeType === 'audio/wav' || audio.mimeType === 'audio/x-wav') {
      await run('ffmpeg', ['-v', 'error', '-y', '-i', raw, '-ac', '1', '-ar', '24000', wavPath]);
    } else {
      const rate = /rate=(\d+)/.exec(audio.mimeType)?.[1];
      if (!/^audio\/L16/.test(audio.mimeType) || rate === undefined) throw new Error(`unexpected audio type ${audio.mimeType}`);
      await run('ffmpeg', ['-v', 'error', '-y', '-f', 's16le', '-ar', rate, '-ac', '1', '-i', raw, '-ar', '24000', wavPath]);
    }
  } finally {
    await rm(raw, { force: true });
  }
}

/** What a separate model hears in the clip. */
async function transcribe(wavPath: string): Promise<string> {
  const data = (await readFile(wavPath)).toString('base64');
  const res = await generate(TRANSCRIBE_MODEL, {
    contents: [{ parts: [{ text: 'Transcribe this audio verbatim. Output only the words spoken.' }, { inlineData: { mimeType: 'audio/wav', data } }] }],
  });
  const text = res.candidates[0]!.content.parts.map((p) => p.text ?? '').join('').trim();
  if (text === '') throw new Error(`${TRANSCRIBE_MODEL} returned an empty transcript`);
  return text;
}

async function duration(file: string): Promise<number> {
  const { stdout } = await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file]);
  const d = Number.parseFloat(stdout.trim());
  if (!Number.isFinite(d) || d <= 0) throw new Error(`ffprobe gave no duration for ${file}`);
  return d;
}

async function silences(file: string, total: number) {
  const { stderr } = await run('ffmpeg', ['-hide_banner', '-i', file, '-af', 'silencedetect=noise=-40dB:d=0.12', '-f', 'null', '-']);
  return parseSilences(stderr, total);
}

async function main(): Promise<void> {
  const script = scriptSchema.parse(JSON.parse(await readFile(path.join(videoDir, 'script.json'), 'utf8')));
  await mkdir(voiceDir, { recursive: true });
  const scenes: ManifestScene[] = [];

  for (const scene of script.scenes) {
    const say = speechText(scene.lines, script.pronounce);
    const caption = scene.lines.join(' ');
    const hash = createHash('sha256').update(JSON.stringify([TTS_MODEL, script.voice, script.style, say])).digest('hex').slice(0, 12);
    const wav = path.join(voiceDir, `${scene.id}-${hash}.wav`);
    const transcriptFile = `${wav}.transcript.txt`;
    console.log(`🎙  ${scene.id}`);

    let transcript = '';
    let similarity = 0;
    for (let tryNo = 1; ; tryNo++) {
      if (!existsSync(wav)) {
        await synthesize(script, say, wav);
        await rm(transcriptFile, { force: true });
      }
      transcript = existsSync(transcriptFile) ? await readFile(transcriptFile, 'utf8') : await transcribe(wav);
      await writeFile(transcriptFile, transcript);
      similarity = Math.max(wordSimilarity(say, transcript), wordSimilarity(caption, transcript));
      if (similarity >= MIN_SIMILARITY) break;
      console.log(`    ✗ clip does not match the script (similarity ${similarity.toFixed(2)}): "${transcript}"`);
      await rename(wav, `${wav}.rejected-${tryNo}.wav`);
      await rm(transcriptFile, { force: true });
      if (tryNo >= TTS_TRIES_PER_SCENE) throw new Error(`${scene.id}: no clip matched the script after ${tryNo} tries`);
    }

    const total = await duration(wav);
    const sil = await silences(wav, total);
    const speech = speechSpan(sil, total);
    const cues = lineCues(scene.lines, speech, sil);
    console.log(`    ✓ ${total.toFixed(2)} s, similarity ${similarity.toFixed(2)}`);
    scenes.push({ id: scene.id, visual: scene.visual, audio: path.relative(videoDir, wav), duration: total, speech, cues, transcript, similarity });
  }

  const totalSeconds = scenes.reduce((n, s) => n + s.duration, 0);
  await writeFile(path.join(videoDir, '.cache', 'manifest.json'), `${JSON.stringify({ ttsModel: TTS_MODEL, voice: script.voice, scenes }, null, 2)}\n`);
  console.log(`\nvoiceover: ${scenes.length} clips, ${totalSeconds.toFixed(1)} s of audio → video/.cache/manifest.json`);
}

main().catch((err: unknown) => {
  console.error(`voiceover failed: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
});
