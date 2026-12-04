/** Anything shaped like a Google API key. */
const GOOGLE_API_KEY = /AIza[0-9A-Za-z_-]{35}/g;

/** Secrets shorter than this are ignored: they cannot be real keys and would mangle text. */
const MIN_SECRET_LENGTH = 8;

export const REDACTED = '[REDACTED]';

/** Replace every occurrence of the given secrets, and any Google-key-shaped string. */
export function redactSecrets(text: string, secrets: readonly string[] = []): string {
  let out = text.replace(GOOGLE_API_KEY, REDACTED);
  for (const secret of secrets) {
    if (secret.length >= MIN_SECRET_LENGTH) out = out.split(secret).join(REDACTED);
  }
  return out;
}

export function truncate(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, Math.max(0, max - 1))}…`;
}

/** Redact, collapse whitespace and cap the length: safe to put in an error message. */
export function safeDetail(text: string, secrets: readonly string[] = [], max = 200): string {
  return truncate(redactSecrets(text, secrets).replace(/\s+/g, ' ').trim(), max);
}
