import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { isSafeJobId, scrubCredentials } from './scrub-env.js';

describe('scrubCredentials', () => {
  it('removes the three credential variables and leaves everything else', () => {
    const env: NodeJS.ProcessEnv = {
      AWS_ACCESS_KEY_ID: 'AKIA-test',
      AWS_SECRET_ACCESS_KEY: 'secret',
      AWS_SESSION_TOKEN: 'token',
      AWS_REGION: 'us-east-1',
      PATH: '/usr/bin',
    };
    const removed = scrubCredentials(env);
    expect(removed.sort()).toEqual([
      'AWS_ACCESS_KEY_ID',
      'AWS_SECRET_ACCESS_KEY',
      'AWS_SESSION_TOKEN',
    ]);
    expect(env).toEqual({ AWS_REGION: 'us-east-1', PATH: '/usr/bin' });
  });

  it('is a no-op when no credentials are present', () => {
    const env: NodeJS.ProcessEnv = { PATH: '/usr/bin' };
    expect(scrubCredentials(env)).toEqual([]);
    expect(env).toEqual({ PATH: '/usr/bin' });
  });
});

describe('isSafeJobId', () => {
  it('accepts plain tokens', () => {
    expect(isSafeJobId('a1b2c3d4e5f60718')).toBe(true);
    expect(isSafeJobId('local-pkg_1')).toBe(true);
  });

  it('rejects anything that could escape /tmp or inject path syntax', () => {
    for (const bad of ['', '..', '../x', 'a/b', 'a\\b', 'a b', 'x'.repeat(65), 'a\u0000b']) {
      expect(isSafeJobId(bad)).toBe(false);
    }
  });

  it('never accepts a string containing a path separator or dot', () => {
    fc.assert(
      fc.property(fc.string({ minLength: 1 }).filter((s) => /[/\\.]/.test(s)), (s) => {
        expect(isSafeJobId(s)).toBe(false);
      }),
    );
  });
});
