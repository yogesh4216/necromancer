import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { GeminiClient } from './providers/gemini.js';
import type { LlmEvent } from './types.js';

/** Built by concatenation so no tracked file ever contains a key-shaped literal. */
const KEY = ['AIza', 'Sy', 'LEAKTEST', 'x'.repeat(25)].join('');
const KEY_SHAPE = new RegExp(['AIza', '[0-9A-Za-z_-]{35}'].join(''));
const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..', '..', '..');

const schema = z.object({ answer: z.number() });
const prompt = { system: 's', user: 'u' };

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers });
/** An API that, worst case, echoes the key back in its error text. */
const echo = (status: number, apiStatus: string) =>
  json(status, { error: { status: apiStatus, message: `API key ${KEY} rejected (key=${KEY})` } });
const reply = (candidate: unknown, extra: Record<string, unknown> = {}) =>
  json(200, { candidates: candidate === undefined ? undefined : [candidate], ...extra });

/** Every way the Gemini provider can fail, each with the key somewhere in the input. */
const ERROR_PATHS: Record<string, () => Response | Error> = {
  'HTTP 400 echoing the key': () => echo(400, 'INVALID_ARGUMENT'),
  'HTTP 401': () => echo(401, 'UNAUTHENTICATED'),
  'HTTP 403': () => echo(403, 'PERMISSION_DENIED'),
  'HTTP 404': () => echo(404, 'NOT_FOUND'),
  'HTTP 429 exhausted': () => echo(429, 'RESOURCE_EXHAUSTED'),
  'HTTP 500 exhausted': () => echo(500, 'INTERNAL'),
  'non-JSON error body': () => new Response(`<html>bad key ${KEY}</html>`, { status: 502 }),
  'blocked prompt': () => json(200, { promptFeedback: { blockReason: `SAFETY ${KEY}` } }),
  'blocked reply': () => reply({ finishReason: 'SAFETY', content: { parts: [] } }),
  truncated: () => reply({ finishReason: 'MAX_TOKENS', content: { parts: [{ text: '{"a' }] } }),
  'unexpected finish reason echoing the key': () => reply({ finishReason: `OTHER_${KEY}`, content: { parts: [] } }),
  'invalid output twice': () => reply({ finishReason: 'STOP', content: { parts: [{ text: `not json ${KEY}` }] } }),
  'network error whose message and cause echo the key': () =>
    new TypeError(`fetch failed for ?key=${KEY}`, {
      cause: Object.assign(new Error(`connect ECONNRESET key=${KEY}`), { code: 'ECONNRESET' }),
    }),
};

/** Everything an error exposes: message, string form, JSON form, stack and the cause chain. */
function surfaces(err: unknown): string {
  const parts: string[] = [];
  let e: unknown = err;
  for (let depth = 0; e !== undefined && e !== null && depth < 6; depth++) {
    parts.push(String(e), JSON.stringify(e) ?? '');
    if (e instanceof Error) {
      parts.push(e.message, e.stack ?? '');
      e = e.cause;
    } else break;
  }
  return parts.join('\n');
}

afterEach(() => vi.restoreAllMocks());

describe('the Gemini key never leaks', () => {
  for (const [name, make] of Object.entries(ERROR_PATHS)) {
    it(`${name}: absent from the error, its cause chain, events and console output`, async () => {
      const printed: string[] = [];
      for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
        vi.spyOn(console, level).mockImplementation((...args: unknown[]) => void printed.push(args.map(String).join(' ')));
      }
      const events: LlmEvent[] = [];
      const client = new GeminiClient({
        apiKey: KEY,
        fetchFn: (async () => {
          const r = make();
          if (r instanceof Error) throw r;
          return r;
        }) as typeof fetch,
        sleep: async () => {},
        onEvent: (e) => void events.push(e),
      });

      const err = await client.completeJson(schema, prompt).then(
        () => {
          throw new Error(`${name}: expected a failure`);
        },
        (e: unknown) => e,
      );

      expect(err).toBeInstanceOf(Error);
      const seen = [surfaces(err), JSON.stringify(events), printed.join('\n')].join('\n');
      expect(seen).not.toContain(KEY);
      expect(seen).not.toMatch(KEY_SHAPE);
    });
  }
});

describe('repository hygiene', () => {
  it('no tracked text file contains anything shaped like a Google API key', () => {
    const files = execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, encoding: 'utf8' }).split('\0').filter(Boolean);
    expect(files.length).toBeGreaterThan(50);
    const offenders = files.filter((f) => {
      let text: string;
      try {
        text = readFileSync(join(ROOT, f), 'utf8');
      } catch (e) {
        // A file deleted in the working tree but still tracked has nothing to scan.
        if ((e as NodeJS.ErrnoException).code === 'ENOENT') return false;
        throw e;
      }
      return !text.includes('\0') && KEY_SHAPE.test(text);
    });
    expect(offenders).toEqual([]);
  });

  it('.env files are ignored, .env.example and .kiro are not', () => {
    const ignored = (path: string) => spawnSync('git', ['check-ignore', '-q', path], { cwd: ROOT }).status === 0;
    expect(ignored('.env')).toBe(true);
    expect(ignored('.env.local')).toBe(true);
    expect(ignored('.env.production')).toBe(true);
    expect(ignored('.env.example')).toBe(false);
    expect(ignored('.kiro/steering/tech.md')).toBe(false);
    expect(ignored('.kiro/specs/llm-providers/design.md')).toBe(false);
  });

  it('.env.example lists every variable and carries no key', () => {
    const text = readFileSync(join(ROOT, '.env.example'), 'utf8');
    const vars = new Map(
      text
        .split('\n')
        .filter((l) => /^[A-Z_]+=/.test(l))
        .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)] as const),
    );
    for (const name of [
      'LLM_PROVIDER',
      'GEMINI_API_KEY',
      'GEMINI_MODEL',
      'GEMINI_THINKING_LEVEL',
      'OLLAMA_BASE_URL',
      'OLLAMA_MODEL',
      'OLLAMA_NUM_CTX',
      'OLLAMA_TIMEOUT_MS',
    ]) {
      expect(vars.has(name), name).toBe(true);
    }
    expect(vars.get('GEMINI_API_KEY')).toBe('');
    expect(text).toContain('--env-file=.env');
  });
});
