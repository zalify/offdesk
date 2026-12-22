/** A vertical handle midway along the visible right edge scales all columns together. */
import { Tip } from '@openartifactsai/editor-kit/react';
import { TableMap } from 'prosemirror-tables';
import { type PointerEvent as ReactPointerEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import { AUTO_COLUMN, scaleColumns, snapWidth, widthAtEdge } from './fit.ts';
import type { TableControlProps } from './place.ts';
import { commitWidths, contentWidth, drawnWidths, previewWidths, tableZoom } from './widths.ts';

export function TableResize({ view, target, frame, hold }: TableControlProps): ReactNode {
  const [dragging, setDragging] = useState(false);
  const cancelDrag = useRef<(() => void) | null>(null);
  useEffect(() => () => cancelDrag.current?.(), []);
  const { tablePos: pos, table } = target;
  const count = TableMap.get(table).width;
  if (count < 2 || (table.attrs.align && table.attrs.align !== 'left')) return null;
  const zoom = tableZoom(view);
  const width = Math.round(frame.box.width / zoom);
  const centered = !table.attrs.align && frame.wrapper.scrollWidth <= frame.wrapper.clientWidth + 1;
  const limit = centered && parseFloat(getComputedStyle(frame.wrapper).getPropertyValue('--table-limit'));
  const room = limit || Math.floor(contentWidth(frame.wrapper));
  const widest = Math.max(room, width);
  const coarse = matchMedia('(pointer:coarse)').matches;
  const size = Math.min(40, Math.max(16, Math.round(frame.box.height / 2)), frame.visibleBottom - frame.visibleTop);
  if (size < 16 && !dragging) return null;
  const top = (frame.visibleTop + frame.visibleBottom - size) / 2;
  const across = coarse ? 32 : 10;

  const press = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || cancelDrag.current) return;
    event.preventDefault();
    const start = drawnWidths(view, pos, table);
    if (!start) return;
    const preview = previewWidths(frame.table);
    const text = Math.floor(contentWidth(view.dom));
    const stops = [text, room];
    const total = start.reduce((all, w) => all + w, 0);
    const origin = event.clientX;
    const current = () => !view.isDestroyed && view.editable && pos < view.state.doc.content.size && view.state.doc.nodeAt(pos) === table;
    let widths: number[] | null = null;
    hold('resize');
    setDragging(true);
    const onMove = (move: PointerEvent) => {
      if (move.pointerId !== event.pointerId) return;
      if (!current()) return stop();
      const delta = (move.clientX - origin) / zoom;
      if (!widths && Math.abs(delta) < 3) return;
      const goal = centered ? widthAtEdge(total, delta, text) : total + delta;
      widths = scaleColumns(start, Math.min(widest, snapWidth(goal, stops)));
      preview.draw(widths);
    };
    const stop = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', stop);
      window.removeEventListener('blur', stop);
      window.removeEventListener('keydown', onKey, true);
      document.body.style.removeProperty('cursor');
      cancelDrag.current = null;
      preview.restore();
      setDragging(false);
      hold(null);
    };
    const onUp = (up: PointerEvent) => {
      if (up.pointerId !== event.pointerId) return;
      stop();
      if (current() && widths && widths.some((w, i) => Math.abs(w - start[i]!) >= 1)) commitWidths(view, pos, widths);
    };
    const onKey = (key: KeyboardEvent) => {
      if (key.key !== 'Escape') return;
      key.preventDefault();
      key.stopPropagation();
      stop();
    };
    cancelDrag.current = stop;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', stop);
    window.addEventListener('blur', stop);
    window.addEventListener('keydown', onKey, true);
    document.body.style.cursor = 'ew-resize';
  };

  return (
    <Tip label="Resize table" side="bottom" disabled={dragging}>
      <div
        role="slider"
        tabIndex={-1}
        aria-label="Resize table"
        aria-orientation="horizontal"
        aria-valuenow={width}
        aria-valuemin={count * AUTO_COLUMN}
        aria-valuemax={widest}
        aria-valuetext={`${width} pixels wide`}
        data-table-resize=""
        data-dragging={dragging ? '' : undefined}
        className="table-resize absolute z-20"
        style={{ left: frame.right - across / 2, top, width: across, height: size }}
        onPointerDown={press}
      />
    </Tip>
  );
}
