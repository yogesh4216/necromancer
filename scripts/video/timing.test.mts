import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  assSubtitles,
  assTime,
  lineCues,
  normalizeWords,
  numberWords,
  parseSilences,
  speechSpan,
  speechText,
  srtSubtitles,
  srtTime,
  videoCues,
  wordSimilarity,
} from './timing.mjs';

describe('speechText', () => {
  const pronounce = { 'lodash.pick': 'lodash dot pick', CVE: 'C V E', CVEs: 'C V Es', npm: 'N P M' };

  it('replaces whole tokens only, longest key first', () => {
    expect(speechText(['lodash.pick, dead.', 'Known CVEs. Its CVE.'], pronounce)).toBe(
      'lodash dot pick, dead. Known C V Es. Its C V E.',
    );
  });

  it('leaves a key inside a longer token alone', () => {
    expect(speechText(['npmjs and pnpm and my-npm, but npm.'], pronounce)).toBe('npmjs and pnpm and my-npm, but N P M.');
  });
});

describe('parseSilences and speechSpan', () => {
  const stderr = [
    '[silencedetect @ 0x1] silence_start: 0',
    '[silencedetect @ 0x1] silence_end: 0.31 | silence_duration: 0.31',
    '[silencedetect @ 0x1] silence_start: 3.681',
    '[silencedetect @ 0x1] silence_end: 4.3575 | silence_duration: 0.6765',
    '[silencedetect @ 0x1] silence_start: 6.55',
  ].join('\n');

  it('pairs starts with ends and closes a trailing silence at the clip end', () => {
    expect(parseSilences(stderr, 6.85)).toEqual([
      { start: 0, end: 0.31 },
      { start: 3.681, end: 4.3575 },
      { start: 6.55, end: 6.85 },
    ]);
  });

  it('speech runs from the end of the leading silence to the start of the trailing one', () => {
    expect(speechSpan(parseSilences(stderr, 6.85), 6.85)).toEqual({ start: 0.31, end: 6.55 });
    expect(speechSpan([], 5)).toEqual({ start: 0, end: 5 });
  });
});

describe('lineCues', () => {
  it('puts boundaries in the pauses nearest where they are expected, not just the longest', () => {
    const lines = ['aaaaaaaaaa', 'bbbbbbbbbb', 'cccccccccc'];
    // Even spread expects boundaries near 3.33 and 6.67. The long pause at 1.0 is a
    // pause inside the first line and must not be taken.
    const silences = [
      { start: 1.0, end: 1.6 },
      { start: 3.2, end: 3.5 },
      { start: 6.5, end: 6.8 },
    ];
    expect(lineCues(lines, { start: 0, end: 10 }, silences)).toEqual([
      { text: 'aaaaaaaaaa', start: 0, end: 3.2 },
      { text: 'bbbbbbbbbb', start: 3.5, end: 6.5 },
      { text: 'cccccccccc', start: 6.8, end: 10 },
    ]);
  });

  it('falls back to the even-spread time when there is no pause', () => {
    expect(lineCues(['ab', 'cd'], { start: 1, end: 3 }, [])).toEqual([
      { text: 'ab', start: 1, end: 2 },
      { text: 'cd', start: 2, end: 3 },
    ]);
  });

  it('property: one cue per line, in order, non-overlapping, inside the speech span', () => {
    fc.assert(
      fc.property(
        fc.array(fc.string({ minLength: 1, maxLength: 40 }), { minLength: 1, maxLength: 8 }),
        fc.array(fc.tuple(fc.double({ min: 0, max: 20, noNaN: true }), fc.double({ min: 0.05, max: 1, noNaN: true })), { maxLength: 12 }),
        (lines, raw) => {
          const speech = { start: 0.3, end: 20 };
          const silences = raw.map(([s, d]) => ({ start: s, end: s + d })).sort((a, b) => a.start - b.start);
          const cues = lineCues(lines, speech, silences);
          expect(cues.map((c) => c.text)).toEqual(lines);
          expect(cues[0]!.start).toBe(speech.start);
          expect(cues.at(-1)!.end).toBe(speech.end);
          for (const [i, c] of cues.entries()) {
            expect(c.start).toBeGreaterThanOrEqual(speech.start);
            expect(c.end).toBeLessThanOrEqual(speech.end);
            expect(c.end).toBeGreaterThanOrEqual(c.start);
            if (i > 0) expect(c.start).toBeGreaterThanOrEqual(cues[i - 1]!.end);
          }
        },
      ),
    );
  });
});

