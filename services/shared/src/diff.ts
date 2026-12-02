export type DiffOp = 'equal' | 'added' | 'removed';

export interface DiffLine {
  op: DiffOp;
  /** The line's text. */
  line: string;
  /** Line number in the old file (for equal/removed). */
  oldNo?: number;
  /** Line number in the new file (for equal/added). */
  newNo?: number;
}

export interface FileDiff {
  path: string;
  oldPath?: string;
  lines: DiffLine[];
  added: number;
  removed: number;
}

const MAX_DP_CELLS = 1_000_000;

function splitLines(text: string): string[] {
  return text.split('\n');
}

/**
 * Pure structural line diff between two texts.
 *
 * Reconstruction invariant (property-tested): reading the diff top to bottom,
 * the `equal`+`removed` lines in order form the old text, and the
 * `equal`+`added` lines form the new text.
 *
 * Common prefix/suffix are trimmed first; the middle is diffed with LCS.
 * If the middle is too large for the DP, a coarse whole-block replace is
 * emitted (added+removed) rather than blowing memory.
 */
export function diffLines(oldText: string, newText: string): DiffLine[] {
  const oldL = splitLines(oldText);
  const newL = splitLines(newText);

  // Trim common prefix.
  let start = 0;
  while (start < oldL.length && start < newL.length && oldL[start] === newL[start]) {
    start++;
  }
  // Trim common suffix.
  let endOld = oldL.length;
  let endNew = newL.length;
  while (endOld > start && endNew > start && oldL[endOld - 1] === newL[endNew - 1]) {
    endOld--;
    endNew--;
  }

  const out: DiffLine[] = [];
  const oldNo = { n: 1 };
  const newNo = { n: 1 };

  const emit = (op: DiffOp, line: string) => {
    out.push({
      op,
      line,
      ...(op !== 'added' ? { oldNo: oldNo.n } : {}),
      ...(op !== 'removed' ? { newNo: newNo.n } : {}),
    });
    if (op !== 'added') oldNo.n++;
    if (op !== 'removed') newNo.n++;
  };

  for (let i = 0; i < start; i++) emit('equal', oldL[i]!);

  const midOld = oldL.slice(start, endOld);
  const midNew = newL.slice(start, endNew);

  if (midOld.length * midNew.length > MAX_DP_CELLS) {
    for (const l of midOld) emit('removed', l);
    for (const l of midNew) emit('added', l);
  } else {
    lcsDiff(midOld, midNew, emit);
  }

  for (let i = endOld; i < oldL.length; i++) emit('equal', oldL[i]!);

  return out;
}

function lcsDiff(
  a: string[],
  b: string[],
  emit: (op: DiffOp, line: string) => void,
): void {
  const n = a.length;
  const m = b.length;
  // dp[i][j] = LCS length of a[i:] vs b[j:]
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i]![j] = a[i] === b[j] ? dp[i + 1]![j + 1]! + 1 : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
    }
  }
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      emit('equal', a[i]!);
      i++;
      j++;
    } else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) {
      emit('removed', a[i]!);
      i++;
    } else {
      emit('added', b[j]!);
      j++;
    }
  }
  while (i < n) emit('removed', a[i]!), i++;
  while (j < m) emit('added', b[j]!), j++;
}

export function diffFiles(
  pairs: { path: string; oldText: string; newText: string }[],
): FileDiff[] {
  return pairs.map(({ path, oldText, newText }) => {
    const lines = diffLines(oldText, newText);
    return {
      path,
      lines,
      added: lines.filter((l) => l.op === 'added').length,
      removed: lines.filter((l) => l.op === 'removed').length,
    };
  });
}

/** Rebuild the old side of a diff. */
export function reconstructOld(diff: DiffLine[]): string[] {
  return diff.filter((l) => l.op !== 'added').map((l) => l.line);
}

/** Rebuild the new side of a diff. */
export function reconstructNew(diff: DiffLine[]): string[] {
  return diff.filter((l) => l.op !== 'removed').map((l) => l.line);
}

export function splitFileLines(text: string): string[] {
  return splitLines(text);
}
