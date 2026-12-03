import { beforeEach, describe, expect, it, vi } from 'vitest';

const sent: { input: Record<string, unknown> }[] = [];
let sendImpl: (cmd: { input: Record<string, unknown> }) => Promise<unknown> = async () => ({});

vi.mock('@aws-sdk/client-dynamodb', () => ({ DynamoDBClient: class {} }));
vi.mock('@aws-sdk/lib-dynamodb', () => ({
  DynamoDBDocumentClient: {
    from: () => ({
      send: async (cmd: { input: Record<string, unknown> }) => {
        sent.push(cmd);
        return sendImpl(cmd);
      },
    }),
  },
  UpdateCommand: class {
    constructor(public input: Record<string, unknown>) {}
  },
}));

const { handler } = await import('./handler.js');

const event = {
  jobId: 'job-1',
  packageName: 'dead-pkg',
  step: 'pipeline',
  error: 'States.TaskFailed',
  cause: 'boom',
};

describe('failure handler', () => {
  beforeEach(() => {
    sent.length = 0;
    sendImpl = async () => ({});
    process.env.JOBS_TABLE = 'jobs-table';
  });

  it('marks the job FAILED with step and reason, scoped to one table and key', async () => {
    const result = await handler(event);
    expect(result).toEqual({ jobId: 'job-1', status: 'FAILED', failedStep: 'pipeline' });
    const input = sent[0]!.input;
    expect(input.TableName).toBe('jobs-table');
    expect(input.Key).toEqual({ jobId: 'job-1' });
    const values = input.ExpressionAttributeValues as Record<string, string>;
    expect(values[':s']).toBe('FAILED');
    expect(values[':reason']).toBe('States.TaskFailed: boom');
  });

  it('truncates very long causes to 1000 characters', async () => {
    await handler({ ...event, cause: 'x'.repeat(5000) });
    const values = sent[0]!.input.ExpressionAttributeValues as Record<string, string>;
    expect(values[':reason']).toHaveLength(1000);
  });

  it('refuses to overwrite a REJECTED_OVERSIZE job (condition expression + graceful result)', async () => {
    sendImpl = async () => {
      const err = new Error('conditional check failed');
      err.name = 'ConditionalCheckFailedException';
      throw err;
    };
    const result = await handler(event);
    expect(result.status).toBe('REJECTED_OVERSIZE');
    const input = sent[0]!.input;
    expect(input.ConditionExpression).toContain('<> :terminal');
    expect((input.ExpressionAttributeValues as Record<string, string>)[':terminal']).toBe(
      'REJECTED_OVERSIZE',
    );
  });

  it('rethrows unexpected DynamoDB errors instead of swallowing them', async () => {
    sendImpl = async () => {
      throw new Error('ProvisionedThroughputExceeded');
    };
    await expect(handler(event)).rejects.toThrow('ProvisionedThroughputExceeded');
  });

  it('fails fast when the table name is not configured', async () => {
    delete process.env.JOBS_TABLE;
    await expect(handler(event)).rejects.toThrow('missing JOBS_TABLE');
  });
});
