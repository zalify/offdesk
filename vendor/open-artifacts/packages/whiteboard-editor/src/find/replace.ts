/** Search visible characters only. Keep delimiters and link targets out of the edit. */
import {
  MAX_ALT_CHARS, MAX_TEXT_CHARS, TABLE_LIMITS, imageAltText, isElementLocked,
  pinColumnWidths, sanitizeAltText, setTableCells, tableCellValue, tableColumnIds,
  tableContentBytes, tableRowIds, textProfileForElement,
  type BoardElement, type InlineToken, type TableCellEdit, type TextProfile,
} from '@openartifactsai/whiteboard-core';
import { mapBlockTokens, storedText } from '../elements/mark-across.ts';
import { editorBlocks } from '../elements/rich-text.ts';
import { collapseFindSpaces, findOffsets } from './find-text.ts';

export interface SearchHit {
  snapshot: BoardElement;
  count: number;
}
export interface TextChange {
  before: BoardElement;
  after: BoardElement;
  count: number;
}

interface Span {
  from: number;
  to: number;
}

/** A run of spaces in the view may represent several stored characters. */
function spans(text: string, needle: string, matchCase: boolean, take: () => boolean): Span[] {
  const starts: number[] = [];
  let flat = '';
  for (let index = 0; index < text.length; index++) {
    const char = collapseFindSpaces(text[index]!);
    if (char === ' ' && flat.endsWith(' ')) continue;
    starts.push(index);
    flat += char;
  }
  starts.push(text.length);
  return findOffsets(flat, needle, matchCase).filter(take).map((at) => ({ from: starts[at]!, to: starts[at + needle.length]! }));
}

/** Walk left to right, inserting once with the marks of the first character of a hit. */
function spliceLine(tokens: InlineToken[], cuts: Span[], insertion: string): InlineToken[] {
  if (!cuts.length) return tokens;
  const result: InlineToken[] = [];
  let index = 0;
  let base = 0;
  for (const token of tokens) {
    const end = base + token.text.length;
    let cursor = base;
    let text = '';
    while (index < cuts.length && cuts[index]!.from < end) {
      const cut = cuts[index]!;
      if (cut.from >= base) text += token.text.slice(cursor - base, cut.from - base) + insertion;
      cursor = Math.min(cut.to, end);
      if (cut.to > end) break;
      index++;
    }
    text += token.text.slice(cursor - base);
    if (text) result.push({ ...token, text });
    base = end;
  }
  return result;
}

export function planReplacement(hit: SearchHit, selected: ReadonlySet<number>, query: string, insertion: string, matchCase: boolean): TextChange | undefined {
  const before = hit.snapshot;
  const needle = collapseFindSpaces(query);
  if (!needle || !selected.size || isElementLocked(before) || insertion.length > MAX_TEXT_CHARS) return;
  let seen = 0;
  const choose = (text: string): Span[] => spans(text, needle, matchCase, () => selected.has(seen++));
  let count = 0;
  const plain = (text: string): string => {
    const cuts = choose(text);
    count += cuts.length;
    return spliceLine([{ kind: 'text', text }], cuts, insertion)[0]?.text ?? '';
  };
  const rich = (source: string, profile: TextProfile): string => {
    let matches = 0;
    let added = 0;
    const next = mapBlockTokens(editorBlocks(source, profile), (tokens) => {
      const cuts = choose(tokens.map((t) => t.text).join(''));
      matches += cuts.length;
      added += cuts.length * insertion.length;
      return added > profile.cap * 2 ? tokens : spliceLine(tokens, cuts, insertion);
    });
    if (matches === 0 || added > profile.cap * 2) return source;
    const stored = storedText(next, profile);
    if ([...stored].length > profile.cap || stored === source) return source;
    count += matches;
    return stored;
  };
  const profile = textProfileForElement(before);
  let after: BoardElement;
  if (before.type === 'image') {
    // The screen's own words are searchable, but belong to the screen editor.
    for (const word of before.sketchWords ?? []) choose(word.text);
    const value = plain(imageAltText(before));
    const alt = sanitizeAltText(value);
    if (value.length > MAX_ALT_CHARS || alt === (before.alt ?? '')) return;
    const { alt: _, ...image } = before;
    after = alt ? { ...image, alt } : image;
  } else if (!profile) return;
  else if (before.type === 'arrow') {
    const label = plain(collapseFindSpaces(before.label ?? '').trim()).trim();
    if (label === (before.label ?? '') || label.length > profile.cap) return;
    const { label: _, ...arrow } = before;
    after = label ? { ...arrow, label } : arrow;
  } else if (before.type === 'table') {
    const cells: TableCellEdit[] = [];
    const columns = tableColumnIds(before);
    for (const row of tableRowIds(before)) {
      for (const col of columns) {
        const raw = tableCellValue(before, row, col);
        const value = rich(raw, profile);
        if (raw !== value) cells.push([row, col, value]);
      }
    }
    if (!cells.length) return;
    const table = setTableCells(pinColumnWidths(before), cells);
    if (tableContentBytes(table) > TABLE_LIMITS.bytes) return;
    after = table;
  } else if (before.type === 'note' || before.type === 'text' || before.type === 'shape' || before.type === 'container') {
    const text = rich(before.text, profile);
    if (before.type === 'text' && !text.trim()) return;
    after = { ...before, text };
  } else return;
  if (seen !== hit.count || count === 0) return;
  return { before, after, count };
}

/** Do not restore a position, a crop, or a collaborator's newer text on undo. */
export function mergeReplacement(item: BoardElement, change: TextChange, undo: boolean): BoardElement {
  const from = undo ? change.after : change.before;
  const to = undo ? change.before : change.after;
  if (item.id !== from.id || item.type !== from.type || item.type !== to.type || isElementLocked(item)) return item;
  if (item.type === 'table' && from.type === 'table' && to.type === 'table') {
    if (JSON.stringify(item.rows) !== JSON.stringify(from.rows) || JSON.stringify(item.cols) !== JSON.stringify(from.cols)) return item;
    return { ...item, rows: to.rows, cols: to.cols };
  }
  if (item.type === 'image' && from.type === 'image' && to.type === 'image') {
    if (from.alt !== item.alt || from.src !== item.src || from.sketch !== item.sketch) return item;
    const { alt: _, ...image } = item;
    return to.alt ? { ...image, alt: to.alt } : image;
  }
  if (item.type === 'arrow' && from.type === 'arrow' && to.type === 'arrow') {
    if (from.label !== item.label) return item;
    const { label: _, ...arrow } = item;
    return to.label ? { ...arrow, label: to.label } : arrow;
  }
  if ('text' in item && 'text' in from && 'text' in to && item.text === from.text) return { ...item, text: to.text };
  return item;
}
