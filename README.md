# 🧟 Necromancer

**Resurrect abandoned npm packages, and prove the resurrected code still behaves the same.**

Use it either way: **on AWS** with Amazon Bedrock, or **with an LLM like Gemini**
(free tier) or a local Ollama model, on your own machine.

**Live demo: https://yogesh4216.github.io/necromancer/**

**Demo video (2:54, narrated, captioned): [docs/media/necromancer-demo.mp4](docs/media/necromancer-demo.mp4)**
(captions: [`necromancer-demo.srt`](docs/media/necromancer-demo.srt); how it is built: [`video/README.md`](video/README.md))

![Demo: the Graveyard, a verified and a corrupted Soul Report, and the Summon page](docs/media/demo.gif)

*The live site is static: it shows bundled reports and cannot run a ritual (its Summon
page says so and gives the command). Every report not labelled "sample" is real.*

## The problem

Thousands of production apps depend on npm packages nobody maintains. They carry
known CVEs, use deprecated Node APIs and have no tests, so nobody dares touch them:
nobody knows what the code really does.

## What Necromancer does

1. **Exhume**: fetch the package from the npm registry, check it is under 200 KB,
   look up its vulnerabilities on OSV.dev.
2. **Inspect**: a model reads the code and writes a behavioural spec of the public API.
3. **Bind the soul**: the spec becomes a *seeded property descriptor*; fast-check runs
   it against the original code in a sandbox and records every input and output.
4. **Resurrect**: the model modernizes the code (ESM, types, no deprecated APIs, fixed dependencies).
5. **Verify the soul**: the identical seeded properties run against the new code and are diffed
   with the recording. Any divergence is reported with the input and both outputs.
6. **Report**: a Soul Report plus an SVG badge: *soul verified ✅* or *soul corrupted ❌*.

Failures are shown, not hidden: a corrupted soul lists exactly which property diverged.

## Real results

Every report below came from a real run of the full ritual with the local runner
(`scripts/local-pipeline.mts`) on 2026-12-04: live npm and OSV.dev data, Gemini's free
tier as the model, package code in an isolated child process. None was edited by hand;
each report records its model, model calls, tokens and run time.

