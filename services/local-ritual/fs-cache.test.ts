import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fsRunCache } from './fs-cache.js';

let root: string;
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'necro-cache-'));
});
afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('fsRunCache', () => {
  it('round-trips JSON per run and reads a missing file as undefined', async () => {
    const cache = fsRunCache(root);
    expect(await cache.read('lodash.pick@4.4.0', 'inspect.json')).toBeUndefined();
    await cache.write('lodash.pick@4.4.0', 'inspect.json', { llm: { provider: 'gemini', model: 'm' }, output: [1] });
    expect(await cache.read('lodash.pick@4.4.0', 'inspect.json')).toEqual({ llm: { provider: 'gemini', model: 'm' }, output: [1] });
  });

  it('refuses path segments that could leave the cache directory', async () => {
    const cache = fsRunCache(root);
    await expect(cache.write('../escape', 'x.json', {})).rejects.toThrow(/unsafe cache path/);
    await expect(cache.read('ok@1', '../../x.json')).rejects.toThrow(/unsafe cache path/);
  });

  it('surfaces corrupt JSON instead of treating it as a cache miss', async () => {
    await mkdir(join(root, 'bad@1'), { recursive: true });
    await writeFile(join(root, 'bad@1', 'inspect.json'), '{not json');
    await expect(fsRunCache(root).read('bad@1', 'inspect.json')).rejects.toThrow(SyntaxError);
  });
});
