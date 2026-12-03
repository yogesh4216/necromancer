/**
 * Scout demo candidates: latest version, unpacked size, last publish and the
 * OSV vulnerability count for that latest version (what Exhume would see).
 * Usage: npx tsx scripts/scout-packages.mts pkg1 pkg2 ...
 */
import { createNpmClient } from '../services/shared/src/npm-client.js';
import { createOsvClient } from '../services/shared/src/osv-client.js';
import { resolveLatestVersion } from '../services/shared/src/version-resolver.js';
import { MAX_UNPACKED_BYTES } from '../services/shared/src/size-guard.js';

const npm = createNpmClient();
const osv = createOsvClient();

for (const name of process.argv.slice(2)) {
  try {
    const meta = await npm.getMetadata(name);
    const v = resolveLatestVersion(meta['dist-tags'], Object.keys(meta.versions));
    if (!v) { console.log(`${name}: no version`); continue; }
    const entry = meta.versions[v.version]!;
    const size = entry.dist.unpackedSize ?? -1;
    const vulns = await osv.getVulnerabilities(name, v.version);
    const published = meta.time?.[v.version]?.slice(0, 10) ?? '?';
    const deprecated = (entry as { deprecated?: string }).deprecated ? 'deprecated' : '';
    const fits = size >= 0 && size <= MAX_UNPACKED_BYTES ? 'fits' : 'TOO BIG/unknown';
    console.log(
      `${name.padEnd(22)} ${v.version.padEnd(9)} ${String(size).padStart(7)}B ${fits.padEnd(15)} published ${published}  CVEs:${String(vulns.length).padStart(2)} ${deprecated} ${vulns.slice(0, 2).map((x) => x.id).join(',')}`,
    );
  } catch (e) {
    console.log(`${name}: ${e instanceof Error ? e.message : e}`);
  }
}
