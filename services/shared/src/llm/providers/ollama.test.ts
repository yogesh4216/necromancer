import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  LlmConfigError,
  LlmInvalidOutputError,
  LlmRequestError,
  LlmTruncatedError,
  LlmUnavailableError,
  type LlmEvent,
} from '../types.js';
import { OllamaClient, type OllamaChatRequest, type OllamaOptions } from './ollama.js';

const schema = z.object({ answer: z.number() });
const prompt = { system: 'be terse', user: 'give me json' };

type Reply = Response | Error;

function ok(content: string, extra: Record<string, unknown> = {}): Response {
  return new Response(
    JSON.stringify({
      model: 'gemma4:latest',
      message: { role: 'assistant', content },
      done: true,
      done_reason: 'stop',
      prompt_eval_count: 21,
      eval_count: 9,
      ...extra,
    }),
    { status: 200 },
  );
}

function setup(replies: Reply[], opts: Partial<OllamaOptions> = {}) {
  const calls: { url: string; init: RequestInit }[] = [];
  const sleeps: number[] = [];
  const events: LlmEvent[] = [];
  let i = 0;
  const fetchFn = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    const r = replies[Math.min(i++, replies.length - 1)]!;
    if (r instanceof Error) throw r;
    return r.clone();
  }) as typeof fetch;
  const client = new OllamaClient({
    fetchFn,
    sleep: async (ms) => void sleeps.push(ms),
    onEvent: (e) => void events.push(e),
    ...opts,
  });
  return { client, calls, sleeps, events };
}

const bodyOf = (c: { init: RequestInit }) => JSON.parse(String(c.init.body)) as OllamaChatRequest;

/** The exact error shape Node 22 produces for a closed port (captured from a real fetch). */
function connectionRefused(): TypeError {
  const inner = [
    Object.assign(new Error('connect ECONNREFUSED ::1:11434'), { code: 'ECONNREFUSED' }),
    Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:11434'), { code: 'ECONNREFUSED' }),
  ];
  const agg = Object.assign(new AggregateError(inner, ''), { code: 'ECONNREFUSED' });
  return Object.assign(new TypeError('fetch failed'), { cause: agg });
}

describe('OllamaClient: request', () => {
  it('posts to /api/chat on localhost:11434 with the documented body and no auth header', async () => {
    const { client, calls } = setup([ok('{"answer": 42}')]);
    await expect(client.completeJson(schema, prompt)).resolves.toEqual({ answer: 42 });

    expect(calls[0]!.url).toBe('http://localhost:11434/api/chat');
    expect(calls[0]!.init.method).toBe('POST');
    expect(calls[0]!.init.headers).toEqual({ 'content-type': 'application/json' });
    expect(bodyOf(calls[0]!)).toEqual({
      model: 'gemma4:latest',
      stream: false,
      format: 'json',
      messages: [
        { role: 'system', content: 'be terse' },
        { role: 'user', content: 'give me json' },
      ],
      options: { num_predict: 4096, num_ctx: 32768 },
    });
  });

  it('honours a smaller token request and clamps a larger one to 4096', async () => {
    const { client, calls } = setup([ok('{"answer": 1}')]);
    await client.completeJson(schema, prompt, { maxTokens: 256 });
    await client.completeJson(schema, prompt, { maxTokens: 999_999 });
    expect(calls.map((c) => bodyOf(c).options.num_predict)).toEqual([256, 4096]);
  });

  it('omits the system message when empty', async () => {
    const { client, calls } = setup([ok('{"answer": 1}')]);
    await client.completeJson(schema, { system: '', user: 'u' });
    expect(bodyOf(calls[0]!).messages).toEqual([{ role: 'user', content: 'u' }]);
  });

  it('uses OLLAMA_BASE_URL, OLLAMA_MODEL and OLLAMA_NUM_CTX', async () => {
    const { client, calls } = setup([ok('{"answer": 1}')], {
      baseUrl: 'http://10.0.0.5:11434/',
      model: 'llama3.2:latest',
      numCtx: 8192,
    });
    await client.completeJson(schema, prompt);
    expect(calls[0]!.url).toBe('http://10.0.0.5:11434/api/chat');
    expect(bodyOf(calls[0]!).model).toBe('llama3.2:latest');
    expect(bodyOf(calls[0]!).options.num_ctx).toBe(8192);
    expect(client.info).toEqual({ provider: 'ollama', model: 'llama3.2:latest' });
  });

  it('defaults to gemma4:latest', () => {
    expect(setup([ok('{}')]).client.info).toEqual({ provider: 'ollama', model: 'gemma4:latest' });
  });

  it('rejects invalid configuration at creation', () => {
    expect(() => new OllamaClient({ baseUrl: 'not a url' })).toThrow(LlmConfigError);
    expect(() => new OllamaClient({ baseUrl: 'ftp://x' })).toThrow(/http/);
    expect(() => new OllamaClient({ numCtx: 10 })).toThrow(/OLLAMA_NUM_CTX/);
    expect(() => new OllamaClient({ numCtx: 2.5 })).toThrow(LlmConfigError);
    expect(() => new OllamaClient({ model: 'bad model!' })).toThrow(LlmConfigError);
  });
});

