import { describe, expect, it } from 'vitest';
import { escapeStrayBackslashes, extractJson, parseModelJson } from './json.js';

describe('parseModelJson', () => {
  it('parses valid JSON unchanged, valid escapes included', () => {
    const text = JSON.stringify({ code: 'const re = /\\d+/;\nconst q = "\\"";\tconst u = "\u00e9";', path: 'a/b' });
    expect(parseModelJson(text)).toEqual(JSON.parse(text));
  });

  it('keeps the text a model meant when it writes a regex or an escaped quote with one backslash', () => {
    // As a model writes it: one backslash before d and before the single quote, which JSON rejects.
    const raw = '{"content": "const re = /\\d+/; const s = \'it\\\'s\';"}';
    expect(() => JSON.parse(raw)).toThrow(/escaped character|Bad escape/i);
    expect(parseModelJson(raw)).toEqual({ content: "const re = /\\d+/; const s = 'it\\'s';" });
  });

  it('leaves backslashes outside strings alone and still rejects JSON that is broken another way', () => {
    expect(() => parseModelJson('{"a": 1,}')).toThrow(SyntaxError);
    expect(() => parseModelJson('{"a": "\\x"')).toThrow(SyntaxError);
  });

  it('throws the strict parser error, not the error from the second attempt', () => {
    let strict = '';
    try {
      JSON.parse('{"a": tru}');
    } catch (e) {
      strict = (e as Error).message;
    }
    expect(() => parseModelJson('{"a": tru}')).toThrow(strict);
  });
});

describe('escapeStrayBackslashes', () => {
  it('doubles only the stray backslash and keeps \\uXXXX, \\\\ and \\" escapes', () => {
    expect(escapeStrayBackslashes('"\\d \\\\ \\" \\u00e9 \\uZZ"')).toBe('"\\\\d \\\\ \\" \\u00e9 \\\\uZZ"');
    expect(escapeStrayBackslashes('{"k": [1, 2]}')).toBe('{"k": [1, 2]}');
  });
});

describe('extractJson', () => {
  it('finds the object inside fences and prose', () => {
    expect(extractJson('Sure:\n```json\n{"a": "}"}\n```')).toBe('{"a": "}"}');
  });
});
