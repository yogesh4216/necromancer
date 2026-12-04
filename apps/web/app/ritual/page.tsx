'use client';

import { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { RitualTimeline } from '@/components/RitualTimeline';
import { LiveRitualsDisabled } from '@/components/LiveRitualsDisabled';
import { isDemoMode } from '@/lib/demo';

function RitualContent() {
  const params = useSearchParams();
  const jobId = params.get('job');
  const pkg = params.get('pkg') ?? undefined;

  if (isDemoMode()) return <LiveRitualsDisabled />;

  if (jobId === null) {
    return (
      <p className="text-grave-muted">
        No ritual in progress. <Link href="/summon" className="text-grave-moss underline">Summon one →</Link>
      </p>
    );
  }

  return (
    <>
      <p className="mb-8 text-sm text-grave-muted">
        Ritual <code className="text-grave-moss">{jobId}</code>
      </p>
      <RitualTimeline jobId={jobId} packageName={pkg} />
    </>
  );
}

export default function RitualPage() {
  return (
    <section className="mx-auto max-w-2xl">
      <h1 className="mb-6 text-3xl font-bold tracking-tight text-grave-bone">
        The ritual
      </h1>
      <Suspense
        fallback={<p className="text-grave-muted">Consulting the spirits…</p>}
      >
        <RitualContent />
      </Suspense>
    </section>
  );
}
