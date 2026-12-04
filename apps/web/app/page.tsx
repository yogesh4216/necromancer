import Link from 'next/link';
import { Tombstone } from '@/components/Tombstone';
import { REAL_REPORTS, SAMPLE_REPORTS, partitionReports } from '@/lib/demo';

export const metadata = { title: 'The Graveyard — Necromancer' };

export default function GraveyardPage() {
  const { finished, pending } = partitionReports(REAL_REPORTS);
  return (
    <>
      <section className="mist -mx-4 mb-12 rounded-xl px-4 py-10 text-center">
        <h1 className="text-3xl font-bold tracking-tight text-grave-bone sm:text-4xl">
          The Graveyard
        </h1>
        <p className="mx-auto mt-4 max-w-xl text-grave-muted">
          Abandoned npm packages and the CVEs they still carry. Each tombstone shows how
          long the package lay dead. Green glow: the soul survived the resurrection.
        </p>
      </section>

      {finished.length > 0 && (
        <section aria-labelledby="done-h" className="mb-14">
          <h2 id="done-h" className="mb-2 text-xl font-semibold text-grave-bone">
            Resurrected (real runs)
          </h2>
          <p className="mb-6 text-sm text-grave-muted">
            Each report came from a real run of the full ritual: live npm and OSV.dev data, a real model, and
            the package&apos;s code run in an isolated child process. A corrupted soul means the rewrite
            changed behaviour and the ritual caught it.
          </p>
          <ul className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {finished.map((report) => (
              <li key={report.jobId}>
                <Tombstone report={report} />
              </li>
            ))}
          </ul>
        </section>
      )}

      {pending.length > 0 && (
        <section aria-labelledby="pending-h" className="mb-14">
          <h2 id="pending-h" className="mb-2 text-xl font-semibold text-grave-bone">
            Awaiting resurrection
          </h2>
          <p className="mb-6 text-sm text-grave-muted">
            Real data from the npm registry and OSV.dev for each package&apos;s latest version.
            The ritual has not been run on these yet.
          </p>
          <ul className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {pending.map((report) => (
              <li key={report.jobId}>
                <Tombstone report={report} />
              </li>
            ))}
          </ul>
        </section>
      )}

      <section aria-labelledby="sample-h">
        <h2 id="sample-h" className="mb-2 text-xl font-semibold text-grave-bone">
          What a finished ritual looks like
        </h2>
        <p className="mb-6 text-sm text-grave-muted">
          Hand-written illustrative samples that show the verified and corrupted states.
          They are not the output of a real run.
        </p>
        <ul className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {SAMPLE_REPORTS.map((report) => (
            <li key={report.jobId}>
              <Tombstone report={report} />
            </li>
          ))}
        </ul>
      </section>

      <p className="mt-12 text-center text-sm text-grave-muted">
        This page reads bundled reports: no backend or model call is made to render it.{' '}
        <Link className="text-grave-moss underline" href="/summon">
          Summon your own resurrection →
        </Link>
      </p>
    </>
  );
}
