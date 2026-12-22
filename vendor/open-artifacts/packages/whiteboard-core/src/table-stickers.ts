/** Row-bound stickers follow the row and column keys, even if a sort,
 * reflow or resize puts the cell elsewhere. Placement runs without a DOM
 * (using the table layout estimates), then refines against measured rows. */
import { persistedElementByDerived, persistedElementOf } from './derived.ts';
import type { ElementMeasures } from './geometry.ts';
import { COORDINATE_LIMIT, type BoardElement, type ElementId, type StickerCell, type StickerElement, type TableElement } from './schema.ts';
import { columnWidth, TABLE_CELL_PADDING, tableCellValue, tableColumnIds, tableFontSize, tableRowHeights, tableRowIds } from './table.ts';

type Anchor = Extract<StickerCell, { length: 5 }>;
interface Track { key: string; start: number; size: number }
interface Grid { rows: Map<string, Track>; cols: Map<string, Track>; height: number; width: number }
const overlapStep = 0.7;
const bounded = (n: number, min: number, max: number): number => Math.max(min, Math.min(max, n));
const coordinate = (n: number): number => bounded(n, -COORDINATE_LIMIT, COORDINATE_LIMIT);
const layouts = new WeakMap<TableElement, { measured?: Readonly<Record<string, number>>; grid: Grid }>();

function gridOf(table: TableElement, measures?: ElementMeasures): Grid {
  const measured = measures?.get(table.id)?.rows;
  const cached = layouts.get(table);
  if (cached && cached.measured === measured) return cached.grid;
  const rows = new Map<string, Track>(), cols = new Map<string, Track>();
  let height = 0, width = 0;
  const estimates = tableRowHeights(table);
  for (const [i, key] of tableRowIds(table).entries()) {
    const size = measured?.[key] ?? estimates[i]!;
    rows.set(key, { key, start: height, size });
    height += size;
  }
  for (const key of tableColumnIds(table)) {
    const size = columnWidth(table, key);
    cols.set(key, { key, start: width, size });
    width += size;
  }
  const grid = { rows, cols, width, height };
  layouts.set(table, { measured, grid });
  return grid;
}

function trackAt(axis: Map<string, Track>, point: number): Track | undefined {
  let last: Track | undefined;
  for (const track of axis.values()) {
    if (point < track.start + track.size) return track;
    last = track;
  }
  return last;
}

/** Cell under a dragged sticker. A quarter of each dimension over the
 * outside edge is enough to attach it. Offsets refer to the top left. */
export function stickerCellAt(sticker: StickerElement, table: TableElement, measures?: ElementMeasures): Anchor | undefined {
  const grid = gridOf(table, measures);
  const dx = sticker.x - table.x, dy = sticker.y - table.y;
  const inside = (at: number, size: number, extent: number): boolean =>
    Math.min(extent, at + size) - Math.max(0, at) >= size / 4 || (at + size / 2 >= 0 && at + size / 2 <= extent);
  if (!inside(dx, sticker.w, grid.width) || !inside(dy, sticker.h, grid.height)) return undefined;
  const row = trackAt(grid.rows, dy + sticker.h / 2), col = trackAt(grid.cols, dx + sticker.w / 2);
  return row && col ? [table.id, row.key, col.key, dx - col.start, dy - row.start] : undefined;
}

/** Lay out new votes after the cell's first line and any placed votes.
 * Squeeze the gaps uniformly, retaining the order in which people voted. */
function pack(table: TableElement, row: Track, col: Track, group: StickerElement[]): Map<string, Anchor> {
  const open = group.filter((s) => s.cell?.length !== 5);
  const result = new Map<string, Anchor>();
  if (!open.length) return result;
  const { padX, padY, line } = TABLE_CELL_PADDING;
  const em = tableFontSize(table);
  const chars = tableCellValue(table, row.key, col.key).split('\n', 1)[0]!.length;
  let start = padX + (chars ? em * chars * 0.6 + padX / 2 : 0);
  for (const s of group) if (s.cell?.length === 5) start = Math.max(start, s.cell[3] + s.w * overlapStep);
  const wanted = open.slice(0, -1).reduce((sum, s) => sum + s.w * overlapStep, 0);
  const right = col.size - padX / 2 - open.at(-1)!.w;
  const factor = wanted ? bounded((right - padX / 2) / wanted, 0.25, 1) : 1;
  let cursor = Math.min(right - wanted * factor, Math.max(padX / 2, Math.min(start, right - wanted)));
  for (const s of open) {
    result.set(s.id, [table.id, row.key, col.key, Math.round(cursor), Math.round(padY + (em * line - s.h) / 2)]);
    cursor += s.w * overlapStep * factor;
  }
  return result;
}

