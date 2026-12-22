/**
 * Handles beside the rows and above the columns of the table a selected cell
 * is in. Click one for that row's or column's options; Shift-click or
 * ⌘-click (Ctrl-click) picks several, whose options offer to delete them
 * together; drag one to move its row or column.
 */

import { uiFormat } from '../i18n/locale.ts';
import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { Tip } from '@openartifactsai/editor-kit/react';
import { cn } from '@openartifactsai/ui';
import { useDocument } from '../state/document.ts';
import { useView } from '../state/view.ts';
import { useLiveCamera } from '../services/camera-frame.ts';
import { boardApi } from '../services/frames.ts';
import { templateOf } from '../services/agent.ts';
import { announce } from '../services/announce.ts';
import {
  LINE_COMMANDS,
  TABLE_HANDLE_WORDS,
  deleteTableLines,
  moveTableLine,
  runTableCommand,
  selectTableLine,
  selectedTable,
  type TableAxis,
} from '../services/table.ts';
import { TABLE_COMMANDS } from '../lib/table-edit.ts';

/** How thick a handle is, and how far it sits from the table, in screen pixels. */
const THICK = 8;
const GAP = 4;
/** The band the handles take outside the table, in screen pixels: the selection bar stays clear of it. */
export const HANDLE_ROOM = THICK + GAP;
/** A press that moves farther than this is a drag. */
const SLOP = 4;

interface Picked {
  axis: TableAxis;
  lines: number[];
  anchor: number;
}

interface Open {
  axis: TableAxis;
  line: number;
  x: number;
  y: number;
}

type Box = { x: number; y: number; width: number; height: number };

type FoundTable = NonNullable<ReturnType<typeof selectedTable>>;

/** Rects of the table, its rows and its first row's cells, in the artboard. */
function measureTable(found: FoundTable): { table: Box; rows: Box[]; cols: Box[] } | null {
  const source = useDocument.getState().boards[found.board]?.source;
  if (!source) return null;
  const model = templateOf(source);
  const rowTids = found.grid.rows.map((row) => model.tidOf.get(row.row));
  const colTids = found.grid.rows[0]!.cells.map((cell) => model.tidOf.get(cell));
  const tableTid = model.tidOf.get(found.grid.table);
  if (tableTid === undefined || rowTids.some((tid) => tid === undefined) || colTids.some((tid) => tid === undefined)) return null;
  try {
    const rects = boardApi(found.board)?.rects([tableTid, ...(rowTids as number[]), ...(colTids as number[])]);
    if (!rects) return null;
    const table = rects[tableTid]?.[0];
    const rows = (rowTids as number[]).map((tid) => rects[tid]?.[0]);
    const cols = (colTids as number[]).map((tid) => rects[tid]?.[0]);
    if (!table || rows.some((r) => !r) || cols.some((c) => !c)) return null;
    return { table: table as Box, rows: rows as Box[], cols: cols as Box[] };
  } catch {
    return null;
  }
}

/** The canvas rect of the table whose handles are showing, or null when none are. */
export function useHandledTableRect(): { x: number; y: number; w: number; h: number } | null {
  const selection = useView((s) => s.selection);
  const boards = useDocument((s) => s.boards);
  const readOnly = useDocument((s) => s.readOnly);
  const crop = useView((s) => s.crop);
  const tick = useView((s) => s.layoutTick);
  const canvasBoards = useDocument((s) => s.canvas.boards);
  return useMemo(() => {
    const found = readOnly || crop ? null : selectedTable();
    const entry = found ? canvasBoards[found.board] : undefined;
    const table = found && entry ? measureTable(found)?.table : undefined;
    return table && entry ? { x: entry.x + table.x, y: entry.y + table.y, w: table.width, h: table.height } : null;
  }, [selection, boards, readOnly, crop, tick, canvasBoards]); // eslint-disable-line react-hooks/exhaustive-deps
}

