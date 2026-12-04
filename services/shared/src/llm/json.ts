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

const VALID_ESCAPE = /["\\/bfnrt]/;

/**
 * Inside JSON strings, turn a backslash that does not start a valid JSON escape into an
 * escaped backslash. Models writing source code into JSON often emit `"/\d+/"` or `"\'"`:
 * the text they meant is the backslash and the character, which this keeps. Valid
 * escapes, and everything outside strings, are left exactly as they are.
 */
export function escapeStrayBackslashes(json: string): string {
  let out = '';
  let inString = false;
  for (let i = 0; i < json.length; i++) {
    const ch = json[i]!;
    if (!inString) {
      if (ch === '"') inString = true;
      out += ch;
      continue;
    }
    if (ch === '"') {
      inString = false;
      out += ch;
    } else if (ch === '\\') {
      const next = json[i + 1] ?? '';
      const validUnicode = next === 'u' && /^[0-9a-fA-F]{4}$/.test(json.slice(i + 2, i + 6));
      if (VALID_ESCAPE.test(next) || validUnicode) {
        out += ch + next;
        i++;
      } else {
        out += '\\\\';
      }
    } else {
      out += ch;
    }
  }
  return out;
}

/**
 * Parse JSON from a model. Strict first; only if that fails, once more after
 * escapeStrayBackslashes. Throws the strict parser's error when both fail, so the
 * repair prompt (if any) sees the original problem.
 */
export function parseModelJson(jsonText: string): unknown {
  try {
    return JSON.parse(jsonText);
  } catch (strictError) {
    try {
      return JSON.parse(escapeStrayBackslashes(jsonText));
    } catch {
      throw strictError;
    }
  }
}
