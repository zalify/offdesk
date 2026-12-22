/**
 * Picking asset tiles and moving them. A selection has an anchor: the tile a
 * Shift-click extends from. Dragging a picked tile carries every picked tile
 * of the group, in their order.
 */

export interface AssetSelection {
  /** Picked tiles, by name, in the order they were picked. */
  selected: string[];
  /** Where a Shift-click extends from. */
  anchor: string | null;
}

export const NO_SELECTION: AssetSelection = { selected: [], anchor: null };

/** Shift+Arrow always extends or shrinks a range, including as it crosses the anchor. */
export function extendSelection(order: readonly string[], anchor: string, to: string): AssetSelection {
  return { anchor, selected: span(order, anchor, to) };
}

/** Keep the column when the next row is shorter or uses a different tile size. */
export function adjacentTile(order: string[], current: string, arrow: string, rect: (id: string) => DOMRect | undefined): string {
  const step = arrow === 'ArrowLeft' || arrow === 'ArrowUp' ? -1 : 1;
  const next = order[order.indexOf(current) + step];
  if (!next || arrow === 'ArrowLeft' || arrow === 'ArrowRight' || !rect(next)) return next ?? current;
  const here = rect(current);
  if (!here) return current;
  const x = here.left + here.width / 2;
  let best = current;
  let line = Infinity;
  let offset = Infinity;
  for (const id of order) {
    const box = rect(id);
    if (!box?.height) continue;
    const gap = step > 0 ? box.top - here.bottom : here.top - box.bottom;
    if (gap < -box.height / 2 || gap > line + 1) continue;
    const delta = Math.abs(box.left + box.width / 2 - x);
    if (gap < line - 1 || delta < offset) {
      best = id;
      line = gap;
      offset = delta;
    }
  }
  return best;
}

/** After deleting, prefer the next surviving asset, then the nearest earlier one. */
export function nextSurvivor(order: readonly string[], removed: ReadonlySet<string>): string | undefined {
  const first = order.findIndex((id) => removed.has(id));
  return order.slice(first + 1).find((id) => !removed.has(id)) ?? order[first - 1];
}

export interface ClickKeys {
  shiftKey: boolean;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
}

/** The tiles from `from` to `to` in `order`, starting at `from`. */
function span(order: readonly string[], from: string, to: string): string[] {
  const a = order.indexOf(from);
  const b = order.indexOf(to);
  if (a < 0 || b < 0) return [to];
  const run = order.slice(Math.min(a, b), Math.max(a, b) + 1);
  return a <= b ? run : run.reverse();
}

/** `selection` without `name`; if it was the anchor, the closest tile still picked takes over. */
function without(selection: AssetSelection, order: readonly string[], name: string): AssetSelection {
  const selected = selection.selected.filter((other) => other !== name);
  if (selection.anchor !== name) return { selected, anchor: selection.anchor };
  const at = order.indexOf(name);
  let anchor: string | null = null;
  for (const other of selected) {
    if (anchor === null || Math.abs(order.indexOf(other) - at) < Math.abs(order.indexOf(anchor) - at)) anchor = other;
  }
  return { selected, anchor: anchor ?? selection.anchor };
}

/**
 * The selection after a click on `name`. Shift extends from the anchor, but on a tile that is one of several picked it
 * takes that tile out; ⌘, Ctrl or Alt adds or removes the tile; a plain click picks only it.
 */
export function clickSelection(selection: AssetSelection, order: readonly string[], name: string, keys: ClickKeys): AssetSelection {
  const picked = selection.selected.includes(name);
  if (keys.shiftKey && picked && selection.selected.length > 1) return without(selection, order, name);
  if (keys.shiftKey && selection.anchor !== null && order.includes(selection.anchor)) {
    return { selected: span(order, selection.anchor, name), anchor: selection.anchor };
  }
  if (keys.metaKey || keys.ctrlKey || keys.altKey) {
    return picked ? without(selection, order, name) : { selected: [...selection.selected, name], anchor: name };
  }
  return { selected: [name], anchor: name };
}

/** The selection with tiles no longer in `order` dropped; the anchor falls back to the last picked. */
export function pruneSelection(selection: AssetSelection, order: readonly string[]): AssetSelection {
  const present = new Set(order);
  const selected = selection.selected.filter((name) => present.has(name));
  const anchor = selection.anchor !== null && order.includes(selection.anchor) ? selection.anchor : (selected.at(-1) ?? null);
  return selected.length === selection.selected.length && anchor === selection.anchor ? selection : { selected, anchor };
}

/** The tiles a drag that starts on `name` carries: the picked ones in display order when it is picked, else just it. */
export function draggedTiles(selection: AssetSelection, order: readonly string[], name: string): string[] {
  return selection.selected.includes(name) ? order.filter((other) => selection.selected.includes(other)) : [name];
}

/** `order` with `moving` taken out and put back, in their order, where `over` is: before it, or after it when `after`. */
export function moveTiles(order: readonly string[], moving: readonly string[], over: string, after: boolean): string[] {
  if (moving.includes(over)) return [...order];
  const rest = order.filter((name) => !moving.includes(name));
  const at = rest.indexOf(over);
  if (at < 0) return [...order];
  const cut = after ? at + 1 : at;
  return [...rest.slice(0, cut), ...moving, ...rest.slice(cut)];
}

/** How near an edge (px) a dragged pointer starts the view scrolling, how long it must rest there, and the top speed. */
export const EDGE_SCROLL = { px: 32, afterMs: 150, pxPerSecond: 720 };

/**
 * How hard to scroll for a pointer at `y` in a view from `top` to `bottom`: from -1 (up, full speed) to 1 (down).
 * Zero away from the edges, and in a view too short to have room for both.
 */
export function edgePull(y: number, top: number, bottom: number): number {
  const reach = EDGE_SCROLL.px;
  if (bottom - top < reach * 4) return 0;
  if (y < top + reach) return -Math.min(1, (top + reach - y) / reach);
  if (y > bottom - reach) return Math.min(1, (y - (bottom - reach)) / reach);
  return 0;
}
