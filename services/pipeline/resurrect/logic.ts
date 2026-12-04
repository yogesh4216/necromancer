import type { LlmClient, LlmInfo } from '../../shared/src/llm/index.js';
import type { ResurrectionOutput } from '../../shared/src/report-schema.js';
import {
  resurrectionOutputSchema,
  type BehaviouralSpec,
} from '../../shared/src/index.js';
import {
  createTarball,
  diffFiles,
  type ExtractedFile,
} from '../../shared/src/index.js';
import { checkDependencyChanges, type RejectedDependencyChange } from './dependency-changes.js';

export interface OriginalFile {
  path: string;
  content: string;
}

export interface VulnerabilityInfo {
  id: string;
  summary: string;
}

export interface ResurrectDeps {
  llm: LlmClient;
  putResurrectedFile(jobId: string, path: string, content: string): Promise<void>;
  putTarball(jobId: string, tarball: Buffer): Promise<string>;
  putDiff(jobId: string, diffJson: unknown): Promise<string>;
  createTarball?: typeof createTarball;
}

export interface ResurrectResult {
  jobId: string;
  packageName: string;
  version: string;
  resurrectedPrefix: string;
  resurrectedTarballKey: string;
  diffKey: string;
  removedApis: string[];
  /** Changes that passed checkDependencyChanges; only these count towards vulnerabilities removed. */
  dependencyChanges: ResurrectionOutput['dependencyChanges'];
  /** Changes the model claimed that were not accepted, with the reason. */
  rejectedDependencyChanges: RejectedDependencyChange[];
  resurrectedSizeBytes: number;
  sourcePrefix: string;
  tarballKey: string;
  /** Which provider and model wrote the resurrected code. */
  llm: LlmInfo;
}

const SYSTEM_PROMPT = `You are the Resurrection Engineer for Necromancer, a tool that modernizes abandoned npm packages.
You rewrite a package's code while preserving its public behaviour EXACTLY.
Rules:
- Reply with a single JSON object only. No prose, no markdown fences.
- Convert the code to ES modules; add TypeScript types in a .d.ts or convert to .ts as appropriate; keep the same public API (same exported names, same semantics).
- Remove deprecated Node.js APIs; replace them with modern equivalents.
- Remove, replace or upgrade dependencies that carry the listed vulnerabilities. Record every change in dependencyChanges with the OSV ids addressed.
- dependencyChanges is only for packages listed in the original package.json dependency fields (or newly added ones). The package's own version bump is not a dependency change. A fix in the package's own code goes in notes, not dependencyChanges.
- Output the COMPLETE new file set (including package.json). Do not abbreviate.
- entry file must remain loadable as an ES module.`;

function buildUserPrompt(input: {
  packageName: string;
  version: string;
  spec: BehaviouralSpec;
  vulns: VulnerabilityInfo[];
  originalFiles: OriginalFile[];
}): string {
  const vulnBlock =
    input.vulns.length === 0
      ? 'No known vulnerabilities.'
      : input.vulns.map((v) => `- ${v.id}: ${v.summary}`).join('\n');
  const source = input.originalFiles
    .map((f) => `--- FILE: ${f.path} ---\n${f.content}`)
    .join('\n\n')
    .slice(0, 150_000);

  return `Modernize the npm package "${input.packageName}" version ${input.version}.

Known vulnerabilities (OSV.dev):
${vulnBlock}

Behavioural specification to preserve (every function must behave identically):
${JSON.stringify(input.spec.functions, null, 2)}

Original source:
${source}

Return JSON:
{
  "files": [{ "path": "package/index.js", "content": "...", "language": "js" }],
  "removedApis": ["deprecated API removed", "..."],
  "dependencyChanges": [{ "name": "<a dependency from the original package.json>", "action": "remove|replace|upgrade|add", "version": "optional", "reason": "...", "vulnIds": ["GHSA-..."] }],
  "notes": "what you changed and why"
}`;
}

/** The original package.json, parsed. A file that is not JSON fails the step rather than hiding the claims. */
function parsePackageJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch (err) {
    throw new Error(`original package.json is not valid JSON: ${err instanceof Error ? err.message : String(err)}`);
  }
}

/** Pure orchestration: source in, resurrected file set + diff + tarball out. */
export async function resurrect(
  input: {
    jobId: string;
    packageName: string;
    version: string;
    spec: BehaviouralSpec;
    vulns: VulnerabilityInfo[];
    originalFiles: OriginalFile[];
  },
  deps: ResurrectDeps,
): Promise<ResurrectResult> {
  const output = await deps.llm.completeJson(resurrectionOutputSchema, {
    system: SYSTEM_PROMPT,
    user: buildUserPrompt(input),
  });

  // Store every file.
  for (const file of output.files) {
    await deps.putResurrectedFile(input.jobId, file.path, file.content);
  }

  // Diff against the original (paths are relative to the package root).
  const oldByPath = new Map(input.originalFiles.map((f) => [f.path, f.content]));
  const diff = diffFiles(
    output.files.map((nf) => ({
      path: nf.path,
      // The model may drop the tarball's "package/" prefix; compare against the same file either way.
      oldText: oldByPath.get(nf.path) ?? oldByPath.get(`package/${nf.path}`) ?? '',
      newText: nf.content,
    })),
  );
  const diffKey = await deps.putDiff(input.jobId, {
    jobId: input.jobId,
    files: diff.map((d) => ({
      path: d.path,
      added: d.added,
      removed: d.removed,
    })),
    fullDiff: diff,
  });

  // Build the tarball the sandbox will install (entries under package/).
  const packFiles: ExtractedFile[] = output.files.map((f) => ({
    relativePath: f.path.startsWith('package/') ? f.path : `package/${f.path}`,
    content: Buffer.from(f.content, 'utf8'),
  }));
  const tar = deps.createTarball ?? createTarball;
  const tarball = await tar(packFiles);
  const resurrectedTarballKey = await deps.putTarball(input.jobId, tarball);

  const pkgJsonText = (oldByPath.get('package/package.json') ?? oldByPath.get('package.json'));
  const { accepted, rejected } = checkDependencyChanges(
    output.dependencyChanges,
    pkgJsonText === undefined ? undefined : parsePackageJson(pkgJsonText),
    input.vulns.map((v) => v.id),
  );

  return {
    jobId: input.jobId,
    packageName: input.packageName,
    version: input.version,
    resurrectedPrefix: `jobs/${input.jobId}/resurrected`,
    resurrectedTarballKey,
    diffKey,
    removedApis: output.removedApis,
    dependencyChanges: accepted,
    rejectedDependencyChanges: rejected,
    resurrectedSizeBytes: output.files.reduce((n, f) => n + f.content.length, 0),
    sourcePrefix: `jobs/${input.jobId}/original`,
    tarballKey: `jobs/${input.jobId}/original/package.tgz`,
    llm: deps.llm.info,
  };
}
