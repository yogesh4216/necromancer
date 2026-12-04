import { z } from 'zod';
import type { FileDiff } from './diff.js';
import type { PropertyDescriptor } from './property-descriptor.js';
import {
  dependencyChangeSchema,
  rejectedDependencyChangeSchema,
  reportLlmSchema,
  soulDivergenceSchema,
  type ReportLlm,
  type SoulReport,
  type VerificationResult,
} from './report-schema.js';
import type { SoulSnapshot } from './soul-snapshot.js';

/**
 * The report shape the web app renders (demo-data/reports/*.json). It is the pipeline's
 * Soul Report plus the evidence the page shows: per-property results, the vulnerabilities,
 * the diff. `apps/web/lib/types.ts` mirrors this schema.
 */
export const graveyardReportSchema = z.object({
  jobId: z.string().min(1),
  packageName: z.string().min(1),
  version: z.string().min(1),
  status: z.enum(['RESURRECTED', 'SOUL_CORRUPTED', 'PENDING', 'FAILED']),
  /** True only for hand-written samples, never for pipeline output. */
  synthetic: z.boolean().optional(),
  note: z.string().optional(),
  dependencyCount: z.number().int().nonnegative().optional(),
  lastPublishDate: z.string().nullable(),
  metrics: z.object({
    vulnerabilitiesRemoved: z.number().int().nonnegative(),
    deprecatedApisRemoved: z.number().int().nonnegative(),
    dependencyChanges: z.array(dependencyChangeSchema),
    propertiesTotal: z.number().int().nonnegative(),
    propertiesPassed: z.number().int().nonnegative(),
    propertiesFailed: z.number().int().nonnegative(),
    sizeBeforeBytes: z.number().int().nonnegative(),
    sizeAfterBytes: z.number().int().nonnegative(),
    yearsDead: z.number().nonnegative(),
  }),
  properties: z.array(
    z.object({
      id: z.string(),
      functionName: z.string(),
      params: z.array(z.object({ name: z.string(), kind: z.string() })),
      status: z.enum(['passed', 'failed', 'pending']),
      samples: z.number().int().nonnegative(),
      notes: z.array(z.string()),
      divergence: z
        .object({
          input: z.array(z.unknown()),
          originalOutput: z.unknown(),
          resurrectedOutput: z.unknown(),
          detail: z.string().optional(),
        })
        .optional(),
    }),
  ),
  divergences: z.array(soulDivergenceSchema),
  /** Dependency changes the model claimed that were not accepted, with the reason. */
  rejectedDependencyChanges: z.array(rejectedDependencyChangeSchema).optional(),
  vulnerabilities: z.array(z.object({ id: z.string(), summary: z.string(), addressedBy: z.string().optional() })),
  deprecatedApis: z.array(z.string()),
  diff: z.array(
    z.object({
      path: z.string(),
      oldLanguage: z.string().optional(),
      newLanguage: z.string().optional(),
      lines: z.array(z.object({ op: z.enum(['equal', 'added', 'removed']), line: z.string() })),
    }),
  ),
  badgeStatus: z.enum(['verified', 'corrupted']),
  badgeSvgRef: z.string(),
  llm: reportLlmSchema.optional(),
  /** How the report was produced. Present on every report written by the local runner. */
  ritual: z
    .object({
      runner: z.literal('local'),
      ranAt: z.string(),
      durationMs: z.number().nonnegative(),
      modelCalls: z.number().int().nonnegative(),
      rateLimitRetries: z.number().int().nonnegative(),
      tokens: z.object({
        prompt: z.number().int().nonnegative(),
        output: z.number().int().nonnegative(),
        thinking: z.number().int().nonnegative(),
      }),
      reusedSteps: z.array(z.enum(['inspect', 'resurrect'])),
    })
    .optional(),
});
export type GraveyardReport = z.infer<typeof graveyardReportSchema>;
export type RitualStats = NonNullable<GraveyardReport['ritual']>;

