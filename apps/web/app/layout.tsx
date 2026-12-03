import type { Metadata } from 'next';
import Link from 'next/link';
import './globals.css';

export const metadata: Metadata = {
  title: 'Necromancer — resurrecting abandoned npm packages',
  description:
    'Necromancer modernizes dead npm packages and proves the resurrected code behaves exactly like the original.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="antialiased">
        <a className="skip-link" href="#main">
          Skip to content
        </a>
        <header className="border-b border-grave-panel2">
          <nav
            aria-label="Primary"
            className="mx-auto flex max-w-5xl items-center justify-between gap-4 px-4 py-4"
          >
            <Link href="/" className="text-lg font-semibold tracking-tight text-grave-moss">
              🧟 Necromancer
            </Link>
            <ul className="flex items-center gap-6 text-sm text-grave-muted">
              <li>
                <Link href="/" className="hover:text-grave-text">
                  Graveyard
                </Link>
              </li>
              <li>
                <Link href="/summon" className="hover:text-grave-text">
                  Summon
                </Link>
              </li>
            </ul>
          </nav>
        </header>
        <main id="main" className="mx-auto max-w-5xl px-4 py-10">
          {children}
        </main>
        <footer className="border-t border-grave-panel2 px-4 py-6 text-center text-xs text-grave-muted">
          Every claim is backed by evidence: property tests, diffs and OSV ids. Dead
          honest about failures.
        </footer>
      </body>
    </html>
  );
}