describe('OllamaClient: context window guard (no silent truncation)', () => {
  const small = { numCtx: 1024 };

  it('a prompt that exactly fits is sent', async () => {
    // 512 output tokens reserved, so 512 prompt tokens = 1536 chars at 3 chars/token.
    const { client, calls } = setup([ok('{"answer": 1}')], small);
    await client.completeJson(schema, { system: '', user: 'x'.repeat(1536) }, { maxTokens: 512 });
    expect(calls).toHaveLength(1);
  });

  it('one more character is a hard LlmConfigError that names the numbers and the fixes, and sends nothing', async () => {
    const { client, calls } = setup([ok('{"answer": 1}')], small);
    const err = (await client
      .completeJson(schema, { system: '', user: 'x'.repeat(1537) }, { maxTokens: 512 })
      .catch((e: unknown) => e)) as Error;
    expect(err).toBeInstanceOf(LlmConfigError);
    expect(err.message).toContain('about 513 tokens');
    expect(err.message).toContain('512 reserved');
    expect(err.message).toContain('OLLAMA_NUM_CTX=1024');
    expect(err.message).toContain('LLM_PROVIDER=gemini');
    expect(calls).toHaveLength(0);
  });

  it('counts the system prompt too', async () => {
    const { client } = setup([ok('{"answer": 1}')], small);
    await expect(
      client.completeJson(schema, { system: 'y'.repeat(1000), user: 'x'.repeat(600) }, { maxTokens: 512 }),
    ).rejects.toBeInstanceOf(LlmConfigError);
  });
});

describe('OllamaClient: replies', () => {
  it('repairs invalid JSON once', async () => {
    const { client, calls } = setup([ok('{"answer": "no"}'), ok('{"answer": 3}')]);
    await expect(client.completeJson(schema, prompt)).resolves.toEqual({ answer: 3 });
    expect(bodyOf(calls[1]!).messages.at(-1)?.content).toContain('Validation errors');
  });

  it('fails with LlmInvalidOutputError after the repair', async () => {
    const { client } = setup([ok('{"answer": "no"}')]);
    await expect(client.completeJson(schema, prompt)).rejects.toBeInstanceOf(LlmInvalidOutputError);
  });

  it('empty content is repaired once like any non-JSON reply', async () => {
    const { client, calls } = setup([ok(''), ok('{"answer": 2}')]);
    await expect(client.completeJson(schema, prompt)).resolves.toEqual({ answer: 2 });
    expect(calls).toHaveLength(2);
  });

  it('done_reason "length" is an LlmTruncatedError: not repaired, not retried', async () => {
    const { client, calls } = setup([ok('{ "fruits":', { done_reason: 'length' })]);
    const err = (await client.completeJson(schema, prompt).catch((e: unknown) => e)) as Error;
    expect(err).toBeInstanceOf(LlmTruncatedError);
    expect(err.message).toContain('4096-token output cap');
    expect(calls).toHaveLength(1);
  });

  it('reports prompt and output token counts in events', async () => {
    const { client, events } = setup([ok('{"answer": 1}')]);
    await client.completeJson(schema, prompt);
    expect(events.at(-1)).toMatchObject({ type: 'response', finishReason: 'stop', usage: { promptTokens: 21, outputTokens: 9 } });
  });
});

