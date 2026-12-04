import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  LlmBlockedError,
  LlmConfigError,
  LlmInvalidOutputError,
  LlmRateLimitError,
  LlmRequestError,
  LlmTruncatedError,
  LlmUnavailableError,
  type LlmEvent,
} from '../types.js';
import { GeminiClient, type GeminiOptions, type GeminiRequestBody } from './gemini.js';

/** Built by concatenation so this file never contains a literal key-shaped string. */
const KEY = ['AIza', 'Sy', 'K'.repeat(33)].join('');
const MODEL_URL = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent';

const schema = z.object({ answer: z.number() });
const prompt = { system: 'be terse', user: 'give me json' };

type Reply = Response | Error | (() => Response | Error);

function ok(text: string, extra: Record<string, unknown> = {}): Response {
  return new Response(
    JSON.stringify({
      candidates: [{ content: { parts: [{ text }] }, finishReason: 'STOP' }],
      usageMetadata: { promptTokenCount: 11, candidatesTokenCount: 4, thoughtsTokenCount: 2 },
      ...extra,
    }),
    { status: 200, headers: { 'content-type': 'application/json' } },
  );
}

function fail(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers });
}

function googleError(status: number, apiStatus: string, message: string, details?: unknown[]) {
  return { error: { code: status, status: apiStatus, message, ...(details ? { details } : {}) } };
}

function setup(replies: Reply[], opts: Partial<GeminiOptions> = {}) {
  const calls: { url: string; init: RequestInit }[] = [];
  const sleeps: number[] = [];
  const events: LlmEvent[] = [];
  let i = 0;
  const fetchFn = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    let r = replies[Math.min(i++, replies.length - 1)]!;
    if (typeof r === 'function') r = r();
    if (r instanceof Error) throw r;
    // A Response body can be read once; a repeated reply must be a fresh copy each call.
    return r.clone();
  }) as typeof fetch;
  const client = new GeminiClient({
    apiKey: KEY,
    fetchFn,
    sleep: async (ms) => void sleeps.push(ms),
    random: () => 1,
    now: () => Date.parse('2026-12-04T10:00:00Z'),
    onEvent: (e) => void events.push(e),
    ...opts,
  });
  return { client, calls, sleeps, events };
}

const bodyOf = (c: { init: RequestInit }) => JSON.parse(String(c.init.body)) as GeminiRequestBody;

