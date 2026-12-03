# 🧟 Necromancer

**Resurrect abandoned npm packages, and prove the resurrected code still behaves the same.**

![Demo: Graveyard, a Soul Report, and the simulated ritual](docs/media/demo.gif)

*The GIF is the static site in demo mode: bundled data, and a ritual that is
simulated on a timer (the page says so). No backend was involved.*

## The problem

Thousands of production apps depend on npm packages nobody maintains. They carry
known CVEs, use deprecated Node APIs and have no tests, so nobody dares touch them:
nobody knows what the code really does.

## What Necromancer does

1. **Exhume**: fetch the package from the npm registry, check it is under 200 KB,
   look up its vulnerabilities on OSV.dev.
2. **Inspect**: Amazon Bedrock reads the code and writes a behavioural spec of the public API.
3. **Bind the soul**: the spec becomes a *seeded property descriptor*; fast-check runs
   it against the original code in an isolated sandbox Lambda and records every input and output.
4. **Resurrect**: Bedrock modernizes the code (ESM, types, no deprecated APIs, fixed dependencies).
5. **Verify the soul**: the identical seeded properties run against the new code and are diffed
   with the recording. Any divergence is reported with the input and both outputs.
6. **Report**: a Soul Report plus an SVG badge: *soul verified ✅* or *soul corrupted ❌*.

Failures are shown, not hidden: a corrupted soul lists exactly which property diverged.

## Live URL

**Not deployed yet.** There is no hosted instance, so there is no URL to link. The
code synthesizes with `cdk synth` and the static site builds; nothing has been run
against AWS or Bedrock. See [Limitations](#honest-limitations).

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
    IN --> BR["Amazon Bedrock<br/>one module, max 4096 tokens"]
    RS --> BR
    BS -->|"tarball in payload"| SBX
    VS -->|"tarball in payload"| SBX
    SBX["Sandbox Lambda<br/>untrusted code · logs-only IAM"]
    SFN --> S3[("S3 · jobs/*<br/>7-day expiry")]
    SFN --> DDB
    SFN -->|"on any error"| FAIL["Failure marker<br/>status FAILED + reason"]
```

More detail and the risk analysis are in [`docs/architecture.md`](docs/architecture.md).

## Setup and deploy

Prerequisites: Node 20+, an AWS account (region `us-east-1`), AWS CLI configured
(`aws configure`), and **Claude model access enabled in the Bedrock console**.
Bedrock has no free tier; every Inspect and Resurrect call is billed.

```bash
git clone <this repo> && cd necromancer
npm install
npm test                                  # 124 tests, no AWS needed

# infrastructure
cd infra && npm install
npx cdk bootstrap                         # once per account/region
npx cdk deploy --all \
  -c bedrockModelId=us.anthropic.claude-sonnet-4-20250514-v1:0
# outputs: BucketName (NecromancerData) and the API endpoint (NecromancerApi)

# website
cd ../apps/web && npm install
NEXT_PUBLIC_API_BASE=<API endpoint, no trailing slash> npm run build
# static site is in apps/web/out: host it on S3 + CloudFront or Amplify
```

Try the exhume stage locally, with no AWS, against the live npm registry and OSV.dev:

```bash
npx tsx scripts/local-pipeline.mts safe-eval xmldom hoek lodash.set lodash.pick node-serialize
```

Without `NEXT_PUBLIC_API_BASE` the site runs in demo mode. Run the accessibility
audit with `cd apps/web && npm run build && node e2e/a11y.mjs`.

## Cost guardrails

All of these are in code and visible in the synthesized template, but none has been
measured against a real bill:

| Guardrail | Where |
| --- | --- |
| 2 requests/s, burst 5 | API Gateway stage throttle |
| 20 live resurrections per UTC day | `start-job` (DynamoDB counter) |
| Same package never re-run | job id is a hash of the package name; finished, running and rejected jobs are served from cache |
| Packages over 200 KB rejected before any model call | Exhume guard (checked on the registry size and again after extraction) |
| Bedrock output capped at 4096 tokens | the single shared Bedrock module |
| DynamoDB on-demand, no NAT gateway, no provisioned concurrency, no always-on servers | CDK (checked on every infra save by a hook) |
| 7-day log retention; S3 `jobs/` objects expire after 7 days | CDK |
| Graveyard page makes zero Bedrock calls | reads bundled reports |

The per-ritual Bedrock cost has not been measured. Set an AWS Budget alert before
deploying.

## Honest limitations

- **Never run end to end.** Not deployed, so there are no real resurrected packages
  yet. `demo-data/` holds six packages with real npm and OSV.dev data (the Exhume
  stage only) marked "awaiting ritual": xmldom (16 CVEs), safe-eval (5), hoek,
  lodash.set, lodash.pick, node-serialize (1 each). Three further entries
  (`demo-leftpad`, `demo-stringify`, `demo-defaults`) are hand-written samples of
  the finished UI states and are labelled "illustrative sample".
- **The sandbox is not network-isolated.** `npm install` needs registry access. It has
  no IAM permissions beyond logs, credentials are scrubbed before package code is
  imported, scripts are disabled, and it has a 60 s limit, but a Lambda is not a
  formal security boundary. Treat results for hostile packages with care.
- **The Soul Report page reads bundled reports.** There is no `GET /reports/{id}`
  endpoint yet, so a live job's report is not shown in the UI.
- **No CDK stack for the website**; host `apps/web/out` yourself.
- **Behavioural spec quality bounds the proof.** Property tests cover what the model
  described; behaviour it missed is not verified. Generated inputs are small and
  seeded, so passing is evidence, not a proof of equivalence.
- **JavaScript packages only**, single entry point, under 200 KB unpacked.
- The cache key is the package name (latest version at first run), not `package@version`.
- The UI mirrors report types in `apps/web/lib/types.ts` rather than importing them,
  so the two can drift.

## Built with Kiro

Specs, steering docs, hooks and a custom test-auditing agent: what each did, what
worked and what did not is in [`docs/KIRO_USAGE.md`](docs/KIRO_USAGE.md).

## License

[MIT](LICENSE)
