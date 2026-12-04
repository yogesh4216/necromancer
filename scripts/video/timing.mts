/**
 * Pure helpers for the demo video's voiceover: what the voice is asked to say, when
 * each caption line is spoken, whether a clip says what the script says, and the
 * subtitle file. No I/O here; scripts/video/voiceover.mts does the calls and files.
 */

export interface Span {
  start: number;
  end: number;
}

export interface Cue extends Span {
  text: string;
}

const escapeRegExp = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * The text sent to the voice: the caption lines joined, with each `pronounce` key
 * replaced where it stands as a whole token (longest keys first, so "CVEs" wins over "CVE").
 */
export function speechText(lines: readonly string[], pronounce: Readonly<Record<string, string>>): string {
  let text = lines.join(' ');
  const keys = Object.keys(pronounce).sort((a, b) => b.length - a.length);
  for (const key of keys) {
    const re = new RegExp(`(?<![A-Za-z0-9_.-])${escapeRegExp(key)}(?![A-Za-z0-9_-])`, 'g');
    text = text.replace(re, pronounce[key]!);
  }
  return text;
}

/**
 * Parse ffmpeg `silencedetect` output into silent spans. A silence still open at the end
 * of the clip runs to `duration`.
 */
export function parseSilences(stderr: string, duration: number): Span[] {
  const spans: Span[] = [];
  let open: number | undefined;
  for (const m of stderr.matchAll(/silence_(start|end): (-?[0-9.]+)/g)) {
    const t = Math.max(0, Number.parseFloat(m[2]!));
    if (m[1] === 'start') open = t;
    else if (open !== undefined) {
      spans.push({ start: open, end: t });
      open = undefined;
    }
  }
  if (open !== undefined) spans.push({ start: open, end: duration });
  return spans;
}

/** Where speech starts and ends: after a leading silence, before a trailing one. */
export function speechSpan(silences: readonly Span[], duration: number): Span {
  const lead = silences.find((s) => s.start <= 0.01);
  const tail = silences.find((s) => s.end >= duration - 0.01 && s.start > 0.01);
  return { start: lead?.end ?? 0, end: tail?.start ?? duration };
}

/**
 * When each caption line is spoken. Line boundaries fall in pauses: for each boundary,
 * the expected time is where it would be if speech were spread evenly by characters,
 * and the chosen pause is the one after the previous boundary that is nearest that time,
 * longer pauses preferred. With no pause left, the expected time is used.
 */
export function lineCues(lines: readonly string[], speech: Span, silences: readonly Span[]): Cue[] {
  if (lines.length === 0) return [];
  const total = lines.reduce((n, l) => n + l.length, 0);
  const inner = silences.filter((s) => s.start > speech.start && s.end < speech.end);
  const boundaries: Span[] = [];
  let chars = 0;
  let after = speech.start;
  for (let k = 0; k < lines.length - 1; k++) {
    chars += lines[k]!.length;
    const expected = speech.start + ((speech.end - speech.start) * chars) / total;
    const score = (s: Span) => Math.abs((s.start + s.end) / 2 - expected) - 2 * (s.end - s.start);
    const candidates = inner.filter((s) => s.start > after);
    const best = candidates.reduce<Span | undefined>((b, s) => (b === undefined || score(s) < score(b) ? s : b), undefined);
    const boundary = best ?? { start: Math.max(after, expected), end: Math.max(after, expected) };
    boundaries.push(boundary);
    after = boundary.end;
  }
  return lines.map((text, i) => ({
    text,
    start: i === 0 ? speech.start : boundaries[i - 1]!.end,
    end: i === lines.length - 1 ? speech.end : boundaries[i]!.start,
  }));
}

const SMALL = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];

