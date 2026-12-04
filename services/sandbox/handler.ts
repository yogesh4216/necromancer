/**
 * Sandbox Lambda: the ONLY place untrusted package code executes.
 * IAM role (enforced in CDK): CloudWatch Logs, nothing else.
 * It never touches S3 — the tarball arrives in the invoke payload.
 */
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
import { exportsView } from './module-exports.js';
import { runSoul } from './soul-runner.js';
import { materializePackage } from './package-setup.js';
import { isSafeJobId, scrubCredentials } from './scrub-env.js';

/**
 * Sandbox Lambda: the ONLY place untrusted package code executes.
 * IAM role (enforced in CDK): CloudWatch Logs, nothing else.
 */
export interface SandboxEvent {
  jobId: string;
  phase: 'original' | 'resurrected';
  /** The package tarball, base64. The sandbox has NO S3 access. */
  tarballB64: string;
  descriptor: PropertyDescriptor;
}

/** Wall-clock budget for running the properties (ms). */
export const SOUL_RUN_BUDGET_MS = 40_000;

export const handler = async (event: SandboxEvent) => {
  const started = Date.now();
  if (!isSafeJobId(event.jobId)) throw new Error('invalid jobId');
  // Package code is imported in-process below: remove runtime credentials first.
  scrubCredentials(process.env);
  const tarball = Buffer.from(event.tarballB64, 'base64');
  const { rootDir } = await materializePackage(tarball, event.jobId);
  const descriptor: PropertyDescriptor = event.descriptor;

  const wanted = descriptor.properties.map((p) => p.functionName);
  const results = await runSoul(descriptor, {
    loadModule: async (entry) =>
      exportsView(await import(pathToFileURL(join(rootDir, entry)).href), wanted),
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
