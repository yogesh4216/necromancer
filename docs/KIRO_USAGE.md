# How we used Kiro

This is an account of what was actually done and observed, including what did not
work. Counts were taken from the repository on the day of writing.

## At a glance

| Item | Count |
| --- | --- |
| Specs (`.kiro/specs/`) | 5 (15 files: requirements, design, tasks each) |
| Steering docs (`.kiro/steering/`) | 4 |
| Agent hooks (`.kiro/hooks/`) | 5 |
| Custom agents (`.kiro/agents/`) | 1 (`soul-auditor`) |
| MCP servers configured | 3 (`aws-docs`, `context7`, `playwright`) |
| Test files / test cases | 21 files / 124 cases (120 `it` blocks, some parameterised), all passing |
| Property-based tests (`fc.assert` calls) | 22, across 9 test files |
| Git commits | 9 |

## Surfaces used

**Kiro IDE: used for everything.** All specs, steering, hooks, the custom agent, the
CDK app, the services and the web app were produced in IDE agent sessions.

**Kiro CLI: not used.** Step 9 asked for one real task through the CLI, and it has
not been done. An earlier draft of this file described CLI behaviour that was never
observed; it was removed. There is therefore no IDE-vs-CLI comparison here. To
complete it, run `kiro-cli` at the repo root and ask it to run
`npx tsx scripts/local-pipeline.mts safe-eval xmldom hoek lodash.set lodash.pick node-serialize`,
then record from what you see: how context is supplied, whether hooks fire,
whether `soul-auditor` can be selected, and how output differs.

## Specs, and spec-driven vs vibe coding

| Spec | Covers | Shipped as |
| --- | --- | --- |
| `exhume` | npm + OSV clients, version resolver, 200 KB guard, safe tar extraction, Exhume Lambda | `services/shared`, `services/pipeline/exhume` |
| `soul-binding` | Bedrock gateway, behavioural spec, property descriptor, sandbox runner, Inspect + BindSoul | `services/shared`, `services/sandbox`, `services/pipeline/{inspect,bind-soul}` |
| `resurrection` | Resurrect, VerifySoul, Report, failure marker, Step Functions | `services/pipeline/*`, `infra/stacks/pipeline-stack.ts` |
| `graveyard-ui` | Graveyard, Summon, Ritual timeline, Soul Report | `apps/web` |
| `llm-providers` | `LlmClient` with Bedrock, Gemini and Ollama providers; retries and rate limits; key hygiene; model recorded in each Soul Report | `services/shared/src/llm`, `scripts/llm-check.mts` |

The architecture proposal (Step 1, `docs/architecture.md`) was done vibe-style: one
prompt, a diagram and a risk list, no spec. Every later step was spec-first.

What the specs did in practice:

- **They forced decisions before code.** The most important design choice, that
  BindSoul emits a JSON *property descriptor* interpreted by one generic runner
  instead of model-written test code, was made in `soul-binding/design.md`. It is
  what makes old-vs-new comparison deterministic. Writing the spec first made the
  determinism requirement concrete (fixed seed + per-property seed offset).
- **They gave the tests something to check.** Requirements such as "exactly 200 KB
  passes, one byte over fails" became boundary tests directly.

What they did not do:

- **They did not prevent the worst bugs.** The OSV response-shape bug and the
  tar-extraction hang were both in spec-conforming code. Real data and a hostile
  input found them, not the spec.
- **They drifted.** `soul-binding/design.md` kept saying the sandbox downloads from
  S3 after the implementation changed to base64-in-payload (so the sandbox needs no
  S3 permission). It was corrected during the final review.
- **The task lists are not a progress record.** Each `tasks.md` was written after
  the work shipped, with every box ticked at creation. A note at the top of each file
  says so. We did not use the IDE's interactive requirements→design→tasks approval
  flow; the spec files were authored directly.

There was no controlled comparison, so no claim is made about speed. The honest
observation is narrower: specs improved the *design* of the sandbox/determinism
core, and had no visible effect on the defects that came from wrong assumptions
about external systems.

### The `llm-providers` spec: Kiro, then Claude Code

Unlike the first four, this spec went through requirements, design and tasks in order,
with an approval recorded at each stage (the design lists the external facts it checked
and the amendments made at approval). In Kiro, the requirements, design and task list
were written, and so was the first part of the implementation: the provider-neutral
engine, the backoff, redaction and JSON helpers, the three providers and the factory,
with their tests. That code had two failing tests when it was handed over.

