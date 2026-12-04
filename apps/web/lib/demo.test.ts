import { describe, expect, it } from 'vitest';
import { REAL_REPORTS, SAMPLE_REPORTS, partitionReports } from './demo';
import type { SoulReport } from './types';

const r = (packageName: string, status: SoulReport['status'], synthetic = false) =>
  ({ packageName, status, synthetic }) as unknown as SoulReport;

describe('partitionReports', () => {
  it('puts finished real runs first (verified before corrupted), pending apart, samples nowhere', () => {
    const { finished, pending } = partitionReports([
      r('zeta', 'SOUL_CORRUPTED'),
      r('xmldom', 'PENDING'),
      r('beta', 'RESURRECTED'),
      r('sample', 'RESURRECTED', true),
      r('alpha', 'RESURRECTED'),
    ]);
    expect(finished.map((x) => x.packageName)).toEqual(['alpha', 'beta', 'zeta']);
    expect(pending.map((x) => x.packageName)).toEqual(['xmldom']);
  });
});

describe('bundled reports', () => {
  it('no real report is synthetic, and every sample is', () => {
    expect(REAL_REPORTS.filter((x) => x.synthetic === true)).toEqual([]);
    expect(SAMPLE_REPORTS.every((x) => x.synthetic === true)).toBe(true);
  });

  it('every finished real report says how it was produced', () => {
    for (const x of partitionReports(REAL_REPORTS).finished) {
      expect(x.llm, x.packageName).toBeDefined();
      expect((x as unknown as { ritual?: unknown }).ritual, x.packageName).toBeDefined();
    }
  });
});
