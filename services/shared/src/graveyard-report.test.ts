import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { buildGraveyardReport, graveyardReportSchema, MAX_DIFF_LINES_PER_FILE, type GraveyardInput } from './graveyard-report.js';

const REPORTS = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..', '..', 'demo-data', 'reports');

describe('graveyardReportSchema', () => {
  it('accepts every bundled report, so the web type and this schema agree', () => {
    const files = readdirSync(REPORTS).filter((f) => f.endsWith('.json'));
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) {
      const result = graveyardReportSchema.safeParse(JSON.parse(readFileSync(join(REPORTS, f), 'utf8')));
      expect(result.success, `${f}: ${result.success ? '' : result.error.message}`).toBe(true);
    }
  });
});

const base: GraveyardInput = {
  pipelineReport: {
    jobId: 'local-x',
    packageName: 'x',
    version: '1.0.0',
    status: 'SOUL_CORRUPTED',
    metrics: {
      vulnerabilitiesRemoved: 1,
      deprecatedApisRemoved: 0,
      dependencyChanges: [
        { name: 'evil-dep', action: 'remove', reason: 'vuln', vulnIds: ['GHSA-1'] },
        { name: 'new-dep', action: 'add', reason: 'needed', vulnIds: ['GHSA-2'] },
      ],
      propertiesTotal: 2,
      propertiesPassed: 1,
      propertiesFailed: 1,
      sizeBeforeBytes: 10,
      sizeAfterBytes: 9,
      yearsDead: 3,
    },
    divergences: [{ propertyId: 'prop-1-b', functionName: 'b', kind: 'output', input: [1], originalOutput: 1, resurrectedOutput: 2 }],
    rejectedDependencyChanges: [
      { change: { name: 'x', action: 'upgrade', version: '1.0.1', reason: 'r', vulnIds: ['GHSA-1'] }, reason: 'x is not a dependency of the original package, so it cannot be upgraded' },
    ],
    keys: { spec: '', properties: '', diff: '', originalSnapshot: '', resurrectedSnapshot: '', resurrectedSource: '', badge: '', report: '' },
    createdAt: '2026-12-04T00:00:00.000Z',
  },
  descriptor: {
    seed: 1,
    numRuns: 50,
    packageName: 'x',
    version: '1.0.0',
    entryPoint: 'package/index.js',
    properties: [
      { id: 'prop-0-a', functionName: 'a', params: [{ name: 'n', kind: 'integer' }], returnType: 'integer', propertySeed: 1, notes: [] },
      { id: 'prop-1-b', functionName: 'b', params: [], returnType: 'integer', propertySeed: 2, notes: ['edge'] },
    ],
  },
  original: {
    jobId: 'local-x',
    phase: 'original',
    seed: 1,
    numRuns: 50,
    results: [
      { propertyId: 'prop-0-a', functionName: 'a', propertySeed: 1, samples: [{ input: [1], output: 1 }] },
      { propertyId: 'prop-1-b', functionName: 'b', propertySeed: 2, samples: [{ input: [], output: 1 }, { input: [], output: 1 }] },
    ],
    finishedAt: '',
    durationMs: 1,
  },
  verification: {
    jobId: 'local-x',
    status: 'SOUL_CORRUPTED',
    propertiesTotal: 2,
    propertiesPassed: 1,
    propertiesFailed: 1,
    divergences: [{ propertyId: 'prop-1-b', functionName: 'b', kind: 'output', input: [1], originalOutput: 1, resurrectedOutput: 2 }],
    originalSnapshotKey: '',
    resurrectedSnapshotKey: '',
  },
  vulnerabilities: [
    { id: 'GHSA-1', summary: 'bad dep' },
    { id: 'GHSA-2', summary: 'other' },
  ],
  deprecatedApis: [],
  dependencyCount: 1,
  lastPublishDate: '2020-01-01T00:00:00.000Z',
  diff: [{ path: 'package/index.js', lines: Array.from({ length: MAX_DIFF_LINES_PER_FILE + 10 }, (_, i) => ({ op: 'added' as const, line: `l${i}`, newNo: i })), added: 0, removed: 0 }],
  llm: { inspect: { provider: 'gemini', model: 'g' }, resurrect: { provider: 'gemini', model: 'g' } },
  ritual: {
    runner: 'local',
    ranAt: '2026-12-04T10:00:00.000Z',
    durationMs: 5,
    modelCalls: 2,
    rateLimitRetries: 0,
    tokens: { prompt: 1, output: 1, thinking: 0 },
    reusedSteps: [],
  },
  badgeSvgRef: '/demo-badges/x.svg',
};

describe('buildGraveyardReport', () => {
  const r = buildGraveyardReport(base);

  it('marks each property from the verification and counts its recorded samples', () => {
    expect(r.properties.map((p) => [p.id, p.status, p.samples])).toEqual([
      ['prop-0-a', 'passed', 1],
      ['prop-1-b', 'failed', 2],
    ]);
    expect(r.properties[1]!.divergence).toEqual({ input: [1], originalOutput: 1, resurrectedOutput: 2 });
  });

  it('credits a vulnerability only to a change that removed, replaced or upgraded something', () => {
    expect(r.vulnerabilities).toEqual([
      { id: 'GHSA-1', summary: 'bad dep', addressedBy: 'remove evil-dep' },
      { id: 'GHSA-2', summary: 'other' },
    ]);
  });

  it('carries the rejected claims so the page can show them', () => {
    expect(r.rejectedDependencyChanges?.map((x) => x.change.name)).toEqual(['x']);
  });

  it('caps a huge diff and says how much was cut', () => {
    const lines = r.diff[0]!.lines;
    expect(lines).toHaveLength(MAX_DIFF_LINES_PER_FILE + 1);
    expect(lines.at(-1)).toEqual({ op: 'equal', line: '… 10 more lines not shown' });
    expect(lines[0]).toEqual({ op: 'added', line: 'l0' });
  });

  it('is never synthetic, says how it was produced, and carries the corrupted badge', () => {
    expect(r.synthetic).toBe(false);
    expect(r.note).toContain('gemini / g');
    expect(r.badgeStatus).toBe('corrupted');
    expect(r.ritual?.modelCalls).toBe(2);
  });
});
