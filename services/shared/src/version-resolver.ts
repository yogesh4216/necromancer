import { prerelease, valid, rcompare } from 'semver';

export type VersionSource = 'dist-tag' | 'computed';

export interface ResolvedVersion {
  version: string;
  source: VersionSource;
}

/**
 * Resolve the version of an npm package to resurrect.
 *
 * 1. `latest` dist-tag wins when it is a valid, stable semver present in the
 *    version list — it is what `npm install <pkg>` gives users, so it defines
 *    the behaviour we must preserve.
 * 2. Otherwise the highest stable version.
 * 3. Otherwise (all versions are prereleases) the highest version overall.
 * 4. No valid versions at all → undefined.
 */
export function resolveLatestVersion(
  distTags: Record<string, string>,
  versions: string[],
): ResolvedVersion | undefined {
  const validVersions = versions.filter((v) => valid(v) !== null);
  if (validVersions.length === 0) return undefined;

  const tagged = distTags['latest'];
  if (
    tagged !== undefined &&
    valid(tagged) !== null &&
    prerelease(tagged) === null &&
    validVersions.includes(tagged)
  ) {
    return { version: tagged, source: 'dist-tag' };
  }

  const stable = validVersions.filter((v) => prerelease(v) === null);
  const pool = stable.length > 0 ? stable : validVersions;
  const sorted = [...pool].sort(rcompare);
  const highest = sorted[0];
  if (highest === undefined) return undefined;
  return { version: highest, source: 'computed' };
}
