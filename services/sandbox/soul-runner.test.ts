import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  buildPropertyDescriptor,
  type PropertyDescriptor,
} from '../shared/src/property-descriptor.js';
import type { BehaviouralSpec } from '../shared/src/spec-schemas.js';
import { runSoul } from './soul-runner.js';

let pkgDir: string;

const fixtureSpec = {
  package: 'fixture-dead-pkg',
  version: '1.2.3',
  entryPoint: 'package/index.js',
  functions: [
    {
      name: 'add',
      purpose: 'adds two integers',
      params: [
        { name: 'a', type: 'integer' as const },
        { name: 'b', type: 'integer' as const },
      ],
      returns: { type: 'integer' as const },
      edgeCases: [],
    },
    {
      name: 'shout',
      purpose: 'uppercases a string',
      params: [{ name: 's', type: 'string' as const }],
      returns: { type: 'string' as const },
      edgeCases: ['empty string'],
    },
    {
      name: 'echoJson',
      purpose: 'echoes a json value',
      params: [{ name: 'v', type: 'object' as const }],
      returns: { type: 'any' as const },
      edgeCases: [],
    },
    {
      name: 'sometimesThrows',
      purpose: 'throws on odd numbers',
      params: [{ name: 'n', type: 'integer' as const }],
      returns: { type: 'integer' as const },
      edgeCases: ['odd input throws'],
    },
    {
      name: 'doesNotExist',
      purpose: 'hallucinated by the model',
      params: [],
      returns: { type: 'any' as const },
      edgeCases: [],
    },
    {
      name: 'bigReturns',
      purpose: 'returns a function value sometimes',
      params: [{ name: 'b', type: 'boolean' as const }],
      returns: { type: 'any' as const },
      edgeCases: [],
    },
  ],
} as unknown as BehaviouralSpec;

beforeAll(async () => {
  pkgDir = await mkdtemp(join(tmpdir(), 'soul-fixture-'));
  await mkdir(join(pkgDir, 'package'), { recursive: true });
  await writeFile(
    join(pkgDir, 'package', 'index.js'),
    [
      'export function add(a, b) { return a + b; }',
      'export function shout(s) { return s.toUpperCase(); }',
      'export function echoJson(v) { return v; }',
      'export function sometimesThrows(n) { if (n % 2 !== 0) throw new Error("odd"); return n; }',
      'export function bigReturns(b) { return b ? () => 42 : 7; }',
      '',
    ].join('\n'),
  );
});

afterAll(async () => {
  await rm(pkgDir, { recursive: true, force: true }).catch(() => {});
});

const loadFromFixture = async (entry: string) =>
  import(pathToFileURL(join(pkgDir, entry)).href);

function smallDescriptor(numRuns = 20): PropertyDescriptor {
  const d = buildPropertyDescriptor(fixtureSpec);
  return { ...d, numRuns };
}

describe('runSoul', () => {
  it('records input/output pairs for every real function', async () => {
    const results = await runSoul(smallDescriptor(), {
      loadModule: loadFromFixture,
      deadline: Date.now() + 30_000,
    });

    const byId = new Map(results.map((r) => [r.propertyId, r]));
    const mod = (await loadFromFixture('package/index.js')) as {
      add: (a: number, b: number) => number;
      shout: (s: string) => string;
    };

    // Oracle: a faithful recorder stores exactly what the real function returns.
    const add = byId.get('prop-0-add')!;
    expect(add.samples).toHaveLength(20);
    for (const s of add.samples) {
      expect(s.input).toHaveLength(2);
      expect(s.output).toBe(mod.add(...(s.input as [number, number])));
    }

    const shout = byId.get('prop-1-shout')!;
    expect(shout.samples).toHaveLength(20);
    for (const s of shout.samples) {
      expect(s.output).toBe(mod.shout(s.input[0] as string));
    }
  });

  it('is deterministic: same descriptor + code → identical inputs', async () => {
    const d = smallDescriptor(30);
    const run1 = await runSoul(d, { loadModule: loadFromFixture, deadline: Date.now() + 30_000 });
    const run2 = await runSoul(d, { loadModule: loadFromFixture, deadline: Date.now() + 30_000 });
    const inputs1 = JSON.stringify(run1.map((r) => [r.propertySeed, r.samples.map((s) => s.input)]));
    const inputs2 = JSON.stringify(run2.map((r) => [r.propertySeed, r.samples.map((s) => s.input)]));
    expect(inputs1).toBe(inputs2);
    // outputs are identical too, proving full snapshot determinism
    expect(JSON.stringify(run1)).toBe(JSON.stringify(run2));
  });

  it('different seeds produce different input sequences', async () => {
    const d = smallDescriptor(30);
    const dPrime = { ...d, properties: d.properties.map((p, i) => ({ ...p, propertySeed: p.propertySeed + 1000 + i })) };
    const run1 = await runSoul(d, { loadModule: loadFromFixture, deadline: Date.now() + 30_000 });
    const run2 = await runSoul(dPrime, { loadModule: loadFromFixture, deadline: Date.now() + 30_000 });
    const seq = (r: typeof run1) => JSON.stringify(r.map((x) => x.samples.map((s) => s.input)));
    expect(seq(run1)).not.toBe(seq(run2));
  });

  it('records thrown errors as values, not crashes', async () => {
    const results = await runSoul(smallDescriptor(20), {
      loadModule: loadFromFixture,
      deadline: Date.now() + 30_000,
    });
    const st = results.find((r) => r.functionName === 'sometimesThrows')!;
    const odd = st.samples.find(
      (s) => typeof s.output === 'object' && s.output !== null && '__thrown' in (s.output as object),
    );
    expect(odd).toBeDefined();
    expect((odd!.output as { __thrown: string }).__thrown).toBe('odd');
  });

  it('reports a missing function as an error, not a crash', async () => {
    const results = await runSoul(smallDescriptor(5), {
      loadModule: loadFromFixture,
      deadline: Date.now() + 30_000,
    });
    const missing = results.find((r) => r.functionName === 'doesNotExist')!;
    expect(missing.samples).toHaveLength(0);
    expect(missing.error).toContain('no exported function');
  });

  it('sanitizes non-JSON outputs instead of failing', async () => {
    const results = await runSoul(smallDescriptor(20), {
      loadModule: loadFromFixture,
      deadline: Date.now() + 30_000,
    });
    const big = results.find((r) => r.functionName === 'bigReturns')!;
    for (const s of big.samples) {
      // boolean true → function value replaced by placeholder; false → 7
      expect(s.output).not.toBeTypeOf('function');
    }
    expect(big.samples.some((s) => s.output === 7)).toBe(true);
    expect(big.samples.some((s) => s.output === '[function]')).toBe(true);
  });

  it('skips properties that start after the deadline', async () => {
    const results = await runSoul(smallDescriptor(5), {
      loadModule: loadFromFixture,
      deadline: Date.now() - 1, // already exceeded
    });
    expect(results.every((r) => r.skipped === true)).toBe(true);
    expect(results.every((r) => r.error === 'deadline exceeded')).toBe(true);
  });

  it('handles object/json parameters', async () => {
    const results = await runSoul(smallDescriptor(10), {
      loadModule: loadFromFixture,
      deadline: Date.now() + 30_000,
    });
    const echo = results.find((r) => r.functionName === 'echoJson')!;
    expect(echo.samples).toHaveLength(10);
    for (const s of echo.samples) {
      expect(s.output).toEqual(s.input[0]);
    }
  });
});

