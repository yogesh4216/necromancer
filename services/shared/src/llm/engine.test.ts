import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { EngineClient } from './engine.js';
import {
  LlmInvalidOutputError,
  LlmRateLimitError,
  LlmRequestError,
  LlmTruncatedError,
  LlmUnavailableError,
  type LlmCompletion,
  type LlmEvent,
  type LlmProvider,
} from './types.js';

const schema = z.object({ answer: z.number() });
const prompt = { system: 'be terse', user: 'give me json' };

type Step = LlmCompletion | Error | string;

function makeProvider(steps: Step[], overrides: Partial<LlmProvider> = {}) {
  const requests: { system: string; user: string; maxTokens: number }[] = [];
  let i = 0;
  const provider: LlmProvider = {
    info: { provider: 'gemini', model: 'test-model' },
    retry: { retries: 2, baseMs: 100, maxWaitMs: 10_000, jitter: false },
    async complete(req) {
      requests.push(req);
      const step = steps[Math.min(i++, steps.length - 1)]!;
      if (step instanceof Error) throw step;
      return typeof step === 'string' ? { text: step } : step;
    },
    ...overrides,
  };
  return { provider, requests };
}

function setup(steps: Step[], opts: ConstructorParameters<typeof EngineClient>[1] = {}, p: Partial<LlmProvider> = {}) {
  const sleeps: number[] = [];
  const events: LlmEvent[] = [];
  const { provider, requests } = makeProvider(steps, p);
  const client = new EngineClient(provider, {
    sleep: async (ms) => void sleeps.push(ms),
    onEvent: (e) => void events.push(e),
    random: () => 1,
    ...opts,
  });
  return { client, requests, sleeps, events };
}

const rateLimit = (init: { retryAfterMs?: number; status?: number } = {}) =>
  new LlmRateLimitError('RESOURCE_EXHAUSTED: quota', 'gemini', 'test-model', { status: 429, ...init });

describe('EngineClient: output and the token cap', () => {
  it('validates and returns the parsed object, and exposes info', async () => {
    const { client, requests } = setup(['```json\n{"answer": 42}\n```']);
    await expect(client.completeJson(schema, prompt)).resolves.toEqual({ answer: 42 });
    expect(requests).toHaveLength(1);
    expect(client.info).toEqual({ provider: 'gemini', model: 'test-model' });
  });

  it('defaults to 4096, honours smaller requests and clamps larger ones', async () => {
    const { client, requests } = setup(['{"answer":1}']);
    await client.completeJson(schema, prompt);
    await client.completeJson(schema, prompt, { maxTokens: 512 });
    await client.completeJson(schema, prompt, { maxTokens: 100_000 });
    expect(requests.map((r) => r.maxTokens)).toEqual([4096, 512, 4096]);
  });

  it('a client-level default below the ceiling applies, but never above it', async () => {
    const low = setup(['{"answer":1}'], { maxTokens: 1000 });
    await low.client.completeJson(schema, prompt);
    expect(low.requests[0]!.maxTokens).toBe(1000);
    const high = setup(['{"answer":1}'], { maxTokens: 999_999 });
    await high.client.completeJson(schema, prompt);
    expect(high.requests[0]!.maxTokens).toBe(4096);
  });
});

