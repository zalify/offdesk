/**
 * A table's row and column handles. A handle shows beside the row and above
 * the column under the pointer (with a finger: of the cell being typed in).
 * A click opens the line's menu (insert, delete, the header row) and picks
 * the line; Shift picks a range and Command (Ctrl) one more or one less,
 * for the bar's color and alignment, the bold and italic keys and Delete to
 * work on. Dragging a handle moves its line (or the picked lines) to the
 * nearest edge, shown by a drop line.
 */

import { uiText } from '../i18n/locale.ts';
import { Menu as BaseMenu } from '@base-ui/react/menu';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import { elementTurn, exceedsTableCellLimit, tableColumnIds, tableRowIds, type TableAxis, type TableElement } from '@openartifactsai/whiteboard-core';
import {
  TABLE_LINE_HANDLE,
  TABLE_LINE_WORDS,
  TABLE_WIDE_ATTRIBUTE,
  lineAt,
  lineCommandIndex,
  lineRuns,
  nearestLineEdge,
  pickLines,
  tableLineMenuRows,
  type TableLineCommand,
} from '../lib/table-lines.ts';
import { isApplePlatform } from '../lib/tools.ts';
import { TABLE_MESSAGES, runTableCellCommand } from '../services/actions.ts';
import { useBoard } from '../state/board.ts';
import { announce } from '../services/announce.ts';
import { isDuplicateShortcut } from '../services/keyboard.ts';
import { duplicateTableLines, flushTableCell, moveTableLines, removeTableLines, setTableHeadRow } from '../services/table-edits.ts';
import { useSelection } from '../state/selection.ts';
import { clearPickedTableLines, untintPickedTableLines, useTableLines } from '../state/table-lines.ts';
import { ChromeMenuItem, ChromeMenuSeparator, POPUP, Tip } from '../ui/chrome.tsx';
import { useCoarsePointer } from '../ui/hooks.ts';

/** Where the lines start and end, board units from the table's top left (one more edge than lines). */
interface LineEdges {
  rows: number[];
  cols: number[];
}

/** A cell by its row and column index. */
interface CellIndex {
  r: number;
  c: number;
}

/** The open handle menu. */
interface LineMenu {
  axis: TableAxis;
  at: CellIndex;
  /** Opened from the keyboard: its first row takes focus. */
  byKey: boolean;
}

/** A handle press, and the drag it may become. */
interface LinePress {
  axis: TableAxis;
  line: number;
  x: number;
  y: number;
  dragging: boolean;
  /** The lines the drag moves (indices). */
  lines: number[];
}

/** The drag shown: the lines moved and the edge they would land on. */
interface LineDrag {
  axis: TableAxis;
  lines: number[];
  edge: number | undefined;
}

const sameEdges = (a: LineEdges | undefined, b: LineEdges | undefined): boolean => JSON.stringify(a) === JSON.stringify(b);

/** The edges of a table's rows and columns, measured from its cells (board units, unturned). */
function measureEdges(root: HTMLElement): LineEdges | undefined {
  const table = root.querySelector<HTMLTableElement>('.wb-table-frame table');
  const rows = table === null ? [] : [...table.rows];
  const cells = [...(rows[0]?.cells ?? [])];
  const lastRow = rows[rows.length - 1];
  const lastCell = cells[cells.length - 1];
  if (lastRow === undefined || lastCell === undefined) return undefined;
  return {
    rows: [...rows.map((row) => row.offsetTop), lastRow.offsetTop + lastRow.offsetHeight],
    cols: [...cells.map((cell) => cell.offsetLeft), lastCell.offsetLeft + lastCell.offsetWidth],
  };
}

/** A pointer's place on the table, board units from its top left corner, turned with the table. */
function tablePoint(root: HTMLElement, turn: number, scale: number, clientX: number, clientY: number): { x: number; y: number } {
  const box = root.getBoundingClientRect();
  const [dx, dy] = [(clientX - box.left - box.width / 2) * scale, (clientY - box.top - box.height / 2) * scale];
  const angle = (-turn * Math.PI) / 180;
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  return { x: dx * cos - dy * sin + root.offsetWidth / 2, y: dx * sin + dy * cos + root.offsetHeight / 2 };
}

