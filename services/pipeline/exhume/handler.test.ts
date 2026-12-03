import { beforeEach, describe, expect, it, vi } from 'vitest';

const puts: { input: Record<string, unknown> }[] = [];
const exhumeMock = vi.fn();

vi.mock('@aws-sdk/client-s3', () => ({
  S3Client: class { send = async () => ({}); },
  PutObjectCommand: class { constructor(public input: unknown) {} },
}));
vi.mock('@aws-sdk/client-dynamodb', () => ({ DynamoDBClient: class {} }));
vi.mock('@aws-sdk/lib-dynamodb', () => ({
  DynamoDBDocumentClient: {
    from: () => ({
      send: async (cmd: { input: Record<string, unknown> }) => {
        puts.push(cmd);
        return {};
      },
    }),
  },
  PutCommand: class { constructor(public input: Record<string, unknown>) {} },
}));
vi.mock('./logic.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./logic.js')>();
  return { ...actual, exhume: exhumeMock };
});

const { handler } = await import('./handler.js');
const { ExhumeRejectionError } = await import('./logic.js');

const event = { jobId: 'job-1', packageName: 'big-pkg' };

describe('exhume handler', () => {
  beforeEach(() => {
    puts.length = 0;
    exhumeMock.mockReset();
    process.env.BUCKET_NAME = 'bucket';
    process.env.JOBS_TABLE = 'jobs';
  });

  it('returns the exhume result untouched on success', async () => {
    exhumeMock.mockResolvedValue({ jobId: 'job-1', status: 'EXHUMED' });
    await expect(handler(event)).resolves.toEqual({ jobId: 'job-1', status: 'EXHUMED' });
    expect(puts).toHaveLength(0);
  });

  it('records REJECTED_OVERSIZE (not a generic failure) for oversize packages, then rethrows', async () => {
    exhumeMock.mockRejectedValue(new ExhumeRejectionError('OVERSIZE', 'unpacked size 300 KB exceeds the 200 KB limit'));
    await expect(handler(event)).rejects.toThrow('300 KB');
    const item = puts[0]!.input.Item as Record<string, string>;
    expect(puts[0]!.input.TableName).toBe('jobs');
    expect(item.status).toBe('REJECTED_OVERSIZE');
    expect(item.failureReason).toContain('200 KB');
    expect(item.jobId).toBe('job-1');
  });

  it('records FAILED_EXHUME for every other failure and rethrows the original error', async () => {
    exhumeMock.mockRejectedValue(new Error('npm registry error: HTTP 502'));
    await expect(handler(event)).rejects.toThrow('HTTP 502');
    expect((puts[0]!.input.Item as Record<string, string>).status).toBe('FAILED_EXHUME');
  });

  it('fails fast when configuration is missing', async () => {
    delete process.env.BUCKET_NAME;
    await expect(handler(event)).rejects.toThrow('BUCKET_NAME');
    expect(exhumeMock).not.toHaveBeenCalled();
  });
});
