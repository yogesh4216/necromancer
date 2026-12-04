import { z } from 'zod';

export const SOUL_SAMPLE_SCHEMA = z.object({
  /** The arguments as generated, recorded before the call. */
  input: z.array(z.unknown()),
  output: z.unknown(),
  /**
   * The arguments after the call, present only when the call changed them (e.g. a
   * `set(object, path, value)` that writes into `object`). Mutation is behaviour too.
   */
  argsAfter: z.array(z.unknown()).optional(),
});

export const SOUL_RESULT_SCHEMA = z
  .object({
    propertyId: z.string(),
    functionName: z.string(),
    propertySeed: z.number().int(),
    samples: z.array(SOUL_SAMPLE_SCHEMA),
    error: z.string().optional(),
    skipped: z.boolean().optional(),
  })
  .passthrough();

export const soulSnapshotSchema = z
  .object({
    jobId: z.string(),
    phase: z.enum(['original', 'resurrected']),
    seed: z.number().int(),
    numRuns: z.number().int(),
    results: z.array(SOUL_RESULT_SCHEMA),
    finishedAt: z.string(),
    durationMs: z.number().nonnegative(),
  })
  .passthrough();
export type SoulSnapshot = z.infer<typeof soulSnapshotSchema>;
export type SoulResult = z.infer<typeof SOUL_RESULT_SCHEMA>;
export type SoulSample = z.infer<typeof SOUL_SAMPLE_SCHEMA>;

/**
 * Deterministic JSON sanitization: anything that cannot round-trip through
 * JSON is replaced by a placeholder. undefined becomes null (JSON null),
 * so old/new snapshots stay comparable.
 */
export function sanitizeValue(value: unknown): unknown {
  if (value === undefined) return null;
  try {
    return JSON.parse(
      JSON.stringify(value, (_key, v) => {
        if (typeof v === 'bigint') return '[bigint]';
        if (typeof v === 'function') return '[function]';
        if (typeof v === 'symbol') return '[symbol]';
        return v;
      }),
    );
  } catch {
    return '[unserializable]';
  }
}