/** The selection bar: its strip and its fold card. A press there keeps picked lines but hides their tint. */
const BAR = '[data-wb-bar="selection"]';

/** The bar's whole-table controls and its More button: pressing one lets picked lines go. */
const LETS_GO = `[${TABLE_WIDE_ATTRIBUTE}], [data-fold-more]`;

/** Keys that open a focused whole-table control or More, letting picked lines go. */
const OPENING_KEYS = ['Enter', ' ', 'ArrowUp', 'ArrowDown'];

/** Whether a menu or popup is open: a press outside it only closes it, so picked lines stay. */
function popupOpen(): boolean {
  return document.querySelector('[role="menu"][data-open], [role="dialog"][data-open], [role="alertdialog"][data-open], [role="listbox"][data-open]') !== null;
}

/** Keys that leave picked lines picked: modifiers, F6, Space, and the format, undo and zoom keys. */
function keepsPick(event: KeyboardEvent): boolean {
  if (['Shift', 'Meta', 'Control', 'Alt', 'CapsLock', 'F6', ' '].includes(event.key)) return true;
  if ((event.metaKey || event.ctrlKey) && /^[biuzy=+\-0-9cxv]$/i.test(event.key)) return true;
  return event.shiftKey && /^Digit[0-9]$/.test(event.code);
}

