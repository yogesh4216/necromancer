import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import * as tar from 'tar';
import type { ExtractedFile } from './schemas.js';

export const MAX_EXTRACTED_FILES = 500;

export class TarExtractionError extends Error {
  constructor(reason: string) {
    super(`tarball extraction failed: ${reason}`);
    this.name = 'TarExtractionError';
  }
}

/**
 * Extract an npm package tarball (gzipped tar) into files we can upload.
 *
 * Safety properties:
 * - We only ever READ the tarball; nothing from the package is executed, so
 *   lifecycle scripts cannot run at any point.
 * - Entries whose path escapes the extraction root ("..") are rejected.
 * - Symlinks are skipped, not followed.
 * - At most MAX_EXTRACTED_FILES entries.
 */
export async function extractPackageTarball(
  tarball: Buffer,
): Promise<ExtractedFile[]> {
  const dir = await mkdtemp(join(tmpdir(), 'necromancer-exhume-'));
  try {
    const tarPath = join(dir, 'pkg.tgz');
    await writeFile(tarPath, tarball);
    const outDir = join(dir, 'out');
    await mkdir(outDir, { recursive: true });
    let sawSymlink = false;
    await tar.x({
      file: tarPath,
      cwd: outDir,
      // Strip is not used; npm tarballs have a top-level "package/" dir we keep
      // as part of the relative path.
      onentry(entry) {
        if (entry.type === 'SymbolicLink') sawSymlink = true;
        const normalized = entry.path.replaceAll('\\', '/');
        if (normalized.split('/').includes('..')) {
          throw new TarExtractionError(
            `entry escapes extraction root: ${entry.path}`,
          );
        }
      },
    });

    const files: ExtractedFile[] = [];
    await walk(outDir, outDir, files, new Set());
    if (sawSymlink && files.length === 0) {
      throw new TarExtractionError('tarball contained only symlinks');
    }
    if (files.length === 0) {
      throw new TarExtractionError('no regular files found in tarball');
    }
    return files;
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

async function walk(
  root: string,
  current: string,
  files: ExtractedFile[],
  seen: Set<string>,
): Promise<void> {
  const entries = await readdir(current, { withFileTypes: true });
  for (const entry of entries) {
    if (files.length >= MAX_EXTRACTED_FILES) {
      throw new TarExtractionError(
        `more than ${MAX_EXTRACTED_FILES} files in package`,
      );
    }
    const abs = join(current, entry.name);
    if (entry.isDirectory()) {
      await walk(root, abs, files, seen);
      continue;
    }
    // Skip symlinks (and anything that is not a regular file).
    if (!entry.isFile()) continue;
    const rel = relative(root, abs).split(sep).join('/');
    if (seen.has(rel)) return; // tar entries are unique per path; defensive
    seen.add(rel);
    files.push({ relativePath: rel, content: await readFile(abs) });
  }
}

/** Total size of the extracted source, in bytes. */
export function extractedTotalSize(files: ExtractedFile[]): number {
  return files.reduce((sum, f) => sum + f.content.length, 0);
}

/**
 * Build a gzipped npm-style tarball from a file set (the inverse of
 * extractPackageTarball). Paths must be relative and must not escape.
 */
export async function createTarball(files: ExtractedFile[]): Promise<Buffer> {
  const dir = await mkdtemp(join(tmpdir(), 'necromancer-pack-'));
  try {
    for (const file of files) {
      if (file.relativePath.split('/').includes('..') || file.relativePath.startsWith('/')) {
        throw new Error(`unsafe path: ${file.relativePath}`);
      }
      const abs = join(dir, file.relativePath);
      await mkdir(join(abs, '..'), { recursive: true });
      await writeFile(abs, file.content);
    }
    const outPath = join(dir, 'package.tgz');
    // tar entries must be relative to the staging dir
    await tar.c(
      { gzip: true, file: outPath, cwd: dir },
      files.map((f) => f.relativePath),
    );
    return await readFile(outPath);
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}
