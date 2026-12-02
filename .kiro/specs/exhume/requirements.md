# Exhume — Requirements

## 1. Overview
Exhume is the first step of the ritual: given an npm package name, it fetches the package's metadata and tarball from the public npm registry, resolves the version to resurrect, rejects packages larger than 200 KB unpacked, stores the extracted source in S3, and records job metadata (last publish date, vulnerabilities, dependency count) in DynamoDB.

## 2. User stories
- US1: As a pipeline, I receive `{ jobId, packageName }` and produce a stored, inspectable copy of the original package plus its metadata.
- US2: As a user, I never trigger work on a package that is over 200 KB unpacked — the job is rejected before any Bedrock call.
- US3: As a security reviewer, I can see which known CVEs (from OSV.dev) affect the resolved version.

## 3. Functional requirements
- FR1: Resolve the version: prefer the `latest` dist-tag when it is a stable semver; otherwise the highest stable version; otherwise the highest version overall.
- FR2: Reject the job (status `REJECTED_OVERSIZE`) when the registry-reported `unpackedSize` exceeds 200 KB, and again after extraction when the summed extracted file sizes exceed 200 KB (registry field may be missing).
- FR3: Download the tarball for the resolved version over HTTPS.
- FR4: Extract safely: no lifecycle scripts are ever executed (no install is run at all), symlinks are skipped, at most 500 files.
- FR5: Store every extracted file under `jobs/{jobId}/original/{path}` in S3, plus the tarball itself.
- FR6: Query OSV.dev for vulnerabilities affecting `package@version` (npm ecosystem).
- FR7: Write a DynamoDB job record: jobId, packageName, version, status, lastPublishDate, vulnerabilities, dependencyCount, unpackedSize, S3 key prefixes, step timestamps.
- FR8: On any failure, record status `FAILED_EXHUME` with the reason and rethrow.

## 4. Non-functional
- NFR1: All external responses validated with zod before use.
- NFR2: Pure logic (resolver, guard, orchestration) is separated from side-effectful adapters (HTTP, S3, DynamoDB, fs) so it is unit-testable with fakes.
- NFR3: Property-based tests (fast-check) cover the version resolver and the size guard.
- NFR4: No secrets or credentials are needed by this step beyond its own IAM role.
