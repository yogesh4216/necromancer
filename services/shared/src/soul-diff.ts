import type { SoulSnapshot } from './soul-snapshot.js';

export interface SoulDivergence {
  propertyId: string;
  functionName: string;
  kind: 'output' | 'input-sequence' | 'seed-mismatch' | 'missing-property' | 'errored-property';
  input?: unknown[];
  originalOutput?: unknown;
  resurrectedOutput?: unknown;
  detail?: string;
}

export interface SoulComparison {
  propertiesTotal: number;
  propertiesPassed: number;
  propertiesFailed: number;
  divergences: SoulDivergence[];
  verified: boolean;
}

/** Canonical JSON: key-sorted so structural equality is string equality. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortKeys(value));
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      out[key] = sortKeys((value as Record<string, unknown>)[key]);
    }
    return out;
  }
  return value;
}

/**
 * Pure differential comparison of two soul snapshots.
 * `verified` is true iff every property matched on seeds, input sequences,
 * outputs and the arguments' state after each call, with no
 * errored/missing/skipped resurrected properties.
 */
export function compareSouls(
  original: SoulSnapshot,
  resurrected: SoulSnapshot,
): SoulComparison {
  const divergences: SoulDivergence[] = [];
  const resByProperty = new Map(resurrected.results.map((r) => [r.propertyId, r]));

  const erroredOrSkipped = (r: typeof resurrected.results[number]) =>
    r.error !== undefined || r.skipped === true;

  for (const orig of original.results) {
    const res = resByProperty.get(orig.propertyId);
    if (res === undefined) {
      divergences.push({
        propertyId: orig.propertyId,
        functionName: orig.functionName,
        kind: 'missing-property',
        detail: 'resurrected snapshot lacks this property',
      });
      continue;
    }
    if (res.propertySeed !== orig.propertySeed) {
      divergences.push({
        propertyId: orig.propertyId,
        functionName: orig.functionName,
        kind: 'seed-mismatch',
        detail: `seed ${orig.propertySeed} vs ${res.propertySeed}`,
      });
      continue;
    }

    if (erroredOrSkipped(res)) {
      divergences.push({
        propertyId: orig.propertyId,
        functionName: orig.functionName,
        kind: 'errored-property',
        detail: res.error ?? 'skipped',
      });
      continue;
    }

    const len = Math.max(orig.samples.length, res.samples.length);
    for (let i = 0; i < len; i++) {
      const o = orig.samples[i];
      const r = res.samples[i];
      if (o === undefined || r === undefined) {
        divergences.push({
          propertyId: orig.propertyId,
          functionName: orig.functionName,
          kind: 'input-sequence',
          detail: `sample count ${orig.samples.length} vs ${res.samples.length}`,
        });
        break;
      }
      if (canonicalJson(o.input) !== canonicalJson(r.input)) {
        divergences.push({
          propertyId: orig.propertyId,
          functionName: orig.functionName,
          kind: 'input-sequence',
          input: r.input,
          detail: `input at sample ${i} differs — descriptor drift`,
        });
        break;
      }
      if (canonicalJson(o.output) !== canonicalJson(r.output)) {
        divergences.push({
          propertyId: orig.propertyId,
          functionName: orig.functionName,
          kind: 'output',
          input: r.input,
          originalOutput: o.output,
          resurrectedOutput: r.output,
        });
        continue;
      }
      // Same return value, but the call left its arguments in a different state.
      const oAfter = o.argsAfter ?? o.input;
      const rAfter = r.argsAfter ?? r.input;
      if (canonicalJson(oAfter) !== canonicalJson(rAfter)) {
        divergences.push({
          propertyId: orig.propertyId,
          functionName: orig.functionName,
          kind: 'output',
          input: r.input,
          originalOutput: oAfter,
          resurrectedOutput: rAfter,
          detail: 'The call left its arguments different (shown: the arguments after the call):',
        });
      }
    }
  }

  const failedIds = new Set(divergences.map((d) => d.propertyId));
  const propertiesTotal = original.results.length;
  const propertiesPassed = propertiesTotal - failedIds.size;

  return {
    propertiesTotal,
    propertiesPassed,
    propertiesFailed: failedIds.size,
    divergences,
    verified:
      propertiesTotal > 0 &&
      divergences.length === 0 &&
      resurrected.results.length === propertiesTotal,
  };
}
