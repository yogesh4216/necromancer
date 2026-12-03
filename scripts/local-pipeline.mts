/**
 * Local resurrection pipeline — runs every step except Bedrock
 * (Inspect + Resurrect require a live model; everything else is real).
 *
 * Usage:
 *   npx tsx scripts/local-pipeline.mts <pkg1> [pkg2 ...]
 *
 * Writes one Soul Report stub to demo-data/reports/<name>.json per package,
 * populated with real registry metadata, real OSV vulnerabilities, real
 * version resolution, and real property descriptor shapes.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');

// — shared modules (compiled inline by tsx) ——————————————————————————
import { createNpmClient, isValidPackageName }   from '../services/shared/src/npm-client.js';
import { createOsvClient }                        from '../services/shared/src/osv-client.js';
import { resolveLatestVersion }                   from '../services/shared/src/version-resolver.js';
import { checkUnpackedSize }                      from '../services/shared/src/size-guard.js';
import { extractPackageTarball, extractedTotalSize } from '../services/shared/src/tar.js';
import { buildPropertyDescriptor }               from '../services/shared/src/property-descriptor.js';
import { yearsDead }                              from '../services/shared/src/report-schema.js';

const npm = createNpmClient();
const osv = createOsvClient();

const packages = process.argv.slice(2);
if (packages.length === 0) {
  console.error('Usage: npx tsx scripts/local-pipeline.mts <pkg1> [pkg2 ...]');
  process.exit(1);
}

for (const pkg of packages) {
  console.log(`\n${'─'.repeat(60)}\n📦  ${pkg}`);
  try {
    await runPackage(pkg);
  } catch (err) {
    console.error(`  ❌ failed: ${err instanceof Error ? err.message : String(err)}`);
  }
}

async function runPackage(name: string) {
  if (!isValidPackageName(name)) throw new Error(`invalid npm package name: ${name}`);

  // ── Exhume ──────────────────────────────────────────────────────────
  console.log('  [1/5] exhume — fetching registry metadata…');
  const metadata = await npm.getMetadata(name);
  const resolved = resolveLatestVersion(
    metadata['dist-tags'],
    Object.keys(metadata.versions),
  );
  if (!resolved) throw new Error('no resolvable version');

  const versionEntry = metadata.versions[resolved.version]!;
  const reportedSize = versionEntry.dist.unpackedSize ?? 0;

  console.log(`        → ${name}@${resolved.version}  (${(reportedSize / 1024).toFixed(1)} KB reported)`);

  const sizeCheck = checkUnpackedSize(reportedSize);
  if (!sizeCheck.ok) throw new Error(`rejected: ${sizeCheck.reason}`);

  console.log('  [1/5] downloading tarball…');
  const tarball = await npm.downloadTarball(versionEntry.dist.tarball);
  const files   = await extractPackageTarball(tarball);
  const actual  = extractedTotalSize(files);

  const actualCheck = checkUnpackedSize(actual);
  if (!actualCheck.ok) throw new Error(`rejected after extraction: ${actualCheck.reason}`);
  console.log(`        → extracted ${files.length} files, ${(actual / 1024).toFixed(1)} KB`);

  // ── OSV ─────────────────────────────────────────────────────────────
  console.log('  [2/5] querying OSV.dev for vulnerabilities…');
  let vulns: { id: string; summary: string }[] = [];
  try {
    const raw = await osv.getVulnerabilities(name, resolved.version);
    vulns = raw.map(v => ({ id: v.id, summary: v.summary ?? v.id }));
  } catch {
    console.log('        → OSV unavailable, continuing without CVE data');
  }
  console.log(`        → ${vulns.length} known vulnerability(s)`);

  // ── Inspect (stubbed — Bedrock not available locally) ───────────────
  console.log('  [3/5] inspect — building stub spec from file list…');
  const entryFile = files.find(f =>
    f.relativePath === 'package/index.js' ||
    f.relativePath === 'package/index.mjs' ||
    f.relativePath === 'package/index.cjs',
  );
  const entryPoint = entryFile?.relativePath ?? files[0]?.relativePath ?? 'package/index.js';

  // Extract likely function names from the entry source (simple heuristic)
  const src = entryFile?.content.toString('utf8') ?? '';
  const exportedFns: string[] = [];
  for (const m of src.matchAll(/(?:export\s+(?:default\s+)?function\s+(\w+)|module\.exports\.(\w+)\s*=|exports\.(\w+)\s*=)/g)) {
    const fn = m[1] ?? m[2] ?? m[3];
    if (fn && !exportedFns.includes(fn)) exportedFns.push(fn);
  }
  if (exportedFns.length === 0) exportedFns.push('main');
  console.log(`        → entry: ${entryPoint}, detected exports: ${exportedFns.slice(0, 5).join(', ')}`);

  const stubSpec = {
    package: name,
    version: resolved.version,
    entryPoint,
    summary: `[Bedrock inspect not run locally — stub spec] ${name} v${resolved.version}`,
    functions: exportedFns.slice(0, 8).map(fn => ({
      name: fn,
      purpose: `exported function ${fn}`,
      params: [{ name: 'input', type: 'any' as const }],
      returns: { type: 'any' as const },
      edgeCases: [],
    })),
  };

  // ── Property descriptor ─────────────────────────────────────────────
  console.log('  [4/5] building property descriptor…');
  const descriptor = buildPropertyDescriptor(stubSpec);
  console.log(`        → ${descriptor.properties.length} properties, seed ${descriptor.seed}`);

  // ── Report ──────────────────────────────────────────────────────────
  console.log('  [5/5] writing Soul Report to demo-data/…');
  const lastPublish = metadata.time?.[resolved.version] ?? null;
  const dead = yearsDead(lastPublish);

  const report = {
    jobId: `local-${name.replace(/[@/]/g, '_')}-${resolved.version}`,
    packageName: name,
    version: resolved.version,
    status: 'PENDING_BEDROCK' as const,
    lastPublishDate: lastPublish,
    metrics: {
      vulnerabilitiesRemoved: 0,
      deprecatedApisRemoved: 0,
      dependencyChanges: [],
      propertiesTotal: descriptor.properties.length,
      propertiesPassed: 0,
      propertiesFailed: 0,
      sizeBeforeBytes: actual,
      sizeAfterBytes: 0,
      yearsDead: dead,
    },
    properties: descriptor.properties.map(p => ({
      id: p.id,
      functionName: p.functionName,
      params: p.params,
      status: 'pending' as const,
      samples: 0,
      notes: p.notes,
    })),
    divergences: [],
    vulnerabilities: vulns.map(v => ({ id: v.id, summary: v.summary })),
    deprecatedApis: [],
    diff: [],
    badgeStatus: 'corrupted' as const,
    badgeSvgRef: `/demo-badges/${name}.svg`,
    _note: 'Inspect and Resurrect steps require a live Bedrock endpoint. Run via the deployed API or set NEXT_PUBLIC_API_BASE.',
    _descriptor: descriptor,
  };

  const safeName = name.replace(/[@/]/g, '__');
  const outDir   = join(ROOT, 'demo-data', 'reports');
  await mkdir(outDir, { recursive: true });
  const outPath  = join(outDir, `${safeName}.json`);
  await writeFile(outPath, JSON.stringify(report, null, 2));

  console.log(`  ✅ ${name}@${resolved.version}:`);
  console.log(`     dead ${dead}y · ${vulns.length} CVEs · ${files.length} files · ${descriptor.properties.length} properties`);
  console.log(`     → ${outPath.replace(ROOT + '/', '')}`);
}
