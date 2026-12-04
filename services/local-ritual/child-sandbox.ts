import { execFile, spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import type { PropertyDescriptor } from '../shared/src/property-descriptor.js';
import { soulSnapshotSchema, type SoulSnapshot } from '../shared/src/soul-snapshot.js';
import { extractPackageTarball } from '../shared/src/tar.js';
import { isSafeJobId } from '../sandbox/scrub-env.js';

const execFileP = promisify(execFile);
const HERE = dirname(fileURLToPath(import.meta.url));
const CHILD_ENTRY = join(HERE, '..', 'sandbox', 'child-runner.ts');

/** Default wall-clock limit for one run of package code (the Lambda sandbox has 60 s). */
export const DEFAULT_RUN_TIMEOUT_MS = 60_000;
export const DEFAULT_INSTALL_TIMEOUT_MS = 60_000;

export class SandboxTimeoutError extends Error {
  constructor(public readonly timeoutMs: number) {
    super(`package code did not finish within ${Math.round(timeoutMs / 1000)} s; the child process was killed`);
    this.name = 'SandboxTimeoutError';
  }
}

export class SandboxFailedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SandboxFailedError';
  }
}

export interface SandboxRequest {
  jobId: string;
  phase: 'original' | 'resurrected';
  tarball: Buffer;
  descriptor: PropertyDescriptor;
}

export interface ChildSandboxOptions {
  timeoutMs?: number;
  installTimeoutMs?: number;
  /** Parent directory for the per-run work directory. Defaults to the OS temp dir. */
  workRoot?: string;
  /** Keep the work directory (for debugging). Default false. */
  keep?: boolean;
  /** The parent's environment, used only to pick npm proxy settings. Defaults to process.env. */
  parentEnv?: NodeJS.ProcessEnv;
}

/** Variables npm may need to reach the registry. Nothing else of the parent's env is passed. */
const NPM_PASSTHROUGH = ['PATH', 'HTTPS_PROXY', 'HTTP_PROXY', 'NO_PROXY', 'https_proxy', 'http_proxy', 'no_proxy', 'NODE_EXTRA_CA_CERTS'];

/** The environment for `npm install`: registry access, a private HOME and cache, no secrets. */
export function npmInstallEnv(parentEnv: NodeJS.ProcessEnv, workDir: string): Record<string, string> {
  const env: Record<string, string> = {
    HOME: join(workDir, '.home'),
    npm_config_cache: join(workDir, '.npm-cache'),
    npm_config_update_notifier: 'false',
  };
  for (const k of NPM_PASSTHROUGH) {
    const v = parentEnv[k];
    if (v !== undefined && v !== '') env[k] = v;
  }
  return env;
}

/** Lifecycle scripts never run; runtime dependencies only; no telemetry. */
export const NPM_INSTALL_ARGS = ['install', '--ignore-scripts', '--no-audit', '--no-fund', '--omit=dev', '--no-package-lock'] as const;

/** Node's permission model flag: stable name on Node 22.13+, experimental before. */
export function permissionFlag(flags: ReadonlySet<string> = process.allowedNodeEnvironmentFlags): string {
  return flags.has('--permission') ? '--permission' : '--experimental-permission';
}

/** The command line for the child: only the work dir is readable, only the result file writable. */
export function childArgs(runner: string, workDir: string, resultPath: string, req: SandboxRequest, budgetMs: number): string[] {
  return [
    permissionFlag(),
    `--allow-fs-read=${workDir}`,
    // Node 20/21 grant a directory's contents only through a trailing wildcard.
    `--allow-fs-read=${join(workDir, '*')}`,
    `--allow-fs-write=${resultPath}`,
    '--max-old-space-size=512',
    runner,
    workDir,
    resultPath,
    req.phase,
    req.jobId,
    String(budgetMs),
  ];
}

let bundled: Promise<string> | undefined;

/** Bundle the child runner (and fast-check, zod) into one plain .mjs: no loader in the child. */
export function bundleChildRunner(): Promise<string> {
  bundled ??= import('esbuild').then(async ({ build }) => {
    const out = await build({
      entryPoints: [CHILD_ENTRY],
      bundle: true,
      platform: 'node',
      format: 'esm',
      target: 'node20',
      write: false,
      logLevel: 'silent',
    });
    const file = out.outputFiles[0];
    if (file === undefined) throw new Error('esbuild produced no output for the sandbox child runner');
    return file.text;
  });
  return bundled;
}