The rest was finished in Claude Code, against the same design and ticking `tasks.md`
as each task's check passed: the two failures were fixed (one was a real bug: an
API key pasted into `LLM_PROVIDER` escaped redaction because the value was lower-cased
before the key pattern ran), the pipeline was moved onto `LlmClient` and `bedrock.ts`
removed, the model was recorded in the Soul Report and shown on the report page, CDK
was pinned to `LLM_PROVIDER=bedrock` and proven otherwise unchanged by diffing the
synthesized templates, and the secrets tests, `.env.example`, `tsx` and
`npm run llm:check` were added.

Privacy note: on the Gemini free tier Google may use submitted content to improve its
products. Necromancer sends only public npm source, but it should not be pointed at
private code.

## Steering docs and what each changed

| Doc | Effect visible in the repo |
| --- | --- |
| `product.md` | Scope limits (JS only, under 200 KB) became the size guard in two places; "be honest about failures" became the `SOUL_CORRUPTED` report path, the divergence panel, and later the removal of invented demo results; the zero-cost Graveyard became bundled static reports. |
| `tech.md` | Fixed the stack (Node 20, ESM, CDK v2, Standard Step Functions with Retry + Catch on every step); one Bedrock module with a token cap; zod validation on all external and LLM output; every Lambda split into `handler.ts` / `logic.ts` / tests; no `any`. |
| `structure.md` | Set the folder layout used throughout. One deviation: `apps/web/lib/types.ts` re-declares the report types instead of importing them from `services/shared`, because Next cannot import across the app boundary. The two can drift. |
| `security-and-cost.md` | Drove the sandbox design (no IAM beyond logs, tarball passed in the payload, `--ignore-scripts`), the throttle, quota, log retention and lifecycle rules. It did not enforce itself: the Step 10 review found violations (whole-bucket S3 access, X-Ray permissions on the sandbox role, no API throttling at all, no log retention). All were fixed and checked in the synthesized template. |

## Agent hooks and what they automated

| Hook | Trigger | Does |
| --- | --- | --- |
| `test-on-service-save` | save of `services/**/*.ts` | runs the whole Vitest suite (about 2 s), not only related tests |
| `cdk-synth-on-infra-save` | save of `infra/**` | `cdk synth`, then flags NAT gateways, provisioned concurrency, IAM wildcards |
| `sync-docs-on-spec-change` | save of a spec file | agent prompt to refresh README Features and `docs/architecture.md` |
| `soul-audit-on-test-save` | save of `*.test.ts` | agent prompt to run `soul-auditor` on the file |
| `summon-new-spirit` | prompt contains "summon a new spirit" | injects the instructions in `summon-new-spirit.prompt.md`: ask for a package, call the deployed API, save the report |

Honest status: **no hook was observed firing** in the session that created them
(the tool reported they activate on the next session start). Two corrections came
from review: `summon-new-spirit` originally fired on *every* prompt and called an API
endpoint that did not exist; it now filters on the phrase and uses real endpoints.
The CDK guard's logic was run by hand in the review and flagged 9 wildcard-resource
policies; after the fixes it reports none.

## The `soul-auditor` agent

`.kiro/agents/soul-auditor.md`, read-only tools. It reviews test files for seven
weaknesses: `IMPORT-ONLY`, `TAUTOLOGY`, `SWALLOWED-ERROR`, `NEVER-FAILS`,
`WRONG-ORACLE`, `MISSING-BOUNDARY`, `SEED-MISSING`.

