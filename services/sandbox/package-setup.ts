import { execFile } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { extractPackageTarball } from '../shared/src/tar.js';

const execFileP = promisify(execFile);

export interface ExtractedPackage {
  rootDir: string;
  entryPoint: string;
}

function resolveEntry(pkgJson: unknown, files: string[]): string | null {
  const main =
    (typeof pkgJson === 'object' && pkgJson !== null
      ? (pkgJson as Record<string, unknown>)
      : {})['main'] ?? (pkgJson as Record<string, unknown>)['module'];
  if (typeof main === 'string' && main.length > 0) {
    const cleaned = main.replace(/^\.\//, '').replace(/^\/+/, '');
    if (files.includes(cleaned)) return cleaned;
  }
  if (files.includes('package/index.js')) return 'package/index.js';
  if (files.includes('package/index.mjs')) return 'package/index.mjs';
  const firstJs = files.find((f) => /^package\/.*\.m?js$/.test(f) && !f.endsWith('.min.js'));
  return firstJs ?? null;
}

/**
 * Materialize an npm tarball on disk and install its dependencies.
 * SAFETY: `--ignore-scripts` means no lifecycle script of the untrusted
 * package ever runs. Dev deps are omitted; audit/funding telemetry off.
 */
export async function materializePackage(
  tarball: Buffer,
  jobId: string,
  installTimeoutMs = 30_000,
): Promise<ExtractedPackage> {
  const rootDir = `/tmp/necromancer/${jobId}`;
  await mkdir(rootDir, { recursive: true });

  const files = await extractPackageTarball(tarball);
  const relPaths: string[] = [];
  for (const file of files) {
    const dest = join(rootDir, file.relativePath);
    await mkdir(join(dest, '..'), { recursive: true });
    await writeFile(dest, file.content);
    relPaths.push(file.relativePath);
  }

  let pkgJson: unknown = {};
  const pkgJsonPath = relPaths.find((p) => p === 'package/package.json');
  if (pkgJsonPath !== undefined) {
    pkgJson = JSON.parse(
      files.find((f) => f.relativePath === pkgJsonPath)!.content.toString('utf8'),
    );
  }

  // Install dependencies (runtime only, scripts disabled).
  const pkgDir = join(rootDir, 'package');
  await mkdir(pkgDir, { recursive: true });
  try {
    await execFileP(
      'npm',
      ['install', '--ignore-scripts', '--no-audit', '--no-fund', '--omit=dev', '--no-package-lock'],
      { cwd: pkgDir, timeout: installTimeoutMs, maxBuffer: 10 * 1024 * 1024 },
    );
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new Error(`dependency installation failed: ${detail}`);
  }

  const entry = resolveEntry(pkgJson, relPaths);
  if (entry === null) {
    throw new Error('could not resolve an entry point for the package');
  }

  return { rootDir, entryPoint: entry };
}
