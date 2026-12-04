import Link from 'next/link';
import { localRitualCommand } from '@/lib/site';

/** Shown in demo mode (no API): what this site is, and how to run a real ritual. */
export function LiveRitualsDisabled() {
  return (
    <div role="note" className="mt-6 rounded-lg border border-grave-edge bg-grave-panel px-5 py-4 text-grave-text">
      <p className="font-semibold text-grave-bone">Live rituals are disabled on this demo site.</p>
      <p className="mt-2 text-sm text-grave-muted">
        It is a static site with no backend, so it cannot run package code or call a model. Every report in{' '}
        <Link href="/" className="text-grave-moss underline">
          the graveyard
        </Link>{' '}
        that is not marked as a sample is real: a finished report came from a real run of the full ritual, and a
        pending one holds only real npm and OSV.dev data from the first step. To summon one yourself, run it
        locally (free with a Gemini API key or a local Ollama model):
      </p>
      <pre tabIndex={0} aria-label="Commands to run a ritual locally" className="mt-3 overflow-x-auto rounded bg-grave-panel2 px-3 py-2 text-sm text-grave-moss">
        <code>{`git clone https://github.com/yogesh4216/necromancer && cd necromancer
npm ci
cp .env.example .env   # then set GEMINI_API_KEY, or LLM_PROVIDER=ollama
${localRitualCommand()}`}</code>
      </pre>
      <p className="mt-2 text-sm text-grave-muted">
        Package code runs in a child process with an empty environment, under Node&apos;s permission model, and is
        killed after 60 s. The report lands in <code>demo-data/reports/</code>.
      </p>
    </div>
  );
}
