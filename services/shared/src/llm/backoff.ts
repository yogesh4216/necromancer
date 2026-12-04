import type { RetryPolicy } from './types.js';

/** Longest wait we will honour when an API advertises one (Retry-After / retryDelay). */
export const MAX_ADVERTISED_WAIT_MS = 60_000;

/**
 * Computed backoff for retry number `attempt` (0-based): min(maxWaitMs, baseMs * 2^attempt).
 * With jitter ("equal jitter") the wait is d/2 + random * d/2, so it never drops below half.
 * `random` must return a value in [0, 1].
 */
export function computeDelayMs(
  attempt: number,
  policy: Pick<RetryPolicy, 'baseMs' | 'maxWaitMs' | 'jitter'>,
  random: () => number,
): number {
  const exp = Math.min(policy.maxWaitMs, policy.baseMs * 2 ** attempt);
  if (!policy.jitter) return exp;
  return Math.floor(exp / 2 + random() * (exp / 2));
}

/**
 * Parse an HTTP `Retry-After` value: delta-seconds ("7", "0.5") or an HTTP date.
 * Returns milliseconds from `nowMs`, never negative, or undefined when unusable.
 */
export function parseRetryAfter(
  value: string | null | undefined,
  nowMs: number,
): number | undefined {
  if (value === null || value === undefined) return undefined;
  const v = value.trim();
  if (v === '') return undefined;
  if (/^\d+(\.\d+)?$/.test(v)) return Math.round(Number.parseFloat(v) * 1000);
  // Only the standard HTTP-date (IMF-fixdate). Date.parse alone is far too lenient:
  // it accepts junk like "-5" as a past date, which would mean "retry immediately".
  if (!/^[A-Za-z]{3}, \d{2} [A-Za-z]{3} \d{4} \d{2}:\d{2}:\d{2} GMT$/.test(v)) return undefined;
  const at = Date.parse(v);
  if (Number.isNaN(at)) return undefined;
  return Math.max(0, at - nowMs);
}

/**
 * Parse a protobuf Duration string as used by Google's `RetryInfo.retryDelay`,
 * for example "30s" or "0.5s". Returns milliseconds or undefined.
 */
export function parseRetryDelay(value: unknown): number | undefined {
  if (typeof value !== 'string') return undefined;
  const m = /^(\d+(?:\.\d+)?)s$/.exec(value.trim());
  if (m === null) return undefined;
  return Math.round(Number.parseFloat(m[1]!) * 1000);
}

/** The wait the engine actually sleeps for an advertised value. */
export function capAdvertisedWait(advertisedMs: number): number {
  return Math.min(Math.max(0, advertisedMs), MAX_ADVERTISED_WAIT_MS);
}
