/**
 * Runs the REAL Exhume step (services/pipeline/exhume/logic.ts) against the
 * live npm registry and OSV.dev, with in-memory S3/DynamoDB stand-ins, and
 * writes an honest "awaiting ritual" report per package to demo-data/reports/.
 *
 * Inspect / BindSoul / Resurrect / VerifySoul need Bedrock + the deployed
 * sandbox, so the reports say so and carry no property results.
 *
 * Usage: npx tsx scripts/local-pipeline.mts <pkg> [pkg ...]
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { exhume, ExhumeRejectionError } from '../services/pipeline/exhume/logic.js';
import { createNpmClient } from '../services/shared/src/npm-client.js';
import { createOsvClient } from '../services/shared/src/osv-client.js';
import { yearsDead } from '../services/shared/src/report-schema.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const packages = process.argv.slice(2);
if (packages.length === 0) {
  console.error('Usage: npx tsx scripts/local-pipeline.mts <pkg> [pkg ...]');
  process.exit(1);
}

const npm = createNpmClient();
const osv = createOsvClient();
const outDir = join(ROOT, 'demo-data', 'reports');
await mkdir(outDir, { recursive: true });

let failures = 0;
for (const name of packages) {
  try {
    const stored: string[] = [];
    const result = await exhume(
      { jobId: `local-${name.replace(/[@/]/g, '_')}`, packageName: name },
      {
        npm,
        osv,
        store: {
          putTarball: async (jobId) => `jobs/${jobId}/original/package.tgz`,
          putSourceFile: async (_jobId, path) => void stored.push(path),
        },
        db: { putExhumeRecord: async () => {} },
      },
    );

    const report = {
      jobId: result.jobId,
      packageName: result.packageName,
      version: result.version,
      status: 'PENDING',
      synthetic: false,
      lastPublishDate: result.lastPublishDate,
      note:
        'Real npm + OSV.dev data from the Exhume step. The ritual itself (Inspect, Bind Soul, ' +
        'Resurrect, Verify Soul) has not run: it needs Bedrock and the deployed sandbox.',
      metrics: {
        vulnerabilitiesRemoved: 0,
        deprecatedApisRemoved: 0,
        dependencyChanges: [],
        propertiesTotal: 0,
        propertiesPassed: 0,
        propertiesFailed: 0,
        sizeBeforeBytes: result.unpackedSize,
        sizeAfterBytes: result.unpackedSize,
        yearsDead: yearsDead(result.lastPublishDate),
      },
      dependencyCount: result.dependencyCount,
      properties: [],
      divergences: [],
      vulnerabilities: result.vulnerabilities,
      deprecatedApis: [],
      diff: [],
      badgeStatus: 'corrupted',
      badgeSvgRef: '',
    };
    const file = join(outDir, `${name.replace(/[@/]/g, '__')}.json`);
    await writeFile(file, `${JSON.stringify(report, null, 2)}\n`);
    console.log(
      `ok   ${name}@${result.version}  dead ${report.metrics.yearsDead}y  ` +
        `${result.vulnerabilities.length} CVEs  ${stored.length} files  ${result.unpackedSize}B`,
    );
  } catch (err) {
    failures++;
    const code = err instanceof ExhumeRejectionError ? ` [${err.code}]` : '';
    console.log(`FAIL ${name}${code}: ${err instanceof Error ? err.message : err}`);
  }
}
process.exit(failures === 0 ? 0 : 1);
