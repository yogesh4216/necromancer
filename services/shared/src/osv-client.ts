import {
  parseOsvQueryResponse,
  type OsvVulnerability,
} from './schemas.js';

const OSV_QUERY_URL = 'https://api.osv.dev/v1/query';

export interface OsvClient {
  getVulnerabilities(name: string, version: string): Promise<OsvVulnerability[]>;
}

interface FetchLike {
  (url: string | URL, init?: RequestInit): Promise<Response>;
}

export function createOsvClient(fetchFn: FetchLike = fetch): OsvClient {
  return {
    async getVulnerabilities(
      name: string,
      version: string,
    ): Promise<OsvVulnerability[]> {
      const res = await fetchFn(OSV_QUERY_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          package: { name, ecosystem: 'npm' },
          version,
        }),
      });
      if (!res.ok) {
        // OSV being unavailable must not kill the exhume; surface as empty
        // list is dishonest, so throw and let the caller decide.
        throw new Error(`OSV.dev query failed: HTTP ${res.status}`);
      }
      const body: unknown = await res.json();
      return parseOsvQueryResponse(body);
    },
  };
}
