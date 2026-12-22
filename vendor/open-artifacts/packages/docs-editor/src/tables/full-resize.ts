/**
 * Dragging a divider holds the other columns still and sets the width of the column before it. A table across the
 * page keeps its total width, so the two columns beside the divider trade space and the last edge does not move.
 */
import type { EditorState, Transaction } from 'prosemirror-state';
import { Plugin } from 'prosemirror-state';
import { TableMap, columnResizingPluginKey } from 'prosemirror-tables';
import type { EditorView } from 'prosemirror-view';
import { isTable } from '../editor/schema.ts';
import { AUTO_COLUMN } from './fit.ts';
import { setColumnWidths } from './table-ops.ts';
import { commitWidths, drawnWidths, previewWidths, tableZoom } from './widths.ts';

interface Edge {
  /** The table's position. */
  pos: number;
  /** The column the edge is the right side of. */
  column: number;
  /** How many columns the table has. */
  columns: number;
}

/** The column edge at the right of the cell at `cellPos`, including a cell spanning several columns. */
function tableEdge(state: EditorState, cellPos: number): Edge | null {
  const { doc } = state;
  if (!Number.isInteger(cellPos) || cellPos < 0 || cellPos >= doc.content.size) return null;
  // A cell sits in a row, and the row in its table: the table opens two steps before the cell.
  const inRow = doc.resolve(cellPos);
  if (inRow.depth < 2 || inRow.nodeAfter?.type.spec.tableRole !== 'cell') return null;
  const tablePos = inRow.before(inRow.depth - 1);
  const table = doc.nodeAt(tablePos);
  if (!table || !isTable(table)) return null;
  const map = TableMap.get(table);
  const { right } = map.findCell(cellPos - tablePos - 1);
  return { pos: tablePos, column: right - 1, columns: map.width };
}

export function fullTableEdge(state: EditorState, cellPos: number): Edge | null {
  const edge = tableEdge(state, cellPos);
  return edge && state.doc.nodeAt(edge.pos)?.attrs.align === 'full' ? edge : null;
}

/** `widths` with the edge after `column` moved by `delta`, the width of the two columns beside it kept. */
export function tradeWidths(widths: readonly number[], column: number, delta: number): number[] {
  const left = widths[column];
  const right = widths[column + 1];
  if (left === undefined || right === undefined) return [...widths];
  const pair = left + right;
  const moved = Math.min(Math.max(left + delta, AUTO_COLUMN), pair - AUTO_COLUMN);
  return widths.map((width, index) => (index === column ? moved : index === column + 1 ? pair - moved : width));
}

const handleOf = (state: EditorState): number => columnResizingPluginKey.getState(state)?.activeHandle ?? -1;

/** A single column, with the same width limits as the column menu. */
export function resizeColumn(widths: readonly number[], column: number, delta: number): number[] {
  return widths.map((width, index) => index === column ? Math.max(AUTO_COLUMN, Math.min(4000, width + delta)) : width);
}

interface DividerDrag {
  controller: AbortController;
  current(): boolean;
}

function startDrag(view: EditorView, edge: Edge, event: MouseEvent): DividerDrag | null {
  const node = view.state.doc.nodeAt(edge.pos);
  const dom = view.nodeDOM(edge.pos);
  const table = dom instanceof HTMLElement ? dom.querySelector<HTMLTableElement>(':scope > table') : null;
  const start = node && table ? drawnWidths(view, edge.pos, node) : null;
  if (!table || !node || !start || start.length !== edge.columns) return null;
  const full = node.attrs.align === 'full';
  if (full && edge.column === edge.columns - 1) return null;
  const zoom = tableZoom(view);
  const preview = previewWidths(table, true);
  const controller = new AbortController();
  const { signal } = controller;
  signal.addEventListener('abort', preview.restore, { once: true });
  // A concurrent edit may have replaced the original table or moved it to another position.
  const current = () => view.editable && edge.pos < view.state.doc.content.size && view.state.doc.nodeAt(edge.pos) === node;
  // Keep ProseMirror's active handle on the original divider throughout the drag.
  const dragging = { startX: event.clientX, startWidth: start[edge.column]! };
  view.dispatch(view.state.tr.setMeta(columnResizingPluginKey, { setDragging: dragging }));
  const widthsAt = (x: number) => (full ? tradeWidths : resizeColumn)(start, edge.column, (x - event.clientX) / zoom);
  const stop = (up?: MouseEvent) => {
    controller.abort();
    if (view.isDestroyed) return;
    if (up && current()) {
      const widths = widthsAt(up.clientX).map(Math.round);
      if (widths[edge.column] !== Math.round(dragging.startWidth)) {
        if (full) commitWidths(view, edge.pos, widths);
        else {
          const tr = view.state.tr;
          if (setColumnWidths(tr, edge.pos, [edge.column], widths[edge.column]!)) view.dispatch(tr);
        }
      }
    }
    view.dispatch(view.state.tr.setMeta(columnResizingPluginKey, { setHandle: -1 }));
  };
  window.addEventListener('mousemove', next => {
    if (!(next.buttons & 1)) return stop();
    preview.draw(widthsAt(next.clientX));
  }, { signal });
  window.addEventListener('mouseup', stop, { signal });
  window.addEventListener('blur', () => stop(), { signal });
  window.addEventListener('keydown', key => {
    if (key.key !== 'Escape') return;
    key.preventDefault();
    key.stopPropagation();
    stop();
  }, { signal, capture: true });
  return { controller, current };
}

export function fullTableResizePlugin(): Plugin {
  let drag: DividerDrag | null = null;
  return new Plugin({
    view: () => ({
      update(view) {
        if (drag && !drag.current()) {
          drag.controller.abort();
          view.dispatch(view.state.tr.setMeta(columnResizingPluginKey, { setHandle: -1 }));
        }
      },
      destroy: () => drag?.controller.abort(),
    }),
    // The last edge of a table across the page has no handle.
    appendTransaction(trs: readonly Transaction[], _before: EditorState, state: EditorState) {
      if (!trs.some(tr => tr.getMeta(columnResizingPluginKey) !== undefined)) return null;
      const edge = fullTableEdge(state, handleOf(state));
      return edge && edge.column >= edge.columns - 1 ? state.tr.setMeta(columnResizingPluginKey, { setHandle: -1 }) : null;
    },
    props: {
      handleDOMEvents: {
        mousedown(view, event) {
          if (!view.editable || event.button !== 0) return false;
          const edge = tableEdge(view.state, handleOf(view.state));
          if (!edge) return false;
          drag?.controller.abort();
          drag = startDrag(view, edge, event);
          if (!drag) return false;
          drag.controller.signal.addEventListener('abort', () => { drag = null; }, { once: true });
          event.preventDefault();
          return true;
        },
      },
    },
  });
}
