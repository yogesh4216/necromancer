import type { LlmClient, LlmInfo } from '../../shared/src/llm/index.js';
import { behaviouralSpecSchema, type BehaviouralSpec } from '../../shared/src/spec-schemas.js';

export const MAX_SOURCE_CHARS = 150_000;

/** Files the model reads (and Resurrect rewrites): code and JSON, never docs or binaries. */
export function isInspectableSource(path: string): boolean {
  return /\.(js|mjs|cjs|ts|json)$/.test(path);
}

export interface SourceFile {
  path: string;
  content: string;
}

export interface InspectDeps {
  llm: LlmClient;
  putSpec(jobId: string, spec: BehaviouralSpec): Promise<string>;
}

export interface InspectInput {
  jobId: string;
  packageName: string;
  version: string;
}

const SYSTEM_PROMPT = `You are a meticulous code analyst for a tool called Necromancer that resurrects abandoned npm packages.
You read package source and produce a behavioural specification of the public API.
Rules:
- Reply with a single JSON object only. No prose, no markdown fences.
- entryPoint is the path of the main file as it appears in the package tarball, e.g. "package/index.js" or "package/lib/main.js". Choose the file that package.json "main"/"module" points to.
- List every exported function reachable from the entry point (1-50 functions).
- If the entry module exports a single function (module.exports = fn or export default fn), list exactly that one function and name it after what it does (for example "pick" for lodash.pick).
- Parameter types must come from exactly this set: "string", "number", "integer", "boolean", "string[]", "number[]", "object", "date-string", "any".
- Include real edge cases you can see in the code (throwing on bad input, empty input, negative numbers, unicode, etc.).
- Be precise: your spec is used to test the code, so a wrong signature is a false soul.`;

function buildUserPrompt(input: InspectInput, files: SourceFile[]): string {
  const bundle = files
    .map((f) => `--- FILE: ${f.path} ---\n${f.content}`)
    .join('\n\n')
    .slice(0, MAX_SOURCE_CHARS);
  return `Analyse the npm package "${input.packageName}" version ${input.version}.

Source files:

${bundle}

Return JSON with this shape:
{
  "package": "${input.packageName}",
  "version": "${input.version}",
  "entryPoint": "package/<main file>",
  "summary": "one paragraph on what this package does",
  "functions": [
    {
      "name": "exportedFunctionName",
      "purpose": "what it does",
      "params": [{ "name": "arg", "type": "string", "description": "optional" }],
      "returns": { "type": "string", "description": "optional" },
      "edgeCases": ["condition", "condition"]
    }
  ]
}`;
}

/** Pure orchestration: source + prompt in, validated spec out. */
export async function inspect(
  input: InspectInput,
  files: SourceFile[],
  deps: InspectDeps,
): Promise<{ spec: BehaviouralSpec; specKey: string; llm: LlmInfo }> {
  if (files.length === 0) throw new Error('no source files to inspect');
  const spec = await deps.llm.completeJson(behaviouralSpecSchema, {
    system: SYSTEM_PROMPT,
    user: buildUserPrompt(input, files),
  });
  const specKey = await deps.putSpec(input.jobId, spec);
  return { spec, specKey, llm: deps.llm.info };
}
