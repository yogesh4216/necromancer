import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { RunCache } from './logic.js';

const SAFE_SEGMENT = /^[A-Za-z0-9._@-]{1,200}$/;

/** RunCache on disk: <root>/<runId>/<name>, JSON. Missing files read as undefined. */
export function fsRunCache(root: string): RunCache {
  const pathOf = (runId: string, name: string) => {
    for (const seg of [runId, name]) {
      if (!SAFE_SEGMENT.test(seg) || seg.includes('..')) throw new Error(`unsafe cache path segment: ${seg}`);
    }
    return join(root, runId, name);
  };
  return {
    async read(runId, name) {
      let text: string;
      try {
        text = await readFile(pathOf(runId, name), 'utf8');
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
        throw err;
      }
      return JSON.parse(text) as unknown;
    },
    async write(runId, name, value) {
      await mkdir(join(root, runId), { recursive: true });
      await writeFile(pathOf(runId, name), `${JSON.stringify(value, null, 2)}\n`);
    },
  };
}
