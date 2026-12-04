import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { extractJson } from '../json.js';
import { MAX_LLM_TOKENS } from '../types.js';
import { BedrockClient } from './bedrock.js';

const schema = z.object({ answer: z.number() });
const prompt = { system: 'be terse', user: 'give me json' };

function makeClient(
  invokeModel: (payload: string) => Promise<string>,
  opts: { backoffMs?: number } = {},
) {
  return new BedrockClient({
    invokeModel,
    backoffMs: opts.backoffMs ?? 0,
    sleep: async () => {},
  });
}

describe('extractJson', () => {
  it('pulls the first balanced JSON object out of fenced text', () => {
    expect(extractJson('```json\n{"a":1}\n```')).toBe('{"a":1}');
  });
  it('handles braces inside strings and stops at the matching close', () => {
    expect(extractJson('prefix {"s":"a}b","t":[1,2]} suffix {"other":1}')).toBe(
      '{"s":"a}b","t":[1,2]}',
    );
  });
  it('returns undefined when there is no JSON', () => {
    expect(extractJson('no json here')).toBeUndefined();
  });
});

describe('createBedrockJsonClient', () => {
  it('validates and returns the parsed object', async () => {
    const invoke = vi.fn(async () => '{"answer": 42}');
    const client = makeClient(invoke);
    await expect(client.completeJson(schema, prompt)).resolves.toEqual({ answer: 42 });
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it('caps max_tokens at 4096 and honours smaller requests', async () => {
    const bodies: string[] = [];
    const invoke = vi.fn(async (payload: string) => {
      bodies.push(payload);
      return '{"answer": 1}';
    });
    const client = makeClient(invoke);
    await client.completeJson(schema, prompt);
    await client.completeJson(schema, prompt, { maxTokens: 512 });
    expect(JSON.parse(bodies[0]!).max_tokens).toBe(MAX_LLM_TOKENS);
    expect(JSON.parse(bodies[1]!).max_tokens).toBe(512);
    expect(JSON.parse(bodies[1]!).system).toBe('be terse');
    expect(JSON.parse(bodies[0]!).messages).toHaveLength(1);
  });

  it('retries throttling with backoff, then succeeds', async () => {
    const attempts: string[] = [];
    const invoke = vi.fn(async () => {
      attempts.push('try');
      if (attempts.length < 3) {
        const err = new Error('Too many requests');
        err.name = 'ThrottlingException';
        throw err;
      }
      return '{"answer": 7}';
    });
    const client = makeClient(invoke);
    await expect(client.completeJson(schema, prompt)).resolves.toEqual({ answer: 7 });
    expect(invoke).toHaveBeenCalledTimes(3);
  });

  it('gives up after the configured retries', async () => {
    const invoke = vi.fn(async () => {
      const err = new Error('throttled');
      err.name = 'ThrottlingException';
      throw err;
    });
    const client = new BedrockClient({
      invokeModel: invoke,
      retries: 2,
      backoffMs: 0,
      sleep: async () => {},
    });
    await expect(client.completeJson(schema, prompt)).rejects.toThrow('throttled');
    expect(invoke).toHaveBeenCalledTimes(3); // initial + 2 retries
  });

  it('repairs an invalid reply once by feeding validation errors back', async () => {
    const payloads: string[] = [];
    const invoke = vi.fn(async (payload: string) => {
      payloads.push(payload);
      return payloads.length === 1 ? '{"answer": "not a number"}' : '{"answer": 3}';
    });
    const client = makeClient(invoke);
    await expect(client.completeJson(schema, prompt)).resolves.toEqual({ answer: 3 });
    expect(invoke).toHaveBeenCalledTimes(2);
    expect(JSON.parse(payloads[1]!).messages[0].content).toContain('Validation errors');
  });

  it('fails when the repair retry also fails validation', async () => {
    const invoke = vi.fn(async () => '{"answer": "still wrong"}');
    const client = makeClient(invoke);
    await expect(client.completeJson(schema, prompt)).rejects.toThrow(
      /failed validation/,
    );
    expect(invoke).toHaveBeenCalledTimes(2);
  });

  it('rejects a request for more than 4096 tokens down to the cap', async () => {
    const bodies: string[] = [];
    const invoke = vi.fn(async (p: string) => {
      bodies.push(p);
      return '{"answer": 1}';
    });
    const client = makeClient(invoke);
    await client.completeJson(schema, prompt, { maxTokens: 100_000 });
    expect(JSON.parse(bodies[0]!).max_tokens).toBe(MAX_LLM_TOKENS);
  });
});

describe('BedrockClient (LlmClient)', () => {
  it('reports its provider and model', () => {
    const c = new BedrockClient({ invokeModel: async () => '{}', modelId: 'my-model' });
    expect(c.info).toEqual({ provider: 'bedrock', model: 'my-model' });
    expect(new BedrockClient({ invokeModel: async () => '{}' }).info.model).toContain('anthropic.claude');
  });

  it('retries transient service errors too', async () => {
    let calls = 0;
    const invoke = vi.fn(async () => {
      calls++;
      if (calls < 2) {
        const err = new Error('try later');
        err.name = 'ServiceUnavailableException';
        throw err;
      }
      return '{"answer": 5}';
    });
    await expect(makeClient(invoke).completeJson(schema, prompt)).resolves.toEqual({ answer: 5 });
    expect(invoke).toHaveBeenCalledTimes(2);
  });

  it('does not retry or rewrap unknown errors', async () => {
    const boom = new Error('AccessDeniedException: no permission');
    const invoke = vi.fn(async () => {
      throw boom;
    });
    await expect(makeClient(invoke).completeJson(schema, prompt)).rejects.toBe(boom);
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it('uses exponential backoff from the configured base', async () => {
    const waits: number[] = [];
    let calls = 0;
    const invoke = vi.fn(async () => {
      if (++calls < 4) {
        const err = new Error('slow down');
        err.name = 'ThrottlingException';
        throw err;
      }
      return '{"answer": 1}';
    });
    const client = new BedrockClient({
      invokeModel: invoke,
      backoffMs: 500,
      sleep: async (ms) => void waits.push(ms),
    });
    await client.completeJson(schema, prompt);
    expect(waits).toEqual([500, 1000, 2000]);
  });
});
