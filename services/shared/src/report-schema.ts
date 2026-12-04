import { z } from 'zod';
import { PROVIDER_NAMES } from './llm/types.js';

/** Which provider and model ran an LLM step. The single definition (R11). */
export const llmInfoSchema = z.object({
  provider: z.enum(PROVIDER_NAMES),
  model: z.string().min(1).max(200),
});

/** The models behind a Soul Report: one for Inspect (the spec), one for Resurrect (the code). */
export const reportLlmSchema = z.object({
  inspect: llmInfoSchema,
  resurrect: llmInfoSchema,
});
export type ReportLlm = z.infer<typeof reportLlmSchema>;

/** What the Resurrect step's Bedrock call must return. */
export const dependencyChangeSchema = z.object({
  name: z.string().min(1),
  action: z.enum(['add', 'remove', 'replace', 'upgrade']),
  version: z.string().optional(),
  reason: z.string().min(1),
  vulnIds: z.array(z.string()).default([]),
});
export type DependencyChange = z.infer<typeof dependencyChangeSchema>;

export const rejectedDependencyChangeSchema = z.object({ change: dependencyChangeSchema, reason: z.string() });

export const resurrectionOutputSchema = z.object({
  files: z
    .array(
      z.object({
        path: z.string().min(1).max(300),
        content: z.string(),
        language: z.string().optional(),
      }),
    )
    .min(1)
    .max(200),
  removedApis: z.array(z.string()).default([]),
  dependencyChanges: z.array(dependencyChangeSchema).max(50).default([]),
  notes: z.string().default(''),
});
export type ResurrectionOutput = z.infer<typeof resurrectionOutputSchema>;

export const soulDivergenceSchema = z
  .object({
    propertyId: z.string(),
    functionName: z.string(),
    kind: z.enum([
      'output',
      'input-sequence',
      'seed-mismatch',
      'missing-property',
      'errored-property',
    ]),
    input: z.array(z.unknown()).optional(),
    originalOutput: z.unknown().optional(),
    resurrectedOutput: z.unknown().optional(),
    detail: z.string().optional(),
  });
export type ReportDivergence = z.infer<typeof soulDivergenceSchema>;

export const verificationResultSchema = z
  .object({
    jobId: z.string(),
    status: z.enum(['SOUL_VERIFIED', 'SOUL_CORRUPTED']),
    propertiesTotal: z.number().int().nonnegative(),
    propertiesPassed: z.number().int().nonnegative(),
    propertiesFailed: z.number().int().nonnegative(),
    divergences: z.array(soulDivergenceSchema).max(200),
    originalSnapshotKey: z.string(),
    resurrectedSnapshotKey: z.string(),
  })
  .passthrough();
export type VerificationResult = z.infer<typeof verificationResultSchema>;

export const soulReportSchema = z
  .object({
    jobId: z.string(),
    packageName: z.string(),
    version: z.string(),
    status: z.enum(['RESURRECTED', 'SOUL_CORRUPTED']),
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
    divergences: z.array(soulDivergenceSchema).max(200),
    /** Dependency changes the model claimed that were not accepted (see checkDependencyChanges). */
    rejectedDependencyChanges: z.array(rejectedDependencyChangeSchema).optional(),
    /** Optional so reports written before R11 still validate; new reports always have it. */
    llm: reportLlmSchema.optional(),
    keys: z.object({
      spec: z.string(),
      properties: z.string(),
      diff: z.string(),
      originalSnapshot: z.string(),
      resurrectedSnapshot: z.string(),
      resurrectedSource: z.string(),
      badge: z.string(),
      report: z.string(),
    }),
    createdAt: z.string(),
  })
  .passthrough();
export type SoulReport = z.infer<typeof soulReportSchema>;

/** Convert the last-publish date into "years dead" (one decimal). */
export function yearsDead(lastPublishDate: string | null, now = new Date()): number {
  if (lastPublishDate === null) return 0;
  const then = new Date(lastPublishDate);
  if (Number.isNaN(then.getTime())) return 0;
  return Math.max(0, Math.round(((now.getTime() - then.getTime()) / (365.25 * 86_400_000)) * 10) / 10);
}
