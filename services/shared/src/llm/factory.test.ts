import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

// Records every load of the AWS SDK, so the tests can prove which providers load it.
const sdk = vi.hoisted(() => ({ loads: 0 }));
vi.mock('@aws-sdk/client-bedrock-runtime', () => {
  sdk.loads++;
  class BedrockRuntimeClient {
    send(): Promise<never> {
      return Promise.reject(new Error('mock SDK: no network in tests'));
    }
  }
  class InvokeModelCommand {}
  return { BedrockRuntimeClient, InvokeModelCommand };
});

import { createLlmClient, resolveProvider } from './factory.js';
import type { OllamaChatRequest } from './providers/ollama.js';
import { LlmConfigError } from './types.js';

const KEY = ['AIza', 'Sy', 'M'.repeat(33)].join('');
const schema = z.object({ answer: z.number() });
const prompt = { system: 's', user: 'u' };
const okFetch = (async () =>
  new Response(JSON.stringify({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: '{"answer": 1}' }] } }] }), {
    status: 200,
  })) as typeof fetch;

afterEach(() => vi.restoreAllMocks());

describe('resolveProvider', () => {
  it('defaults to bedrock when unset, empty or blank', () => {
    for (const v of [undefined, '', '   ']) expect(resolveProvider({ LLM_PROVIDER: v })).toBe('bedrock');
    expect(resolveProvider({})).toBe('bedrock');
  });

  it('accepts each value, ignoring case and surrounding spaces', () => {
    expect(resolveProvider({ LLM_PROVIDER: 'bedrock' })).toBe('bedrock');
    expect(resolveProvider({ LLM_PROVIDER: ' Gemini ' })).toBe('gemini');
    expect(resolveProvider({ LLM_PROVIDER: 'OLLAMA' })).toBe('ollama');
  });

  it('rejects anything else, listing the valid values, and never falls back silently', () => {
    const err = (() => {
      try {
        resolveProvider({ LLM_PROVIDER: 'openai' });
      } catch (e) {
        return e;
      }
    })() as Error;
    expect(err).toBeInstanceOf(LlmConfigError);
    expect(err.message).toBe('LLM_PROVIDER must be one of: bedrock, gemini, ollama (got "openai").');
  });

  it('does not echo a key that was pasted into the wrong variable', () => {
    expect(() => resolveProvider({ LLM_PROVIDER: KEY })).toThrow(/\[REDACTED\]/);
    try {
      resolveProvider({ LLM_PROVIDER: KEY });
    } catch (e) {
      expect((e as Error).message).not.toContain(KEY);
    }
  });
});

