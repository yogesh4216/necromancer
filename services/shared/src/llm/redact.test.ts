import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { REDACTED, redactSecrets, safeDetail, truncate } from './redact.js';

/** Built by concatenation so this file itself never matches a key pattern. */
const FAKE_GOOGLE_KEY = ['AIza', 'Sy', 'F'.repeat(33)].join('');

describe('redactSecrets', () => {
  it('removes a given secret everywhere it appears', () => {
    const out = redactSecrets('bad key s3cr3t-value-123, again s3cr3t-value-123!', ['s3cr3t-value-123']);
    expect(out).toBe(`bad key ${REDACTED}, again ${REDACTED}!`);
  });

  it('removes anything shaped like a Google API key even when it was not registered', () => {
    const out = redactSecrets(`GET /x?key=${FAKE_GOOGLE_KEY}&alt=json`);
    expect(out).not.toContain(FAKE_GOOGLE_KEY);
    expect(out).toContain(REDACTED);
  });

  it('ignores secrets too short to be real, instead of mangling the text', () => {
    expect(redactSecrets('abc abc', ['abc'])).toBe('abc abc');
  });

  it('property: output never contains a secret that appeared in the input', () => {
    fc.assert(
      fc.property(
        fc.stringMatching(/^[a-z0-9]{8,30}$/),
        fc.string(),
        fc.string(),
        (secret, before, after) => {
          const out = redactSecrets(`${before}${secret}${after}${secret}`, [secret]);
          expect(out).not.toContain(secret);
        },
      ),
    );
  });
});

describe('truncate / safeDetail', () => {
  it('truncates with an ellipsis and keeps short text', () => {
    expect(truncate('hello', 10)).toBe('hello');
    expect(truncate('hello world', 6)).toBe('hello…');
  });

  it('safeDetail redacts, collapses whitespace and caps the length', () => {
    const out = safeDetail(`  key\n\n${FAKE_GOOGLE_KEY}   bad  `, [], 200);
    expect(out).toBe(`key ${REDACTED} bad`);
    expect(safeDetail('x'.repeat(500), [], 50)).toHaveLength(50);
  });
});
