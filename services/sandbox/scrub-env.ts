/**
 * Untrusted package code runs in-process, so it can read `process.env`.
 * The sandbox role has no permissions, but the runtime still injects
 * temporary credentials; remove them before any package code is imported.
 */
const CREDENTIAL_KEYS = [
  'AWS_ACCESS_KEY_ID',
  'AWS_SECRET_ACCESS_KEY',
  'AWS_SESSION_TOKEN',
] as const;

export function scrubCredentials(env: NodeJS.ProcessEnv): string[] {
  const removed: string[] = [];
  for (const key of CREDENTIAL_KEYS) {
    if (key in env) {
      delete env[key];
      removed.push(key);
    }
  }
  return removed;
}

/** jobId becomes a directory name under /tmp, so it must be a plain token. */
export function isSafeJobId(jobId: string): boolean {
  return /^[A-Za-z0-9_-]{1,64}$/.test(jobId);
}
