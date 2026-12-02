import { describe, expect, it, vi } from 'vitest';
import type { BehaviouralSpec } from '../../shared/src/spec-schemas.js';
import type { PropertyDescriptor, SoulSnapshot } from '../../shared/src/index.js';
import { bindSoul } from './logic.js';

const spec: BehaviouralSpec = {
  package: 'dead-pkg',
  version: '2.0.0',
  entryPoint: 'package/index.js',
  functions: [
    {
      name: 'add',
      purpose: 'adds',
      params: [
        { name: 'a', type: 'integer' },
        { name: 'b', type: 'integer' },
      ],
      returns: { type: 'integer' },
      edgeCases: [],
    },
    {
      name: 'shout',
      purpose: 'shouts',
      params: [{ name: 's', type: 'string' }],
      returns: { type: 'string' },
      edgeCases: [],
    },
  ],
};

const snapshot: SoulSnapshot = {
  jobId: 'job-1',
  phase: 'original',
  seed: 424242,
  numRuns: 50,
  results: [
    { propertyId: 'prop-0-add', functionName: 'add', propertySeed: 424242, samples: Array.from({ length: 50 }, (_, i) => ({ input: [i, i + 1], output: 2 * i + 1 })) },
    { propertyId: 'prop-1-shout', functionName: 'shout', propertySeed: 424243, samples: [], error: 'entry has no exported function named "shout"', skipped: false },
  ],
  finishedAt: '2026-01-01T00:00:00.000Z',
  durationMs: 1234,
};

function makeDeps() {
  const stored: Record<string, string> = {};
  const invoked: unknown[] = [];
  const deps = {
    getSpec: vi.fn(async () => spec),
    getTarball: vi.fn(async () => Buffer.from('tarball-bytes')),
    putDescriptor: vi.fn(async (jobId: string, d: PropertyDescriptor) => {
      stored.descriptor = JSON.stringify(d);
      return `jobs/${jobId}/properties.json`;
    }),
    invokeSandbox: vi.fn(async (payload: { descriptor: PropertyDescriptor; tarballB64: string; phase: string }) => {
      invoked.push(payload);
      return snapshot;
    }),
    putSnapshot: vi.fn(async (jobId: string, s: SoulSnapshot) => {
      stored.snapshot = JSON.stringify(s);
      return `jobs/${jobId}/soul-snapshot.json`;
    }),
  };
  return { deps, stored, invoked };
}

describe('bindSoul', () => {
  it('builds and stores the descriptor, invokes the sandbox, stores the snapshot', async () => {
    const { deps, stored, invoked } = makeDeps();
    const result = await bindSoul(
      { jobId: 'job-1', packageName: 'dead-pkg', version: '2.0.0' },
      deps,
    );

    expect(result.propertiesBound).toBe(2);
    expect(result.samplesRecorded).toBe(50);
    expect(result.errors).toEqual([
      { propertyId: 'prop-1-shout', error: 'entry has no exported function named "shout"' },
    ]);
    expect(result.descriptorKey).toBe('jobs/job-1/properties.json');
    expect(result.snapshotKey).toBe('jobs/job-1/soul-snapshot.json');

    const payload = invoked[0] as { jobId: string; phase: string; tarballB64: string; descriptor: PropertyDescriptor };
    expect(payload.jobId).toBe('job-1');
    expect(payload.phase).toBe('original');
    expect(payload.tarballB64).toBe(Buffer.from('tarball-bytes').toString('base64'));
    expect(payload.descriptor.properties.map((p) => p.functionName)).toEqual(['add', 'shout']);
    expect(payload.descriptor.seed).toBe(424242);

    // descriptor persisted (replayable for verify) and snapshot stored
    expect(JSON.parse(stored.descriptor!).properties).toHaveLength(2);
    expect(JSON.parse(stored.snapshot!).results).toHaveLength(2);
  });

  it('calls the sandbox exactly once with the original phase', async () => {
    const { deps } = makeDeps();
    await bindSoul({ jobId: 'job-1', packageName: 'dead-pkg', version: '2.0.0' }, deps);
    expect(deps.invokeSandbox).toHaveBeenCalledTimes(1);
  });

  it('fails loudly when the spec cannot be loaded', async () => {
    const { deps } = makeDeps();
    deps.getSpec = vi.fn(async () => {
      throw new Error('spec not found for job job-1');
    });
    await expect(
      bindSoul({ jobId: 'job-1', packageName: 'dead-pkg', version: '2.0.0' }, deps),
    ).rejects.toThrow('spec not found');
    expect(deps.invokeSandbox).not.toHaveBeenCalled();
  });
});
