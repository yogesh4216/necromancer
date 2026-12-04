import { describe, expect, it } from 'vitest';
import { chooseEntryPoint } from './entry-point.js';

const files = (...p: string[]) => new Set(p);

describe('chooseEntryPoint', () => {
  it('keeps the descriptor entry when the file exists', () => {
    expect(chooseEntryPoint('package/index.js', files('package/index.js', 'package/lib/x.js'), { main: 'lib/x.js' })).toBe(
      'package/index.js',
    );
  });

  it('follows exports, then module, then main when the file moved', () => {
    const f = files('package/index.mjs', 'package/dist/index.js', 'package/lib/main.js');
    expect(chooseEntryPoint('package/index.js', f, { exports: { '.': { import: './index.mjs' } } })).toBe('package/index.mjs');
    expect(chooseEntryPoint('package/index.js', f, { exports: './dist/index.js' })).toBe('package/dist/index.js');
    expect(chooseEntryPoint('package/index.js', f, { module: 'dist/index.js', main: 'lib/main.js' })).toBe('package/dist/index.js');
    expect(chooseEntryPoint('package/index.js', f, { main: 'lib/main' })).toBe('package/lib/main.js');
  });

  it('falls back to index files, and returns null when nothing fits', () => {
    expect(chooseEntryPoint('package/a.js', files('package/index.cjs'), {})).toBe('package/index.cjs');
    expect(chooseEntryPoint('package/a.js', files('package/README.md'), { main: 'gone.js' })).toBeNull();
    expect(chooseEntryPoint('package/a.js', files('package/index.js'), null)).toBe('package/index.js');
  });

  it('never resolves outside the package directory', () => {
    expect(chooseEntryPoint('package/a.js', files('package/../evil.js'), { main: '../evil.js' })).toBeNull();
  });
});
