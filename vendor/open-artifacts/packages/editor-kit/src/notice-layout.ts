/**
 * Where floating notices go: one column in the window's end corner (the
 * right in a left-to-right page), under the bars along the top and beside a
 * tall panel at the end, the toasts under the notices. Arithmetic on boxes
 * only; `notice-corner.ts` measures the page and applies the result.
 */

/**
 * A box measured from the window's edges, px: `start` is how far its start
 * side is from the reading-start edge, `end` how far its end side is from the
 * end edge, `top` and `bottom` from the top.
 */
export interface CornerBox {
  start: number;
  end: number;
  top: number;
  bottom: number;
}

/** The window: its size and the safe-area insets the notices keep inside. */
export interface CornerView {
  width: number;
  height: number;
  safeTop: number;
  /** The larger of the left and right safe-area insets. */
  safeSide: number;
}

/** A column of notices or toasts: its top, how far its end side is from the end edge, its width, px. */
export interface CornerColumn {
  top: number;
  end: number;
  width: number;
}

/** Space between the column and the window's edge, or a bar it is under, px. */
export const CORNER_EDGE = 16;
/** Space between two notices, and between a notice and a bar it lines up with, px. */
export const CORNER_GAP = 12;
export const NOTICE_WIDTH_MAX = 360;
export const NOTICE_WIDTH_MIN = 160;
/** A panel at the end moves the notices beside it only when it leaves this much beside it (past the edge spaces), px. */
export const CORNER_PANEL_LEAVES = 240;
/** Toolbars that start this near the top are bars the notices stay under, px. */
export const TOP_TOOLBAR_REACH = 120;
/** How far down from their top the toasts keep clear of an open popup, px. */
export const TOAST_CLEARANCE = 96;
/** The least height a notice's or a toast's text is given, px. */
export const NOTICE_ROOM_MIN = 48;

/**
 * The notices' column. Tall panels against the end edge push it toward the
 * start; bars in the top half that reach into it push it down. When the bar
 * it ends up under sits in the corner itself, the column lines up with that
 * bar's end and keeps closer to it.
 */
export function noticeColumn(view: CornerView, beside: readonly CornerBox[], above: readonly CornerBox[]): CornerColumn {
  let clear = view.safeSide;
  for (const panel of beside) if (standsAtEnd(view, panel)) clear = Math.max(clear, view.width - panel.start);
  let under = view.safeTop;
  let corner: CornerBox | undefined;
  for (const bar of above) {
    if (bar.bottom >= view.height / 2 || bar.end >= clear + CORNER_EDGE + NOTICE_WIDTH_MAX) continue;
    if (bar.bottom > under) {
      under = bar.bottom;
      corner = undefined;
    }
    const offset = bar.end - clear;
    if (corner === undefined && bar.bottom === under && offset > 0 && offset <= CORNER_EDGE) corner = bar;
  }
  const inset = corner === undefined ? CORNER_EDGE : corner.end - clear;
  const free = view.width - clear - view.safeSide - inset * 2;
  return {
    top: under + (corner === undefined ? CORNER_EDGE : CORNER_GAP),
    end: clear + inset,
    width: Math.min(NOTICE_WIDTH_MAX, Math.max(NOTICE_WIDTH_MIN, free)),
  };
}

/** A panel against the end edge, taller than half the window, that leaves room for the notices beside it. */
function standsAtEnd(view: CornerView, panel: CornerBox): boolean {
  if (panel.end > CORNER_EDGE || panel.start < CORNER_PANEL_LEAVES + CORNER_EDGE * 2) return false;
  return panel.bottom - panel.top > view.height / 2;
}

/** How far down the notices may reach: a gap above what covers the window's foot (`cover` px: bars, a keyboard). */
export function noticeFloor(view: CornerView, cover: number): number {
  return view.height - cover - CORNER_GAP;
}

/** Two spans along one axis share some length. */
const spansMeet = (from: number, to: number, otherFrom: number, otherTo: number): boolean => from < otherTo && otherFrom < to;

/**
 * The toasts' column, starting at `column`: an open popup across its top
 * part moves it under the popup, or, when that would take it past the
 * middle of the window and there is room, beside the popup toward the start.
 */
export function clearOfPopups(view: CornerView, column: CornerColumn, popups: readonly CornerBox[]): CornerColumn {
  let lowest = -Infinity;
  let startmost = Infinity;
  for (const popup of popups) {
    const sideways = spansMeet(popup.end, view.width - popup.start, column.end, column.end + column.width);
    if (!sideways || !spansMeet(popup.top, popup.bottom, column.top, column.top + TOAST_CLEARANCE)) continue;
    lowest = Math.max(lowest, popup.bottom);
    startmost = Math.min(startmost, popup.start);
  }
  if (lowest === -Infinity) return column;
  const below = lowest + CORNER_GAP;
  const besideEnd = startmost - CORNER_GAP;
  if (below > view.height / 2 && besideEnd - CORNER_EDGE >= CORNER_PANEL_LEAVES) {
    return { top: column.top, end: view.width - besideEnd, width: Math.min(column.width, besideEnd - CORNER_EDGE) };
  }
  return below + TOAST_CLEARANCE < view.height ? { ...column, top: below } : column;
}

