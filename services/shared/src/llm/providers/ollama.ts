import { EngineClient, type EngineOptions } from '../engine.js';
import { errorCodes, isTimeoutError } from '../net.js';
import { safeDetail } from '../redact.js';
import {
  LlmConfigError,
  LlmRequestError,
  LlmTruncatedError,
  LlmUnavailableError,
  MAX_LLM_TOKENS,
  type LlmCompletion,
  type LlmInfo,
  type LlmProvider,
  type RetryPolicy,
} from '../types.js';

/** Low-priority local backup provider. */
export const DEFAULT_OLLAMA_MODEL = 'gemma4:latest';
export const DEFAULT_OLLAMA_BASE_URL = 'http://localhost:11434';
export const DEFAULT_OLLAMA_NUM_CTX = 32_768;
export const DEFAULT_OLLAMA_TIMEOUT_MS = 300_000;

export interface OllamaOptions {
  baseUrl?: string | undefined;
  model?: string | undefined;
  /** Context window sent as options.num_ctx. */
  numCtx?: number | undefined;
  timeoutMs?: number | undefined;
  fetchFn?: typeof fetch;
  retry?: Partial<RetryPolicy>;
  maxTokens?: number;
  sleep?: EngineOptions['sleep'];
  random?: EngineOptions['random'];
  onEvent?: EngineOptions['onEvent'];
  repair?: EngineOptions['repair'];
}

/** The /api/chat request body this client sends. */
export interface OllamaChatRequest {
  model: string;
  stream: false;
  format: 'json';
  messages: { role: 'system' | 'user'; content: string }[];
  options: { num_predict: number; num_ctx: number };
}

interface OllamaChatResponse {
  message?: { content?: unknown };
  done_reason?: string;
  prompt_eval_count?: number;
  eval_count?: number;
}

const MODEL_NAME = /^[A-Za-z0-9._:/@-]{1,120}$/;
/** Failures that mean "nothing is listening": retrying only wastes time. */
const NOT_LISTENING = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN']);

class OllamaProvider implements LlmProvider {
  readonly info: LlmInfo;
  readonly retry: RetryPolicy = { retries: 2, baseMs: 1000, maxWaitMs: 10_000, jitter: false };

  private readonly baseUrl: string;
  private readonly numCtx: number;
  private readonly timeoutMs: number;
  private readonly fetchFn: typeof fetch;

  constructor(opts: OllamaOptions) {
    const model = (opts.model ?? '').trim() || DEFAULT_OLLAMA_MODEL;
    if (!MODEL_NAME.test(model)) {
      throw new LlmConfigError('OLLAMA_MODEL contains characters that are not valid in a model name.', 'ollama', model.slice(0, 40));
    }
    const base = (opts.baseUrl ?? '').trim() || DEFAULT_OLLAMA_BASE_URL;
    let url: URL;
    try {
      url = new URL(base);
    } catch {
      throw new LlmConfigError(`OLLAMA_BASE_URL is not a valid URL (expected something like ${DEFAULT_OLLAMA_BASE_URL}).`, 'ollama', model);
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      throw new LlmConfigError('OLLAMA_BASE_URL must start with http:// or https://.', 'ollama', model);
    }
    const numCtx = opts.numCtx ?? DEFAULT_OLLAMA_NUM_CTX;
    if (!Number.isInteger(numCtx) || numCtx < 1024 || numCtx > 4_000_000) {
      throw new LlmConfigError('OLLAMA_NUM_CTX must be a whole number between 1024 and 4000000.', 'ollama', model);
    }
    this.info = { provider: 'ollama', model };
    this.baseUrl = base.replace(/\/+$/, '');
    this.numCtx = numCtx;
    this.timeoutMs = opts.timeoutMs ?? DEFAULT_OLLAMA_TIMEOUT_MS;
    this.fetchFn = opts.fetchFn ?? fetch;
  }

