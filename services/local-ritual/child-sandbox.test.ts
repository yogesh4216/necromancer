import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildPropertyDescriptor, type PropertyDescriptor } from '../shared/src/property-descriptor.js';
import type { BehaviouralSpec } from '../shared/src/spec-schemas.js';
import { createTarball } from '../shared/src/tar.js';
import {
  NPM_INSTALL_ARGS,
  SandboxFailedError,
  SandboxTimeoutError,
  childArgs,
  npmInstallEnv,
  permissionFlag,
  runInChildSandbox,
} from './child-sandbox.js';

/** A tarball with package/package.json and package/index.js. */
async function pkg(indexJs: string, pkgJson: Record<string, unknown> = { name: 'fixture', version: '1.0.0', main: 'index.js' }) {
  return createTarball([
    { relativePath: 'package/package.json', content: Buffer.from(JSON.stringify(pkgJson)) },
    { relativePath: 'package/index.js', content: Buffer.from(indexJs) },
  ]);
}

function descriptorFor(functions: { name: string; params: { name: string; type: 'string' | 'integer' }[] }[]): PropertyDescriptor {
  const spec: BehaviouralSpec = {
    package: 'fixture',
    version: '1.0.0',
    entryPoint: 'package/index.js',
    summary: 'fixture',
    functions: functions.map((f) => ({ name: f.name, purpose: 'test', params: f.params, returns: { type: 'string' }, edgeCases: [] })),
  };
  return { ...buildPropertyDescriptor(spec), numRuns: 5 };
}

let workRoot: string;
let outsideFile: string;
const SECRET = ['test', 'secret', 'value', 'that', 'must', 'not', 'leak'].join('-');

beforeAll(async () => {
  workRoot = await mkdtemp(join(tmpdir(), 'necro-test-'));
  outsideFile = join(workRoot, 'outside.env');
  await writeFile(outsideFile, `GEMINI_API_KEY=${SECRET}\n`);
});
afterAll(async () => {
  await rm(workRoot, { recursive: true, force: true });
});

