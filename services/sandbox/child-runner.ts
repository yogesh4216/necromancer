/**
 * Entry point of the LOCAL sandbox child process (see services/local-ritual/child-sandbox.ts).
 *
 * It is bundled by esbuild into one file inside the work directory and started with an
 * EMPTY environment under Node's permission model: it can read only the work directory,
 * write only the result file, and cannot spawn processes or workers. The parent kills it
 * if it runs past its timeout. Untrusted package code is imported only here.
 *
 * argv: <workDir> <resultPath> <phase> <jobId> <budgetMs>
 */
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { propertyDescriptorSchema } from '../shared/src/property-descriptor.js';
import { soulSnapshotSchema, type SoulSnapshot } from '../shared/src/soul-snapshot.js';
import { chooseEntryPoint } from './entry-point.js';
import { exportsView } from './module-exports.js';
import { runSoul } from './soul-runner.js';

function listFiles(root: string, dir: string, out: Set<string>): void {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules') continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) listFiles(root, full, out);
    else if (entry.isFile()) out.add(relative(root, full).split(sep).join('/'));
  }
}

async function main(): Promise<void> {
  const [workDir, resultPath, phase, jobId, budget] = process.argv.slice(2);
  if (workDir === undefined || resultPath === undefined || jobId === undefined || budget === undefined) {
    throw new Error('usage: child-runner <workDir> <resultPath> <phase> <jobId> <budgetMs>');
  }
  if (phase !== 'original' && phase !== 'resurrected') throw new Error(`invalid phase: ${phase}`);
  const started = Date.now();

  const descriptor = propertyDescriptorSchema.parse(JSON.parse(readFileSync(join(workDir, 'descriptor.json'), 'utf8')));
  const files = new Set<string>();
  listFiles(workDir, join(workDir, 'package'), files);
  let pkgJson: unknown = {};
  if (files.has('package/package.json')) pkgJson = JSON.parse(readFileSync(join(workDir, 'package', 'package.json'), 'utf8'));
  const entry = chooseEntryPoint(descriptor.entryPoint, files, pkgJson);
  if (entry === null) throw new Error(`no entry point: ${descriptor.entryPoint} is missing and package.json names none that exists`);

  const wanted = descriptor.properties.map((p) => p.functionName);
  const results = await runSoul(descriptor, {
    loadModule: async () => exportsView(await import(pathToFileURL(join(workDir, entry)).href), wanted),
    deadline: started + Number(budget),
  });

  const snapshot: SoulSnapshot = {
    jobId,
    phase,
    seed: descriptor.seed,
    numRuns: descriptor.numRuns,
    results,
    finishedAt: new Date().toISOString(),
    durationMs: Date.now() - started,
    entryPoint: entry,
  };
  writeFileSync(resultPath, JSON.stringify(soulSnapshotSchema.parse(snapshot)));
}

main().then(
  // Package code may leave timers or handles open: exit explicitly once the result is written.
  () => process.exit(0),
  (err: unknown) => {
    process.stderr.write(`${err instanceof Error ? (err.stack ?? err.message) : String(err)}\n`);
    process.exit(1);
  },
);
