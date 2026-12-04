# Necromancer — AWS Architecture

Proposed serverless architecture for the resurrection ritual. All infrastructure is defined in AWS CDK v2 (TypeScript), region `us-east-1`, no hand-created console resources.

## Diagram

```mermaid
flowchart TD
    subgraph Client
        WEB["Next.js static site\n(Graveyard, Ritual timeline, Soul Report)\nS3 + CloudFront or Amplify"]
    end

    subgraph Edge["API layer"]
        AGW["API Gateway (REST)\nusage plan: 2 rps, burst 5\ndaily quota on live resurrections"]
    end

    subgraph Orchestration
        SFN["Step Functions (Standard workflow)\nExhume → Inspect → BindSoul → Resurrect → VerifySoul → Report\nRetry w/ backoff + Catch on every step"]
    end

    subgraph Pipeline["Pipeline Lambdas (Node 20, TS)"]
        EXH["exhume\nnpm registry + OSV.dev"]
        INSP["inspect\nBedrock: behavioural spec"]
        BIND["bind-soul\nspec → seeded fast-check properties\n(plain code, no model call),\nrecorded against ORIGINAL code"]
        RES["resurrect\nBedrock: modernized code (ESM, types,\nCVE fixes, dep upgrades)"]
        VER["verify-soul\norchestrates differential run"]
        REP["report\nSoul Report JSON + badge SVG"]
    end

    subgraph Sandbox["Sandbox (untrusted code)"]
        SBX["Sandbox Lambda\nruns original vs resurrected code\nunder fast-check\nIAM: logs only · 60 s timeout · memory cap · no AWS creds"]
    end

    subgraph Data
        DDB[("DynamoDB (on-demand)\njobs table")]
        S3[("S3\nblock public access\ntarballs, code, results, reports\nlifecycle: expire temp after 7 d")]
    end

    subgraph Model
        BR["LlmClient (one module)\nBedrock on AWS, or Gemini / Ollama\nzod-validated JSON output\nmax 4096 output tokens"]
    end

    WEB -->|"start job / get job / badge"| AGW
    AGW -->|"startExecution"| SFN
    AGW -->|"list graveyard / get job"| DDB
    SFN --> EXH --> INSP --> BIND --> RES --> VER --> REP
    INSP --> BR
    RES --> BR
    BIND --> SBX
    VER --> SBX
    EXH --> S3
    RES --> S3
    VER --> S3
    REP --> S3
    REP --> DDB
    EXH -.->|"npm registry + OSV.dev APIs"| EXT["Public internet"]
    WEB -.->|"reads pre-computed Soul Reports\n(zero Bedrock calls)"| S3
```

Data flows between steps as S3 keys plus small metadata; the full tarball, diffs, and test results never travel through the state machine payload.

## The ritual, step by step

1. **Exhume** — Lambda fetches package metadata + tarball from the npm registry and CVEs from OSV.dev, stores the tarball in S3, writes the job row in DynamoDB.
2. **Inspect** — Bedrock reads the source and emits a JSON behavioural spec of the public API (functions, inputs, outputs, edge cases), validated with zod.
3. **Bind the soul** — the spec becomes a seeded property descriptor (plain code, no model call); the sandbox runs it with fast-check against the original code and records every input, output and any write into the arguments.
4. **Resurrect** — Bedrock modernizes the code (ESM, TypeScript types, deprecated API removal, dependency upgrades); the new code is stored in S3.
5. **Verify the soul** — the sandbox runs the same properties against original and resurrected code side by side; every property must agree.
6. **Report** — Soul Report JSON and badge SVG written to S3; job status and metrics updated in DynamoDB. The frontend reads pre-computed reports; live jobs poll DynamoDB through the API.

## Service limits (verified against AWS documentation)

