import type { RitualInfo, SoulReport } from './types';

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

const n = (x: number) => x.toLocaleString('en-US');

/** One line on how a real report was produced: when, how many model calls and tokens, how long. */
export function ritualLine(r: RitualInfo | undefined): string | undefined {
  if (r === undefined) return undefined;
  const tokens = `${n(r.tokens.prompt)} prompt + ${n(r.tokens.output)} output tokens` + (r.tokens.thinking > 0 ? ` + ${n(r.tokens.thinking)} thinking` : '');
  const calls = `${r.modelCalls} model call${r.modelCalls === 1 ? '' : 's'}`;
  const retries = r.rateLimitRetries > 0 ? `, ${r.rateLimitRetries} automatic retr${r.rateLimitRetries === 1 ? 'y' : 'ies'}` : '';
  const secs = `${(r.durationMs / 1000).toFixed(0)} s`;
  if (r.reusedSteps.length === 0) return `Real run on ${r.ranAt.slice(0, 10)}: ${calls}${retries}, ${tokens}, ${secs}.`;
  // A replay re-runs every step but answers the model steps from the run cache: its own time
  // says nothing about the model calls, so the two are stated apart.
  return (
    `Real run on ${r.ranAt.slice(0, 10)} in ${secs}, with the ${r.reusedSteps.join(' and ')} output replayed from the run cache. ` +
    `Making the cached outputs took ${calls}${retries}, ${tokens}.`
  );
}
