import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import {
  type PropertyDescriptor,
} from '../shared/src/property-descriptor.js';
import {
  type SoulSnapshot,
  soulSnapshotSchema,
} from '../shared/src/soul-snapshot.js';
import { runSoul } from './soul-runner.js';
import { materializePackage } from './package-setup.js';

/**
 * Sandbox Lambda: the ONLY place untrusted package code executes.
 * IAM role (enforced in CDK): CloudWatch Logs, nothing else.
 */
export interface SandboxEvent {
  jobId: string;
  phase: 'original' | 'resurrected';
  tarballKey: string;
  descriptor: PropertyDescriptor;
}

const s3 = new S3Client({});

/** Wall-clock budget for running the properties (ms). */
export const SOUL_RUN_BUDGET_MS = 40_000;

async function downloadTarball(bucket: string, key: string): Promise<Buffer> {
  const res = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
  const bytes = await res.Body?.transformToByteArray();
  if (!bytes) throw new Error(`empty S3 object: ${key}`);
  return Buffer.from(bytes);
}

export const handler = async (event: SandboxEvent) => {
  const bucket = process.env.BUCKET_NAME;
  if (bucket === undefined) throw new Error('missing BUCKET_NAME');

  const started = Date.now();
  const tarball = await downloadTarball(bucket, event.tarballKey);
  const { rootDir } = await materializePackage(tarball, event.jobId);
  const descriptor: PropertyDescriptor = event.descriptor;

  const results = await runSoul(descriptor, {
    loadModule: async (entry) =>
      import(pathToFileURL(join(rootDir, entry)).href),
    deadline: started + SOUL_RUN_BUDGET_MS,
  });

  const snapshot: SoulSnapshot = {
    jobId: event.jobId,
    phase: event.phase,
    seed: descriptor.seed,
    numRuns: descriptor.numRuns,
    results,
    finishedAt: new Date().toISOString(),
    durationMs: Date.now() - started,
  };
  return soulSnapshotSchema.parse(snapshot);
};

/** Deterministic job id helper (reused by callers). */
export function stableJobId(packageName: string, version: string): string {
  return createHash('sha256').update(`${packageName}@${version}`).digest('hex').slice(0, 16);
}
