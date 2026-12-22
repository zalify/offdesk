/**
 * A selected table's row and column handles: one beside the row and one above
 * the column under the pointer (or being typed in). A click opens the line's
 * menu, a drag moves the line, Shift- or Cmd-click picks several lines, which
 * Delete removes together.
 */

import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { gatherMoves, hasHeaderRow, indexAfterMove, tableColumns, type NodePath, type TableNode } from '@openartifactsai/slides-core';
import { Menu, MenuCheckboxItem, MenuItem, MenuSeparator, Tooltip, cn } from '@openartifactsai/ui';
import { announce, isApplePlatform } from '@openartifactsai/editor-kit';
import { useView } from '../../state/view.ts';
import { deleteTableLines, editTable, moveTableLines, setTableHeader, tableAddRefusal, tableRemoveRefusal } from '../../services/commands.ts';
import { tableTarget } from '../../lib/table-target.ts';
import { cellSelector } from '../../lib/menu-cell.ts';
import { LINE_COMMANDS, lineAt, lineRuns, lineWords, nearestEdge, pickLine, type LineAxis, type LineCommand, type LinePick } from '../../lib/table-lines.ts';
import { elementOf } from './geometry.ts';
import { usePickedLines } from '../../state/started.ts';

/** Screen px of a handle's press area: across the edge, along it; how far a press moves before it drags. */
const PRESS = { thick: 16, long: 26, out: 2, slop: 5 } as const;
/** A line thinner than this gets no handle. */
const MIN_LINE = 12;

interface Edges {
  row: number[];
  column: number[];
}

interface Cell {
  r: number;
  c: number;
}

interface LineMenu {
  axis: LineAxis;
  at: Cell;
  x: number;
  y: number;
  /** The picked lines it acts on, when it was opened on one of several. */
  lines?: number[];
}

interface LineDrag {
  axis: LineAxis;
  lines: number[];
  edge?: number;
}

function same(a: Edges | null, b: Edges | null): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function adds(event: { shiftKey: boolean; metaKey: boolean; ctrlKey: boolean }): boolean {
  return event.shiftKey || (isApplePlatform() ? event.metaKey : event.ctrlKey);
}

