# Graveyard UI — Design

## Stack
Next.js 14 (App Router, `output: 'export'`), React 18, Tailwind CSS 3, TypeScript. No AWS SDK, no service imports. Types live in `apps/web/lib/types.ts` mirroring the shared zod schemas.

## Data
`/demo-data/reports/*.json` (repo root, per repo structure) are imported at build time by the Graveyard and Report pages. Demo mode (no `NEXT_PUBLIC_API_BASE`) uses the same shapes everywhere, so swapping in the real API changes one module (`lib/api.ts`).

## Components
- `Tombstone` — svg-topped stone, name, "dead for Xy", vuln count; green glow (box-shadow) when status RESURRECTED, cracked/red when SOUL_CORRUPTED, grey when pending. Links to the report.
- `RitualTimeline` — six steps, current step pulsing, completed steps with check; driven by a `step` state machine; polls in API mode, advances on a timer in demo mode.
- `MetricCard`, `PropertyTable` (pass/fail per property, diverging rows expandable), `DiffView` (side-by-side from the diff's line arrays; added green / removed red), `VulnList` (OSV ids link to osv.dev), `CopyBadge` (navigator.clipboard, markdown snippet fallback `<img src=...>`).

## Theme
- Background `#0a0e0b` (near-black with green undertone), panels `#141a15`, text `#e6e6df` (~15.5:1), muted `#9aa39a` (≥ 4.6:1 on panels), accent `#7ee08a` (verified), `#e06a6a` (corrupted).
- Motion: `@media (prefers-reduced-motion: reduce)` → `animation: none` for all keyframes.
- Keyboard: semantic links/buttons, `:focus-visible` ring, skip-to-content link.

## Pages
- `/` — server component, reads demo reports via fs (build time), grid of tombstones.
- `/summon` — client form; validates `npm` package name; API or demo mode.
- `/ritual?job=...` — client, timeline + status; demo mode simulation.
- `/report?pkg=...` — client (searchParams), renders the bundled report; graveyard links here.

## Verification
`next build` (static export), serve `out/`, Playwright chromium screenshots of all four pages at 1280×800, inspected for contrast/layout; iterate.
