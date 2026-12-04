import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  MAX_ADVERTISED_WAIT_MS,
  capAdvertisedWait,
  computeDelayMs,
  parseRetryAfter,
  parseRetryDelay,
} from './backoff.js';

const policy = { baseMs: 2000, maxWaitMs: 60_000, jitter: true };

describe('computeDelayMs', () => {
  it('doubles from the base and stops at the cap (no jitter)', () => {
    const p = { ...policy, jitter: false };
    const waits = [0, 1, 2, 3, 4, 5, 6].map((n) => computeDelayMs(n, p, () => 0.5));
    expect(waits).toEqual([2000, 4000, 8000, 16000, 32000, 60000, 60000]);
  });

  it('equal jitter: random=1 gives the full delay, random=0 gives half', () => {
    expect(computeDelayMs(2, policy, () => 1)).toBe(8000);
    expect(computeDelayMs(2, policy, () => 0)).toBe(4000);
  });

  it('is zero when the base is zero (used by fast tests)', () => {
    expect(computeDelayMs(3, { baseMs: 0, maxWaitMs: 10, jitter: true }, () => 0.7)).toBe(0);
  });

  it('property: never exceeds the cap, never below half the capped value, non-decreasing without jitter', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 12 }),
        fc.integer({ min: 0, max: 5000 }),
        fc.integer({ min: 1, max: 120_000 }),
        fc.double({ min: 0, max: 1, noNaN: true }),
        (attempt, baseMs, maxWaitMs, r) => {
          const d = computeDelayMs(attempt, { baseMs, maxWaitMs, jitter: true }, () => r);
          const exp = Math.min(maxWaitMs, baseMs * 2 ** attempt);
          expect(d).toBeLessThanOrEqual(exp);
          expect(d).toBeGreaterThanOrEqual(Math.floor(exp / 2));
          const noJ = { baseMs, maxWaitMs, jitter: false };
          expect(computeDelayMs(attempt + 1, noJ, () => r)).toBeGreaterThanOrEqual(
            computeDelayMs(attempt, noJ, () => r),
          );
        },
      ),
    );
  });
});

describe('parseRetryAfter', () => {
  const now = Date.parse('2026-12-04T10:00:00Z');

  it('reads delta-seconds, including fractions', () => {
    expect(parseRetryAfter('7', now)).toBe(7000);
    expect(parseRetryAfter(' 0.5 ', now)).toBe(500);
  });

  it('reads an HTTP date relative to now, and never goes negative for past dates', () => {
    expect(parseRetryAfter('Fri, 04 Dec 2026 10:00:30 GMT', now)).toBe(30_000);
    expect(parseRetryAfter('Fri, 04 Dec 2026 09:00:00 GMT', now)).toBe(0);
  });

  it('returns undefined for missing or unusable values', () => {
    for (const v of [undefined, null, '', '   ', 'soon', '-5', '1e3', 'soon 1', '2026-12-04']) {
      expect(parseRetryAfter(v, now)).toBeUndefined();
    }
  });

  it('property: result is undefined or a non-negative finite number', () => {
    fc.assert(
      fc.property(fc.string(), (s) => {
        const r = parseRetryAfter(s, now);
        expect(r === undefined || (Number.isFinite(r) && r >= 0)).toBe(true);
      }),
    );
  });
});

describe('parseRetryDelay (Google RetryInfo)', () => {
  it('reads protobuf duration strings', () => {
    expect(parseRetryDelay('30s')).toBe(30_000);
    expect(parseRetryDelay('0.5s')).toBe(500);
    expect(parseRetryDelay('1.250s')).toBe(1250);
  });
  it('rejects other shapes', () => {
    for (const v of ['30', '30m', '-3s', 30, null, undefined, {}, 's']) {
      expect(parseRetryDelay(v)).toBeUndefined();
    }
  });
});

describe('capAdvertisedWait', () => {
  it('caps at 60 s and clamps negatives', () => {
    expect(MAX_ADVERTISED_WAIT_MS).toBe(60_000);
    expect(capAdvertisedWait(7000)).toBe(7000);
    expect(capAdvertisedWait(3_600_000)).toBe(60_000);
    expect(capAdvertisedWait(-1)).toBe(0);
  });
});
