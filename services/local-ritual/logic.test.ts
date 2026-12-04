import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { graveyardReportSchema } from '../shared/src/graveyard-report.js';
import { OllamaClient, type LlmEvent } from '../shared/src/llm/index.js';
import type { NpmClient } from '../shared/src/npm-client.js';
import type { OsvClient } from '../shared/src/osv-client.js';
import type { BehaviouralSpec } from '../shared/src/spec-schemas.js';
import { createTarball } from '../shared/src/tar.js';
import { runInChildSandbox } from './child-sandbox.js';
import { localJobId, reportFileName, RitualStepError, runLocalRitual, type RunCache } from './logic.js';

/** A tiny abandoned CommonJS package: module.exports = function. */
const ORIGINAL_JS = "'use strict';\nmodule.exports = function shout(s) {\n  return new Buffer(String(s)).toString().toUpperCase();\n};\n";

const spec: BehaviouralSpec = {
  package: 'shout-dead',
  version: '1.0.0',
  entryPoint: 'package/index.js',
  summary: 'upper-cases a string',
  functions: [
    {
      name: 'shout',
      purpose: 'upper-case',
      params: [{ name: 's', type: 'string' }],
      returns: { type: 'string' },
      edgeCases: ['non-string input is stringified'],
    },
  ],
};

const resurrection = (body: string) => ({
  files: [
    { path: 'package/package.json', content: JSON.stringify({ name: 'shout-dead', version: '2.0.0', type: 'module', exports: './index.js' }) },
    { path: 'package/index.js', content: `export default function shout(s) {\n  ${body}\n}\n` },
  ],
  removedApis: ['new Buffer()'],
  dependencyChanges: [],
  notes: 'ESM, Buffer constructor removed',
});

function fakeNpm(): NpmClient {
  return {
    getMetadata: async (name) => ({
      name,
      'dist-tags': { latest: '1.0.0' },
      versions: { '1.0.0': { version: '1.0.0', dist: { tarball: 'https://registry.example/shout-dead-1.0.0.tgz', unpackedSize: 300 } } },
      time: { '1.0.0': '2015-06-01T00:00:00.000Z' },
    }),
    downloadTarball: async () =>
      createTarball([
        { relativePath: 'package/package.json', content: Buffer.from(JSON.stringify({ name: 'shout-dead', version: '1.0.0', main: 'index.js' })) },
        { relativePath: 'package/index.js', content: Buffer.from(ORIGINAL_JS) },
        { relativePath: 'package/README.md', content: Buffer.from('# shout') },
      ]),
  };
}
const fakeOsv: OsvClient = { getVulnerabilities: async () => [{ id: 'GHSA-test-0001', summary: 'uses deprecated Buffer()' }] };

function memoryCache(): RunCache & { files: Map<string, unknown> } {
  const files = new Map<string, unknown>();
  return {
    files,
    read: async (runId, name) => files.get(`${runId}/${name}`),
    write: async (runId, name, value) => void files.set(`${runId}/${name}`, JSON.parse(JSON.stringify(value))),
  };
}

/** A real OllamaClient (so events and token counts flow as in production) over a scripted fetch. */
function scriptedLlm(replies: unknown[]) {
  const prompts: string[] = [];
  const createLlm = async (onEvent: (e: LlmEvent) => void) =>
    new OllamaClient({
      model: 'test-model',
      repair: false,
      onEvent,
      fetchFn: (async (_u: string | URL | Request, init?: RequestInit) => {
        prompts.push(String(init?.body));
        const reply = replies.shift();
        return new Response(
          JSON.stringify({ message: { content: JSON.stringify(reply) }, done_reason: 'stop', prompt_eval_count: 100, eval_count: 20 }),
          { status: 200 },
        );
      }) as typeof fetch,
    });
  return { createLlm, prompts };
}

let workRoot: string;
beforeAll(async () => {
  workRoot = await mkdtemp(join(tmpdir(), 'necro-ritual-'));
});
afterAll(async () => {
  await rm(workRoot, { recursive: true, force: true });
});

