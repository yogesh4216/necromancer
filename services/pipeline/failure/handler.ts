import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, UpdateCommand } from '@aws-sdk/lib-dynamodb';

/**
 * Failure marker: invoked by every Catch block in the state machine.
 * Records the failed step and the cause, then the workflow ends in Fail.
 */
export interface FailureEvent {
  jobId: string;
  packageName: string;
  step: string;
  error: string;
  cause: string;
}

/** Statuses a step already wrote deliberately; the marker must not overwrite them. */
const TERMINAL_STATUS = 'REJECTED_OVERSIZE';

const doc = DynamoDBDocumentClient.from(new DynamoDBClient({}));

export const handler = async (event: FailureEvent) => {
  const table = process.env.JOBS_TABLE;
  if (table === undefined) throw new Error('missing JOBS_TABLE');

  try {
    await doc.send(
      new UpdateCommand({
        TableName: table,
        Key: { jobId: event.jobId },
        UpdateExpression:
          'SET #s = :s, failedStep = :step, failureReason = :reason, failedAt = :t',
        // A rejection (e.g. oversize) already carries the precise reason.
        ConditionExpression: 'attribute_not_exists(#s) OR #s <> :terminal',
        ExpressionAttributeNames: { '#s': 'status' },
        ExpressionAttributeValues: {
          ':s': 'FAILED',
          ':step': event.step,
          ':reason': `${event.error}: ${event.cause}`.slice(0, 1000),
          ':t': new Date().toISOString(),
          ':terminal': TERMINAL_STATUS,
        },
      }),
    );
  } catch (err) {
    if (err instanceof Error && err.name === 'ConditionalCheckFailedException') {
      return { jobId: event.jobId, status: TERMINAL_STATUS, failedStep: event.step };
    }
    throw err;
  }

  return { jobId: event.jobId, status: 'FAILED', failedStep: event.step };
};