/** Lines of diff kept per file, so a big rewrite cannot bloat the static site. */
export const MAX_DIFF_LINES_PER_FILE = 1500;

export interface GraveyardInput {
  pipelineReport: SoulReport;
  descriptor: PropertyDescriptor;
  original: SoulSnapshot;
  verification: VerificationResult;
  vulnerabilities: { id: string; summary: string }[];
  deprecatedApis: string[];
  dependencyCount: number;
  lastPublishDate: string | null;
  diff: FileDiff[];
  llm: ReportLlm;
  ritual: RitualStats;
  badgeSvgRef: string;
}

const extOf = (path: string) => /\.([a-z0-9]+)$/i.exec(path)?.[1];

/** Pure: assemble the web report from the outputs of the real pipeline steps. */
export function buildGraveyardReport(input: GraveyardInput): GraveyardReport {
  const r = input.pipelineReport;
  const verified = r.status === 'RESURRECTED';
  const samplesBy = new Map(input.original.results.map((x) => [x.propertyId, x.samples.length]));
  const firstDivergence = new Map<string, (typeof input.verification.divergences)[number]>();
  for (const d of input.verification.divergences) if (!firstDivergence.has(d.propertyId)) firstDivergence.set(d.propertyId, d);

  const addressedBy = new Map<string, string>();
  for (const c of r.metrics.dependencyChanges) {
    if (c.action === 'add') continue;
    for (const id of c.vulnIds) addressedBy.set(id, `${c.action} ${c.name}${c.version ? ` → ${c.version}` : ''}`);
  }

  const { provider, model } = input.llm.resurrect;
  return graveyardReportSchema.parse({
    jobId: r.jobId,
    packageName: r.packageName,
    version: r.version,
    status: r.status,
    synthetic: false,
    note:
      `Real run of the full ritual on ${input.ritual.ranAt.slice(0, 10)} with the local runner ` +
      `(${provider} / ${model}; package code ran in an isolated child process).`,
    dependencyCount: input.dependencyCount,
    lastPublishDate: input.lastPublishDate,
    metrics: r.metrics,
    properties: input.descriptor.properties.map((p) => {
      const d = firstDivergence.get(p.id);
      return {
        id: p.id,
        functionName: p.functionName,
        params: p.params.map((x) => ({ name: x.name, kind: x.kind })),
        status: d === undefined ? 'passed' : 'failed',
        samples: samplesBy.get(p.id) ?? 0,
        notes: p.notes,
        ...(d !== undefined
          ? {
              divergence: {
                input: d.input ?? [],
                originalOutput: d.originalOutput,
                resurrectedOutput: d.resurrectedOutput,
                detail: d.detail ?? (d.kind === 'output' ? undefined : d.kind),
              },
            }
          : {}),
      };
    }),
    divergences: r.divergences,
    ...(r.rejectedDependencyChanges !== undefined && r.rejectedDependencyChanges.length > 0
      ? { rejectedDependencyChanges: r.rejectedDependencyChanges }
      : {}),
    vulnerabilities: input.vulnerabilities.map((v) => {
      const by = addressedBy.get(v.id);
      return { id: v.id, summary: v.summary, ...(by !== undefined ? { addressedBy: by } : {}) };
    }),
    deprecatedApis: input.deprecatedApis,
    diff: input.diff.map((f) => {
      const ext = extOf(f.path);
      const lines = f.lines.map((l) => ({ op: l.op, line: l.line }));
      const kept = lines.slice(0, MAX_DIFF_LINES_PER_FILE);
      if (lines.length > kept.length) {
        kept.push({ op: 'equal', line: `… ${lines.length - kept.length} more lines not shown` });
      }
      return { path: f.path, ...(ext !== undefined ? { newLanguage: ext } : {}), lines: kept };
    }),
    badgeStatus: verified ? 'verified' : 'corrupted',
    badgeSvgRef: input.badgeSvgRef,
    llm: input.llm,
    ritual: input.ritual,
  });
}
