import {
  BlockPublicAccess,
  Bucket,
  BucketEncryption,
  LifecycleRule,
  StorageClass,
} from 'aws-cdk-lib/aws-s3';
import { AttributeType, Table } from 'aws-cdk-lib/aws-dynamodb';
import { CfnOutput, RemovalPolicy, Stack, StackProps, Duration } from 'aws-cdk-lib';
import { Construct } from 'constructs';

export class DataStack extends Stack {
  public readonly bucket: Bucket;
  public readonly table: Table;

  constructor(scope: Construct, id: string, props?: StackProps) {
    super(scope, id, props);

    this.bucket = new Bucket(this, 'NecromancerArtifacts', {
      encryption: BucketEncryption.S3_MANAGED,
      blockPublicAccess: BlockPublicAccess.BLOCK_ALL,
      removalPolicy: RemovalPolicy.DESTROY,
      autoDeleteObjects: true,
      lifecycleRules: [
        {
          // Temporary job artifacts expire after 7 days (cost guardrail).
          prefix: 'jobs/',
          expiration: Duration.days(7),
        },
        {
          noncurrentVersionExpiration: Duration.days(7),
          transitions: [
            {
              storageClass: StorageClass.INFREQUENT_ACCESS,
              transitionAfter: Duration.days(30),
            },
          ],
        },
      ],
    });

    this.table = new Table(this, 'Jobs', {
      partitionKey: { name: 'jobId', type: AttributeType.STRING },
      // Billing is PAY_PER_REQUEST (the CDK default): no provisioned capacity.
      removalPolicy: RemovalPolicy.DESTROY,
      pointInTimeRecovery: false,
    });

    new CfnOutput(this, 'BucketName', { value: this.bucket.bucketName });
  }
}
