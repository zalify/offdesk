/** The widths of a table's columns: as drawn, and saved on its cells. */
import type { Node as PMNode } from 'prosemirror-model';
import { TableMap } from 'prosemirror-tables';
import type { EditorView } from 'prosemirror-view';
import { isTable } from '../editor/schema.ts';
import { type DrawnCell, measureColumns } from './fit.ts';

/** The width of a box's content: the text, or the room a table's wrapper gives it. */
export function contentWidth(element: HTMLElement): number {
  const style = getComputedStyle(element);
  return element.clientWidth - (parseFloat(style.paddingLeft) || 0) - (parseFloat(style.paddingRight) || 0);
}

/** Screen pixels per document pixel. The document and its controls use different coordinate spaces. */
export function tableZoom(view: EditorView): number {
  const width = view.dom.offsetWidth;
  return width ? view.dom.getBoundingClientRect().width / width || 1 : 1;
}

/** Each column's width in document pixels. Apply the minimum after accounting for zoom. */
export function drawnWidths(view: EditorView, pos: number, node: PMNode): number[] | null {
  const zoom = tableZoom(view);
  const map = TableMap.get(node);
  const seen = new Set<number>();
  const measured = new Set<number>();
  const cells: DrawnCell[] = [];
  for (const offset of map.map) {
    if (seen.has(offset)) continue;
    seen.add(offset);
    const { left, right } = map.findCell(offset);
    if (right === left + 1) {
      if (measured.has(left)) continue;
      measured.add(left);
    }
    const dom = view.nodeDOM(pos + 1 + offset);
    cells.push({ left, right, width: dom instanceof HTMLElement ? dom.getBoundingClientRect().width / zoom : null });
    if (measured.size === map.width) break;
  }
  return measureColumns(cells, map.width);
}

/** Preview with CSS variables, leaving the node view free to apply concurrent width changes to the actual styles. */
export function previewWidths(table: HTMLTableElement, pin = false): { draw(widths: readonly number[]): void; restore(): void } {
  const cols = Array.from(table.querySelectorAll<HTMLTableColElement>(':scope > colgroup > col'));
  const { marginInlineStart } = table.style;
  const full = table.dataset.align === 'full';
  // Keep the divider under the pointer, even when auto margins would move the table as it grows.
  const left = pin && !full ? getComputedStyle(table).marginInlineStart : null;
  return {
    draw(widths) {
      if (cols.length !== widths.length) return;
      const total = widths.reduce((sum, px) => sum + px, 0);
      table.setAttribute('data-resizing', '');
      cols.forEach((col, i) => {
        col.style.setProperty('--preview-col', full ? `${(widths[i]! / total) * 100}%` : `${widths[i]}px`);
      });
      if (left !== null) table.style.marginInlineStart = left;
      if (!full) table.style.setProperty('--preview-width', `${total}px`);
    },
    restore() {
      table.removeAttribute('data-resizing');
      table.style.removeProperty('--preview-width');
      if (left !== null) table.style.marginInlineStart = marginInlineStart;
      cols.forEach(col => col.style.removeProperty('--preview-col'));
    },
  };
}

/** Every cell of the table at `pos` set to the widths of the columns it covers, in one change. */
export function commitWidths(view: EditorView, pos: number, widths: readonly number[]): void {
  const node = view.state.doc.nodeAt(pos);
  if (!node || !isTable(node)) return;
  const map = TableMap.get(node);
  if (map.width !== widths.length) return;
  const tr = view.state.tr;
  const seen = new Set<number>();
  for (const offset of map.map) {
    if (seen.has(offset)) continue;
    seen.add(offset);
    const cell = node.nodeAt(offset);
    if (!cell) continue;
    const { left, right } = map.findCell(offset);
    tr.setNodeMarkup(pos + 1 + offset, undefined, { ...cell.attrs, colwidth: widths.slice(left, right) });
  }
  view.dispatch(tr);
}
