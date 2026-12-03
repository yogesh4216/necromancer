import fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import { jobIdFor, startJob, utcDay, type JobRow, type StartJobDeps } from './logic.js';

const NOW = new Date('2026-03-04T10:00:00.000Z');

function makeDeps(opts: { existing?: JobRow; quotaOk?: boolean; created?: boolean } = {}) {
  const started: { name: string; input: unknown }[] = [];
  const deps: StartJobDeps = {
    now: () => NOW,
    getJob: vi.fn(async () => opts.existing),
    reserveQuota: vi.fn(async () => opts.quotaOk ?? true),
    createJob: vi.fn(async () => opts.created ?? true),
    markFailed: vi.fn(async () => {}),
    startExecution: vi.fn(async (name, input) => void started.push({ name, input })),
  };
  return { deps, started };
}

describe('startJob', () => {
  it('starts a ritual for a new package and reports 202', async () => {
    const { deps, started } = makeDeps();
    const res = await startJob('safe-eval', deps);
    const jobId = jobIdFor('safe-eval');
    expect(res).toEqual({
      statusCode: 202,
      body: { jobId, cached: false, status: 'RUNNING', step: 'exhume' },
    });
    expect(started).toEqual([
      { name: `${jobId}-${NOW.getTime()}`, input: { jobId, packageName: 'safe-eval' } },
    ]);
    expect(deps.reserveQuota).toHaveBeenCalledWith('2026-03-04', 20);
  });

  it.each(['RESURRECTED', 'SOUL_CORRUPTED', 'RUNNING', 'REJECTED_OVERSIZE'])(
    'serves a cached %s job without spending quota or starting anything',
    async (status) => {
      const jobId = jobIdFor('hoek');
      const { deps, started } = makeDeps({ existing: { jobId, packageName: 'hoek', status } });
      const res = await startJob('hoek', deps);
      expect(res).toEqual({ statusCode: 200, body: { jobId, cached: true, status } });
      expect(deps.reserveQuota).not.toHaveBeenCalled();
      expect(started).toHaveLength(0);
    },
  );

  it.each(['FAILED', 'FAILED_EXHUME'])('retries a %s job (and spends quota)', async (status) => {
    const jobId = jobIdFor('hoek');
    const { deps, started } = makeDeps({ existing: { jobId, packageName: 'hoek', status } });
    const res = await startJob('hoek', deps);
    expect(res.statusCode).toBe(202);
    expect(deps.reserveQuota).toHaveBeenCalledTimes(1);
    expect(started).toHaveLength(1);
  });

  it('returns 429 and starts nothing when the daily quota is exhausted', async () => {
    const { deps, started } = makeDeps({ quotaOk: false });
    const res = await startJob('xmldom', deps);
    expect(res.statusCode).toBe(429);
    expect(deps.createJob).not.toHaveBeenCalled();
    expect(started).toHaveLength(0);
  });

  it('does not start a second execution when another request won the race', async () => {
    const { deps, started } = makeDeps({ created: false });
    const res = await startJob('xmldom', deps);
    expect(res.statusCode).toBe(200);
    expect(res.body.cached).toBe(true);
    expect(started).toHaveLength(0);
  });

  it('marks the job FAILED and rethrows when the state machine cannot start', async () => {
    const { deps } = makeDeps();
    deps.startExecution = vi.fn(async () => {
      throw new Error('StateMachineDoesNotExist');
    });
    await expect(startJob('lodash.set', deps)).rejects.toThrow('StateMachineDoesNotExist');
    expect(deps.markFailed).toHaveBeenCalledWith(
      jobIdFor('lodash.set'),
      expect.stringContaining('StateMachineDoesNotExist'),
    );
  });

  it('honours a configured daily limit', async () => {
    const { deps } = makeDeps();
    await startJob('hoek', deps, { dailyLimit: 3 });
    expect(deps.reserveQuota).toHaveBeenCalledWith('2026-03-04', 3);
  });

  it('rejects anything that is not a valid npm name before touching any dependency', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.oneof(
          fc.constant(undefined),
          fc.constant(null),
          fc.integer(),
          fc.constant(''),
          fc.constant('../etc/passwd'),
          fc.constant('UPPER'),
          fc.string().filter((s) => /[\s/\\?#%]/.test(s.trim()) && !s.trim().startsWith('@')),
        ),
        async (name) => {
          const { deps } = makeDeps();
          const res = await startJob(name, deps);
          expect(res.statusCode).toBe(400);
          expect(deps.getJob).not.toHaveBeenCalled();
          expect(deps.reserveQuota).not.toHaveBeenCalled();
        },
      ),
    );
  });
});

describe('jobIdFor', () => {
  it('is deterministic, 16 hex characters, and differs between packages', () => {
    fc.assert(
      fc.property(fc.stringMatching(/^[a-z][a-z0-9-]{0,20}$/), (name) => {
        expect(jobIdFor(name)).toBe(jobIdFor(name));
        expect(jobIdFor(name)).toMatch(/^[0-9a-f]{16}$/);
      }),
    );
    expect(jobIdFor('hoek')).not.toBe(jobIdFor('safe-eval'));
  });

  it('utcDay formats the UTC calendar day', () => {
    expect(utcDay(new Date('2026-12-31T23:59:59.999Z'))).toBe('2026-12-31');
  });
});
