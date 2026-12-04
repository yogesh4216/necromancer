import { describe, expect, it } from 'vitest';
import type { DependencyChange } from '../../shared/src/report-schema.js';
import { checkDependencyChanges, declaredDependencies } from './dependency-changes.js';

const change = (c: Partial<DependencyChange> & Pick<DependencyChange, 'name' | 'action'>): DependencyChange => ({
  reason: 'r',
  vulnIds: [],
  ...c,
});

describe('declaredDependencies', () => {
  it('reads every dependency field and tolerates a missing or odd package.json', () => {
    expect([...declaredDependencies({ dependencies: { a: '1' }, devDependencies: { mocha: '5' }, peerDependencies: { p: '*' } })].sort()).toEqual([
      'a',
      'mocha',
      'p',
    ]);
    expect(declaredDependencies(undefined).size).toBe(0);
    expect(declaredDependencies({ dependencies: 'nope' }).size).toBe(0);
  });
});

describe('checkDependencyChanges', () => {
  it('rejects a change to a dependency the package never had (the real lodash.pick claim)', () => {
    const claim = change({ name: 'lodash', action: 'upgrade', version: '4.4.1', vulnIds: ['GHSA-p6mc-m468-83gw'] });
    const { accepted, rejected } = checkDependencyChanges([claim], { name: 'lodash.pick', version: '4.4.0' }, ['GHSA-p6mc-m468-83gw']);
    expect(accepted).toEqual([]);
    expect(rejected).toEqual([{ change: claim, reason: 'lodash is not a dependency of the original package, so it cannot be upgraded' }]);
  });

  it('accepts real changes to declared dependencies, keeping only advisories OSV listed', () => {
    const pkg = { devDependencies: { mocha: '5.2.0', standard: '^12' }, dependencies: { minimist: '0.0.8' } };
    const { accepted, rejected } = checkDependencyChanges(
      [
        change({ name: 'mocha', action: 'upgrade', version: '^10', vulnIds: [] }),
        change({ name: 'minimist', action: 'upgrade', version: '1.2.8', vulnIds: ['GHSA-known', 'GHSA-made-up'] }),
        change({ name: 'standard', action: 'remove' }),
      ],
      pkg,
      ['GHSA-known'],
    );
    expect(accepted.map((c) => [c.name, c.vulnIds])).toEqual([
      ['mocha', []],
      ['minimist', ['GHSA-known']],
      ['standard', []],
    ]);
    expect(rejected).toHaveLength(1);
    expect(rejected[0]!.change.vulnIds).toEqual(['GHSA-made-up']);
    expect(rejected[0]!.reason).toContain('GHSA-made-up');
  });

  it('an added dependency is accepted but credits no advisory', () => {
    const { accepted, rejected } = checkDependencyChanges([change({ name: 'tslib', action: 'add', vulnIds: ['GHSA-known'] })], {}, ['GHSA-known']);
    expect(accepted).toEqual([change({ name: 'tslib', action: 'add', vulnIds: [] })]);
    expect(rejected[0]!.reason).toContain('adding a dependency does not remove an advisory');
  });

  it('changes nothing when every claim checks out', () => {
    const ok = [change({ name: 'a', action: 'replace', vulnIds: ['GHSA-1'] })];
    expect(checkDependencyChanges(ok, { dependencies: { a: '1' } }, ['GHSA-1'])).toEqual({ accepted: ok, rejected: [] });
  });
});