describe('GeminiClient: request', () => {
  it('posts to generateContent with the key in a header and never in the URL', async () => {
    const { client, calls } = setup([ok('{"answer": 42}')]);
    await expect(client.completeJson(schema, prompt)).resolves.toEqual({ answer: 42 });

    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe(MODEL_URL);
    expect(calls[0]!.url).not.toContain(KEY);
    expect(calls[0]!.url).not.toContain('key=');
    expect(calls[0]!.init.method).toBe('POST');
    expect(calls[0]!.init.headers).toEqual({ 'content-type': 'application/json', 'x-goog-api-key': KEY });
    expect(calls[0]!.init.signal).toBeInstanceOf(AbortSignal);
  });

  it('sends system instruction, user content, JSON mime type, the 4096 cap and low thinking', async () => {
    const { client, calls } = setup([ok('{"answer": 1}')]);
    await client.completeJson(schema, prompt);
    expect(bodyOf(calls[0]!)).toEqual({
      systemInstruction: { parts: [{ text: 'be terse' }] },
      contents: [{ role: 'user', parts: [{ text: 'give me json' }] }],
      generationConfig: {
        maxOutputTokens: 4096,
        responseMimeType: 'application/json',
        thinkingConfig: { thinkingLevel: 'LOW' },
      },
    });
  });

  it('never sends sampling parameters (ignored on 3.6+ and they raise deprecation warnings)', async () => {
    const { client, calls } = setup([ok('{"answer": 1}')]);
    await client.completeJson(schema, prompt);
    const dump = JSON.stringify(bodyOf(calls[0]!));
    for (const k of ['temperature', 'topP', 'topK']) expect(dump).not.toContain(k);
  });

  it('honours a smaller token request and clamps a larger one to 4096', async () => {
    const { client, calls } = setup([ok('{"answer": 1}')]);
    await client.completeJson(schema, prompt, { maxTokens: 512 });
    await client.completeJson(schema, prompt, { maxTokens: 1_000_000 });
    expect(calls.map((c) => bodyOf(c).generationConfig.maxOutputTokens)).toEqual([512, 4096]);
  });

  it('omits systemInstruction when the system prompt is empty', async () => {
    const { client, calls } = setup([ok('{"answer": 1}')]);
    await client.completeJson(schema, { system: '', user: 'u' });
    expect(bodyOf(calls[0]!)).not.toHaveProperty('systemInstruction');
  });

  it('GEMINI_THINKING_LEVEL: "none" omits thinkingConfig, others are upper-cased', async () => {
    const none = setup([ok('{"answer": 1}')], { thinkingLevel: 'none' });
    await none.client.completeJson(schema, prompt);
    expect(bodyOf(none.calls[0]!).generationConfig).not.toHaveProperty('thinkingConfig');

    const high = setup([ok('{"answer": 1}')], { thinkingLevel: 'High' });
    await high.client.completeJson(schema, prompt);
    expect(bodyOf(high.calls[0]!).generationConfig.thinkingConfig).toEqual({ thinkingLevel: 'HIGH' });
  });

  it('uses GEMINI_MODEL and GEMINI_BASE_URL (trailing slash tolerated)', async () => {
    const { client, calls } = setup([ok('{"answer": 1}')], {
      model: 'gemini-3.5-flash-lite',
      baseUrl: 'http://localhost:9999/',
    });
    await client.completeJson(schema, prompt);
    expect(calls[0]!.url).toBe('http://localhost:9999/v1beta/models/gemini-3.5-flash-lite:generateContent');
    expect(client.info).toEqual({ provider: 'gemini', model: 'gemini-3.5-flash-lite' });
  });

  it('defaults to gemini-3.8-flash', () => {
    expect(setup([ok('{}')]).client.info).toEqual({ provider: 'gemini', model: 'gemini-3.8-flash' });
  });
});

describe('GeminiClient: configuration errors fail at creation', () => {
  it('missing, empty or blank key names the variable', () => {
    for (const apiKey of [undefined, '', '   ']) {
      const err = (() => {
        try {
          new GeminiClient({ apiKey });
        } catch (e) {
          return e;
        }
      })();
      expect(err).toBeInstanceOf(LlmConfigError);
      expect((err as Error).message).toContain('GEMINI_API_KEY');
    }
  });

  it('rejects model ids that could alter the URL path', () => {
    for (const model of ['../x', 'a/b', 'a b', 'm?x=1', 'm#f']) {
      expect(() => new GeminiClient({ apiKey: KEY, model })).toThrow(LlmConfigError);
    }
  });

  it('rejects an unknown thinking level and lists the valid ones', () => {
    expect(() => new GeminiClient({ apiKey: KEY, thinkingLevel: 'extreme' })).toThrow(/minimal, low, medium, high, xhigh, none/);
  });

  it('trims whitespace around the key (a pasted trailing newline must not break the header)', async () => {
    const { client, calls } = setup([ok('{"answer": 1}')], { apiKey: `  ${KEY}\n` });
    await client.completeJson(schema, prompt);
    expect((calls[0]!.init.headers as Record<string, string>)['x-goog-api-key']).toBe(KEY);
  });
});

