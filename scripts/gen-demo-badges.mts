/**
 * Writes the demo badge SVGs with the shared badge generator, so the web demo shows the
 * exact SVGs the Report Lambda would write to S3.
 *
 * One badge per report in demo-data/reports that has finished a ritual (real runs and the
 * labelled samples alike): its status and file name come from the report itself
 * (`badgeStatus`, `badgeSvgRef`), never from a list kept here. Exhume-only (PENDING)
 * reports get no badge. Badges for reports that no longer exist are removed.
 *
 * Run from the repo root: npm run demo:badges
 */
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { generateBadge } from '../services/shared/src/badge.js';

const REPORTS = 'demo-data/reports';
const OUT = 'apps/web/public/demo-badges';

interface BadgeSource {
  packageName: string;
  status: string;
  badgeStatus?: 'verified' | 'corrupted';
  badgeSvgRef?: string;
}

await mkdir(OUT, { recursive: true });
const wanted = new Set<string>();
for (const file of (await readdir(REPORTS)).filter((f) => f.endsWith('.json')).sort()) {
  const r = JSON.parse(await readFile(join(REPORTS, file), 'utf8')) as BadgeSource;
  if (r.status === 'PENDING') {
    console.log(`skip ${r.packageName}: ritual not run yet`);
    continue;
  }
  if (r.badgeStatus === undefined || r.badgeSvgRef === undefined || !r.badgeSvgRef.startsWith('/demo-badges/')) {
    throw new Error(`${file}: a finished report needs badgeStatus and a /demo-badges/ badgeSvgRef`);
  }
  const name = basename(r.badgeSvgRef);
  wanted.add(name);
  await writeFile(join(OUT, name), generateBadge(r.badgeStatus, r.packageName), 'utf8');
  console.log(`wrote ${OUT}/${name} (${r.badgeStatus})`);
}
for (const stale of (await readdir(OUT)).filter((f) => f.endsWith('.svg') && !wanted.has(f))) {
  await rm(join(OUT, stale));
  console.log(`removed ${OUT}/${stale} (no report)`);
}
