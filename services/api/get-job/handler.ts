import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand } from '@aws-sdk/lib-dynamodb';
import { isValidJobId, toJobView, type JobItem } from './logic.js';

const doc = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const HEADERS = { 'content-type': 'application/json', 'access-control-allow-origin': '*' };

export const handler = async (event: { pathParameters?: { jobId?: string } | null }) => {
  const table = process.env.JOBS_TABLE;
  if (table === undefined) throw new Error('missing JOBS_TABLE');

  const jobId = event.pathParameters?.jobId;
  if (!isValidJobId(jobId)) {
    return { statusCode: 400, headers: HEADERS, body: JSON.stringify({ error: 'invalid job id' }) };
  }
  const res = await doc.send(new GetCommand({ TableName: table, Key: { jobId } }));
  if (res.Item === undefined) {
    return { statusCode: 404, headers: HEADERS, body: JSON.stringify({ error: 'job not found' }) };
  }
  return { statusCode: 200, headers: HEADERS, body: JSON.stringify(toJobView(res.Item as JobItem)) };
};
