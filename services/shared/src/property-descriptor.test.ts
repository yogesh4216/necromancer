import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  arbitraryKindFor,
  buildPropertyDescriptor,
  PROPERTY_RUNS,
  SOUL_SEED,
  type PropertyDescriptor,
} from './property-descriptor.js';
import {
  arbitraryKindSchema,
} from './property-descriptor.js';
import type { BehaviouralSpec, ParamType } from './spec-schemas.js';

const paramTypes: ParamType[] = [
  'string',
  'number',
  'integer',
  'boolean',
  'string[]',
  'number[]',
  'object',
  'date-string',
  'any',
];

const paramArb = fc.record({
  name: fc.stringMatching(/^[a-z][a-zA-Z0-9]{0,10}$/),
  type: fc.constantFrom(...paramTypes),
});

const functionArb = fc.record({
  name: fc.stringMatching(/^[a-z][a-zA-Z0-9]{0,15}$/),
  purpose: fc.lorem({ maxCount: 12 }),
  params: fc.array(paramArb, { maxLength: 4 }),
  returns: fc.constantFrom(...paramTypes),
  edgeCases: fc.array(fc.lorem({ maxCount: 6 }), { maxLength: 3 }),
});

const specArb = fc
  .record({
    package: fc.stringMatching(/^[a-z-]{1,20}$/),
    version: fc.stringMatching(/^\d+\.\d+\.\d+$/),
    entryPoint: fc.constant('package/index.js'),
    functions: fc.uniqueArray(functionArb, { minLength: 1, maxLength: 10, selector: (f) => f.name }),
  })
  .map((s) => ({
  ...s,
  functions: s.functions.map((f) => ({ ...f, returns: { type: f.returns } })),
}) as unknown as BehaviouralSpec);

describe('arbitraryKindFor', () => {
  it('maps every LLM param type to its expected runner kind', () => {
    const expected: Record<ParamType, ReturnType<typeof arbitraryKindFor>> = {
      string: 'string',
      number: 'number',
      integer: 'integer',
      boolean: 'boolean',
      'string[]': 'stringArray',
      'number[]': 'numberArray',
      object: 'json',
      'date-string': 'dateString',
      any: 'json',
    };
    for (const t of paramTypes) {
      expect(arbitraryKindFor(t)).toBe(expected[t]);
    }
  });
  it('maps object/any to json and date-string to dateString', () => {
    expect(arbitraryKindFor('object')).toBe('json');
    expect(arbitraryKindFor('any')).toBe('json');
    expect(arbitraryKindFor('date-string')).toBe('dateString');
  });
});

describe('buildPropertyDescriptor (property-based)', () => {
  it('produces one property per spec function, with valid kinds and unique seeds', () => {
    fc.assert(
      fc.property(specArb, (spec) => {
        const d = buildPropertyDescriptor(spec);
        expect(d.seed).toBe(SOUL_SEED);
        expect(d.numRuns).toBe(PROPERTY_RUNS);
        expect(d.properties).toHaveLength(spec.functions.length);

        const seeds = new Set<number>();
        for (const [i, p] of d.properties.entries()) {
          const fn = spec.functions[i]!;
          expect(p.functionName).toBe(fn.name);
          expect(p.params).toHaveLength(fn.params.length);
          for (const [j, param] of p.params.entries()) {
            expect(param.name).toBe(fn.params[j]!.name);
            expect(() => arbitraryKindSchema.parse(param.kind)).not.toThrow();
          }
          // deterministic: seed is the global seed offset by the function index
          expect(p.propertySeed).toBe(SOUL_SEED + i);
          seeds.add(p.propertySeed);
        }
        expect(seeds.size).toBe(d.properties.length);
      }),
    );
  });

  it('is a pure, deterministic transform: same spec in, same descriptor out', () => {
    fc.assert(
      fc.property(specArb, (spec) => {
        expect(buildPropertyDescriptor(spec)).toEqual(buildPropertyDescriptor(spec));
      }),
    );
  });

  it('is stable across reshuffled edge cases only when function order changes', () => {
    const spec = {
      package: 'pkg',
      version: '1.0.0',
      entryPoint: 'package/index.js',
      functions: [
        {
          name: 'a',
          purpose: 'x',
          params: [{ name: 's', type: 'string' as const }],
          returns: { type: 'string' as const },
          edgeCases: [],
        },
        {
          name: 'b',
          purpose: 'y',
          params: [{ name: 'n', type: 'integer' as const }],
          returns: { type: 'integer' as const },
          edgeCases: [],
        },
      ],
    } as unknown as BehaviouralSpec;
    const d: PropertyDescriptor = buildPropertyDescriptor(spec);
    expect(d.properties.map((p) => p.id)).toEqual([
      'prop-0-a',
      'prop-1-b',
    ]);
    expect(d.properties[0]!.params[0]).toEqual({ name: 's', kind: 'string' });
    expect(d.properties[1]!.params[0]).toEqual({ name: 'n', kind: 'integer' });
  });
});
