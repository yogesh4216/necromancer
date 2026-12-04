import * as path from 'path';
import { Duration, RemovalPolicy } from 'aws-cdk-lib';
import { IBucket } from 'aws-cdk-lib/aws-s3';
import { ITable } from 'aws-cdk-lib/aws-dynamodb';
import { Effect, PolicyStatement } from 'aws-cdk-lib/aws-iam';
import { Runtime } from 'aws-cdk-lib/aws-lambda';
import { LogGroup, RetentionDays } from 'aws-cdk-lib/aws-logs';
import { NodejsFunction } from 'aws-cdk-lib/aws-lambda-nodejs';
import * as sfn from 'aws-cdk-lib/aws-stepfunctions';
import * as tasks from 'aws-cdk-lib/aws-stepfunctions-tasks';
import { Construct } from 'constructs';
import { Stack, StackProps } from 'aws-cdk-lib';
import { IStateMachine } from 'aws-cdk-lib/aws-stepfunctions';

interface PipelineStackProps extends StackProps {
  bucket: IBucket;
  table: ITable;
}

const SERVICES = path.join(__dirname, '..', '..', 'services');

const STEP_TIMEOUTS: Record<string, Duration> = {
  exhume: Duration.seconds(30),
  inspect: Duration.minutes(3),
  bindSoul: Duration.minutes(2),
  resurrect: Duration.minutes(5),
  verifySoul: Duration.minutes(3),
  report: Duration.seconds(30),
};

export class PipelineStack extends Stack {
  public readonly stateMachine: IStateMachine;

