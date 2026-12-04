'use client';

import { Fragment, useState } from 'react';
import type { SoulReport, FileDiff } from '@/lib/types';
import { BASE_PATH, SITE_URL, badgeMarkdown, withBase } from '@/lib/site';

export function MetricCard({
  label,
  value,
  tone = 'neutral',
  detail,
}: {
  label: string;
  value: string;
  tone?: 'neutral' | 'good' | 'bad';
  detail?: string;
}) {
  const toneClass =
    tone === 'good'
      ? 'text-grave-moss'
      : tone === 'bad'
        ? 'text-grave-blood'
        : 'text-grave-bone';
  return (
    <div className="rounded-lg border border-grave-panel2 bg-grave-panel p-4">
      <dt className="text-xs uppercase tracking-widest text-grave-muted">{label}</dt>
      <dd className={`mt-1 text-2xl font-bold ${toneClass}`}>
        {value}
        {detail !== undefined && (
          <span className="mt-1 block text-xs font-normal text-grave-muted">{detail}</span>
        )}
      </dd>
    </div>
  );
}

export function PropertyTable({ report }: { report: SoulReport }) {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <table className="w-full border-collapse text-sm">
      <caption className="sr-only">
        Property-based differential test results for {report.packageName}
      </caption>
      <thead>
        <tr className="border-b border-grave-panel2 text-left text-grave-muted">
          <th scope="col" className="px-3 py-2 font-medium">Property</th>
          <th scope="col" className="px-3 py-2 font-medium">Function</th>
          <th scope="col" className="px-3 py-2 font-medium">Samples</th>
          <th scope="col" className="px-3 py-2 font-medium">Result</th>
        </tr>
      </thead>
      <tbody>
        {report.properties.map((p) => (
          <Fragment key={p.id}>
            <tr
              key={p.id}
              className={`border-b border-grave-panel2/60 ${p.status === 'failed' ? 'bg-grave-blood/5' : ''}`}
            >
              <td className="px-3 py-2 font-mono text-xs text-grave-muted">
                {p.id}
              </td>
              <td className="px-3 py-2 font-mono text-grave-bone">
                {p.functionName}({p.params.map((x) => x.name).join(', ')})
              </td>
              <td className="px-3 py-2 text-grave-muted">{p.samples}</td>
              <td className="px-3 py-2">
                {p.status === 'pending' ? (
                  <span className="text-grave-muted">not run yet</span>
                ) : p.status === 'passed' ? (
                  <span className="text-grave-moss">✅ passed</span>
                ) : (
                  <button
                    type="button"
                    aria-expanded={open === p.id}
                    onClick={() => setOpen(open === p.id ? null : p.id)}
                    className="text-grave-blood underline"
                  >
                    ❌ diverged {open === p.id ? '(hide)' : '(show why)'}
                  </button>
                )}
              </td>
            </tr>
            {p.status === 'failed' && open === p.id && p.divergence !== undefined && (
              <tr key={`${p.id}-detail`} className="border-b border-grave-panel2/60 bg-grave-panel2/40">
                <td colSpan={4} className="px-3 py-3">
                  <p className="text-xs text-grave-muted">
                    {p.divergence.detail ?? 'The outputs differ on this input:'}
                  </p>
                  <div className="mt-2 grid gap-2 sm:grid-cols-3">
                    <div className="rounded bg-grave-panel p-2 font-mono text-xs">
                      <p className="mb-1 text-grave-muted">input</p>
                      <code>{JSON.stringify(p.divergence.input)}</code>
                    </div>
                    <div className="rounded bg-grave-panel p-2 font-mono text-xs">
                      <p className="mb-1 text-grave-moss">original</p>
                      <code>{JSON.stringify(p.divergence.originalOutput)}</code>
                    </div>
                    <div className="rounded bg-grave-panel p-2 font-mono text-xs">
                      <p className="mb-1 text-grave-blood">resurrected</p>
                      <code>{JSON.stringify(p.divergence.resurrectedOutput)}</code>
                    </div>
                  </div>
                </td>
              </tr>
            )}
          </Fragment>
        ))}
      </tbody>
    </table>
  );
}

