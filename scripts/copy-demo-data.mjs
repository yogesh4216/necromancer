/**
 * Copy the repo-root demo-data into apps/web so Next can import it.
 * (Next cannot resolve modules outside the app directory.)
 */
import { cp, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const src = path.join(here, '..', 'demo-data');
const dest = path.join(here, '..', 'apps', 'web', 'demo-data');

await mkdir(dest, { recursive: true });
await cp(src, dest, { recursive: true });
console.log(`copied ${src} -> ${dest}`);
