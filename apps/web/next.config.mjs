/**
 * Static export. The GitHub Pages build serves the site under /necromancer, so it sets
 * NEXT_PUBLIC_BASE_PATH=/necromancer; local dev and the default build use the root.
 * trailingSlash makes every page a directory index, which any static host serves.
 */
const basePath = process.env.NEXT_PUBLIC_BASE_PATH ?? '';
if (basePath !== '' && (!basePath.startsWith('/') || basePath.endsWith('/'))) {
  throw new Error(`NEXT_PUBLIC_BASE_PATH must look like /name, got "${basePath}"`);
}

/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'export',
  basePath,
  trailingSlash: true,
  images: { unoptimized: true },
  typescript: { ignoreBuildErrors: false },
};

export default nextConfig;
