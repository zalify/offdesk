/**
 * The words a person retyped, as a reading of the film sees them: a reading made under one record of retyped lines
 * still holds once the lines change, each line it read put as the film now shows it. Descriptions written before a
 * line was retyped show it retyped too, wherever its words stand whole.
 */

import { decodeHtmlEntities, type RetypedLine } from '../records/retyped.ts';
import { readScriptText } from './escapes.ts';

const NOTHING_RETYPED: ReadonlyMap<string, string> = new Map();
// A letter, mark or number: any character that is not punctuation, a symbol, a separator or a control.
const NOT_IN_WORDS = /[\p{P}\p{S}\p{Z}\p{C}]/u;
const inWord = (char: string): boolean => char !== '' && !NOT_IN_WORDS.test(char);

const spaced = (text: string): string => text.replace(/\s+/g, ' ').trim();

/** The words a line's `was` shows on screen: its code escapes and its entities read. */
export function shownOriginal(was: string): string {
  const read = readScriptText(was) ?? was;
  return spaced(decodeHtmlEntities(read) ?? read);
}

/**
 * Words shown under the lines `before` (`null`: none retyped) and the words shown now under `after`, for each line
 * of `after` whose words differ.
 */
export function retypedSince(before: readonly RetypedLine[] | null, after: readonly RetypedLine[]): ReadonlyMap<string, string> {
  if (before === after) return NOTHING_RETYPED;
  const earlier = new Map((before ?? []).map((line) => [line.was, spaced(line.v)]));
  const changes = new Map<string, string>();
  for (const line of after) {
    const then = earlier.get(line.was) ?? shownOriginal(line.was);
    const now = spaced(line.v);
    if (then !== '' && then !== now) changes.set(then, now);
  }
  return changes.size === 0 ? NOTHING_RETYPED : changes;
}

/** A line read: as now shown when the whole of it was retyped since. */
export const lineAsRetyped = (line: string, changes: ReadonlyMap<string, string>): string => changes.get(spaced(line)) ?? line;

const standsAlone = (text: string, from: number, to: number): boolean =>
  !inWord(text.charAt(from - 1)) && !inWord(text.charAt(to));

/** `text` with each retyped line's words put as now shown where they stand whole, the longest first. */
export function wordsAsRetyped(text: string, changes: ReadonlyMap<string, string>): string {
  if (changes.size === 0 || text === '') return text;
  const longestFirst = [...changes.keys()].sort((a, b) => b.length - a.length);
  const pieces: string[] = [];
  let at = 0;
  let kept = 0;
  while (at < text.length) {
    const found = longestFirst.find((words) => text.startsWith(words, at) && standsAlone(text, at, at + words.length));
    if (found === undefined) {
      at += 1;
      continue;
    }
    pieces.push(text.slice(kept, at), changes.get(found) ?? found);
    at += found.length;
    kept = at;
  }
  pieces.push(text.slice(kept));
  return pieces.join('');
}
