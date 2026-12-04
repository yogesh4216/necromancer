import { describe, expect, it, vi } from 'vitest';
import { soulReportSchema, type ResurrectionOutput, type VerificationResult } from '../../shared/src/index.js';
import { generateBadge } from '../../shared/src/badge.js';
import { buildReport } from './logic.js';

const verification = (status: 'SOUL_VERIFIED' | 'SOUL_CORRUPTED'): VerificationResult => ({
  jobId: 'job-1',
  status,
  propertiesTotal: 4,
  propertiesPassed: status === 'SOUL_VERIFIED' ? 4 : 3,
  propertiesFailed: status === 'SOUL_VERIFIED' ? 0 : 1,
  divergences:
    status === 'SOUL_VERIFIED'
      ? []
      : [{ propertyId: 'prop-2-x', functionName: 'x', kind: 'output', input: [1], originalOutput: 1, resurrectedOutput: 2 }],
  originalSnapshotKey: 'jobs/job-1/soul-snapshot.json',
  resurrectedSnapshotKey: 'jobs/job-1/resurrected-soul-snapshot.json',
});

const resurrection = {
  removedApis: ['new Buffer()', 'url.parse()'],
  dependencyChanges: [
    { name: 'lodash.template', action: 'remove' as const, reason: 'RCE', vulnIds: ['GHSA-abc'] },
    { name: 'ms', action: 'upgrade' as const, version: '^2.1.3', reason: 'ReDoS', vulnIds: ['GHSA-def'] },
    { name: 'left-pad', action: 'add' as const, reason: 'needed', vulnIds: [] },
  ] as ResurrectionOutput['dependencyChanges'],
  rejectedDependencyChanges: [
    {
      change: { name: 'lodash', action: 'upgrade' as const, version: '4.4.1', reason: 'own version bump', vulnIds: ['GHSA-xyz'] },
      reason: 'lodash is not a dependency of the original package, so it cannot be upgraded',
    },
  ],
  resurrectedSizeBytes: 3_500,
};

function makeDeps() {
  const stored: Record<string, unknown> = {};
  const jobUpdates: { jobId: string; status: string }[] = [];
  const deps = {
    putReport: vi.fn(async (jobId: string, report: unknown) => {
      stored.report = report;
      return `jobs/${jobId}/soul-report.json`;
    }),
    putBadge: vi.fn(async (jobId: string, svg: string, status: 'verified' | 'corrupted') => {
      stored.badge = svg;
      stored.badgeStatus = status;
      return `jobs/${jobId}/badge-${status}.svg`;
    }),
    updateJob: vi.fn(async (jobId: string, status: string, _reportKey: string) => {
      jobUpdates.push({ jobId, status });
    }),
  };
  return { deps, stored, jobUpdates };
}

const baseInput = {
  jobId: 'job-1',
  packageName: 'dead-pkg',
  version: '2.0.0',
  lastPublishDate: '2018-03-04T00:00:00.000Z',
  originalUnpackedSize: 5_000,
  verification: verification('SOUL_VERIFIED'),
  resurrection,
  keys: {
    spec: 'jobs/job-1/spec.json',
    properties: 'jobs/job-1/properties.json',
    diff: 'jobs/job-1/diff.json',
    originalSnapshot: 'jobs/job-1/soul-snapshot.json',
    resurrectedSnapshot: 'jobs/job-1/resurrected-soul-snapshot.json',
    resurrectedSource: 'jobs/job-1/resurrected/src/',
    badge: 'jobs/job-1/badge.svg',
    report: 'jobs/job-1/soul-report.json',
  },
  llm: {
    inspect: { provider: 'gemini' as const, model: 'gemini-3.8-flash' },
    resurrect: { provider: 'gemini' as const, model: 'gemini-3.8-flash' },
  },
};

