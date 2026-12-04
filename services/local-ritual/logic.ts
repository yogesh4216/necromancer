/**
 * The whole ritual on one machine: Exhume → Inspect → Bind Soul → Resurrect → Verify Soul
 * → Report, using the SAME logic modules as the Lambdas. Only the edges differ:
 * an in-memory object store instead of S3/DynamoDB, a child process instead of the
 * sandbox Lambda, and a cache of LLM outputs so a re-run after a code fix costs no quota.
 */
import type { ZodType, ZodTypeDef } from 'zod';
import { bindSoul } from '../pipeline/bind-soul/logic.js';
import { exhume } from '../pipeline/exhume/logic.js';
import { inspect, isInspectableSource } from '../pipeline/inspect/logic.js';
import { buildReport } from '../pipeline/report/logic.js';
import { resurrect } from '../pipeline/resurrect/logic.js';
import { verifySoul } from '../pipeline/verify-soul/logic.js';
import type { FileDiff } from '../shared/src/diff.js';
import { buildGraveyardReport, type GraveyardReport, type RitualStats } from '../shared/src/graveyard-report.js';
import type { LlmClient, LlmEvent, LlmInfo, LlmPrompt } from '../shared/src/llm/index.js';
import { llmInfoSchema } from '../shared/src/report-schema.js';
import type { NpmClient } from '../shared/src/npm-client.js';
import type { OsvClient } from '../shared/src/osv-client.js';
import { propertyDescriptorSchema } from '../shared/src/property-descriptor.js';
import { soulSnapshotSchema, type SoulSnapshot } from '../shared/src/soul-snapshot.js';
import { behaviouralSpecSchema } from '../shared/src/spec-schemas.js';
import type { SandboxRequest } from './child-sandbox.js';

export type RitualStep = 'exhume' | 'inspect' | 'bind-soul' | 'resurrect' | 'verify-soul' | 'report';
export type LlmStep = 'inspect' | 'resurrect';

/** Where LLM outputs and run artifacts are kept between runs (per package@version). */
export interface RunCache {
  read(runId: string, name: string): Promise<unknown | undefined>;
  write(runId: string, name: string, value: unknown): Promise<void>;
}

export interface LocalRitualDeps {
  npm: NpmClient;
  osv: OsvClient;
  /** Builds the client for this package; `onEvent` must be wired so calls and tokens are counted. */
  createLlm(onEvent: (e: LlmEvent) => void): Promise<LlmClient>;
  sandbox(req: SandboxRequest): Promise<SoulSnapshot>;
  cache: RunCache;
  now?: () => number;
}

export interface LocalRitualOptions {
  /** Reuse cached Inspect/Resurrect outputs for the same package@version (default true). */
  reuse?: boolean;
  /** Called when a step starts, for progress output. */
  onStep?: (step: RitualStep) => void;
}

export interface LocalRitualOutcome {
  report: GraveyardReport;
  stepMs: Record<RitualStep, number>;
}

export class RitualStepError extends Error {
  constructor(
    public readonly step: RitualStep,
    cause: unknown,
  ) {
    super(`${step} failed: ${cause instanceof Error ? cause.message : String(cause)}`, { cause });
    this.name = 'RitualStepError';
  }
}

/** Job ids become directory names: keep them to the sandbox's safe alphabet. */
export function localJobId(packageName: string): string {
  return `local-${packageName.replace(/[^A-Za-z0-9_-]/g, '_')}`.slice(0, 64);
}

/** Report and cache file name for a package (scoped names keep their scope). */
export function reportFileName(packageName: string): string {
  return `${packageName.replace(/[@/]/g, '__')}.json`;
}

interface CachedOutput {
  llm: LlmInfo;
  output: unknown;
}

function parseCached(value: unknown): CachedOutput | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const v = value as Record<string, unknown>;
  const llm = llmInfoSchema.safeParse(v['llm']);
  return llm.success && 'output' in v ? { llm: llm.data, output: v['output'] } : undefined;
}

/** A client that answers from a cached output, still validated by the caller's schema. */
function replayClient(cached: CachedOutput): LlmClient {
  return {
    info: cached.llm,
    async completeJson<T>(schema: ZodType<T, ZodTypeDef, unknown>, _prompt: LlmPrompt): Promise<T> {
      return schema.parse(cached.output);
    },
  };
}

/** Wraps a live client and keeps its validated output so it can be cached. */
function recordingClient(inner: LlmClient, record: (output: unknown) => void): LlmClient {
  return {
    info: inner.info,
    async completeJson<T>(schema: ZodType<T, ZodTypeDef, unknown>, prompt: LlmPrompt, opts?: { maxTokens?: number }): Promise<T> {
      const out = await inner.completeJson(schema, prompt, opts);
      record(out);
      return out;
    },
  };
}

