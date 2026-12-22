import { MAX_CAPTION_FIELD_LENGTH, MIN_CAPTION_SECONDS, sortedCaptions } from './captions.ts';
import { SAID_LINES_HARD_MAX, SAID_TEXT_MAX, cleanSaidText, splitSaidText, timeSaidLines, type SaidLine } from './said.ts';

/** The largest caption file read. */
export const MAX_CAPTION_FILE_BYTES = 1024 * 1024;

/**
 * Older caption files are often in the code page of their language: what to try after UTF-8, by language tag (its
 * first two parts, then its first).
 */
const LEGACY_BY_LANGUAGE: Readonly<Record<string, string>> = {
  ...Object.fromEntries(['bs', 'cs', 'hr', 'hu', 'pl', 'ro', 'sk', 'sl', 'sq'].map((tag) => [tag, 'windows-1250'])),
  ...Object.fromEntries(['ba', 'be', 'bg', 'kk', 'ky', 'mk', 'mn', 'ru', 'sah', 'tg', 'tt', 'uk'].map((tag) => [tag, 'windows-1251'])),
  el: 'windows-1253',
  ...Object.fromEntries(['az', 'ku', 'tr'].map((tag) => [tag, 'windows-1254'])),
  he: 'windows-1255',
  ...Object.fromEntries(['ar', 'fa', 'ur'].map((tag) => [tag, 'windows-1256'])),
  ...Object.fromEntries(['et', 'lt', 'lv'].map((tag) => [tag, 'windows-1257'])),
  vi: 'windows-1258',
  th: 'windows-874',
  ja: 'shift_jis',
  ko: 'euc-kr',
  zh: 'gb18030',
  ...Object.fromEntries(['zh-hant', 'zh-tw', 'zh-hk', 'zh-mo'].map((tag) => [tag, 'big5'])),
};

/** Encodings of two bytes or more a character: Western text read in one turns into a scatter of ideographs. */
const WIDE = new Set(['shift_jis', 'euc-kr', 'gb18030', 'big5']);

/** The older encoding to try for a page in `language`, or `null`. */
export function legacyCaptionEncoding(language: string | undefined): string | null {
  const parts = (language ?? '').toLowerCase().replaceAll('_', '-').split('-');
  return LEGACY_BY_LANGUAGE[parts.slice(0, 2).join('-')] ?? LEGACY_BY_LANGUAGE[parts[0] ?? ''] ?? null;
}

const IDEOGRAPHIC = /[\p{Script=Han}\p{Script=Hangul}\p{Script=Hiragana}\p{Script=Katakana}\uff61-\uff9f]+/gu;
const LATIN_LETTER = /[A-Za-z]/;

/**
 * Whether text read in a wide encoding looks like Western text read wrong: most of its ideographs come one or two at a
 * time, wedged against Latin letters.
 */
export function looksMisread(text: string): boolean {
  let all = 0;
  let wedged = 0;
  for (const run of text.matchAll(IDEOGRAPHIC)) {
    const length = [...run[0]].length;
    all += length;
    const start = run.index;
    const before = text[start - 1] ?? '';
    const after = text[start + run[0].length] ?? '';
    if (length <= 2 && (LATIN_LETTER.test(before) || LATIN_LETTER.test(after))) wedged += length;
  }
  return all > 0 && wedged * 2 > all;
}

function strictly(encoding: string, bytes: Uint8Array): string | null {
  try {
    return new TextDecoder(encoding, { fatal: true, ignoreBOM: false }).decode(bytes);
  } catch {
    return null;
  }
}

/**
 * A caption file's text: UTF-16 or UTF-8 by its byte-order mark, else UTF-8, else the older encoding of the page's
 * language (`languages`, the person's preferred first) when it reads cleanly, else Windows-1252.
 */
export function decodeCaptionFile(bytes: Uint8Array, languages: readonly string[] = []): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes.subarray(2));
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes.subarray(2));
  const utf8 = strictly('utf-8', bytes);
  if (utf8 !== null) return utf8;
  const legacy = legacyCaptionEncoding(languages[0]);
  if (legacy !== null) {
    const text = strictly(legacy, bytes);
    if (text !== null && !(WIDE.has(legacy) && looksMisread(text))) return text;
  }
  return new TextDecoder('windows-1252').decode(bytes);
}