describe('EngineClient: repair', () => {
  it('repairs an invalid reply once, feeding the validation errors back', async () => {
    const { client, requests, events } = setup(['{"answer": "x"}', '{"answer": 3}']);
    await expect(client.completeJson(schema, prompt)).resolves.toEqual({ answer: 3 });
    expect(requests).toHaveLength(2);
    expect(requests[1]!.user).toContain('Validation errors');
    expect(requests[1]!.user).toContain('answer');
    expect(requests[1]!.user.startsWith('give me json')).toBe(true);
    expect(events.filter((e) => e.type === 'repair')).toHaveLength(1);
  });

  it('fails with an LlmInvalidOutputError when the repair also fails', async () => {
    const { client, requests } = setup(['{"answer": "x"}']);
    const err = await client.completeJson(schema, prompt).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(LlmInvalidOutputError);
    expect((err as Error).message).toMatch(/gemini output failed validation: answer/);
    expect(requests).toHaveLength(2);
  });

  it('repair: false makes exactly one call and fails on the first invalid reply', async () => {
    const { client, requests, events } = setup(['{"answer": "x"}', '{"answer": 3}'], { repair: false });
    const err = await client.completeJson(schema, prompt).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(LlmInvalidOutputError);
    expect((err as Error).message).toMatch(/failed validation: answer/);
    expect((err as LlmInvalidOutputError).reply).toBe('{"answer": "x"}');
    expect((err as Error).message).not.toContain('{"answer"');
    expect(requests).toHaveLength(1);
    expect(events.some((e) => e.type === 'repair')).toBe(false);
  });

  it('accepts code with a stray backslash (a regex) in one call, keeping the backslash', async () => {
    const code = z.object({ content: z.string() });
    // The reply as a model writes it: \s with a single backslash, which strict JSON rejects.
    const { client, requests } = setup(['{"content": "s.replace(/\\s+/g, \'\')"}'], { repair: false });
    await expect(client.completeJson(code, prompt)).resolves.toEqual({ content: "s.replace(/\\s+/g, '')" });
    expect(requests).toHaveLength(1);
  });

  it('repair: false still returns a valid first reply', async () => {
    const { client, requests } = setup(['{"answer": 3}'], { repair: false });
    await expect(client.completeJson(schema, prompt)).resolves.toEqual({ answer: 3 });
    expect(requests).toHaveLength(1);
  });

  it('no JSON at all is also repaired once', async () => {
    const { client, requests } = setup(['sorry, no json', '{"answer": 1}']);
    await expect(client.completeJson(schema, prompt)).resolves.toEqual({ answer: 1 });
    expect(requests[1]!.user).toContain('no JSON object found');
  });

  it('a truncated reply is NOT repaired (the same prompt would truncate again)', async () => {
    const trunc = new LlmTruncatedError('hit the cap', 'gemini', 'test-model');
    const { client, requests } = setup([trunc]);
    await expect(client.completeJson(schema, prompt)).rejects.toBe(trunc);
    expect(requests).toHaveLength(1);
  });
});

describe('EngineClient: retries and backoff', () => {
  it('retries a rate limit with exponential backoff, then succeeds', async () => {
    const { client, requests, sleeps } = setup([rateLimit(), rateLimit(), '{"answer": 7}'], {
      retry: { retries: 4, baseMs: 100, jitter: false },
    });
    await expect(client.completeJson(schema, prompt)).resolves.toEqual({ answer: 7 });
    expect(requests).toHaveLength(3);
    expect(sleeps).toEqual([100, 200]);
  });

  it('makes retries+1 calls, then throws a clear rate-limit error', async () => {
    const { client, requests, sleeps } = setup([rateLimit()], { retry: { retries: 2, baseMs: 100 } }, {
      rateLimitHelp: () => 'Switch model with GEMINI_MODEL=other.',
    });
    const err = (await client.completeJson(schema, prompt).catch((e: unknown) => e)) as LlmRateLimitError;
    expect(requests).toHaveLength(3);
    expect(sleeps).toEqual([100, 200]);
    expect(err).toBeInstanceOf(LlmRateLimitError);
    expect(err.attempts).toBe(3);
    expect(err.message).toContain('gemini rate limit (HTTP 429) for model test-model after 3 attempts');
    expect(err.message).toContain('RESOURCE_EXHAUSTED: quota');
    expect(err.message).toContain('Switch model with GEMINI_MODEL=other.');
  });

  it('uses equal jitter from the injected random', async () => {
    const full = setup([rateLimit(), '{"answer":1}'], { retry: { baseMs: 1000, jitter: true }, random: () => 1 });
    await full.client.completeJson(schema, prompt);
    const half = setup([rateLimit(), '{"answer":1}'], { retry: { baseMs: 1000, jitter: true }, random: () => 0 });
    await half.client.completeJson(schema, prompt);
    expect(full.sleeps).toEqual([1000]);
    expect(half.sleeps).toEqual([500]);
  });

  it('retries 5xx-style unavailability and wraps the exhausted error with the attempt count', async () => {
    const down = new LlmUnavailableError('HTTP 503 UNAVAILABLE', 'gemini', 'test-model', { retryable: true, status: 503 });
    const { client, requests } = setup([down], { retry: { retries: 1, baseMs: 1 } });
    const err = (await client.completeJson(schema, prompt).catch((e: unknown) => e)) as Error;
    expect(requests).toHaveLength(2);
    expect(err.message).toBe('HTTP 503 UNAVAILABLE (gave up after 2 attempts)');
  });

  it('does not retry non-retryable errors or unclassified errors', async () => {
    const bad = new LlmRequestError('API key not valid', 'gemini', 'test-model', 400);
    const a = setup([bad]);
    await expect(a.client.completeJson(schema, prompt)).rejects.toBe(bad);
    expect(a.requests).toHaveLength(1);

    const refused = new LlmUnavailableError('not reachable', 'ollama', 'm', { retryable: false });
    const b = setup([refused]);
    await expect(b.client.completeJson(schema, prompt)).rejects.toBe(refused);
    expect(b.requests).toHaveLength(1);

    const raw = new Error('something unexpected');
    const c = setup([raw]);
    await expect(c.client.completeJson(schema, prompt)).rejects.toBe(raw);
    expect(c.requests).toHaveLength(1);
  });
});

