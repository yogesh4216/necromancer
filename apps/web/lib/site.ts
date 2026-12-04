/**
 * Where the site is served. GitHub Pages serves it under /necromancer, so the Pages
 * build sets NEXT_PUBLIC_BASE_PATH (Next's basePath) and NEXT_PUBLIC_SITE_URL. Next
 * prefixes <Link> and router paths itself; raw <img src> and copied URLs use these.
 */
export const BASE_PATH: string = process.env.NEXT_PUBLIC_BASE_PATH ?? '';
export const SITE_URL: string | undefined = process.env.NEXT_PUBLIC_SITE_URL || undefined;

/** A site-absolute path ("/demo-badges/x.svg") as the browser must request it. */
export function withBase(path: string, basePath: string = BASE_PATH): string {
  if (!path.startsWith('/')) throw new Error(`withBase expects a site-absolute path, got: ${path}`);
  return `${basePath}${path}`;
}

/** The report page for a package, as a path inside the site. */
export function reportPath(packageName: string): string {
  return `/report/?pkg=${encodeURIComponent(packageName)}`;
}

/** The command that runs a real ritual locally (the demo site cannot run one). */
export function localRitualCommand(packageName = '<package>'): string {
  return `npx tsx --env-file=.env scripts/local-pipeline.mts ${packageName}`;
}

export interface BadgeReport {
  packageName: string;
  badgeStatus: 'verified' | 'corrupted';
  badgeSvgRef: string;
}

/**
 * README markdown for a report's badge, linking to its report page. `siteUrl` is the
 * site's absolute root with the base path (e.g. https://owner.github.io/necromancer).
 */
export function badgeMarkdown(report: BadgeReport, siteUrl: string): string {
  const root = siteUrl.replace(/\/+$/, '');
  const status = report.badgeStatus === 'verified' ? 'verified' : 'corrupted';
  return `[![Resurrected by Necromancer: soul ${status}](${root}${report.badgeSvgRef} "soul ${status}")](${root}${reportPath(report.packageName)})`;
}
