'use client';

import { useEffect, useState } from 'react';
import { RITUAL_STEPS, type JobStatus } from '@/lib/types';
import { isDemoMode, demoJobAt } from '@/lib/demo';

interface PollResult {
  jobId: string;
  packageName: string;
  status: JobStatus;
  step: string;
  metrics?: unknown;
  failureReason?: string;
}

const POLL_INTERVAL_MS = 2_000;
const DEMO_STEP_MS = 2_500;

function stepIndex(step: string): number {
  const i = RITUAL_STEPS.findIndex((s) => s.id === step);
  return i === -1 ? 0 : i;
}

export function RitualTimeline({ jobId, packageName }: { jobId: string; packageName?: string }) {
  const demo = isDemoMode();
  const [job, setJob] = useState<PollResult | null>(null);
  const [ticks, setTicks] = useState(0);
  const [finalStep, setFinalStep] = useState<number>(0);
  const [error, setError] = useState<string | null>(null);

  // Demo mode: advance one step per interval.
  useEffect(() => {
    if (!demo) return;
    const timer = setInterval(() => {
      setTicks((t) => {
        const next = t + 1;
        if (next >= RITUAL_STEPS.length) clearInterval(timer);
        return Math.min(next, RITUAL_STEPS.length - 1);
      });
    }, DEMO_STEP_MS);
    return () => clearInterval(timer);
  }, [demo]);

  useEffect(() => {
    if (!demo) return;
    const simulated = demoJobAt(jobId, ticks);
    setJob(simulated);
    setFinalStep(ticks);
    if (simulated.status !== 'RUNNING' && ticks >= RITUAL_STEPS.length - 1) {
      setFinalStep(RITUAL_STEPS.length - 1);
    }
  }, [demo, ticks, jobId]);

  // API mode: poll.
  useEffect(() => {
    if (demo) return;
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
  }, [demo, jobId]);

  if (error !== null && !demo) {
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
      {demo && (
        <p role="note" className="mb-6 rounded-lg border border-grave-edge bg-grave-panel px-4 py-3 text-sm text-grave-text">
          Simulation: no backend is connected, so the steps advance on a timer and nothing is
          actually being resurrected.
        </p>
      )}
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
              <a className="text-grave-moss underline" href={`/report?pkg=${encodeURIComponent(packageName ?? job.packageName)}`}>
                open the Soul Report →
              </a>
            </>
          )}
        </p>
      )}
    </div>
  );
}