describe('GeminiClient: reply handling', () => {
  it('repairs invalid JSON once, then returns', async () => {
    const { client, calls } = setup([ok('{"answer": "nope"}'), ok('{"answer": 3}')]);
    await expect(client.completeJson(schema, prompt)).resolves.toEqual({ answer: 3 });
    expect(calls).toHaveLength(2);
    expect(bodyOf(calls[1]!).contents[0]?.parts[0]?.text).toContain('Validation errors');
  });

  it('fails with LlmInvalidOutputError when the schema check fails twice', async () => {
    const { client, calls } = setup([ok('{"answer": "nope"}')]);
    await expect(client.completeJson(schema, prompt)).rejects.toBeInstanceOf(LlmInvalidOutputError);
    expect(calls).toHaveLength(2);
  });

  it('ignores thought parts and joins the remaining text parts', async () => {
    const reply = new Response(
      JSON.stringify({
        candidates: [
          {
            finishReason: 'STOP',
            content: { parts: [{ text: 'private reasoning', thought: true }, { text: '{"answer":' }, { text: ' 9}' }] },
          },
        ],
      }),
      { status: 200 },
    );
    const { client } = setup([reply]);
    await expect(client.completeJson(schema, prompt)).resolves.toEqual({ answer: 9 });
  });

  it('a blocked prompt (promptFeedback.blockReason, no candidates) is an LlmBlockedError, not retried', async () => {
    const { client, calls } = setup([new Response(JSON.stringify({ promptFeedback: { blockReason: 'SAFETY' } }), { status: 200 })]);
    const err = await client.completeJson(schema, prompt).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(LlmBlockedError);
    expect((err as Error).message).toContain('SAFETY');
    expect(calls).toHaveLength(1);
  });

  it.each(['SAFETY', 'RECITATION', 'BLOCKLIST', 'PROHIBITED_CONTENT', 'SPII'])(
    'finishReason %s is an LlmBlockedError',
    async (finishReason) => {
      const reply = new Response(JSON.stringify({ candidates: [{ finishReason, content: { parts: [] } }] }), { status: 200 });
      await expect(setup([reply]).client.completeJson(schema, prompt)).rejects.toBeInstanceOf(LlmBlockedError);
    },
  );

  it('MAX_TOKENS is an LlmTruncatedError that mentions thinking tokens, is not repaired and not retried', async () => {
    const reply = new Response(
      JSON.stringify({
        candidates: [{ finishReason: 'MAX_TOKENS', content: { parts: [{ text: '{"answer' }] } }],
        usageMetadata: { thoughtsTokenCount: 3900 },
      }),
      { status: 200 },
    );
    const { client, calls } = setup([reply]);
    const err = (await client.completeJson(schema, prompt).catch((e: unknown) => e)) as Error;
    expect(err).toBeInstanceOf(LlmTruncatedError);
    expect(err.message).toContain('4096-token output cap');
    expect(err.message).toContain('thinking used 3900 tokens');
    expect(err.message).toContain('GEMINI_THINKING_LEVEL');
    expect(calls).toHaveLength(1);
  });

  it('an unexpected finish reason is an LlmRequestError', async () => {
    const reply = new Response(JSON.stringify({ candidates: [{ finishReason: 'MALFORMED_RESPONSE', content: { parts: [] } }] }), { status: 200 });
    await expect(setup([reply]).client.completeJson(schema, prompt)).rejects.toBeInstanceOf(LlmRequestError);
  });

  it('a 200 with an HTML body is an LlmRequestError, not a crash', async () => {
    const { client } = setup([new Response('<html>proxy error</html>', { status: 200 })]);
    await expect(client.completeJson(schema, prompt)).rejects.toThrow(/not JSON/);
  });

  it('reports usage (including thinking tokens) and finishReason in events', async () => {
    const { client, events } = setup([ok('{"answer": 1}')]);
    await client.completeJson(schema, prompt);
    expect(events.at(-1)).toMatchObject({
      type: 'response',
      finishReason: 'STOP',
      usage: { promptTokens: 11, outputTokens: 4, thoughtsTokens: 2 },
    });
  });
});