function hasRuntimeDependencies(pkgJson: unknown): boolean {
  if (typeof pkgJson !== 'object' || pkgJson === null) return false;
  const deps = (pkgJson as Record<string, unknown>)['dependencies'];
  return typeof deps === 'object' && deps !== null && Object.keys(deps).length > 0;
}

/** Run the child and wait; on timeout kill its whole process group. */
function runChild(args: string[], cwd: string, timeoutMs: number): Promise<{ code: number | null; stderr: string }> {
  return new Promise((resolve, reject) => {
    const posix = process.platform !== 'win32';
    const child = spawn(process.execPath, args, {
      cwd,
      env: {},
      stdio: ['ignore', 'ignore', 'pipe'],
      // Own process group, so a timeout also kills anything the package started.
      detached: posix,
    });
    let stderr = '';
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr = (stderr + chunk.toString('utf8')).slice(-4000);
    });
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      try {
        if (posix && child.pid !== undefined) process.kill(-child.pid, 'SIGKILL');
        else child.kill('SIGKILL');
      } catch (err) {
        // ESRCH: it exited between the timer firing and the kill. Anything else is real.
        if ((err as NodeJS.ErrnoException).code !== 'ESRCH') reject(err);
      }
    }, timeoutMs);
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (timedOut) reject(new SandboxTimeoutError(timeoutMs));
      else resolve({ code, stderr });
    });
  });
}

/**
 * Run the descriptor's properties against a package in a child process.
 * The local equivalent of the sandbox Lambda: same runner, same descriptor, same snapshot.
 */
export async function runInChildSandbox(req: SandboxRequest, opts: ChildSandboxOptions = {}): Promise<SoulSnapshot> {
  if (!isSafeJobId(req.jobId)) throw new SandboxFailedError(`invalid jobId: ${req.jobId}`);
  const timeoutMs = opts.timeoutMs ?? DEFAULT_RUN_TIMEOUT_MS;
  const root = opts.workRoot ?? tmpdir();
  await mkdir(root, { recursive: true });
  // realpath: the permission model compares real paths (macOS /var is a symlink to /private/var).
  const workDir = await realpath(await mkdtemp(join(root, `necro-${req.phase}-`)));

  try {
    const files = await extractPackageTarball(req.tarball);
    for (const f of files) {
      const dest = join(workDir, f.relativePath);
      await mkdir(dirname(dest), { recursive: true });
      await writeFile(dest, f.content);
    }
    const pkgFile = files.find((f) => f.relativePath === 'package/package.json');
    const pkgJson: unknown = pkgFile ? JSON.parse(pkgFile.content.toString('utf8')) : {};

    if (hasRuntimeDependencies(pkgJson)) {
      try {
        await execFileP('npm', [...NPM_INSTALL_ARGS], {
          cwd: join(workDir, 'package'),
          env: npmInstallEnv(opts.parentEnv ?? process.env, workDir),
          timeout: opts.installTimeoutMs ?? DEFAULT_INSTALL_TIMEOUT_MS,
          maxBuffer: 10 * 1024 * 1024,
        });
      } catch (err) {
        throw new SandboxFailedError(`dependency installation failed: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    const runner = join(workDir, 'runner.mjs');
    const resultPath = join(workDir, 'result.json');
    await writeFile(runner, await bundleChildRunner());
    await writeFile(join(workDir, 'descriptor.json'), JSON.stringify(req.descriptor));

    // Leave a margin so the runner can mark slow properties as skipped before the hard kill.
    const budgetMs = Math.max(1_000, timeoutMs - 5_000);
    const { code, stderr } = await runChild(childArgs(runner, workDir, resultPath, req, budgetMs), workDir, timeoutMs);
    if (code !== 0) {
      // The first lines carry the error message; the rest is a stack trace.
      const head = stderr.trim().split('\n').slice(0, 3).map((l) => l.trim()).join(' | ');
      throw new SandboxFailedError(`sandbox child exited with code ${code}: ${head || 'no error output'}`);
    }
    const raw = await readFile(resultPath, 'utf8');
    return soulSnapshotSchema.parse(JSON.parse(raw));
  } finally {
    if (opts.keep !== true) await rm(workDir, { recursive: true, force: true });
  }
}
