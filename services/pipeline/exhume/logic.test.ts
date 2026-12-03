import { describe, expect, it, vi } from 'vitest';
import type {
  ExhumeJobRecord,
  ExtractedFile,
  NpmMetadata,
  NpmClient,
  OsvClient,
  OsvVulnerability,
} from '../../shared/src/index.js';
import { exhume, ExhumeRejectionError, type ExhumeDeps, type PackageStore, type JobsDb } from './logic.js';

const KB = 1024;

function fakeMetadata(overrides: {
  versions: string[];
  distTags?: Record<string, string>;
  unpackedSize?: number;
  dependencies?: Record<string, string>;
  time?: Record<string, string>;
  tarballUrl?: string;
}): NpmMetadata {
  const tarballUrl = overrides.tarballUrl ?? 'https://registry.npmjs.org/x/-/x-2.0.0.tgz';
  return {
    name: 'dead-pkg',
    'dist-tags': overrides.distTags ?? { latest: '2.0.0' },
    versions: Object.fromEntries(
      overrides.versions.map((v) => [
        v,
        {
          version: v,
          dist: {
            tarball: tarballUrl,
            ...(overrides.unpackedSize !== undefined
              ? { unpackedSize: overrides.unpackedSize }
              : {}),
          },
          ...(overrides.dependencies
            ? { dependencies: overrides.dependencies }
            : {}),
        },
      ]),
    ),
    time: {
      '2.0.0': '2018-03-04T00:00:00.000Z',
      '1.0.0': '2016-01-01T00:00:00.000Z',
      ...(overrides.time ?? {}),
    },
  } as unknown as NpmMetadata;
}

function fakeNpm(metadata: NpmMetadata): NpmClient {
  return {
    getMetadata: vi.fn(async () => metadata),
    downloadTarball: vi.fn(async () => Buffer.from('fake-tarball-bytes')),
  };
}

function fakeOsv(vulns: OsvVulnerability[] = []): OsvClient {
  return {
    getVulnerabilities: vi.fn(async () => vulns),
  };
}

function fakeStore() {
  const tarballCalls: Buffer[] = [];
  const fileCalls: { relativePath: string; content: Buffer }[] = [];
  const store: PackageStore = {
    putTarball: vi.fn(async (_jobId, buf) => {
      tarballCalls.push(buf);
      return `jobs/job-1/original/package.tgz`;
    }),
    putSourceFile: vi.fn(async (_jobId, relativePath, content) => {
      fileCalls.push({ relativePath, content });
    }),
  };
  return { store, tarballCalls, fileCalls };
}

function fakeDb() {
  const records: ExhumeJobRecord[] = [];
  const db: JobsDb = {
    putExhumeRecord: vi.fn(async (rec) => {
      records.push(rec);
    }),
  };
  return { db, records };
}

function files(sizes: number[]): ExtractedFile[] {
  return sizes.map((size, i) => ({
    relativePath: `package/lib/file-${i}.js`,
    content: Buffer.alloc(size, 0x61),
  }));
}

function makeDeps(
  metadata: NpmMetadata,
  opts: {
    vulns?: OsvVulnerability[];
    extract?: (t: Buffer) => Promise<ExtractedFile[]>;
    osvImpl?: OsvClient;
  } = {},
): { deps: ExhumeDeps; store: ReturnType<typeof fakeStore>; db: ReturnType<typeof fakeDb>; npm: NpmClient; osv: OsvClient } {
  const storeWrapper = fakeStore();
  const dbWrapper = fakeDb();
  const store = storeWrapper.store;
  const db = dbWrapper.db;
  const npm = fakeNpm(metadata);
  const osv = opts.osvImpl ?? fakeOsv(opts.vulns ?? []);
  const deps: ExhumeDeps = {
    npm,
    osv,
    store,
    db,
    extract: opts.extract ?? (async () => files([10, 20])),
  };
  return { deps, store: storeWrapper, db: dbWrapper, npm, osv };
}

