import { describe, expect, it } from 'vitest';
import { llmCredit } from './llm-credit';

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
