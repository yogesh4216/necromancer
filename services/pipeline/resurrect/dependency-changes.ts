import type { DependencyChange } from '../../shared/src/report-schema.js';

/** A dependency change the model claimed that Necromancer did not accept, and why. */
export interface RejectedDependencyChange {
  change: DependencyChange;
  reason: string;
}

const DEPENDENCY_FIELDS = ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'] as const;

/** Every dependency name the original package.json declares, in any dependency field. */
export function declaredDependencies(packageJson: unknown): Set<string> {
  const names = new Set<string>();
  if (typeof packageJson !== 'object' || packageJson === null) return names;
  for (const field of DEPENDENCY_FIELDS) {
    const deps = (packageJson as Record<string, unknown>)[field];
    if (typeof deps === 'object' && deps !== null) for (const name of Object.keys(deps)) names.add(name);
  }
  return names;
}

/**
 * Check the model's dependency changes against the original package, because they feed the
 * "vulnerabilities removed" metric:
 * - remove, replace and upgrade must name a dependency the original package declares
 *   (a real run credited a CVE to "upgrade lodash" on lodash.pick, which has no lodash
 *   dependency: 4.4.1 was the package's own new version);
 * - an advisory id is kept only if OSV.dev listed it for this package;
 * - add needs no prior dependency, but credits no advisory.
 * Pure. Rejected changes are returned with the reason, never silently dropped.
 */
export function checkDependencyChanges(
  changes: readonly DependencyChange[],
  originalPackageJson: unknown,
  knownVulnIds: readonly string[],
): { accepted: DependencyChange[]; rejected: RejectedDependencyChange[] } {
  const declared = declaredDependencies(originalPackageJson);
  const known = new Set(knownVulnIds);
  const accepted: DependencyChange[] = [];
  const rejected: RejectedDependencyChange[] = [];

  for (const change of changes) {
    if (change.action !== 'add' && !declared.has(change.name)) {
      rejected.push({ change, reason: `${change.name} is not a dependency of the original package, so it cannot be ${change.action}d` });
      continue;
    }
    const unknownIds = change.vulnIds.filter((id) => !known.has(id));
    const creditedIds = change.action === 'add' ? [] : change.vulnIds.filter((id) => known.has(id));
    if (unknownIds.length > 0 || creditedIds.length !== change.vulnIds.length) {
      const why =
        change.action === 'add'
          ? 'adding a dependency does not remove an advisory'
          : `not advisories OSV.dev lists for this package: ${unknownIds.join(', ')}`;
      rejected.push({ change: { ...change, vulnIds: change.vulnIds.filter((id) => !creditedIds.includes(id)) }, reason: `advisory credit removed (${why})` });
    }
    accepted.push({ ...change, vulnIds: creditedIds });
  }
  return { accepted, rejected };
}