| Package | Result | What happened |
| --- | --- | --- |
| [lodash.pick 4.4.0](https://yogesh4216.github.io/necromancer/report/?pkg=lodash.pick) | ✅ soul verified, 1/1 properties on 50 seeded samples | Rewritten as an ES module with TypeScript declarations. The model also claimed a dependency upgrade fixed the package's CVE; lodash.pick has no such dependency, so the claim is shown as not accepted and the CVE is not counted as removed. |
| [lodash.set 4.3.2](https://yogesh4216.github.io/necromancer/report/?pkg=lodash.set) | ✅ soul verified, 1/1 properties on 50 seeded samples | Rewritten as an ES module with TypeScript declarations. In 38 of the 50 samples `set` wrote into the object it was given; the rewrite returned the same value and left the object in the same state every time. No dependency changes claimed; its one CVE is not counted as removed. |
| [safe-eval 0.4.1](https://yogesh4216.github.io/necromancer/report/?pkg=safe-eval) | ❌ soul corrupted, 0/1 properties | The rewrite runs a strict-mode "hardening" prelude that assigns to `eval`, so every call throws a `SyntaxError`, even `(2) * 4`, which the original returns as 8. The ritual caught it; the report lists the diverging inputs. |

What these runs taught us, fixed in code (never in the reports):

- **The first "verified" result proved little.** lodash.pick passed on 50 random inputs that
  returned `{}` for 48 of them: random keys almost never name a property of a random
  object. The input generators now mix in a small shared vocabulary (keys, `a.b`-style
  paths, small expressions) and use parameter names (`object`, `props`) to line arguments
  up. The same function now gives 15 distinct outputs, and the same change exposed the
  safe-eval bug.
- **Model claims are checked.** A dependency change must name a dependency the original
  `package.json` declares, and an advisory must be one OSV.dev lists for the package,
  before it counts as a vulnerability removed.
- **Mutation is behaviour.** The runner used to record a call's arguments after the call,
  so for `set(object, path, value)` the "input" was the object `set` had already changed.
  The input is now recorded before the call, any write into the arguments is recorded
  separately, and the two versions must write the same.
- **Model JSON with code in it** (a regex like `\s` written with one backslash) is now
  accepted with the backslash kept, instead of failing the step.

hoek, node-serialize and xmldom are shown as *awaiting resurrection*: real
npm and OSV.dev data from the Exhume step only. Three labelled samples
(`demo-leftpad`, `demo-stringify`, `demo-defaults`) are hand-written and show the UI states.

## Run it on AWS, or with an LLM like Gemini

Both run the same six steps with the same code; one variable, `LLM_PROVIDER`, picks the
model behind a single `LlmClient`.

| | **On AWS** | **With Gemini (or Ollama)** |
| --- | --- | --- |
| Runs on | API Gateway, Step Functions, Lambda, DynamoDB, S3: one CDK app | your machine: `scripts/local-pipeline.mts`, package code in an isolated child process |
| Model | Amazon Bedrock (`LLM_PROVIDER=bedrock`) | Gemini's free tier (`LLM_PROVIDER=gemini`), or a local Ollama model (`ollama`) |
| Cost | billed per model call, with the guardrails below | free |
| Start | [Deploy](#deploy-aws-billed) | [Run it yourself](#run-it-yourself-free-no-aws) |

Every real report in this repo was made with Gemini on the local runner. The AWS stack
is synthesized and unit-tested; it was not deployed for this submission, because Bedrock
has no free tier.

Different models write different specs and code, so a result is only comparable between
runs on the same model; every report says which one it used.

## Run it yourself (free, no AWS)

Prerequisites: Node 22 (what we tested; the code targets Node 20+) and a free Gemini API key from
https://aistudio.google.com/apikey, or a local [Ollama](https://ollama.com).

```bash
git clone https://github.com/yogesh4216/necromancer && cd necromancer
npm ci
cp .env.example .env          # set GEMINI_API_KEY, or LLM_PROVIDER=ollama
npm run llm:check             # one tiny call: provider, model, latency, tokens
npx tsx --env-file=.env scripts/local-pipeline.mts lodash.pick
```

The ritual prints each step, the verdict, model calls, rate-limit retries, tokens and time,
and writes `demo-data/reports/<package>.json`.

- **At most 2 model calls per package** (Inspect and Resurrect). `--allow-repair` permits
  one repair retry per step on invalid JSON (up to 4 calls).
- **Outputs are cached** per `package@version` in `.necromancer/runs/` (gitignored), so a
  re-run after a code fix costs no quota. `--fresh` ignores the cache. A report built from
  cached outputs says so, and counts the calls that made them.
- **Package code runs in a child process** with an empty environment, under Node's
  permission model (it can read only its own work directory and write only its result
  file; no child processes), with dependencies installed with `--ignore-scripts`, and is
  killed after 60 s (`--timeout=`). It can still open network connections.
- **Rate limits.** Gemini 429s are retried 4 times (2 s base, doubling to a 60 s cap, with
  jitter; an advertised `Retry-After` or `retryDelay` is honoured up to 60 s). The
  free tier's daily quota is small: it ran out during our second full run of three
  packages. The error
  then names the model and the fixes: wait for the reset at midnight Pacific time, set
  `GEMINI_MODEL=gemini-3.5-flash-lite` (its own quota; in our runs it produced invalid
  JSON or ran past the 4096-token output cap), or `LLM_PROVIDER=ollama`.
- **Privacy.** On the free tier Google may use what you send to improve its products.
  Necromancer only sends public npm source; do not point it at private code.
- A variable exported in your shell wins over `.env`.

The web app:

```bash
npm run demo:badges                 # badges for every finished report
cd apps/web && npm ci && npm run build   # static site in apps/web/out, demo mode
```

## Deploy (AWS, billed)

Not done for this submission. Prerequisites: an AWS account (`us-east-1`), AWS CLI
configured, and Claude model access enabled in the Bedrock console. Set an AWS Budget
alert first.

```bash
cd infra && npm ci
npx cdk bootstrap                         # once per account/region
npx cdk deploy --all -c bedrockModelId=us.anthropic.claude-sonnet-4-20250514-v1:0
cd ../apps/web && NEXT_PUBLIC_API_BASE=<API endpoint, no trailing slash> npm run build
```

With `NEXT_PUBLIC_API_BASE` set, the Summon page starts real jobs and the Ritual page
polls them.

## Architecture

```mermaid
flowchart LR
    U["Browser<br/>static Next.js site"] -->|"POST /jobs · GET /jobs/id"| AGW["API Gateway<br/>2 rps, burst 5"]
    AGW --> START["start-job Lambda<br/>validate · cache · daily quota"]
    AGW --> GET["get-job Lambda"]
    START --> DDB[("DynamoDB<br/>on-demand")]
    GET --> DDB
    START -->|StartExecution| SFN

    subgraph SFN["Step Functions (Standard): Retry + Catch on every step"]
        direction LR
        EX[Exhume] --> IN[Inspect] --> BS[Bind soul] --> RS[Resurrect] --> VS[Verify soul] --> RP[Report]
    end

    EX -. "npm registry · OSV.dev" .-> NET(("public<br/>internet"))
    IN --> BR["LlmClient<br/>Bedrock on AWS, or Gemini / Ollama · max 4096 tokens"]
    RS --> BR
    BS -->|"tarball in payload"| SBX
    VS -->|"tarball in payload"| SBX
    SBX["Sandbox Lambda<br/>untrusted code · logs-only IAM"]
    SFN --> S3[("S3 · jobs/*<br/>7-day expiry")]
    SFN --> DDB
    SFN -->|"on any error"| FAIL["Failure marker<br/>status FAILED + reason"]
```

The local runner (`services/local-ritual/`) runs the same step logic modules with an
in-memory store and a child process in place of the sandbox Lambda. More detail and the
risk analysis are in [`docs/architecture.md`](docs/architecture.md).

The demo site is deployed by `.github/workflows/pages.yml`: typecheck and the test suite, the
static build under `/necromancer`, a Playwright smoke test (every report page and badge
loads, no 404s, no live ritual offered), an axe-core accessibility audit, then GitHub Pages.

## Cost guardrails

In code and visible in the synthesized template; none has been measured against a real
bill, because the stack has not been deployed:

| Guardrail | Where |
| --- | --- |
| 2 requests/s, burst 5 | API Gateway stage throttle |
| 20 live resurrections per UTC day | `start-job` (DynamoDB counter) |
| Same package never re-run | job id is a hash of the package name; finished, running and rejected jobs are served from cache |
| Packages over 200 KB rejected before any model call | Exhume guard (registry size, and again after extraction) |
| Model output capped at 4096 tokens | the shared `LlmClient` engine |
| DynamoDB on-demand, no NAT gateway, no provisioned concurrency, no always-on servers | CDK (checked on every infra save by a hook) |
| 7-day log retention; S3 `jobs/` objects expire after 7 days | CDK |
| The Graveyard makes zero model calls | reads bundled reports |

## Honest limitations

- **No AWS deployment**, so the Lambda pipeline, its sandbox and the API have only been
  synthesized and unit-tested. The real runs used the local runner, which shares the
  step logic but not the AWS wiring.
- **Few real results.** Three packages have finished the ritual. The free tier's daily
  quota is the limit, and on the last day its "high demand" 503s stopped two more.
- **A verified soul is evidence, not proof.** Properties cover what the model's spec
  described, on 50 small seeded inputs per function; behaviour the spec missed is not
  checked. "Deprecated APIs removed" and security hardening in the code are the model's
  claims, shown with the diff, not verified.
- **Neither sandbox is network-isolated.** The Lambda sandbox has logs-only IAM, scrubbed
  credentials, no install scripts and a 60 s limit; the local child also has an empty
  environment and Node's file and process restrictions. Neither is a formal security
  boundary: treat results for hostile packages with care.
- **The Soul Report page reads bundled reports**: there is no `GET /reports/{id}`, so a
  deployed job's report would not be shown in the UI yet.
- **JavaScript packages only**, single entry point, under 200 KB unpacked.
- The deployed cache key is the package name (latest version at first run), not
  `package@version`.
- The UI mirrors the report types in `apps/web/lib/types.ts`; a test validates every
  bundled report against the shared schema, so drift shows up as a failing test.

## Built with Kiro (and Claude Code)

Specs, steering docs, hooks and a custom test-auditing agent were done in Kiro; the
llm-providers spec was finished, and the local ritual, the real runs and the demo site
were built, in Claude Code. What each did, what worked and what did not is in
[`docs/KIRO_USAGE.md`](docs/KIRO_USAGE.md).

## License

[MIT](LICENSE)