  async complete(req: { system: string; user: string; maxTokens: number }): Promise<LlmCompletion> {
    const { provider, model } = this.info;

    // Ollama silently truncates a prompt that does not fit num_ctx, so the model would answer
    // from half the package. Refuse instead. chars/3 deliberately over-estimates tokens.
    const estimated = Math.ceil((req.system.length + req.user.length) / 3);
    if (estimated + req.maxTokens > this.numCtx) {
      throw new LlmConfigError(
        `The prompt is about ${estimated} tokens, plus ${req.maxTokens} reserved for the reply = ${
          estimated + req.maxTokens
        }, which does not fit OLLAMA_NUM_CTX=${this.numCtx}. Ollama would silently cut the prompt. ` +
          'Raise OLLAMA_NUM_CTX (needs more memory), use a smaller package, or switch provider (LLM_PROVIDER=gemini).',
        provider,
        model,
      );
    }

    const body: OllamaChatRequest = {
      model,
      stream: false,
      format: 'json',
      messages: [
        ...(req.system ? [{ role: 'system' as const, content: req.system }] : []),
        { role: 'user' as const, content: req.user },
      ],
      options: { num_predict: req.maxTokens, num_ctx: this.numCtx },
    };

    let res: Response;
    try {
      res = await this.fetchFn(`${this.baseUrl}/api/chat`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (err) {
      throw this.networkError(err);
    }

    if (!res.ok) throw await this.httpError(res);

    let json: OllamaChatResponse;
    try {
      json = (await res.json()) as OllamaChatResponse;
    } catch {
      throw new LlmRequestError('ollama returned a success status but the body was not JSON', provider, model, res.status);
    }
    if (json.done_reason === 'length') {
      throw new LlmTruncatedError(
        `ollama stopped at the ${req.maxTokens}-token output cap before finishing the JSON. Use a smaller package or a model that is more concise.`,
        provider,
        model,
      );
    }
    const text = typeof json.message?.content === 'string' ? json.message.content : '';
    return {
      text,
      ...(json.done_reason !== undefined ? { finishReason: json.done_reason } : {}),
      usage: {
        ...(json.prompt_eval_count !== undefined ? { promptTokens: json.prompt_eval_count } : {}),
        ...(json.eval_count !== undefined ? { outputTokens: json.eval_count } : {}),
      },
    };
  }

  private networkError(err: unknown): LlmUnavailableError {
    const { provider, model } = this.info;
    if (isTimeoutError(err)) {
      return new LlmUnavailableError(
        `ollama did not answer within ${Math.round(this.timeoutMs / 1000)} s. Local models can be slow: raise OLLAMA_TIMEOUT_MS or use a smaller model.`,
        provider,
        model,
        { retryable: false },
      );
    }
    const codes = errorCodes(err);
    if (codes.some((c) => NOT_LISTENING.has(c))) {
      return new LlmUnavailableError(
        `Ollama is not reachable at ${this.baseUrl}. Start it with \`ollama serve\` (or check OLLAMA_BASE_URL).`,
        provider,
        model,
        { retryable: false },
      );
    }
    return new LlmUnavailableError(`network error${codes[0] ? ` (${codes[0]})` : ''}`, provider, model, { retryable: true });
  }

  private async httpError(res: Response): Promise<Error> {
    const { provider, model } = this.info;
    const raw = await res.text().catch(() => '');
    let message = '';
    try {
      const parsed = JSON.parse(raw) as { error?: unknown };
      if (typeof parsed.error === 'string') message = parsed.error;
    } catch {
      /* not JSON */
    }
    const detail = safeDetail(message || `HTTP ${res.status}`);
    if (res.status === 404) {
      return new LlmRequestError(`Ollama model "${model}" was not found (${detail}). Run: ollama pull ${model}`, provider, model, 404);
    }
    if (res.status >= 500 || res.status === 408) {
      return new LlmUnavailableError(`HTTP ${res.status}: ${detail}`, provider, model, { retryable: true, status: res.status });
    }
    return new LlmRequestError(`ollama request failed (HTTP ${res.status}): ${detail}`, provider, model, res.status);
  }
}

/** Local Ollama (`/api/chat`). Needs no key. A low-priority backup provider. */
export class OllamaClient extends EngineClient {
  constructor(opts: OllamaOptions = {}) {
    super(new OllamaProvider(opts), {
      maxTokens: opts.maxTokens ?? MAX_LLM_TOKENS,
      ...(opts.retry ? { retry: opts.retry } : {}),
      ...(opts.sleep ? { sleep: opts.sleep } : {}),
      ...(opts.random ? { random: opts.random } : {}),
      ...(opts.onEvent ? { onEvent: opts.onEvent } : {}),
      ...(opts.repair !== undefined ? { repair: opts.repair } : {}),
    });
  }
}
