'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { isDemoMode } from '@/lib/demo';

const NAME_RE = /^(?:@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/;

export default function SummonPage() {
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const router = useRouter();
  const demo = isDemoMode();

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = name.trim();
    if (!NAME_RE.test(trimmed) || trimmed.length > 214) {
      setError('That is not a valid npm package name (scoped names like @scope/pkg are fine).');
      return;
    }
    setError(null);
    setSubmitting(true);

    if (demo) {
      router.push(`/ritual?job=demo-${encodeURIComponent(trimmed)}&pkg=${encodeURIComponent(trimmed)}`);
      return;
    }

    try {
      const res = await fetch(`${process.env.NEXT_PUBLIC_API_BASE}/jobs`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ packageName: trimmed }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as { jobId: string };
      router.push(`/ritual?job=${encodeURIComponent(data.jobId)}`);
    } catch (err) {
      setError(err instanceof Error ? `The summoning failed: ${err.message}` : 'The summoning failed.');
      setSubmitting(false);
    }
  }

  return (
    <section className="mx-auto max-w-xl">
      <h1 className="text-3xl font-bold tracking-tight text-grave-bone">
        Summon a resurrection
      </h1>
      <p className="mt-3 text-grave-muted">
        Name an abandoned npm package. Necromancer will dig it up, learn its soul,
        modernize it, and prove the result behaves identically.
      </p>

      <form onSubmit={handleSubmit} className="mt-8" noValidate>
        <label htmlFor="pkg" className="block text-sm font-medium text-grave-muted">
          npm package name
        </label>
        <input
          id="pkg"
          name="packageName"
          type="text"
          autoComplete="off"
          spellCheck={false}
          value={name}
          onChange={(e) => setName(e.target.value)}
          aria-invalid={error !== null}
          aria-describedby={error ? 'pkg-error' : undefined}
          placeholder="e.g. left-pad"
          className="mt-2 w-full rounded-lg border border-grave-edge bg-grave-panel px-4 py-3 text-grave-text placeholder:text-grave-muted focus:border-grave-moss"
        />
        {error !== null && (
          <p id="pkg-error" role="alert" className="mt-2 text-sm text-grave-blood">
            {error}
          </p>
        )}
        <button
          type="submit"
          disabled={submitting}
          className="mt-4 w-full rounded-lg bg-grave-moss px-4 py-3 font-semibold text-[#06230c] transition-colors hover:brightness-110 disabled:opacity-60"
        >
          {submitting ? 'Chanting…' : '🕯️ Begin the ritual'}
        </button>
      </form>

      {demo && (
        <p className="mt-6 rounded-lg border border-grave-panel2 bg-grave-panel px-4 py-3 text-sm text-grave-muted">
          Demo mode: no live backend is configured, so the ritual will be
          simulated with a pre-computed package. Set <code className="text-grave-moss">NEXT_PUBLIC_API_BASE</code> to
          connect the real pipeline.
        </p>
      )}

      <ul className="mt-8 space-y-2 text-sm text-grave-muted">
        <li>· Packages larger than 200 KB unpacked are rejected before any model runs.</li>
        <li>· Every resurrection is cached: the same package@version is never re-run.</li>
        <li>· If the soul does not match, you will see exactly which property diverged.</li>
      </ul>
    </section>
  );
}
