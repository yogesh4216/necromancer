import type { ZodType, ZodTypeDef } from 'zod';
import { MAX_ADVERTISED_WAIT_MS, capAdvertisedWait, computeDelayMs } from './backoff.js';
import { extractJson, parseModelJson } from './json.js';
import { redactSecrets } from './redact.js';
import {
  LlmInvalidOutputError,
  LlmRateLimitError,
  LlmUnavailableError,
  MAX_LLM_TOKENS,
  type LlmClient,
  type LlmCompletion,
  type LlmEvent,
  type LlmInfo,
  type LlmPrompt,
  type LlmProvider,
  type RetryPolicy,
} from './types.js';

export interface EngineOptions {
  /** Overrides individual fields of the provider's default retry policy. */
  retry?: Partial<RetryPolicy>;
  sleep?: (ms: number) => Promise<void>;
  /** Must return a value in [0, 1]. Injectable so tests are exact. */
  random?: () => number;
  onEvent?: (event: LlmEvent) => void;
  /** Default output cap for this client. Never above MAX_LLM_TOKENS. */
  maxTokens?: number;
  /**
   * One repair retry on invalid JSON (default true, as in the design). The local runner
   * turns it off to keep a hard budget of one model call per LLM step.
   */
  repair?: boolean;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * The behaviour every provider shares, written once:
 * output-token cap, one repair retry, retry/backoff loop, rate-limit message, events.
 * Providers only turn a request into text (or throw a classified error).
 */
export class EngineClient implements LlmClient {
  readonly info: LlmInfo;

  constructor(
    protected readonly provider: LlmProvider,
    protected readonly opts: EngineOptions = {},
  ) {
    this.info = provider.info;
  }

  async completeJson<T>(
    schema: ZodType<T, ZodTypeDef, unknown>,
    prompt: LlmPrompt,
    callOpts: { maxTokens?: number } = {},
  ): Promise<T> {
    const cap = Math.min(callOpts.maxTokens ?? this.opts.maxTokens ?? MAX_LLM_TOKENS, MAX_LLM_TOKENS);
    let validationDetail = '';
    let lastReply: string | undefined;
    const passes = this.opts.repair === false ? 1 : 2;

    for (let pass = 0; pass < passes; pass++) {
      if (pass === 1) this.emit({ type: 'repair', ...this.id() });
      const user =
        pass === 0
          ? prompt.user
          : `${prompt.user}\n\nYour previous reply was invalid. Validation errors:\n` +
            `${validationDetail}\n\nReply with corrected JSON only. No prose, no code fences.`;

      const completion = await this.withRetries({ system: prompt.system, user, maxTokens: cap });
      // Kept for debugging, so redacted like any error text: a reply could echo a key.
      lastReply = redactSecrets(completion.text);

      const jsonText = extractJson(completion.text);
      if (jsonText === undefined) {
        validationDetail = 'no JSON object found in the reply';
        continue;
      }
      let parsed: unknown;
      try {
        parsed = parseModelJson(jsonText);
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
    throw new LlmInvalidOutputError(validationDetail || 'unknown', this.info.provider, this.info.model, lastReply);
  }

  private async withRetries(req: { system: string; user: string; maxTokens: number }): Promise<LlmCompletion> {
    const policy: RetryPolicy = { ...this.provider.retry, ...this.opts.retry };
    const sleep = this.opts.sleep ?? defaultSleep;
    const random = this.opts.random ?? Math.random;

    for (let attempt = 0; ; attempt++) {
      this.emit({ type: 'attempt', ...this.id(), attempt: attempt + 1 });
      const started = Date.now();
      try {
        const completion = await this.provider.complete(req);
        this.emit({
          type: 'response',
          ...this.id(),
          ms: Date.now() - started,
          ...(completion.finishReason !== undefined ? { finishReason: completion.finishReason } : {}),
          ...(completion.usage !== undefined ? { usage: completion.usage } : {}),
        });
        return completion;
      } catch (err) {
        // Only classified, transient failures are retried; everything else propagates as-is.
        if (!(err instanceof LlmUnavailableError) || !err.retryable) throw err;
        const attempts = attempt + 1;
        if (attempt >= policy.retries) throw this.exhausted(err, attempts);

        const advertised = err.retryAfterMs !== undefined;
        const waitMs = advertised
          ? capAdvertisedWait(err.retryAfterMs!)
          : computeDelayMs(attempt, policy, random);
        this.emit({
          type: 'retry',
          ...this.id(),
          attempt: attempts,
          reason: err instanceof LlmRateLimitError ? 'rate-limit' : 'unavailable',
          ...(err.status !== undefined ? { status: err.status } : {}),
          waitMs,
          advertised,
        });
        await sleep(waitMs);
      }
    }
  }

  /** The error thrown once the retry budget is spent. */
  private exhausted(err: LlmUnavailableError, attempts: number): Error {
    const { provider, model } = this.info;
    const plural = attempts === 1 ? 'attempt' : 'attempts';
    if (err instanceof LlmRateLimitError) {
      const status = err.status !== undefined ? ` (HTTP ${err.status})` : '';
      const asked =
        err.retryAfterMs !== undefined && err.retryAfterMs > MAX_ADVERTISED_WAIT_MS
          ? ` The API asked for a wait of about ${Math.round(err.retryAfterMs / 1000)} s, longer than the ${
              MAX_ADVERTISED_WAIT_MS / 1000
            } s this client will wait.`
          : '';
      const help = this.provider.rateLimitHelp?.();
      return new LlmRateLimitError(
        `${provider} rate limit${status} for model ${model} after ${attempts} ${plural}: ${err.message}.${asked}${
          help ? ` ${help}` : ''
        }`,
        provider,
        model,
        {
          attempts,
          ...(err.status !== undefined ? { status: err.status } : {}),
          ...(err.retryAfterMs !== undefined ? { retryAfterMs: err.retryAfterMs } : {}),
        },
      );
    }
    return new LlmUnavailableError(`${err.message} (gave up after ${attempts} ${plural})`, provider, model, {
      retryable: false,
      ...(err.status !== undefined ? { status: err.status } : {}),
    });
  }

  private id() {
    return { provider: this.info.provider, model: this.info.model };
  }

  private emit(event: LlmEvent): void {
    this.opts.onEvent?.(event);
  }
}