describe('OllamaClient: failures', () => {
  it('HTTP 404 tells you to pull the model and is not retried', async () => {
    const { client, calls, sleeps } = setup([new Response(JSON.stringify({ error: "model 'gemma4:latest' not found" }), { status: 404 })]);
    const err = (await client.completeJson(schema, prompt).catch((e: unknown) => e)) as LlmRequestError;
    expect(err).toBeInstanceOf(LlmRequestError);
    expect(err.status).toBe(404);
    expect(err.message).toContain('ollama pull gemma4:latest');
    expect(calls).toHaveLength(1);
    expect(sleeps).toEqual([]);
  });

  it('connection refused (real Node error shape) says Ollama is not running and is not retried', async () => {
    const { client, calls, sleeps } = setup([connectionRefused()]);
    const err = (await client.completeJson(schema, prompt).catch((e: unknown) => e)) as Error;
    expect(err).toBeInstanceOf(LlmUnavailableError);
    expect(err.message).toContain('Ollama is not reachable at http://localhost:11434');
    expect(err.message).toContain('ollama serve');
    expect(calls).toHaveLength(1);
    expect(sleeps).toEqual([]);
  });

  it('a 500 is retried with 1 s then 2 s, then succeeds', async () => {
    const { client, calls, sleeps } = setup([
      new Response('{"error":"busy"}', { status: 500 }),
      new Response('{"error":"busy"}', { status: 500 }),
      ok('{"answer": 8}'),
    ]);
    await expect(client.completeJson(schema, prompt)).resolves.toEqual({ answer: 8 });
    expect(calls).toHaveLength(3);
    expect(sleeps).toEqual([1000, 2000]);
  });

  it('a persistent 500 gives up after 3 calls with the attempt count', async () => {
    const { client, calls } = setup([new Response('{"error":"model requires more system memory"}', { status: 500 })]);
    const err = (await client.completeJson(schema, prompt).catch((e: unknown) => e)) as Error;
    expect(calls).toHaveLength(3);
    expect(err.message).toBe('HTTP 500: model requires more system memory (gave up after 3 attempts)');
  });

  it('other 4xx is an LlmRequestError and not retried', async () => {
    const { client, calls } = setup([new Response('{"error":"invalid options"}', { status: 400 })]);
    await expect(client.completeJson(schema, prompt)).rejects.toThrow(/HTTP 400.*invalid options/);
    expect(calls).toHaveLength(1);
  });

  it('a timeout is reported with a hint and not retried (a slow local model will stay slow)', async () => {
    const { client, calls } = setup([new DOMException('aborted', 'TimeoutError')], { timeoutMs: 2000 });
    const err = (await client.completeJson(schema, prompt).catch((e: unknown) => e)) as Error;
    expect(err.message).toContain('did not answer within 2 s');
    expect(err.message).toContain('OLLAMA_TIMEOUT_MS');
    expect(calls).toHaveLength(1);
  });

  it('other network errors are retried', async () => {
    const reset = Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('x'), { code: 'ECONNRESET' }) });
    const { client, calls } = setup([reset, ok('{"answer": 1}')]);
    await expect(client.completeJson(schema, prompt)).resolves.toEqual({ answer: 1 });
    expect(calls).toHaveLength(2);
  });
});