export async function runLocalRitual(
  packageName: string,
  deps: LocalRitualDeps,
  opts: LocalRitualOptions = {},
): Promise<LocalRitualOutcome> {
  const now = deps.now ?? Date.now;
  const started = now();
  const jobId = localJobId(packageName);
  const store = new Map<string, Buffer | string>();
  const stepMs = { exhume: 0, inspect: 0, 'bind-soul': 0, resurrect: 0, 'verify-soul': 0, report: 0 } satisfies Record<RitualStep, number>;
  const stats: RitualStats = {
    runner: 'local',
    ranAt: new Date(started).toISOString(),
    durationMs: 0,
    modelCalls: 0,
    rateLimitRetries: 0,
    tokens: { prompt: 0, output: 0, thinking: 0 },
    reusedSteps: [],
  };

  const onEvent = (e: LlmEvent) => {
    if (e.type === 'response') {
      stats.modelCalls++;
      stats.tokens.prompt += e.usage?.promptTokens ?? 0;
      stats.tokens.output += e.usage?.outputTokens ?? 0;
      stats.tokens.thinking += e.usage?.thoughtsTokens ?? 0;
    }
    if (e.type === 'retry') stats.rateLimitRetries++;
  };
  let live: LlmClient | undefined;
  const liveClient = async () => (live ??= await deps.createLlm(onEvent));

  async function step<T>(name: RitualStep, fn: () => Promise<T>): Promise<T> {
    opts.onStep?.(name);
    const t0 = now();
    try {
      return await fn();
    } catch (err) {
      throw new RitualStepError(name, err);
    } finally {
      stepMs[name] = now() - t0;
    }
  }

  const getText = (key: string): string => {
    const v = store.get(key);
    if (v === undefined) throw new Error(`missing object: ${key}`);
    return typeof v === 'string' ? v : v.toString('utf8');
  };
  const getBuffer = (key: string): Buffer => {
    const v = store.get(key);
    if (v === undefined) throw new Error(`missing object: ${key}`);
    return typeof v === 'string' ? Buffer.from(v) : v;
  };
  const putJson = (key: string, value: unknown) => {
    store.set(key, JSON.stringify(value));
    return key;
  };

  // ---- Exhume (live npm registry and OSV.dev)
  const sourceFiles: { path: string; content: string }[] = [];
  const exhumed = await step('exhume', () =>
    exhume(
      { jobId, packageName },
      {
        npm: deps.npm,
        osv: deps.osv,
        store: {
          putTarball: async (id, tarball) => {
            const key = `jobs/${id}/original/package.tgz`;
            store.set(key, tarball);
            return key;
          },
          putSourceFile: async (_id, path, content) => {
            if (isInspectableSource(path)) sourceFiles.push({ path, content: content.toString('utf8') });
          },
        },
        db: { putExhumeRecord: async () => {} },
      },
    ),
  );
  if (exhumed.status !== 'EXHUMED') throw new RitualStepError('exhume', new Error(`status ${exhumed.status}`));
  const runId = `${reportFileName(packageName).replace(/\.json$/, '')}@${exhumed.version}`;

  /** A live (recorded) or replayed client for one LLM step. */
  async function clientFor(name: LlmStep): Promise<{ client: LlmClient; save: () => Promise<void> }> {
    const cached = opts.reuse === false ? undefined : parseCached(await deps.cache.read(runId, `${name}.json`));
    if (cached !== undefined) {
      stats.reusedSteps.push(name);
      return { client: replayClient(cached), save: async () => {} };
    }
    let output: unknown;
    let recorded = false;
    const inner = await liveClient();
    return {
      client: recordingClient(inner, (o) => {
        output = o;
        recorded = true;
      }),
      save: async () => {
        if (recorded) await deps.cache.write(runId, `${name}.json`, { llm: inner.info, output });
      },
    };
  }

  // ---- Inspect (LLM call 1)
  const inspected = await step('inspect', async () => {
    const { client, save } = await clientFor('inspect');
    const result = await inspect({ jobId, packageName, version: exhumed.version }, sourceFiles, {
      llm: client,
      putSpec: async (id, spec) => putJson(`jobs/${id}/spec.json`, spec),
    });
    await save();
    return result;
  });
  await deps.cache.write(runId, 'spec.json', inspected.spec);

  // ---- Bind Soul (original code, child process)
  const bound = await step('bind-soul', () =>
    bindSoul(
      { jobId, packageName, version: exhumed.version },
      {
        getSpec: async (id) => behaviouralSpecSchema.parse(JSON.parse(getText(`jobs/${id}/spec.json`))),
        putDescriptor: async (id, d) => putJson(`jobs/${id}/properties.json`, d),
        getTarball: async (key) => getBuffer(key),
        invokeSandbox: async (p) =>
          deps.sandbox({ jobId: p.jobId, phase: p.phase, tarball: Buffer.from(p.tarballB64, 'base64'), descriptor: p.descriptor }),
        putSnapshot: async (id, s) => putJson(`jobs/${id}/soul-snapshot.json`, s),
      },
    ),
  );
  const descriptor = propertyDescriptorSchema.parse(JSON.parse(getText(bound.descriptorKey)));
  const original = soulSnapshotSchema.parse(JSON.parse(getText(bound.snapshotKey)));
  await deps.cache.write(runId, 'descriptor.json', descriptor);
  await deps.cache.write(runId, 'original-snapshot.json', original);

  // ---- Resurrect (LLM call 2)
  const resurrected = await step('resurrect', async () => {
    const { client, save } = await clientFor('resurrect');
    const result = await resurrect(
      {
        jobId,
        packageName,
        version: exhumed.version,
        spec: inspected.spec,
        vulns: exhumed.vulnerabilities.map((v) => ({ id: v.id, summary: v.summary })),
        originalFiles: sourceFiles,
      },
      {
        llm: client,
        putResurrectedFile: async (id, path, content) => void store.set(`jobs/${id}/resurrected/src/${path}`, content),
        putTarball: async (id, tarball) => {
          const key = `jobs/${id}/resurrected/package.tgz`;
          store.set(key, tarball);
          return key;
        },
        putDiff: async (id, diffJson) => putJson(`jobs/${id}/diff.json`, diffJson),
      },
    );
    await save();
    return result;
  });

  // ---- Verify Soul (resurrected code, child process, identical descriptor)
  const verification = await step('verify-soul', () =>
    verifySoul(
      {
        jobId,
        packageName,
        version: exhumed.version,
        resurrectedTarballKey: resurrected.resurrectedTarballKey,
        originalSnapshotKey: bound.snapshotKey,
      },
      {
        getDescriptor: async () => descriptor,
        getOriginalSnapshot: async () => original,
        getTarball: async (key) => getBuffer(key),
        invokeSandbox: async (p) =>
          deps.sandbox({ jobId: p.jobId, phase: p.phase, tarball: Buffer.from(p.tarballB64, 'base64'), descriptor: p.descriptor }),
        putResurrectedSnapshot: async (id, s) => putJson(`jobs/${id}/resurrected-soul-snapshot.json`, s),
        putVerification: async (id, v) => putJson(`jobs/${id}/verification.json`, v),
      },
    ),
  );
  await deps.cache.write(runId, 'resurrected-snapshot.json', JSON.parse(getText(`jobs/${jobId}/resurrected-soul-snapshot.json`)));
  await deps.cache.write(runId, 'verification.json', verification);

  // ---- Report
  const report = await step('report', async () => {
    const pipelineReport = await buildReport(
      {
        jobId,
        packageName,
        version: exhumed.version,
        lastPublishDate: exhumed.lastPublishDate,
        originalUnpackedSize: exhumed.unpackedSize,
        verification,
        resurrection: {
          removedApis: resurrected.removedApis,
          dependencyChanges: resurrected.dependencyChanges,
          resurrectedSizeBytes: resurrected.resurrectedSizeBytes,
        },
        keys: {
          spec: inspected.specKey,
          properties: bound.descriptorKey,
          diff: resurrected.diffKey,
          originalSnapshot: bound.snapshotKey,
          resurrectedSnapshot: verification.resurrectedSnapshotKey,
          resurrectedSource: `${resurrected.resurrectedPrefix}/src/`,
          badge: `jobs/${jobId}/badge.svg`,
          report: `jobs/${jobId}/soul-report.json`,
        },
        llm: { inspect: inspected.llm, resurrect: resurrected.llm },
      },
      {
        putReport: async (id, r) => putJson(`jobs/${id}/soul-report.json`, r),
        putBadge: async (id, svg, status) => {
          const key = `jobs/${id}/badge-${status}.svg`;
          store.set(key, svg);
          return key;
        },
        updateJob: async () => {},
      },
    );
    const diffDoc = JSON.parse(getText(resurrected.diffKey)) as { fullDiff: FileDiff[] };
    stats.durationMs = now() - started;
    return buildGraveyardReport({
      pipelineReport,
      descriptor,
      original,
      verification,
      vulnerabilities: exhumed.vulnerabilities.map((v) => ({ id: v.id, summary: v.summary })),
      deprecatedApis: resurrected.removedApis,
      dependencyCount: exhumed.dependencyCount,
      lastPublishDate: exhumed.lastPublishDate,
      diff: diffDoc.fullDiff,
      llm: { inspect: inspected.llm, resurrect: resurrected.llm },
      ritual: stats,
      badgeSvgRef: `/demo-badges/${reportFileName(packageName).replace(/\.json$/, '.svg')}`,
    });
  });

  return { report, stepMs };
}
