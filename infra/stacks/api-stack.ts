import * as path from 'path';
import { Duration, RemovalPolicy, Stack, StackProps } from 'aws-cdk-lib';
import { Cors, LambdaIntegration, MethodLoggingLevel, RestApi } from 'aws-cdk-lib/aws-apigateway';
import { ITable } from 'aws-cdk-lib/aws-dynamodb';
import { Runtime } from 'aws-cdk-lib/aws-lambda';
import { NodejsFunction } from 'aws-cdk-lib/aws-lambda-nodejs';
import { LogGroup, RetentionDays } from 'aws-cdk-lib/aws-logs';
import { IStateMachine } from 'aws-cdk-lib/aws-stepfunctions';
import { Construct } from 'constructs';

interface ApiStackProps extends StackProps {
  table: ITable;
  stateMachine: IStateMachine;
}

const SERVICES = path.join(__dirname, '..', '..', 'services');

/** Public REST API. Guardrails: 2 rps / burst 5 at the stage, plus a daily
 *  live-resurrection quota enforced in start-job (DynamoDB counter). */
export class ApiStack extends Stack {
  constructor(scope: Construct, id: string, props: ApiStackProps) {
    super(scope, id, props);

    const fn = (name: string, folder: string) =>
      new NodejsFunction(this, name, {
        runtime: Runtime.NODEJS_20_X,
        projectRoot: path.join(__dirname, '..', '..'),
        entry: path.join(SERVICES, 'api', folder, 'handler.ts'),
        handler: 'handler',
        timeout: Duration.seconds(10),
        memorySize: 256,
        environment: {
          JOBS_TABLE: props.table.tableName,
          STATE_MACHINE_ARN: props.stateMachine.stateMachineArn,
          DAILY_LIMIT: '20',
        },
        bundling: { externalModules: ['@aws-sdk/*'], minify: true },
        logGroup: new LogGroup(this, `${name}Logs`, {
          retention: RetentionDays.ONE_WEEK,
          removalPolicy: RemovalPolicy.DESTROY,
        }),
      });

    const startJob = fn('StartJobFn', 'start-job');
    const getJob = fn('GetJobFn', 'get-job');

    // Least privilege: start-job reads/writes the table and starts ONE state machine;
    // get-job only reads.
    props.table.grantReadWriteData(startJob);
    props.stateMachine.grantStartExecution(startJob);
    props.table.grantReadData(getJob);

    const api = new RestApi(this, 'NecromancerApi', {
      restApiName: 'necromancer',
      deployOptions: {
        stageName: 'prod',
        throttlingRateLimit: 2,
        throttlingBurstLimit: 5,
        loggingLevel: MethodLoggingLevel.OFF,
      },
      defaultCorsPreflightOptions: {
        allowOrigins: Cors.ALL_ORIGINS,
        allowMethods: ['GET', 'POST', 'OPTIONS'],
      },
    });

    const jobs = api.root.addResource('jobs');
    jobs.addMethod('POST', new LambdaIntegration(startJob));
    jobs.addResource('{jobId}').addMethod('GET', new LambdaIntegration(getJob));
  }
}