/** 0–999 in words, as a voice reads them ("352" → "three hundred fifty two"). */
export function numberWords(n: number): string[] {
  if (!Number.isInteger(n) || n < 0 || n > 999) return [String(n)];
  const words: string[] = [];
  if (n >= 100) {
    words.push(SMALL[Math.floor(n / 100)]!, 'hundred');
    n %= 100;
    if (n === 0) return words;
  }
  if (n < 20) words.push(SMALL[n]!);
  else {
    words.push(TENS[Math.floor(n / 10)]!);
    if (n % 10 !== 0) words.push(SMALL[n % 10]!);
  }
  return words;
}

/** Lower-case words, punctuation dropped, numbers spelled out, "and" dropped. */
export function normalizeWords(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w !== '' && w !== 'and')
    .flatMap((w) => (/^\d+$/.test(w) ? numberWords(Number(w)) : [w]));
}

/** Share of words in order that the two texts have in common: LCS / longer length. */
export function wordSimilarity(expected: string, actual: string): number {
  const a = normalizeWords(expected);
  const b = normalizeWords(actual);
  if (a.length === 0 && b.length === 0) return 1;
  const prev = new Array<number>(b.length + 1).fill(0);
  for (let i = 1; i <= a.length; i++) {
    let diag = 0;
    for (let j = 1; j <= b.length; j++) {
      const up = prev[j]!;
      prev[j] = a[i - 1] === b[j - 1] ? diag + 1 : Math.max(up, prev[j - 1]!);
      diag = up;
    }
  }
  return prev[b.length]! / Math.max(a.length, b.length);
}

/** ASS time: h:mm:ss.cc */
export function assTime(seconds: number): string {
  const cs = Math.max(0, Math.round(seconds * 100));
  const h = Math.floor(cs / 360000);
  const m = Math.floor((cs % 360000) / 6000);
  const s = Math.floor((cs % 6000) / 100);
  const c = cs % 100;
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(c).padStart(2, '0')}`;
}

/** An ASS subtitle file: one bottom-centred caption per cue, in a dark box. */
export function assSubtitles(cues: readonly Cue[], width: number, height: number): string {
  const escape = (t: string) => t.replace(/\\/g, '\\\\').replace(/[{}]/g, (c) => `\\${c}`).replace(/\n/g, '\\N');
  const size = Math.round(height / 24);
  const head = [
    '[Script Info]',
    'ScriptType: v4.00+',
    `PlayResX: ${width}`,
    `PlayResY: ${height}`,
    'WrapStyle: 0',
    'ScaledBorderAndShadow: yes',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    `Style: Caption,Inter,${size},&H00F2EDE6,&H00F2EDE6,&H000B0E0A,&H000B0E0A,0,0,0,0,100,100,0,0,3,${Math.round(size / 3)},0,2,${Math.round(width / 8)},${Math.round(width / 8)},${Math.round(height / 18)},1`,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  ];
  const events = cues.map((c) => `Dialogue: 0,${assTime(c.start)},${assTime(c.end)},Caption,,0,0,0,,${escape(c.text)}`);
  return [...head, ...events, ''].join('\n');
}

/** SRT time: hh:mm:ss,mmm */
export function srtTime(seconds: number): string {
  const ms = Math.max(0, Math.round(seconds * 1000));
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  const s = Math.floor((ms % 60_000) / 1000);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(ms % 1000).padStart(3, '0')}`;
}

/** An SRT captions file (for uploading alongside the video). */
export function srtSubtitles(cues: readonly Cue[]): string {
  return cues.map((c, i) => `${i + 1}\n${srtTime(c.start)} --> ${srtTime(c.end)}\n${c.text}\n`).join('\n');
}

/** Shift each scene's cues to video time: scene start plus the lead-in. */
export function videoCues(scenes: readonly { cues: readonly Cue[]; frames: number }[], fps: number, pre: number): Cue[] {
  const out: Cue[] = [];
  let at = 0;
  for (const scene of scenes) {
    for (const c of scene.cues) out.push({ text: c.text, start: at + pre + c.start, end: at + pre + c.end });
    at += scene.frames / fps;
  }
  return out;
}
