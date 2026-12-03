# Kiro usage write-up

## What was built with the Kiro IDE

Everything in this repo was produced in the IDE agent session: five specs under
`.kiro/specs/`, the steering docs, four hooks, and the `soul-auditor` agent.

Observed in the IDE:

- **Steering held.** Rules in `security-and-cost.md` were checkable against the output.
  A late review against them found real violations (see "Review findings" below),
  so steering guides the work but does not enforce it. The CDK-synth hook is the
  closest thing to enforcement.
- **Tests caught what review did not.** A hostile-tarball test found that
  extraction hung on a `..` entry. A real OSV fixture test found that the
  vulnerability parser read the wrong response shape and would have reported
  zero CVEs for every package.
- **Hooks are only as narrow as their trigger.** A `UserPromptSubmit` hook with no
  matcher fires on every prompt. The "Summon a new spirit" hook now filters on the
  phrase inside a command hook.
- **`invoke_sub_agent` did not find `soul-auditor`** right after it was created
  (registry not refreshed), so the audit was run by hand against the agent's written
  criteria. Reload the IDE before relying on a freshly created agent.

## Kiro CLI

**Not yet evaluated.** Step 9 asked for one real task through the Kiro CLI, and that
has not been done: the earlier draft of this file described CLI behaviour that was
never observed, and was removed. To complete it:

1. In a terminal at the repo root, run `kiro-cli`.
2. Ask: "Run `npx tsx scripts/local-pipeline.mts safe-eval xmldom hoek lodash.set
   lodash.pick node-serialize` and summarise the results."
3. Record, from what you actually see: how context is supplied (no open-file context),
   whether hooks fire on file saves, whether `soul-auditor` is selectable, and how
   output formatting differs.

## Review findings (Step 10)

| Area | Finding | Fix |
| --- | --- | --- |
| Security | OSV parser read `results[].vulns`, the real API returns top-level `vulns`. Every exhume would report 0 CVEs. | Parser fixed, test uses a real response shape |
| Security | Tar extraction threw inside a stream handler: hostile archive hung instead of failing | `filter` hook, rejection after extraction, hostile-archive test |
| Security | Sandbox role had X-Ray permissions and unused env vars | Tracing removed, no env, credentials scrubbed before importing package code |
| Security | S3 access was whole-bucket | Scoped to `jobs/*` |
| Security | Bedrock IAM named a foundation model, but the model id is an inference profile | Both ARNs granted, no wildcard actions |
| Cost | No API Gateway at all: no throttle, no quota, no cache | `ApiStack`: 2 rps / burst 5, 20 live runs per UTC day, per-package cache |
| Cost | No log retention | 7 days on all 10 log groups |
| Honesty | OSV outage was swallowed and reported as 0 CVEs | Step now fails and retries |
| Honesty | Failure marker overwrote `REJECTED_OVERSIZE` with `FAILED` | Conditional update |
| Honesty | Graveyard "reports" were hand-written with invented advisory ids | Replaced with real data; samples labelled and ids replaced |
| Tests | Step 8 "fix" for `add` was still weak; tar safety untested; no handler tests | Real-function oracle, hostile-archive tests, handler tests |
| WCAG | Tombstone removed the focus ring; heading levels skipped; `aria-label` did not contain visible text; `dl` markup invalid; placeholder and borders below contrast; one title for all pages | All fixed; axe-core run is clean on every page |

## Known gaps

- The ritual has not run end to end: no AWS deployment and no Bedrock call yet.
- The Soul Report page reads bundled reports; there is no `GET /reports/{id}` endpoint.
- The sandbox is not network-isolated (npm install needs egress). It has no IAM
  permissions, no credentials, `--ignore-scripts`, and a 60 s limit.
- Reserved concurrency is not set on the sandbox: new accounts have low concurrency
  quotas and a reservation could fail the deploy.
- Cache key is the package name (latest version at first run), not `package@version`.
