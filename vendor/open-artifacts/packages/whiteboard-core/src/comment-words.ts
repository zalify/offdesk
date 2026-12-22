/**
 * Comments on words or a table cell: what the person picked while typing
 * in an item (a stretch of its words, or the cell the caret is in), checked
 * against the board as it is now, and how a comment and the view context
 * name it. Pure.
 *
 * The pick is kept as the item's letters with spacing taken out and where
 * the stretch starts and ends among them, so it can be found again in the
 * item's shown text (formatting marks dropped), whatever the editor's DOM
 * did with spaces and line breaks.
 */

import { normalizeCommentLabelText, quoteCommentLabelText } from './comment-anchors.ts';
import { sanitizeShortLabel } from './links.ts';
import type { BoardElement, ElementId } from './schema.ts';
import { elementPlainText } from './schema.ts';
import { hasTableCell, tableCellValue, tableColumnIds, tableRowIds } from './table.ts';
import { lineSpanText, textLinesWithSpans, textProfileForElement } from './text/markup.ts';

/** A table cell by its row and column ids. */
export interface CommentCell {
  row: string;
  col: string;
}

/** What was picked while typing: a stretch of an item's letters, or (with no letters) a table cell. */
export interface WordPick {
  id: ElementId;
  cell?: CommentCell;
  /** The item's (or cell's) letters, spacing taken out; empty for a bare cell. */
  letters: string;
  /** Where the stretch starts and ends among `letters`. */
  from: number;
  to: number;
}

/** A pick found on the board: the words and where they start in the shown text, and/or the cell. */
export interface PickedWords {
  id: ElementId;
  cell?: CommentCell;
  words?: string;
  /** Where `words` starts in the item's shown text (lines joined with `\n`). */
  at?: number;
}

/** Most characters of the words the view context carries. */
export const PICKED_WORDS_CONTEXT_CHARS = 60;

const SPACING = /[\s\u200b]/;

/** `text` with spacing (and zero-width spaces) taken out. */
export function lettersOf(text: string): string {
  return text.split(SPACING).join('');
}

/**
 * The pick for a stretch of an editor's text: `before` is the text ahead of
 * it, `chosen` the stretch, `whole` the field's text. A stretch that is
 * empty or the whole text picks only the cell (when in one), else nothing.
 */
export function wordPickOf(id: ElementId, cell: CommentCell | undefined, whole: string, before: string, chosen: string): WordPick | undefined {
  const letters = lettersOf(whole);
  const from = lettersOf(before).length;
  const length = lettersOf(chosen).length;
  if (length > 0 && length < letters.length) return { id, ...(cell ? { cell } : {}), letters, from, to: from + length };
  return cell ? { id, cell, letters: '', from: 0, to: 0 } : undefined;
}

/** The text an item (or one of its cells) shows, formatting marks dropped, lines joined with `\n`. */
function shownText(element: BoardElement, cell: CommentCell | undefined): string {
  const source = element.type === 'table' && cell ? tableCellValue(element, cell.row, cell.col) : elementPlainText(element);
  return textLinesWithSpans(source, textProfileForElement(element))
    .map((line) => lineSpanText(line))
    .join('\n');
}

/**
 * The pick as it stands on the board, given what is selected: only while
 * that one item is the selection (and its cell is still there). Words that
 * no longer match leave just the cell, when there is one.
 */
export function resolveWordPick(pick: WordPick | undefined, selected: readonly BoardElement[]): PickedWords | undefined {
  if (pick === undefined || selected.length !== 1) return undefined;
  const element = selected[0]!;
  if (element.id !== pick.id) return undefined;
  if (pick.cell && !(element.type === 'table' && hasTableCell(element, pick.cell.row, pick.cell.col))) return undefined;
  const bare: PickedWords | undefined = pick.cell ? { id: pick.id, cell: pick.cell } : undefined;
  const text = shownText(element, pick.cell);
  if (pick.to === 0 || lettersOf(text) !== pick.letters) return bare;
  // Offsets count UTF-16 units, as the editor's ranges do.
  const kept: number[] = [];
  for (let index = 0; index < text.length; index++) if (!SPACING.test(text.charAt(index))) kept.push(index);
  const start = kept[pick.from];
  const end = kept[pick.to - 1];
  if (start === undefined || end === undefined) return bare;
  return { id: pick.id, ...(pick.cell ? { cell: pick.cell } : {}), words: text.slice(start, end + 1), at: start };
}

/** The label of a comment on the pick: the words in quotes, `Table, row R, column C`, else `fallback`. */
export function pickedWordsLabel(picked: PickedWords, element: BoardElement, fallback: string): string {
  if (picked.words !== undefined) return '\u201c' + normalizeCommentLabelText(picked.words) + '\u201d';
  if (picked.cell && element.type === 'table') {
    const row = tableRowIds(element).indexOf(picked.cell.row) + 1;
    const col = tableColumnIds(element).indexOf(picked.cell.col) + 1;
    return 'Table, row ' + String(row) + ', column ' + String(col);
  }
  return fallback;
}

/** A cell as `row/col`, each part URI-encoded. */
export function commentCellPath(cell: CommentCell): string {
  return encodeURIComponent(cell.row) + '/' + encodeURIComponent(cell.col);
}

/** Words for a short line: one line, invisible marks dropped, a long run cut to its start and end around ` … `. */
export function shortPickedWords(words: string): string {
  const chars = [...sanitizeShortLabel(words.replace(/[\u200c\u200d\ufe00-\ufe0f]/g, ''), Number.MAX_SAFE_INTEGER)];
  if (chars.length <= PICKED_WORDS_CONTEXT_CHARS) return chars.join('');
  const keep = Math.floor((PICKED_WORDS_CONTEXT_CHARS - 3) / 2);
  return chars.slice(0, keep).join('').trimEnd() + ' \u2026 ' + chars.slice(chars.length - keep).join('').trimStart();
}

/** What the agent reads about the pick with a comment: `cell: r/c; words: "…" at N`. */
export function pickedWordsDetail(picked: PickedWords): string {
  const parts: string[] = [];
  if (picked.cell) parts.push('cell: ' + commentCellPath(picked.cell));
  if (picked.words !== undefined) parts.push('words:' + quoteCommentLabelText(shortPickedWords(picked.words)) + ' at ' + String(picked.at ?? 0));
  return parts.join('; ');
}

/** The pick's fields in the view context. */
export function pickedWordsContext(picked: PickedWords): { cell?: string; words?: { text: string }; wordsAt?: number } {
  return {
    ...(picked.cell ? { cell: commentCellPath(picked.cell) } : {}),
    ...(picked.words !== undefined ? { words: { text: shortPickedWords(picked.words) }, wordsAt: picked.at ?? 0 } : {}),
  };
}