const sandbox = (req: Parameters<typeof runInChildSandbox>[0]) => runInChildSandbox(req, { workRoot });

describe('runLocalRitual', () => {
  it('runs every step with at most 2 model calls and writes a valid, verified report', async () => {
    const llm = scriptedLlm([spec, resurrection('return String(s).toUpperCase();')]);
    const cache = memoryCache();
    const steps: string[] = [];
    const { report, stepMs } = await runLocalRitual(
      'shout-dead',
      { npm: fakeNpm(), osv: fakeOsv, createLlm: llm.createLlm, sandbox, cache },
      { onStep: (s) => void steps.push(s) },
    );

    expect(steps).toEqual(['exhume', 'inspect', 'bind-soul', 'resurrect', 'verify-soul', 'report']);
    expect(llm.prompts).toHaveLength(2);
    // Inspect saw the code, not the README.
    expect(llm.prompts[0]).toContain('module.exports = function shout');
    expect(llm.prompts[0]).not.toContain('# shout');

    expect(graveyardReportSchema.parse(report)).toEqual(report);
    expect(report.status).toBe('RESURRECTED');
    expect(report.badgeStatus).toBe('verified');
    expect(report.synthetic).toBe(false);
    expect(report.metrics.propertiesTotal).toBe(1);
    expect(report.metrics.propertiesPassed).toBe(1);
    expect(report.properties[0]).toMatchObject({ functionName: 'shout', status: 'passed', samples: 50 });
    expect(report.deprecatedApis).toEqual(['new Buffer()']);
    expect(report.vulnerabilities).toEqual([{ id: 'GHSA-test-0001', summary: 'uses deprecated Buffer()' }]);
    expect(report.diff.find((f) => f.path === 'package/index.js')?.lines.some((l) => l.op === 'removed')).toBe(true);
    expect(report.llm).toEqual({
      inspect: { provider: 'ollama', model: 'test-model' },
      resurrect: { provider: 'ollama', model: 'test-model' },
    });
    expect(report.ritual).toMatchObject({ runner: 'local', modelCalls: 2, rateLimitRetries: 0, tokens: { prompt: 200, output: 40, thinking: 0 }, reusedSteps: [] });
    expect(report.jobId).toBe(localJobId('shout-dead'));
    expect(report.badgeSvgRef).toBe('/demo-badges/shout-dead.svg');
    expect(Object.values(stepMs).every((ms) => ms >= 0)).toBe(true);

    // Evidence and the two LLM outputs are cached per package@version.
    for (const name of ['inspect.json', 'resurrect.json', 'spec.json', 'descriptor.json', 'original-snapshot.json', 'resurrected-snapshot.json', 'verification.json']) {
      expect(cache.files.has(`shout-dead@1.0.0/${name}`), name).toBe(true);
    }
  }, 30_000);

  it('a re-run makes no model calls, same verdict, and reports the calls that made the cached outputs', async () => {
    const first = scriptedLlm([spec, resurrection('return String(s).toUpperCase();')]);
    const cache = memoryCache();
    const deps = { npm: fakeNpm(), osv: fakeOsv, sandbox, cache };
    await runLocalRitual('shout-dead', { ...deps, createLlm: first.createLlm });

    const second = scriptedLlm([]);
    const { report } = await runLocalRitual('shout-dead', { ...deps, createLlm: second.createLlm });
    expect(second.prompts).toHaveLength(0);
    expect(report.status).toBe('RESURRECTED');
    // Not 0: the report is about the outputs it shows, and those took 2 recorded calls.
    expect(report.ritual).toMatchObject({ modelCalls: 2, tokens: { prompt: 200, output: 40, thinking: 0 }, reusedSteps: ['inspect', 'resurrect'] });
    expect(cache.files.get('shout-dead@1.0.0/inspect.json')).toMatchObject({ calls: { modelCalls: 1, tokens: { prompt: 100, output: 20 } } });
    expect(report.llm?.resurrect).toEqual({ provider: 'ollama', model: 'test-model' });

    const fresh = scriptedLlm([spec, resurrection('return String(s).toUpperCase();')]);
    await runLocalRitual('shout-dead', { ...deps, createLlm: fresh.createLlm }, { reuse: false });
    expect(fresh.prompts).toHaveLength(2);
  }, 30_000);

  it('a cached output that does not say what produced it is not reused', async () => {
    const cache = memoryCache();
    const deps = { npm: fakeNpm(), osv: fakeOsv, sandbox, cache };
    await runLocalRitual('shout-dead', { ...deps, createLlm: scriptedLlm([spec, resurrection('return String(s).toUpperCase();')]).createLlm });
    const entry = cache.files.get('shout-dead@1.0.0/inspect.json') as Record<string, unknown>;
    cache.files.set('shout-dead@1.0.0/inspect.json', { llm: entry['llm'], output: entry['output'] });

    const again = scriptedLlm([spec]);
    const { report } = await runLocalRitual('shout-dead', { ...deps, createLlm: again.createLlm });
    expect(again.prompts).toHaveLength(1);
    expect(report.ritual).toMatchObject({ modelCalls: 2, reusedSteps: ['resurrect'] });
  }, 30_000);

  it('reports a corrupted soul with the diverging input when the rewrite changes behaviour', async () => {
    const llm = scriptedLlm([spec, resurrection('return String(s).toLowerCase();')]);
    const { report } = await runLocalRitual('shout-dead', {
      npm: fakeNpm(),
      osv: fakeOsv,
      createLlm: llm.createLlm,
      sandbox,
      cache: memoryCache(),
    });
    expect(report.status).toBe('SOUL_CORRUPTED');
    expect(report.badgeStatus).toBe('corrupted');
    expect(report.properties[0]!.status).toBe('failed');
    const d = report.properties[0]!.divergence!;
    expect(d.originalOutput).toBe(String(d.input[0]).toUpperCase());
    expect(d.resurrectedOutput).toBe(String(d.input[0]).toLowerCase());
    expect(report.divergences.length).toBeGreaterThan(0);
  }, 30_000);

  it('an invalid model reply fails the step after exactly one call, keeping nothing half-done', async () => {
    const llm = scriptedLlm([{ not: 'a spec' }]);
    const cache = memoryCache();
    const err = await runLocalRitual('shout-dead', { npm: fakeNpm(), osv: fakeOsv, createLlm: llm.createLlm, sandbox, cache }).catch(
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(RitualStepError);
    expect((err as RitualStepError).step).toBe('inspect');
    expect((err as Error).message).toMatch(/^inspect failed: ollama output failed validation/);
    expect(llm.prompts).toHaveLength(1);
    expect(cache.files.has('shout-dead@1.0.0/inspect.json')).toBe(false);
  });

  it('a resurrection that breaks on import fails verify-soul loudly but keeps the cached spec', async () => {
    const llm = scriptedLlm([spec, resurrection('return s; } syntax error {')]);
    const cache = memoryCache();
    const err = await runLocalRitual('shout-dead', { npm: fakeNpm(), osv: fakeOsv, createLlm: llm.createLlm, sandbox, cache }).catch(
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(RitualStepError);
    expect((err as RitualStepError).step).toBe('verify-soul');
    expect(cache.files.has('shout-dead@1.0.0/inspect.json')).toBe(true);
    expect(cache.files.has('shout-dead@1.0.0/resurrect.json')).toBe(true);
  }, 30_000);
});

describe('file names', () => {
  it('scoped and dotted names map to safe ids and the existing report file names', () => {
    expect(localJobId('@scope/pkg')).toBe('local-_scope_pkg');
    expect(localJobId('lodash.pick')).toBe('local-lodash_pick');
    expect(reportFileName('lodash.pick')).toBe('lodash.pick.json');
    expect(reportFileName('@scope/pkg')).toBe('__scope__pkg.json');
  });
});
