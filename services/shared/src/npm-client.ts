import { npmMetadataSchema, type NpmMetadata } from './schemas.js';

const REGISTRY_BASE = 'https://registry.npmjs.org';

export class NpmNotFoundError extends Error {
  constructor(name: string) {
    super(`npm package not found: ${name}`);
    this.name = 'NpmNotFoundError';
  }
}

export class NpmRegistryError extends Error {
  constructor(name: string, status: number) {
    super(`npm registry error for ${name}: HTTP ${status}`);
    this.name = 'NpmRegistryError';
  }
}

export interface NpmClient {
  getMetadata(name: string): Promise<NpmMetadata>;
  downloadTarball(tarballUrl: string): Promise<Buffer>;
}

interface FetchLike {
  (url: string | URL, init?: RequestInit): Promise<Response>;
}

/** Validate a package name before it ever reaches a URL. */
export function isValidPackageName(name: string): boolean {
  return /^(?:@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/.test(
    name,
  ) && name.length <= 214;
}

export function createNpmClient(fetchFn: FetchLike = fetch): NpmClient {
  return {
    async getMetadata(name: string): Promise<NpmMetadata> {
      const res = await fetchFn(`${REGISTRY_BASE}/${encodeURIComponent(name)}`);
      if (res.status === 404) throw new NpmNotFoundError(name);
      if (!res.ok) throw new NpmRegistryError(name, res.status);
      const body: unknown = await res.json();
      return npmMetadataSchema.parse(body);
    },

    async downloadTarball(tarballUrl: string): Promise<Buffer> {
      const res = await fetchFn(tarballUrl);
      if (!res.ok) {
        throw new NpmRegistryError(tarballUrl, res.status);
      }
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length === 0) {
        throw new NpmRegistryError(tarballUrl, res.status);
      }
      return buf;
    },
  };
}
