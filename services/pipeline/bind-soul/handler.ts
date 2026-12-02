import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { InvokeCommand, LambdaClient } from '@aws-sdk/client-lambda';
import {
  behaviouralSpecSchema,
  type BehaviouralSpec,
} from '../../shared/src/spec-schemas.js';
import type { PropertyDescriptor } from '../../shared/src/property-descriptor.js';
import type { SoulSnapshot } from '../../shared/src/soul-snapshot.js';
import { bindSoul } from './logic.js';

interface InspectStepResult {
  jobId: string;
  packageName: string;
  version: string;
  specKey: string;
}

const s3 = new S3Client({});
const lambda = new LambdaClient({});

function env(name: string): string {
  const v = process.env[name];
  if (v === undefined || v === '') throw new Error(`missing ${name}`);
  return v;
}

export const handler = async (event: InspectStepResult) => {
  const bucket = env('BUCKET_NAME');
  const sandboxFunction = env('SANDBOX_FUNCTION_NAME');

  const result = await bindSoul(
    { jobId: event.jobId, packageName: event.packageName, version: event.version },
    {
      getSpec: async (jobId) => {
        const res = await s3.send(
          new GetObjectCommand({ Bucket: bucket, Key: `jobs/${jobId}/spec.json` }),
        );
        const text = await res.Body?.transformToString();
        if (text === undefined) throw new Error(`spec not found for job ${jobId}`);
        return behaviouralSpecSchema.parse(JSON.parse(text));
      },
      getTarball: async (key: string) => {
        const res = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
        const bytes = await res.Body?.transformToByteArray();
        if (!bytes || bytes.length === 0) throw new Error(`empty tarball: ${key}`);
        return Buffer.from(bytes);
      },
      putDescriptor: async (jobId, descriptor: PropertyDescriptor) => {
        const key = `jobs/${jobId}/properties.json`;
        await s3.send(
          new PutObjectCommand({
            Bucket: bucket,
            Key: key,
            Body: JSON.stringify(descriptor, null, 2),
            ContentType: 'application/json',
          }),
        );
        return key;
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
          throw new Error(`sandbox failed: ${parsed}`);
        }
        return parsed;
      },
      putSnapshot: async (jobId, snapshot) => {
        const key = `jobs/${jobId}/soul-snapshot.json`;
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
    },
  );

  return {
    ...result,
    packageName: event.packageName,
    version: event.version,
    specKey: event.specKey,
  };
};
