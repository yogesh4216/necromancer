import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BedrockJsonClient, BedrockPrompt } from '../../shared/src/bedrock.js';
import type { BehaviouralSpec } from '../../shared/src/spec-schemas.js';
import { inspect, MAX_SOURCE_CHARS, type SourceFile } from './logic.js';

const validSpec: BehaviouralSpec = {
  package: 'dead-pkg',
  version: '2.0.0',
  entryPoint: 'package/index.js',
  summary: 'tiny util',
  functions: [
    {
      name: 'add',
      purpose: 'adds',
      params: [
        { name: 'a', type: 'integer' },
        { name: 'b', type: 'integer' },
      ],
      returns: { type: 'integer' },
      edgeCases: [],
    },
  ],
};

function fakeBedrock(spec: unknown) {
  const prompts: BedrockPrompt[] = [];
  const client = {
    completeJson: async (_schema: unknown, prompt: BedrockPrompt) => {
      prompts.push(prompt);
      return spec;
    },
  } as unknown as BedrockJsonClient;
  return { client, prompts };
}

const files: SourceFile[] = [
  { path: 'package/index.js', content: 'export function add(a,b){return a+b;}' },
  { path: 'package/README.md', content: 'not source' },
];

describe('inspect', () => {
  let putSpec: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    putSpec = vi.fn(async (jobId: string) => `jobs/${jobId}/spec.json`);
  });

  it('sends package name, version and source to Bedrock and stores the spec', async () => {
    const { client, prompts } = fakeBedrock(validSpec);
    const { spec, specKey } = await inspect(
      { jobId: 'job-9', packageName: 'dead-pkg', version: '2.0.0' },
      files,
      { bedrock: client, putSpec },
    );

    expect(prompts[0]!.user).toContain('dead-pkg');
    expect(prompts[0]!.user).toContain('2.0.0');
    expect(prompts[0]!.user).toContain('export function add');
    expect(prompts[0]!.system).toContain('JSON');
    expect(spec.entryPoint).toBe('package/index.js');
    expect(specKey).toBe('jobs/job-9/spec.json');
    expect(putSpec).toHaveBeenCalledWith('job-9', validSpec);
  });

  it('fails when no source files are given', async () => {
    const { client } = fakeBedrock(validSpec);
    await expect(
      inspect({ jobId: 'j', packageName: 'p', version: '1' }, [], { bedrock: client, putSpec }),
    ).rejects.toThrow('no source');
  });

  it('truncates oversized source bundles before prompting', async () => {
    const bigFiles: SourceFile[] = [
      { path: 'package/big.js', content: 'x'.repeat(MAX_SOURCE_CHARS + 5000) },
    ];
    const { client, prompts } = fakeBedrock(validSpec);
    await inspect(
      { jobId: 'j', packageName: 'p', version: '1' },
      bigFiles,
      { bedrock: client, putSpec },
    );
    const body = prompts[0]!.user;
    expect(body.length).toBeLessThan(MAX_SOURCE_CHARS + 2000);
  });

  it('propagates Bedrock validation failures (no swallow)', async () => {
    const client: BedrockJsonClient = {
      completeJson: vi.fn(async () => {
        throw new Error('Bedrock output failed validation: functions: required');
      }),
    };
    await expect(
      inspect({ jobId: 'j', packageName: 'p', version: '1' }, files, { bedrock: client, putSpec }),
    ).rejects.toThrow('failed validation');
    expect(putSpec).not.toHaveBeenCalled();
  });
});
