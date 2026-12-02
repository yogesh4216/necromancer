import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, UpdateCommand } from '@aws-sdk/lib-dynamodb';

/**
 * Failure marker: invoked by every Catch block in the state machine.
 * Records the failed step and the cause, then the workflow ends in Fail.
 */
interface FailureEvent {
  jobId: string;
  packageName: string;
  /** The state machine's error details, set by the Catch block. */
  step: string;
  error: string;
  cause: string;
}

const doc = DynamoDBDocumentClient.from(new DynamoDBClient({}));

export const handler = async (event: FailureEvent) => {
  const table = process.env.JOBS_TABLE;
  if (table === undefined) throw new Error('missing JOBS_TABLE');

  await doc.send(
    new UpdateCommand({
      TableName: table,
      Key: { jobId: event.jobId },
      UpdateExpression:
        'SET #s = :s, failedStep = :step, failureReason = :reason, failedAt = :t',
      ExpressionAttributeNames: { '#s': 'status' },
      ExpressionAttributeValues: {
        ':s': 'FAILED',
        ':step': event.step,
        ':reason': `${event.error}: ${event.cause}`.slice(0, 1000),
        ':t': new Date().toISOString(),
      },
    }),
  );

  return { jobId: event.jobId, status: 'FAILED', failedStep: event.step };
};
