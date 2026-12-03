import { createHash } from 'node:crypto';
import { isValidPackageName } from '../../shared/src/npm-client.js';

/** Live resurrections allowed per UTC day (cost guardrail; each costs Bedrock tokens). */
export const DEFAULT_DAILY_LIMIT = 20;

/** Failed jobs may be retried; completed, running and rejected jobs never re-run. */
const RETRYABLE = new Set(['FAILED', 'FAILED_EXHUME']);

export interface JobRow {
  jobId: string;
  packageName: string;
  status: string;
}

export interface StartJobDeps {
  now(): Date;
  getJob(jobId: string): Promise<JobRow | undefined>;
  /** Atomically takes one unit of the day's quota; false when exhausted. */
  reserveQuota(day: string, limit: number): Promise<boolean>;
  /** Creates the RUNNING row; false when another request created it first. */
  createJob(row: { jobId: string; packageName: string; createdAt: string }): Promise<boolean>;
  markFailed(jobId: string, reason: string): Promise<void>;
  startExecution(name: string, input: { jobId: string; packageName: string }): Promise<void>;
}

export interface ApiResult {
  statusCode: number;
  body: Record<string, unknown>;
}

/** Deterministic id: the same package always maps to the same job (the cache key). */
export function jobIdFor(packageName: string): string {
  return createHash('sha256').update(packageName).digest('hex').slice(0, 16);
}

export function utcDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export async function startJob(
  rawName: unknown,
  deps: StartJobDeps,
  config: { dailyLimit: number } = { dailyLimit: DEFAULT_DAILY_LIMIT },
): Promise<ApiResult> {
  if (typeof rawName !== 'string' || !isValidPackageName(rawName.trim())) {
    return { statusCode: 400, body: { error: 'packageName must be a valid npm package name' } };
  }
  const packageName = rawName.trim();
  const jobId = jobIdFor(packageName);

  const existing = await deps.getJob(jobId);
  if (existing !== undefined && !RETRYABLE.has(existing.status)) {
    return { statusCode: 200, body: { jobId, cached: true, status: existing.status } };
  }

  const now = deps.now();
  if (!(await deps.reserveQuota(utcDay(now), config.dailyLimit))) {
    return {
      statusCode: 429,
      body: { error: 'Daily limit of live resurrections reached. Browse the Graveyard instead.' },
    };
  }

  const created = await deps.createJob({ jobId, packageName, createdAt: now.toISOString() });
  if (!created) {
    return { statusCode: 200, body: { jobId, cached: true, status: 'RUNNING' } };
  }

  try {
    await deps.startExecution(`${jobId}-${now.getTime()}`, { jobId, packageName });
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    await deps.markFailed(jobId, `could not start the ritual: ${reason}`);
    throw err;
  }
  return { statusCode: 202, body: { jobId, cached: false, status: 'RUNNING', step: 'exhume' } };
}
