import fc from 'fast-check';
import {
  type PropertyDescriptor,
  type ArbitraryKind,
} from '../shared/src/property-descriptor.js';
import {
  type SoulResult,
  type SoulSample,
  sanitizeValue,
} from '../shared/src/soul-snapshot.js';

export type ModuleLoader = (entryPoint: string) => Promise<unknown>;

export interface RunSoulOptions {
  loadModule: ModuleLoader;
  /** Epoch ms; properties not started before this are skipped. */
  deadline: number;
}

function arbitraryFor(kind: ArbitraryKind): fc.Arbitrary<unknown> {
  switch (kind) {
    case 'string':
      return fc.string({ maxLength: 64 });
    case 'integer':
      return fc.integer({ min: -1000, max: 1000 });
    case 'number':
      return fc.double({ min: -1000, max: 1000, noDefaultInfinity: true, noNaN: true });
    case 'boolean':
      return fc.boolean();
    case 'stringArray':
      return fc.array(fc.string({ maxLength: 16 }), { maxLength: 5 });
    case 'numberArray':
      return fc.array(fc.integer({ min: -100, max: 100 }), { maxLength: 5 });
    case 'dateString':
      return fc
        .date({ min: new Date('2000-01-01'), max: new Date('2030-01-01') })
        .map((d) => d.toISOString().slice(0, 10));
    case 'json':
      return fc.jsonValue({ maxDepth: 3 });
  }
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
    let arbs: fc.Arbitrary<unknown>[] = property.params.map((p) => arbitraryFor(p.kind));
    if (arbs.length === 0) arbs = [fc.constant(null)];

    try {
      // Property body always succeeds; its purpose is to record pairs.
      fc.assert(
        fc.property(arbs[0]!, ...arbs.slice(1), (...args: unknown[]) => {
          if (property.params.length === 0) args = [];
          let output: unknown;
          try {
            output = (fn as (...a: unknown[]) => unknown)(...args);
          } catch (err) {
            output = { __thrown: err instanceof Error ? err.message : String(err) };
          }
          samples.push({
            input: sanitizeValue(args) as unknown[],
            output: sanitizeValue(output),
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
