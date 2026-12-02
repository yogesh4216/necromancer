# Resurrection — Requirements

## 1. Overview
The final act: modernize the code without changing behaviour, prove it with differential testing, and report honestly.

1. **Resurrect** — Bedrock modernizes the code (ESM, TypeScript types, deprecated Node API removal, vulnerable dependency replacement/removal), output as a validated file set + file-by-file diff. Public behaviour must not change.
2. **VerifySoul** — replay the exact same seeded property descriptor against the resurrected code in the sandbox; compare with the original soul snapshot. Output: properties passed/failed and every diverging input with old vs new output.
3. **Report** — Soul Report JSON in S3 (vulnerabilities removed, deprecated APIs removed, properties verified, size change, years dead) and an SVG badge: "Resurrected by Necromancer – soul verified ✅" or "soul corrupted ❌".
4. **Orchestration** — all six steps wired into one Step Functions Standard workflow, each step with Retry (backoff) and a Catch that routes to a failure-marker Lambda that records the job as FAILED with a reason, then a terminal Fail state.

## 2. Functional requirements
- FR1: The resurrect output is zod-validated: full file set (including a modernized `package.json`), `removedApis` list, and `dependencyChanges` with an action enum and optional OSV ids.
- FR2: The resurrected package is written under `jobs/{jobId}/resurrected/`, a tarball is built and stored, and a file-by-file diff vs the original is stored at `jobs/{jobId}/diff.json`.
- FR3: The diff is a structural line diff (equal/added/removed) that provably reconstructs both sides.
- FR4: VerifySoul reuses the stored descriptor (same seeds, same run count), invokes the sandbox with phase `resurrected`, and compares snapshots per property per sample.
- FR5: Comparison is structural on sanitized JSON; a divergence records propertyId, functionName, input, originalOutput, resurrectedOutput.
- FR6: Verification is `SOUL_VERIFIED` iff every property has equal input sequences and equal outputs on every sample; otherwise `SOUL_CORRUPTED`.
- FR7: The report stores metrics and the badge; the badge SVG must be well-formed, contain the status text, and escape XML-special characters.
- FR8: Every pipeline step's Catch invokes the failure marker (DynamoDB update: status FAILED, reason) and the execution ends in `Fail`.
- FR9: Years dead is computed from the last publish date; size change from original vs resurrected bytes.

## 3. Non-functional
- NFR1: All logic pure with injected effects; unit/property tests use fakes only.
- NFR2: Property-based tests: the line diff (reconstruction + counts), the snapshot comparator (identity → zero divergences; single mutation → exactly one divergence), and the badge (escaping, shape).
- NFR3: No new AWS resources outside CDK.
