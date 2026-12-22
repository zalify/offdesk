/**
 * The grips on the top and left edges of the table under the pointer, over the hovered cell's column and row. A click
 * selects the column or row and opens its menu. A drag moves it to the line nearest the pointer.
 */
import { announce } from '@openartifactsai/editor-kit';
import { Tip } from '@openartifactsai/editor-kit/react';
import { CellSelection, TableMap, selectedRect } from 'prosemirror-tables';
import type { EditorView } from 'prosemirror-view';
import { type PointerEvent as ReactPointerEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import type { TableControlProps, TableFrame } from './place.ts';
import { paintGrip } from './plugin.ts';
import { showNotice } from '../suggest/store.ts';
import { AnchoredMenu } from './AnchoredMenu.tsx';
import { GripMenuItems } from './CellMenu.tsx';
import { cellElement, lineOffsets, nearestLine } from './geometry.ts';
import { type CellRef, type CellTarget, moveRowsTo, moveTo, rowsPickUpRefusal, refOf, resolveRef, selectLine } from './table-menu.ts';
import { type MoveKind, ROWS_REFUSED, type RowSpan, landingIndex, moveRefusalText, planDrop, rowsHeld, rowsMayLand, rowsStay } from './table-ops.ts';

/** How far the pointer goes before a press on a grip becomes a drag. */
const DRAG_SLOP = 5;

const TIPS: Record<MoveKind, string> = {
  col: 'Click for column options · drag to move',
  row: 'Click for row options · drag to move',
};

interface Drag {
  kind: MoveKind;
  ref: CellRef;
  boundary: number;
  /** Selected rows the row grip takes together. */
  rows?: RowSpan;
}

/** The selected whole rows a press on the grip of `target`'s row picks up together, if any. */
function selectedRows(view: EditorView, target: CellTarget): RowSpan | null {
  const { selection } = view.state;
  if (!(selection instanceof CellSelection) || !selection.isRowSelection()) return null;
  const rect = selectedRect(view.state);
  if (rect.tableStart !== target.tablePos + 1 || rect.left !== 0 || rect.right !== TableMap.get(target.table).width) return null;
  return rowsHeld(target.table, rect.top, rect.bottom, target.row);
}

export function TableGrips({ view, target, frame, hold }: TableControlProps): ReactNode {
  const [menu, setMenu] = useState<{ kind: MoveKind; ref: CellRef } | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const cancelDrag = useRef<(() => void) | null>(null);
  useEffect(() => () => {
    cancelDrag.current?.();
    paintGrip(view);
  }, [view]);

  const cell = cellElement(view, target.cellPos)?.getBoundingClientRect();
  if (!cell) return null;
  const ref = refOf(target);
  const { page, box, left, right } = frame;
  // Use the centre of the part still in sight, even for a column wider than the window.
  const colGrip = {
    left: Math.round((Math.max(cell.left, left + page.left) + Math.min(cell.right, right + page.left)) / 2) - page.left,
    top: Math.round(box.top) - page.top,
  };
  const rowGrip = { left: Math.round(box.left) - page.left, top: Math.round(cell.top + cell.height / 2) - page.top };

  const press = (event: ReactPointerEvent, kind: MoveKind) => {
    if (event.button !== 0 || cancelDrag.current || menu) return;
    event.preventDefault();
    hold('grip');
    const rows = kind === 'row' ? selectedRows(view, target) : null;
    const start = { x: event.clientX, y: event.clientY };
    let boundary: number | null = null;
    let pointer = start;
    const track = () => {
      if (boundary === null && Math.hypot(pointer.x - start.x, pointer.y - start.y) < DRAG_SLOP) return;
      const now = !view.isDestroyed && view.editable && resolveRef(view.state, ref);
      if (!now || now.table !== target.table) return stop();
      const refused = boundary === null && rows ? rowsPickUpRefusal(view.state, now, rows) : null;
      if (refused) {
        stop();
        sayRows(ROWS_REFUSED[refused]);
        return;
      }
      if (boundary === null) paintGrip(view, now, kind, true, rows);
      const next = nearestLine(lineOffsets(view, now, kind), kind === 'row' ? pointer.y : pointer.x);
      if (next === boundary) return;
      boundary = next;
      setDrag({ kind, ref, boundary, ...(rows ? { rows } : {}) });
    };
    const onMove = (move: PointerEvent) => {
      if (move.pointerId !== event.pointerId) return;
      pointer = { x: move.clientX, y: move.clientY };
      track();
    };
    const stop = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', stop);
      window.removeEventListener('blur', stop);
      window.removeEventListener('scroll', track, true);
      window.removeEventListener('keydown', onKey, true);
      document.body.style.removeProperty('cursor');
      cancelDrag.current = null;
      paintGrip(view);
      setDrag(null);
      hold(null);
    };
    const onUp = (up: PointerEvent) => {
      if (up.pointerId !== event.pointerId) return;
      stop();
      if (view.isDestroyed || !view.editable) return;
      if (boundary === null) {
        const now = resolveRef(view.state, ref);
        if (!now) return;
        const selected = rows ? null : selectLine(view.state, kind, now.cellPos);
        if (selected) {
          view.dispatch(selected);
          announce(kind === 'row' ? '1 row selected' : '1 column selected');
        } else if (rows) {
          const count = rows[1] - rows[0];
          announce(count === 1 ? '1 row selected' : `${count} rows selected`);
        }
        view.focus();
        hold('grip');
        setMenu({ kind, ref });
      } else if (rows) dropRows(view, ref, rows, boundary);
      else drop(view, ref, kind, boundary);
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
    window.addEventListener('scroll', track, true);
    window.addEventListener('keydown', onKey, true);
    document.body.style.cursor = 'grabbing';
  };

  const grip = (kind: MoveKind, at: { left: number; top: number }) => {
    const wide = kind === 'col';
    if (drag && drag.kind !== kind) return null;
    if (wide && (cell.right <= left + page.left || cell.left >= right + page.left)) return null;
    if (!wide && box.left < left + page.left - 0.5) return null;
    return (
      <Tip label={TIPS[kind]} side={wide ? 'top' : 'left'} disabled={!!menu || !!drag}>
        <button
          type="button"
          tabIndex={-1}
          aria-label={wide ? 'Column options' : 'Row options'}
          aria-haspopup="menu"
          aria-expanded={menu?.kind === kind}
          data-table-grip=""
          data-active={menu?.kind === kind || drag?.kind === kind ? '' : undefined}
          data-kind={kind}
          className="table-grip absolute z-20"
          style={at}
          onPointerEnter={() => {
            if (!menu && !cancelDrag.current) paintGrip(view, target, kind, false, wide ? null : selectedRows(view, target));
          }}
          onPointerLeave={() => {
            if (!cancelDrag.current) paintGrip(view);
          }}
          onPointerDown={event => press(event, kind)}
        />
      </Tip>
    );
  };

  return (
    <>
      {grip('col', colGrip)}
      {grip('row', rowGrip)}
      {drag ? <DropLine view={view} drag={drag} frame={frame} /> : null}
      {menu ? (
        <AnchoredMenu
          left={menu.kind === 'col' ? colGrip.left - 13 : rowGrip.left + 6}
          top={menu.kind === 'col' ? colGrip.top + 8 : rowGrip.top - 13}
          side={menu.kind === 'col' ? 'bottom' : 'right'}
          open
          onClose={() => {
            setMenu(null);
            hold(null);
            requestAnimationFrame(() => {
              if (!view.isDestroyed) view.focus();
            });
          }}
        >
          <GripMenuItems view={view} cell={menu.ref} kind={menu.kind} />
        </AnchoredMenu>
      ) : null}
    </>
  );
}

/** Drops the dragged row or column on the line `boundary`, or says why it can't go there. */
function drop(view: EditorView, ref: CellRef, kind: MoveKind, boundary: number): void {
  const target = resolveRef(view.state, ref);
  if (!target) return;
  const from = kind === 'row' ? target.row : target.col;
  if (landingIndex(from, boundary) === from) return;
  const plan = planDrop(target.table, kind, from, boundary);
  if (!plan.ok) {
    announce(moveRefusalText(plan));
    return;
  }
  moveTo(view, target, kind, boundary, announce);
}

/** Drops selected rows together on the line `boundary`, or says why they can't go there. */
function dropRows(view: EditorView, ref: CellRef, rows: RowSpan, boundary: number): void {
  const target = resolveRef(view.state, ref);
  if (!target) return;
  moveRowsTo(view, target, rows, boundary, sayRows);
}

/** Why selected rows didn't move: shown, and read out. */
function sayRows(text: string): void {
  showNotice(text);
  announce(text);
}

/** The line a dragged row or column would land on. */
function DropLine({ view, drag, frame }: { view: EditorView; drag: Drag; frame: TableFrame }): ReactNode {
  const { page, left, right, top, bottom } = frame;
  const target = resolveRef(view.state, drag.ref);
  if (!target) return null;
  const from = drag.kind === 'row' ? target.row : target.col;
  if (drag.rows ? rowsStay(drag.rows, drag.boundary) : landingIndex(from, drag.boundary) === from) return null;
  const line = lineOffsets(view, target, drag.kind)[drag.boundary];
  if (line === undefined) return null;
  const ok = drag.rows ? rowsMayLand(target.table, drag.rows, drag.boundary) : planDrop(target.table, drag.kind, from, drag.boundary).ok;
  const row = drag.kind === 'row';
  return (
    <div
      aria-hidden="true"
      data-allowed={ok ? '' : undefined}
      className="table-drop-line pointer-events-none absolute z-20 rounded-full"
      style={
        row
          ? { left, top: line - page.top - 1, width: right - left, height: 2 }
          : { left: line - page.left - 1, top, width: 2, height: bottom - top }
      }
    />
  );
}
