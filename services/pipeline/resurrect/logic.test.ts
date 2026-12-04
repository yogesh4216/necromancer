import { describe, expect, it, vi } from 'vitest';
import {
  createTarball,
  extractPackageTarball,
  type BehaviouralSpec,
} from '../../shared/src/index.js';
import { resurrectionOutputSchema, type ResurrectionOutput } from '../../shared/src/report-schema.js';
import { resurrect } from './logic.js';

const spec = {
  package: 'dead-pkg',
  version: '2.0.0',
  entryPoint: 'package/index.js',
  functions: [
    {
      name: 'add',
      purpose: 'adds',
      params: [
        { name: 'a', type: 'integer' as const },
        { name: 'b', type: 'integer' as const },
      ],
      returns: { type: 'integer' as const },
      edgeCases: [],
    },
  ],
} as unknown as BehaviouralSpec;

const llmOutput: ResurrectionOutput = resurrectionOutputSchema.parse({
  files: [
    {
      path: 'package/index.js',
      content: 'export function add(a, b) { return a + b; }',
      language: 'js',
    },
    {
      path: 'package/package.json',
      content: '{"name":"dead-pkg","version":"2.0.0","type":"module","main":"index.js"}',
    },
  ],
  removedApis: ['new Buffer()', 'url.parse()'],
  dependencyChanges: [
    { name: 'lodash.template', action: 'remove', reason: 'RCE vuln', vulnIds: ['GHSA-abc'] },
    { name: 'ms', action: 'upgrade', version: '^2.1.3', reason: 'ReDoS', vulnIds: ['GHSA-def'] },
    { name: 'left-pad', action: 'add', reason: 'needed', vulnIds: [] },
  ],
  notes: 'modernized',
});

function makeDeps() {
  const storedFiles: { path: string; content: string }[] = [];
  const stored = { tarball: null as Buffer | null, diff: null as unknown };
  const prompts: { user: string }[] = [];
  const deps = {
    llm: {
      info: { provider: 'gemini', model: 'gemini-test-model' },
      completeJson: vi.fn(async (_schema: unknown, prompt: { user: string }) => {
        prompts.push(prompt);
        return llmOutput;
      }),
    } as unknown as Parameters<typeof resurrect>[1]['llm'],
    putResurrectedFile: vi.fn(async (jobId: string, path: string, content: string) => {
      storedFiles.push({ path, content });
    }),
    putTarball: vi.fn(async (_jobId: string, tarball: Buffer) => {
      stored.tarball = tarball;
      return 'jobs/job-1/resurrected/package.tgz';
    }),
    putDiff: vi.fn(async (_jobId: string, diffJson: unknown) => {
      stored.diff = diffJson;
      return 'jobs/job-1/diff.json';
    }),
  };
  return { deps, storedFiles, stored, prompts };
}

