import { occurrences } from '@openartifactsai/editor-kit';

export type SpaceMode = 'normal' | 'pre-line' | 'pre';

export function spaceMode(value?: string, inherited: SpaceMode = 'normal'): SpaceMode {
  switch (value?.toLowerCase()) {
    case 'normal': case 'nowrap': case 'initial': return 'normal';
    case 'pre-line': return 'pre-line';
    case 'pre': case 'pre-wrap': case 'break-spaces': return 'pre';
    default: return inherited;
  }
}

/** Replace each nonbreaking, figure or narrow nonbreaking space in place.
 * Indentation and line endings in preformatted text keep their offsets. */
function plainSpaces(text: string): string {
  for (const space of ['\u00a0', '\u2007', '\u202f']) text = text.replaceAll(space, ' ');
  return text;
}

/** A piece of display text and its position in the object that supplied it. */
export interface WordSpan<T> {
  owner: T;
  from: number;
  to: number;
}

interface Piece<T> extends WordSpan<T> {
  at: number;
  end: number;
}

/**
 * A visible line can come from several text nodes, a note with emphasis,
 * or a text field. Keep source offsets even when a single displayed space
 * came from several characters. Offsets are UTF-16 throughout, as in Range.
 */
export class WordLine<T> {
  text = '';
  private readonly pieces: Piece<T>[] = [];

  private collapses = false;

  needle(query: string, collapsed = searchText(query)): string {
    return this.collapses ? collapsed : plainSpaces(query.trim());
  }

  append(value: string, owner: T, offset = 0, mode: SpaceMode = 'normal'): void {
    if (!value) return;
    if (mode === 'pre') {
      const at = this.text.length;
      this.text += plainSpaces(value);
      this.pieces.push({ at, end: this.text.length, owner, from: offset, to: offset + value.length });
      return;
    }
    const chunks = mode === 'pre-line' ? /[^\S\r\n]+|[\r\n]+|\S+/g : /\s+|\S+/g;
    for (const match of value.matchAll(chunks)) {
      const raw = match[0];
      const gap = /^\s/.test(raw) && !(mode === 'pre-line' && /^[\r\n]/.test(raw));
      if (gap && (!this.text || this.text.endsWith(' ') || this.text.endsWith('\n'))) continue;
      this.collapses = true;
      const at = this.text.length;
      this.text += gap ? ' ' : raw;
      const from = offset + match.index;
      // A visible gap maps to its first source character. An edit that
      // continues into the next element leaves trailing indentation here.
      const trailing = gap && match.index + raw.length === value.length;
      this.pieces.push({ at, end: this.text.length, owner, from, to: from + (trailing ? 1 : raw.length) });
    }
  }

  /** Merge adjacent pieces of the same source, stopping at each change of ownership. */
  spans(start: number, length: number): WordSpan<T>[] {
    let lo = 0, hi = this.pieces.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (this.pieces[mid]!.end <= start) lo = mid + 1;
      else hi = mid;
    }
    const end = start + length, out: WordSpan<T>[] = [];
    for (let i = lo; i < this.pieces.length; i++) {
      const p = this.pieces[i]!;
      if (p.at >= end) break;
      const from = p.from + Math.max(0, start - p.at);
      const to = p.to - Math.max(0, p.end - end);
      const previous = out.at(-1);
      if (previous && previous.owner === p.owner && previous.to === from) previous.to = to;
      else out.push({ owner: p.owner, from, to });
    }
    return out;
  }
}

export const searchText = (query: string): string => query.trim().replace(/\s+/g, ' ');

/** Formatting does not split a phrase, but separate paragraphs and table cells do. */
const inline = new Set('a abbr b bdi bdo cite code data del dfn em font i ins kbd label mark q s samp small span strike strong sub sup time tspan textpath u var wbr'.split(' '));
export const continuesLine = (tag: string): boolean => inline.has(tag);

// Folding must preserve UTF-16 offsets. Normalize width and accents only
// when a single character remains. Keep kana voicing marks intact.
function searchLetter(char: string): string {
  const halfWidth = char.normalize('NFKC');
  const code = halfWidth.charCodeAt(0);
  if (halfWidth.length === 1 && code >= 0x30a1 && code <= 0x30f6) return String.fromCharCode(code - 96);
  if (!/[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\uff01-\uff5e]/u.test(char)) return char;
  const base = halfWidth.normalize('NFD').replace(/\p{Nonspacing_Mark}/gu, '');
  return base.length === char.length ? base : char;
}

function comparable(text: string, relaxed: boolean): string {
  const quotes = text.replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"');
  return relaxed ? quotes.replace(/[^\x00-\x7f](?![\uff9e\uff9f])/gu, searchLetter) : quotes;
}

export function wordPositions(text: string, needle: string, matchCase: boolean, relaxed = false, limit = Infinity): number[] {
  if (matchCase) return occurrences(text, needle, true, limit);
  return occurrences(comparable(text, relaxed), comparable(needle, relaxed), false, limit);
}

export interface Substitution {
  from: number;
  to: number;
  put: string;
}

/** Apply a batch against a single original string. A shared field may occur more than once. */
export function substitute(before: string, changes: readonly Substitution[]): string | null {
  const parts: string[] = [];
  let read = 0, previous: Substitution | undefined;
  for (const c of [...changes].sort((a, b) => a.from - b.from)) {
    if (previous && previous.from === c.from && previous.to === c.to && previous.put === c.put) continue;
    if (c.from < read || c.to > before.length) return null;
    parts.push(before.slice(read, c.from), c.put);
    read = c.to;
    previous = c;
  }
  parts.push(before.slice(read));
  return parts.join('');
}
