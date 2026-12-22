/** The table and its visible edges in the page layer's (unzoomed) coordinates. */
import type { EditorView } from 'prosemirror-view';
import type { CellTarget } from './table-menu.ts';

export interface TableFrame {
  wrapper: HTMLElement;
  table: HTMLTableElement;
  page: DOMRect;
  box: DOMRect;
  left: number;
  right: number;
  top: number;
  bottom: number;
  visibleTop: number;
  visibleBottom: number;
  firstHeight: number;
  endRoom: number;
  startRoom: number;
  showEnd: boolean;
}

export function tableFrame(view: EditorView, pos: number): TableFrame | null {
  const wrapper = view.nodeDOM(pos);
  const page = view.dom.closest('.doc-page')?.getBoundingClientRect();
  const scroller = view.dom.closest<HTMLElement>('[data-doc-scroll]');
  if (!(wrapper instanceof HTMLElement) || !page || !scroller) return null;
  const table = wrapper.querySelector(':scope > table');
  if (!(table instanceof HTMLTableElement)) return null;
  const box = table.getBoundingClientRect();
  if (!box.height) return null;
  const frame = wrapper.getBoundingClientRect();
  const port = scroller.getBoundingClientRect();
  const left = Math.max(box.left, frame.left);
  const right = Math.min(box.right, frame.right);
  const foot = parseFloat(getComputedStyle(scroller).getPropertyValue('--doc-foot')) || 0;
  return {
    wrapper, table, page, box,
    left: left - page.left,
    right: right - page.left,
    top: box.top - page.top,
    bottom: box.bottom - page.top,
    visibleTop: Math.max(box.top, port.top) - page.top,
    visibleBottom: Math.min(box.bottom, port.bottom - foot) - page.top,
    firstHeight: Math.min(table.rows[0]?.getBoundingClientRect().height ?? 0, 40),
    startRoom: left - port.left,
    endRoom: port.left + scroller.clientWidth - right,
    showEnd: box.right <= frame.right + 0.5,
  };
}

export type HeldControl = 'grip' | 'resize' | 'handle';

export interface TableControlProps {
  view: EditorView;
  target: CellTarget;
  frame: TableFrame;
  hold(control: HeldControl | null): void;
}
