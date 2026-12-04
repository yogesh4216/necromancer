import { describe, expect, it } from 'vitest';
import { llmCredit, ritualLine } from './llm-credit';

describe('llmCredit', () => {
  it('names the provider and model that resurrected the package', () => {
    const gemini = { provider: 'gemini' as const, model: 'gemini-3.8-flash' };
    expect(llmCredit({ inspect: gemini, resurrect: gemini })).toEqual(['Resurrected with gemini / gemini-3.8-flash']);
  });

  it('adds the Inspect model only when it differs', () => {
    expect(
      llmCredit({
        inspect: { provider: 'ollama', model: 'gemma4:latest' },
        resurrect: { provider: 'gemini', model: 'gemini-3.8-flash' },
      }),
    ).toEqual(['Resurrected with gemini / gemini-3.8-flash', 'Inspected with ollama / gemma4:latest']);
    expect(
      llmCredit({
        inspect: { provider: 'gemini', model: 'gemini-3.5-flash-lite' },
        resurrect: { provider: 'gemini', model: 'gemini-3.8-flash' },
      }),
    ).toHaveLength(2);
  });

  it('shows nothing for a report that did not record its model', () => {
    expect(llmCredit(undefined)).toEqual([]);
  });
});

describe('ritualLine', () => {
  const base = {
    runner: 'local' as const,
    ranAt: '2026-12-04T04:14:45.102Z',
    durationMs: 450_812,
    modelCalls: 2,
    rateLimitRetries: 5,
    tokens: { prompt: 9865, output: 1806, thinking: 0 },
    reusedSteps: [] as ('inspect' | 'resurrect')[],
  };

  it('states the date, calls, retries, tokens and time of the real run', () => {
    expect(ritualLine(base)).toBe('Real run on 2026-12-04: 2 model calls, 5 automatic retries, 9,865 prompt + 1,806 output tokens, 451 s.');
  });

  it('states a replay\'s own time apart from what the cached model outputs cost, and leaves out zero retries', () => {
    expect(ritualLine({ ...base, durationMs: 900, rateLimitRetries: 0, reusedSteps: ['inspect', 'resurrect'] })).toBe(
      'Real run on 2026-12-04 in 1 s, with the inspect and resurrect output replayed from the run cache. ' +
        'Making the cached outputs took 2 model calls, 9,865 prompt + 1,806 output tokens.',
    );
  });

  it('is absent for reports without run information', () => {
    expect(ritualLine(undefined)).toBeUndefined();
  });
});
