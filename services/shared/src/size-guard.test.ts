import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  checkUnpackedSize,
  MAX_UNPACKED_BYTES,
  totalExtractedSize,
} from './size-guard.js';

describe('checkUnpackedSize (property-based)', () => {
  it('accepts a size if and only if it is at most the limit', () => {
    fc.assert(
      fc.property(fc.nat(10_000_000), (size) => {
        const check = checkUnpackedSize(size);
        expect(check.ok).toBe(size <= MAX_UNPACKED_BYTES);
      }),
    );
  });

  it('exactly the limit passes and one byte over fails', () => {
    expect(checkUnpackedSize(MAX_UNPACKED_BYTES).ok).toBe(true);
    expect(checkUnpackedSize(MAX_UNPACKED_BYTES + 1).ok).toBe(false);
  });

  it('rejections state the measured size in KB', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: MAX_UNPACKED_BYTES + 1, max: 500_000_000 }),
        (size) => {
          const check = checkUnpackedSize(size);
          expect(check.ok).toBe(false);
          expect(check.reason).toContain('200 KB');
          expect(check.reason).toMatch(/\d+ KB/);
        },
      ),
    );
  });

  it('rejects negative sizes', () => {
    expect(checkUnpackedSize(-1).ok).toBe(false);
  });
});

describe('totalExtractedSize', () => {
  it('sums the file sizes', () => {
    fc.assert(
      fc.property(fc.array(fc.nat(100_000), { maxLength: 50 }), (sizes) => {
        expect(totalExtractedSize(sizes)).toBe(
          sizes.reduce((a, b) => a + b, 0),
        );
      }),
    );
  });
});