export function DiffView({ diffs }: { diffs: FileDiff[] }) {
  if (diffs.length === 0) {
    return <p className="text-sm text-grave-muted">No diff yet: the code has not been resurrected.</p>;
  }
  return (
    <div className="space-y-6">
      {diffs.map((d) => (
        <figure key={d.path}>
          <figcaption className="mb-2 font-mono text-xs text-grave-muted">
            {d.path} · {d.oldLanguage ?? 'js'} → {d.newLanguage ?? 'ts'}
          </figcaption>
          <div className="overflow-x-auto rounded-lg border border-grave-panel2">
            <table className="w-full border-collapse font-mono text-xs">
              <tbody>
                {d.lines.map((l, i) => (
                  <tr
                    key={i}
                    className={
                      l.op === 'added'
                        ? 'bg-grave-moss/10'
                        : l.op === 'removed'
                          ? 'bg-grave-blood/10'
                          : ''
                    }
                  >
                    <td className="w-8 select-none px-2 text-right text-grave-muted">
                      {l.op === 'removed' ? '−' : l.op === 'added' ? '+' : ' '}
                    </td>
                    <td
                      className={`whitespace-pre-wrap break-all px-3 py-1 ${
                        l.op === 'added'
                          ? 'text-grave-moss'
                          : l.op === 'removed'
                            ? 'text-grave-blood'
                            : 'text-grave-bone'
                      }`}
                    >
                      {l.line || ' '}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </figure>
      ))}
    </div>
  );
}

export function VulnList({ report }: { report: SoulReport }) {
  return (
    <ul className="space-y-3">
      {report.vulnerabilities.map((v) => (
        <li
          key={v.id}
          className="rounded-lg border border-grave-panel2 bg-grave-panel p-3"
        >
          <p className="font-mono text-sm">
            {report.synthetic === true ? (
              <span className="text-grave-blood">{v.id}</span>
            ) : (
              <a
                href={`https://osv.dev/vulnerability/${encodeURIComponent(v.id)}`}
                target="_blank"
                rel="noopener noreferrer"
                className="text-grave-blood underline"
              >
                {v.id}
                <span className="sr-only"> (opens OSV.dev in a new tab)</span>
              </a>
            )}
          </p>
          <p className="mt-1 text-sm text-grave-text">{v.summary}</p>
          {v.addressedBy !== undefined && (
            <p className="mt-1 text-xs text-grave-moss">✓ {v.addressedBy}</p>
          )}
        </li>
      ))}
    </ul>
  );
}

/** Claims the model made about dependencies that the ritual checked and did not accept. */
export function RejectedClaims({ report }: { report: SoulReport }) {
  const rejected = report.rejectedDependencyChanges ?? [];
  if (rejected.length === 0) return null;
  return (
    <div className="mt-4 rounded-lg border border-grave-edge bg-grave-panel p-3 text-sm">
      <p className="font-semibold text-grave-bone">Claims not accepted</p>
      <p className="mt-1 text-grave-muted">
        The model listed these dependency changes; they were checked against the original package.json and the
        advisories OSV.dev lists, and are not counted.
      </p>
      <ul className="mt-2 space-y-2">
        {rejected.map((r, i) => (
          <li key={`${r.change.name}-${i}`} className="text-grave-text">
            <span className="font-mono">
              {r.change.action} {r.change.name}
              {r.change.version !== undefined ? ` → ${r.change.version}` : ''}
              {r.change.vulnIds.length > 0 ? ` (${r.change.vulnIds.join(', ')})` : ''}
            </span>
            : {r.reason}.
          </li>
        ))}
      </ul>
    </div>
  );
}

export function CopyBadge({ report }: { report: SoulReport }) {
  const [copied, setCopied] = useState(false);
  /** Set when the clipboard refused: the markdown is shown to copy by hand. */
  const [manual, setManual] = useState<string | null>(null);
  const status = report.badgeStatus === 'verified' ? 'verified ✅' : 'corrupted ❌';

  async function copy() {
    const markdown = badgeMarkdown(report, SITE_URL ?? `${window.location.origin}${BASE_PATH}`);
    try {
      await navigator.clipboard.writeText(markdown);
      setManual(null);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch (err) {
      // The clipboard API needs a secure context and permission; say so and show the text.
      setManual(`${markdown}\n\n(Copy by hand: ${err instanceof Error ? err.message : 'clipboard unavailable'})`);
    }
  }

  return (
    <div>
      <div className="flex flex-wrap items-center gap-3">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={withBase(report.badgeSvgRef)}
          alt={`Badge: resurrected by necromancer, soul ${status}`}
          width={200}
          height={20}
        />
        <button
          type="button"
          onClick={copy}
          className="rounded border border-grave-panel2 bg-grave-panel2 px-3 py-1.5 text-sm text-grave-text border-grave-edge hover:bg-grave-panel"
        >
          {copied ? 'Copied! ✓' : 'Copy badge markdown'}
        </button>
      </div>
      {manual !== null && (
        <pre role="status" tabIndex={0} className="mt-2 overflow-x-auto whitespace-pre-wrap rounded bg-grave-panel2 px-3 py-2 text-xs text-grave-text">
          {manual}
        </pre>
      )}
    </div>
  );
}
