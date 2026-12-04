'use client';

import { Suspense, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { DEMO_REPORTS, findDemoReport } from '@/lib/demo';
import {
  CopyBadge,
  DiffView,
  MetricCard,
  PropertyTable,
  VulnList,
  RejectedClaims,
} from '@/components/ReportParts';
import { llmCredit, ritualLine } from '@/lib/llm-credit';
import type { SoulReport } from '@/lib/types';
import { reportPath } from '@/lib/site';

function ReportContent() {
  const params = useSearchParams();
  const pkg = params.get('pkg');
  const [report] = useState<SoulReport | undefined>(() => findDemoReport(pkg));

  if (report === undefined) {
    return (
      <div>
        <p className="text-grave-muted">
          No report for “{pkg}”. This demo build only knows about{' '}
          {DEMO_REPORTS.map((r) => (
            <Link
              key={r.jobId}
              href={reportPath(r.packageName)}
              className="text-grave-moss underline"
            >
              {r.packageName}{' '}
            </Link>
          ))}
        </p>
      </div>
    );
  }

  const verified = report.status === 'RESURRECTED';
  const pending = report.status === 'PENDING';
  const bytes = (n: number) => `${(n / 1024).toFixed(1)} KB`;

  return (
    <article>
      <header className="mb-8">
        <h1 className="text-3xl font-bold tracking-tight text-grave-bone">
          {report.packageName}{' '}
          <span className="font-mono text-xl text-grave-muted">v{report.version}</span>
        </h1>
        <p className="mt-2">
          <span
            className={`text-lg font-semibold ${pending ? 'text-grave-bone' : verified ? 'text-grave-moss' : 'text-grave-blood'}`}
          >
            {pending ? 'awaiting ritual' : verified ? 'soul verified ✅' : 'soul corrupted ❌'}
          </span>
          <span className="text-grave-muted">
            {' '}
            {pending
              ? `· dead for ${report.metrics.yearsDead}y · ${report.vulnerabilities.length} known CVEs`
              : `· ${report.metrics.propertiesPassed}/${report.metrics.propertiesTotal} properties hold · dead for ${report.metrics.yearsDead}y`}
          </span>
        </p>
        {!pending &&
          [...llmCredit(report.llm), ritualLine(report.ritual)]
            .filter((line): line is string => line !== undefined)
            .map((line) => (
              <p key={line} className="mt-1 text-sm text-grave-muted">
                {line}
              </p>
            ))}
        {report.note !== undefined && (
          <p
            role="note"
            className="mt-4 rounded-lg border border-grave-edge bg-grave-panel px-4 py-3 text-sm text-grave-text"
          >
            {report.synthetic === true ? '🧪 Illustrative sample. ' : 'ℹ️ '}
            {report.note}
          </p>
        )}
      </header>

      <section aria-labelledby="metrics-h" className="mb-10">
        <h2 id="metrics-h" className="mb-4 text-xl font-semibold text-grave-bone">
          Metrics
        </h2>
        <dl className="grid grid-cols-2 gap-4 sm:grid-cols-3">
          {pending ? (
            <>
              <MetricCard
                label="Known vulnerabilities"
                value={String(report.vulnerabilities.length)}
                tone={report.vulnerabilities.length > 0 ? 'bad' : 'neutral'}
                detail="OSV.dev, latest version"
              />
              <MetricCard label="Years dead" value={`${report.metrics.yearsDead}y`} />
              <MetricCard label="Unpacked size" value={bytes(report.metrics.sizeBeforeBytes)} />
              <MetricCard
                label="Dependencies"
                value={String(report.dependencyCount ?? 0)}
              />
            </>
          ) : (
            <>
              <MetricCard
                label="Vulnerabilities removed"
                value={String(report.metrics.vulnerabilitiesRemoved)}
                tone={report.metrics.vulnerabilitiesRemoved > 0 ? 'good' : 'neutral'}
                detail={`of ${report.vulnerabilities.length} known · via checked dependency changes`}
              />
              <MetricCard
                label="Deprecated APIs removed"
                value={String(report.metrics.deprecatedApisRemoved)}
              />
              <MetricCard
                label="Properties verified"
                value={`${report.metrics.propertiesPassed}/${report.metrics.propertiesTotal}`}
                tone={report.metrics.propertiesFailed === 0 ? 'good' : 'bad'}
              />
              <MetricCard label="Bundle before" value={bytes(report.metrics.sizeBeforeBytes)} />
              <MetricCard
                label="Bundle after"
                value={bytes(report.metrics.sizeAfterBytes)}
                tone={report.metrics.sizeAfterBytes <= report.metrics.sizeBeforeBytes ? 'good' : 'bad'}
              />
              <MetricCard label="Years dead" value={`${report.metrics.yearsDead}y`} />
            </>
          )}
        </dl>
      </section>

      {!pending && (
        <>
      <section aria-labelledby="props-h" className="mb-10">
        <h2 id="props-h" className="mb-4 text-xl font-semibold text-grave-bone">
          Properties (the soul, tested)
        </h2>
        <div className="overflow-x-auto rounded-lg border border-grave-panel2">
          <PropertyTable report={report} />
        </div>
      </section>

      <section aria-labelledby="diff-h" className="mb-10">
        <h2 id="diff-h" className="mb-4 text-xl font-semibold text-grave-bone">
          The change (old → new)
        </h2>
        <DiffView diffs={report.diff} />
      </section>

        </>
      )}

      <section aria-labelledby="vuln-h" className="mb-10">
        <h2 id="vuln-h" className="mb-4 text-xl font-semibold text-grave-bone">
          Vulnerabilities (OSV.dev)
        </h2>
        {report.vulnerabilities.length === 0 ? (
          <p className="text-sm text-grave-muted">
            No known vulnerabilities for this version.
          </p>
        ) : (
          <VulnList report={report} />
        )}
        <RejectedClaims report={report} />
      </section>

      {!pending && (
        <section aria-labelledby="badge-h" className="mb-4">
          <h2 id="badge-h" className="mb-4 text-xl font-semibold text-grave-bone">
            Wear the badge
          </h2>
          <CopyBadge report={report} />
        </section>
      )}
    </article>
  );
}

export default function ReportPage() {
  return (
    <Suspense fallback={<p className="text-grave-muted">Opening the report…</p>}>
      <ReportContent />
    </Suspense>
  );
}
