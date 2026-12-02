import { describe, expect, it, vi } from 'vitest';
import {
  buildPropertyDescriptor,
  type PropertyDescriptor,
  type SoulSnapshot,
  type BehaviouralSpec,
} from '../../shared/src/index.js';
import { verifySoul } from './logic.js';

const spec = {
  package: 'dead-pkg',
  version: '2.0.0',
  entryPoint: 'package/index.js',
  functions: [
    {
      name: 'add',
      purpose: 'adds',
      params: [
        { name: 'a', type: 'integer' as const },
        { name: 'b', type: 'integer' as const },
      ],
      returns: { type: 'integer' as const },
      edgeCases: [],
    },
  ],
} as unknown as BehaviouralSpec;

const descriptor: PropertyDescriptor = buildPropertyDescriptor(spec);

const originalSnapshot: SoulSnapshot = {
  jobId: 'job-1',
  phase: 'original',
  seed: 424242,
  numRuns: 50,
  results: [
    {
      propertyId: 'prop-0-add',
      functionName: 'add',
      propertySeed: 424242,
      samples: [
        { input: [1, 2], output: 3 },
        { input: [5, 5], output: 10 },
      ],
    },
  ],
  finishedAt: '2026-01-01T00:00:00.000Z',
  durationMs: 5,
};

function makeDeps(mutateResurrected?: (s: SoulSnapshot) => SoulSnapshot) {
  const invoked: unknown[] = [];
  const stored: Record<string, unknown> = {};
  const deps = {
    getDescriptor: vi.fn(async () => descriptor),
    getOriginalSnapshot: vi.fn(async () => originalSnapshot),
    getTarball: vi.fn(async () => Buffer.from('resurrected-tarball')),
    invokeSandbox: vi.fn(async (payload: { phase: string; tarballB64: string; descriptor: PropertyDescriptor }) => {
      invoked.push(payload);
      let res: SoulSnapshot = {
        ...originalSnapshot,
        phase: 'resurrected',
        results: originalSnapshot.results.map((r) => ({ ...r, samples: [...r.samples] })),
      };
      if (mutateResurrected) res = mutateResurrected(res);
      return res;
    }),
    putResurrectedSnapshot: vi.fn(async (jobId: string, s: SoulSnapshot) => {
      stored.snapshot = s;
      return `jobs/${jobId}/resurrected-soul-snapshot.json`;
    }),
    putVerification: vi.fn(async (jobId: string, v: unknown) => {
      stored.verification = v;
      return `jobs/${jobId}/verification.json`;
    }),
  };
  return { deps, invoked, stored };
}

describe('verifySoul', () => {
  it('replays the same descriptor and verifies a matching soul', async () => {
    const { deps, invoked, stored } = makeDeps();
    const result = await verifySoul(
      {
        jobId: 'job-1',
        packageName: 'dead-pkg',
        version: '2.0.0',
        resurrectedTarballKey: 'jobs/job-1/resurrected/package.tgz',
        originalSnapshotKey: 'jobs/job-1/soul-snapshot.json',
      },
      deps,
    );

    const payload = invoked[0] as { phase: string; tarballB64: string; descriptor: PropertyDescriptor };
    expect(payload.phase).toBe('resurrected');
    expect(payload.tarballB64).toBe(Buffer.from('resurrected-tarball').toString('base64'));
    // THE descriptor is reused unchanged, seeds included
    expect(payload.descriptor).toEqual(descriptor);
    expect(payload.descriptor.properties[0]!.propertySeed).toBe(424242);

    expect(result.status).toBe('SOUL_VERIFIED');
    expect(result.propertiesPassed).toBe(1);
    expect(result.divergences).toHaveLength(0);
    expect(stored.verification).toMatchObject({ status: 'SOUL_VERIFIED' });
  });

  it('reports a corrupted soul with the diverging input and both outputs', async () => {
    const { deps, stored } = makeDeps((s) => ({
      ...s,
      results: s.results.map((r) => ({
        ...r,
        samples: r.samples.map((sam, i) =>
          i === 1 ? { ...sam, output: 11 } : sam,
        ),
      })),
    }));
    const result = await verifySoul(
      {
        jobId: 'job-1',
        packageName: 'dead-pkg',
        version: '2.0.0',
        resurrectedTarballKey: 'k',
        originalSnapshotKey: 'o',
      },
      deps,
    );

    expect(result.status).toBe('SOUL_CORRUPTED');
    expect(result.divergences).toHaveLength(1);
    expect(result.divergences[0]).toMatchObject({
      kind: 'output',
      input: [5, 5],
      originalOutput: 10,
      resurrectedOutput: 11,
    });
    expect(stored.verification).toMatchObject({ status: 'SOUL_CORRUPTED' });
  });

  it('requires the original snapshot to load and fails loudly otherwise', async () => {
    const { deps } = makeDeps();
    deps.getOriginalSnapshot = vi.fn(async () => {
      throw new Error('missing object: soul-snapshot.json');
    });
    await expect(
      verifySoul(
        {
          jobId: 'job-1',
          packageName: 'p',
          version: '1',
          resurrectedTarballKey: 'k',
          originalSnapshotKey: 'o',
        },
        deps,
      ),
    ).rejects.toThrow('missing object');
    expect(deps.invokeSandbox).not.toHaveBeenCalled();
  });
});
