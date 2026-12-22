/** One hit test for all the controls. Crossing the space to a button keeps the same table and cell. */
import { cellAround, columnResizingPluginKey } from 'prosemirror-tables';
import type { EditorView } from 'prosemirror-view';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { useEditor } from '../editor/format.ts';
import { TableAppend } from './TableAppend.tsx';
import { TableGrips } from './TableGrips.tsx';
import { TableHandle } from './TableHandle.tsx';
import { TableResize } from './TableResize.tsx';
import { type HeldControl, tableFrame } from './place.ts';
import { type CellRef, refOf, resolveRef, targetOf } from './table-menu.ts';

interface Hover {
  cell: CellRef;
  wrapper: Element;
  dots: boolean;
}

function hoverAt(view: EditorView, x: number, y: number, before: Hover | null): Hover | null {
  const element = document.elementFromPoint(x, y);
  if (!element) return null;
  if (element.closest('[data-table-handle]')) return before && !before.dots ? { ...before, dots: true } : before;
  if (element.closest('[data-table-grip], [data-table-append], [data-table-resize]')) return before;
  const wrapper = element.closest('.tableWrapper');
  let cell = element.closest('td, th');
  if (!cell && before?.wrapper.isConnected) {
    const box = before.wrapper.querySelector('table')?.getBoundingClientRect();
    // The column button may be outside the scrolling wrapper. Leave a path up to it.
    if (box && x >= box.right && x <= box.right + 36 && y >= box.top && y <= box.bottom) return before;
  }
  if (!wrapper || !view.dom.contains(wrapper)) return null;
  let dots = false;
  if (!cell) {
    const box = wrapper.querySelector('table')?.getBoundingClientRect();
    if (!box || y < box.top - 8 || y > box.bottom + 30 || x > box.right + 36 || x < box.left - 44) return null;
    dots = x < box.left - 12 && y >= box.top && y <= box.bottom;
    if (before?.wrapper === wrapper) return before.dots === dots ? before : { ...before, dots };
    if (!dots) return null;
    cell = wrapper.querySelector('td, th');
  }
  if (!cell) return null;
  // posAtCoords may find a neighbour at the edge of an empty cell or over its padding.
  const pos = view.posAtDOM(cell, 0);
  const at = pos >= 0 && pos <= view.state.doc.content.size ? cellAround(view.state.doc.resolve(pos)) : null;
  const target = at && targetOf(view.state, at.pos);
  if (!target) return null;
  if (before?.cell.pos === target.cellPos && before.cell.bid === target.cell.attrs.bid && before.dots === dots && before.wrapper === wrapper) return before;
  return { cell: refOf(target), wrapper, dots };
}

export function TableControls(): ReactNode {
  const view = useEditor(state => state.view);
  const state = useEditor(state => state.state);
  const [hover, setHover] = useState<Hover | null>(null);
  const [held, setHeld] = useState<HeldControl | null>(null);
  const active = useRef<HeldControl | null>(null);
  const hold = (kind: HeldControl | null) => {
    active.current = kind;
    setHeld(kind);
  };

  useEffect(() => {
    setHover(null);
    hold(null);
    const scroller = view?.dom.closest<HTMLElement>('[data-doc-scroll]');
    if (!view || !scroller) return;
    let frame = 0;
    let pointer: PointerEvent | null = null;
    let moved = false;
    const update = () => {
      frame = 0;
      if (view.isDestroyed || !view.editable || !pointer) return;
      const { clientX, clientY } = pointer;
      const refresh = moved;
      moved = false;
      setHover(before => {
        const next = active.current ? before : hoverAt(view, clientX, clientY, before);
        return next && next === before && refresh ? { ...next } : next;
      });
    };
    const schedule = () => {
      if (!frame && pointer) frame = requestAnimationFrame(update);
    };
    const clear = () => {
      pointer = null;
      if (!active.current) setHover(null);
    };
    const move = (event: PointerEvent) => {
      if (event.pointerType === 'touch' && event.type !== 'pointerup') return;
      // The first pressed move precedes dragstart on the whole-table handle. Keep its DOM mounted.
      if (event.buttons && !active.current) return;
      pointer = event;
      schedule();
    };
    const reposition = () => {
      moved = true;
      schedule();
    };
    const resize = new ResizeObserver(reposition);
    resize.observe(scroller);
    resize.observe(view.dom);
    scroller.addEventListener('pointermove', move, { passive: true });
    scroller.addEventListener('pointerup', move, { passive: true });
    scroller.addEventListener('pointerleave', clear);
    scroller.addEventListener('scroll', reposition, { capture: true, passive: true });
    view.dom.addEventListener('pointerdown', clear);
    view.dom.addEventListener('keydown', clear);
    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
      scroller.removeEventListener('pointermove', move);
      scroller.removeEventListener('pointerup', move);
      scroller.removeEventListener('pointerleave', clear);
      scroller.removeEventListener('scroll', reposition, true);
      view.dom.removeEventListener('pointerdown', clear);
      view.dom.removeEventListener('keydown', clear);
    };
  }, [view]);

  // A table can change width without changing the page's size, e.g. during a drag or its cancellation.
  const wrapper = hover?.wrapper;
  useEffect(() => {
    const table = wrapper?.querySelector(':scope > table');
    if (!table) return;
    const resize = new ResizeObserver(() => setHover(before => before && before.wrapper === wrapper ? { ...before } : before));
    resize.observe(table);
    return () => resize.disconnect();
  }, [wrapper]);

  const target = view?.editable && state && hover && view.dom.contains(hover.wrapper) && !columnResizingPluginKey.getState(state)?.dragging
    ? resolveRef(state, hover.cell) : null;
  const frame = view && target && tableFrame(view, target.tablePos);
  const visible = !!frame && frame.wrapper === hover?.wrapper;
  // A deletion or a tab change can remove the table while a menu is open.
  useEffect(() => {
    if (!visible && active.current) hold(null);
  }, [visible]);
  if (!view || !hover || !target || !frame || !visible) return null;
  const props = { view, target, frame, hold };
  const dots = held === 'handle' || (!held && hover.dots);
  return (
    <>
      {(!held || held === 'handle') && <TableHandle {...props} visible={dots} />}
      {!dots && held !== 'resize' && <TableGrips {...props} />}
      {!held && <TableAppend {...props} />}
      {(!held || held === 'resize') && frame.wrapper.parentElement === view.dom && <TableResize {...props} />}
    </>
  );
}