describe('exhume', () => {
  it('exhumes a small abandoned package end to end', async () => {
    const metadata = fakeMetadata({
      versions: ['1.0.0', '2.0.0'],
      unpackedSize: 30 * KB,
      dependencies: { lodash: '^4.0.0', ms: '^2.0.0' },
    });
    const { deps, store, db } = makeDeps(metadata, {
      vulns: [
        { id: 'GHSA-abc', summary: 'prototype pollution' },
        { id: 'CVE-2019-1234', summary: 'DoS' },
      ],
    });

    const result = await exhume({ jobId: 'job-1', packageName: 'dead-pkg' }, deps);

    expect(result.status).toBe('EXHUMED');
    expect(result.version).toBe('2.0.0');
    expect(result.unpackedSize).toBe(30); // 10 + 20 extracted bytes
    expect(result.lastPublishDate).toBe('2018-03-04T00:00:00.000Z');
    expect(result.dependencyCount).toBe(2);
    expect(result.vulnerabilities).toEqual([
      { id: 'GHSA-abc', summary: 'prototype pollution' },
      { id: 'CVE-2019-1234', summary: 'DoS' },
    ]);

    // tarball + every extracted file uploaded
    expect(store.tarballCalls).toHaveLength(1);
    expect(store.fileCalls).toHaveLength(2);
    expect(result.tarballKey).toBe('jobs/job-1/original/package.tgz');
    expect(result.sourcePrefix).toBe('jobs/job-1/original');

    // DynamoDB record
    expect(db.records).toHaveLength(1);
    expect(db.records[0]?.status).toBe('EXHUMED');
    expect(db.records[0]?.vulnerabilityIds).toEqual(['GHSA-abc', 'CVE-2019-1234']);
    expect(db.records[0]?.dependencyCount).toBe(2);
  });

  it('rejects a package whose registry-reported size exceeds the limit, before downloading', async () => {
    const metadata = fakeMetadata({
      versions: ['2.0.0'],
      unpackedSize: 300 * KB,
    });
    const { deps, store, npm } = makeDeps(metadata);

    await expect(
      exhume({ jobId: 'job-1', packageName: 'dead-pkg' }, deps),
    ).rejects.toMatchObject({ code: 'OVERSIZE' });

    // The guard fired before the tarball was fetched or anything uploaded.
    expect(npm.downloadTarball).not.toHaveBeenCalled();
    expect(store.tarballCalls).toHaveLength(0);
  });

  it('rejects a package that exceeds the limit only after extraction', async () => {
    const metadata = fakeMetadata({ versions: ['2.0.0'] }); // no unpackedSize reported
    const { deps, store } = makeDeps(metadata, {
      extract: async () => files([150 * KB, 100 * KB]),
    });

    await expect(
      exhume({ jobId: 'job-1', packageName: 'dead-pkg' }, deps),
    ).rejects.toMatchObject({ code: 'OVERSIZE' });
    expect(store.tarballCalls).toHaveLength(0);
  });

  it('accepts a package exactly at the 200 KB boundary', async () => {
    const metadata = fakeMetadata({
      versions: ['2.0.0'],
      unpackedSize: 200 * KB,
    });
    const { deps } = makeDeps(metadata, {
      extract: async () => files([100 * KB, 100 * KB]),
    });
    const result = await exhume({ jobId: 'job-1', packageName: 'dead-pkg' }, deps);
    expect(result.status).toBe('EXHUMED');
  });

  it('rejects an invalid package name without any registry call', async () => {
    const { deps, npm } = makeDeps(fakeMetadata({ versions: ['2.0.0'] }));
    await expect(
      exhume({ jobId: 'job-1', packageName: 'evil pkg!' }, deps),
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    expect(npm.getMetadata).not.toHaveBeenCalled();
  });

  it('fails when no valid versions exist', async () => {
    const { deps } = makeDeps(
      fakeMetadata({ versions: ['not-semver'] }),
    );
    await expect(
      exhume({ jobId: 'job-1', packageName: 'dead-pkg' }, deps),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('fails the step when OSV is unavailable instead of reporting zero CVEs', async () => {
    const metadata = fakeMetadata({ versions: ['2.0.0'] });
    const brokenOsv: OsvClient = {
      getVulnerabilities: vi.fn(async () => {
        throw new Error('OSV.dev query failed: HTTP 503');
      }),
    };
    const { deps, db, store } = makeDeps(metadata, { osvImpl: brokenOsv });

    await expect(
      exhume({ jobId: 'job-1', packageName: 'dead-pkg' }, deps),
    ).rejects.toThrow('HTTP 503');
    // No success record may be written for a half-finished exhume.
    expect(db.records).toHaveLength(0);
    void store;
  });

  it('does not swallow unknown errors: a store failure propagates', async () => {
    const metadata = fakeMetadata({ versions: ['2.0.0'] });
    const { deps } = makeDeps(metadata);
    deps.store.putSourceFile = vi.fn(async () => {
      throw new Error('S3 throttled');
    });
    await expect(
      exhume({ jobId: 'job-1', packageName: 'dead-pkg' }, deps),
    ).rejects.toThrow('S3 throttled');
  });

  it('expose rejection codes through ExhumeRejectionError', () => {
    const err = new ExhumeRejectionError('OVERSIZE', 'too big');
    expect(ExhumeRejectionError.isOversize(err)).toBe(true);
    expect(ExhumeRejectionError.isOversize(new Error('x'))).toBe(false);
  });
});
