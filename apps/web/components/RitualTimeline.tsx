'use client';

import { useEffect, useState } from 'react';
import { RITUAL_STEPS, type JobStatus } from '@/lib/types';
import Link from 'next/link';
import { reportPath } from '@/lib/site';

interface PollResult {
  jobId: string;
  packageName: string;
  status: JobStatus;
  step: string;
  metrics?: unknown;
  failureReason?: string;
}

const POLL_INTERVAL_MS = 2_000;

function stepIndex(step: string): number {
  const i = RITUAL_STEPS.findIndex((s) => s.id === step);
  return i === -1 ? 0 : i;
}

export function RitualTimeline({ jobId, packageName }: { jobId: string; packageName?: string }) {
  const [job, setJob] = useState<PollResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Poll the job API until the ritual ends.
  useEffect(() => {
    let cancelled = false;
    const poll = async () => {
      try {
        const res = await fetch(
          `${process.env.NEXT_PUBLIC_API_BASE}/jobs/${encodeURIComponent(jobId)}`,
        );
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = (await res.json()) as PollResult;
        if (!cancelled) {
          setJob(data);
          setError(null);
          if (data.status === 'RUNNING') setTimeout(poll, POLL_INTERVAL_MS);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'poll failed');
          setTimeout(poll, POLL_INTERVAL_MS * 2);
        }
      }
    };
    void poll();
    return () => {
      cancelled = true;
    };
  }, [jobId]);

  if (error !== null) {
    return (
      <p role="alert" className="text-grave-blood">
        Could not reach the job API: {error}
      </p>
    );
  }

  const current = job === null ? 0 : stepIndex(job.step);
  const done =
    job !== null &&
    (job.status === 'RESURRECTED' ||
      job.status === 'SOUL_CORRUPTED' ||
      job.status === 'FAILED' ||
      job.status === 'REJECTED_OVERSIZE');
  const activeIndex = done ? RITUAL_STEPS.length - 1 : current;

  return (
    <div>
      <ol className="relative space-y-0 border-l border-grave-panel2 pl-6">
        {RITUAL_STEPS.map((step, i) => {
          const state =
            i < activeIndex ? 'done' : i === activeIndex && !done ? 'active' : done && i === activeIndex ? 'done' : 'todo';
          const marker =
            state === 'done'
              ? 'bg-grave-moss text-[#06230c]'
              : state === 'active'
                ? 'bg-grave-panel2 text-grave-moss'
                : 'bg-grave-panel text-grave-muted';
          return (
            <li key={step.id} className="relative pb-8" aria-current={state === 'active' ? 'step' : undefined}>
              <span
                aria-hidden="true"
                className={`absolute -left-[33px] flex h-6 w-6 items-center justify-center rounded-full border border-grave-panel2 text-xs font-bold ${marker} ${state === 'active' ? 'step-active' : ''}`}
              >
                {state === 'done' ? '✓' : i + 1}
              </span>
              <p
                className={`font-semibold ${
                  state === 'todo' ? 'text-grave-muted' : 'text-grave-bone'
                }`}
              >
                {step.label}
              </p>
              <p className="text-sm text-grave-muted">{step.blurb}</p>
              {state === 'active' && (
                <p className="mt-1 text-xs uppercase tracking-widest text-grave-moss">
                  in progress…
                </p>
              )}
            </li>
          );
        })}
      </ol>

      {job !== null && (
        <p className="mt-2 text-sm" aria-live="polite">
          Status:{' '}
          <span
            className={
              job.status === 'RESURRECTED'
                ? 'text-grave-moss'
                : job.status === 'RUNNING'
                  ? 'text-grave-bone'
                  : 'text-grave-blood'
            }
          >
            {job.status}
          </span>
          {packageName === undefined && job.packageName !== undefined
            ? ` · ${job.packageName}`
            : packageName !== undefined
              ? ` · ${packageName}`
              : ''}
          {job.failureReason !== undefined && (
            <span role="alert" className="mt-1 block text-grave-blood">
              {job.failureReason}
            </span>
          )}
          {done && job.status === 'RESURRECTED' && (
            <>
              {' — '}
              <Link className="text-grave-moss underline" href={reportPath(packageName ?? job.packageName)}>
                open the Soul Report →
              </Link>
            </>
          )}
        </p>
      )}
    </div>
  );
}