| Concern | Limit | Source |
| --- | --- | --- |
| Lambda function timeout | Hard cap well above our 60 s sandbox / 30 s pipeline timeouts; memory configurable to 10,240 MB | [Lambda quotas](https://docs.aws.amazon.com/lambda/latest/dg/gettingstarted-limits.html) |
| Lambda invocation payload | 6 MB async / 256 KB sync — pass S3 keys, not payloads, between steps | Lambda quotas |
| Step Functions state input/output | 256 KB per state — the reason all artifacts go through S3 | Step Functions quotas |
| Step Functions state machine definition | 1 MB hard limit — ours is ~10 task states, no risk | [Step Functions quotas](https://docs.aws.amazon.com/step-functions/latest/dg/limits.html) |
| Step Functions throughput (Standard) | 2,000 executions/s, 4,000 state transitions/s; **new accounts start with reduced state-transition quotas**, raised automatically with usage | Step Functions docs |
| Bedrock model quotas | Per-model tokens-per-minute on the `bedrock-runtime` endpoint; **new accounts may get lower-than-default quotas**, increases are granted on request, not automatically | [Bedrock quotas](https://docs.aws.amazon.com/bedrock/latest/userguide/quotas.html) |
| API Gateway throttling | Usage plan enforces 2 rps / burst 5 + daily quota | AWS API Gateway docs |

## Risks

### 1. Sandboxing untrusted code (highest severity)
A Lambda is a container, not a security boundary. Malicious package code can attempt network exfiltration, fork bombs, or timing attacks. Mitigations, all of which we must actually enforce in CDK and code:

- Sandbox Lambda role gets **zero permissions** except CloudWatch Logs; no S3, no DynamoDB, no Bedrock, no secrets in the environment.
- No VPC = no NAT (cost guardrail), but Lambda outside a VPC still has internet access. To block egress we must add a **VPC with no route to the internet** (private subnets, no NAT gateway) — this costs nothing extra and is the single most important sandbox control. Without it, untrusted code can phone home.
- 60 s timeout, capped memory, capped concurrency (reserved concurrency of 1–2) so a fork bomb or infinite loop burns bounded money.
- `npm install --ignore-scripts` everywhere; never run package lifecycle scripts.
- Network calls inside the sandbox are the exfil vector; also strip credentials from the environment.
- Honest framing for the hackathon: this is a hardened-but-not-formal sandbox. Real isolation would need Firecracker/Fargate; note that as a known limitation.

### 2. Bedrock costs and quotas
- No free tier for inference: every Inspect/Resurrect call is billed per token. A full ritual makes two model calls (Inspect and Resurrect); the risk is unlimited triggered rituals, mitigated by the usage-plan daily quota and the package@version cache.
- New accounts often get low default TPM/RPM on Claude models, so the pipeline can hit throttling errors mid-ritual. Centralize Bedrock calls in one module with retry/backoff on `ThrottlingException` and a circuit breaker: after N throttle failures, fail the job gracefully and surface "model busy" in the UI instead of retrying forever.
- Cap `maxTokens` per call and reject packages > 200 KB unpacked so prompts stay bounded.
- Keep the $1 budget alert as the backstop; also set an AWS Budget action (not just an alert) if the account supports it.

### 3. Step Functions limits
- 256 KB state payload: pass S3 keys and job IDs only; never inline code, diffs, or test output in the state.
- New accounts start with reduced state-transition quotas; our workflows are ~10 transitions per execution, so per-ritual volume is fine — the daily resurrection quota keeps total transitions bounded anyway.
- Standard (not Express) is correct: we need the 1-year max duration headroom, execution history for debugging, and the ritual can exceed 5 minutes.
- Every step needs Retry with exponential backoff plus a Catch that records the failed step and job status, so a half-dead package produces an honest "resurrection failed" report rather than a stuck execution.

### 4. Secondary risks
- **LLM output quality**: Bedrock can emit invalid code or hallucinated APIs — every output crosses a zod schema; a failed validation retries the prompt once, then fails the job with the reason.
- **Non-determinism in differential testing**: fast-check properties must run with fixed seeds so old/new results are comparable.
- **npm/OSV rate limits and package squatting**: cache aggressively, validate package name format before any fetch.
- **Cost drift**: 7-day log retention, S3 lifecycle on temp prefixes, DynamoDB on-demand, and zero always-on resources keep the steady-state bill at ~$0 until Jan 29, 2027.

## Implementation status (Step 10 review)

- **API layer** is implemented as `ApiStack`: `POST /jobs`, `GET /jobs/{jobId}`; stage throttle 2 rps / burst 5; 20 live resurrections per UTC day via a DynamoDB counter; per-package cache; the state machine records `currentStep` between steps so polling shows real progress. There is no `GET /reports/{id}` yet.
- **Sandbox egress is NOT blocked.** The "VPC with no route to the internet" control recommended under risk 1 is not built, because `npm install` for the package's own dependencies needs registry access. Current mitigations: zero IAM permissions (verified in the synthesized template), runtime credentials scrubbed before package code is imported, `--ignore-scripts`, 60 s timeout, 1 GB memory. A proper fix is a VPC with an allow-listed registry proxy.
- **Not deployed.** Everything above synthesizes with `cdk synth`; nothing has run against AWS or Bedrock.
- **The same steps run locally.** `scripts/local-pipeline.mts` runs the identical step logic with an in-memory store and a child-process sandbox (empty environment, Node's permission model, 60 s limit), with Gemini's free tier or a local Ollama model in place of Bedrock. Every real report in the repo came from it; see the README.