function place(s: StickerElement, anchor: Anchor, table: TableElement, grid: Grid, remember: boolean): StickerElement {
  const [, row, column, dx, dy] = anchor;
  const r = grid.rows.get(row)!;
  const c = grid.cols.get(column);
  const carriedX = s.on && s.on[0] === table.id && s.x === s.on[3] ? s.x + table.x - s.on[1] : s.x;
  let left = carriedX - table.x;
  if (c) {
    const overflow = c.start + c.size < grid.width && dx + s.w / 2 > c.size;
    const offset = overflow ? Math.max(c.size - s.w, (c.size - s.w) / 2) : dx;
    left = c.start + (c.start ? Math.max(-s.w / 2, offset) : offset);
  }
  const top = bounded(dy, -s.h * (r.start === 0 ? 0.75 : 0.5), r.size - s.h * (r.start + r.size === grid.height ? 0.25 : 0.5));
  const x = coordinate(table.x + bounded(left, -0.75 * s.w, grid.width - s.w / 4));
  const ideal = coordinate(table.y + r.start + top);
  const carriedY = s.on && s.on[0] === table.id && s.y === s.on[4] ? s.y + table.y - s.on[2] : s.y;
  const y = s.cell?.length === 5 && Math.abs(carriedY - ideal) < 2 ? coordinate(carriedY) : ideal;
  const on = [table.id, table.x, table.y, x, y] as const;
  if (s.x === x && s.y === y && s.on?.length === 5 && on.every((v, i) => v === s.on?.[i]) &&
      anchor.every((v, i) => v === s.cell?.[i])) return s;
  const next: StickerElement = { ...s, x, y, cell: anchor, on };
  if (remember) persistedElementByDerived.set(next, persistedElementOf(s));
  return next;
}

/** Preserve file order when the only reason to lift a sticker is to show it
 * over its table. An explicit reorder creates a new array and takes effect. */
export const storedStickerOrder = new WeakMap<readonly BoardElement[], ElementId[]>();

export function layoutTableStickers(elements: readonly BoardElement[], measures?: ElementMeasures, remember = true): readonly BoardElement[] {
  if (!elements.some((s) => s.type === 'sticker' && s.cell)) return elements;
  const index = new Map(elements.map((e, i) => [e.id, i]));
  const cells = new Map<string, { table: TableElement; grid: Grid; row: Track; col: Track; votes: StickerElement[] }>();
  const lift = new Map<ElementId, StickerElement[]>();
  const pending = new Set<StickerElement>();
  for (const [i, s] of elements.entries()) {
    if (s.type !== 'sticker' || !s.cell) continue;
    const [id, key, column] = s.cell;
    const host = index.get(id);
    if (host === undefined) continue;
    const table = elements[host];
    if (table?.type !== 'table') continue;
    const grid = gridOf(table, measures);
    const row = grid.rows.get(key), col = grid.cols.get(column ?? '') ?? grid.cols.get(tableColumnIds(table).at(-1) ?? '');
    if (!row || !col) continue;
    const moved = s.on && (s.x !== s.on[3] || s.y !== s.on[4]);
    if (s.cell.length === 5 && moved && !stickerCellAt(s, table, measures)) continue;
    const groupKey = JSON.stringify([id, key, col.key]);
    let bucket = cells.get(groupKey);
    if (!bucket) cells.set(groupKey, bucket = { table, grid, row, col, votes: [] });
    bucket.votes.push(s);
    if (host > i) {
      pending.add(s);
      const above = lift.get(id) ?? [];
      above.push(s);
      lift.set(id, above);
    }
  }
  const changed = new Map<ElementId, StickerElement>();
  for (const { table, grid, row, col, votes } of cells.values()) {
    const placements = pack(table, row, col, votes);
    for (const s of votes) {
      const anchor = placements.get(s.id) ?? s.cell;
      if (anchor?.length !== 5) continue;
      const next = place(s, anchor, table, grid, remember);
      if (next !== s) changed.set(s.id, next);
    }
  }
  if (!changed.size && !lift.size) return elements;
  const result: BoardElement[] = [];
  for (const item of elements) {
    if (item.type === 'sticker' && pending.has(item)) continue;
    result.push(changed.get(item.id) ?? item);
    for (const vote of lift.get(item.id) ?? []) result.push(changed.get(vote.id) ?? vote);
  }
  const original = storedStickerOrder.get(elements);
  if (remember && (lift.size || original)) storedStickerOrder.set(result, original ?? elements.map((e) => e.id));
  return result;
}

/** A direct drag selects a cell anew. A table edit keeps the old offset,
 * including when a column is temporarily removed and brought back by undo. */
export function bindTableVote(
  sticker: StickerElement, previous: BoardElement | undefined, table: TableElement, oldTable: BoardElement | undefined, measures?: ElementMeasures,
): StickerElement {
  const old = previous?.type === 'sticker' ? previous : undefined;
  const stationary = old && old.x === sticker.x && old.y === sticker.y;
  const cameAlong = old && oldTable?.type === 'table' && Math.abs(sticker.x - old.x - table.x + oldTable.x) < 0.1 &&
    Math.abs(sticker.y - old.y - table.y + oldTable.y) < 0.1;
  const same = sticker.cell?.[0] === table.id && (!old || stationary || cameAlong);
  const next = same ? sticker.cell : stickerCellAt(sticker, table, measures);
  if (!next || !Object.hasOwn(table.rows, next[1])) {
    const { cell: _cell, ...free } = sticker;
    return free;
  }
  if (next === sticker.cell) return sticker;
  return { ...sticker, cell: next };
}