describe('normalizeWords, numberWords and wordSimilarity', () => {
  it('spells numbers as a voice reads them', () => {
    expect(numberWords(352)).toEqual(['three', 'hundred', 'fifty', 'two']);
    expect(numberWords(38)).toEqual(['thirty', 'eight']);
    expect(numberWords(10)).toEqual(['ten']);
    expect(numberWords(400)).toEqual(['four', 'hundred']);
    expect(normalizeWords('352 tests, three hundred and fifty-two')).toEqual([
      'three', 'hundred', 'fifty', 'two', 'tests', 'three', 'hundred', 'fifty', 'two',
    ]);
  });

  it('a transcript with digits, case and punctuation differences still matches', () => {
    expect(wordSimilarity('In 38 of 50 samples, set writes.', 'in thirty-eight of fifty samples set writes')).toBe(1);
  });

  it('catches a clip that also read the style direction aloud (a real failure)', () => {
    const script = 'Thousands of apps depend on NPM packages nobody maintains.';
    const heard = 'Say in a calm low documentary narrator voice. Thousands of apps depend on NPM packages nobody maintains.';
    expect(wordSimilarity(script, heard)).toBeLessThan(0.85);
  });

  it('property: identical texts score 1, and every score is in [0, 1] and symmetric', () => {
    fc.assert(
      fc.property(fc.string(), fc.string(), (a, b) => {
        expect(wordSimilarity(a, a)).toBe(1);
        const s = wordSimilarity(a, b);
        expect(s).toBeGreaterThanOrEqual(0);
        expect(s).toBeLessThanOrEqual(1);
        expect(wordSimilarity(b, a)).toBeCloseTo(s, 10);
      }),
    );
  });
});

describe('assSubtitles', () => {
  it('formats times and escapes override braces', () => {
    expect(assTime(0)).toBe('0:00:00.00');
    expect(assTime(83.456)).toBe('0:01:23.46');
    expect(assTime(3725.5)).toBe('1:02:05.50');
    const ass = assSubtitles([{ start: 1, end: 2.5, text: 'a {b} c\\d' }], 1920, 1080);
    expect(ass).toContain('PlayResX: 1920');
    expect(ass).toContain('Dialogue: 0,0:00:01.00,0:00:02.50,Caption,,0,0,0,,a \\{b\\} c\\\\d');
  });
});

describe('srtSubtitles and videoCues', () => {
  it('numbers cues and formats SRT times', () => {
    expect(srtTime(3725.5)).toBe('01:02:05,500');
    expect(srtSubtitles([{ start: 0.35, end: 2, text: 'One.' }, { start: 2.5, end: 4.25, text: 'Two.' }])).toBe(
      '1\n00:00:00,350 --> 00:00:02,000\nOne.\n\n2\n00:00:02,500 --> 00:00:04,250\nTwo.\n',
    );
  });

  it('offsets each scene by the length of the scenes before it plus the lead-in', () => {
    const scenes = [
      { frames: 90, cues: [{ start: 0.2, end: 2, text: 'a' }] }, // 3 s at 30 fps
      { frames: 60, cues: [{ start: 0.1, end: 1, text: 'b' }] },
    ];
    expect(videoCues(scenes, 30, 0.35)).toEqual([
      { text: 'a', start: 0.55, end: 2.35 },
      { text: 'b', start: 3.45, end: 4.35 },
    ]);
  });
});
