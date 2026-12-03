import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as tar from 'tar';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { extractPackageTarball } from './tar.js';

let srcDir: string;

beforeAll(async () => {
  srcDir = await mkdtemp(join(tmpdir(), 'tar-src-'));
  await mkdir(join(srcDir, 'package', 'lib'), { recursive: true });
  await writeFile(
    join(srcDir, 'package', 'index.js'),
    'module.exports = () => 42;\n',
  );
  await writeFile(
    join(srcDir, 'package', 'lib', 'util.js'),
    'module.exports.add = (a, b) => a + b;\n',
  );
  await writeFile(join(srcDir, 'package', 'README.md'), '# dead package\n');
});

afterAll(async () => {
  await rm(srcDir, { recursive: true, force: true }).catch(() => {});
});

async function packAndExtract(): Promise<ReturnType<typeof extractPackageTarball>> {
  const tgz = join(srcDir, 'pkg.tgz');
  await tar.c({ gzip: true, file: tgz, cwd: srcDir }, ['package']);
  const { readFile } = await import('node:fs/promises');
  return extractPackageTarball(await readFile(tgz));
}

describe('extractPackageTarball', () => {
  it('extracts every regular file with its content and relative path', async () => {
    const files = await packAndExtract();
    const byPath = new Map(files.map((f) => [f.relativePath, f.content.toString()]));
    expect(byPath.get('package/index.js')).toBe('module.exports = () => 42;\n');
    expect(byPath.get('package/lib/util.js')).toContain('a + b');
    expect(byPath.get('package/README.md')).toBe('# dead package\n');
    expect(files).toHaveLength(3);
  });

  it('never returns absolute paths or paths escaping the root', async () => {
    const files = await packAndExtract();
    for (const f of files) {
      expect(f.relativePath.startsWith('/')).toBe(false);
      expect(f.relativePath.split('/')).not.toContain('..');
    }
  });
});

describe('extractPackageTarball (hostile archives)', () => {
  it('never writes outside its extraction root when entries contain ..', async () => {
    const { mkdtemp, readFile, stat } = await import('node:fs/promises');
    const dir = await mkdtemp(join(tmpdir(), 'tar-evil-'));
    try {
      await mkdir(join(dir, 'package'), { recursive: true });
      await writeFile(join(dir, 'package', 'index.js'), 'module.exports = 1;\n');
      await writeFile(join(dir, 'evil.txt'), 'pwned');
      const tgz = join(dir, 'evil.tgz');
      // preservePaths lets us build the hostile entry that npm itself would refuse.
      await tar.c({ gzip: true, file: tgz, cwd: dir, preservePaths: true }, [
        'package/index.js',
        'package/../evil.txt',
      ]);
      const buf = await readFile(tgz);

      const outcome = await extractPackageTarball(buf).then(
        (files) => ({ files }),
        (error: Error) => ({ error }),
      );
      // Either the archive is rejected, or the hostile entry is dropped/contained.
      if ('files' in outcome) {
        for (const f of outcome.files) {
          expect(f.relativePath.split('/')).not.toContain('..');
        }
      } else {
        expect(outcome.error.message).toContain('escapes');
      }
      // Nothing was created next to the temp extraction dir either.
      await expect(stat(join(tmpdir(), 'evil.txt'))).rejects.toThrow();
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  });

  it('skips symlinks instead of following them', async () => {
    const { mkdtemp, readFile, symlink } = await import('node:fs/promises');
    const dir = await mkdtemp(join(tmpdir(), 'tar-link-'));
    try {
      await mkdir(join(dir, 'package'), { recursive: true });
      await writeFile(join(dir, 'package', 'index.js'), 'module.exports = 1;\n');
      await symlink('/etc/passwd', join(dir, 'package', 'passwd-link'));
      const tgz = join(dir, 'link.tgz');
      await tar.c({ gzip: true, file: tgz, cwd: dir }, ['package']);
      const files = await extractPackageTarball(await readFile(tgz));
      expect(files.map((f) => f.relativePath)).toEqual(['package/index.js']);
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  });
});
