import fc from 'fast-check';
import type { PropertyDescriptor } from '../shared/src/property-descriptor.js';
import { arbitraryFor } from './arbitraries.js';
import {
  type SoulResult,
  type SoulSample,
  sanitizeValue,
} from '../shared/src/soul-snapshot.js';
import { canonicalJson } from '../shared/src/soul-diff.js';

export type ModuleLoader = (entryPoint: string) => Promise<unknown>;

export interface RunSoulOptions {
  loadModule: ModuleLoader;
  /** Epoch ms; properties not started before this are skipped. */
  deadline: number;
}

/**
 * Run every property in the descriptor against a loaded module and record
 * input/output pairs. Deterministic by construction: each property uses its
 * recorded propertySeed, so the resurrected code sees identical inputs.
 *
 * A property that throws is recorded with an error, not fatal. Properties
 * that cannot start before the deadline are marked skipped.
 */
export async function runSoul(
  descriptor: PropertyDescriptor,
  opts: RunSoulOptions,
): Promise<SoulResult[]> {
  const startedAt = Date.now();
  const mod = (await opts.loadModule(descriptor.entryPoint)) as Record<string, unknown>;
  const results: SoulResult[] = [];

  for (const property of descriptor.properties) {
    if (Date.now() >= opts.deadline) {
      results.push({
        propertyId: property.id,
        functionName: property.functionName,
        propertySeed: property.propertySeed,
        samples: [],
        skipped: true,
        error: 'deadline exceeded',
      });
      continue;
    }

    const fn = mod[property.functionName];
    if (typeof fn !== 'function') {
      results.push({
        propertyId: property.id,
        functionName: property.functionName,
        propertySeed: property.propertySeed,
        samples: [],
        error: `entry has no exported function named "${property.functionName}"`,
        skipped: false,
      });
      continue;
    }

    const samples: SoulSample[] = [];
    let arbs: fc.Arbitrary<unknown>[] = property.params.map((p) => arbitraryFor(p.kind, p.name));
    if (arbs.length === 0) arbs = [fc.constant(null)];

    try {
      // Property body always succeeds; its purpose is to record pairs.
      fc.assert(
        fc.property(arbs[0]!, ...arbs.slice(1), (...args: unknown[]) => {
          if (property.params.length === 0) args = [];
          // Record the input before the call: a function may write into its arguments.
          const input = sanitizeValue(args) as unknown[];
          let output: unknown;
          try {
            output = (fn as (...a: unknown[]) => unknown)(...args);
          } catch (err) {
            output = { __thrown: err instanceof Error ? err.message : String(err) };
          }
          const after = sanitizeValue(args) as unknown[];
          samples.push({
            input,
            output: sanitizeValue(output),
            ...(canonicalJson(after) !== canonicalJson(input) ? { argsAfter: after } : {}),
          });
          return true;
        }),
        { numRuns: descriptor.numRuns, seed: property.propertySeed, endOnFailure: false },
      );
    } catch (err) {
      // The property itself never fails; this is a harness-level error.
      results.push({
        propertyId: property.id,
        functionName: property.functionName,
        propertySeed: property.propertySeed,
        samples,
        error: err instanceof Error ? err.message : String(err),
        skipped: false,
      });
      continue;
    }

    if (Date.now() - startedAt > 30 * 60 * 1000) {
      // Defensive: never spin forever (should be unreachable with numRuns cap).
      results.push({
        propertyId: property.id,
        functionName: property.functionName,
        propertySeed: property.propertySeed,
        samples,
        error: 'time budget exceeded',
        skipped: false,
      });
      continue;
    }

    results.push({
      propertyId: property.id,
      functionName: property.functionName,
      propertySeed: property.propertySeed,
      samples,
      skipped: false,
    });
  }

  return results;
}
