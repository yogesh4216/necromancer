import type { ZodType, ZodTypeDef } from 'zod';

export const MAX_BEDROCK_TOKENS = 4096;

export interface BedrockPrompt {
  system: string;
  user: string;
}

export class BedrockUnavailableError extends Error {
  constructor(cause: string) {
    super(`Bedrock unavailable: ${cause}`);
    this.name = 'BedrockUnavailableError';
  }
}

export class BedrockInvalidOutputError extends Error {
  constructor(detail: string) {
    super(`Bedrock output failed validation: ${detail}`);
    this.name = 'BedrockInvalidOutputError';
  }
}

export type InvokeModelFn = (payload: string) => Promise<string>;

export interface BedrockJsonClient {
  completeJson<T>(schema: ZodType<T, ZodTypeDef, unknown>, prompt: BedrockPrompt, opts?: { maxTokens?: number }): Promise<T>;
}

function isRetryable(err: unknown): boolean {
  if (err instanceof Error) {
    const name = err.name;
    if (
      name === 'ThrottlingException' ||
      name === 'ServiceUnavailableException' ||
      name === 'ModelStreamErrorException' ||
      name === 'TooManyRequestsException'
    ) {
      return true;
    }
    if (name === 'BedrockUnavailableError' && /HTTP 5\d\d/.test(err.message)) return true;
  }
  return false;
}

/** Pull the first balanced JSON object or array out of model text. */
export function extractJson(text: string): string | undefined {
  const stripped = text.replaceAll('```json', '').replaceAll('```', '');
  const start = stripped.search(/[{[]/);
  if (start === -1) return undefined;
  const open = stripped[start]!;
  const close = open === '{' ? '}' : ']';
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < stripped.length; i++) {
    const ch = stripped[i]!;
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === open) depth++;
    else if (ch === close) {
      depth--;
      if (depth === 0) return stripped.slice(start, i + 1);
    }
  }
  return undefined;
}

function buildAnthropicBody(prompt: BedrockPrompt, maxTokens: number): string {
  return JSON.stringify({
    anthropic_version: 'bedrock-2023-05-31',
    max_tokens: maxTokens,
    ...(prompt.system ? { system: prompt.system } : {}),
    messages: [{ role: 'user', content: prompt.user }],
  });
}

export interface BedrockDeps {
  /** Runs InvokeModel with the given body string, returns the model's text. */
  invokeModel: InvokeModelFn;
  modelId?: string;
  maxTokens?: number;
  /** Network-level retries on throttling / 5xx. */
  retries?: number;
  backoffMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

/**
 * The single gateway for Bedrock in Necromancer.
 * - output tokens capped at 4096 (requests may ask for less, never more)
 * - retries with exponential backoff on throttling / 5xx
 * - one repair retry that feeds zod validation errors back to the model
 */
export function createBedrockJsonClient(deps: BedrockDeps): BedrockJsonClient {
  const {
    invokeModel,
    maxTokens = MAX_BEDROCK_TOKENS,
    retries = 3,
    backoffMs = 500,
    sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
  } = deps;

  async function invokeWithRetries(payload: string): Promise<string> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await invokeModel(payload);
      } catch (err) {
        if (!isRetryable(err) || attempt >= retries) {
          throw err;
        }
        await sleep(backoffMs * 2 ** attempt);
      }
    }
  }

  return {
    async completeJson<T>(schema: ZodType<T, ZodTypeDef, unknown>, prompt: BedrockPrompt, opts: { maxTokens?: number } = {}): Promise<T> {
      const cap = Math.min(opts.maxTokens ?? maxTokens, MAX_BEDROCK_TOKENS);
      let validationDetail = '';

      for (let attempt = 0; attempt <= 1; attempt++) {
        const activePrompt: BedrockPrompt =
          attempt === 0
            ? prompt
            : {
                ...prompt,
                user:
                  `${prompt.user}\n\nYour previous reply was invalid. Validation errors:\n` +
                  `${validationDetail}\n\nReply with corrected JSON only. No prose, no code fences.`,
              };

        const raw = await invokeWithRetries(buildAnthropicBody(activePrompt, cap));

        const jsonText = extractJson(raw);
        if (jsonText === undefined) {
          validationDetail = 'no JSON object found in the reply';
          continue;
        }
        let parsed: unknown;
        try {
          parsed = JSON.parse(jsonText);
        } catch (e) {
          validationDetail = e instanceof Error ? e.message : String(e);
          continue;
        }
        const result = schema.safeParse(parsed);
        if (result.success) return result.data;
        validationDetail = result.error.issues
          .map((i) => `${i.path.join('.')}: ${i.message}`)
          .join('; ');
      }
      throw new BedrockInvalidOutputError(validationDetail || 'unknown');
    },
  };
}

/**
 * Production wiring: BedrockRuntimeClient + InvokeModelCommand.
 * Kept here so every Lambda shares one implementation.
 */
export async function createDefaultInvokeModel(region = process.env.AWS_REGION): Promise<InvokeModelFn> {
  const { BedrockRuntimeClient, InvokeModelCommand } = await import(
    '@aws-sdk/client-bedrock-runtime'
  );
  const client = new BedrockRuntimeClient({ region: region ?? 'us-east-1' });
  return async (payload: string) => {
    const res = await client.send(
      new InvokeModelCommand({
        modelId: process.env.BEDROCK_MODEL_ID,
        contentType: 'application/json',
        accept: 'application/json',
        body: payload,
      }),
    );
    const text = await res.body.transformToString();
    const completion = JSON.parse(text);
    const block = completion?.content?.[0]?.text;
    if (typeof block !== 'string') {
      throw new BedrockUnavailableError('unexpected completion shape');
    }
    return block;
  };
}
