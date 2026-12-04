import type { SoulReport } from './types';
import safeEval from '../demo-data/reports/safe-eval.json';
import xmldom from '../demo-data/reports/xmldom.json';
import hoek from '../demo-data/reports/hoek.json';
import lodashSet from '../demo-data/reports/lodash.set.json';
import lodashPick from '../demo-data/reports/lodash.pick.json';
import nodeSerialize from '../demo-data/reports/node-serialize.json';
import sampleLeftpad from '../demo-data/reports/demo-leftpad.json';
import sampleStringify from '../demo-data/reports/demo-stringify.json';
import sampleDefaults from '../demo-data/reports/demo-defaults.json';

/** Real reports: finished ones came from a real local ritual, PENDING ones from a real Exhume only. */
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

/** Split real reports by what has actually been run on them, from each report's own status. */
export function partitionReports(reports: readonly SoulReport[]): { finished: SoulReport[]; pending: SoulReport[] } {
  const finished = reports.filter((r) => r.status !== 'PENDING' && r.synthetic !== true);
  const pending = reports.filter((r) => r.status === 'PENDING');
  // Verified first, then corrupted; alphabetical within each.
  finished.sort((a, b) => Number(a.status !== 'RESURRECTED') - Number(b.status !== 'RESURRECTED') || a.packageName.localeCompare(b.packageName));
  return { finished, pending };
}

export const DEMO_REPORTS: SoulReport[] = [...REAL_REPORTS, ...SAMPLE_REPORTS];

export function findDemoReport(packageName: string | null): SoulReport | undefined {
  if (packageName === null) return DEMO_REPORTS[0];
  return DEMO_REPORTS.find((r) => r.packageName === packageName);
}

export const API_BASE: string | undefined = process.env.NEXT_PUBLIC_API_BASE;

export function isDemoMode(): boolean {
  return API_BASE === undefined || API_BASE === '';
}
