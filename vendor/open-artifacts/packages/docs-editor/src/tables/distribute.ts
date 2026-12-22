/** Distribute columns: every column of a table gets the same share of the width they take up together. */

import { readSettingChanges } from '@openartifactsai/docs-core';
import type { Node as PMNode } from 'prosemirror-model';
import { TableMap } from 'prosemirror-tables';

/** A column width proposed in the table and still open (not the person's own, in Suggesting). */
export const DISTRIBUTE_PENDING = 'A column width suggested in this table is still waiting for an answer, so the columns were not changed. Accept or reject that suggestion, then try again.';
/** In Suggesting, rows or columns proposed in the table leave too few columns to even out. */
export const DISTRIBUTE_PARTLY = 'A row or column suggested in this table is still waiting for an answer, so the columns were not changed. Accept or reject that suggestion, then try again.';

const opOf = (node: PMNode | null | undefined): string | null => (node && typeof node.attrs.suggestOp === 'string' && node.attrs.suggestId ? node.attrs.suggestOp : null);

/** Widths that add up to what `widths` add up to (whole pixels), as equal as can be: the first ones take the pixels left over. */
export function evenWidths(widths: readonly number[]): number[] {
  const total = Math.trunc(widths.reduce((sum, width) => sum + width, 0));
  const share = Math.floor(total / widths.length);
  const over = total - share * widths.length;
  return widths.map((_, at) => (at < over ? share + 1 : share));
}

export type DistributePlan = { refused: string } | { cols: number[]; px: number[] };

/**
 * What Distribute columns does to `table`, from the columns' drawn widths. In Suggesting (`mine` names the person's own
 * suggestions), an open width suggestion stops it, a new first row or a column partly added stops it, and columns
 * proposed for deletion are left as they are.
 */
export function planDistribute(table: PMNode, drawn: readonly number[], suggesting: boolean, mine: (id: string) => boolean): DistributePlan | null {
  const map = TableMap.get(table);
  if (map.width < 2) return null;
  let widthWaits = false;
  table.descendants(node => {
    if (node.type.name !== 'cell') return true;
    const changes = readSettingChanges(node.attrs.suggestOp);
    if (changes && 'colwidth' in changes && !(suggesting && mine(String(node.attrs.suggestId)))) widthWaits = true;
    return false;
  });
  if (widthWaits) return { refused: DISTRIBUTE_PENDING };
  const struck = new Set<number>();
  if (suggesting && opOf(table) !== 'ins') {
    if (opOf(table.firstChild) === 'ins') return { refused: DISTRIBUTE_PARTLY };
    for (let col = 0; col < map.width; col++) {
      const added = new Set<boolean>();
      for (let row = 0; row < map.height; row++) added.add(opOf(table.nodeAt(map.map[row * map.width + col]!)) === 'ins');
      if (added.size === 2) return { refused: DISTRIBUTE_PARTLY };
    }
    map.map.forEach((pos, at) => {
      if (opOf(table.nodeAt(pos)) === 'del') struck.add(at % map.width);
    });
  }
  const cols = Array.from({ length: map.width }, (_, col) => col).filter(col => !struck.has(col));
  if (cols.length < 2) return { refused: DISTRIBUTE_PARTLY };
  return { cols, px: evenWidths(cols.map(col => drawn[col] ?? 0)) };
}

/** The width each column of a drawn table takes, from its first row; empty when it isn't drawn. */
export function drawnWidths(dom: Node | null, columns: number): number[] {
  if (!dom || !('querySelector' in dom)) return [];
  const holder = dom as Element;
  const element = holder.tagName === 'TABLE' ? holder : holder.querySelector('table');
  const row = element && 'rows' in element ? (element as HTMLTableElement).rows[0] : undefined;
  if (!row) return [];
  const out: number[] = [];
  for (const cell of Array.from(row.cells)) {
    const span = Math.max(1, cell.colSpan);
    for (let at = 0; at < span; at++) out.push(cell.getBoundingClientRect().width / span);
  }
  return out.length === columns ? out : [];
}
