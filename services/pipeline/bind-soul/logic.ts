import {
  type BehaviouralSpec,
} from '../../shared/src/spec-schemas.js';
import {
  buildPropertyDescriptor,
  type PropertyDescriptor,
} from '../../shared/src/property-descriptor.js';
import type { SoulSnapshot } from '../../shared/src/soul-snapshot.js';

export interface BindSoulDeps {
  getSpec(jobId: string): Promise<BehaviouralSpec>;
  putDescriptor(jobId: string, descriptor: PropertyDescriptor): Promise<string>;
  getTarball(key: string): Promise<Buffer>;
  invokeSandbox(payload: {
    jobId: string;
    phase: 'original';
    tarballB64: string;
    descriptor: PropertyDescriptor;
  }): Promise<SoulSnapshot>;
  putSnapshot(jobId: string, snapshot: SoulSnapshot): Promise<string>;
}

export interface BindSoulResult {
  jobId: string;
  propertiesBound: number;
  samplesRecorded: number;
  errors: { propertyId: string; error: string }[];
  descriptorKey: string;
  snapshotKey: string;
}

/**
 * Bind the soul: spec → property descriptor → sandbox run against the
 * ORIGINAL code → snapshot stored. Pure orchestration, injected effects.
 */
export async function bindSoul(
  input: { jobId: string; packageName: string; version: string },
  deps: BindSoulDeps,
): Promise<BindSoulResult> {
  const spec = await deps.getSpec(input.jobId);
  const descriptor = buildPropertyDescriptor(spec);

  const descriptorKey = await deps.putDescriptor(input.jobId, descriptor);

  // The sandbox has no S3 access: hand it the tarball in the payload.
  const tarball = await deps.getTarball(`jobs/${input.jobId}/original/package.tgz`);
  const snapshot = await deps.invokeSandbox({
    jobId: input.jobId,
    phase: 'original',
    tarballB64: tarball.toString('base64'),
    descriptor,
  });

  const snapshotKey = await deps.putSnapshot(input.jobId, snapshot);

  return {
    jobId: input.jobId,
    propertiesBound: descriptor.properties.length,
    samplesRecorded: snapshot.results.reduce((n, r) => n + r.samples.length, 0),
    errors: snapshot.results
      .filter((r) => r.error !== undefined)
      .map((r) => ({ propertyId: r.propertyId, error: r.error! })),
    descriptorKey,
    snapshotKey,
  };
}