export function TableHandles() {
  const selection = useView((s) => s.selection);
  const boards = useDocument((s) => s.boards);
  const readOnly = useDocument((s) => s.readOnly);
  const crop = useView((s) => s.crop);
  const tick = useView((s) => s.layoutTick);
  const found = useMemo(() => (readOnly || crop ? null : selectedTable()), [selection, boards, readOnly, crop]); // eslint-disable-line react-hooks/exhaustive-deps
  const camera = useLiveCamera(found !== null);
  const entry = useDocument((s) => (found ? s.canvas.boards[found.board] : undefined));
  const [picked, setPicked] = useState<Picked | null>(null);
  const [open, setOpen] = useState<Open | null>(null);
  const [drag, setDrag] = useState<{ axis: TableAxis; from: number; to: number } | null>(null);
  const press = useRef<{ axis: TableAxis; line: number; x: number; y: number; dragging: boolean } | null>(null);
  const menu = useRef<HTMLDivElement>(null);

  const boxes = useMemo(() => (found ? measureTable(found) : null), [found, boards, tick]); // eslint-disable-line react-hooks/exhaustive-deps

  // Another table, or none: forget what was picked.
  const tableKey = found ? `${found.board}:${found.grid.rows.length}x${found.grid.rows[0]!.cells.length}` : '';
  useEffect(() => {
    setPicked(null);
    setOpen(null);
  }, [tableKey]);

  // The options close on Escape or a press outside them.
  useEffect(() => {
    if (!open) return;
    const away = (event: PointerEvent): void => {
      if (!menu.current?.contains(event.target as Node)) setOpen(null);
    };
    const key = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      setOpen(null);
    };
    window.addEventListener('pointerdown', away, true);
    window.addEventListener('keydown', key, true);
    requestAnimationFrame(() => menu.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus());
    return () => {
      window.removeEventListener('pointerdown', away, true);
      window.removeEventListener('keydown', key, true);
    };
  }, [open]);

  if (!found || !entry || !boxes) return null;
  const z = camera.zoom;
  const sx = (x: number) => (entry.x + x) * z + camera.x;
  const sy = (y: number) => (entry.y + y) * z + camera.y;
  const tableLeft = sx(boxes.table.x);
  const tableTop = sy(boxes.table.y);

  const linesOf = (axis: TableAxis): Box[] => (axis === 'row' ? boxes.rows : boxes.cols);
  /** The line a pointer is nearest to, along an axis. */
  const nearest = (axis: TableAxis, clientX: number, clientY: number, host: DOMRect): number => {
    const along = axis === 'row' ? clientY - host.top : clientX - host.left;
    let best = 0;
    let distance = Infinity;
    linesOf(axis).forEach((box, index) => {
      const middle = axis === 'row' ? sy(box.y + box.height / 2) : sx(box.x + box.width / 2);
      const d = Math.abs(middle - along);
      if (d < distance) {
        distance = d;
        best = index;
      }
    });
    return best;
  };

  const choose = (axis: TableAxis, line: number, range: boolean): void => {
    setPicked((now) => {
      const same = now && now.axis === axis ? now : null;
      let lines: number[];
      if (range && same) {
        const [a, b] = [Math.min(same.anchor, line), Math.max(same.anchor, line)];
        lines = Array.from({ length: b - a + 1 }, (_, i) => a + i);
      } else {
        const before = same?.lines ?? [];
        lines = before.includes(line) ? before.filter((each) => each !== line) : [...before, line].sort((a, b) => a - b);
      }
      announce(TABLE_HANDLE_WORDS.chosen(axis, lines.length));
      return lines.length ? { axis, lines, anchor: range && same ? same.anchor : line } : null;
    });
  };

  const down = (axis: TableAxis, line: number) => (event: ReactPointerEvent<HTMLButtonElement>): void => {
    if (event.button !== 0) return;
    event.stopPropagation();
    event.preventDefault();
    press.current = { axis, line, x: event.clientX, y: event.clientY, dragging: false };
    const host = (event.currentTarget.closest('[data-table-handles]') as HTMLElement).getBoundingClientRect();
    const several = event.shiftKey || event.metaKey || event.ctrlKey;
    const range = event.shiftKey;
    const at = { x: event.clientX, y: event.clientY };
    const move = (e: PointerEvent): void => {
      const p = press.current;
      if (!p) return;
      if (!p.dragging && Math.hypot(e.clientX - p.x, e.clientY - p.y) < SLOP) return;
      p.dragging = true;
      setDrag({ axis, from: line, to: nearest(axis, e.clientX, e.clientY, host) });
    };
    const up = (e: PointerEvent): void => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      const p = press.current;
      press.current = null;
      setDrag(null);
      if (!p) return;
      if (p.dragging) {
        const to = nearest(axis, e.clientX, e.clientY, host);
        setPicked(null);
        moveTableLine(axis, line, to);
        return;
      }
      if (several) {
        choose(axis, line, range);
        return;
      }
      if (!picked || picked.axis !== axis || !picked.lines.includes(line)) setPicked(null);
      selectTableLine(axis, line);
      setOpen({ axis, line, x: at.x - host.left, y: at.y - host.top });
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const severalPicked = open && picked && picked.axis === open.axis && picked.lines.length > 1 && picked.lines.includes(open.line) ? picked.lines : null;
  const commands = open ? LINE_COMMANDS[open.axis].filter((command) => found.commands.includes(command)) : [];

  return (
    <div className="pointer-events-none absolute inset-0" data-table-handles="">
      {(['row', 'col'] as const).map((axis) =>
        linesOf(axis).map((box, index) => {
          const isRow = axis === 'row';
          const chosen = picked?.axis === axis && picked.lines.includes(index);
          const current = isRow ? found.grid.row === index : found.grid.col === index;
          const style = isRow
            ? { left: tableLeft - THICK - GAP, top: sy(box.y), width: THICK, height: box.height * z }
            : { left: sx(box.x), top: tableTop - THICK - GAP, width: box.width * z, height: THICK };
          const moves = isRow ? !found.grid.rows[index]!.head : true;
          return (
            <Tip key={`${axis}-${index}`} label={TABLE_HANDLE_WORDS.tip(axis, moves)} side={isRow ? 'left' : 'top'}>
              <button
                type="button"
                tabIndex={-1}
                aria-label={TABLE_HANDLE_WORDS.name(axis)}
                aria-haspopup="menu"
                aria-expanded={open?.axis === axis && open.line === index}
                data-table-line={axis}
                className={cn(
                  'pointer-events-auto absolute touch-none rounded-full bg-[rgb(0_0_0/0.12)] hover:bg-[#257de0]/60',
                  current && 'bg-[#257de0]/35',
                  chosen && 'bg-[#257de0]',
                )}
                style={{ ...style, cursor: drag ? 'grabbing' : moves ? 'grab' : 'pointer' }}
                onPointerDown={down(axis, index)}
              />
            </Tip>
          );
        }),
      )}
      {drag ? <DropLine axis={drag.axis} box={linesOf(drag.axis)[drag.to]!} after={drag.to > drag.from} sx={sx} sy={sy} z={z} table={boxes.table} /> : null}
      {open ? (
        <div
          ref={menu}
          role="menu"
          aria-label={TABLE_HANDLE_WORDS.name(open.axis)}
          className="pointer-events-auto absolute z-10 min-w-[180px] rounded-[12px] bg-chrome p-1.5 text-[13px] text-chrome-fg shadow-chrome-popup"
          style={{ left: open.x + 8, top: open.y + 8 }}
          onPointerDown={(event) => event.stopPropagation()}
        >
          {severalPicked ? (
            <MenuRow
              danger
              label={TABLE_HANDLE_WORDS.remove(open.axis, severalPicked.length)}
              onSelect={() => {
                setOpen(null);
                setPicked(null);
                deleteTableLines(open.axis, severalPicked);
              }}
            />
          ) : (
            commands.map((command) => (
              <MenuRow
                key={command}
                danger={command === 'row-delete' || command === 'col-delete'}
                checked={command === 'header' ? found.header : undefined}
                label={command.startsWith('move-') ? uiFormat`Move ${TABLE_COMMANDS[command].toLowerCase()}` : TABLE_COMMANDS[command]}
                onSelect={() => {
                  setOpen(null);
                  runTableCommand(command);
                }}
              />
            ))
          )}
        </div>
      ) : null}
    </div>
  );
}

