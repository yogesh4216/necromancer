import {
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
  ListObjectsV2Command,
} from '@aws-sdk/client-s3';
import {
  createBedrockJsonClient,
  createDefaultInvokeModel,
  type BehaviouralSpec,
} from '../../shared/src/index.js';
import { behaviouralSpecSchema } from '../../shared/src/spec-schemas.js';
import { resurrect } from './logic.js';

interface BindSoulStepResult {
  jobId: string;
  packageName: string;
  version: string;
  sourcePrefix: string;
  tarballKey: string;
  specKey: string;
  /** Carried through the Step Functions state from the exhume step. */
  vulnerabilities: { id: string; summary: string }[];
}

const s3 = new S3Client({});

function env(name: string): string {
  const v = process.env[name];
  if (v === undefined || v === '') throw new Error(`missing ${name}`);
  return v;
}

async function getText(bucket: string, key: string): Promise<string> {
  const res = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
  const text = await res.Body?.transformToString();
  if (text === undefined) throw new Error(`missing object: ${key}`);
  return text;
}

async function listSourceFiles(bucket: string, prefix: string): Promise<{ path: string; content: string }[]> {
  const list = await s3.send(
    new ListObjectsV2Command({ Bucket: bucket, Prefix: `${prefix}/src/` }),
  );
  const files: { path: string; content: string }[] = [];
  for (const obj of list.Contents ?? []) {
    if (obj.Key === undefined) continue;
    if (!/\.(js|mjs|cjs|ts|json)$/.test(obj.Key)) continue;
    files.push({
      path: obj.Key.replace(`${prefix}/src/`, 'package/'),
      content: await getText(bucket, obj.Key),
    });
  }
  return files;
}

export const handler = async (event: BindSoulStepResult) => {
  const bucket = env('BUCKET_NAME');
  const spec = behaviouralSpecSchema.parse(
    JSON.parse(await getText(bucket, `jobs/${event.jobId}/spec.json`)),
  );

  const originalFiles = await listSourceFiles(bucket, event.sourcePrefix);

  const result = await resurrect(
    {
      jobId: event.jobId,
      packageName: event.packageName,
      version: event.version,
      spec,
      vulns: event.vulnerabilities,
      originalFiles,
    },
    {
      bedrock: createBedrockJsonClient({
        invokeModel: await createDefaultInvokeModel(),
      }),
      putResurrectedFile: async (jobId, path, content) => {
        await s3.send(
          new PutObjectCommand({
            Bucket: bucket,
            Key: `jobs/${jobId}/resurrected/src/${path}`,
            Body: content,
          }),
        );
      },
      putTarball: async (jobId, tarball) => {
        const key = `jobs/${jobId}/resurrected/package.tgz`;
        await s3.send(
          new PutObjectCommand({ Bucket: bucket, Key: key, Body: tarball }),
        );
        return key;
      },
      putDiff: async (jobId, diffJson) => {
        const key = `jobs/${jobId}/diff.json`;
        await s3.send(
          new PutObjectCommand({
            Bucket: bucket,
            Key: key,
            Body: JSON.stringify(diffJson),
            ContentType: 'application/json',
          }),
        );
        return key;
      },
    },
  );

  return { ...result, specKey: event.specKey };
};
