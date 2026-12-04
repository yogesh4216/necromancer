import fc from 'fast-check';
import type { ArbitraryKind } from '../shared/src/property-descriptor.js';

/**
 * Input generators for the soul. Pure random values rarely touch the behaviour a
 * package exists for: a random key almost never names a property of a random object,
 * and a random string is almost never an expression. So `string` and `json` mix
 * fully random values with a share drawn from a small shared vocabulary (keys `a`,
 * `b`, `c`, `0`, `1`; paths like `a.b` and `a[0]`; small expressions like `3 * 4`).
 * Then `pick(obj, 'a')`, `set(obj, 'a.b', v)` and `safeEval('1 + 2')` really run.
 *
 * Original and resurrected code still see identical inputs: both run these
 * generators with the same recorded seed.
 */

/** Keys shared by generated objects, paths and key lists, so they line up. */
export const SOUL_KEYS = ['a', 'b', 'c', '0', '1'] as const;

const key = fc.constantFrom(...SOUL_KEYS);

/** `a`, `a.b`, `b[0].c`: the path syntaxes deep-get/set style packages accept. */
export const pathString: fc.Arbitrary<string> = fc
  .array(fc.tuple(key, fc.boolean()), { minLength: 1, maxLength: 3 })
  .map((parts) =>
    parts
      .map(([k, bracket], i) => (i > 0 && bracket && /^\d+$/.test(k) ? `[${k}]` : i > 0 ? `.${k}` : k))
      .join(''),
  );

/** Small, valid JavaScript expressions over literals: what an evaluator is for. */
export const expressionString: fc.Arbitrary<string> = fc.letrec<{ expr: string }>((tie) => ({
  expr: fc.oneof(
    { depthSize: 'small', withCrossShrink: true },
    fc.integer({ min: 0, max: 20 }).map(String),
    fc.constantFrom('true', 'false', 'null', '"abc"', '[1, 2, 3]', '({ a: 1 })'),
    fc
      .tuple(tie('expr'), fc.constantFrom('+', '-', '*', '/', '%', '===', '<', '&&', '||'), tie('expr'))
      .map(([l, op, r]) => `${l} ${op} ${r}`),
    tie('expr').map((e) => `(${e})`),
    fc.constantFrom('"abc".length', '[1, 2, 3].length', 'Math.max(1, 2)', '({ a: 1 }).a'),
  ),
})).expr;

const leaf: fc.Arbitrary<unknown> = fc.oneof(
  fc.integer({ min: -10, max: 10 }),
  fc.boolean(),
  fc.constant(null),
  fc.constantFrom('', 'x', 'hello'),
  key,
  pathString,
);

/** JSON values whose object keys come from SOUL_KEYS. */
const vocabularyJson: fc.Arbitrary<unknown> = fc.letrec<{ value: unknown }>((tie) => ({
  value: fc.oneof(
    { depthSize: 'small', withCrossShrink: true },
    leaf,
    fc.array(tie('value'), { maxLength: 3 }),
    fc.array(key, { maxLength: 3 }),
    fc.dictionary(key, tie('value'), { maxKeys: 4 }),
  ),
})).value;

/** What a parameter's name says it holds: an object to work on, or names of parts of one. */
export type ParamRole = 'object' | 'keys' | 'other';

const OBJECT_NAMES = /^(obj|object|source|src|target|collection|data|input|from|to)$/i;
const KEY_NAMES = /(^|[a-z])(props?|keys?|paths?|fields?|names?|propert(y|ies)|selectors?)$/i;

export function roleOf(paramName: string): ParamRole {
  if (OBJECT_NAMES.test(paramName)) return 'object';
  if (KEY_NAMES.test(paramName)) return 'keys';
  return 'other';
}

const objectJson = fc.dictionary(key, vocabularyJson, { minKeys: 2, maxKeys: 4 });
const keysJson = fc.oneof(
  { weight: 2, arbitrary: fc.array(key, { minLength: 1, maxLength: 3 }) },
  { weight: 1, arbitrary: key },
  { weight: 1, arbitrary: pathString },
);

/**
 * A parameter's name shifts the weights (an `object` parameter mostly gets objects,
 * a `props` or `path` parameter mostly keys and paths), so the two line up often
 * enough to exercise the code. Every role keeps a share of other shapes and of fully
 * random JSON.
 */
function jsonFor(role: ParamRole): fc.Arbitrary<unknown> {
  const w = role === 'object' ? [6, 1] : role === 'keys' ? [1, 6] : [3, 3];
  return fc.oneof(
    { weight: w[0]!, arbitrary: objectJson },
    { weight: w[1]!, arbitrary: keysJson },
    { weight: 1, arbitrary: vocabularyJson },
    { weight: 1, arbitrary: fc.jsonValue({ maxDepth: 3 }) },
  );
}

/** The generator for a parameter of this kind; `paramName` only tunes json weights. */
export function arbitraryFor(kind: ArbitraryKind, paramName = ''): fc.Arbitrary<unknown> {
  switch (kind) {
    case 'string':
      return fc.oneof(
        { weight: 2, arbitrary: fc.string({ maxLength: 64 }) },
        { weight: 1, arbitrary: pathString },
        { weight: 1, arbitrary: expressionString },
      );
    case 'integer':
      return fc.integer({ min: -1000, max: 1000 });
    case 'number':
      return fc.double({ min: -1000, max: 1000, noDefaultInfinity: true, noNaN: true });
    case 'boolean':
      return fc.boolean();
    case 'stringArray':
      return fc.oneof(fc.array(fc.string({ maxLength: 16 }), { maxLength: 5 }), fc.array(key, { maxLength: 3 }));
    case 'numberArray':
      return fc.array(fc.integer({ min: -100, max: 100 }), { maxLength: 5 });
    case 'dateString':
      return fc
        .date({ min: new Date('2000-01-01'), max: new Date('2030-01-01') })
        .map((d) => d.toISOString().slice(0, 10));
    case 'json':
      return jsonFor(roleOf(paramName));
  }
}