describe('runSoul input generators', () => {
  it('feeds json parameters by their names, so (object, props) line up and pick-like code really runs', async () => {
    await writeFile(
      join(pkgDir, 'package', 'pick.js'),
      'export function pick(object, props) {\n' +
        '  if (object === null || typeof object !== "object") return {};\n' +
        '  const out = {};\n' +
        '  for (const k of [].concat(props)) if (typeof k === "string" && k in object) out[k] = object[k];\n' +
        '  return out;\n' +
        '}\n',
    );
    const spec = {
      package: 'pick-fixture',
      version: '1.0.0',
      entryPoint: 'package/pick.js',
      functions: [
        {
          name: 'pick',
          purpose: 'picks properties',
          params: [
            { name: 'object', type: 'object' },
            { name: 'props', type: 'any' },
          ],
          returns: { type: 'object' },
          edgeCases: [],
        },
      ],
    } as unknown as BehaviouralSpec;
    const [result] = await runSoul(buildPropertyDescriptor(spec), { loadModule: loadFromFixture, deadline: Date.now() + 30_000 });
    const outputs = result!.samples.map((s) => JSON.stringify(s.output));
    expect(outputs).toHaveLength(50);
    // With unnamed (fully random) inputs this was {} for 48 of 50 samples.
    expect(outputs.filter((o) => o !== '{}').length).toBeGreaterThanOrEqual(12);
  });
  it('records the input before the call and the arguments after it, when the call writes into them', async () => {
    await writeFile(
      join(pkgDir, 'package', 'mutate.js'),
      'export function stamp(object) {\n' +
        '  if (object !== null && typeof object === "object" && !Array.isArray(object)) object.stamped = true;\n' +
        '  return 1;\n' +
        '}\n',
    );
    const spec = {
      package: 'mutate-fixture',
      version: '1.0.0',
      entryPoint: 'package/mutate.js',
      functions: [
        { name: 'stamp', purpose: 'stamps', params: [{ name: 'object', type: 'object' }], returns: { type: 'number' }, edgeCases: [] },
      ],
    } as unknown as BehaviouralSpec;
    const [result] = await runSoul(buildPropertyDescriptor(spec), { loadModule: loadFromFixture, deadline: Date.now() + 30_000 });
    const plainObject = (v: unknown) => v !== null && typeof v === 'object' && !Array.isArray(v);
    const mutated = result!.samples.filter((s) => plainObject(s.input[0]));
    expect(mutated.length).toBeGreaterThan(0);
    for (const s of mutated) {
      // Oracle: the recorded input is what was generated; only argsAfter shows the write.
      expect(s.input[0]).not.toHaveProperty('stamped');
      expect(s.argsAfter).toEqual([{ ...(s.input[0] as object), stamped: true }]);
    }
    for (const s of result!.samples.filter((x) => !plainObject(x.input[0]))) expect(s.argsAfter).toBeUndefined();
  });
});
