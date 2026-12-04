import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { SOUL_SEED } from '../shared/src/property-descriptor.js';
import { SOUL_KEYS, arbitraryFor, expressionString, pathString, roleOf } from './arbitraries.js';

const sample = <T>(arb: fc.Arbitrary<T>, numRuns = 200, seed = SOUL_SEED): T[] => fc.sample(arb, { numRuns, seed });

describe('soul generators', () => {
  it('every generated expression is valid JavaScript that evaluates without throwing', () => {
    for (const expr of sample(expressionString, 300)) {
      expect(() => new Function(`return (${expr});`)(), expr).not.toThrow();
    }
  });

  it('paths use only the shared keys, joined with dots or index brackets', () => {
    const keys = SOUL_KEYS.join('|');
    const shape = new RegExp(`^(${keys})(\\.(${keys})|\\[\\d+\\])*$`);
    for (const p of sample(pathString)) expect(p).toMatch(shape);
  });

  it('a pick-like function over two json inputs gives varied output, not {} every time', () => {
    // The real failure: with fully random keys, lodash.pick returned {} for 48 of 50 inputs.
    const pick = (obj: unknown, props: unknown): Record<string, unknown> => {
      if (typeof obj !== 'object' || obj === null) return {};
      const wanted = (Array.isArray(props) ? props : [props]).map(String);
      return Object.fromEntries(wanted.filter((k) => k in obj).map((k) => [k, (obj as Record<string, unknown>)[k]]));
    };
    // Named as lodash.pick's spec names them: (object, props).
    const outputs = sample(fc.tuple(arbitraryFor('json', 'object'), arbitraryFor('json', 'props')), 50).map(([o, p]) =>
      JSON.stringify(pick(o, p)),
    );
    expect(outputs.filter((o) => o !== '{}').length).toBeGreaterThanOrEqual(12);
    expect(new Set(outputs).size).toBeGreaterThanOrEqual(12);
  });

  it('reads a parameter role from its name', () => {
    expect(['object', 'obj', 'source', 'target', 'collection'].map(roleOf)).toEqual(Array(5).fill('object'));
    expect(['props', 'paths', 'path', 'keys', 'key', 'propertyNames', 'fields'].map(roleOf)).toEqual(Array(7).fill('keys'));
    expect(['value', 'code', 'n', 'customizer', 'context'].map(roleOf)).toEqual(Array(5).fill('other'));
  });

  it('every role still gets fully random JSON sometimes', () => {
    for (const name of ['object', 'props', 'value']) {
      const values = sample(arbitraryFor('json', name), 200).map((v) => JSON.stringify(v));
      expect(values.some((v) => /[^\w"'.[\]{}:,\s-]/.test(v)), name).toBe(true);
    }
  });

  it('a string parameter sometimes receives an expression an evaluator accepts', () => {
    let evaluated = 0;
    for (const s of sample(arbitraryFor('string'), 50)) {
      try {
        new Function(`return (${String(s)});`)();
        evaluated++;
      } catch {
        // Random strings are expected to fail; that is the other half of the mix.
      }
    }
    expect(evaluated).toBeGreaterThanOrEqual(10);
  });

  it('still produces fully random values too, so odd input is not lost', () => {
    const strings = sample(arbitraryFor('string'), 200).map(String);
    expect(strings.some((s) => !/^[\w.[\]\s()+\-*/%=<&|"',:{}]*$/.test(s))).toBe(true);
  });

  it('is deterministic for a seed, so original and resurrected code see the same inputs', () => {
    for (const kind of ['string', 'json', 'stringArray'] as const) {
      expect(JSON.stringify(sample(arbitraryFor(kind), 50))).toBe(JSON.stringify(sample(arbitraryFor(kind), 50)));
    }
  });
});
