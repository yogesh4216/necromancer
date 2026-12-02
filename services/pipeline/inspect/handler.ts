import {
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import {
  createBedrockJsonClient,
  createDefaultInvokeModel,
} from '../../shared/src/bedrock.js';
import { inspect, type SourceFile } from './logic.js';

interface ExhumeStepResult {
  jobId: string;
  packageName: string;
  version: string;
  sourcePrefix: string;
}

const s3 = new S3Client({});

function env(name: string): string {
  const v = process.env[name];
  if (v === undefined || v === '') throw new Error(`missing ${name}`);
  return v;
}

async function loadSource(bucket: string, prefix: string): Promise<SourceFile[]> {
  const list = await s3.send(
    new ListObjectsV2Command({ Bucket: bucket, Prefix: `${prefix}/src/` }),
  );
  const files: SourceFile[] = [];
  for (const obj of list.Contents ?? []) {
    if (obj.Key === undefined) continue;
    if (!/\.(js|mjs|cjs|ts|json)$/.test(obj.Key)) continue;
    const res = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: obj.Key }));
    const text = await res.Body?.transformToString();
    if (text === undefined) continue;
    files.push({
      path: obj.Key.replace(`${prefix}/src/`, 'package/'),
      content: text,
    });
  }
  return files;
}

export const handler = async (event: ExhumeStepResult) => {
  const bucket = env('BUCKET_NAME');
  const files = await loadSource(bucket, event.sourcePrefix);
  const bedrock = createBedrockJsonClient({
    invokeModel: await createDefaultInvokeModel(),
  });

  const { spec, specKey } = await inspect(
    { jobId: event.jobId, packageName: event.packageName, version: event.version },
    files,
    {
      bedrock,
      putSpec: async (jobId, s) => {
        const key = `jobs/${jobId}/spec.json`;
        await s3.send(
          new PutObjectCommand({
            Bucket: bucket,
            Key: key,
            Body: JSON.stringify(s, null, 2),
            ContentType: 'application/json',
          }),
        );
        return key;
      },
    },
  );

  return {
    jobId: event.jobId,
    packageName: event.packageName,
    version: event.version,
    specKey,
    functionsFound: spec.functions.length,
    sourcePrefix: event.sourcePrefix,
    tarballKey: `jobs/${event.jobId}/original/package.tgz`,
  };
};
