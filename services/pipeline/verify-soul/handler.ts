import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { InvokeCommand, LambdaClient } from '@aws-sdk/client-lambda';
import {
  type PropertyDescriptor,
  type SoulSnapshot,
  type VerificationResult,
  verificationResultSchema,
} from '../../shared/src/index.js';
import { propertyDescriptorSchema } from '../../shared/src/property-descriptor.js';
import { soulSnapshotSchema } from '../../shared/src/soul-snapshot.js';
import { verifySoul } from './logic.js';

interface ResurrectStepResult {
  jobId: string;
  packageName: string;
  version: string;
  resurrectedTarballKey: string;
  sourcePrefix: string;
  specKey: string;
}

const s3 = new S3Client({});
const lambda = new LambdaClient({});

function env(name: string): string {
  const v = process.env[name];
  if (v === undefined || v === '') throw new Error(`missing ${name}`);
  return v;
}

async function getJson<T>(bucket: string, key: string, schemaParse: (raw: unknown) => T): Promise<T> {
  const res = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
  const text = await res.Body?.transformToString();
  if (text === undefined) throw new Error(`missing object: ${key}`);
  return schemaParse(JSON.parse(text));
}

export const handler = async (event: ResurrectStepResult) => {
  const bucket = env('BUCKET_NAME');
  const sandboxFunction = env('SANDBOX_FUNCTION_NAME');

  const result: VerificationResult = await verifySoul(
    {
      jobId: event.jobId,
      packageName: event.packageName,
      version: event.version,
      resurrectedTarballKey: event.resurrectedTarballKey,
      originalSnapshotKey: `jobs/${event.jobId}/soul-snapshot.json`,
    },
    {
      getDescriptor: (jobId) =>
        getJson(bucket, `jobs/${jobId}/properties.json`, (raw) =>
          propertyDescriptorSchema.parse(raw),
        ),
      getOriginalSnapshot: (jobId) =>
        getJson(bucket, `jobs/${jobId}/soul-snapshot.json`, (raw) =>
          soulSnapshotSchema.parse(raw),
        ),
      getTarball: async (key: string) => {
        const res = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
        const bytes = await res.Body?.transformToByteArray();
        if (!bytes || bytes.length === 0) throw new Error(`empty tarball: ${key}`);
        return Buffer.from(bytes);
      },
      invokeSandbox: async (payload) => {
        const res = await lambda.send(
          new InvokeCommand({
            FunctionName: sandboxFunction,
            Payload: JSON.stringify(payload),
            InvocationType: 'RequestResponse',
          }),
        );
        const text = Buffer.from(res.Payload ?? '').toString('utf8');
        const parsed = JSON.parse(text) as SoulSnapshot;
        if (parsed.results === undefined) {
          throw new Error(`sandbox failed: ${text.slice(0, 500)}`);
        }
        return soulSnapshotSchema.parse(parsed);
      },
      putResurrectedSnapshot: async (jobId, snapshot) => {
        const key = `jobs/${jobId}/resurrected-soul-snapshot.json`;
        await s3.send(
          new PutObjectCommand({
            Bucket: bucket,
            Key: key,
            Body: JSON.stringify(snapshot),
            ContentType: 'application/json',
          }),
        );
        return key;
      },
      putVerification: async (jobId, verification) => {
        const key = `jobs/${jobId}/verification.json`;
        await s3.send(
          new PutObjectCommand({
            Bucket: bucket,
            Key: key,
            Body: JSON.stringify(verificationResultSchema.parse(verification)),
            ContentType: 'application/json',
          }),
        );
        return key;
      },
    },
  );

  return {
    ...result,
    packageName: event.packageName,
    version: event.version,
    resurrectedTarballKey: event.resurrectedTarballKey,
    sourcePrefix: event.sourcePrefix,
    specKey: event.specKey,
  };
};
