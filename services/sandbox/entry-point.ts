/**
 * Which file to import for a phase. The descriptor's entry point comes from the ORIGINAL
 * package; a resurrected package may legitimately move it (for example index.js to
 * index.mjs), so when the descriptor's file is absent we follow the package's own
 * package.json, exactly as `import('<package>')` would.
 *
 * Paths are tarball-relative ("package/...").
 */
export function chooseEntryPoint(descriptorEntry: string, files: ReadonlySet<string>, pkgJson: unknown): string | null {
  if (files.has(descriptorEntry)) return descriptorEntry;

  const pkg = (typeof pkgJson === 'object' && pkgJson !== null ? pkgJson : {}) as Record<string, unknown>;
  const candidates: string[] = [];
  const exp = pkg['exports'];
  const dot = typeof exp === 'object' && exp !== null && !Array.isArray(exp) ? (exp as Record<string, unknown>)['.'] ?? exp : exp;
  if (typeof dot === 'string') candidates.push(dot);
  else if (typeof dot === 'object' && dot !== null) {
    for (const cond of ['import', 'node', 'default', 'require']) {
      const v = (dot as Record<string, unknown>)[cond];
      if (typeof v === 'string') candidates.push(v);
    }
  }
  for (const field of ['module', 'main']) {
    const v = pkg[field];
    if (typeof v === 'string') candidates.push(v);
  }
  candidates.push('index.js', 'index.mjs', 'index.cjs');

  for (const c of candidates) {
    const base = `package/${c.replace(/^\.\//, '').replace(/^\/+/, '')}`.replace(/\/+$/, '');
    for (const p of [base, `${base}.js`, `${base}.mjs`, `${base}.cjs`, `${base}/index.js`, `${base}/index.mjs`]) {
      // Never step outside the package directory.
      if (p.split('/').includes('..')) continue;
      if (files.has(p)) return p;
    }
  }
  return null;
}