describe('resurrect', () => {
  it('stores the modernized files, diff and a real round-trippable tarball', async () => {
    const { deps, storedFiles, stored } = makeDeps();
    const result = await resurrect(
      {
        jobId: 'job-1',
        packageName: 'dead-pkg',
        version: '2.0.0',
        spec,
        vulns: [{ id: 'GHSA-abc', summary: 'RCE' }],
        originalFiles: [
          { path: 'package/index.js', content: 'function add(a,b){return a+b} module.exports={add}' },
          { path: 'package/package.json', content: '{"name":"dead-pkg","dependencies":{"lodash.template":"4.0.0","ms":"0.7.0"}}' },
        ],
      },
      deps,
    );

    expect(storedFiles.map((f) => f.path).sort()).toEqual(['package/index.js', 'package/package.json']);
    expect(result.removedApis).toEqual(['new Buffer()', 'url.parse()']);
    // Claims are checked against the original package.json and the advisories OSV listed:
    // GHSA-def was not listed for this package, so the ms upgrade stays but credits nothing.
    expect(result.dependencyChanges.map((c) => [c.name, c.vulnIds])).toEqual([
      ['lodash.template', ['GHSA-abc']],
      ['ms', []],
      ['left-pad', []],
    ]);
    expect(result.rejectedDependencyChanges.map((r) => r.change.vulnIds)).toEqual([['GHSA-def']]);
    expect(result.resurrectedTarballKey).toBe('jobs/job-1/resurrected/package.tgz');
    expect(result.diffKey).toBe('jobs/job-1/diff.json');
    // The Soul Report records which provider and model wrote the new code (R11).
    expect(result.llm).toEqual({ provider: 'gemini', model: 'gemini-test-model' });

    // The diff records the change vs the original
    const diff = stored.diff as { files: { path: string; added: number; removed: number }[] };
    expect(diff.files[0]!.added).toBeGreaterThan(0);

    // The tarball is a real gzipped tar containing the files
    expect(stored.tarball).not.toBeNull();
    const extracted = await extractPackageTarball(stored.tarball!);
    const paths = extracted.map((f) => f.relativePath).sort();
    expect(paths).toContain('package/index.js');
    expect(paths).toContain('package/package.json');
  });

  it('does not credit a CVE to a dependency the package never had', async () => {
    const { deps } = makeDeps();
    const result = await resurrect(
      {
        jobId: 'job-1',
        packageName: 'dead-pkg',
        version: '2.0.0',
        spec,
        vulns: [{ id: 'GHSA-abc', summary: 'RCE' }],
        originalFiles: [{ path: 'package/package.json', content: '{"name":"dead-pkg","version":"2.0.0"}' }],
      },
      deps,
    );
    expect(result.dependencyChanges.map((c) => c.name)).toEqual(['left-pad']);
    expect(result.rejectedDependencyChanges.map((r) => r.reason)).toEqual([
      'lodash.template is not a dependency of the original package, so it cannot be removed',
      'ms is not a dependency of the original package, so it cannot be upgraded',
    ]);
  });

  it('fails loudly when the original package.json is not JSON', async () => {
    const { deps } = makeDeps();
    await expect(
      resurrect(
        { jobId: 'job-1', packageName: 'dead-pkg', version: '2.0.0', spec, vulns: [], originalFiles: [{ path: 'package/package.json', content: '{nope' }] },
        deps,
      ),
    ).rejects.toThrow(/original package.json is not valid JSON/);
  });

  it('diffs a file against the original even when the model drops the "package/" prefix', async () => {
    const { deps, stored } = makeDeps();
    deps.llm = {
      info: { provider: 'gemini', model: 'm' },
      completeJson: async () =>
        resurrectionOutputSchema.parse({
          files: [{ path: 'index.js', content: 'line one\nline two changed' }],
        }),
    } as unknown as typeof deps.llm;
    await resurrect(
      {
        jobId: 'job-1',
        packageName: 'dead-pkg',
        version: '2.0.0',
        spec,
        vulns: [],
        originalFiles: [{ path: 'package/index.js', content: 'line one\nline two' }],
      },
      deps,
    );
    const diff = stored.diff as { files: { path: string; added: number; removed: number }[] };
    expect(diff.files).toEqual([{ path: 'index.js', added: 1, removed: 1 }]);
  });

  it('sends source, spec and vulnerabilities to the LLM', async () => {
    const { deps, prompts } = makeDeps();
    await resurrect(
      {
        jobId: 'job-1',
        packageName: 'dead-pkg',
        version: '2.0.0',
        spec,
        vulns: [{ id: 'CVE-2020-1', summary: 'bad' }],
        originalFiles: [{ path: 'package/index.js', content: 'original()' }],
      },
      deps,
    );
    const user = prompts[0]!.user;
    expect(user).toContain('CVE-2020-1');
    expect(user).toContain('bad');
    expect(user).toContain('original()');
    expect(user).toContain('add');
  });

  it('propagates LLM validation failures without storing anything', async () => {
    const deps = {
      llm: {
        info: { provider: 'bedrock', model: 'm' },
        completeJson: vi.fn(async () => {
          throw new Error('Bedrock output failed validation: files: required');
        }),
      } as unknown as Parameters<typeof resurrect>[1]['llm'],
      putResurrectedFile: vi.fn(),
      putTarball: vi.fn(),
      putDiff: vi.fn(),
    };
    await expect(
      resurrect(
        {
          jobId: 'job-1',
          packageName: 'p',
          version: '1.0.0',
          spec,
          vulns: [],
          originalFiles: [],
        },
        deps,
      ),
    ).rejects.toThrow('failed validation');
    expect(deps.putResurrectedFile).not.toHaveBeenCalled();
  });

  it('produces tarballs the shared createTarball/extract pair agrees on', async () => {
    const tar = await createTarball([
      { relativePath: 'package/index.js', content: Buffer.from('export const x = 1;\n') },
      { relativePath: 'package/lib/a.js', content: Buffer.from('export const y = 2;\n') },
    ]);
    const files = await extractPackageTarball(tar);
    expect(files.map((f) => f.relativePath).sort()).toEqual([
      'package/index.js',
      'package/lib/a.js',
    ]);
    expect(files[0]!.content.toString()).toContain('x = 1');
  });
});
