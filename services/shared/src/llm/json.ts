/** Pull the first balanced JSON object or array out of model text. */
export function extractJson(text: string): string | undefined {
  const stripped = text.replaceAll('```json', '').replaceAll('```', '');
  const start = stripped.search(/[{[]/);
  if (start === -1) return undefined;
  const open = stripped[start]!;
  const close = open === '{' ? '}' : ']';
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < stripped.length; i++) {
    const ch = stripped[i]!;
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === open) depth++;
    else if (ch === close) {
      depth--;
      if (depth === 0) return stripped.slice(start, i + 1);
    }
  }
  return undefined;
}
