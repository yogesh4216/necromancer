import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { rcompare } from 'semver';
import { resolveLatestVersion } from './version-resolver.js';

/** Arbitrary valid semver string, optionally a prerelease. */
const semverArb = fc
  .tuple(
    fc.nat(50),
    fc.nat(50),
    fc.nat(50),
    fc.option(
      fc.tuple(fc.constantFrom('alpha', 'beta', 'rc'), fc.nat(99)),
      { nil: undefined },
    ),
  )
  .map(([major, minor, patch, pre]) =>
    pre === undefined
      ? `${major}.${minor}.${patch}`
      : `${major}.${minor}.${patch}-${pre[0]}.${pre[1]}`,
  );

const uniqueVersionsArb = fc.uniqueArray(semverArb, { minLength: 1, maxLength: 40 });

/** versions + an optional `latest` tag picked from those versions. */
const versionsWithLatestTagArb = uniqueVersionsArb.chain((versions) =>
  fc.tuple(fc.constant(versions), fc.option(fc.constantFrom(...versions), { nil: undefined })),
);

const isPrerelease = (v: string) => /-[a-z]/.test(v);

describe('resolveLatestVersion (property-based)', () => {
  it('always resolves to a member of the version list when any valid version exists', () => {
    fc.assert(
      fc.property(versionsWithLatestTagArb, ([versions, latest]) => {
        const distTags = latest === undefined ? {} : { latest };
        const result = resolveLatestVersion(distTags, versions);
        expect(result).toBeDefined();
        if (result !== undefined) {
          expect(versions).toContain(result.version);
        }
      }),
    );
  });

  it('never returns a prerelease when a stable version exists', () => {
    fc.assert(
      fc.property(versionsWithLatestTagArb, ([versions, latest]) => {
        const distTags = latest === undefined ? {} : { latest };
        const result = resolveLatestVersion(distTags, versions);
        if (result === undefined) return;
        const hasStable = versions.some((v) => !isPrerelease(v));
        if (hasStable) {
          expect(isPrerelease(result.version)).toBe(false);
        }
      }),
    );
  });

  it('with no prereleases and no dist-tag, returns the greatest version', () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(semverArb.filter((v) => !v.includes('-')), {
          minLength: 1,
          maxLength: 40,
        }),
        (versions) => {
          const expected = [...versions].sort(rcompare)[0]!;
          const result = resolveLatestVersion({}, versions);
          expect(result?.version).toBe(expected);
          expect(result?.source).toBe('computed');
        },
      ),
    );
  });

  it('prefers a stable `latest` dist-tag over a higher stable version', () => {
    fc.assert(
      fc.property(versionsWithLatestTagArb, ([versions, latest]) => {
        const distTags = latest === undefined ? {} : { latest };
        const result = resolveLatestVersion(distTags, versions);
        if (
          latest !== undefined &&
          !isPrerelease(latest) &&
          versions.includes(latest)
        ) {
          expect(result?.version).toBe(latest);
          expect(result?.source).toBe('dist-tag');
        }
      }),
    );
  });

  it('ignores invalid semver strings and undefined tags', () => {
    const result = resolveLatestVersion({ latest: 'not-a-version' }, [
      'banana',
      '1.2.3',
      '2.0.0',
    ]);
    expect(result).toEqual({ version: '2.0.0', source: 'computed' });
  });

  it('returns undefined when no valid versions exist', () => {
    expect(resolveLatestVersion({}, [])).toBeUndefined();
    expect(resolveLatestVersion({ latest: '1.0.0' }, ['oops'])).toBeUndefined();
  });

  it('falls back to the highest prerelease when there are only prereleases', () => {
    const result = resolveLatestVersion(
      {},
      ['1.0.0-alpha.1', '1.0.0-alpha.3', '1.0.0-alpha.2'],
    );
    expect(result).toEqual({ version: '1.0.0-alpha.3', source: 'computed' });
  });
});
