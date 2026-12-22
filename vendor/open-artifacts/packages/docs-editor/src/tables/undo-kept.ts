/** Undo in Editing leaves new rows, columns and split cells in place when someone else may have written in them. */

import type { Node as PMNode } from 'prosemirror-model';
import type { EditorState, Transaction } from 'prosemirror-state';
import { Mapping } from 'prosemirror-transform';

export const UNDO_KEPT = {
  column: 'Your undo left the new table column in place, because it may hold someone else’s text. If it doesn’t, you can delete it.',
  columns: 'Your undo left the new table columns in place, because they may hold someone else’s text. You can delete any that don’t.',
  split: 'Your undo left the cell split, because the new cell may hold someone else’s text. If it doesn’t, you can merge the cells again.',
  splits: 'Your undo left the cells split, because the new cells may hold someone else’s text. You can merge any that don’t.',
  rows: 'Your undo left the new table cells in place, because they may hold someone else’s text. You can delete any new row or column that doesn’t.',
} as const;

const SPANS = ['colspan', 'rowspan', 'colwidth'] as const;

const bidOf = (node: PMNode): string | null => (typeof node.attrs.bid === 'string' && node.attrs.bid ? node.attrs.bid : null);

interface Part {
  node: PMNode;
  pos: number;
  bid: string;
  /** The row a cell sits in, by its id. */
  row: string | null;
  table: string | null;
}

/** Rows and cells by id, table by table. */
function partsOf(doc: PMNode): Map<string, Part> {
  const out = new Map<string, Part>();
  const add = (node: PMNode, pos: number, row: string | null, table: string | null) => {
    const bid = bidOf(node);
    if (bid) out.set(bid, { node, pos, bid, row, table });
  };
  const tableAt = (table: PMNode, start: number) => {
    const tableId = bidOf(table);
    let at = start + 1;
    for (const row of table.children) {
      add(row, at, null, tableId);
      let inRow = at + 1;
      for (const cell of row.children) {
        add(cell, inRow, bidOf(row), tableId);
        inRow += cell.nodeSize;
      }
      at += row.nodeSize;
    }
  };
  // Tables sit at the top or inside quotes, lists and other containers, never inside text.
  const within = (node: PMNode, start: number) => {
    let at = start;
    for (const child of node.children) {
      if (child.type.name === 'table') tableAt(child, at);
      else if (!child.isTextblock && !child.isLeaf) within(child, at + 1);
      at += child.nodeSize;
    }
  };
  within(doc, 0);
  return out;
}

/**
 * The step that puts back what an undo took out of tables when `othersIn` says another person may have written there,
 * and what to say; null when the undo took out nothing of that kind.
 */
export function keepOthersCells(steps: readonly Transaction[], before: PMNode, state: EditorState, othersIn: (bid: string) => boolean): { tr: Transaction; said: string } | null {
  // Only an undo: a redo takes out again what it takes out.
  if (!steps.some(tr => (tr.getMeta('history$') as { redo?: boolean } | undefined)?.redo === false)) return null;
  const was = partsOf(before);
  const now = partsOf(state.doc);
  const gone = [...was.values()].filter(part => !now.has(part.bid));
  if (!gone.length) return null;
  const goneRows = new Set(gone.filter(part => part.node.type.name === 'tableRow').map(part => part.bid));
  // A cell goes with its row: the row is the part to keep. In a table where any part may hold another person's words,
  // every part the undo took out stays, so the rows keep the same number of cells.
  // A table the undo took out whole goes whole.
  const tablesLeft = new Set([...now.values()].map(part => part.table));
  const tops = gone.filter(part => !(part.row && goneRows.has(part.row)) && tablesLeft.has(part.table));
  const tables = new Set(tops.filter(part => othersIn(part.bid)).map(part => part.table));
  const kept = tops.filter(part => tables.has(part.table));
  if (!kept.length) return null;

  const mapping = new Mapping();
  for (const step of steps) mapping.appendMapping(step.mapping);
  const tr = state.tr;
  for (const part of kept) tr.insert(tr.mapping.map(mapping.map(part.pos, -1), 1), part.node);

  // The cells around a kept cell take back the spans and widths they had, so the grid still adds up.
  let split = 0;
  const rows = new Set(kept.map(part => part.row));
  for (const [bid, part] of was) {
    const after = now.get(bid);
    if (!after || part.node.type.name !== 'cell' || !rows.has(part.row)) continue;
    if (SPANS.every(name => JSON.stringify(part.node.attrs[name] ?? null) === JSON.stringify(after.node.attrs[name] ?? null))) continue;
    if (part.node.attrs.colspan !== after.node.attrs.colspan || part.node.attrs.rowspan !== after.node.attrs.rowspan) split += 1;
    const at = partsOf(tr.doc).get(bid);
    if (at) tr.setNodeMarkup(at.pos, undefined, { ...at.node.attrs, ...Object.fromEntries(SPANS.map(name => [name, part.node.attrs[name]])) });
  }

  const cells = kept.filter(part => part.node.type.name === 'cell');
  const perRow = new Map<string | null, number>();
  for (const part of cells) perRow.set(part.row, (perRow.get(part.row) ?? 0) + 1);
  const said =
    cells.length < kept.length ? UNDO_KEPT.rows
    : split ? (cells.length > 1 ? UNDO_KEPT.splits : UNDO_KEPT.split)
    : Math.max(...perRow.values()) > 1 ? UNDO_KEPT.columns
    : UNDO_KEPT.column;
  return { tr: tr.setMeta('addToHistory', false), said };
}
