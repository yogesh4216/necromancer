# Necromancer — what to say to Kiro, step by step

Copy each prompt into Kiro **in order**. Review what Kiro produces before moving on.
Commit to git after every step (small commits look good to judges).

---

## STEP 0 — Setup (30 min, do this first)

1. Create an empty folder `necromancer`, run `git init`, then open it in the **Kiro IDE**.
2. Copy this starter's `.kiro/` folder (steering + settings) into the project root.
3. In Kiro, open the **MCP** panel and check the servers connect (aws-docs, context7, playwright).
   - aws-docs needs `uv` installed: https://docs.astral.sh/uv/
4. AWS account:
   - Create a **new AWS account on the Free plan**. Use region **us-east-1**.
   - Set up an **AWS Budget alert at $1**.
   - Install AWS CLI + CDK: `npm i -g aws-cdk`, then run `aws configure`.
   - In the **Bedrock console → Model access**, enable a Claude model. Check that Bedrock is available on the Free plan; if it isn't, you must upgrade to the paid plan (your credits still apply).
5. Write down the **IDE vs CLI** experience as you go; you need it for the write-up.

---

## STEP 1 — Vibe session: sanity-check the architecture (15 min)

> Read all steering docs in .kiro/steering. Then propose the AWS architecture for Necromancer as a mermaid diagram and list the risks you see (sandboxing untrusted code, Bedrock costs, Step Functions limits). Use the aws-docs MCP server to confirm service limits. Don't write code yet.

Save Kiro's diagram to `docs/architecture.md`.

---

## STEP 2 — Spec 1: Monorepo + infrastructure skeleton

Start a **new Spec** in Kiro and paste:

> Create a spec called "foundation". Set up the monorepo described in structure.md with npm workspaces, TypeScript strict mode, Vitest and fast-check. Create the AWS CDK app in /infra with four stacks: DataStack (DynamoDB jobs table, S3 artifacts bucket with lifecycle rules), PipelineStack (empty Step Functions state machine with 6 placeholder Lambda steps), ApiStack (REST API with throttling and a usage plan), and WebStack (static site hosting). Follow security-and-cost.md strictly. Include `cdk synth` passing as an acceptance criterion.

Let Kiro generate requirements → design → tasks. **Review each phase**, then run the tasks.
Then run `cdk deploy --all` and confirm it works.

---

## STEP 3 — Spec 2: Exhume + shared clients

> Create a spec called "exhume". Implement services/shared clients for the npm registry (metadata + tarball download) and the OSV.dev API (vulnerabilities for a package@version), with zod schemas. Implement the Exhume Lambda: given a package name, resolve the latest version, reject packages over 200 KB unpacked, store the extracted source in S3, and record metadata (last publish date, vulnerabilities, dependencies) in DynamoDB. Add property-based tests with fast-check for the version resolver and the size guard.

---

## STEP 4 — Spec 3: Inspect + Bind Soul (the heart of the product)

> Create a spec called "soul-binding". 
> 1) Inspect Lambda: send the package source to Bedrock and get back a JSON behavioural spec of the public API (functions, parameter types, return types, edge cases), validated by a zod schema. Centralize Bedrock calls in services/shared/bedrock.ts with output-token caps and retries.
> 2) BindSoul Lambda: turn that behavioural spec into fast-check property tests (arbitraries for each parameter type), then call the sandbox Lambda to run the properties against the ORIGINAL code and record input/output pairs as the "soul snapshot" in S3.
> 3) Sandbox Lambda: loads code from S3, installs with --ignore-scripts, runs fast-check with a fixed seed and a time limit, and returns results. Its IAM role has only CloudWatch Logs permissions.
> Requirement: the generated properties must be deterministic (fixed seed) so old and new code can be compared.

---

## STEP 5 — Spec 4: Resurrect + Verify Soul + Report

> Create a spec called "resurrection". 
> 1) Resurrect Lambda: ask Bedrock to modernize the code: convert to ESM, add TypeScript types, remove deprecated Node APIs, and replace or remove vulnerable dependencies found by OSV. It must NOT change public behaviour. Output a file-by-file diff.
> 2) VerifySoul Lambda: run the same seeded properties in the sandbox against the resurrected code and compare with the soul snapshot (differential testing). Output: properties passed/failed, plus every diverging input with old vs new output.
> 3) Report Lambda: write a Soul Report JSON to S3 (metrics: vulns removed, deprecated APIs removed, properties verified, size change, years dead) and generate an SVG badge "Resurrected by Necromancer – soul verified ✅" or "soul corrupted ❌".
> 4) Wire all 6 steps into the Step Functions state machine with retries and Catch blocks that mark the job failed with a reason.
> Add fast-check property tests for the diff comparator and the badge generator.

