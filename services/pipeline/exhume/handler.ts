import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, PutCommand } from '@aws-sdk/lib-dynamodb';
import {
  createNpmClient,
  createOsvClient,
  type ExhumeJobRecord,
  type ExtractedFile,
} from '../../shared/src/index.js';
import { exhume, ExhumeRejectionError, type PackageStore, type JobsDb } from './logic.js';

interface ExhumeEvent {
  jobId: string;
  packageName: string;
}

const s3 = new S3Client({});
const doc = DynamoDBDocumentClient.from(new DynamoDBClient({}));

function env(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === '') {
    throw new Error(`missing required environment variable: ${name}`);
  }
  return value;
}

function createS3Store(bucket: string): PackageStore {
  return {
    async putTarball(jobId, tarball) {
      const key = `jobs/${jobId}/original/package.tgz`;
      await s3.send(
        new PutObjectCommand({ Bucket: bucket, Key: key, Body: tarball }),
      );
      return key;
    },
    async putSourceFile(jobId, relativePath, content) {
      await s3.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: `jobs/${jobId}/original/src/${relativePath}`,
          Body: content,
        }),
      );
    },
  };
}

function createDynamoJobs(table: string): JobsDb {
  return {
    async putExhumeRecord(record: ExhumeJobRecord) {
      await doc.send(
        new PutCommand({ TableName: table, Item: record }),
      );
    },
  };
}

export const handler = async (event: ExhumeEvent) => {
  const bucket = env('BUCKET_NAME');
  const table = env('JOBS_TABLE');

  try {
    return await exhume(event, {
      npm: createNpmClient(),
      osv: createOsvClient(),
      store: createS3Store(bucket),
      db: createDynamoJobs(table),
    });
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    const status = ExhumeRejectionError.isOversize(err)
      ? 'REJECTED_OVERSIZE'
      : 'FAILED_EXHUME';
    // Record the failure, then rethrow so Step Functions' Catch can route it.
    await doc
      .send(
        new PutCommand({
          TableName: table,
          Item: {
            jobId: event.jobId,
            packageName: event.packageName,
            status,
            failureReason: reason,
            exhumedAt: new Date().toISOString(),
          },
        }),
      )
      .catch(() => {});
    throw err;
  }
};