  constructor(scope: Construct, id: string, props: PipelineStackProps) {
    super(scope, id, props);

    const bucketName = props.bucket.bucketName;
    const tableName = props.table.tableName;
    const bedrockModelId = this.node.tryGetContext('bedrockModelId')
      ?? 'us.anthropic.claude-sonnet-4-20250514-v1:0';

    // Bedrock model ids like `us.anthropic...` are cross-region inference
    // profiles: IAM needs the profile ARN plus the underlying foundation model.
    const foundationModelId = bedrockModelId.replace(/^(us|eu|apac|global)\./, '');

    const base = {
      runtime: Runtime.NODEJS_20_X,
      // Handlers live in the repo root, outside infra/: set projectRoot.
      projectRoot: path.join(__dirname, '..', '..'),
      bundling: {
        // The Node 20 runtime ships the AWS SDK v3; do not bundle it.
        externalModules: ['@aws-sdk/*'],
        minify: true,
      },
    };
    const pipelineEnv = {
      BUCKET_NAME: bucketName,
      JOBS_TABLE: tableName,
      BEDROCK_MODEL_ID: bedrockModelId,
      // Deployed Lambdas always use Bedrock; Gemini and Ollama are for local runs only.
      LLM_PROVIDER: 'bedrock',
      NODE_OPTIONS: '--enable-source-maps',
    };

    /** 7-day log retention on every function (cost guardrail). */
    const logsFor = (id: string) =>
      new LogGroup(this, `${id}Logs`, {
        retention: RetentionDays.ONE_WEEK,
        removalPolicy: RemovalPolicy.DESTROY,
      });

    const mkFunction = (
      id: string,
      folder: string,
      timeout: Duration,
      memoryMb = 256,
    ) =>
      new NodejsFunction(this, id, {
        ...base,
        environment: pipelineEnv,
        logGroup: logsFor(id),
        entry: path.join(SERVICES, 'pipeline', folder, 'handler.ts'),
        handler: 'handler',
        timeout,
        memorySize: memoryMb,
      });

    const exhumeFn = mkFunction('ExhumeFn', 'exhume', STEP_TIMEOUTS.exhume);
    const inspectFn = mkFunction('InspectFn', 'inspect', STEP_TIMEOUTS.inspect);
    const bindSoulFn = mkFunction(
      'BindSoulFn',
      'bind-soul',
      STEP_TIMEOUTS.bindSoul,
    );
    const resurrectFn = mkFunction(
      'ResurrectFn',
      'resurrect',
      STEP_TIMEOUTS.resurrect,
    );
    const verifySoulFn = mkFunction(
      'VerifySoulFn',
      'verify-soul',
      STEP_TIMEOUTS.verifySoul,
    );
    const reportFn = mkFunction('ReportFn', 'report', STEP_TIMEOUTS.report);
    const failureFn = mkFunction(
      'FailureFn',
      'failure',
      Duration.seconds(15),
    );

    /**
     * The sandbox: the only place untrusted code runs.
     * Zero grants below — its role can only write CloudWatch logs.
     * (fast-check and tar are bundled in; the tarball arrives in the payload.)
     */
    const sandboxFn = new NodejsFunction(this, 'SandboxFn', {
      ...base,
      // No environment: the sandbox needs no table, bucket or model id, and
      // untrusted code can read process.env.
      logGroup: logsFor('SandboxFn'),
      entry: path.join(SERVICES, 'sandbox', 'handler.ts'),
      handler: 'handler',
      timeout: Duration.seconds(60),
      memorySize: 1024,
    });

    // Pipeline Lambdas: one key prefix of the artifacts bucket + the jobs table.
    for (const fn of [exhumeFn, inspectFn, bindSoulFn, resurrectFn, verifySoulFn, reportFn]) {
      props.bucket.grantReadWrite(fn, 'jobs/*');
      props.table.grantWriteData(fn);
    }
    for (const fn of [inspectFn, resurrectFn]) {
      fn.addToRolePolicy(
        new PolicyStatement({
          effect: Effect.ALLOW,
          actions: ['bedrock:InvokeModel'],
          resources: [
            `arn:aws:bedrock:*::foundation-model/${foundationModelId}`,
            `arn:aws:bedrock:${this.region}:${this.account}:inference-profile/${bedrockModelId}`,
          ],
        }),
      );
    }
    // Only bind-soul and verify-soul may invoke the sandbox.
    sandboxFn.grantInvoke(bindSoulFn);
    sandboxFn.grantInvoke(verifySoulFn);
    props.table.grantWriteData(failureFn);

    // ------------------------------------------------------------------
    // The ritual: Exhume → Inspect → BindSoul → Resurrect → VerifySoul → Report
    // ------------------------------------------------------------------
    const RETRY = { errors: ['Lambda.TooManyRequestsException', 'Lambda.ServiceException', 'States.Timeout'], maxAttempts: 2, interval: Duration.seconds(5), backoffRate: 2 };

    const failureTask = new tasks.LambdaInvoke(this, 'MarkJobFailed', {
      lambdaFunction: failureFn,
      payloadResponseOnly: true,
      payload: sfn.TaskInput.fromObject({
        jobId: sfn.JsonPath.stringAt('$.jobId'),
        packageName: sfn.JsonPath.stringAt('$.packageName'),
        step: 'pipeline',
        error: sfn.JsonPath.stringAt('$.error.Error'),
        cause: sfn.JsonPath.stringAt('$.error.Cause'),
      }),
      resultPath: '$.failure',
    });
    const workflowFail = new sfn.Fail(this, 'RitualFailed', {
      cause: 'A pipeline step failed; see the job record for the reason.',
      error: 'NECROMANCER_RITUAL_FAILED',
    });
    failureTask.next(workflowFail);

    const task = (
      id: string,
      fn: NodejsFunction,
      payload: sfn.TaskInput,
      resultPath: string,
    ) => {
      const t = new tasks.LambdaInvoke(this, id, {
        lambdaFunction: fn,
        payloadResponseOnly: true,
        payload,
        resultPath,
        timeout: Duration.minutes(6),
      });
      t.addRetry({ ...RETRY, errors: RETRY.errors });
      t.addCatch(failureTask, { errors: ['States.ALL'], resultPath: '$.error' });
      return t;
    };

    const exhume = task(
      'Exhume',
      exhumeFn,
      sfn.TaskInput.fromObject({
        jobId: sfn.JsonPath.stringAt('$.jobId'),
        packageName: sfn.JsonPath.stringAt('$.packageName'),
      }),
      '$.exhume',
    );
    const inspect = task(
      'Inspect',
      inspectFn,
      sfn.TaskInput.fromObject({
        jobId: sfn.JsonPath.stringAt('$.jobId'),
        packageName: sfn.JsonPath.stringAt('$.packageName'),
        version: sfn.JsonPath.stringAt('$.exhume.version'),
        sourcePrefix: sfn.JsonPath.stringAt('$.exhume.sourcePrefix'),
      }),
      '$.inspect',
    );
    const bindSoul = task(
      'BindSoul',
      bindSoulFn,
      sfn.TaskInput.fromObject({
        jobId: sfn.JsonPath.stringAt('$.jobId'),
        packageName: sfn.JsonPath.stringAt('$.packageName'),
        version: sfn.JsonPath.stringAt('$.exhume.version'),
        specKey: sfn.JsonPath.stringAt('$.inspect.specKey'),
      }),
      '$.bind',
    );
    const resurrect = task(
      'Resurrect',
      resurrectFn,
      sfn.TaskInput.fromObject({
        jobId: sfn.JsonPath.stringAt('$.jobId'),
        packageName: sfn.JsonPath.stringAt('$.packageName'),
        version: sfn.JsonPath.stringAt('$.exhume.version'),
        sourcePrefix: sfn.JsonPath.stringAt('$.exhume.sourcePrefix'),
        tarballKey: sfn.JsonPath.stringAt('$.exhume.tarballKey'),
        specKey: sfn.JsonPath.stringAt('$.inspect.specKey'),
        vulnerabilities: sfn.JsonPath.objectAt('$.exhume.vulnerabilities'),
      }),
      '$.resurrect',
    );
    const verifySoul = task(
      'VerifySoul',
      verifySoulFn,
      sfn.TaskInput.fromObject({
        jobId: sfn.JsonPath.stringAt('$.jobId'),
        packageName: sfn.JsonPath.stringAt('$.packageName'),
        version: sfn.JsonPath.stringAt('$.exhume.version'),
        resurrectedTarballKey: sfn.JsonPath.stringAt('$.resurrect.resurrectedTarballKey'),
        sourcePrefix: sfn.JsonPath.stringAt('$.exhume.sourcePrefix'),
        specKey: sfn.JsonPath.stringAt('$.inspect.specKey'),
      }),
      '$.verify',
    );
    const report = task(
      'Report',
      reportFn,
      sfn.TaskInput.fromObject({
        jobId: sfn.JsonPath.stringAt('$.jobId'),
        packageName: sfn.JsonPath.stringAt('$.packageName'),
        version: sfn.JsonPath.stringAt('$.exhume.version'),
        lastPublishDate: sfn.JsonPath.stringAt('$.exhume.lastPublishDate'),
        unpackedSize: sfn.JsonPath.numberAt('$.exhume.unpackedSize'),
        removedApis: sfn.JsonPath.objectAt('$.resurrect.removedApis'),
        dependencyChanges: sfn.JsonPath.objectAt('$.resurrect.dependencyChanges'),
        rejectedDependencyChanges: sfn.JsonPath.objectAt('$.resurrect.rejectedDependencyChanges'),
        resurrectedSizeBytes: sfn.JsonPath.numberAt('$.resurrect.resurrectedSizeBytes'),
        resurrectedTarballKey: sfn.JsonPath.stringAt('$.resurrect.resurrectedTarballKey'),
        sourcePrefix: sfn.JsonPath.stringAt('$.exhume.sourcePrefix'),
        tarballKey: sfn.JsonPath.stringAt('$.exhume.tarballKey'),
        specKey: sfn.JsonPath.stringAt('$.inspect.specKey'),
        inspectLlm: sfn.JsonPath.objectAt('$.inspect.llm'),
        resurrectLlm: sfn.JsonPath.objectAt('$.resurrect.llm'),
        verification: sfn.JsonPath.objectAt('$.verify'),
        verificationKeys: {
          originalSnapshotKey: sfn.JsonPath.stringAt('$.verify.originalSnapshotKey'),
          resurrectedSnapshotKey: sfn.JsonPath.stringAt('$.verify.resurrectedSnapshotKey'),
        },
      }),
      '$.report',
    );

    /** Records the step about to run so GET /jobs/{id} can show real progress. */
    const markStep = (id: string, step: string) =>
      new tasks.DynamoUpdateItem(this, id, {
        table: props.table,
        key: { jobId: tasks.DynamoAttributeValue.fromString(sfn.JsonPath.stringAt('$.jobId')) },
        updateExpression: 'SET currentStep = :s',
        expressionAttributeValues: { ':s': tasks.DynamoAttributeValue.fromString(step) },
        resultPath: sfn.JsonPath.DISCARD,
      });

    const definition = exhume
      .next(markStep('MarkInspect', 'inspect'))
      .next(inspect)
      .next(markStep('MarkBindSoul', 'bind-soul'))
      .next(bindSoul)
      .next(markStep('MarkResurrect', 'resurrect'))
      .next(resurrect)
      .next(markStep('MarkVerifySoul', 'verify-soul'))
      .next(verifySoul)
      .next(markStep('MarkReport', 'report'))
      .next(report)
      .next(new sfn.Succeed(this, 'RitualComplete'));

    this.stateMachine = new sfn.StateMachine(this, 'Ritual', {
      definition,
      timeout: Duration.minutes(25),
    });
  }
}
