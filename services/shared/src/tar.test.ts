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
