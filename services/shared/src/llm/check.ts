import { z } from 'zod';
import { LlmError, LlmRateLimitError, type LlmClient, type LlmEvent, type LlmInfo, type LlmUsage } from './types.js';

/** The tiny request `npm run llm:check` sends: proves the key, model and JSON mode work. */
export const CHECK_SCHEMA = z.object({ ok: z.literal(true) });
export const CHECK_PROMPT = {
  system: 'You are a health check. Reply with JSON only.',
  user: 'Reply with exactly this JSON object and nothing else: {"ok": true}',
};
/** Small cap: the answer is 11 characters, but thinking models need some room. */
export const CHECK_MAX_TOKENS = 512;

export interface CheckResult {
  info: LlmInfo;
  latencyMs: number;
  calls: number;
  finishReason?: string;
  usage?: LlmUsage;
}

/**
 * Make one tiny JSON call and report what happened. `create` receives the event sink so
 * the result can include the finish reason and token usage the provider reported.
 */
export async function runLlmCheck(
  create: (onEvent: (e: LlmEvent) => void) => Promise<LlmClient>,
  now: () => number = Date.now,
): Promise<CheckResult> {
  let calls = 0;
  let last: Extract<LlmEvent, { type: 'response' }> | undefined;
  const client = await create((e) => {
    if (e.type === 'attempt') calls++;
    if (e.type === 'response') last = e;
  });
  const started = now();
  await client.completeJson(CHECK_SCHEMA, CHECK_PROMPT, { maxTokens: CHECK_MAX_TOKENS });
  return {
    info: client.info,
    latencyMs: now() - started,
    calls,
    ...(last?.finishReason !== undefined ? { finishReason: last.finishReason } : {}),
    ...(last?.usage !== undefined ? { usage: last.usage } : {}),
  };
}

export function formatCheck(r: CheckResult): string {
  const lines = [
    `provider: ${r.info.provider}`,
    `model:    ${r.info.model}`,
    `latency:  ${r.latencyMs} ms (${r.calls} model call${r.calls === 1 ? '' : 's'})`,
  ];
  if (r.finishReason !== undefined) lines.push(`finish:   ${r.finishReason}`);
  if (r.usage !== undefined) {
    const u = r.usage;
    lines.push(
      `tokens:   prompt ${u.promptTokens ?? '?'}, output ${u.outputTokens ?? '?'}` +
        (u.thoughtsTokens !== undefined ? `, thinking ${u.thoughtsTokens}` : ''),
    );
  }
  return lines.join('\n');
}

/** 0 ok; 2 rate limited / no quota; 1 anything else (config, key, model name, network). */
export function exitCodeFor(err: unknown): 1 | 2 {
  return err instanceof LlmRateLimitError ? 2 : 1;
}

/** One line for the terminal. LlmError messages are already redacted by the providers. */
export function describeFailure(err: unknown): string {
  if (err instanceof LlmError) return `${err.name}: ${err.message}`;
  if (err instanceof Error) return `${err.name}: ${err.message}`;
  return String(err);
}