describe('buildReport', () => {
  it('computes honest metrics and marks the job RESURRECTED', async () => {
    const { deps, stored, jobUpdates } = makeDeps();
    const report = await buildReport(baseInput, deps);

    expect(report.status).toBe('RESURRECTED');
    expect(report.metrics.vulnerabilitiesRemoved).toBe(2); // remove+upgrade with vulnIds
    // A rejected claim is reported but never counted.
    expect(report.rejectedDependencyChanges).toEqual(resurrection.rejectedDependencyChanges);
    expect(report.metrics.deprecatedApisRemoved).toBe(2);
    expect(report.metrics.propertiesPassed).toBe(4);
    expect(report.metrics.propertiesFailed).toBe(0);
    expect(report.metrics.sizeBeforeBytes).toBe(5_000);
    expect(report.metrics.sizeAfterBytes).toBe(3_500);
    expect(report.metrics.yearsDead).toBeGreaterThan(5);
    expect(stored.badge).toContain('soul verified ✅');
    expect(jobUpdates[0]).toEqual({ jobId: 'job-1', status: 'RESURRECTED' });
  });

  it('reports SOUL_CORRUPTED with divergences and the red badge', async () => {
    const { deps, stored, jobUpdates } = makeDeps();
    const report = await buildReport(
      { ...baseInput, verification: verification('SOUL_CORRUPTED') },
      deps,
    );

    expect(report.status).toBe('SOUL_CORRUPTED');
    expect(report.divergences).toHaveLength(1);
    expect(report.divergences[0]).toMatchObject({ originalOutput: 1, resurrectedOutput: 2 });
    expect(stored.badge).toContain('soul corrupted ❌');
    expect(stored.badge).toBe(generateBadge('corrupted'));
    expect(jobUpdates[0]!.status).toBe('SOUL_CORRUPTED');
  });

  it('does not count dependency changes without vuln ids as vuln removals', async () => {
    const { deps } = makeDeps();
    const report = await buildReport(
      {
        ...baseInput,
        resurrection: {
          ...resurrection,
          dependencyChanges: resurrection.dependencyChanges.map((c) => ({ ...c, vulnIds: [] })),
        },
      },
      deps,
    );
    expect(report.metrics.vulnerabilitiesRemoved).toBe(0);
  });

  it('records zero years dead when the publish date is missing', async () => {
    const { deps } = makeDeps();
    const report = await buildReport(
      { ...baseInput, lastPublishDate: null },
      deps,
    );
    expect(report.metrics.yearsDead).toBe(0);
  });

  it('records which provider and model ran Inspect and Resurrect, in the stored report too', async () => {
    const { deps, stored } = makeDeps();
    const llm = {
      inspect: { provider: 'ollama' as const, model: 'gemma4:latest' },
      resurrect: { provider: 'bedrock' as const, model: 'us.anthropic.claude-sonnet-4-20250514-v1:0' },
    };
    const report = await buildReport({ ...baseInput, llm }, deps);
    expect(report.llm).toEqual(llm);
    expect((stored.report as { llm: unknown }).llm).toEqual(llm);
    expect(soulReportSchema.parse(stored.report).llm).toEqual(llm);
  });
});

describe('soulReportSchema llm field', () => {
  const stored = async () => {
    const { deps, stored: s } = makeDeps();
    await buildReport(baseInput, deps);
    return s.report as Record<string, unknown>;
  };

  it('still accepts reports written before the field existed', async () => {
    const { llm: _dropped, ...old } = await stored();
    expect(soulReportSchema.safeParse(old).success).toBe(true);
  });

  it('rejects an unknown provider or an empty model', async () => {
    const report = await stored();
    const bad = (llm: unknown) => soulReportSchema.safeParse({ ...report, llm }).success;
    expect(bad({ inspect: { provider: 'openai', model: 'x' }, resurrect: { provider: 'gemini', model: 'x' } })).toBe(false);
    expect(bad({ inspect: { provider: 'gemini', model: '' }, resurrect: { provider: 'gemini', model: 'x' } })).toBe(false);
    expect(bad({ inspect: { provider: 'gemini', model: 'x' } })).toBe(false);
  });
});
