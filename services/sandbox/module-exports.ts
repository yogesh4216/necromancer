/**
 * The functions a loaded package exposes, as the soul runner should see them.
 *
 * `import()` of a CommonJS package that does `module.exports = fn` yields a namespace
 * whose only callable is `default`, so `mod.pick` is undefined even though the package
 * IS the pick function. The same applies to an ESM rewrite that does `export default`.
 * This view is used identically for the original and the resurrected code, so it never
 * makes two different behaviours look equal: it only decides which callable a property
 * name refers to.
 *
 * Rules, in order, for each name the descriptor asks for:
 * 1. a named export with that name;
 * 2. a property with that name on the default export (CJS `module.exports = {...}`);
 * 3. the default export itself, if it is a function and either its `name` matches or the
 *    descriptor asks for exactly one function (a single-function package).
 */
export function exportsView(namespace: unknown, wanted: readonly string[]): Record<string, unknown> {
  const ns = (typeof namespace === 'object' && namespace !== null ? namespace : {}) as Record<string, unknown>;
  const def = ns['default'];
  const view: Record<string, unknown> = {};

  for (const name of wanted) {
    if (typeof ns[name] === 'function') {
      view[name] = ns[name];
      continue;
    }
    if ((typeof def === 'object' || typeof def === 'function') && def !== null) {
      const member = (def as Record<string, unknown>)[name];
      if (typeof member === 'function') {
        view[name] = member;
        continue;
      }
    }
    if (typeof def === 'function' && (def.name === name || wanted.length === 1)) {
      view[name] = def;
    }
  }
  return view;
}
