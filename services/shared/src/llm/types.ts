import type { ZodType, ZodTypeDef } from 'zod';

/** Hard ceiling on output tokens for every provider (cost guardrail). */
export const MAX_LLM_TOKENS = 4096;

export const PROVIDER_NAMES = ['bedrock', 'gemini', 'ollama'] as const;
export type ProviderName = (typeof PROVIDER_NAMES)[number];

/** Which provider and model produced an answer. Recorded in every Soul Report. */
export interface LlmInfo {
  provider: ProviderName;
  model: string;
}

export interface LlmPrompt {
  system: string;
  user: string;
}

/** What pipeline code depends on. Provider-neutral. */
export interface LlmClient {
  readonly info: LlmInfo;
  completeJson<T>(
    schema: ZodType<T, ZodTypeDef, unknown>,
    prompt: LlmPrompt,
    opts?: { maxTokens?: number },
  ): Promise<T>;
}

export interface LlmUsage {
  promptTokens?: number;
  outputTokens?: number;
  thoughtsTokens?: number;
}

export interface LlmCompletion {
  text: string;
  finishReason?: string;
  usage?: LlmUsage;
}

export interface RetryPolicy {
  /** Retries after the first call, so `retries: 2` means up to 3 calls. */
  retries: number;
  baseMs: number;
  maxWaitMs: number;
  /** "Equal jitter": wait = d/2 + random * d/2. */
  jitter: boolean;
}

/** What a provider implements. It never retries, validates JSON or enforces the cap. */
export interface LlmProvider {
  readonly info: LlmInfo;
  readonly retry: RetryPolicy;
  complete(req: { system: string; user: string; maxTokens: number }): Promise<LlmCompletion>;
  /** Advice appended to the rate-limit error once retries are exhausted. */
  rateLimitHelp?(): string;
}

/** Observability events. They never carry request or response bodies. */
export type LlmEvent =
  | { type: 'attempt'; provider: string; model: string; attempt: number }
  | {
      type: 'retry';
      provider: string;
      model: string;
      attempt: number;
      reason: 'rate-limit' | 'unavailable';
      status?: number;
      waitMs: number;
      advertised: boolean;
    }
  | { type: 'repair'; provider: string; model: string }
  | {
      type: 'response';
      provider: string;
      model: string;
      ms: number;
      finishReason?: string;
      usage?: LlmUsage;
    };

// ---------------------------------------------------------------- errors

export class LlmError extends Error {
  constructor(
    message: string,
    public readonly provider: string,
    public readonly model: string,
  ) {
    super(message);
    this.name = 'LlmError';
  }
}

/** Bad or missing configuration. Never retried. */
export class LlmConfigError extends LlmError {
  constructor(message: string, provider = 'config', model = '') {
    super(message, provider, model);
    this.name = 'LlmConfigError';
  }
}

/** Non-transient 4xx (bad key, bad model, bad request). Never retried. */
export class LlmRequestError extends LlmError {
  constructor(
    message: string,
    provider: string,
    model: string,
    public readonly status?: number,
  ) {
    super(message, provider, model);
    this.name = 'LlmRequestError';
  }
}

/** The prompt or the reply was blocked by the provider's safety system. */
export class LlmBlockedError extends LlmError {
  constructor(message: string, provider: string, model: string) {
    super(message, provider, model);
    this.name = 'LlmBlockedError';
  }
}

/** The reply hit the output-token cap before it finished. */
export class LlmTruncatedError extends LlmError {
  constructor(message: string, provider: string, model: string) {
    super(message, provider, model);
    this.name = 'LlmTruncatedError';
  }
}

export interface UnavailableInit {
  retryable: boolean;
  status?: number;
  /** Wait advertised by the API (Retry-After / retryDelay), in ms. */
  retryAfterMs?: number;
}

/** Transient failure: timeout, network, 408, 5xx. */
export class LlmUnavailableError extends LlmError {
  readonly retryable: boolean;
  readonly status?: number;
  readonly retryAfterMs?: number;
  constructor(message: string, provider: string, model: string, init: UnavailableInit) {
    super(message, provider, model);
    this.name = 'LlmUnavailableError';
    this.retryable = init.retryable;
    if (init.status !== undefined) this.status = init.status;
    if (init.retryAfterMs !== undefined) this.retryAfterMs = init.retryAfterMs;
  }
}

/** HTTP 429 or provider throttling. Retried with backoff, then reported clearly. */
export class LlmRateLimitError extends LlmUnavailableError {
  /** Number of calls made before giving up (set when retries are exhausted). */
  readonly attempts?: number;
  constructor(
    message: string,
    provider: string,
    model: string,
    init: Omit<UnavailableInit, 'retryable'> & { attempts?: number } = {},
  ) {
    super(message, provider, model, { ...init, retryable: true });
    this.name = 'LlmRateLimitError';
    if (init.attempts !== undefined) this.attempts = init.attempts;
  }
}

/** The reply was not JSON or failed the zod schema, even after one repair retry. */
export class LlmInvalidOutputError extends LlmError {
  constructor(
    detail: string,
    provider: string,
    model: string,
    /** The last reply text, for debugging. Kept off the message so logs stay short. */
    public readonly reply?: string,
  ) {
    super(`${provider} output failed validation: ${detail}`, provider, model);
    this.name = 'LlmInvalidOutputError';
  }
}
