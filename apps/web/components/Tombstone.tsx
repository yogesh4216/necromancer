import Link from 'next/link';
import type { SoulReport } from '@/lib/types';
import { reportPath } from '@/lib/site';

export function Tombstone({ report }: { report: SoulReport }) {
  const verified = report.status === 'RESURRECTED';
  const corrupted = report.status === 'SOUL_CORRUPTED';
  const cves = report.vulnerabilities.length;
  const stateLabel = verified
    ? 'soul verified ✅'
    : corrupted
      ? 'soul corrupted ❌'
      : 'awaiting ritual';
  const glow = verified
    ? 'tombstone-resurrected border-grave-moss/60'
    : corrupted
      ? 'border-grave-blood/60'
      : 'border-grave-edge';

  return (
    <Link
      href={reportPath(report.packageName)}
      className={`group block rounded-lg border-2 bg-grave-panel p-6 pb-4 transition-colors hover:bg-grave-panel2 ${glow}`}
    >
      <svg
        aria-hidden="true"
        viewBox="0 0 64 72"
        className={`mb-4 h-16 w-14 ${verified ? 'fill-grave-moss/25 stroke-grave-moss' : corrupted ? 'fill-grave-blood/20 stroke-grave-blood' : 'fill-grave-muted/10 stroke-grave-muted/60'}`}
      >
        <path d="M12 70 V26 C12 12 22 4 32 4 C42 4 52 12 52 26 V70 Z" strokeWidth="2.5" fill="inherit" />
        <line x1="32" y1="22" x2="32" y2="46" strokeWidth="2" />
        <line x1="24" y1="28" x2="40" y2="28" strokeWidth="2" />
        <line x1="26" y1="36" x2="38" y2="36" strokeWidth="2" />
      </svg>
      <h2 className="text-lg font-semibold text-grave-bone group-hover:text-white">
        {report.packageName}
      </h2>
      <p className="text-sm text-grave-muted">
        v{report.version} · dead for {report.metrics.yearsDead}y
      </p>
      <p className="mt-3 text-sm">
        <span className={cves > 0 ? 'text-grave-blood' : 'text-grave-muted'}>
          {cves === 0 ? 'no known CVEs' : `${cves} CVE${cves > 1 ? 's' : ''}`}
        </span>
        {' · '}
        <span
          className={verified ? 'text-grave-moss' : corrupted ? 'text-grave-blood' : 'text-grave-muted'}
        >
          {stateLabel}
        </span>
      </p>
      {report.synthetic === true && (
        <p className="mt-2 inline-block rounded border border-grave-edge px-2 py-0.5 text-xs text-grave-muted">
          illustrative sample
        </p>
      )}
    </Link>
  );
}
