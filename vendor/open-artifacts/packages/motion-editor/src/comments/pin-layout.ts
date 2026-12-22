/**
 * Where the comment pins go in the row above the scene cards. Pins that would touch are gathered into a group, which
 * shows the ones there is room for and a "+N" button before them; pressed, it opens the group alone in the row and
 * pages through it. Pure.
 */

/** A comment's pin, with the left edge it would like, in pixels along the row. */
export interface PinSpot {
  id: string;
  x: number;
}

export interface PinRow {
  /** The row's length. */
  width: number;
  /** A pin's width, and how far apart pins of one group stand at least (they overlap a little). */
  pin: number;
  step: number;
  /** The "+N" button's width, its gap to the first pin included. */
  button: number;
}

export interface PlacedPin {
  id: string;
  left: number;
}

export interface PinGroup {
  /** Its first pin's id. */
  key: string;
  ids: string[];
  pins: PlacedPin[];
  /** The "+N" button, when pins are left out (or the group is open): where it ends, and how many come after. */
  more: { end: number; hidden: number } | null;
  open: boolean;
}

/** The group opened with its "+N" button, and the page of it on show. */
export interface OpenPins {
  key: string;
  page: number;
}

/** Kept between two groups. */
const CLEAR_PX = 14;
/** A closed group shows all of its pins up to this many, else at most {@link CLOSED_MOST}. */
const ALL_MOST = 4;
const CLOSED_MOST = 3;

const clamp = (value: number, least: number, most: number): number => Math.max(least, Math.min(value, most));

/** Where a run of spots starts (`at`), and the stretch of the row it needs at least. */
function reach(run: readonly PinSpot[], row: PinRow): { at: number; from: number; to: number } {
  const grouped = run.length > 1;
  const at = clamp(run[0]!.x, grouped ? row.button : 0, row.width - row.pin);
  return { at, from: grouped ? at - row.button : at, to: at + row.pin };
}

function gathered(spots: readonly PinSpot[], row: PinRow): PinSpot[][] {
  const runs = [...spots].sort((a, b) => a.x - b.x).map((spot) => [spot]);
  let index = 0;
  while (index + 1 < runs.length) {
    const here = runs[index]!;
    const next = runs[index + 1]!;
    if (reach(here, row).to + CLEAR_PX <= reach(next, row).from) index++;
    else {
      runs.splice(index, 2, [...here, ...next]);
      index = Math.max(0, index - 1);
    }
  }
  return runs;
}

/** The pins from `start`, each where it would like to be when the others leave it that room (`spare` in all). */
function placed(spots: readonly PinSpot[], start: number, step: number, spare: number): PlacedPin[] {
  let before = start - step;
  return spots.map((spot, index) => {
    before = index === 0 ? start : clamp(spot.x, before + step, start + step * index + spare);
    return { id: spot.id, left: before };
  });
}

/** How many pins a page of an open group holds. */
const pageSize = (row: PinRow): number => 1 + Math.max(0, Math.floor((row.width - row.button - row.pin) / row.step));

/** The groups of pins to show; none when the row is too short for a pin and its button. */
export function layoutPins(spots: readonly PinSpot[], row: PinRow, opened: OpenPins | null = null): PinGroup[] {
  if (row.width < row.button + row.pin) return [];
  const runs = gathered(spots, row);
  const openRun = opened === null ? undefined : runs.find((run) => run.length > 1 && run[0]!.id === opened.key);
  if (openRun !== undefined && opened !== null) {
    const size = pageSize(row);
    const shown = openRun.slice(opened.page * size, (opened.page + 1) * size);
    if (shown.length > 0) {
      const start = clamp(openRun[0]!.x, row.button, row.width - row.pin - row.step * (shown.length - 1));
      const hidden = Math.max(0, openRun.length - (opened.page + 1) * size);
      return [{ key: opened.key, ids: openRun.map((spot) => spot.id), pins: placed(shown, start, row.step, 0), more: { end: start, hidden }, open: true }];
    }
  }
  let taken = -CLEAR_PX;
  return runs.map((run, index) => {
    const { at, from } = reach(run, row);
    const next = runs[index + 1];
    const limit = next === undefined ? row.width : reach(next, row).from - CLEAR_PX;
    const needed = row.pin + row.step * (run.length - 1);
    const start = Math.min(run[0]!.x, limit - needed);
    // The last group may start further back, up to the one before it.
    const least = next === undefined ? taken + CLEAR_PX : from;
    const all = run.length === 1 || (run.length <= ALL_MOST && start >= least);
    const first = all && run.length > 1 ? start : at;
    const count = all ? run.length : clamp(1 + Math.floor((limit - at - row.pin) / row.step), 1, CLOSED_MOST);
    const spare = Math.max(0, limit - (first + row.pin + row.step * (count - 1)));
    const pins = placed(run.slice(0, count), first, row.step, spare);
    taken = pins.at(-1)!.left + row.pin;
    return {
      key: run[0]!.id,
      ids: run.map((spot) => spot.id),
      pins,
      more: all ? null : { end: at, hidden: run.length - count },
      open: false,
    };
  });
}

/** What the "+N" button of `group` opens: its first page, or the second when the first shows nothing new; `null` closes it. */
export function pageAfter(spots: readonly PinSpot[], row: PinRow, group: PinGroup, opened: OpenPins | null): OpenPins | null {
  if (group.open) return opened !== null && (group.more?.hidden ?? 0) > 0 ? { key: group.key, page: opened.page + 1 } : null;
  const first = layoutPins(spots, row, { key: group.key, page: 0 })[0];
  return { key: group.key, page: first !== undefined && first.pins.length > group.pins.length ? 0 : 1 };
}