describe('runInChildSandbox', () => {
  it('runs a CommonJS single-function package and records deterministic samples', async () => {
    const tarball = await pkg('module.exports = function (s) { return String(s).toUpperCase(); };');
    const descriptor = descriptorFor([{ name: 'shout', params: [{ name: 's', type: 'string' }] }]);
    const run = () => runInChildSandbox({ jobId: 'job-ok', phase: 'original', tarball, descriptor }, { workRoot });
    const [a, b] = [await run(), await run()];
    const result = a.results[0]!;
    expect(result.error).toBeUndefined();
    expect(result.samples).toHaveLength(5);
    for (const s of result.samples) expect(s.output).toBe(String(s.input[0]).toUpperCase());
    expect(b.results).toEqual(a.results);
  });

  it('the package sees an empty environment, even when the parent holds secrets', async () => {
    process.env.GEMINI_API_KEY = SECRET;
    process.env.AWS_SECRET_ACCESS_KEY = SECRET;
    try {
      const tarball = await pkg(
        'exports.envKeys = function () { return Object.keys(process.env).join(","); };\n' +
          'exports.envDump = function () { return JSON.stringify(process.env); };',
      );
      const descriptor = descriptorFor([
        { name: 'envKeys', params: [] },
        { name: 'envDump', params: [] },
      ]);
      const snap = await runInChildSandbox({ jobId: 'job-env', phase: 'original', tarball, descriptor }, { workRoot });
      expect(snap.results.map((r) => r.error)).toEqual([undefined, undefined]);
      expect(snap.results[0]!.samples[0]!.output).toBe('');
      expect(snap.results[1]!.samples[0]!.output).toBe('{}');
      expect(JSON.stringify(snap)).not.toContain(SECRET);
    } finally {
      delete process.env.GEMINI_API_KEY;
      delete process.env.AWS_SECRET_ACCESS_KEY;
    }
  });

  it('the package cannot read files outside its work directory (for example a .env)', async () => {
    const tarball = await pkg(
      `exports.peek = function () { return require('fs').readFileSync(${JSON.stringify(outsideFile)}, 'utf8'); };\n` +
        `exports.spawn = function () { return require('child_process').execSync('echo hi').toString(); };`,
    );
    const descriptor = descriptorFor([
      { name: 'peek', params: [] },
      { name: 'spawn', params: [] },
    ]);
    const snap = await runInChildSandbox({ jobId: 'job-fs', phase: 'original', tarball, descriptor }, { workRoot });
    const peek = snap.results[0]!.samples[0]!.output as { __thrown: string };
    expect(peek.__thrown).toMatch(/permission|access/i);
    const spawned = snap.results[1]!.samples[0]!.output as { __thrown: string };
    expect(spawned.__thrown).toMatch(/permission|access/i);
    expect(JSON.stringify(snap)).not.toContain(SECRET);
  });

  it('kills a package that hangs, within the timeout, and cleans up', async () => {
    const tarball = await pkg('exports.hang = function () { for (;;) {} };');
    const descriptor = descriptorFor([{ name: 'hang', params: [] }]);
    const started = Date.now();
    const err = await runInChildSandbox(
      { jobId: 'job-hang', phase: 'original', tarball, descriptor },
      { workRoot, timeoutMs: 2_000 },
    ).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SandboxTimeoutError);
    expect((err as Error).message).toContain('did not finish within 2 s');
    expect(Date.now() - started).toBeLessThan(10_000);
    expect((await readdir(workRoot)).filter((d) => d.startsWith('necro-'))).toEqual([]);
  }, 20_000);

  it('a package that crashes on import fails the run with its error, not a fake snapshot', async () => {
    const tarball = await pkg('throw new Error("boom on import");');
    const descriptor = descriptorFor([{ name: 'x', params: [] }]);
    const err = await runInChildSandbox({ jobId: 'job-crash', phase: 'original', tarball, descriptor }, { workRoot }).catch(
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(SandboxFailedError);
    expect((err as Error).message).toContain('boom on import');
  });

  it('follows a moved entry point in a resurrected ESM package', async () => {
    const tarball = await createTarball([
      { relativePath: 'package/package.json', content: Buffer.from(JSON.stringify({ name: 'f', type: 'module', exports: './src/index.js' })) },
      { relativePath: 'package/src/index.js', content: Buffer.from('export function shout(s) { return String(s).toUpperCase(); }') },
    ]);
    const descriptor = descriptorFor([{ name: 'shout', params: [{ name: 's', type: 'string' }] }]);
    const snap = await runInChildSandbox({ jobId: 'job-esm', phase: 'resurrected', tarball, descriptor }, { workRoot });
    expect(snap.results[0]!.error).toBeUndefined();
    expect(snap['entryPoint']).toBe('package/src/index.js');
  });

  it('rejects a job id that could escape the work directory', async () => {
    const tarball = await pkg('');
    await expect(
      runInChildSandbox({ jobId: '../x', phase: 'original', tarball, descriptor: descriptorFor([{ name: 'a', params: [] }]) }),
    ).rejects.toThrow(/invalid jobId/);
  });
});

describe('sandbox command lines', () => {
  it('the child gets the permission model, read access to its work dir only, write access to its result only', () => {
    const args = childArgs('/w/runner.mjs', '/w', '/w/result.json', {
      jobId: 'j',
      phase: 'original',
      tarball: Buffer.alloc(0),
      descriptor: descriptorFor([{ name: 'a', params: [] }]),
    }, 5000);
    expect(args.slice(0, 4)).toEqual([permissionFlag(), '--allow-fs-read=/w', '--allow-fs-read=/w/*', '--allow-fs-write=/w/result.json']);
    expect(args.filter((a) => a.startsWith('--allow-fs'))).toHaveLength(3);
    expect(args.some((a) => a.startsWith('--allow-child-process') || a.startsWith('--allow-worker'))).toBe(false);
  });

  it('uses the experimental flag name on older Node', () => {
    expect(permissionFlag(new Set(['--permission']))).toBe('--permission');
    expect(permissionFlag(new Set(['--experimental-permission']))).toBe('--experimental-permission');
  });

  it('npm install never runs lifecycle scripts', () => {
    expect(NPM_INSTALL_ARGS).toContain('--ignore-scripts');
    expect(NPM_INSTALL_ARGS).toContain('--omit=dev');
  });

  it('npm install gets registry settings but no secrets from the parent environment', () => {
    const env = npmInstallEnv(
      { PATH: '/usr/bin', HTTPS_PROXY: 'http://proxy:8080', GEMINI_API_KEY: SECRET, AWS_SECRET_ACCESS_KEY: SECRET, HOME: '/home/me' },
      '/w',
    );
    expect(env).toEqual({
      PATH: '/usr/bin',
      HTTPS_PROXY: 'http://proxy:8080',
      HOME: '/w/.home',
      npm_config_cache: '/w/.npm-cache',
      npm_config_update_notifier: 'false',
    });
  });
});
