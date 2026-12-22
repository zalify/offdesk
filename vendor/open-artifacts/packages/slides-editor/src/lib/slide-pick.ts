/** Ordered from the start of a range to its moving end. Editing commands separately use deck order. */
export function slideInterval(ids: readonly string[], origin: string, end: string): string[] {
  const a = ids.indexOf(origin);
  const b = ids.indexOf(end);
  if (b < 0) return [];
  if (a < 0) return [end];
  return a > b ? ids.slice(b, a + 1).reverse() : ids.slice(a, b + 1);
}

export interface SlidePick {
  ids: string[];
  anchor: string;
  current: string;
}

/** Repeated Shift-click on a selected slide removes it. Keyboard ranges always extend from their first slide. */
export function pickSlide(
  order: readonly string[], previous: readonly string[], current: string | null, start: string | null,
  id: string, action: 'toggle' | 'range' | 'extend' | 'only',
): SlidePick {
  const valid = new Set(order);
  const anchor = start && valid.has(start) ? start : current && valid.has(current) ? current : id;
  const selected = previous.filter((s) => valid.has(s));
  if (action === 'only') return { ids: [id], current: id, anchor: id };
  if (action === 'extend' || (action === 'range' && (!selected.includes(id) || selected.length < 2))) {
    return { ids: slideInterval(order, anchor, id), current: id, anchor };
  }
  if (!selected.includes(id)) return { ids: [...selected, id], current: id, anchor: id };
  // A deck with a current slide always has at least one thumbnail selected.
  const ids = selected.length === 1 ? [id] : selected.filter((s) => s !== id);
  const next = current && ids.includes(current) ? current : ids.at(-1)!;
  const target = order.indexOf(id);
  const distance = (key: string): number => Math.abs(order.indexOf(key) - target);
  const home = ids.includes(anchor) ? anchor : ids.reduce((a, b) => distance(a) <= distance(b) ? a : b);
  return { ids, current: next, anchor: current === id ? next : home };
}

/** Keys and pointer drags can cross a refresh. Only slides that still belong to the deck are taken. */
export function sweepPick(order: readonly string[], previous: readonly string[], hits: readonly string[], reverse: boolean): SlidePick | null {
  const set = new Set(hits);
  const found = order.filter((id) => set.has(id));
  if (!found.length) return null;
  if (reverse) found.reverse();
  const known = new Set(order);
  const ids = [...new Set([...previous.filter((id) => known.has(id)), ...found])];
  return { ids, anchor: found[0]!, current: found.at(-1)! };
}
