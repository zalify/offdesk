import { uiText } from '../i18n/labels.ts';
/**
 * Find in the film: the words it shows and says, each with when it is on (as played) and, where it was read, its box
 * on the picture; the matches of a query in reading order; and where the playhead goes for a match. Pure.
 */

/** A run of the film's words. */
export interface FilmWords {
  text: string;
  title?: string;
  locked?: boolean;
  from: number;
  to: number;
  /** Film pixels: x, y, width, height; absent where its place is not known. */
  box?: readonly [number, number, number, number] | null;
  /** Said rather than shown (a voiceover line, a caption): its words are spread over its time. */
  heard?: boolean;
}

export interface FilmMatch {
  key: string;
  words: FilmWords;
  start: number;
  length: number;
}

export const MAX_QUERY_CHARS = 200;
/** A playhead this far inside a run of words already shows them. */
export const WORDS_EDGE_S = 0.15;

/** Spaces find treats as one: the plain ones and the no-break, figure and narrow no-break spaces. */
const SPACES = ' \t\n\r\f\u00a0\u2007\u202f';
const SPACE_RUN = new RegExp(`[${SPACES}]+`, 'g');
const ALIKE: Record<string, string> = { '\u00a0': ' ', '\u2007': ' ', '\u202f': ' ', \u03c2: '\u03c3', '\u2018': "'", '\u2019': "'", '\u201c': '"', '\u201d': '"' };
const KATAKANA = /[ァ-ヶ]/;

/** One character as find compares it: lower case, without accents, half width, katakana as hiragana. */
function foldChar(char: string): string {
  const alike = ALIKE[char];
  if (alike !== undefined) return alike;
  if (KATAKANA.test(char)) return String.fromCharCode(char.charCodeAt(0) - 0x60);
  const bare = char.normalize('NFKD').replace(/[̀-ͯ]/g, '');
  const one = [...bare].length === 1 && bare !== ' ' ? bare : char;
  const lower = one.toLowerCase();
  return lower.length === one.length ? lower : one;
}

/** The text as find compares it, as long as the text so offsets carry over. */
export function foldForFind(text: string): string {
  let out = '';
  for (const char of text) {
    const folded = foldChar(char);
    out += folded.length === char.length ? folded : char;
  }
  return out;
}

/** Whitespace runs as one space. */
export const oneLine = (text: string): string => text.replace(/\s+/g, ' ');

/** Where `query` starts in `text`, compared folded, without overlaps. */
export function findOffsets(text: string, query: string, matchCase = false): number[] {
  const compare = matchCase ? (s: string) => s : foldForFind;
  const needle = compare(query.replace(SPACE_RUN, ' '));
  if (needle.trim() === '') return [];
  const hay = compare(text);
  const found: number[] = [];
  for (let at = hay.indexOf(needle); at >= 0; at = hay.indexOf(needle, at + needle.length)) found.push(at);
  return found;
}

/** Every match of `query` in the film's words, in the order they come. */
export function filmMatches(words: readonly FilmWords[], query: string, matchCase = false): FilmMatch[] {
  const asked = query.slice(0, MAX_QUERY_CHARS).replace(SPACE_RUN, ' ');
  if (asked.trim() === '') return [];
  const seen = new Map<string, number>();
  return [...words]
    .sort((a, b) => a.from - b.from)
    .flatMap((words) => {
      const count = seen.get(words.text) ?? 0;
      seen.set(words.text, count + 1);
      return findOffsets(words.text, asked, matchCase).map((start) => ({
        key: `${count}|${start}|${words.text}`,
        words,
        start,
        length: asked.length,
      }));
    });
}

const wellInside = (words: FilmWords, now: number): boolean => now >= words.from + WORDS_EDGE_S && now <= words.to - WORDS_EDGE_S;

/** Where the playhead goes to show a match; null: it already shows it. Said words go to the moment they are said. */
export function matchTime({ words, start, length }: FilmMatch, now: number): number | null {
  if (words.heard === true) return words.from + ((words.to - words.from) * (start + length / 2)) / Math.max(1, words.text.length);
  return wellInside(words, now) ? null : (words.from + words.to) / 2;
}

/** The first match still to come at `now` (or on now), else the first. */
export function firstMatchFrom(matches: readonly FilmMatch[], now: number): number {
  const index = matches.findIndex(({ words }) => words.to - WORDS_EDGE_S >= now);
  return index < 0 ? 0 : index;
}

/** The count the bar shows: "2/5". */
export const countShown = (current: number, total: number): string => `${current}/${total}`;

/** The count read out: "2 of 5", with the scene where there are scenes; "No matches". */
export function countSaid(current: number, total: number, place?: string): string {
  if (total === 0) return uiText('No matches');
  const count = `${current} of ${total}`;
  return place === undefined ? count : `${count}, ${place}`;
}