function MenuRow({ label, onSelect, danger, checked }: { label: string; onSelect(): void; danger?: boolean; checked?: boolean }) {
  return (
    <button
      type="button"
      role={checked === undefined ? 'menuitem' : 'menuitemcheckbox'}
      aria-checked={checked}
      className={cn('flex h-7 w-full items-center justify-between gap-3 rounded-[6px] px-2 text-left hover:bg-chrome-hover focus-visible:bg-chrome-hover focus-visible:outline-none', danger && 'text-[#c4432b]')}
      onClick={onSelect}
      onKeyDown={(event) => {
        if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
        event.preventDefault();
        const rows = [...(event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('button') ?? [])];
        const at = rows.indexOf(event.currentTarget);
        rows[(at + (event.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length]?.focus();
      }}
    >
      {label}
      {checked ? <span aria-hidden>✓</span> : null}
    </button>
  );
}

/** Where a dragged row or column lands. */
function DropLine({ axis, box, after, sx, sy, z, table }: { axis: TableAxis; box: Box; after: boolean; sx(x: number): number; sy(y: number): number; z: number; table: Box }) {
  const style =
    axis === 'row'
      ? { left: sx(table.x), top: sy(after ? box.y + box.height : box.y) - 1, width: table.width * z, height: 2 }
      : { left: sx(after ? box.x + box.width : box.x) - 1, top: sy(table.y), width: 2, height: table.height * z };
  return <div aria-hidden className="pointer-events-none absolute bg-[#257de0]" style={style} />;
}
