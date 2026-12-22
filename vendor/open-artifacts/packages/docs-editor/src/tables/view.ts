import type { Node as PMNode } from 'prosemirror-model';
import { TableView } from 'prosemirror-tables';
import type { ViewMutationRecord } from 'prosemirror-view';
import { tableDom } from '../editor/schema.ts';
import { AUTO_COLUMN, columnWidths } from './fit.ts';
import { FULL_WIDTH } from './table-ops.ts';

/** The least a column with no width counts as on a table across the page. */
const OPEN_COLUMN = 160;

/** A table drawn by the editor, whose wrapper the table plugin may mark as cut off (`data-clip`) without the editor reading it again. */
export class FitTableView extends TableView {
  constructor(node: PMNode, defaultCellMinWidth: number) {
    super(node, defaultCellMinWidth);
    this.placeTable(node);
  }

  override update(node: PMNode): boolean {
    if (!super.update(node)) return false;
    this.placeTable(node);
    return true;
  }

  override ignoreMutation(record: ViewMutationRecord): boolean {
    return (record.type === 'attributes' && record.target === this.dom && record.attributeName === 'data-clip') || super.ignoreMutation(record);
  }

  /** The table's own alignment and borders, which its styles key on; across the whole page, its columns' shares. */
  private placeTable(node: PMNode): void {
    for (const [name, value] of Object.entries(tableDom(node.attrs))) {
      if (value === null) this.table.removeAttribute(name);
      else this.table.setAttribute(name, value);
    }
    if (node.attrs.align === 'full') shareColumns(this.table, columnWidths(node));
    else this.table.style.removeProperty('--table-columns');
  }
}

/**
 * A table across the page: how wide its columns want it (`total`), and each column's share of the width it gets (an
 * empty share leaves the column to take what is left). A column with no width counts as the others' average when most
 * columns have one, else as an even part of the text's width, at least {@link OPEN_COLUMN}.
 */
export function fullColumns(widths: readonly number[]): { shares: string[]; total: number } {
  const set = widths.map(width => (width > 0 ? Math.max(width, AUTO_COLUMN) : 0));
  const given = set.reduce((sum, width) => sum + width, 0);
  const open = set.filter(width => !width).length;
  const mostSet = open * 2 < widths.length;
  const each = !open ? 0 : mostSet ? given / (widths.length - open) : Math.max((FULL_WIDTH - given) / open, OPEN_COLUMN);
  const px = set.map(width => width || (mostSet ? each : 0));
  const total = given + open * each;
  return { shares: px.map(width => (width && total ? `${Math.round((width / total) * 10000) / 100}%` : '')), total };
}

/** Lays a table across the page: its columns' shares, and `--table-columns` for how wide they would be together. */
export function shareColumns(table: HTMLElement, widths: readonly number[]): void {
  const { shares, total } = fullColumns(widths);
  table.style.removeProperty('width');
  table.style.removeProperty('min-width');
  table.style.setProperty('--table-columns', `${Math.round(total)}px`);
  table.querySelectorAll<HTMLElement>(':scope > colgroup > col').forEach((col, index) => {
    col.style.width = shares[index] ?? '';
  });
}