const NAMED: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', lrm: '', rlm: '' };

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,8});/gi, (whole, name: string) => {
    if (name[0] === '#') {
      const code = name[1] === 'x' || name[1] === 'X' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    }
    return NAMED[name.toLowerCase()] ?? whole;
  });
}

const TIME = String.raw`(?:(\d{1,3}):)?(\d{1,2}):(\d{2})[.,](\d{1,3})`;
const TIMING = new RegExp(`^\\s*${TIME}\\s*-->\\s*${TIME}`);

const seconds = (hours: string | undefined, minutes: string, secs: string, fraction: string): number =>
  Number(hours ?? 0) * 3600 + Number(minutes) * 60 + Number(secs) + Number(fraction.padEnd(3, '0')) / 1000;

/** One cue's words, its markup gone and a speaker kept as `Name: `. */
function cueWords(body: readonly string[]): { words: string; voice: string } {
  const joined = body.join(' ');
  const voice = /<v(?:\.[^\s<>]{0,50})?\s+([^<>]{1,60})>/.exec(joined)?.[1]?.trim() ?? '';
  const words = decodeEntities(joined.replace(/<[^>]*>/g, '').replace(/\{\\[^}]*\}/g, ''));
  return { words: cleanSaidText(words), voice: cleanSaidText(decodeEntities(voice)) };
}

/** A cue: from and to in the file's seconds, and its words. */
export interface CaptionCueRead {
  from: number;
  to: number;
  text: string;
}

/** The cues of an SRT or WebVTT file, in order, merged where closer than a caption's least length; `[]` when none read. */
export function parseCaptionFile(text: string): CaptionCueRead[] {
  const lines = text.replace(/^﻿/, '').split(/\r\n|\r|\n/);
  const cues: CaptionCueRead[] = [];
  let speaker = '';
  for (let index = 0; index < lines.length; index++) {
    const timing = TIMING.exec(lines[index]!);
    if (timing === null) continue;
    const from = seconds(timing[1], timing[2]!, timing[3]!, timing[4]!);
    const to = seconds(timing[5], timing[6]!, timing[7]!, timing[8]!);
    const body: string[] = [];
    while (index + 1 < lines.length && lines[index + 1]!.trim() !== '' && !TIMING.test(lines[index + 1]!)) body.push(lines[++index]!);
    const { words, voice } = cueWords(body);
    if (words === '' || !(to > from)) continue;
    const said = voice !== '' && voice !== speaker ? `${voice}: ${words}` : words;
    if (voice !== '') speaker = voice;
    const last = cues.at(-1);
    if (last !== undefined && from - last.from < MIN_CAPTION_SECONDS && `${last.text} ${said}`.length <= SAID_TEXT_MAX) {
      last.text = `${last.text} ${said}`;
      last.to = Math.max(last.to, to);
    } else cues.push({ from, to, text: said });
  }
  return cues;
}

/**
 * The file's captions said within the video's seconds `from` to `to`, timed in the video's own seconds and cut at
 * `to`; a cue too long for one caption spread over several. `left`: how many of those did not fit.
 */
export function clipTimedCaptions(cues: readonly CaptionCueRead[], from: number, to: number): { lines: SaidLine[]; left: number } {
  const inside = cues.filter((cue) => cue.to > from && cue.from < to);
  const lines: SaidLine[] = [];
  for (const cue of inside) {
    const start = Math.max(from, cue.from);
    const end = Math.min(to, cue.to);
    if (end - start <= 0) continue;
    const parts = cue.text.length <= MAX_CAPTION_FIELD_LENGTH ? [cue.text] : splitSaidText(cue.text);
    lines.push(...timeSaidLines(parts, start, end));
  }
  const kept = sortedCaptions(lines).slice(0, SAID_LINES_HARD_MAX);
  return { lines: kept, left: inside.length > 0 ? Math.max(0, lines.length - kept.length) : 0 };
}

/** {@link clipTimedCaptions} for a part `from`–`to` stored on its own: timed in the part's seconds, from 0. */
export function partTimedCaptions(cues: readonly CaptionCueRead[], from: number, to: number): { lines: SaidLine[]; left: number } {
  const { lines, left } = clipTimedCaptions(cues, from, to);
  return { lines: lines.map((line) => ({ ...line, at: Math.round((line.at - from) * 1000) / 1000 })), left };
}
