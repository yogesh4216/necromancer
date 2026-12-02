import { App } from 'aws-cdk-lib';
import { DataStack } from './stacks/data-stack';
import { PipelineStack } from './stacks/pipeline-stack';

const app = new App();

const data = new DataStack(app, 'NecromancerData');
new PipelineStack(app, 'NecromancerPipeline', {
  bucket: data.bucket,
  table: data.table,
});

app.synth();
