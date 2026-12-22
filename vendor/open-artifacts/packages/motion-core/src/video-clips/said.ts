import { MAX_CLIP_CAPTIONS, MAX_CLIP_CAPTION_CHARS } from '../clip-sound.ts';

/** One caption of a clip: said at the video's second `at`, for `dur` seconds. */
export interface SaidLine {
  at: number;
  dur: number;
  text: string;
}

/** The most characters typed as a clip's words in one go. */
export const SAID_TEXT_MAX = 3000;
/** How wide one caption may be, a wide (CJK) character counting two. */
export const SAID_LINE_COLUMNS = 64;
/** How many captions typed words become at most. */
export const SAID_LINES_MOST = 120;
/** How many captions a clip holds. */
export const SAID_LINES_HARD_MAX = MAX_CLIP_CAPTIONS;
const roundToMs = (seconds: number): number => Math.round(seconds * 1000) / 1000;
/** Where a run of wide characters with no break is cut. */
const WIDE_RUN = 28;

const WIDE = /[ᄀ-ᅟ⺀-〾ぁ-㏿㐀-䶿一-鿿ꀀ-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦]|[\u{20000}-\u{3fffd}]/u;
const SENTENCE_END = /[.!?…]["')\]’”]*\s+|[。！？；]["')\]’”」』）]*/gu;
const KEEP_JOINER = /[\p{Extended_Pictographic}\p{Script=Arabic}\p{Script=Devanagari}\p{Script=Bengali}\p{Script=Tamil}\p{Script=Malayalam}\p{Script=Sinhala}\p{Script=Kannada}\p{Script=Telugu}\p{Script=Gujarati}\p{Script=Gurmukhi}\p{Script=Oriya}\p{Script=Syriac}\p{Script=Mongolian}]/u;

/** Columns a text takes: a wide character two, any other one. */
export function saidWidth(text: string): number {
  let width = 0;
  for (const character of text) width += WIDE.test(character) ? 2 : 1;
  return width;
}

/**
 * Words as a caption keeps them: control characters become spaces, invisible format characters go (a zero-width
 * joiner or non-joiner stays between letters of a script or emoji that needs it), spaces run together.
 */
export function cleanSaidText(text: string): string {
  const characters = [...text];
  let out = '';
  characters.forEach((character, index) => {
    if (/\p{Cc}/u.test(character)) {
      out += ' ';
      return;
    }
    if (character === '‌' || character === '‍') {
      const before = characters[index - 1] ?? '';
      const after = characters[index + 1] ?? '';
      if (KEEP_JOINER.test(before) || KEEP_JOINER.test(after)) out += character;
      return;
    }
    if (/\p{Cf}/u.test(character)) return;
    out += character;
  });
  return out.replace(/\s+/gu, ' ').trim();
}

/** Cuts a piece into `count` runs of about equal width, at character boundaries. */
function evenRuns(piece: string, count: number): string[] {
  const characters = [...piece];
  const aim = saidWidth(piece) / count;
  const runs: string[] = [];
  let run = '';
  let width = 0;
  for (const character of characters) {
    const add = saidWidth(character);
    if (run !== '' && width + add / 2 > aim && runs.length < count - 1) {
      runs.push(run);
      run = '';
      width = 0;
    }
    run += character;
    width += add;
  }
  if (run !== '') runs.push(run);
  return runs;
}

/** A piece too wide for one caption: by its words, packed to even widths; a run of wide characters every 28 of them. */
function breakPiece(piece: string): string[] {
  const width = saidWidth(piece);
  if (width <= SAID_LINE_COLUMNS) return [piece];
  const words = piece.split(' ');
  if (words.length === 1) {
    const wide = [...piece].every((character) => WIDE.test(character));
    if (wide) {
      const runs: string[] = [];
      const characters = [...piece];
      for (let at = 0; at < characters.length; at += WIDE_RUN) runs.push(characters.slice(at, at + WIDE_RUN).join(''));
      return runs;
    }
    return evenRuns(piece, Math.ceil(width / SAID_LINE_COLUMNS));
  }
  const count = Math.ceil(width / SAID_LINE_COLUMNS);
  const aim = width / count;
  const lines: string[] = [];
  let line = '';
  for (const word of words) {
    for (const part of breakPiece(word)) {
      const next = line === '' ? part : `${line} ${part}`;
      if (line !== '' && (saidWidth(next) > SAID_LINE_COLUMNS || saidWidth(line) + saidWidth(part) / 2 > aim)) {
        lines.push(line);
        line = part;
      } else line = next;
    }
  }
  if (line !== '') lines.push(line);
  return lines;
}

/** Typed words as captions: a sentence each, a long one by its words; `[]` for nothing readable. */
export function splitSaidText(text: string): string[] {
  const clean = cleanSaidText(text.slice(0, SAID_TEXT_MAX));
  if (clean === '') return [];
  const sentences: string[] = [];
  let start = 0;
  for (const end of clean.matchAll(SENTENCE_END)) {
    const stop = end.index + end[0].length;
    sentences.push(clean.slice(start, stop).trim());
    start = stop;
  }
  sentences.push(clean.slice(start).trim());
  return sentences.filter((sentence) => sentence !== '').flatMap(breakPiece);
}

/** Whether typed words make few enough captions to keep. */
export function saidLinesFit(text: string, most: number = SAID_LINES_MOST): boolean {
  return text.length <= SAID_TEXT_MAX && splitSaidText(text).length <= most;
}

const spoken = (text: string): number => Math.max(1, text.replace(/\s/gu, '').length);

/** Captions spread over the video's seconds `from` to `to`, each for its share of the characters said. */
export function timeSaidLines(lines: readonly string[], from: number, to: number, most: number = SAID_LINES_HARD_MAX): SaidLine[] {
  const kept = lines.slice(0, most);
  const total = kept.reduce((sum, line) => sum + spoken(line), 0);
  const span = Math.max(0, to - from);
  const out: SaidLine[] = [];
  let done = 0;
  for (const text of kept) {
    const at = roundToMs(from + (span * done) / total);
    done += spoken(text);
    const end = roundToMs(from + (span * done) / total);
    out.push({ at, dur: Math.max(0.001, roundToMs(end - at)), text: text.slice(0, MAX_CLIP_CAPTION_CHARS) });
  }
  return out;
}

/** The module line holding a clip's captions, ending in a line break. */
export function saidLineCode(lines: readonly SaidLine[]): string {
  const plain = lines.map(({ at, dur, text }) => ({ at, dur, text }));
  const safe = JSON.stringify(plain).replace(/[<\u2028\u2029]/g, escapeUnit);
  return 'const SAID = ' + safe + ';\n';
}

const escapeUnit = (unit: string): string => '\\u' + unit.charCodeAt(0).toString(16).padStart(4, '0');

function jsonValue(json: string): { ok: true; value: unknown } | { ok: false } {
  try {
    return { ok: true, value: JSON.parse(json) };
  } catch {
    return { ok: false };
  }
}

/** The captions a SAID line holds, or `null` when it is not a list of plain captions. */
export function parseSaidJson(json: string): SaidLine[] | null {
  const read = jsonValue(json);
  const list: unknown = read.ok ? read.value : null;
  if (!Array.isArray(list) || list.length > SAID_LINES_HARD_MAX) return null;
  const lines: SaidLine[] = [];
  for (const item of list as unknown[]) {
    if (item === null || typeof item !== 'object' || Array.isArray(item)) return null;
    const { at, dur, text } = item as Record<string, unknown>;
    if (typeof at !== 'number' || typeof dur !== 'number' || typeof text !== 'string') return null;
    if (!Number.isFinite(at) || !Number.isFinite(dur) || at < 0 || dur <= 0 || text.trim() === '') return null;
    lines.push({ at, dur, text });
  }
  return lines;
}

const SAID_LINE = /^const SAID = (\[[^\n]*\]);[ \t]*(?:\/\/[^\n]*)?\r?\n/m;

/** The module's SAID line: its captions and where the line sits; `null` when there is none that reads. */
export function readSaidLine(text: string): { lines: SaidLine[]; start: number; end: number } | null {
  const match = SAID_LINE.exec(text);
  if (match === null) return null;
  const lines = parseSaidJson(match[1]!);
  return lines === null ? null : { lines, start: match.index, end: match.index + match[0].length };
}
