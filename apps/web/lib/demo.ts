import type { SoulReport, RitualStep, JobStatus } from './types';
import safeEval from '../demo-data/reports/safe-eval.json';
import xmldom from '../demo-data/reports/xmldom.json';
import hoek from '../demo-data/reports/hoek.json';
import lodashSet from '../demo-data/reports/lodash.set.json';
import lodashPick from '../demo-data/reports/lodash.pick.json';
import nodeSerialize from '../demo-data/reports/node-serialize.json';
import sampleLeftpad from '../demo-data/reports/demo-leftpad.json';
import sampleStringify from '../demo-data/reports/demo-stringify.json';
import sampleDefaults from '../demo-data/reports/demo-defaults.json';

/** Real npm + OSV.dev data (Exhume step only; the ritual has not run yet). */
export const REAL_REPORTS = [
  safeEval,
  xmldom,
  hoek,
  lodashSet,
  lodashPick,
  nodeSerialize,
] as unknown as SoulReport[];

/** Hand-written samples that demonstrate the resurrected / corrupted UI states. */
export const SAMPLE_REPORTS = [
  sampleLeftpad,
  sampleStringify,
  sampleDefaults,
] as unknown as SoulReport[];

export const DEMO_REPORTS: SoulReport[] = [...REAL_REPORTS, ...SAMPLE_REPORTS];

export function findDemoReport(packageName: string | null): SoulReport | undefined {
  if (packageName === null) return DEMO_REPORTS[0];
  return DEMO_REPORTS.find((r) => r.packageName === packageName);
}

/** Demo-mode ritual simulation: a job that advances one step per tick. */
export function demoJobAt(jobId: string, ticks: number) {
  const report = SAMPLE_REPORTS[0]!;
  const stepOrder: RitualStep[] = [
    'exhume',
    'inspect',
    'bind-soul',
    'resurrect',
    'verify-soul',
    'report',
  ];
  const step = stepOrder[Math.min(ticks, stepOrder.length - 1)]!;
  const done = ticks >= stepOrder.length - 1;
  return {
    jobId,
    packageName: report.packageName,
    status: (done ? 'RESURRECTED' : 'RUNNING') as JobStatus,
    step,
    metrics: done ? report.metrics : undefined,
  };
}

export const API_BASE: string | undefined = process.env.NEXT_PUBLIC_API_BASE;

export function isDemoMode(): boolean {
  return API_BASE === undefined || API_BASE === '';
}

export function badgeMarkdown(report: SoulReport): string {
  const status = report.badgeStatus === 'verified' ? 'verified' : 'corrupted';
  return `[![Resurrected by Necromancer — soul ${status}](https://necromancer.example/badges/${report.packageName}-${status}.svg "soul ${status}")](https://necromancer.example/report/${report.packageName})`;
}
