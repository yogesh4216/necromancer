/**
 * Generates the demo badge SVGs from the shared badge generator, so the
 * web demo shows the exact SVGs the Report Lambda would write to S3.
 * Run from repo root: node scripts/gen-demo-badges.mjs
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { generateBadge } from '../services/shared/src/badge.ts';

const OUT = 'apps/web/public/demo-badges';
await mkdir(OUT, { recursive: true });
for (const [name, status] of [
  ['demo-leftpad', 'verified'],
  ['demo-stringify', 'verified'],
  ['demo-defaults', 'corrupted'],
]) {
  await writeFile(`${OUT}/${name}.svg`, generateBadge(status, name), 'utf8');
  console.log(`wrote ${OUT}/${name}.svg`);
}
