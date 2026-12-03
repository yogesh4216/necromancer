# 🧟 Necromancer

Resurrects abandoned npm packages: modernizes the code, removes known
vulnerabilities, and **proves** the new code behaves like the old with seeded
property-based differential tests (the "proof of soul").

## Features

- ✅ **Exhume** — npm registry + OSV.dev, 200 KB size guard, safe tarball extraction
- ✅ **Soul binding** — Bedrock behavioural spec, deterministic fast-check property descriptor, sandboxed run
- ✅ **Resurrection** — modernize, differential verification, Soul Report + SVG badge
- ✅ **Graveyard UI** — static Next.js site, WCAG AA (axe-core audited), reduced-motion aware
- 🔄 **Live pipeline** — code and CDK are complete and synthesize; not yet deployed or run end to end against Bedrock

## Status (what is real today)

| Piece | State |
| --- | --- |
| Unit + property tests (`npm test`) | passing |
| `cdk synth` (data, pipeline, api stacks) | passing |
| Real npm + OSV data for 6 abandoned packages in `demo-data/` | yes |
| Ritual (Inspect → Verify) on those packages | **not run**: needs deployed AWS + Bedrock |
| `demo-leftpad`, `demo-stringify`, `demo-defaults` | hand-written UI samples, labelled as such |

## Develop

```bash
npm install && npm test          # services
cd infra && npm install && npx cdk synth
cd apps/web && npm install && npm run build && node e2e/a11y.mjs
```

## Layout

See `.kiro/steering/structure.md`. Architecture and risks: `docs/architecture.md`.

MIT licensed.
