/**
 * Merge cells over rows that are still suggested additions: those rows can't go into a merged cell, so they move down
 * to just below the merged block, still suggestions, and the rows around them merge.
 */

import type { Node as PMNode } from 'prosemirror-model';
import { EditorState, type Transaction } from 'prosemirror-state';
import { CellSelection, TableMap, mergeCells } from 'prosemirror-tables';

export const ROW_MOVED_BELOW = 'A suggested row was moved below the merged cell; it is still a suggestion.';
export const ROWS_MOVED_BELOW = 'Suggested rows were moved below the merged cell; they are still suggestions.';

const suggestedRow = (row: PMNode) => row.attrs.suggestOp === 'ins' && typeof row.attrs.suggestId === 'string' && !!row.attrs.suggestId;

/** Whether a cell spans the line between row `at - 1` and row `at` in columns `left` to `right`. */
function crossed(map: TableMap, at: number, left: number, right: number): boolean {
  if (at <= 0 || at >= map.height) return false;
  for (let col = left; col < right; col++) if (map.map[at * map.width + col] === map.map[(at - 1) * map.width + col]) return true;
  return false;
}

/** The merge, with suggested rows inside it moved below; null when the selection holds none (a plain merge does). */
export function mergeAroundSuggested(state: EditorState): { tr: Transaction; said: string | null } | null {
  const selection = state.selection;
  if (!(selection instanceof CellSelection)) return null;
  const tableStart = selection.$anchorCell.start(-1);
  const table = state.doc.nodeAt(tableStart - 1);
  if (!table || table.type.name !== 'table' || suggestedRow(table)) return null;
  const map = TableMap.get(table);
  const rect = map.rectBetween(selection.$anchorCell.pos - tableStart, selection.$headCell.pos - tableStart);
  const rows: PMNode[] = [];
  table.forEach(row => void rows.push(row));
  // Suggested rows at the edges stay out of the merge; those in between move below it.
  let top = rect.top;
  let bottom = rect.bottom;
  while (top < bottom && suggestedRow(rows[top]!)) top++;
  while (bottom > top && suggestedRow(rows[bottom - 1]!)) bottom--;
  const inside: number[] = [];
  for (let at = top; at < bottom; at++) if (suggestedRow(rows[at]!)) inside.push(at);
  if (top === bottom || (top === rect.top && bottom === rect.bottom && !inside.length)) return null;
  if (crossed(map, top, rect.left, rect.right) || crossed(map, bottom, rect.left, rect.right)) return null;
  // A moved row has no cell reaching into it from above or below.
  for (const at of inside) if (crossed(map, at, 0, map.width) || crossed(map, at + 1, 0, map.width)) return null;
  // The rows go below the merged block, past any cell that reaches down across its foot.
  let foot = bottom;
  while (foot < map.height && crossed(map, foot, 0, map.width)) {
    if (suggestedRow(rows[foot]!)) return null;
    foot++;
  }

  const tr = state.tr;
  const kept = rows.filter((_, at) => !inside.includes(at));
  const order = [...kept.slice(0, foot - inside.length), ...inside.map(at => rows[at]!), ...kept.slice(foot - inside.length)];
  tr.replaceWith(tableStart, tableStart + table.content.size, order);
  // The block to merge: the same columns, the rows that stayed.
  const after = tr.doc.nodeAt(tableStart - 1)!;
  const nextMap = TableMap.get(after);
  const last = bottom - inside.length - 1;
  const from = tableStart + nextMap.map[top * nextMap.width + rect.left]!;
  const to = tableStart + nextMap.map[last * nextMap.width + rect.right - 1]!;
  let merged: Transaction | null = null;
  const between = EditorState.create({ doc: tr.doc, selection: CellSelection.create(tr.doc, from, to) });
  if (!mergeCells(between, made => (merged = made))) return null;
  for (const step of (merged as Transaction | null)!.steps) tr.step(step);
  return { tr, said: inside.length ? (inside.length > 1 ? ROWS_MOVED_BELOW : ROW_MOVED_BELOW) : null };
}