describe('EngineClient: advertised waits (Retry-After / retryDelay)', () => {
  it('uses the advertised wait instead of the computed backoff', async () => {
    const { client, sleeps, events } = setup([rateLimit({ retryAfterMs: 7000 }), '{"answer": 1}'], {
      retry: { baseMs: 100 },
    });
    await client.completeJson(schema, prompt);
    expect(sleeps).toEqual([7000]);
    const retry = events.find((e) => e.type === 'retry');
    expect(retry).toMatchObject({ waitMs: 7000, advertised: true, reason: 'rate-limit', status: 429 });
  });

  it('an advertised 0 means retry now', async () => {
    const { client, sleeps } = setup([rateLimit({ retryAfterMs: 0 }), '{"answer": 1}']);
    await client.completeJson(schema, prompt);
    expect(sleeps).toEqual([0]);
  });

  it('caps the advertised wait at 60 s, keeps retrying, and says so when it finally gives up', async () => {
    const { client, requests, sleeps } = setup([rateLimit({ retryAfterMs: 3_600_000 })], {
      retry: { retries: 2 },
    });
    const err = (await client.completeJson(schema, prompt).catch((e: unknown) => e)) as LlmRateLimitError;
    expect(sleeps).toEqual([60_000, 60_000]);
    expect(requests).toHaveLength(3);
    expect(err.message).toContain('asked for a wait of about 3600 s');
    expect(err.message).toContain('60 s');
    expect(err.retryAfterMs).toBe(3_600_000);
  });
});

describe('EngineClient: events', () => {
  it('reports attempts, retries and responses without request or response bodies', async () => {
    const { client, events } = setup([
      rateLimit(),
      { text: '{"answer": 1}', finishReason: 'STOP', usage: { promptTokens: 10, outputTokens: 3 } },
    ]);
    await client.completeJson(schema, { system: 'SECRET-SYSTEM', user: 'SECRET-USER' });
    expect(events.map((e) => e.type)).toEqual(['attempt', 'retry', 'attempt', 'response']);
    const dump = JSON.stringify(events);
    expect(dump).not.toContain('SECRET-SYSTEM');
    expect(dump).not.toContain('SECRET-USER');
    expect(dump).not.toContain('"answer"');
    expect(events.at(-1)).toMatchObject({ type: 'response', finishReason: 'STOP', usage: { promptTokens: 10 } });
  });
});
