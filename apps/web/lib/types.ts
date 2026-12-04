/** Mirror of the shared zod schemas (types only — no service imports). */

export type DiffOp = 'equal' | 'added' | 'removed';

export interface DiffLine {
  op: DiffOp;
  line: string;
}

export interface FileDiff {
  path: string;
  oldLanguage?: string;
  newLanguage?: string;
  lines: DiffLine[];
}

export interface DependencyChange {
  name: string;
  action: 'add' | 'remove' | 'replace' | 'upgrade';
  version?: string;
  reason: string;
  vulnIds: string[];
}

export interface PropertyResult {
  id: string;
  functionName: string;
  params: { name: string; kind: string }[];
  status: 'passed' | 'failed' | 'pending';
  samples: number;
  notes: string[];
  divergence?: {
    input: unknown[];
    originalOutput: unknown;
    resurrectedOutput: unknown;
    detail?: string;
  };
}

export interface Vulnerability {
  id: string;
  summary: string;
  addressedBy?: string;
}

/** Mirrors llmInfoSchema in services/shared/src/report-schema.ts. */
export interface LlmInfo {
  provider: 'bedrock' | 'gemini' | 'ollama';
  model: string;
}

export interface SoulReport {
  jobId: string;
  packageName: string;
  version: string;
  status: 'RESURRECTED' | 'SOUL_CORRUPTED' | 'PENDING' | 'FAILED';
  /** True for hand-written illustrative samples, never for real pipeline output. */
  synthetic?: boolean;
  note?: string;
  dependencyCount?: number;
  lastPublishDate: string | null;
  metrics: {
    vulnerabilitiesRemoved: number;
    deprecatedApisRemoved: number;
    dependencyChanges: DependencyChange[];
    propertiesTotal: number;
    propertiesPassed: number;
    propertiesFailed: number;
    sizeBeforeBytes: number;
    sizeAfterBytes: number;
    yearsDead: number;
  };
  properties: PropertyResult[];
  divergences: {
    propertyId: string;
    functionName: string;
    kind: string;
    input?: unknown[];
    originalOutput?: unknown;
    resurrectedOutput?: unknown;
    detail?: string;
  }[];
  vulnerabilities: Vulnerability[];
  deprecatedApis: string[];
  diff: FileDiff[];
  badgeStatus: 'verified' | 'corrupted';
  badgeSvgRef: string;
  /** Which provider and model ran Inspect and Resurrect. Absent on reports from before it was recorded. */
  llm?: { inspect: LlmInfo; resurrect: LlmInfo };
  /** Dependency changes the model claimed that were not accepted, with the reason. */
  rejectedDependencyChanges?: { change: DependencyChange; reason: string }[];
  /** How the report was produced. Mirrors `ritual` in services/shared/src/graveyard-report.ts. */
  ritual?: RitualInfo;
}

export interface RitualInfo {
  runner: 'local';
  ranAt: string;
  durationMs: number;
  /** Calls that produced the model outputs in this report (recorded when they were made). */
  modelCalls: number;
  rateLimitRetries: number;
  tokens: { prompt: number; output: number; thinking: number };
  /** Steps whose model output was replayed from the local cache in this run. */
  reusedSteps: ('inspect' | 'resurrect')[];
}

export type RitualStep =
  | 'exhume'
  | 'inspect'
  | 'bind-soul'
  | 'resurrect'
  | 'verify-soul'
  | 'report';

export const RITUAL_STEPS: { id: RitualStep; label: string; blurb: string }[] = [
  { id: 'exhume', label: 'Exhume', blurb: 'Digging up the package and its CVEs' },
  { id: 'inspect', label: 'Inspect', blurb: 'Learning the public API' },
  { id: 'bind-soul', label: 'Bind the Soul', blurb: 'Recording behaviour with property tests' },
  { id: 'resurrect', label: 'Resurrect', blurb: 'Modernizing code and dependencies' },
  { id: 'verify-soul', label: 'Verify the Soul', blurb: 'Differential testing, old vs new' },
  { id: 'report', label: 'Report', blurb: 'Writing the Soul Report' },
];

export type JobStatus =
  | 'RUNNING'
  | 'RESURRECTED'
  | 'SOUL_CORRUPTED'
  | 'FAILED'
  | 'REJECTED_OVERSIZE';
