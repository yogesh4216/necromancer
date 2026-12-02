# Resurrection — Design

## Module layout
```
services/shared/src/
  diff.ts            # pure line diff (prefix/suffix trim + LCS, size-guarded)
  soul-diff.ts       # pure snapshot comparator → divergences
  badge.ts           # pure SVG badge generator
  report-schema.ts   # zod: SoulReport, ResurrectionNotes, verification result
  tar.ts             # + createTarball(files)
services/pipeline/
  resurrect/    logic.ts handler.ts *.test.ts
  verify-soul/   logic.ts handler.ts *.test.ts
  report/        logic.ts handler.ts *.test.ts
  failure/       handler.ts (marks DynamoDB job FAILED)
infra/                # CDK v2: data + pipeline + state machine
```

## Resurrect
Bedrock prompt gets: original source files, behavioural spec, OSV vulnerability ids/summaries, and hard rules — ESM, TypeScript types, remove deprecated Node APIs, replace/remove vulnerable deps, DO NOT change behaviour. Output JSON: `{ files: [{path, content, language}], removedApis: [], dependencyChanges: [{name, action: add|remove|replace|upgrade, version?, reason, vulnIds?}], notes }`.

After validation: write files to S3 `resurrected/src/`, diff each file pair vs the original (pure `diffLines`), store `diff.json`, build a gzipped tarball of the resurrected package (so the sandbox can install it) and store `resurrected/package.tgz`.

## VerifySoul
`compareSouls(original, resurrected)` (pure): align results by propertyId; verify seeds match; then per sample: inputs must be structurally equal (else an `input-sequence` divergence — impossible with the same descriptor, but detected), outputs compared structurally via canonical JSON (sorted keys). Verdict: `SOUL_VERIFIED` iff zero divergences and no errored properties on the resurrected side. Handler: fetch descriptor + original snapshot, invoke sandbox (phase `resurrected`, resurrected tarball key), store resurrected snapshot, compare, store `verification.json`, return.

## Report
Inputs arrive through the Step Functions state (exhume metrics, resurrect notes, verification). Metrics:
- vulnerabilitiesRemoved = dependencyChanges removing/replacing a dep with `vulnIds` non-empty
- deprecatedApisRemoved = `removedApis.length`
- propertiesVerified = passed / total
- sizeChange = resurrected bytes / original bytes
- yearsDead = (now - lastPublish) / 365.25

Badge: `generateBadge(status)` — flat SVG, fixed label width + measured value width, XML-escaped text. Stored at `jobs/{jobId}/badge.svg` (also copy `badge-verified.svg` naming for public URLs later).

## Step Functions (infra/)
Standard workflow: Exhume → Inspect → BindSoul → Resurrect → VerifySoul → Report, each a Lambda task with `payloadResponseOnly`, Retry `["Lambda.ServiceException","Lambda.TooManyRequestsException","States.ALL"]`-style intermittent errors, 2 retries, 5 s interval, backoff 2.0. Every task `addCatch(markFailed)` where `markFailed` is a Lambda updating DynamoDB (jobId, step, reason) followed by `sfn.Fail`. The chain runs with the initial input `{jobId, packageName}` and each step's output becomes the state (Step Functions merges by ResultPath per step).

## Tests
- diff: reconstruction property (equal+added = new, equal+removed = old), identical files → zero changes, size guard.
- soul-diff: identity, one mutation → one divergence, missing property → failed count.
- badge: contains status text, escapes `& < > "`, valid structure for arbitrary unicode-ish text.
- resurrect logic: prompt contains source + vulns; files stored; diff written; tarball built (real tar round-trip).
- verify-soul logic: descriptor reuse, sandbox invoked with phase resurrected, divergence propagation.
- report logic: metrics math, badge stored, honest corrupted status.
- CDK: `cdk synth` produces a template with the six tasks and catch blocks.
