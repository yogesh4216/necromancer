import {
  compareSouls,
  type PropertyDescriptor,
  type SoulSnapshot,
  type VerificationResult,
} from '../../shared/src/index.js';

export interface VerifySoulDeps {
  getDescriptor(jobId: string): Promise<PropertyDescriptor>;
  getOriginalSnapshot(jobId: string): Promise<SoulSnapshot>;
  getTarball(key: string): Promise<Buffer>;
  invokeSandbox(payload: {
    jobId: string;
    phase: 'resurrected';
    tarballB64: string;
    descriptor: PropertyDescriptor;
  }): Promise<SoulSnapshot>;
  putResurrectedSnapshot(jobId: string, snapshot: SoulSnapshot): Promise<string>;
  putVerification(jobId: string, verification: VerificationResult): Promise<string>;
}

/**
 * Verify the soul: replay the exact same descriptor against the
 * resurrected code, then differentially compare the snapshots.
 */
export async function verifySoul(
  input: {
    jobId: string;
    packageName: string;
    version: string;
    resurrectedTarballKey: string;
    originalSnapshotKey: string;
  },
  deps: VerifySoulDeps,
): Promise<VerificationResult> {
  const descriptor = await deps.getDescriptor(input.jobId);
  const original = await deps.getOriginalSnapshot(input.jobId);

  // The sandbox has no S3 access: hand it the resurrected tarball in the payload.
  const tarball = await deps.getTarball(input.resurrectedTarballKey);
  const resurrected = await deps.invokeSandbox({
    jobId: input.jobId,
    phase: 'resurrected',
    tarballB64: tarball.toString('base64'),
    descriptor,
  });

  const resurrectedSnapshotKey = await deps.putResurrectedSnapshot(
    input.jobId,
    resurrected,
  );

  const comparison = compareSouls(original, resurrected);

  const verification: VerificationResult = {
    jobId: input.jobId,
    status: comparison.verified ? 'SOUL_VERIFIED' : 'SOUL_CORRUPTED',
    propertiesTotal: comparison.propertiesTotal,
    propertiesPassed: comparison.propertiesPassed,
    propertiesFailed: comparison.propertiesFailed,
    divergences: comparison.divergences,
    originalSnapshotKey: input.originalSnapshotKey,
    resurrectedSnapshotKey,
  };

  const key = await deps.putVerification(input.jobId, verification);
  void key;
  return verification;
}
