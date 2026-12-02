# Exhume — Design

## Module layout
```
services/shared/src/
  npm-client.ts      # registry metadata + tarball download (fetch, zod-validated)
  osv-client.ts      # OSV.dev v1 query API (fetch, zod-validated)
  schemas.ts         # zod schemas: NpmMetadata, OsvVulnerability, ExhumeResult, job record
  version-resolver.ts# pure: dist-tags + versions → resolved version
  size-guard.ts      # pure: byte limit check (200 KB unpacked)
  tar.ts             # extract npm tarball buffer → files (no scripts, no symlinks, cap 500)
services/pipeline/exhume/
  logic.ts           # pure orchestration: deps injected
  handler.ts         # AWS Lambda entry: builds real clients, calls logic, maps errors
  *.test.ts
```

## Version resolution
`resolveLatestVersion(distTags, versions)`:
1. Keep only valid semver strings.
2. If `distTags.latest` is valid, stable, and present, return it (source `dist-tag`) — it is what `npm install` gives users, so it defines the package's real behaviour.
3. Else return the highest stable version (source `computed`).
4. Else the highest version overall (all-prerelease package).
5. Empty → `undefined` (caller fails the job).

## Size guard
`MAX_UNPACKED_BYTES = 200 * 1024`. Checked twice: on the registry's `dist.unpackedSize` (fail fast, before download) and on the sum of extracted file sizes (source of truth). Boundary is inclusive: exactly 200 KB passes.

## Extraction
Buffer → `/tmp` file → `tar.x` (npm `tar` package, read-only extraction, no install, no scripts possible). Walk result: relative path + content. Symlinks are skipped, file count capped at 500, and any path escaping the root (`..`) is rejected.

## Orchestration (logic.ts)
`exhume({ jobId, packageName }, deps)` with `deps = { npm, osv, extract, store, db }`:
fetch metadata → resolve version → guard on unpackedSize → download tarball → extract → guard on real size → upload files + tarball to S3 → query OSV → put DynamoDB record → return `ExhumeResult`. All failures bubble up; the handler converts them to a `FAILED_EXHUME` record and rethrows (Step Functions Retry/Catch handles the rest).

## Interfaces
```ts
interface NpmClient  { getMetadata(name): Promise<NpmMetadata>; downloadTarball(url): Promise<Buffer> }
interface OsvClient { getVulnerabilities(name, version): Promise<OsvVulnerability[]> }
interface Extractor  { (tarball: Buffer): Promise<ExtractedFile[]> }
interface PackageStore { putTarball(jobId, buf): Promise<string>; putSourceFile(jobId, relPath, content): Promise<void> }
interface JobsDb     { putExhumeRecord(rec: ExhumeJobRecord): Promise<void>; markFailed(jobId, reason): Promise<void> }
```

## Testing
- Property tests (fast-check): resolver (definedness, membership, no-prerelease-when-stable-exists, max-stable when no prereleases), guard (ok iff ≤ limit, boundary, reason contains KB).
- Unit tests: `exhume` logic with fakes — happy path, oversized metadata, oversized after extraction, empty versions, OSV results recorded, S3/DynamoDB interactions asserted.
- Real HTTP never called in tests.