describe('GeminiClient: HTTP errors', () => {
  it('429 then success: retried with jittered exponential backoff', async () => {
    const { client, calls, sleeps } = setup([
      fail(429, googleError(429, 'RESOURCE_EXHAUSTED', 'Quota exceeded')),
      ok('{"answer": 7}'),
    ]);
    await expect(client.completeJson(schema, prompt)).resolves.toEqual({ answer: 7 });
    expect(calls).toHaveLength(2);
    expect(sleeps).toEqual([2000]);
  });

  it('429 exhausted: 5 calls, 2/4/8/16 s waits, and a clear message', async () => {
    const { client, calls, sleeps } = setup([fail(429, googleError(429, 'RESOURCE_EXHAUSTED', 'You exceeded your current quota'))]);
    const err = (await client.completeJson(schema, prompt).catch((e: unknown) => e)) as LlmRateLimitError;
    expect(calls).toHaveLength(5);
    expect(sleeps).toEqual([2000, 4000, 8000, 16000]);
    expect(err).toBeInstanceOf(LlmRateLimitError);
    expect(err.attempts).toBe(5);
    expect(err.message).toContain('gemini rate limit (HTTP 429) for model gemini-3.8-flash after 5 attempts');
    expect(err.message).toContain('RESOURCE_EXHAUSTED: You exceeded your current quota');
    expect(err.message).toContain('midnight Pacific time');
    expect(err.message).toContain('now GEMINI_MODEL=gemini-3.8-flash');
    expect(err.message).toContain('GEMINI_MODEL=gemini-3.5-flash-lite');
    expect(err.message).toContain('LLM_PROVIDER=ollama');
  });

  it('when already on the fallback model the advice suggests a different one', async () => {
    const { client } = setup([fail(429, googleError(429, 'RESOURCE_EXHAUSTED', 'q'))], {
      model: 'gemini-3.5-flash-lite',
      retry: { retries: 0 },
    });
    const err = (await client.completeJson(schema, prompt).catch((e: unknown) => e)) as Error;
    expect(err.message).toContain('GEMINI_MODEL=gemini-3.1-flash-lite');
  });

  it('uses the Retry-After header (seconds) instead of the computed backoff', async () => {
    const { client, sleeps } = setup([fail(429, googleError(429, 'RESOURCE_EXHAUSTED', 'q'), { 'retry-after': '7' }), ok('{"answer": 1}')]);
    await client.completeJson(schema, prompt);
    expect(sleeps).toEqual([7000]);
  });

  it('uses an HTTP-date Retry-After relative to the injected clock', async () => {
    const { client, sleeps } = setup([
      fail(429, googleError(429, 'RESOURCE_EXHAUSTED', 'q'), { 'retry-after': 'Fri, 04 Dec 2026 10:00:20 GMT' }),
      ok('{"answer": 1}'),
    ]);
    await client.completeJson(schema, prompt);
    expect(sleeps).toEqual([20_000]);
  });

  it('uses Google RetryInfo.retryDelay from the error body', async () => {
    const details = [
      { '@type': 'type.googleapis.com/google.rpc.QuotaFailure', violations: [] },
      { '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '12s' },
    ];
    const { client, sleeps } = setup([fail(429, googleError(429, 'RESOURCE_EXHAUSTED', 'q', details)), ok('{"answer": 1}')]);
    await client.completeJson(schema, prompt);
    expect(sleeps).toEqual([12_000]);
  });

  it('the header wins over the body when both are present', async () => {
    const details = [{ retryDelay: '30s' }];
    const { client, sleeps } = setup([
      fail(429, googleError(429, 'RESOURCE_EXHAUSTED', 'q', details), { 'retry-after': '3' }),
      ok('{"answer": 1}'),
    ]);
    await client.completeJson(schema, prompt);
    expect(sleeps).toEqual([3000]);
  });

  it('caps an advertised wait at 60 s and says what the API asked for when giving up', async () => {
    const { client, calls, sleeps } = setup([fail(429, googleError(429, 'RESOURCE_EXHAUSTED', 'daily quota'), { 'retry-after': '3600' })], {
      retry: { retries: 2 },
    });
    const err = (await client.completeJson(schema, prompt).catch((e: unknown) => e)) as Error;
    expect(calls).toHaveLength(3);
    expect(sleeps).toEqual([60_000, 60_000]);
    expect(err.message).toContain('asked for a wait of about 3600 s');
  });

  it('an unparseable Retry-After falls back to the computed backoff', async () => {
    const { client, sleeps } = setup([fail(429, googleError(429, 'RESOURCE_EXHAUSTED', 'q'), { 'retry-after': 'soon' }), ok('{"answer": 1}')]);
    await client.completeJson(schema, prompt);
    expect(sleeps).toEqual([2000]);
  });

  it.each([500, 503, 504, 408])('HTTP %i is retried', async (status) => {
    const { client, calls } = setup([fail(status, googleError(status, 'UNAVAILABLE', 'overloaded')), ok('{"answer": 1}')]);
    await expect(client.completeJson(schema, prompt)).resolves.toEqual({ answer: 1 });
    expect(calls).toHaveLength(2);
  });

  it('a persistent 503 gives up with the attempt count', async () => {
    const { client, calls } = setup([fail(503, googleError(503, 'UNAVAILABLE', 'overloaded'))]);
    const err = (await client.completeJson(schema, prompt).catch((e: unknown) => e)) as Error;
    expect(calls).toHaveLength(5);
    expect(err).toBeInstanceOf(LlmUnavailableError);
    expect(err.message).toBe('HTTP 503: UNAVAILABLE: overloaded (gave up after 5 attempts)');
  });

  it.each([
    [400, 'INVALID_ARGUMENT', 'API key not valid. Please pass a valid API key.', 'Check GEMINI_API_KEY'],
    [403, 'PERMISSION_DENIED', 'denied', 'Check GEMINI_API_KEY'],
    [401, 'UNAUTHENTICATED', 'bad creds', 'Check GEMINI_API_KEY'],
    [404, 'NOT_FOUND', 'models/x is not found', 'Check GEMINI_MODEL ("gemini-3.8-flash")'],
    [400, 'INVALID_ARGUMENT', 'Thinking level is not supported for this model', 'GEMINI_THINKING_LEVEL=none'],
    [400, 'INVALID_ARGUMENT', 'something else', 'Check the request settings'],
  ])('HTTP %i (%s) is not retried and explains what to check', async (status, apiStatus, message, hint) => {
    const { client, calls, sleeps } = setup([fail(status, googleError(status, apiStatus, message))]);
    const err = (await client.completeJson(schema, prompt).catch((e: unknown) => e)) as LlmRequestError;
    expect(err).toBeInstanceOf(LlmRequestError);
    expect(err.status).toBe(status);
    expect(err.message).toContain(`HTTP ${status}`);
    expect(err.message).toContain(hint);
    expect(calls).toHaveLength(1);
    expect(sleeps).toEqual([]);
  });

  it('copes with an error body that is not JSON', async () => {
    const { client } = setup([fail(502, '<html>bad gateway</html>')], { retry: { retries: 0 } });
    const err = (await client.completeJson(schema, prompt).catch((e: unknown) => e)) as Error;
    expect(err.message).toContain('HTTP 502: HTTP 502');
  });
});

describe('GeminiClient: network failures', () => {
  it('retries a network error and reports only the error code, never the message', async () => {
    const boom = Object.assign(new TypeError(`fetch failed for https://x/?key=${KEY}`), {
      cause: Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' }),
    });
    const { client, calls } = setup([boom], { retry: { retries: 1 } });
    const err = (await client.completeJson(schema, prompt).catch((e: unknown) => e)) as Error;
    expect(calls).toHaveLength(2);
    expect(err.message).toBe('network error (ECONNRESET) (gave up after 2 attempts)');
    expect(err.message).not.toContain(KEY);
  });

  it('a timeout is retried and described as such', async () => {
    const timeout = new DOMException('The operation was aborted due to timeout', 'TimeoutError');
    const { client, calls } = setup([timeout, ok('{"answer": 1}')], { timeoutMs: 5000 });
    await expect(client.completeJson(schema, prompt)).resolves.toEqual({ answer: 1 });
    expect(calls).toHaveLength(2);
  });

  it('a timeout that keeps happening says how long it waited', async () => {
    const timeout = new DOMException('aborted', 'TimeoutError');
    const { client } = setup([timeout], { timeoutMs: 5000, retry: { retries: 0 } });
    const err = (await client.completeJson(schema, prompt).catch((e: unknown) => e)) as Error;
    expect(err.message).toContain('request timed out after 5 s');
  });
});
