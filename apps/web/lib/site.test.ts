import { describe, expect, it } from 'vitest';
import { badgeMarkdown, localRitualCommand, reportPath, withBase } from './site';

describe('site paths', () => {
  it('prefixes site-absolute paths with the base path, and only those', () => {
    expect(withBase('/demo-badges/lodash.pick.svg', '/necromancer')).toBe('/necromancer/demo-badges/lodash.pick.svg');
    expect(withBase('/demo-badges/x.svg', '')).toBe('/demo-badges/x.svg');
    expect(() => withBase('demo-badges/x.svg', '/necromancer')).toThrow(/site-absolute/);
  });

  it('report paths encode scoped names', () => {
    expect(reportPath('@scope/pkg')).toBe('/report/?pkg=%40scope%2Fpkg');
  });

  it('the local command matches the script the README documents', () => {
    expect(localRitualCommand('left-pad')).toBe('npx tsx --env-file=.env scripts/local-pipeline.mts left-pad');
  });
});

describe('badgeMarkdown', () => {
  it('points the image at the served badge and the link at the report page, with no placeholder domain', () => {
    const md = badgeMarkdown(
      { packageName: 'lodash.pick', badgeStatus: 'verified', badgeSvgRef: '/demo-badges/lodash.pick.svg' },
      'https://owner.github.io/necromancer/',
    );
    expect(md).toBe(
      '[![Resurrected by Necromancer: soul verified](https://owner.github.io/necromancer/demo-badges/lodash.pick.svg "soul verified")]' +
        '(https://owner.github.io/necromancer/report/?pkg=lodash.pick)',
    );
    expect(md).not.toContain('example');
  });

  it('says corrupted for a corrupted soul', () => {
    const md = badgeMarkdown({ packageName: 'safe-eval', badgeStatus: 'corrupted', badgeSvgRef: '/demo-badges/safe-eval.svg' }, 'http://localhost:3000');
    expect(md).toContain('soul corrupted');
  });
});
