import { safeDetail } from './redact.js';
import { BedrockClient, createDefaultInvokeModel, DEFAULT_BEDROCK_MODEL_ID, type InvokeModelFn } from './providers/bedrock.js';
import { GeminiClient } from './providers/gemini.js';
import { OllamaClient } from './providers/ollama.js';
import { LlmConfigError, PROVIDER_NAMES, type LlmClient, type LlmEvent, type ProviderName } from './types.js';

export type Env = Record<string, string | undefined>;

export interface CreateLlmClientOptions {
  /** Defaults to process.env. Tests pass their own so they never touch the real one. */
  env?: Env;
  fetchFn?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
  now?: () => number;
  /** Defaults to a console logger (provider, model, status, waits; never bodies or keys). */
  onEvent?: (event: LlmEvent) => void;
  /** One repair retry on invalid JSON (default true). */
  repair?: boolean;
  /** Bedrock only: inject instead of loading the AWS SDK. */
  invokeModel?: InvokeModelFn;
}

/** LLM_PROVIDER, normalised. Unset or blank means bedrock (the production default). */
export function resolveProvider(env: Env): ProviderName {
  const given = (env.LLM_PROVIDER ?? '').trim();
  const raw = given.toLowerCase();
  if (raw === '') return 'bedrock';
  if ((PROVIDER_NAMES as readonly string[]).includes(raw)) return raw as ProviderName;
  // Redact the value as given: lower-casing first would hide a pasted key from the key pattern.
  throw new LlmConfigError(
    `LLM_PROVIDER must be one of: ${PROVIDER_NAMES.join(', ')} (got "${safeDetail(given, [], 30)}").`,
  );
}

/** Logs the events worth seeing while a script waits on a rate limit. No bodies, no keys. */
export function consoleEventLogger(event: LlmEvent): void {
  if (event.type === 'attempt') return;
  console.info(JSON.stringify({ msg: 'llm', ...event }));
}

function intFromEnv(env: Env, name: string): number | undefined {
  const raw = env[name]?.trim();
  if (raw === undefined || raw === '') return undefined;
  if (!/^\d+$/.test(raw)) throw new LlmConfigError(`${name} must be a whole number.`);
  return Number(raw);
}

/**
 * Build the LlmClient chosen by LLM_PROVIDER (default: bedrock).
 * Async because the Bedrock SDK is loaded lazily, and only for that provider.
 */
export async function createLlmClient(options: CreateLlmClientOptions = {}): Promise<LlmClient> {
  const env = options.env ?? process.env;
  const provider = resolveProvider(env);
  const common = {
    onEvent: options.onEvent ?? consoleEventLogger,
    ...(options.sleep ? { sleep: options.sleep } : {}),
    ...(options.random ? { random: options.random } : {}),
    ...(options.repair !== undefined ? { repair: options.repair } : {}),
  };
  const net = {
    ...common,
    ...(options.fetchFn ? { fetchFn: options.fetchFn } : {}),
  };

  switch (provider) {
    case 'gemini':
      return new GeminiClient({
        apiKey: env.GEMINI_API_KEY,
        model: env.GEMINI_MODEL,
        thinkingLevel: env.GEMINI_THINKING_LEVEL,
        baseUrl: env.GEMINI_BASE_URL,
        ...net,
        ...(options.now ? { now: options.now } : {}),
      });

    case 'ollama':
      return new OllamaClient({
        baseUrl: env.OLLAMA_BASE_URL,
        model: env.OLLAMA_MODEL,
        numCtx: intFromEnv(env, 'OLLAMA_NUM_CTX'),
        timeoutMs: intFromEnv(env, 'OLLAMA_TIMEOUT_MS'),
        ...net,
      });

    case 'bedrock': {
      const modelId = env.BEDROCK_MODEL_ID?.trim() || DEFAULT_BEDROCK_MODEL_ID;
      const invokeModel = options.invokeModel ?? (await createDefaultInvokeModel(env.AWS_REGION, modelId));
      return new BedrockClient({ invokeModel, modelId, ...common });
    }
  }
}
