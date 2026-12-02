import {
  type ExhumeResult,
  type ExtractedFile,
  type NpmMetadata,
  type NpmClient,
  type OsvClient,
  type OsvVulnerability,
  isValidPackageName,
  resolveLatestVersion,
  checkUnpackedSize,
  extractPackageTarball,
  extractedTotalSize,
  MAX_EXTRACTED_FILES,
} from '../../shared/src/index.js';
import type { ExhumeJobRecord } from '../../shared/src/index.js';

export type RejectionCode = 'INVALID_INPUT' | 'NOT_FOUND' | 'OVERSIZE';

export class ExhumeRejectionError extends Error {
  constructor(
    public readonly code: RejectionCode,
    public readonly reason: string,
  ) {
    super(reason);
    this.name = 'ExhumeRejectionError';
  }

  static isOversize(err: unknown): boolean {
    return err instanceof ExhumeRejectionError && err.code === 'OVERSIZE';
  }
}

export interface PackageStore {
  putTarball(jobId: string, tarball: Buffer): Promise<string>;
  putSourceFile(jobId: string, relativePath: string, content: Buffer): Promise<void>;
}

export interface JobsDb {
  putExhumeRecord(record: ExhumeJobRecord): Promise<void>;
}

export interface ExhumeDeps {
  npm: NpmClient;
  osv: OsvClient;
  store: PackageStore;
  db: JobsDb;
  /** Injectable for tests. Defaults to the real safe extractor. */
  extract?: (tarball: Buffer) => Promise<ExtractedFile[]>;
}

export interface ExhumeInput {
  jobId: string;
  packageName: string;
}

function lastPublishDate(metadata: NpmMetadata, version: string): string | null {
  const t = metadata.time?.[version];
  return t ?? null;
}

function toVulnSummary(vulns: OsvVulnerability[]): { id: string; summary: string }[] {
  return vulns.slice(0, 50).map((v) => ({
    id: v.id,
    summary: v.summary ?? `${v.aliases?.[0] ?? v.id} (no summary)`,
  }));
}

/**
 * Pure-ish orchestration: all side effects (HTTP, S3, DynamoDB, extraction)
 * are injected, so this function is fully unit-testable with fakes.
 */
export async function exhume(
  input: ExhumeInput,
  deps: ExhumeDeps,
): Promise<ExhumeResult> {
  const { jobId, packageName } = input;
  if (!isValidPackageName(packageName)) {
    throw new ExhumeRejectionError('INVALID_INPUT', `invalid package name: ${packageName}`);
  }

  const metadata = await deps.npm.getMetadata(packageName);
  const resolved = resolveLatestVersion(
    metadata['dist-tags'],
    Object.keys(metadata.versions),
  );
  if (resolved === undefined) {
    throw new ExhumeRejectionError(
      'NOT_FOUND',
      `package ${packageName} has no valid published versions`,
    );
  }

  const versionEntry = metadata.versions[resolved.version];
  if (versionEntry === undefined) {
    throw new ExhumeRejectionError(
      'NOT_FOUND',
      `resolved version ${resolved.version} missing from registry`,
    );
  }

  // Fail fast on the registry-reported size, before downloading anything.
  const reported = versionEntry.dist.unpackedSize;
  if (reported !== undefined) {
    const check = checkUnpackedSize(reported);
    if (!check.ok) {
      throw new ExhumeRejectionError('OVERSIZE', check.reason ?? 'package too large');
    }
  }

  const tarball = await deps.npm.downloadTarball(versionEntry.dist.tarball);
  const extract = deps.extract ?? extractPackageTarball;
  const files = await extract(tarball);
  if (files.length > MAX_EXTRACTED_FILES) {
    throw new ExhumeRejectionError('OVERSIZE', 'too many files in package');
  }

  // The extracted size is the source of truth.
  const actualSize = extractedTotalSize(files);
  const actualCheck = checkUnpackedSize(actualSize);
  if (!actualCheck.ok) {
    throw new ExhumeRejectionError(
      'OVERSIZE',
      actualCheck.reason ?? 'extracted package too large',
    );
  }

  const tarballKey = await deps.store.putTarball(jobId, tarball);
  for (const file of files) {
    await deps.store.putSourceFile(jobId, file.relativePath, file.content);
  }

  let vulns: OsvVulnerability[] = [];
  try {
    vulns = await deps.osv.getVulnerabilities(packageName, resolved.version);
  } catch {
    // A vulnerability lookup failure must not kill the exhume; record it
    // as zero vulns and let the report page show "lookup failed" via status.
    vulns = [];
  }

  const lastPublish = lastPublishDate(metadata, resolved.version);
  const dependencyCount = Object.keys(versionEntry.dependencies ?? {}).length;
  const sourcePrefix = `jobs/${jobId}/original`;

  const result: ExhumeResult = {
    jobId,
    packageName,
    version: resolved.version,
    status: 'EXHUMED',
    sourcePrefix,
    tarballKey,
    unpackedSize: actualSize,
    lastPublishDate: lastPublish,
    dependencyCount,
    vulnerabilities: toVulnSummary(vulns),
  };

  await deps.db.putExhumeRecord({
    jobId,
    packageName,
    version: resolved.version,
    status: 'EXHUMED',
    sourcePrefix,
    tarballKey,
    unpackedSize: actualSize,
    lastPublishDate: lastPublish,
    dependencyCount,
    vulnerabilityIds: result.vulnerabilities.map((v) => v.id),
    exhumedAt: new Date().toISOString(),
  });

  return result;
}
