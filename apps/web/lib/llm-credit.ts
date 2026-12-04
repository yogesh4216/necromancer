import type { SoulReport } from './types';

const label = (i: { provider: string; model: string }) => `${i.provider} / ${i.model}`;

/**
 * The model credit lines on a Soul Report: always the Resurrect step's model, and the
 * Inspect step's model only when it differs. Empty when the report did not record one.
 */
export function llmCredit(llm: SoulReport['llm']): string[] {
  if (llm === undefined) return [];
  const lines = [`Resurrected with ${label(llm.resurrect)}`];
  if (label(llm.inspect) !== label(llm.resurrect)) lines.push(`Inspected with ${label(llm.inspect)}`);
  return lines;
}