---

## STEP 6 — Spec 5: The haunted UI (Costume quality)

> Create a spec called "graveyard-ui" for apps/web. Pages:
> 1) Graveyard (home): tombstones for each package showing name, years since last publish and vuln count; resurrected ones glow green. Pre-computed reports from /demo-data load instantly.
> 2) Summon: an input to enter an npm package name and start a resurrection.
> 3) Ritual timeline: live progress through Exhume → Inspect → Bind Soul → Resurrect → Verify Soul → Report, polling the job API.
> 4) Soul Report: metrics cards, the property results table, a side-by-side code diff, the vulnerability list with OSV IDs, and a copy-the-badge button.
> Theme: dark graveyard, professional, WCAG AA contrast, keyboard navigable, respects prefers-reduced-motion. Use the playwright MCP server to screenshot each page and fix visual issues.

---

## STEP 7 — Hooks (ask Kiro to create these; open the Agent Hooks panel)

Paste each one:

> Create an agent hook: when any file in services/**/*.ts is saved, run the related Vitest tests and report failures.

> Create an agent hook: when any file in infra/** is saved, run `cdk synth` and warn me if the template adds a NAT gateway, provisioned concurrency, or an IAM wildcard permission.

> Create an agent hook: when any spec in .kiro/specs changes, update README.md's Features section and docs/architecture.md to match.

> Create a manual agent hook called "Summon a new spirit": ask me for an npm package name, run the full resurrection pipeline against the deployed API, and save the Soul Report into demo-data/.

(The "Summon a new spirit" hook is your **demo moment**, the same idea as last year's winner's add-a-gesture hook.)

---

## STEP 8 — Custom agent

> Create a custom agent called "soul-auditor" whose only job is to review generated property tests and flag weak ones: tests that only import, tautological assertions, broad try/catch, or properties that can never fail. Use it on every generated test file.

---

## STEP 9 — Use the Kiro CLI for one real task

In a terminal, run Kiro CLI in the repo and ask:

> Run the full pipeline on these 6 packages and save every Soul Report to demo-data/: <list your chosen abandoned packages>

Note in your write-up how the CLI differed from the IDE.

---

## STEP 10 — Demo data + polish (Day 3)

- Pick **6 small, popular, abandoned npm packages that have known vulnerabilities** (check on OSV.dev and npmjs.com). Rehearse your main demo package until it works every time.
- Ask Kiro:
> Review the whole repo against all steering docs. List anything that violates security-and-cost.md, any weak tests, and any UI page that fails WCAG AA. Fix them.

---

## STEP 11 — Submission docs

> Write docs/KIRO_USAGE.md covering: which Kiro surfaces we used (IDE and CLI) and how they differed; each spec and how spec-driven development compared to vibe coding; every steering doc and what it changed; every agent hook and what it automated; the soul-auditor custom agent; the MCP servers and what they prevented (e.g. hallucinated AWS or fast-check APIs); and property-based testing, both in the product and in our own code. Include real counts (number of specs, steering docs, hooks, tests).

> Update README.md with: the problem, a 30-second GIF, architecture diagram, live URL, setup instructions (cdk deploy), cost guardrails, honest limitations, and the MIT license.

Final checklist:
- [ ] `.kiro/` committed and NOT in .gitignore
- [ ] MIT LICENSE file at root (shows in the GitHub About section)
- [ ] Public GitHub repo
- [ ] Live URL works in an incognito window
- [ ] Video under 3 min, public on YouTube, no copyrighted music
- [ ] Category: Resurrection. Bonus: Best Student Project (+ Social Blitz, + Blog)
- [ ] Submit by **Sat Dec 5, 3:30 AM IST** — aim for Friday evening

---

## 3-day schedule (IST)

| When | Steps |
|---|---|
| Tue night | 0, 1, 2 |
| Wed | 3, 4 |
| Thu | 5, 6, 7, 8 |
| Fri | 9, 10, 11, record video, submit |

If you fall behind, cut in this order: live summon on the website (keep the Graveyard + hook demo), then TypeScript-type generation, then the bundle-size metric. **Never cut the soul verification**: it's the whole idea.
