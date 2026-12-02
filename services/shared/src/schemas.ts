import { z } from 'zod';

/**
 * npm registry metadata, permissive on fields we do not use.
 * https://github.com/npm/registry/blob/main/docs/responses/package-metadata.md
 */
const distSchema = z.object({
  tarball: z.string().url(),
  unpackedSize: z.number().nonnegative().optional(),
  shasum: z.string().optional(),
});

const versionEntrySchema = z
  .object({
    version: z.string(),
    dist: distSchema,
    dependencies: z.record(z.string()).optional(),
    deprecated: z.string().optional(),
  })
  .passthrough();

export const npmMetadataSchema = z
  .object({
    name: z.string(),
    'dist-tags': z.record(z.string()),
    versions: z.record(versionEntrySchema),
    time: z.record(z.string()).optional(),
  })
  .passthrough();

export type NpmMetadata = z.infer<typeof npmMetadataSchema>;

export interface NpmVersionEntry extends z.infer<typeof versionEntrySchema> {}

/**
 * OSV.dev v1 query response.
 * https://google.github.io/osv.dev/api/
 */
const osvVulnerabilitySchema = z
  .object({
    id: z.string(),
    summary: z.string().optional(),
    aliases: z.array(z.string()).optional(),
    severity: z.array(
      z.object({ type: z.string(), score: z.string() }).passthrough(),
    ).optional(),
  })
  .passthrough();

const osvQueryResponseSchema = z.object({
  results: z
    .array(
      z
        .object({
          package: z
            .object({ name: z.string(), ecosystem: z.string() })
            .passthrough(),
          vulns: z.array(osvVulnerabilitySchema).optional(),
        })
        .passthrough(),
    )
    .optional(),
});

export type OsvVulnerability = z.infer<typeof osvVulnerabilitySchema>;

export function parseOsvQueryResponse(raw: unknown): OsvVulnerability[] {
  const parsed = osvQueryResponseSchema.parse(raw);
  const vulns: OsvVulnerability[] = [];
  for (const result of parsed.results ?? []) {
    for (const vuln of result.vulns ?? []) vulns.push(vuln);
  }
  return vulns;
}

/** A file extracted from the package tarball. */
export interface ExtractedFile {
  /** Path relative to the package root, e.g. "lib/index.js". */
  relativePath: string;
  content: Buffer;
}

export type ExhumeStatus =
  | 'EXHUMED'
  | 'REJECTED_OVERSIZE'
  | 'FAILED_EXHUME'
  | 'FAILED_NOT_FOUND';

export interface ResolvedVulnerability {
  id: string;
  summary: string;
}

/** What the Exhume step hands back to Step Functions. */
export interface ExhumeResult {
  jobId: string;
  packageName: string;
  version: string;
  status: Extract<ExhumeStatus, 'EXHUMED' | 'REJECTED_OVERSIZE'>;
  sourcePrefix: string;
  tarballKey: string;
  unpackedSize: number;
  lastPublishDate: string | null;
  dependencyCount: number;
  vulnerabilities: ResolvedVulnerability[];
}

/** Row written to the DynamoDB jobs table. */
export interface ExhumeJobRecord {
  jobId: string;
  packageName: string;
  version: string;
  status: ExhumeStatus;
  failureReason?: string;
  sourcePrefix: string;
  tarballKey: string;
  unpackedSize: number;
  lastPublishDate: string | null;
  dependencyCount: number;
  vulnerabilityIds: string[];
  exhumedAt: string;
}