/** The handles of one table; `controls` is the table's controls layer, `scale` 1 / zoom. */
export function TableLineHandles({ element, scale, controls }: { element: TableElement; scale: number; controls: RefObject<HTMLDivElement | null> }) {
  const id = element.id;
  const rows = tableRowIds(element);
  const cols = tableColumnIds(element);
  const coarse = useCoarsePointer();
  const size = TABLE_LINE_HANDLE[coarse ? 'coarse' : 'fine'];
  const [edges, setEdges] = useState<LineEdges>();
  const [hover, setHover] = useState<CellIndex>();
  const [over, setOver] = useState<TableAxis>();
  const [menu, setMenu] = useState<LineMenu | null>(null);
  const [drag, setDrag] = useState<LineDrag>();
  const press = useRef<LinePress | null>(null);
  const popup = useRef<HTMLDivElement>(null);
  const handleOf = useRef<Record<TableAxis, HTMLButtonElement | null>>({ rows: null, cols: null });
  /** The cell typed in when a handle was pressed, to type on in after its menu. */
  const resume = useRef<CellIndex | undefined>(undefined);
  const picked = useTableLines((state) => (state.picked?.id === id ? state.picked : null));
  const typing = useSelection((state) => (state.editing?.kind === 'cell' && state.editing.id === id ? state.editing : null));
  const rootOf = (): HTMLElement | null => controls.current?.parentElement ?? null;
  const stamp = [element.head, ...rows, ...cols].join();
  const turn = elementTurn(element);

  useLayoutEffect(() => {
    const root = rootOf();
    const next = root ? measureEdges(root) : undefined;
    setEdges((current) => (sameEdges(current, next) ? current : next));
  });

  // The line under the pointer, within a reach around the table.
  useEffect(() => {
    const onMove = (event: PointerEvent): void => {
      if (event.pointerType === 'touch') return;
      const root = rootOf();
      const lines = root && measureEdges(root);
      if (!root || !lines) return;
      const reach = (size.thick + 8) * scale;
      const { x, y } = tablePoint(root, turn, scale, event.clientX, event.clientY);
      const inside = x >= -reach && y >= -reach && x <= root.offsetWidth + reach && y <= root.offsetHeight + reach;
      const next = inside ? { r: lineAt(lines.rows, y), c: lineAt(lines.cols, x) } : undefined;
      setHover((current) => (current?.r === next?.r && current?.c === next?.c ? current : next));
    };
    const onOut = (event: PointerEvent): void => {
      if (event.relatedTarget === null) setHover(undefined);
    };
    window.addEventListener('pointermove', onMove, { capture: true, passive: true });
    document.addEventListener('pointerout', onOut, true);
    return () => {
      window.removeEventListener('pointermove', onMove, { capture: true });
      document.removeEventListener('pointerout', onOut, true);
    };
  }, [scale, size.thick, stamp, turn]);

  // Lines picked here are let go when the table goes.
  useEffect(() => () => clearPickedTableLines(id), [id]);

  const pickedLines = useMemo(() => {
    if (picked === null) return undefined;
    const order = picked.axis === 'rows' ? rows : cols;
    const lines = picked.keys.map((key) => order.indexOf(key)).filter((index) => index >= 0);
    return lines.length > 0 ? { axis: picked.axis, lines } : undefined;
  }, [picked, stamp]);

  // Keys and presses while lines are picked: Escape lets them go, Delete deletes them (all of them: the table, as the board does).
  const pickedNow = useRef(pickedLines);
  pickedNow.current = pickedLines;
  const busy = menu !== null || drag !== undefined;
  useEffect(() => {
    if (pickedLines === undefined || busy) return undefined;
    const onKey = (event: KeyboardEvent): void => {
      const current = pickedNow.current;
      const target = event.target instanceof Element ? event.target : null;
      if (current !== undefined && target?.closest(LETS_GO) && OPENING_KEYS.includes(event.key)) return clearPickedTableLines(id);
      if (current === undefined || event.defaultPrevented || popupOpen() || target?.closest('input, textarea, select, [role="textbox"], [contenteditable="true"]')) return;
      if (event.key === 'Tab') return clearPickedTableLines(id);
      const deleting = (event.key === 'Delete' || event.key === 'Backspace') && !event.metaKey && !event.ctrlKey && !event.altKey;
      const count = current.axis === 'rows' ? rows.length : cols.length;
      if (deleting && current.lines.length >= count) return clearPickedTableLines(id);
      if (deleting) {
        event.preventDefault();
        event.stopPropagation();
        if (!event.repeat) {
          const order = current.axis === 'rows' ? rows : cols;
          removeTableLines(id, current.axis, current.lines.map((line) => order[line]!));
        }
        return clearPickedTableLines(id);
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        announce(uiText('Whole table selected'));
        return clearPickedTableLines(id);
      }
      if (isDuplicateShortcut(event)) {
        event.preventDefault();
        event.stopPropagation();
        const order = current.axis === 'rows' ? rows : cols;
        if (!event.repeat) duplicateTableLines(id, current.axis, current.lines.map((line) => order[line]!));
        return;
      }
      if (target?.closest(`[data-table-line], ${BAR}`) || keepsPick(event)) return;
      clearPickedTableLines(id);
    };
    const onDown = (event: PointerEvent): void => {
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest('[data-table-line], [data-wb-ask]')) return;
      const near = target?.closest(`${LETS_GO}, ${BAR}`);
      if (near?.matches(BAR)) return untintPickedTableLines();
      if (near == null && popupOpen()) return;
      clearPickedTableLines(id);
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('pointerdown', onDown, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('pointerdown', onDown, true);
    };
  }, [pickedLines === undefined, busy, id, stamp]);

  // The dragged lines' cells fade while they move.
  const dragged = drag === undefined ? '' : `${drag.axis}:${drag.lines.join()}`;
  useEffect(() => {
    const root = rootOf();
    if (drag === undefined || root === null) return undefined;
    const order = drag.axis === 'rows' ? rows : cols;
    const attribute = drag.axis === 'rows' ? 'data-wb-row' : 'data-wb-col';
    const cells = drag.lines.flatMap((line) => [...root.querySelectorAll<HTMLElement>(`[${attribute}="${order[line] ?? ''}"]`)]);
    for (const cell of cells) cell.style.setProperty('opacity', '0.4');
    return () => {
      for (const cell of cells) cell.style.removeProperty('opacity');
    };
  }, [dragged]);

  // A menu opened from the keyboard puts the focus on its first row.
  useEffect(() => {
    if (menu?.byKey !== true) return undefined;
    let frame = 0;
    let tries = 0;
    const focusFirst = (): void => {
      const row = popup.current?.querySelector<HTMLElement>('[role^="menuitem"]:not([aria-disabled="true"]):not([data-disabled])');
      if (row && !popup.current?.contains(document.activeElement)) row.focus();
      tries += 1;
      if (tries < 12) frame = requestAnimationFrame(focusFirst);
    };
    frame = requestAnimationFrame(focusFirst);
    return () => cancelAnimationFrame(frame);
  }, [menu]);

  // Escape drops a drag.
  useEffect(() => {
    if (drag === undefined) return undefined;
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      press.current = null;
      setDrag(undefined);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [drag === undefined]);

  if (edges === undefined || edges.rows.length !== rows.length + 1 || edges.cols.length !== cols.length + 1) return null;
  const at = menu?.at ?? (coarse && typing ? { r: rows.indexOf(typing.row), c: cols.indexOf(typing.col) } : hover);
  const span = (axis: TableAxis, line: number): [number, number] => [edges[axis][line] ?? 0, (edges[axis][line + 1] ?? 0) - (edges[axis][line] ?? 0)];
  const width = edges.cols[cols.length] ?? 0;
  const height = edges.rows[rows.length] ?? 0;
  const band = (axis: TableAxis, start: number, length: number): CSSProperties =>
    axis === 'rows' ? { left: 0, top: start, width, height: length } : { top: 0, left: start, height, width: length };
  const several = menu !== null && pickedLines?.axis === menu.axis && pickedLines.lines.length > 1 ? pickedLines.lines : undefined;
  const fullRow = exceedsTableCellLimit(rows.length + 1, cols.length) ? TABLE_MESSAGES.full : undefined;
  const fullCol = exceedsTableCellLimit(rows.length, cols.length + 1) ? TABLE_MESSAGES.full : undefined;

  /** Ends typing in a cell, remembering it to type on in after the menu. */
  const endTyping = (): void => {
    const editing = useSelection.getState().editing;
    if (editing?.kind !== 'cell' || editing.id !== id) return;
    resume.current = { r: rows.indexOf(editing.row), c: cols.indexOf(editing.col) };
    flushTableCell();
    useSelection.getState().edit(null);
  };

  const keysOf = (axis: TableAxis, lines: readonly number[]): string[] => lines.flatMap((line) => (axis === 'rows' ? rows : cols)[line] ?? []);

  const openMenu = (axis: TableAxis, line: number, byKey: boolean): void => {
    const cell = { r: axis === 'rows' ? line : (at?.r ?? 0), c: axis === 'cols' ? line : (at?.c ?? 0) };
    const key = (axis === 'rows' ? rows : cols)[line];
    if (key === undefined) return;
    if (!(picked?.axis === axis && picked.keys.includes(key))) useTableLines.getState().pick({ id, axis, keys: [key], anchor: key });
    setMenu({ axis, at: cell, byKey });
  };

  const clickHandle = (axis: TableAxis, line: number, event: { shiftKey: boolean; metaKey: boolean; ctrlKey: boolean }, byKey: boolean): void => {
    const toggle = isApplePlatform() ? event.metaKey : event.ctrlKey;
    if (!event.shiftKey && !toggle) {
      endTyping();
      return openMenu(axis, line, byKey);
    }
    const order = axis === 'rows' ? rows : cols;
    const key = order[line];
    if (key === undefined) return;
    const current = picked?.axis === axis ? picked : null;
    const next = pickLines(order, current?.keys ?? [], current?.anchor, key, event.shiftKey ? 'range' : 'toggle');
    useTableLines.getState().pick(next.keys.length > 0 ? { id, axis, keys: next.keys, anchor: next.anchor } : null);
    announce(TABLE_LINE_WORDS.picked(axis, next.keys.length));
  };

  const closeMenu = (): void => {
    setMenu(null);
    const cell = resume.current;
    resume.current = undefined;
    if (cell === undefined) return;
    requestAnimationFrame(() => {
      const now = useSelection.getState();
      const table = useBoard.getState().byId.get(id);
      if (table?.type !== 'table' || now.editing !== null || now.ids.length !== 1 || now.ids[0] !== id) return;
      const tableRows = tableRowIds(table);
      const tableCols = tableColumnIds(table);
      const row = tableRows[Math.max(0, Math.min(cell.r, tableRows.length - 1))];
      const col = tableCols[Math.max(0, Math.min(cell.c, tableCols.length - 1))];
      if (row !== undefined && col !== undefined) now.edit({ kind: 'cell', id, row, col });
    });
  };

  /** Keeps the cell to type on in where it was after a row or column is added or deleted at `index`. */
  const shiftResume = (axis: TableAxis, index: number, added: boolean): void => {
    const cell = resume.current;
    if (cell === undefined) return;
    const at = axis === 'rows' ? cell.r : cell.c;
    const moved = added ? (at >= index ? at + 1 : at) : at > index ? at - 1 : at;
    resume.current = axis === 'rows' ? { ...cell, r: moved } : { ...cell, c: moved };
  };

  const runCommand = (command: TableLineCommand): void => {
    if (menu === null) return;
    const { axis } = menu;
    const line = axis === 'rows' ? menu.at.r : menu.at.c;
    if (command.endsWith('delete') && several !== undefined) {
      if (removeTableLines(id, axis, keysOf(axis, several))) {
        for (const index of [...several].reverse()) shiftResume(axis, index, false);
        clearPickedTableLines(id);
      }
      return;
    }
    const index = lineCommandIndex(command, line, several);
    const cell = { row: rows[axis === 'rows' ? index : 0] ?? '', col: cols[axis === 'cols' ? index : 0] ?? '' };
    if (!runTableCellCommand(id, cell, command)) return;
    const deleting = command.endsWith('delete');
    shiftResume(axis, command === 'row-below' || command === 'col-right' ? index + 1 : index, !deleting);
    if (deleting) clearPickedTableLines(id);
  };

  const onHandleDown = (axis: TableAxis, line: number) => (event: ReactPointerEvent<HTMLButtonElement>): void => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    press.current = { axis, line, x: event.clientX, y: event.clientY, dragging: false, lines: [] };
  };

  const draggable = (axis: TableAxis, line: number): boolean => !(axis === 'rows' && element.head && line === 0);

  const onHandleMove = (event: ReactPointerEvent<HTMLButtonElement>): void => {
    const current = press.current;
    const root = rootOf();
    if (current === null || root === null) return;
    if (!current.dragging) {
      if (!draggable(current.axis, current.line) || Math.hypot(event.clientX - current.x, event.clientY - current.y) <= size.slop) return;
      const pickedHere = pickedLines?.axis === current.axis && pickedLines.lines.includes(current.line) ? pickedLines.lines : [current.line];
      current.lines = pickedHere.filter((line) => draggable(current.axis, line));
      current.dragging = true;
      endTyping();
      resume.current = undefined;
    }
    const point = tablePoint(root, turn, scale, event.clientX, event.clientY);
    const along = current.axis === 'rows' ? point.y : point.x;
    const edge = nearestLineEdge(edges[current.axis], along, current.axis === 'rows' && element.head ? 1 : 0);
    setDrag((now) => (now?.edge === edge && now.axis === current.axis ? now : { axis: current.axis, lines: current.lines, edge }));
  };

  const onHandleUp = (event: ReactPointerEvent<HTMLButtonElement>): void => {
    const current = press.current;
    press.current = null;
    if (current === null) return;
    if (current.dragging) {
      const edge = drag?.edge;
      setDrag(undefined);
      if (edge !== undefined) moveTableLines(id, current.axis, keysOf(current.axis, current.lines), edge);
      return;
    }
    clickHandle(current.axis, current.line, event, false);
  };

  const onHandleCancel = (): void => {
    press.current = null;
    setDrag(undefined);
  };

  const onHandleKey = (axis: TableAxis, line: number) => (event: ReactKeyboardEvent<HTMLButtonElement>): void => {
    if (event.key !== 'Enter' && event.key !== ' ' && event.key !== 'ArrowDown') return;
    event.preventDefault();
    event.stopPropagation();
    clickHandle(axis, line, event, true);
  };

  const handle = (axis: TableAxis) => {
    if (at === undefined || (drag !== undefined && drag.axis !== axis)) return null;
    const line = axis === 'rows' ? at.r : at.c;
    if (line < 0) return null;
    const [start, length] = span(axis, line);
    if (length / scale < TABLE_LINE_HANDLE.least) return null;
    const canDrag = draggable(axis, line);
    const state = menu?.axis === axis || drag?.axis === axis || (pickedLines?.axis === axis && pickedLines.lines.includes(line)) ? 'picked' : over === axis ? 'over' : 'rest';
    const cornered = !coarse && axis === 'rows' && (line === 0 || line === rows.length - 1);
    const long = Math.min((cornered ? TABLE_LINE_HANDLE.besideCorner : size.long) * scale, length);
    const across = size.thick * scale;
    const offset = -(size.thick / 2 + size.out) * scale;
    const box: CSSProperties =
      axis === 'rows'
        ? { left: offset, top: start + (length - long) / 2, width: across, height: long }
        : { top: offset, left: start + (length - long) / 2, height: across, width: long };
    const name = TABLE_LINE_WORDS.name(axis);
    const pill = Math.min(size.along * scale, long);
    const reach = (size.thick / 2 + size.out) * scale;
    const grip = {
      ...(axis === 'rows'
        ? { left: reach + (size.into - size.across) * scale, top: (long - pill) / 2, width: size.across * scale, height: pill }
        : { top: reach - (size.across / 2) * scale, left: (long - pill) / 2, height: size.across * scale, width: pill }),
      '--wb-grip-line': `${size.line * scale}px`,
      '--wb-grip-weight': `${size.weight * scale}px`,
      '--wb-grip-pitch': `${size.pitch * scale}px`,
    } as CSSProperties;
    const button = (
      <button
        ref={(node) => {
          handleOf.current[axis] = node;
        }}
        type="button"
        className="wb-table-line-handle"
        data-testid={axis === 'rows' ? 'table-row-handle' : 'table-column-handle'}
        data-table-line={axis === 'rows' ? 'row' : 'col'}
        data-state={state}
        aria-label={name}
        aria-haspopup="menu"
        aria-expanded={menu?.axis === axis}
        tabIndex={-1}
        style={{ ...box, cursor: drag !== undefined ? 'grabbing' : canDrag ? 'grab' : 'pointer' }}
        onPointerEnter={(event) => setOver(event.pointerType === 'touch' ? undefined : axis)}
        onPointerLeave={() => setOver(undefined)}
        onPointerDown={onHandleDown(axis, line)}
        onPointerMove={onHandleMove}
        onPointerUp={onHandleUp}
        onPointerCancel={onHandleCancel}
        onLostPointerCapture={() => {
          if (press.current !== null && press.current.dragging) onHandleCancel();
        }}
        onKeyDown={onHandleKey(axis, line)}
      >
        <span className="wb-table-line-grip" data-axis={axis} style={grip} />
      </button>
    );
    return (
      <Tip key={axis} label={TABLE_LINE_WORDS.tip(axis, canDrag)} side={axis === 'rows' ? 'left' : 'top'} disabled={drag !== undefined || coarse || menu !== null}>
        {button}
      </Tip>
    );
  };

  const markAxis = menu?.axis ?? (drag === undefined ? over : undefined);
  const markLine = markAxis === undefined || at === undefined ? undefined : markAxis === 'rows' ? at.r : at.c;
  const markShown = markAxis !== undefined && markLine !== undefined && markLine >= 0 && !(pickedLines?.axis === markAxis && pickedLines.lines.includes(markLine));
  const menuRows =
    menu === null
      ? []
      : tableLineMenuRows({
          axis: menu.axis,
          line: menu.axis === 'rows' ? menu.at.r : menu.at.c,
          ...(several !== undefined ? { several } : {}),
          rows: rows.length,
          cols: cols.length,
          head: element.head,
          ...(fullRow !== undefined ? { fullRow } : {}),
          ...(fullCol !== undefined ? { fullCol } : {}),
        });
  const menuAxis = menu?.axis;

  return (
    <div className="wb-table-lines" role="presentation" data-table-drag={drag !== undefined ? '' : undefined} data-table-pick={pickedLines !== undefined ? '' : undefined}>
      {pickedLines !== undefined && drag === undefined
        ? lineRuns(pickedLines.lines).map(([first, last]) => {
            const [start] = span(pickedLines.axis, first);
            const [lastStart, lastLength] = span(pickedLines.axis, last);
            return (
              <div
                key={first}
                className="wb-table-lines-picked"
                data-testid="table-lines-picked"
                data-axis={pickedLines.axis}
                data-untinted={picked?.untinted === true ? '' : undefined}
                style={band(pickedLines.axis, start, lastStart + lastLength - start)}
              />
            );
          })
        : null}
      {markShown && markAxis !== undefined && markLine !== undefined ? (
        <div className="wb-table-line-mark" data-testid="table-line-mark" data-axis={markAxis} data-open={menu !== null ? '' : undefined} style={band(markAxis, ...span(markAxis, markLine))} />
      ) : null}
      {drag?.edge !== undefined ? <div className="wb-table-drop-line" data-testid="table-drop-line" style={band(drag.axis, (edges[drag.axis][drag.edge] ?? 0) - scale, 2 * scale)} /> : null}
      {handle('rows')}
      {handle('cols')}
      <BaseMenu.Root
        open={menu !== null}
        onOpenChange={(next) => {
          if (!next) closeMenu();
        }}
      >
        {menu !== null ? <BaseMenu.Trigger nativeButton={false} render={<span hidden />} /> : null}
        <BaseMenu.Portal>
          <BaseMenu.Positioner
            anchor={() => (menuAxis === undefined ? null : handleOf.current[menuAxis])}
            side={menu?.axis === 'rows' ? 'right' : 'bottom'}
            align="start"
            sideOffset={4}
            collisionPadding={8}
            className="z-[1000]"
          >
            <BaseMenu.Popup ref={popup} data-wb-chrome="" aria-label={TABLE_LINE_WORDS.name(menu?.axis ?? 'rows')} className={POPUP}>
              {menuRows.flatMap((row, index) => {
                const key = row.kind === 'header' ? 'header' : row.command;
                const separated = index > 0 && (row.kind === 'header' || (row.kind === 'command' && row.danger));
                return [
                  separated ? <ChromeMenuSeparator key={`${key}-rule`} /> : null,
                  row.kind === 'header' ? (
                    <ChromeMenuItem key={key} checked={row.checked} onSelect={() => void setTableHeadRow(id, !row.checked)}>
                      {TABLE_LINE_WORDS.header}
                    </ChromeMenuItem>
                  ) : (
                    <ChromeMenuItem
                      key={key}
                      onSelect={() => runCommand(row.command)}
                      disabled={row.refusal !== undefined}
                      {...(row.refusal !== undefined ? { title: row.refusal } : {})}
                      {...(row.danger ? { danger: true } : {})}
                    >
                      {row.label}
                    </ChromeMenuItem>
                  ),
                ];
              })}
            </BaseMenu.Popup>
          </BaseMenu.Positioner>
        </BaseMenu.Portal>
      </BaseMenu.Root>
    </div>
  );
}
