import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { z } from 'zod';
import {
  llmInfoSchema,
  rejectedDependencyChangeSchema,
  type SoulReport,
  type VerificationResult,
  type ResurrectionOutput,
} from '../../shared/src/index.js';
import { buildReport } from './logic.js';

interface RitualState {
  jobId: string;
  packageName: string;
  version: string;
  /** From exhume (carried through the state machine). */
  lastPublishDate: string | null;
  unpackedSize: number;
  /** From resurrect. */
  removedApis: string[];
  dependencyChanges: ResurrectionOutput['dependencyChanges'];
  rejectedDependencyChanges: unknown;
  resurrectedSizeBytes: number;
  resurrectedTarballKey: string;
  sourcePrefix: string;
  tarballKey: string;
  specKey: string;
  /** From verify-soul. */
  verification: VerificationResult;
  verificationKeys: { originalSnapshotKey: string; resurrectedSnapshotKey: string };
  /** From inspect and resurrect: which provider and model ran each step. */
  inspectLlm: unknown;
  resurrectLlm: unknown;
}

const s3 = new S3Client({});
const doc = DynamoDBDocumentClient.from(new DynamoDBClient({}));

function env(name: string): string {
  const v = process.env[name];
  if (v === undefined || v === '') throw new Error(`missing ${name}`);
  return v;
}

export const handler = async (state: RitualState) => {
  const bucket = env('BUCKET_NAME');
  const table = env('JOBS_TABLE');

  const report = await buildReport(
    {
      jobId: state.jobId,
      packageName: state.packageName,
      version: state.version,
      lastPublishDate: state.lastPublishDate,
      originalUnpackedSize: state.unpackedSize,
      verification: state.verification,
      // Validated: these arrive through the state machine, not from typed code.
      llm: {
        inspect: llmInfoSchema.parse(state.inspectLlm),
        resurrect: llmInfoSchema.parse(state.resurrectLlm),
      },
      resurrection: {
        removedApis: state.removedApis,
        dependencyChanges: state.dependencyChanges,
        // Validated: it arrives through the state machine, not from typed code.
        rejectedDependencyChanges: z.array(rejectedDependencyChangeSchema).parse(state.rejectedDependencyChanges),
        resurrectedSizeBytes: state.resurrectedSizeBytes,
      },
      keys: {
        spec: state.specKey,
        properties: `jobs/${state.jobId}/properties.json`,
        diff: `jobs/${state.jobId}/diff.json`,
        originalSnapshot: state.verificationKeys.originalSnapshotKey,
        resurrectedSnapshot: state.verificationKeys.resurrectedSnapshotKey,
        resurrectedSource: `jobs/${state.jobId}/resurrected/src/`,
        badge: `jobs/${state.jobId}/badge.svg`,
        report: `jobs/${state.jobId}/soul-report.json`,
      },
    },
    {
      putReport: async (jobId, r: SoulReport) => {
        const key = `jobs/${jobId}/soul-report.json`;
        await s3.send(
          new PutObjectCommand({
            Bucket: bucket,
            Key: key,
            Body: JSON.stringify(r, null, 2),
            ContentType: 'application/json',
          }),
        );
        return key;
      },
      putBadge: async (jobId, svg, status) => {
        const key = `jobs/${jobId}/badge-${status}.svg`;
        await s3.send(
          new PutObjectCommand({
            Bucket: bucket,
            Key: key,
            Body: svg,
            ContentType: 'image/svg+xml',
          }),
        );
        return key;
      },
      updateJob: async (jobId, status, reportKey) => {
        await doc.send(
          new UpdateCommand({
            TableName: table,
            Key: { jobId },
            UpdateExpression: 'SET #s = :s, reportKey = :r, reportedAt = :t',
            ExpressionAttributeNames: { '#s': 'status' },
            ExpressionAttributeValues: {
              ':s': status,
              ':r': reportKey,
              ':t': new Date().toISOString(),
            },
          }),
        );
      },
    },
  );

  return {
    jobId: state.jobId,
    status: report.status,
    metrics: report.metrics,
    divergences: report.divergences.length,
    badgeKey: report.keys.badge,
    reportKey: report.keys.report,
  };
};
