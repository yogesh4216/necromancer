import {
  generateBadge,
  yearsDead,
  type ReportLlm,
  type ResurrectionOutput,
  type SoulReport,
  type VerificationResult,
} from '../../shared/src/index.js';
import type { RejectedDependencyChange } from '../resurrect/dependency-changes.js';

export interface ReportDeps {
  putReport(jobId: string, report: SoulReport): Promise<string>;
  putBadge(jobId: string, svg: string, status: 'verified' | 'corrupted'): Promise<string>;
  updateJob(jobId: string, status: string, reportKey: string): Promise<void>;
}

export interface ReportInput {
  jobId: string;
  packageName: string;
  version: string;
  lastPublishDate: string | null;
  originalUnpackedSize: number;
  verification: VerificationResult;
  resurrection: {
    removedApis: string[];
    dependencyChanges: ResurrectionOutput['dependencyChanges'];
    /** Claims checkDependencyChanges did not accept; shown in the report, never counted. */
    rejectedDependencyChanges: RejectedDependencyChange[];
    resurrectedSizeBytes: number;
  };
  keys: SoulReport['keys'];
  /** Provider and model of the Inspect and Resurrect steps (recorded in every new report). */
  llm: ReportLlm;
}

function vulnerabilitiesRemoved(
  changes: ResurrectionOutput['dependencyChanges'],
): number {
  return changes.filter(
    (c) => (c.action === 'remove' || c.action === 'replace' || c.action === 'upgrade') && c.vulnIds.length > 0,
  ).length;
}

/** Build the honest report: metrics, divergences, badge. */
export async function buildReport(input: ReportInput, deps: ReportDeps): Promise<SoulReport> {
  const verified = input.verification.status === 'SOUL_VERIFIED';
  const status = verified ? 'RESURRECTED' : 'SOUL_CORRUPTED';

  const report: SoulReport = {
    jobId: input.jobId,
    packageName: input.packageName,
    version: input.version,
    status,
    metrics: {
      vulnerabilitiesRemoved: vulnerabilitiesRemoved(input.resurrection.dependencyChanges),
      deprecatedApisRemoved: input.resurrection.removedApis.length,
      dependencyChanges: input.resurrection.dependencyChanges,
      propertiesTotal: input.verification.propertiesTotal,
      propertiesPassed: input.verification.propertiesPassed,
      propertiesFailed: input.verification.propertiesFailed,
      sizeBeforeBytes: input.originalUnpackedSize,
      sizeAfterBytes: input.resurrection.resurrectedSizeBytes,
      yearsDead: yearsDead(input.lastPublishDate),
    },
    divergences: input.verification.divergences,
    rejectedDependencyChanges: input.resurrection.rejectedDependencyChanges,
    llm: input.llm,
    keys: input.keys,
    createdAt: new Date().toISOString(),
  };

  const reportKey = await deps.putReport(input.jobId, report);
  const badgeKey = await deps.putBadge(
    input.jobId,
    generateBadge(verified ? 'verified' : 'corrupted'),
    verified ? 'verified' : 'corrupted',
  );
  await deps.updateJob(input.jobId, status, reportKey);

  return { ...report, keys: { ...report.keys, badge: badgeKey, report: reportKey } };
}