export function TableLines({ root, path, table, slideId }: { root: HTMLElement; path: NodePath; table: TableNode; slideId: string }): ReactNode {
  const typing = useView((s) => (s.textEdit?.cell && s.textEdit.path.join('.') === path.join('.') ? s.textEdit.cell : null));
  const boxRef = useRef<HTMLDivElement | null>(null);
  const [edges, setEdges] = useState<Edges | null>(null);
  const [pointed, setPointed] = useState<Cell | null>(null);
  const [menu, setMenu] = useState<LineMenu | null>(null);
  const [drag, setDrag] = useState<LineDrag | null>(null);
  const [pick, setPick] = useState<LinePick | null>(null);
  // The picked lines are part of what the viewer has selected.
  useEffect(() => {
    usePickedLines.setState({ picked: pick ? { path: path.join('.'), axis: pick.axis === 'row' ? 'row' : 'col', lines: pick.lines } : null });
    return () => usePickedLines.setState({ picked: null });
  }, [pick, path]);
  const live = useRef({ menu, drag, pick, table, edges });
  live.current = { menu, drag, pick, table, edges };
  const rows = table.rows.length;
  const columns = tableColumns(table);
  const header = hasHeaderRow(table);
  const stamp = `${slideId}:${path.join('.')}:${rows}x${columns}`;

  const measure = (): Edges | null => {
    const box = boxRef.current?.getBoundingClientRect();
    const el = elementOf(root, path);
    if (!box || !el) return null;
    const rect = (r: number, c: number): DOMRect | undefined => el.querySelector(cellSelector([r, c]))?.getBoundingClientRect();
    const rowRects = Array.from({ length: rows }, (_, r) => rect(r, 0));
    const colRects = Array.from({ length: columns }, (_, c) => rect(0, c));
    if (rowRects.some((r) => !r) || colRects.some((r) => !r)) return null;
    const next = {
      row: [...rowRects.map((r) => r!.top - box.top), rowRects[rows - 1]!.bottom - box.top],
      column: [...colRects.map((r) => r!.left - box.left), colRects[columns - 1]!.right - box.left],
    };
    setEdges((before) => (same(before, next) ? before : next));
    return next;
  };

  useLayoutEffect(() => void measure());

  // A changed table drops the menu, the drag and the pick.
  useEffect(() => {
    setMenu(null);
    setDrag(null);
    setPick(null);
  }, [stamp]);

  // The pointer picks the cell the handles stand beside.
  useEffect(() => {
    const doc = root.ownerDocument;
    const onPointer = (event: PointerEvent): void => {
      if (live.current.menu || live.current.drag || event.buttons !== 0) return;
      const box = boxRef.current?.getBoundingClientRect();
      const lines = live.current.edges;
      if (!box || !lines) return;
      const x = event.clientX - box.left;
      const y = event.clientY - box.top;
      const reach = PRESS.thick + 8;
      const inside = x >= -reach && y >= -reach && x <= lines.column[lines.column.length - 1]! + reach && y <= lines.row[lines.row.length - 1]! + reach;
      const cell = inside ? { r: lineAt(lines.row, y), c: lineAt(lines.column, x) } : null;
      setPointed((before) => (before?.r === cell?.r && before?.c === cell?.c ? before : cell));
    };
    doc.addEventListener('pointermove', onPointer, true);
    return () => doc.removeEventListener('pointermove', onPointer, true);
  }, [root]);

  // While lines are picked: Delete removes them, Escape or Tab lets go, a click away too.
  const picked = Boolean(pick);
  useEffect(() => {
    if (!picked) return;
    const doc = root.ownerDocument;
    const onKey = (event: KeyboardEvent): void => {
      const current = live.current.pick;
      const target = event.target as HTMLElement;
      if (!current || live.current.menu || live.current.drag || event.defaultPrevented) return;
      if (target.isContentEditable || target.closest('input, textarea, select, [role="textbox"], [role="menu"]')) return;
      if (event.key === 'Tab') return setPick(null);
      const deletes = event.key === 'Backspace' || event.key === 'Delete';
      if (!deletes && event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      if (deletes && current.lines.length > 0 && !event.repeat) {
        const row = current.axis === 'row';
        const lines = current.lines;
        deleteTableLines(path, current.axis, lines, () => announce(lineWords.removed(row, lines.length)));
      }
      setPick(null);
    };
    const onDown = (event: PointerEvent): void => {
      if (!live.current.menu && !(event.target as Element).closest?.('[data-open-artifacts-table-line],[data-open-artifacts-format-bar],[data-open-artifacts-properties],[data-base-ui-portal]')) setPick(null);
    };
    const listening = new AbortController();
    doc.addEventListener('keydown', onKey, { capture: true, signal: listening.signal });
    doc.addEventListener('pointerdown', onDown, { capture: true, signal: listening.signal });
    return () => listening.abort();
  }, [picked, root, path]);

  const at = pointed ?? (typing ? { r: typing[0], c: typing[1] } : null);
  if (!edges) return <div ref={boxRef} className="absolute inset-0" />;
  const span = (axis: LineAxis, line: number): [number, number] => [edges[axis][line] ?? 0, (edges[axis][line + 1] ?? 0) - (edges[axis][line] ?? 0)];
  const width = edges.column[columns] ?? 0;
  const height = edges.row[rows] ?? 0;
  const band = (axis: LineAxis, start: number, size: number): CSSProperties =>
    axis === 'row' ? { left: 0, top: start, width, height: size } : { left: start, top: 0, width: size, height };

  const openMenu = (axis: LineAxis, cell: Cell, button: HTMLElement): void => {
    const rect = button.getBoundingClientRect();
    const line = axis === 'row' ? cell.r : cell.c;
    const several = pick && pick.axis === axis && pick.lines.length > 1 && pick.lines.includes(line) ? pick.lines : undefined;
    setMenu({ axis, at: cell, x: axis === 'row' ? rect.right : rect.left, y: rect.bottom, lines: several });
  };

  const startPress = (axis: LineAxis, cell: Cell, movable: boolean, event: ReactPointerEvent<HTMLButtonElement>): void => {
    if (event.button !== 0 || (isApplePlatform() && event.ctrlKey)) return;
    event.stopPropagation();
    event.preventDefault();
    const button = event.currentTarget;
    const row = axis === 'row';
    const line = row ? cell.r : cell.c;
    const start = { x: event.clientX, y: event.clientY };
    const additive = adds(event);
    const range = event.shiftKey;
    let dragging: LineDrag | null = null;
    const doc = button.ownerDocument;
    const stop = (): void => {
      doc.removeEventListener('pointermove', onMove, true);
      doc.removeEventListener('pointerup', onUp, true);
      doc.removeEventListener('keydown', onKey, true);
    };
    const onMove = (move: PointerEvent): void => {
      if (!dragging) {
        if (!movable || Math.hypot(move.clientX - start.x, move.clientY - start.y) < PRESS.slop) return;
        const current = live.current.pick;
        const lines = current?.axis === axis && current.lines.includes(line) ? current.lines.filter((l) => !(row && header && l === 0)) : [line];
        if (!(current?.axis === axis && current.lines.includes(line))) setPick(null);
        dragging = { axis, lines };
        setDrag(dragging);
        return;
      }
      const box = boxRef.current?.getBoundingClientRect();
      const lineEdges = measure()?.[axis];
      if (!box || !lineEdges) return;
      const offset = row ? move.clientY - box.top : move.clientX - box.left;
      const edge = Math.max(nearestEdge(lineEdges, offset), row && header ? 1 : 0);
      dragging = { ...dragging, edge: gatherMoves(dragging.lines, edge).length ? edge : undefined };
      setDrag(dragging);
    };
    const onUp = (): void => {
      stop();
      if (!dragging) {
        if (additive) {
          const next = pickLine(live.current.pick, axis, line, range, typing ? (row ? typing[0] : typing[1]) : undefined);
          if (typing) useView.getState().endTextEdit();
          setPick(next);
          announce(lineWords.chosen(row, next.lines.length));
        } else openMenu(axis, cell, button);
        return;
      }
      const { lines, edge } = dragging;
      setDrag(null);
      if (edge === undefined) return;
      const moves = gatherMoves(lines, edge);
      const after = (index: number): number => moves.reduce((i, [from, to]) => indexAfterMove(i, { axis, from, to }), index);
      moveTableLines(path, axis, lines, edge, () => announce(lines.length > 1 ? lineWords.movedSeveral(row, lines.length) : lineWords.moved(row)));
      const current = live.current.pick;
      if (current?.axis === axis) setPick({ ...current, lines: current.lines.map(after).sort((a, b) => a - b), anchor: after(current.anchor) });
      setPointed(row ? { ...cell, r: after(line) } : { ...cell, c: after(line) });
    };
    const onKey = (key: KeyboardEvent): void => {
      if (key.key !== 'Escape' || !dragging) return;
      key.preventDefault();
      key.stopPropagation();
      dragging = null;
      setDrag(null);
      stop();
    };
    doc.addEventListener('pointermove', onMove, true);
    doc.addEventListener('pointerup', onUp, true);
    doc.addEventListener('keydown', onKey, true);
  };

  const handle = (axis: LineAxis): ReactNode => {
    if (!at || (drag && drag.axis !== axis)) return null;
    const row = axis === 'row';
    const line = row ? at.r : at.c;
    const [start, size] = span(axis, line);
    if (size < MIN_LINE) return null;
    const movable = !(row && header && line === 0);
    const inPick = pick?.axis === axis && pick.lines.includes(line);
    const state = menu?.axis === axis || drag?.axis === axis || inPick ? 'picked' : 'rest';
    const long = Math.min(PRESS.long, size);
    const out = -PRESS.thick / 2 - (row ? PRESS.out : 0);
    const along = start + (size - long) / 2;
    const busy = Boolean(menu || drag);
    const button = (
      <button
        type="button"
        tabIndex={-1}
        data-open-artifacts-table-line={axis}
        aria-label={lineWords.name(row)}
        aria-haspopup="menu"
        aria-expanded={menu?.axis === axis}
        className={cn('group relative flex items-center justify-center', drag ? 'cursor-grabbing' : movable ? 'cursor-grab' : 'cursor-pointer')}
        style={{ width: row ? PRESS.thick : long, height: row ? long : PRESS.thick, touchAction: 'none' }}
        onPointerDown={(event) => startPress(axis, at, movable, event)}
        onMouseDown={(event) => event.preventDefault()}
        onDoubleClick={(event) => event.stopPropagation()}
        onClick={(event) => event.stopPropagation()}
        onContextMenu={(event) => event.stopPropagation()}
      >
        <span
          className={cn(
            'block rounded-full border shadow-sm transition-colors',
            state === 'picked' ? 'border-accent bg-accent' : 'border-line-strong bg-surface group-hover:border-accent group-hover:bg-accent/15',
          )}
          style={row ? { width: 7, height: Math.min(18, long - 4) } : { width: Math.min(18, long - 4), height: 7 }}
        />
      </button>
    );
    return (
      <div className="pointer-events-auto absolute leading-[0]" style={row ? { left: out, top: along } : { left: along, top: out }}>
        {busy ? button : <Tooltip label={lineWords.tip(row, movable)}>{button}</Tooltip>}
      </div>
    );
  };

  const runs = !drag && pick ? lineRuns(pick.lines) : [];
  const markLine = menu ? (menu.lines ?? [menu.axis === 'row' ? menu.at.r : menu.at.c]) : drag ? drag.lines : [];
  const markAxis = menu?.axis ?? drag?.axis;

  return (
    <div ref={boxRef} role="presentation" className="absolute inset-0">
      {runs.map(([first, last]) => {
        const [start] = span(pick!.axis, first);
        const [lastStart, lastSize] = span(pick!.axis, last);
        return <div key={`pick:${first}`} data-open-artifacts-table-lines-picked="" className="absolute bg-accent/15" style={band(pick!.axis, start, lastStart + lastSize - start)} />;
      })}
      {markAxis
        ? lineRuns(markLine).map(([first, last]) => {
            const [start] = span(markAxis, first);
            const [lastStart, lastSize] = span(markAxis, last);
            return <div key={`mark:${first}`} data-open-artifacts-table-line-mark="" className="absolute bg-accent/10 ring-1 ring-accent ring-inset" style={band(markAxis, start, lastStart + lastSize - start)} />;
          })
        : null}
      {drag?.edge !== undefined ? (
        <div
          data-open-artifacts-table-drop-line=""
          className="absolute bg-accent"
          style={drag.axis === 'row' ? { left: -4, top: (edges.row[drag.edge] ?? 0) - 1, width: width + 8, height: 2 } : { top: -4, left: (edges.column[drag.edge] ?? 0) - 1, height: height + 8, width: 2 }}
        />
      ) : null}
      {handle('row')}
      {handle('column')}
      {menu ? <LineMenuPopup key={stamp} menu={menu} table={table} path={path} slideId={slideId} header={header} onClose={() => setMenu(null)} /> : null}
    </div>
  );
}

/** A row's or column's menu: insert beside it, delete it (or the picked lines), the header row switch. */
function LineMenuPopup({
  menu,
  table,
  path,
  slideId,
  header,
  onClose,
}: {
  menu: LineMenu;
  table: TableNode;
  path: NodePath;
  slideId: string;
  header: boolean;
  onClose: () => void;
}): ReactNode {
  const row = menu.axis === 'row';
  const rows = table.rows.length;
  const columns = tableColumns(table);
  const lines = menu.lines;
  const line = row ? menu.at.r : menu.at.c;
  const target = tableTarget(slideId, path, table, [menu.at.r, menu.at.c]);
  const refusal = (command: LineCommand): string | null => {
    if (command === 'row-above' || command === 'row-below') return tableAddRefusal(table, 'row');
    if (command === 'column-left' || command === 'column-right') return tableAddRefusal(table, 'column');
    return tableRemoveRefusal(table, row ? 'row' : 'column');
  };
  const commands = LINE_COMMANDS[menu.axis].filter((command) => {
    if (command === 'row-above' && header && (lines ? lines[0] : line) === 0) return false;
    if (command.endsWith('delete') && (refusal(command) !== null || (lines?.length ?? 1) >= (row ? rows : columns))) return false;
    return true;
  });
  const headerRow = !lines && row && menu.at.r === 0;
  const run = (command: LineCommand): void => {
    const first = lines ? lines[0]! : line;
    const last = lines ? lines[lines.length - 1]! : line;
    switch (command) {
      case 'row-above':
        return editTable(path, 'addRow', first, target);
      case 'row-below':
        return editTable(path, 'addRow', last + 1, target);
      case 'column-left':
        return editTable(path, 'addColumn', first, target);
      case 'column-right':
        return editTable(path, 'addColumn', last + 1, target);
      default:
        if (lines) deleteTableLines(path, menu.axis, lines, () => announce(lineWords.removed(row, lines.length)));
        else editTable(path, row ? 'removeRow' : 'removeColumn', line, target);
    }
  };
  return (
    <Menu
      open
      at={{ x: menu.x, y: menu.y }}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      trigger={<span aria-hidden className="absolute size-0" />}
    >
      {commands.flatMap((command) => [
        command.endsWith('delete') ? <MenuSeparator key="before-delete" /> : null,
        <MenuItem key={command} danger={command.endsWith('delete')} disabled={refusal(command) !== null} title={refusal(command) ?? undefined} onSelect={() => run(command)}>
          {lines && command.endsWith('delete') ? lineWords.remove(row, lines.length) : lineWords.command[command]}
        </MenuItem>,
        headerRow && command === 'row-below' ? <MenuSeparator key="before-header" /> : null,
        headerRow && command === 'row-below' ? (
          <MenuCheckboxItem
            key="header"
            checked={header}
            closeOnClick
            onCheckedChange={(on) => setTableHeader(path, on, () => announce(lineWords.headerNow(on)))}
          >
            {lineWords.header}
          </MenuCheckboxItem>
        ) : null,
      ])}
    </Menu>
  );
}
