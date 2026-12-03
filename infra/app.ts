import { App } from 'aws-cdk-lib';
import { DataStack } from './stacks/data-stack';
import { PipelineStack } from './stacks/pipeline-stack';
import { ApiStack } from './stacks/api-stack';

const app = new App();

const data = new DataStack(app, 'NecromancerData');
const pipeline = new PipelineStack(app, 'NecromancerPipeline', {
  bucket: data.bucket,
  table: data.table,
});
new ApiStack(app, 'NecromancerApi', {
  table: data.table,
  stateMachine: pipeline.stateMachine,
});

app.synth();