describe('createLlmClient', () => {
  it('bedrock (the default) uses the injected InvokeModel and reports its model', async () => {
    const client = await createLlmClient({
      env: { BEDROCK_MODEL_ID: 'my-bedrock-model' },
      invokeModel: async () => '{"answer": 5}',
    });
    expect(client.info).toEqual({ provider: 'bedrock', model: 'my-bedrock-model' });
    await expect(client.completeJson(schema, prompt)).resolves.toEqual({ answer: 5 });
  });

  it('gemini never loads the AWS SDK and reads its settings from env', async () => {
    const calls: string[] = [];
    const client = await createLlmClient({
      env: { LLM_PROVIDER: 'gemini', GEMINI_API_KEY: KEY, GEMINI_MODEL: 'gemini-3.5-flash-lite' },
      fetchFn: (async (url: string | URL | Request, init?: RequestInit) => {
        calls.push(String(url));
        return okFetch(url, init);
      }) as typeof fetch,
      onEvent: () => {},
    });
    expect(client.info).toEqual({ provider: 'gemini', model: 'gemini-3.5-flash-lite' });
    expect(sdk.loads).toBe(0);
    await expect(client.completeJson(schema, prompt)).resolves.toEqual({ answer: 1 });
    expect(calls[0]).toContain('/models/gemini-3.5-flash-lite:generateContent');
  });

  it('gemini without a key fails at creation, naming the variable', async () => {
    await expect(createLlmClient({ env: { LLM_PROVIDER: 'gemini' } })).rejects.toThrow(/GEMINI_API_KEY is not set/);
    await expect(createLlmClient({ env: { LLM_PROVIDER: 'gemini', GEMINI_API_KEY: '' } })).rejects.toBeInstanceOf(LlmConfigError);
  });

  it('ollama never loads the AWS SDK, needs no key, and reads its settings from env', async () => {
    let body: OllamaChatRequest | undefined;
    let url = '';
    const client = await createLlmClient({
      env: { LLM_PROVIDER: 'ollama', OLLAMA_MODEL: 'llama3.2:latest', OLLAMA_BASE_URL: 'http://box:11434', OLLAMA_NUM_CTX: '16384' },
      fetchFn: (async (u: string | URL | Request, init?: RequestInit) => {
        url = String(u);
        body = JSON.parse(String(init?.body)) as OllamaChatRequest;
        return new Response(JSON.stringify({ message: { content: '{"answer": 2}' }, done_reason: 'stop' }), { status: 200 });
      }) as typeof fetch,
      onEvent: () => {},
    });
    expect(client.info).toEqual({ provider: 'ollama', model: 'llama3.2:latest' });
    expect(sdk.loads).toBe(0);
    await expect(client.completeJson(schema, prompt)).resolves.toEqual({ answer: 2 });
    expect(url).toBe('http://box:11434/api/chat');
    expect(body?.options.num_ctx).toBe(16384);
  });

  it('ollama defaults to gemma4:latest on localhost with a 32768 context', async () => {
    let body: OllamaChatRequest | undefined;
    let url = '';
    const client = await createLlmClient({
      env: { LLM_PROVIDER: 'ollama' },
      fetchFn: (async (u: string | URL | Request, init?: RequestInit) => {
        url = String(u);
        body = JSON.parse(String(init?.body)) as OllamaChatRequest;
        return new Response(JSON.stringify({ message: { content: '{"answer": 2}' }, done_reason: 'stop' }), { status: 200 });
      }) as typeof fetch,
      onEvent: () => {},
    });
    await client.completeJson(schema, prompt);
    expect(client.info.model).toBe('gemma4:latest');
    expect(url).toBe('http://localhost:11434/api/chat');
    expect(body?.options.num_ctx).toBe(32768);
  });

  it('rejects a non-numeric OLLAMA_NUM_CTX instead of passing NaN along', async () => {
    await expect(createLlmClient({ env: { LLM_PROVIDER: 'ollama', OLLAMA_NUM_CTX: 'big' } })).rejects.toThrow(/OLLAMA_NUM_CTX must be a whole number/);
  });

  it('passes repair: false through to the client', async () => {
    let calls = 0;
    const client = await createLlmClient({
      env: { LLM_PROVIDER: 'ollama' },
      repair: false,
      fetchFn: (async () => {
        calls++;
        return new Response(JSON.stringify({ message: { content: '{"answer": "nope"}' }, done_reason: 'stop' }), { status: 200 });
      }) as typeof fetch,
      onEvent: () => {},
    });
    await expect(client.completeJson(schema, prompt)).rejects.toThrow(/failed validation/);
    expect(calls).toBe(1);
  });

  it('an invalid LLM_PROVIDER fails before anything else happens', async () => {
    await expect(createLlmClient({ env: { LLM_PROVIDER: 'nope', GEMINI_API_KEY: KEY } })).rejects.toThrow(/must be one of: bedrock, gemini, ollama/);
  });

  it('empty env values count as unset (an unfilled .env.example line)', async () => {
    const client = await createLlmClient({
      env: { LLM_PROVIDER: 'gemini', GEMINI_API_KEY: KEY, GEMINI_MODEL: '', GEMINI_THINKING_LEVEL: '', GEMINI_BASE_URL: '' },
      fetchFn: okFetch,
      onEvent: () => {},
    });
    expect(client.info.model).toBe('gemini-3.8-flash');
  });
});

describe('default console logger', () => {
  it('logs retries (provider, model, status, wait) and never the key or the prompt', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    let n = 0;
    const flaky = (async () =>
      n++ === 0
        ? new Response(JSON.stringify({ error: { status: 'RESOURCE_EXHAUSTED', message: 'quota' } }), {
            status: 429,
            headers: { 'retry-after': '0' },
          })
        : okFetch('x')) as unknown as typeof fetch;
    const client = await createLlmClient({
      env: { LLM_PROVIDER: 'gemini', GEMINI_API_KEY: KEY },
      fetchFn: flaky,
      sleep: async () => {},
    });
    await client.completeJson(schema, { system: 'TOP-SECRET-SYSTEM', user: 'TOP-SECRET-USER' });

    const lines = info.mock.calls.map((c) => String(c[0]));
    const retry = lines.map((l) => JSON.parse(l)).find((e) => e.type === 'retry');
    expect(retry).toMatchObject({ msg: 'llm', provider: 'gemini', model: 'gemini-3.8-flash', status: 429, waitMs: 0, advertised: true });
    const all = lines.join('\n');
    expect(all).not.toContain(KEY);
    expect(all).not.toContain('TOP-SECRET');
    expect(lines.some((l) => JSON.parse(l).type === 'attempt')).toBe(false);
  });

  it('an explicit onEvent replaces the console logger', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    const seen: string[] = [];
    const client = await createLlmClient({
      env: { LLM_PROVIDER: 'gemini', GEMINI_API_KEY: KEY },
      fetchFn: okFetch,
      onEvent: (e) => void seen.push(e.type),
    });
    await client.completeJson(schema, prompt);
    expect(seen).toEqual(['attempt', 'response']);
    expect(info).not.toHaveBeenCalled();
  });
});

// Kept last: the module mock counts the first (and only) load of the SDK in this file,
// so every gemini/ollama test above has already asserted that it was never loaded.
describe('AWS SDK loading', () => {
  it('bedrock without an injected InvokeModel loads the SDK; nothing else did', async () => {
    expect(sdk.loads).toBe(0);
    const client = await createLlmClient({ env: { BEDROCK_MODEL_ID: 'm' }, onEvent: () => {} });
    expect(sdk.loads).toBe(1);
    expect(client.info).toEqual({ provider: 'bedrock', model: 'm' });
    await expect(client.completeJson(schema, prompt)).rejects.toThrow('mock SDK: no network in tests');
  });
});
