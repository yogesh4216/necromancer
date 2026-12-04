import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { canonicalJson, compareSouls } from './soul-diff.js';
import type { SoulSnapshot } from './soul-snapshot.js';

function snapshot(results: SoulSnapshot['results']): SoulSnapshot {
  return {
    jobId: 'job-1',
    phase: 'original',
    seed: 424242,
    numRuns: 10,
    results,
    finishedAt: '2026-01-01T00:00:00.000Z',
    durationMs: 10,
  };
}

const valueArb = fc.jsonValue({ maxDepth: 3 });

const sampleArb = fc.tuple(fc.array(valueArb, { maxLength: 4 }), valueArb).map(([input, output]) => ({ input, output }));

const resultArb: fc.Arbitrary<SoulSnapshot['results'][number]> = fc
  .tuple(fc.integer({ min: 0, max: 10 }), fc.stringMatching(/^[a-z]{1,8}$/))
  .map(([seed, name]) => ({
    propertyId: `prop-${seed}-${name}`,
    functionName: name,
    propertySeed: 424242 + seed,
    samples: [] as { input: unknown[]; output: unknown }[],
  }));

function buildSnapshotArb() {
  return fc
    .uniqueArray(resultArb, { minLength: 1, maxLength: 5, selector: (r) => r.propertyId })
    .chain((base) =>
      fc.array(sampleArb, { minLength: 1, maxLength: 6 }).map((samples) =>
        snapshot(
          base.map((b, i) => ({
            ...b,
            samples: samples.map((s, j) => ({ input: s.input, output: [i, j] })),
          })),
        ),
      ),
    );
}

describe('compareSouls (property-based)', () => {
  it('identical snapshots (original phase aside) verify with zero divergences', () => {
    fc.assert(
      fc.property(buildSnapshotArb(), (snap) => {
        const comparison = compareSouls(snap, { ...snap, phase: 'resurrected' });
        expect(comparison.verified).toBe(true);
        expect(comparison.divergences).toHaveLength(0);
        expect(comparison.propertiesPassed).toBe(snap.results.length);
      }),
    );
  });

  it('mutating exactly one sample output yields exactly one divergence', () => {
    fc.assert(
      fc.property(buildSnapshotArb(), fc.nat(1e9), (snap, noise) => {
        const res = { ...snap, phase: 'resurrected' as const };
        const first = res.results[0]!;
        const lastSample = first.samples.length - 1;
        // Sentinel that cannot appear in the [i, j] integer-array outputs
        // used by buildSnapshotArb, so the mutation is always distinguishable.
        const mutatedOutput = { __sentinel: true, _noise: noise };
        const mutated = {
          ...res,
          results: res.results.map((r, i) =>
            i === 0
              ? {
                  ...r,
                  samples: r.samples.map((s, j) =>
                    j === lastSample
                      ? { ...s, output: mutatedOutput }
                      : s,
                  ),
                }
              : r,
          ),
        };
        const comparison = compareSouls(snap, mutated);
        expect(comparison.verified).toBe(false);
        expect(comparison.divergences).toHaveLength(1);
        expect(comparison.divergences[0]!.kind).toBe('output');
        expect(comparison.divergences[0]!.propertyId).toBe(first.propertyId);
        expect(comparison.propertiesFailed).toBe(1);
      }),
    );
  });
});

describe('compareSouls (unit)', () => {
  it('key order does not matter for output equality', () => {
    const a = snapshot([
      { propertyId: 'p1', functionName: 'f', propertySeed: 1, samples: [{ input: [], output: { a: 1, b: [2] } }] },
    ]);
    const b = { ...a, phase: 'resurrected' as const, results: [{ ...a.results[0]!, samples: [{ input: [], output: { b: [2], a: 1 } }] }] };
    expect(compareSouls(a, b).verified).toBe(true);
  });

  it('a dropped property fails verification', () => {
    const a = snapshot([
      { propertyId: 'p1', functionName: 'f', propertySeed: 1, samples: [{ input: [1], output: 1 }] },
      { propertyId: 'p2', functionName: 'g', propertySeed: 2, samples: [{ input: [2], output: 2 }] },
    ]);
    const b = { ...a, phase: 'resurrected' as const, results: [a.results[0]!] };
    const c = compareSouls(a, b);
    expect(c.verified).toBe(false);
    expect(c.divergences[0]!.kind).toBe('missing-property');
  });

  it('an errored resurrected property is a divergence', () => {
    const a = snapshot([
      { propertyId: 'p1', functionName: 'f', propertySeed: 1, samples: [{ input: [], output: 1 }] },
    ]);
    const b = { ...a, phase: 'resurrected' as const, results: [{ ...a.results[0]!, samples: [], error: 'entry has no exported function named "f"' }] };
    const c = compareSouls(a, b);
    expect(c.verified).toBe(false);
    expect(c.divergences[0]!.kind).toBe('errored-property');
  });

  it('seed mismatch is detected', () => {
    const a = snapshot([
      { propertyId: 'p1', functionName: 'f', propertySeed: 100, samples: [{ input: [], output: 1 }] },
    ]);
    const b = { ...a, phase: 'resurrected' as const, results: [{ ...a.results[0]!, propertySeed: 200, samples: [{ input: [], output: 1 }] }] };
    expect(compareSouls(a, b).divergences[0]!.kind).toBe('seed-mismatch');
  });

  it('an empty original snapshot never verifies', () => {
    const a = snapshot([]);
    const b = { ...a, phase: 'resurrected' as const };
    expect(compareSouls(a, b).verified).toBe(false);
  });
});

describe('compareSouls (arguments written by the call)', () => {
  const one = (sample: SoulSnapshot['results'][number]['samples'][number]) =>
    snapshot([{ propertyId: 'prop-0-set', functionName: 'set', propertySeed: 424242, samples: [sample] }]);

  it('same return value but different writes into the arguments is a divergence, not input drift', () => {
    const input = [{}, 'a', 1];
    const original = one({ input, output: { a: 1 }, argsAfter: [{ a: 1 }, 'a', 1] });
    const immutable = one({ input, output: { a: 1 } }); // returns a copy, leaves the argument alone
    const result = compareSouls(original, { ...immutable, phase: 'resurrected' });
    expect(result.verified).toBe(false);
    expect(result.divergences).toEqual([
      expect.objectContaining({ kind: 'output', input, originalOutput: [{ a: 1 }, 'a', 1], resurrectedOutput: input }),
    ]);
  });

  it('identical writes verify', () => {
    const s = { input: [{}, 'a', 1], output: { a: 1 }, argsAfter: [{ a: 1 }, 'a', 1] };
    expect(compareSouls(one(s), { ...one(s), phase: 'resurrected' }).verified).toBe(true);
  });
});

describe('canonicalJson', () => {
  it('sorts keys deeply', () => {
    expect(canonicalJson({ b: 1, a: { d: [1, { z: 1, y: 2 }], c: 2 } })).toBe(
      canonicalJson({ a: { c: 2, d: [1, { y: 2, z: 1 }] }, b: 1 }),
    );
  });
});
