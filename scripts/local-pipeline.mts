/**
 * The full ritual on your machine: Exhume → Inspect → Bind Soul → Resurrect → Verify Soul
 * → Report, with the same logic modules as the Lambdas (services/local-ritual/logic.ts).
 *
 * - Live npm registry and OSV.dev; the LLM chosen by LLM_PROVIDER (see .env.example).
 * - Package code runs only in a child process with an empty environment, under Node's
 *   permission model (reads its own work dir only), with dependencies installed with
 *   --ignore-scripts, and is killed after --timeout seconds.
 * - At most 2 model calls per package (Inspect + Resurrect). --allow-repair permits one
 *   repair retry per step on invalid JSON (up to 4 calls).
 * - Inspect and Resurrect outputs are cached in .necromancer/runs/<pkg>@<version>/, so a
 *   re-run makes no model calls; --fresh ignores the cache.
 * - Writes demo-data/reports/<pkg>.json only when the ritual completes.
 *
 * Usage: npx tsx --env-file=.env scripts/local-pipeline.mts [--fresh] [--allow-repair] [--timeout=60] <pkg> [pkg ...]
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInChildSandbox } from '../services/local-ritual/child-sandbox.js';
import { fsRunCache } from '../services/local-ritual/fs-cache.js';
import { RitualStepError, reportFileName, runLocalRitual } from '../services/local-ritual/logic.js';
import { LlmInvalidOutputError, createLlmClient, type LlmEvent } from '../services/shared/src/llm/index.js';
import { createNpmClient } from '../services/shared/src/npm-client.js';
import { createOsvClient } from '../services/shared/src/osv-client.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const flags = new Set(args.filter((a) => a.startsWith('--')));
const packages = args.filter((a) => !a.startsWith('--'));
const timeoutFlag = args.find((a) => a.startsWith('--timeout='));
const timeoutS = timeoutFlag === undefined ? 60 : Number(timeoutFlag.slice('--timeout='.length));
const known = (a: string) => a === '--fresh' || a === '--allow-repair' || a.startsWith('--timeout=');

if (packages.length === 0 || [...flags].some((f) => !known(f)) || !Number.isFinite(timeoutS) || timeoutS <= 0) {
  console.error('Usage: npx tsx --env-file=.env scripts/local-pipeline.mts [--fresh] [--allow-repair] [--timeout=60] <pkg> [pkg ...]');
  process.exit(1);
}

const repair = flags.has('--allow-repair');
const reuse = !flags.has('--fresh');
const reportsDir = join(ROOT, 'demo-data', 'reports');
const cache = fsRunCache(join(ROOT, '.necromancer', 'runs'));
const npm = createNpmClient();
const osv = createOsvClient();
await mkdir(reportsDir, { recursive: true });

const secs = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
function narrate(e: LlmEvent): void {
  if (e.type === 'retry') {
    const why = e.reason === 'rate-limit' ? 'rate limited' : 'unavailable';
    console.log(`    ⏳ ${e.provider} ${why}${e.status ? ` (HTTP ${e.status})` : ''}, waiting ${secs(e.waitMs)} before retry ${e.attempt}`);
  }
}

// Fail fast on configuration (missing key, unknown provider) before touching any package.
const probe = await createLlmClient({ onEvent: () => {} }).catch((err: unknown) => {
  console.error(`LLM configuration error: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
console.log(`LLM: ${probe.info.provider} / ${probe.info.model}`);
console.log(`Budget: at most ${repair ? 4 : 2} model calls per package${reuse ? ' (cached outputs are reused)' : ''}. Sandbox timeout: ${timeoutS} s.\n`);

let failures = 0;
for (const name of packages) {
  console.log(`🪦 ${name}`);
  try {
    const { report, stepMs } = await runLocalRitual(
      name,
      {
        npm,
        osv,
        cache,
        createLlm: (onEvent) => createLlmClient({ repair, onEvent: (e) => (onEvent(e), narrate(e)) }),
        sandbox: (req) => runInChildSandbox(req, { timeoutMs: timeoutS * 1000 }),
      },
      { reuse, onStep: (s) => console.log(`  · ${s}`) },
    );
    const file = join(reportsDir, reportFileName(name));
    await writeFile(file, `${JSON.stringify(report, null, 2)}\n`);

    const m = report.metrics;
    const r = report.ritual!;
    const verdict = report.status === 'RESURRECTED' ? '✅ soul verified' : '❌ soul corrupted';
    console.log(`  ${verdict}: ${m.propertiesPassed}/${m.propertiesTotal} properties hold (v${report.version})`);
    // Counts are for the outputs in the report; a replayed step made no call in this run.
    console.log(
      `  model calls: ${r.modelCalls}` +
        (r.reusedSteps.length > 0 ? ` (${r.reusedSteps.join(' + ')} replayed from cache: no new call this run)` : '') +
        ` · rate-limit retries: ${r.rateLimitRetries}` +
        ` · tokens: prompt ${r.tokens.prompt}, output ${r.tokens.output}, thinking ${r.tokens.thinking}` +
        ` · time: ${secs(r.durationMs)}`,
    );
    console.log(`  steps: ${Object.entries(stepMs).map(([k, v]) => `${k} ${secs(v)}`).join(', ')}`);
    console.log(`  llm: inspect ${report.llm?.inspect.provider}/${report.llm?.inspect.model}, resurrect ${report.llm?.resurrect.provider}/${report.llm?.resurrect.model}`);
    for (const d of report.divergences.slice(0, 3)) {
      console.log(`  divergence in ${d.functionName} (${d.kind}): input ${JSON.stringify(d.input ?? null).slice(0, 120)}`);
    }
    console.log(`  wrote ${relative(ROOT, file)}\n`);
  } catch (err) {
    failures++;
    const where = err instanceof RitualStepError ? err.step : 'setup';
    console.error(`  💀 failed at ${where}: ${err instanceof Error ? err.message : String(err)}`);
    const cause = err instanceof Error ? err.cause : undefined;
    if (cause instanceof LlmInvalidOutputError && cause.reply !== undefined) {
      const file = join(ROOT, '.necromancer', 'invalid', `${reportFileName(name).replace(/\.json$/, '')}-${where}.txt`);
      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, cause.reply);
      console.error(`  the model's reply is in ${relative(ROOT, file)}`);
    }
    console.error('  (no report written; cached outputs, if any, are in .necromancer/runs/)\n');
  }
}

console.log(`${packages.length - failures}/${packages.length} rituals completed.`);
process.exitCode = failures > 0 ? 1 : 0;
