# Product: Necromancer

## One-liner
Necromancer resurrects abandoned npm packages: it modernizes dead code, patches known vulnerabilities, and **proves** the resurrected package behaves exactly like the original using property-based differential tests ("proof of soul").

## Problem
Thousands of production apps depend on npm packages nobody maintains anymore. They carry known CVEs, deprecated APIs and no tests. Teams are afraid to touch them because nobody knows what the code really does.

## Users
- Primary: engineering teams that depend on abandoned open-source packages.
- Secondary: security / compliance teams who must remediate vulnerable dependencies.

## Core flow (the "ritual")
1. **Exhume** – user enters an npm package name. We fetch its tarball and metadata from the npm registry, its last-publish date, and its known vulnerabilities from the OSV.dev public database.
2. **Inspect** – an LLM (Amazon Bedrock) reads the code and writes a behavioural spec of the public API: functions, inputs, outputs, edge cases.
3. **Bind the soul** – from that spec, generate fast-check property-based tests, and run them against the ORIGINAL code to record its behaviour.
4. **Resurrect** – the LLM modernizes the code (ESM, TypeScript types, removes deprecated APIs, upgrades or removes vulnerable dependencies).
5. **Verify the soul** – run the same properties against old and new code side by side (differential testing). Every property must agree.
6. **Report** – a public "Soul Report" page plus an SVG README badge: "Resurrected by Necromancer 🧟 – soul verified".

## Scope for the hackathon
- JavaScript/npm packages only, small packages (< 200 KB unpacked, single entry point).
- 5–6 pre-computed resurrections shown in the "Graveyard" so judges can browse them at zero cost.
- Live resurrections are rate-limited.

## Experience principles
- Spooky but professional: a dark graveyard theme with tombstones, a resurrection timeline and subtle motion. Never let the theme hurt readability or accessibility (WCAG AA contrast, keyboard navigable, respects prefers-reduced-motion).
- Every claim is backed by evidence: show the tests, the diffs and the vulnerability IDs.
- Be honest about failures: if the soul does not match, show exactly which property diverged and why.

## Success metrics shown in the UI
Vulnerabilities removed, deprecated APIs removed, properties verified, bundle-size change, years since last publish.
