import { EngineClient, type EngineOptions } from '../engine.js';
import {
  LlmRateLimitError,
  LlmUnavailableError,
  MAX_LLM_TOKENS,
  type LlmCompletion,
  type LlmInfo,
  type LlmProvider,
  type RetryPolicy,
} from '../types.js';

export const DEFAULT_BEDROCK_MODEL_ID = 'us.anthropic.claude-sonnet-4-20250514-v1:0';

/** Runs InvokeModel with the given request body and returns the model's text. */
export type InvokeModelFn = (payload: string) => Promise<string>;

export interface BedrockDeps {
  invokeModel: InvokeModelFn;
  modelId?: string;
  /** Default output cap for this client (never above 4096). */
  maxTokens?: number;
  /** Retries after the first call. */
  retries?: number;
  backoffMs?: number;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
  onEvent?: EngineOptions['onEvent'];
  repair?: EngineOptions['repair'];
}

const THROTTLE_NAMES = new Set(['ThrottlingException', 'TooManyRequestsException']);
const TRANSIENT_NAMES = new Set(['ServiceUnavailableException', 'ModelStreamErrorException']);

function buildAnthropicBody(system: string, user: string, maxTokens: number): string {
  return JSON.stringify({
    anthropic_version: 'bedrock-2023-05-31',
    max_tokens: maxTokens,
    ...(system ? { system } : {}),
    messages: [{ role: 'user', content: user }],
  });
}

class BedrockProvider implements LlmProvider {
  readonly info: LlmInfo;
  readonly retry: RetryPolicy;

  constructor(
    private readonly invokeModel: InvokeModelFn,
    model: string,
    retries: number,
    backoffMs: number,
  ) {
    this.info = { provider: 'bedrock', model };
    this.retry = { retries, baseMs: backoffMs, maxWaitMs: 8000, jitter: false };
  }

  async complete(req: { system: string; user: string; maxTokens: number }): Promise<LlmCompletion> {
    try {
      const text = await this.invokeModel(buildAnthropicBody(req.system, req.user, req.maxTokens));
      return { text };
    } catch (err) {
      throw this.classify(err);
    }
  }

  /** Throttling and transient service errors are retried; anything else propagates untouched. */
  private classify(err: unknown): unknown {
    if (!(err instanceof Error)) return err;
    const { provider, model } = this.info;
    if (THROTTLE_NAMES.has(err.name)) return new LlmRateLimitError(err.message, provider, model);
    if (TRANSIENT_NAMES.has(err.name)) {
      return new LlmUnavailableError(err.message, provider, model, { retryable: true });
    }
    return err;
  }

  rateLimitHelp(): string {
    return 'Bedrock throttles per account and model: wait and retry, request a quota increase, or set LLM_PROVIDER=gemini.';
  }
}

/**
 * Amazon Bedrock (Anthropic Claude) behind the provider-neutral LlmClient.
 * This is the production default: CDK sets LLM_PROVIDER=bedrock.
 * The request body, retry numbers (3 retries, 500 ms base, doubling) and the
 * error names it retries are the ones the pipeline has always used.
 */
export class BedrockClient extends EngineClient {
  constructor(deps: BedrockDeps) {
    super(
      new BedrockProvider(
        deps.invokeModel,
        deps.modelId ?? DEFAULT_BEDROCK_MODEL_ID,
        deps.retries ?? 3,
        deps.backoffMs ?? 500,
      ),
      {
        maxTokens: deps.maxTokens ?? MAX_LLM_TOKENS,
        ...(deps.sleep ? { sleep: deps.sleep } : {}),
        ...(deps.random ? { random: deps.random } : {}),
        ...(deps.onEvent ? { onEvent: deps.onEvent } : {}),
        ...(deps.repair !== undefined ? { repair: deps.repair } : {}),
      },
    );
  }
}

/**
 * Production wiring: BedrockRuntimeClient + InvokeModelCommand. The SDK is imported
 * dynamically so the gemini and ollama providers never load it.
 */
export async function createDefaultInvokeModel(
  region: string | undefined = process.env.AWS_REGION,
  modelId: string = process.env.BEDROCK_MODEL_ID ?? DEFAULT_BEDROCK_MODEL_ID,
): Promise<InvokeModelFn> {
  const { BedrockRuntimeClient, InvokeModelCommand } = await import('@aws-sdk/client-bedrock-runtime');
  const client = new BedrockRuntimeClient({ region: region ?? 'us-east-1' });
  return async (payload: string) => {
    const res = await client.send(
      new InvokeModelCommand({
        modelId,
        contentType: 'application/json',
        accept: 'application/json',
        body: payload,
      }),
    );
    const text = await res.body.transformToString();
    const completion = JSON.parse(text) as { content?: { text?: unknown }[] };
    const block = completion?.content?.[0]?.text;
    if (typeof block !== 'string') {
      throw new LlmUnavailableError('unexpected completion shape', 'bedrock', modelId, { retryable: false });
    }
    return block;
  };
}