/** One notice of the corner, in document order. */
export interface CornerNotice {
  /** A short passing line: it goes after the others and is left out when it no longer fits. */
  brief: boolean;
  /** It holds the keyboard focus (shown). */
  focused: boolean;
}

/** Where a notice goes: its top, px, and whether it is hidden for want of room. */
export interface NoticeSpot {
  top: number;
  hidden: boolean;
}

/** Where the toasts go, and how tall their text may grow (`room`), px. */
export interface ToastSpot extends CornerColumn {
  room: number;
}

/** What is laid out: the window, the notices' column, how far down they may reach and what is around. */
export interface CornerScene {
  view: CornerView;
  column: CornerColumn;
  floor: number;
  notices: readonly CornerNotice[];
  popups: readonly CornerBox[];
  /** The control holding the keyboard focus (shown), when it is not in a notice, a toast or a popup. */
  focus: CornerBox | null;
}

/** Sizes read back while laying out: setting a width or a room can change a height. */
export interface CornerMeasure {
  /** The height of notice `index` at `width`, its text held to `room`; 0 when it shows nothing. */
  notice(index: number, width: number, room: number): number;
  /** The height of the toasts placed at `spot`; 0 when there are none. */
  toasts(spot: ToastSpot): number;
}

export interface CornerPlan {
  /** Per notice, as given: where it goes, `null` for one that shows nothing. */
  notices: (NoticeSpot | null)[];
  toasts: ToastSpot;
  /** Where the corner's content ends, px from the top: a gap under the last toast, or the toasts' top when there are none. */
  bottom: number;
}

/** Where more toasts would go under the corner: the top of the room under the column, and that column's end, whole px. */
export interface CornerFoot {
  top: number;
  end: number;
}

/** The corner's foot in `plan`, each side rounded and held between 0 and `limit`. */
export function cornerFoot(plan: CornerPlan, limit: number): CornerFoot {
  const hold = (value: number): number => Math.min(limit, Math.max(0, Math.round(value)));
  return { top: hold(plan.bottom), end: hold(plan.toasts.end) };
}

/** Two feet (or none) are at the same place. */
export function sameFoot(a: CornerFoot | null, b: CornerFoot | null): boolean {
  return a === b || (a !== null && b !== null && a.top === b.top && a.end === b.end);
}

/**
 * Lays out the corner. The notices stack down from the column's top, the
 * brief ones last; when they overflow, the one holding the focus goes first.
 * The toasts follow, clear of popups. When the focus is on a control the
 * notices cover, everything starts under that control instead.
 */
export function planCorner(scene: CornerScene, measure: CornerMeasure): CornerPlan {
  const { view, column, floor, notices } = scene;
  const inOrder = notices.map((_, index) => index).sort((a, b) => Number(notices[a]!.brief) - Number(notices[b]!.brief));

  const stack = (order: readonly number[], start: number) => {
    const spots: (NoticeSpot | null)[] = notices.map(() => null);
    const room = Math.max(NOTICE_ROOM_MIN, floor - start);
    let next = start;
    let firstBottom = start;
    for (const index of order) {
      const height = measure.notice(index, column.width, room);
      if (height <= 0) continue;
      spots[index] = { top: next, hidden: notices[index]!.brief && next > start && next + height > floor + CORNER_GAP };
      if (next === start) firstBottom = start + height;
      next += height + CORNER_GAP;
    }
    return { spots, next, firstBottom };
  };

  const layOut = (start: number): CornerPlan => {
    let stacked = stack(inOrder, start);
    const crowded = stacked.next - CORNER_GAP > floor - NOTICE_ROOM_MIN;
    const focused = crowded ? inOrder.find((index) => notices[index]!.focused && stacked.spots[index] !== null) : undefined;
    if (focused !== undefined) stacked = stack([focused, ...inOrder.filter((index) => index !== focused)], start);
    const toastsTop = Math.min(stacked.next, Math.max(floor - NOTICE_ROOM_MIN, focused === undefined ? start : stacked.firstBottom + CORNER_GAP));
    const lane = clearOfPopups(view, { ...column, top: toastsTop }, scene.popups);
    const toasts: ToastSpot = { ...lane, room: Math.max(NOTICE_ROOM_MIN, floor - lane.top) };
    const height = measure.toasts(toasts);
    return { notices: stacked.spots, toasts, bottom: height > 0 ? lane.top + height + CORNER_GAP : lane.top };
  };

  const plan = layOut(column.top);
  const focus = scene.focus;
  if (focus === null || focus.bottom + CORNER_GAP > floor - NOTICE_ROOM_MIN) return plan;
  const inside = focus.end >= column.end && view.width - focus.start <= column.end + column.width;
  const covered = inside && focus.top >= column.top && focus.bottom + CORNER_GAP <= plan.bottom;
  return covered ? layOut(focus.bottom + CORNER_GAP) : plan;
}
