# Graveyard UI — Requirements

## 1. Overview
`apps/web`: a statically-exported Next.js (App Router) + Tailwind site. Dark graveyard theme, professional, WCAG AA contrast, keyboard navigable, respects `prefers-reduced-motion`. The frontend never imports from `services/` (types only) and never uses the AWS SDK.

## 2. Pages
- **Graveyard (home)** — tombstones for each package: name, years since last publish, vuln count; resurrected packages glow green. Pre-computed reports from `/demo-data` load instantly (zero backend calls).
- **Summon** — npm package name input + validation, starts a resurrection via the job API (`POST /jobs`); when no API base is configured the page explains demo mode.
- **Ritual timeline** — live progress through Exhume → Inspect → Bind Soul → Resurrect → Verify Soul → Report, polling `GET /jobs/{jobId}`; in demo mode it simulates a ritual.
- **Soul Report** — metric cards, property results table, side-by-side code diff, vulnerability list with OSV ids, and a copy-the-badge button (SVG copied as markdown snippet).

## 3. Non-functional
- NFR1: Static export (`next build` → `out/`), deployable on S3/CloudFront.
- NFR2: All interactive elements reachable by keyboard; visible focus rings; AA contrast on dark background (#0b0f0a-ish with #e8e8e3 text).
- NFR3: `prefers-reduced-motion: reduce` disables all animations (glow pulse, mist drift).
- NFR4: Honest states: a corrupted soul shows exactly which property diverged.
- NFR5: Pages verified with Playwright screenshots; visual issues fixed.

## 4. API contract (consumed)
- `POST {API_BASE}/jobs` `{packageName}` → `{jobId}`
- `GET {API_BASE}/jobs/{jobId}` → `{jobId, status, step, metrics?}`
- `GET {API_BASE}/reports/{jobId}` → Soul Report JSON
When `NEXT_PUBLIC_API_BASE` is unset, the app runs in demo mode against bundled reports.
