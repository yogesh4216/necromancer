import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  diffFiles,
  diffLines,
  reconstructNew,
  reconstructOld,
} from './diff.js';

const textArb = fc
  .array(fc.stringMatching(/^[a-z0-9 ]{0,8}$/), { maxLength: 30 })
  .map((lines) => lines.join('\n'));

describe('diffLines (property-based)', () => {
  it('reconstructs the old text: equal+removed lines in order', () => {
    fc.assert(
      fc.property(textArb, textArb, (oldText, newText) => {
        const diff = diffLines(oldText, newText);
        expect(reconstructOld(diff).join('\n')).toBe(oldText);
      }),
    );
  });

  it('reconstructs the new text: equal+added lines in order', () => {
    fc.assert(
      fc.property(textArb, textArb, (oldText, newText) => {
        const diff = diffLines(oldText, newText);
        expect(reconstructNew(diff).join('\n')).toBe(newText);
      }),
    );
  });

  it('reports zero changes for identical texts', () => {
    fc.assert(
      fc.property(textArb, (text) => {
        const diff = diffLines(text, text);
        expect(diff.every((l) => l.op === 'equal')).toBe(true);
      }),
    );
  });

  it('counts every added and removed line exactly once', () => {
    fc.assert(
      fc.property(textArb, textArb, (oldText, newText) => {
        const diff = diffLines(oldText, newText);
        const added = diff.filter((l) => l.op === 'added').length;
        const removed = diff.filter((l) => l.op === 'removed').length;
        const oldCount = oldText.split('\n').length;
        const newCount = newText.split('\n').length;
        const equal = diff.filter((l) => l.op === 'equal').length;
        expect(added + equal).toBe(newCount);
        expect(removed + equal).toBe(oldCount);
      }),
    );
  });

  it('line numbers are contiguous per side', () => {
    fc.assert(
      fc.property(textArb, textArb, (oldText, newText) => {
        const diff = diffLines(oldText, newText);
        let oldNo = 1;
        let newNo = 1;
        for (const l of diff) {
          if (l.op !== 'added') expect(l.oldNo).toBe(oldNo++);
          if (l.op !== 'removed') expect(l.newNo).toBe(newNo++);
        }
      }),
    );
  });
});

describe('diffFiles', () => {
  it('aggregates per-file diffs with counts', () => {
    const diffs = diffFiles([
      { path: 'a.js', oldText: 'x\ny', newText: 'x\nz' },
      { path: 'b.js', oldText: 'k', newText: 'k' },
    ]);
    expect(diffs[0]!.added).toBe(1);
    expect(diffs[0]!.removed).toBe(1);
    expect(diffs[1]!.added).toBe(0);
    expect(diffs[1]!.removed).toBe(0);
  });
});
