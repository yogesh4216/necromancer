import { parseRetryAfter, parseRetryDelay } from '../backoff.js';
import { EngineClient, type EngineOptions } from '../engine.js';
import { errorCodes, isTimeoutError } from '../net.js';
import { safeDetail } from '../redact.js';
import {
  LlmBlockedError,
  LlmConfigError,
  LlmRateLimitError,
  LlmRequestError,
  LlmTruncatedError,
  LlmUnavailableError,
  MAX_LLM_TOKENS,
  type LlmCompletion,
  type LlmInfo,
  type LlmProvider,
  type RetryPolicy,
} from '../types.js';

export const DEFAULT_GEMINI_MODEL = 'gemini-3.8-flash';
/** Documented manual fallback when the default has no free quota or returns 429. */
export const FALLBACK_GEMINI_MODEL = 'gemini-3.5-flash-lite';
export const DEFAULT_GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com';
export const GEMINI_THINKING_LEVELS = ['minimal', 'low', 'medium', 'high', 'xhigh', 'none'] as const;
export type GeminiThinkingLevel = (typeof GEMINI_THINKING_LEVELS)[number];

export interface GeminiOptions {
  /** From GEMINI_API_KEY. Required. Only ever sent in the x-goog-api-key header. */
  apiKey?: string | undefined;
  model?: string | undefined;
  thinkingLevel?: string | undefined;
  baseUrl?: string | undefined;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
  now?: () => number;
  retry?: Partial<RetryPolicy>;
  maxTokens?: number;
  sleep?: EngineOptions['sleep'];
  random?: EngineOptions['random'];
  onEvent?: EngineOptions['onEvent'];
  repair?: EngineOptions['repair'];
}

/** The generateContent request body this client sends. */
export interface GeminiRequestBody {
  systemInstruction?: { parts: { text: string }[] };
  contents: { role: 'user'; parts: { text: string }[] }[];
  generationConfig: {
    maxOutputTokens: number;
    responseMimeType: 'application/json';
    thinkingConfig?: { thinkingLevel: string };
  };
}

interface GeminiPart { text?: unknown; thought?: unknown }
interface GeminiResponse {
  candidates?: { content?: { parts?: GeminiPart[] }; finishReason?: string }[];
  promptFeedback?: { blockReason?: string };
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number };
}
interface GoogleErrorBody {
  error?: { status?: string; message?: string; details?: { retryDelay?: unknown }[] };
}

const BLOCKING_FINISH_REASONS = new Set(['SAFETY', 'RECITATION', 'BLOCKLIST', 'PROHIBITED_CONTENT', 'SPII']);
const MODEL_ID = /^[A-Za-z0-9._-]{1,100}$/;

class GeminiProvider implements LlmProvider {
  readonly info: LlmInfo;
  readonly retry: RetryPolicy = { retries: 4, baseMs: 2000, maxWaitMs: 60_000, jitter: true };

  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly fetchFn: typeof fetch;
  private readonly timeoutMs: number;
  private readonly now: () => number;
  private readonly thinking: GeminiThinkingLevel;

  constructor(opts: GeminiOptions) {
    const key = opts.apiKey?.trim() ?? '';
    const model = (opts.model ?? '').trim() || DEFAULT_GEMINI_MODEL;
    if (key === '') {
      throw new LlmConfigError(
        'GEMINI_API_KEY is not set. Create a key in Google AI Studio, put it in .env (see .env.example) and load it with --env-file=.env.',
        'gemini',
        model,
      );
    }
    if (!MODEL_ID.test(model)) {
      throw new LlmConfigError(
        'GEMINI_MODEL must contain only letters, digits, ".", "_" and "-" (for example gemini-3.8-flash).',
        'gemini',
        model.slice(0, 40),
      );
    }
    const level = (opts.thinkingLevel ?? '').trim().toLowerCase() || 'low';
    if (!(GEMINI_THINKING_LEVELS as readonly string[]).includes(level)) {
      throw new LlmConfigError(
        `GEMINI_THINKING_LEVEL must be one of: ${GEMINI_THINKING_LEVELS.join(', ')}.`,
        'gemini',
        model,
      );
    }
    this.apiKey = key;
    this.info = { provider: 'gemini', model };
    this.thinking = level as GeminiThinkingLevel;
    this.baseUrl = (opts.baseUrl?.trim() || DEFAULT_GEMINI_BASE_URL).replace(/\/+$/, '');
    this.fetchFn = opts.fetchFn ?? fetch;
    this.timeoutMs = opts.timeoutMs ?? 120_000;
    this.now = opts.now ?? Date.now;
  }