- `invoke_sub_agent` could not find it right after creation ("not found in
  registry"), so the audit was applied by hand using its written criteria. It has not
  been run as an actual sub-agent.
- First pass: 4 findings in 15 files (two `TAUTOLOGY`, two `WRONG-ORACLE`). One of the
  four (the mutation sentinel in `soul-diff.test.ts`) was a marginal call.
- That pass read only 9 of the 15 files before declaring the rest clean. The fix for
  one finding (`add` in `soul-runner.test.ts`) was itself weak. The final review read
  the rest and found what the criteria should have caught earlier: a broad
  `catch { vulns = [] }` in Exhume (`SWALLOWED-ERROR`) whose own test locked the
  behaviour in, and an untested tar-safety claim.

Lesson: the criteria are useful, but the audit is only as good as the files it reads.

## MCP servers

Configured in `.kiro/settings/mcp.json`: `aws-docs`, `context7`, `playwright`.

Honest account of use:

- **`aws-docs` and `context7` tools were not available to the agent session**, so
  neither was called. Service limits (Step Functions quotas, Bedrock quotas, Lambda
  quotas) were confirmed by fetching the same AWS documentation pages directly.
  Nothing was looked up through `context7`; no fast-check API was checked that way.
- **`playwright` was used as a library**, not through the MCP server: scripts in
  `apps/web/e2e/` drive Chromium for screenshots, an axe-core accessibility audit and
  the README GIF.

So we cannot claim the MCP servers prevented anything. What actually caught
hallucinated or wrong API usage:

| Wrong assumption | Caught by |
| --- | --- |
| `Runtime.NODEJS_20`, `Billing.PAY_PER_REQUEST`, `tasks.TaskInput` do not exist in the installed CDK | `tsc` / `cdk synth` |
| OSV `POST /v1/query` returns `results[].vulns` (it returns top-level `vulns`) | a real API call, then a fixture test of the real shape |
| Bedrock IAM on a foundation-model ARN would allow an inference-profile model id | reading the model id format during review |
| Throwing in a tar `onentry` handler rejects the promise (it escapes as an unhandled stream error) | a hostile-archive test |

The OSV bug is the kind of mistake a docs lookup could have prevented, and it was
not made through one. Using `context7`/`aws-docs` for the service APIs in this repo
is the obvious next step.

## Property-based testing

**In the product.** `services/sandbox/soul-runner.ts` is the product's use of
fast-check. For each function in the behavioural spec, BindSoul emits a descriptor
(parameter kinds, `propertySeed = 424242 + index`, 50 runs). The sandbox builds an
arbitrary per kind and runs `fc.assert` with that seed, recording input/output pairs.
VerifySoul replays the *identical* descriptor against the resurrected code and
`compareSouls` diffs the snapshots, reporting every diverging input with both
outputs. Tests prove same descriptor + same code gives byte-identical snapshots, and
different seeds give different inputs.

Not yet shown: this has not run on a real package end to end (no deployed backend).

**In our own code.** 22 `fc.assert` calls in 9 files:

| Subject | Properties checked |
| --- | --- |
| version resolver | result is a member of the input; never a prerelease when a stable exists; max version when untagged; stable `latest` tag wins |
| size guard | accepts exactly when size is at most 200 KB; reason states the measured KB |
| line diff | `equal+removed` rebuilds the old text, `equal+added` the new; counts and line numbers are consistent; identical input gives no changes |
| soul comparator | identical snapshots verify; mutating one sample yields exactly one divergence |
| property descriptor | one property per function, valid kinds, unique seeds, pure and deterministic |
| badge | XML escaping round-trips; SVG is well-formed for either status |
| API start/get job | invalid names never reach a dependency; job ids are deterministic; ids cannot address quota rows |
| sandbox helpers | no job id containing a path separator or dot is accepted |

Property tests found real problems: the first prerelease generator produced invalid
semver (the test, not the code, was wrong), and the diff-count property exposed an
off-by-one in my assumption about empty strings. The bugs that mattered most (OSV
shape, tar hang) were found by real-data and hostile-input tests rather than
properties.

## Review findings (Step 10)

| Area | Finding | Fix |
| --- | --- | --- |
| Correctness | OSV parser read the wrong shape: every package would show 0 CVEs | parser + real-shape fixture test |
| Security | tar extraction hung on a `..` entry | `filter` hook, rejection afterwards, hostile-archive test |
| Security | sandbox role had X-Ray permission and unused env vars | tracing and env removed; credentials scrubbed before package code loads |
| Security | S3 access was bucket-wide; Bedrock grant named the wrong resource type | `jobs/*` only; foundation-model + inference-profile ARNs |
| Cost | no API Gateway: no throttle, quota or cache | `ApiStack`: 2 rps / burst 5, 20 runs per UTC day, per-package cache |
| Cost | no log retention | 7 days on all 10 log groups |
| Honesty | OSV outage reported as "0 CVEs"; failure marker overwrote `REJECTED_OVERSIZE` | step fails and retries; conditional update |
| Honesty | demo "reports" were hand-written with invented advisory ids | real data for 6 packages; samples labelled, ids replaced |
| WCAG AA | removed focus ring, skipped heading level, label not containing visible text, invalid `dl`, low-contrast placeholder and borders, one title for all pages | fixed; axe-core is clean on every page |

## Known gaps

- No deployment, so no live URL and no end-to-end ritual run.
- The Soul Report page reads bundled reports; there is no `GET /reports/{id}` endpoint.
- The sandbox has no network isolation (`npm install` needs egress); mitigations are
  listed in `docs/architecture.md`.
- No CDK stack for hosting the static site.
- Cache key is the package name (latest version at first run), not `package@version`.
