import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Soul Report — Necromancer' };

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
