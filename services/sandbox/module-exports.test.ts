import { describe, expect, it } from 'vitest';
import { exportsView } from './module-exports.js';

function pick(o: Record<string, unknown>, k: string) {
  return { [k]: o[k] };
}
const anonymous = (() => (x: number) => x + 1)();

describe('exportsView', () => {
  it('prefers a named export', () => {
    const named = () => 'named';
    const view = exportsView({ pick: named, default: { pick: () => 'default member' } }, ['pick']);
    expect(view['pick']).toBe(named);
  });

  it('finds methods on a CommonJS module.exports object', () => {
    const set = () => 'set';
    expect(exportsView({ default: { set } }, ['set'])['set']).toBe(set);
  });

  it('maps a single-function package (module.exports = fn) to the one name asked for, even if anonymous', () => {
    expect(anonymous.name).toBe('');
    expect(exportsView({ default: anonymous }, ['increment'])['increment']).toBe(anonymous);
  });

  it('maps the default function by its name when several functions are asked for', () => {
    const view = exportsView({ default: pick }, ['pick', 'omit']);
    expect(view['pick']).toBe(pick);
    expect(view).not.toHaveProperty('omit');
  });

  it('does not guess when several are asked for and the name does not match', () => {
    expect(exportsView({ default: anonymous }, ['a', 'b'])).toEqual({});
  });

  it('ignores non-function values and odd namespaces', () => {
    expect(exportsView({ pick: 42, default: { pick: 'str' } }, ['pick'])).toEqual({});
    expect(exportsView(null, ['x'])).toEqual({});
    expect(exportsView(undefined, ['x'])).toEqual({});
  });
});
