import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, PutCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { SFNClient, StartExecutionCommand } from '@aws-sdk/client-sfn';
import { DEFAULT_DAILY_LIMIT, startJob, type StartJobDeps } from './logic.js';

const doc = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const sfn = new SFNClient({});

const HEADERS = { 'content-type': 'application/json', 'access-control-allow-origin': '*' };
const MAX_BODY_BYTES = 1024;

function env(name: string): string {
  const v = process.env[name];
  if (v === undefined || v === '') throw new Error(`missing ${name}`);
  return v;
}

function isConditionalFailure(err: unknown): boolean {
  return err instanceof Error && err.name === 'ConditionalCheckFailedException';
}

function buildDeps(table: string, stateMachineArn: string): StartJobDeps {
  return {
    now: () => new Date(),
    getJob: async (jobId) => {
      const res = await doc.send(new GetCommand({ TableName: table, Key: { jobId } }));
      return res.Item as { jobId: string; packageName: string; status: string } | undefined;
    },
    reserveQuota: async (day, limit) => {
      try {
        await doc.send(
          new UpdateCommand({
            TableName: table,
            Key: { jobId: `quota#${day}` },
            UpdateExpression: 'SET #c = if_not_exists(#c, :zero) + :one',
            ConditionExpression: 'attribute_not_exists(#c) OR #c < :limit',
            ExpressionAttributeNames: { '#c': 'count' },
            ExpressionAttributeValues: { ':zero': 0, ':one': 1, ':limit': limit },
          }),
        );
        return true;
      } catch (err) {
        if (isConditionalFailure(err)) return false;
        throw err;
      }
    },
    createJob: async (row) => {
      try {
        await doc.send(
          new PutCommand({
            TableName: table,
            Item: { ...row, status: 'RUNNING', currentStep: 'exhume' },
            ConditionExpression: 'attribute_not_exists(jobId) OR #s IN (:f1, :f2)',
            ExpressionAttributeNames: { '#s': 'status' },
            ExpressionAttributeValues: { ':f1': 'FAILED', ':f2': 'FAILED_EXHUME' },
          }),
        );
        return true;
      } catch (err) {
        if (isConditionalFailure(err)) return false;
        throw err;
      }
    },
    markFailed: async (jobId, reason) => {
      await doc.send(
        new UpdateCommand({
          TableName: table,
          Key: { jobId },
          UpdateExpression: 'SET #s = :s, failureReason = :r',
          ExpressionAttributeNames: { '#s': 'status' },
          ExpressionAttributeValues: { ':s': 'FAILED', ':r': reason.slice(0, 1000) },
        }),
      );
    },
    startExecution: async (name, input) => {
      await sfn.send(
        new StartExecutionCommand({ stateMachineArn, name, input: JSON.stringify(input) }),
      );
    },
  };
}

export const handler = async (event: { body?: string | null }) => {
  const raw = event.body ?? '';
  if (Buffer.byteLength(raw) > MAX_BODY_BYTES) {
    return { statusCode: 413, headers: HEADERS, body: JSON.stringify({ error: 'body too large' }) };
  }
  let packageName: unknown;
  try {
    packageName = (JSON.parse(raw) as { packageName?: unknown }).packageName;
  } catch {
    return { statusCode: 400, headers: HEADERS, body: JSON.stringify({ error: 'invalid JSON body' }) };
  }

  const limit = Number(process.env.DAILY_LIMIT ?? DEFAULT_DAILY_LIMIT);
  const result = await startJob(
    packageName,
    buildDeps(env('JOBS_TABLE'), env('STATE_MACHINE_ARN')),
    { dailyLimit: Number.isFinite(limit) ? limit : DEFAULT_DAILY_LIMIT },
  );
  return { statusCode: result.statusCode, headers: HEADERS, body: JSON.stringify(result.body) };
};
