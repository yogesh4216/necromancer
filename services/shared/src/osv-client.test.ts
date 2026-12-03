import { describe, expect, it } from 'vitest';
import { createOsvClient } from './osv-client.js';
import { parseOsvQueryResponse } from './schemas.js';

/** Trimmed from a real `POST https://api.osv.dev/v1/query` response. */
const REAL_RESPONSE = {
  vulns: [
    {
      id: 'GHSA-p8p7-x288-28g6',
      summary: 'Server-Side Request Forgery in Request',
      aliases: ['CVE-2023-28155'],
      modified: '2024-01-01T00:00:00Z',
    },
    { id: 'GHSA-xvch-5gv4-984h', summary: 'Prototype Pollution in minimist' },
  ],
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}

describe('OSV response parsing', () => {
  it('reads vulns from the real top-level shape', () => {
    const vulns = parseOsvQueryResponse(REAL_RESPONSE);
    expect(vulns.map((v) => v.id)).toEqual(['GHSA-p8p7-x288-28g6', 'GHSA-xvch-5gv4-984h']);
    expect(vulns[0]?.aliases).toEqual(['CVE-2023-28155']);
  });

  it('treats the empty `{}` response as zero vulnerabilities', () => {
    expect(parseOsvQueryResponse({})).toEqual([]);
  });

  it('rejects a body whose vulns field is malformed', () => {
    expect(() => parseOsvQueryResponse({ vulns: 'nope' })).toThrow();
  });
});

describe('createOsvClient', () => {
  it('POSTs the npm package and version and returns parsed vulns', async () => {
    const calls: { url: string; body: unknown }[] = [];
    const client = createOsvClient(async (url, init) => {
      calls.push({ url: String(url), body: JSON.parse(String(init?.body)) });
      return jsonResponse(REAL_RESPONSE);
    });
    const vulns = await client.getVulnerabilities('request', '2.88.2');
    expect(vulns).toHaveLength(2);
    expect(calls[0]?.url).toBe('https://api.osv.dev/v1/query');
    expect(calls[0]?.body).toEqual({
      package: { name: 'request', ecosystem: 'npm' },
      version: '2.88.2',
    });
  });

  it('throws on HTTP errors instead of reporting a clean bill of health', async () => {
    const client = createOsvClient(async () => jsonResponse({}, 503));
    await expect(client.getVulnerabilities('x', '1.0.0')).rejects.toThrow('HTTP 503');
  });
});
