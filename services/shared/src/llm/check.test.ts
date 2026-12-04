import { describe, expect, it } from 'vitest';
import { CHECK_MAX_TOKENS, describeFailure, exitCodeFor, formatCheck, runLlmCheck } from './check.js';
import { GeminiClient } from './providers/gemini.js';
import { OllamaClient } from './providers/ollama.js';
import { LlmConfigError, LlmRateLimitError, LlmRequestError } from './types.js';

const KEY = ['AIza', 'Sy', 'C'.repeat(33)].join('');

describe('runLlmCheck', () => {
  it('makes one capped call and reports provider, model, latency, finish reason and tokens', async () => {
    const bodies: string[] = [];
    let t = 1_000;
    const result = await runLlmCheck(
      async (onEvent) =>
        new GeminiClient({
          apiKey: KEY,
          onEvent,
          fetchFn: (async (_u: string | URL | Request, init?: RequestInit) => {
            bodies.push(String(init?.body));
            t += 420;
            return new Response(
              JSON.stringify({
                candidates: [{ finishReason: 'STOP', content: { parts: [{ text: '{"ok": true}' }] } }],
                usageMetadata: { promptTokenCount: 30, candidatesTokenCount: 6, thoughtsTokenCount: 12 },
              }),
              { status: 200 },
            );
          }) as typeof fetch,
        }),
      () => t,
    );

    expect(result).toEqual({
      info: { provider: 'gemini', model: 'gemini-3.8-flash' },
      latencyMs: 420,
      calls: 1,
      finishReason: 'STOP',
      usage: { promptTokens: 30, outputTokens: 6, thoughtsTokens: 12 },
    });
    expect(bodies).toHaveLength(1);
    expect(JSON.parse(bodies[0]!).generationConfig.maxOutputTokens).toBe(CHECK_MAX_TOKENS);
    expect(formatCheck(result)).toBe(
      [
        'provider: gemini',
        'model:    gemini-3.8-flash',
        'latency:  420 ms (1 model call)',
        'finish:   STOP',
        'tokens:   prompt 30, output 6, thinking 12',
      ].join('\n'),
    );
  });

  it('counts the repair call when the first reply is not the expected JSON', async () => {
    const replies = ['{"ok": false}', '{"ok": true}'];
    const result = await runLlmCheck(
      async (onEvent) =>
        new OllamaClient({
          onEvent,
          fetchFn: (async () =>
            new Response(JSON.stringify({ message: { content: replies.shift() }, done_reason: 'stop' }), {
              status: 200,
            })) as typeof fetch,
        }),
    );
    expect(result.calls).toBe(2);
    expect(formatCheck(result)).toContain('(2 model calls)');
  });

  it('propagates the failure instead of reporting success', async () => {
    const check = runLlmCheck(
      async (onEvent) =>
        new GeminiClient({
          apiKey: KEY,
          onEvent,
          retry: { retries: 0 },
          fetchFn: (async () =>
            new Response(JSON.stringify({ error: { status: 'RESOURCE_EXHAUSTED', message: 'quota' } }), {
              status: 429,
            })) as typeof fetch,
        }),
    );
    await expect(check).rejects.toBeInstanceOf(LlmRateLimitError);
  });
});

describe('exit codes and failure text', () => {
  it('2 for rate limits, 1 for everything else', () => {
    expect(exitCodeFor(new LlmRateLimitError('x', 'gemini', 'm'))).toBe(2);
    expect(exitCodeFor(new LlmConfigError('x'))).toBe(1);
    expect(exitCodeFor(new LlmRequestError('x', 'gemini', 'm', 403))).toBe(1);
    expect(exitCodeFor(new Error('x'))).toBe(1);
    expect(exitCodeFor('weird')).toBe(1);
  });

  it('names the error class so the user can tell config from quota problems', () => {
    expect(describeFailure(new LlmConfigError('GEMINI_API_KEY is not set.'))).toBe('LlmConfigError: GEMINI_API_KEY is not set.');
    expect(describeFailure('plain')).toBe('plain');
  });
});