  async complete(req: { system: string; user: string; maxTokens: number }): Promise<LlmCompletion> {
    const { model } = this.info;
    // The key is only ever in this header, never in the URL.
    const url = `${this.baseUrl}/v1beta/models/${model}:generateContent`;
    const body: GeminiRequestBody = {
      ...(req.system ? { systemInstruction: { parts: [{ text: req.system }] } } : {}),
      contents: [{ role: 'user', parts: [{ text: req.user }] }],
      generationConfig: {
        maxOutputTokens: req.maxTokens,
        responseMimeType: 'application/json',
        ...(this.thinking === 'none' ? {} : { thinkingConfig: { thinkingLevel: this.thinking.toUpperCase() } }),
      },
    };

    let res: Response;
    try {
      res = await this.fetchFn(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': this.apiKey },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (err) {
      throw this.networkError(err);
    }

    if (!res.ok) throw await this.httpError(res);
    return this.readReply(res, req.maxTokens);
  }

  rateLimitHelp(): string {
    const { model } = this.info;
    const alt = model === FALLBACK_GEMINI_MODEL ? 'gemini-3.1-flash-lite' : FALLBACK_GEMINI_MODEL;
    return (
      `Free-tier quotas are per project and per model (now GEMINI_MODEL=${model}); daily limits reset at midnight Pacific time. ` +
      `Try again later, switch model with GEMINI_MODEL=${alt}, or use LLM_PROVIDER=ollama.`
    );
  }

  // ------------------------------------------------------------ errors

  /** Built from error codes only: a network error's message can echo the URL. */
  private networkError(err: unknown): LlmUnavailableError {
    const { provider, model } = this.info;
    if (isTimeoutError(err)) {
      return new LlmUnavailableError(`request timed out after ${Math.round(this.timeoutMs / 1000)} s`, provider, model, {
        retryable: true,
      });
    }
    const code = errorCodes(err)[0];
    return new LlmUnavailableError(`network error${code ? ` (${code})` : ''}`, provider, model, {
      retryable: true,
    });
  }

  private async httpError(res: Response): Promise<Error> {
    const { provider, model } = this.info;
    const raw = await res.text().catch(() => '');
    let parsed: GoogleErrorBody = {};
    try {
      parsed = JSON.parse(raw) as GoogleErrorBody;
    } catch {
      /* not JSON: fall back to the status line */
    }
    const e = parsed.error;
    const summary = [e?.status, e?.message].filter((x): x is string => typeof x === 'string' && x !== '').join(': ');
    const detail = safeDetail(summary || `HTTP ${res.status}`, [this.apiKey]);

    const fromBody = e?.details?.map((d) => parseRetryDelay(d?.retryDelay)).find((v) => v !== undefined);
    const advertised = parseRetryAfter(res.headers.get('retry-after'), this.now()) ?? fromBody;
    const advertisedInit = advertised !== undefined ? { retryAfterMs: advertised } : {};

    if (res.status === 429) {
      return new LlmRateLimitError(detail, provider, model, { status: 429, ...advertisedInit });
    }
    if (res.status === 408 || res.status >= 500) {
      return new LlmUnavailableError(`HTTP ${res.status}: ${detail}`, provider, model, {
        retryable: true,
        status: res.status,
        ...advertisedInit,
      });
    }
    return new LlmRequestError(
      `gemini request failed (HTTP ${res.status}): ${detail}. ${this.hint(res.status, detail)}`.trim(),
      provider,
      model,
      res.status,
    );
  }

  private hint(status: number, detail: string): string {
    const { model } = this.info;
    if (status === 404) {
      return `Check GEMINI_MODEL ("${model}"): model names rotate, see https://aistudio.google.com/docs/models.`;
    }
    if (status === 401 || status === 403 || /api key|api_key|permission|unauthenticated/i.test(detail)) {
      return `Check GEMINI_API_KEY and that "${model}" is available to your project.`;
    }
    if (/thinking/i.test(detail)) {
      return 'Set GEMINI_THINKING_LEVEL=none for models that do not support thinking.';
    }
    return 'Check the request settings (GEMINI_MODEL, GEMINI_THINKING_LEVEL).';
  }

  // ------------------------------------------------------------ reply

  private async readReply(res: Response, cap: number): Promise<LlmCompletion> {
    const { provider, model } = this.info;
    let json: GeminiResponse;
    try {
      json = (await res.json()) as GeminiResponse;
    } catch {
      throw new LlmRequestError('gemini returned a success status but the body was not JSON', provider, model, res.status);
    }
    if (typeof json !== 'object' || json === null) {
      throw new LlmRequestError('gemini returned an unexpected response body', provider, model, res.status);
    }

    const candidate = json.candidates?.[0];
    const blockReason = json.promptFeedback?.blockReason;
    if (candidate === undefined && blockReason) {
      throw new LlmBlockedError(`gemini blocked the prompt (${safeDetail(blockReason, [this.apiKey], 60)})`, provider, model);
    }

    const finishReason = candidate?.finishReason;
    const usage = json.usageMetadata;
    if (finishReason === 'MAX_TOKENS') {
      const thoughts = usage?.thoughtsTokenCount;
      throw new LlmTruncatedError(
        `gemini stopped at the ${cap}-token output cap before finishing the JSON` +
          `${thoughts !== undefined ? ` (thinking used ${thoughts} tokens)` : ''}. ` +
          `Lower GEMINI_THINKING_LEVEL (now ${this.thinking}) or send a smaller prompt.`,
        provider,
        model,
      );
    }
    if (finishReason !== undefined && BLOCKING_FINISH_REASONS.has(finishReason)) {
      throw new LlmBlockedError(`gemini blocked the reply (${finishReason})`, provider, model);
    }
    if (finishReason !== undefined && finishReason !== 'STOP') {
      throw new LlmRequestError(
        `gemini stopped with an unexpected finish reason: ${safeDetail(finishReason, [this.apiKey], 60)}`,
        provider,
        model,
      );
    }

    const text = (candidate?.content?.parts ?? [])
      .filter((p) => p.thought !== true && typeof p.text === 'string')
      .map((p) => p.text as string)
      .join('');

    return {
      text,
      ...(finishReason !== undefined ? { finishReason } : {}),
      ...(usage
        ? {
            usage: {
              ...(usage.promptTokenCount !== undefined ? { promptTokens: usage.promptTokenCount } : {}),
              ...(usage.candidatesTokenCount !== undefined ? { outputTokens: usage.candidatesTokenCount } : {}),
              ...(usage.thoughtsTokenCount !== undefined ? { thoughtsTokens: usage.thoughtsTokenCount } : {}),
            },
          }
        : {}),
    };
  }
}

/**
 * Google Gemini over plain REST (`generateContent`). No SDK, no new dependency.
 * Configuration problems (missing key, bad model id) throw LlmConfigError immediately.
 */
export class GeminiClient extends EngineClient {
  constructor(opts: GeminiOptions = {}) {
    super(new GeminiProvider(opts), {
      maxTokens: opts.maxTokens ?? MAX_LLM_TOKENS,
      ...(opts.retry ? { retry: opts.retry } : {}),
      ...(opts.sleep ? { sleep: opts.sleep } : {}),
      ...(opts.random ? { random: opts.random } : {}),
      ...(opts.onEvent ? { onEvent: opts.onEvent } : {}),
      ...(opts.repair !== undefined ? { repair: opts.repair } : {}),
    });
  }
}
