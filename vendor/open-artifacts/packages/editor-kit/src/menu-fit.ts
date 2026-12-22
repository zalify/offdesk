/** The inline style {@link menuFit} gives a popup. */
export interface MenuFitStyle {
  maxHeight: string;
  overflowY: 'auto';
}

/**
 * Keeps a menu inside a short window: a popup with no height limit of its
 * own scrolls, headings and all, within the height Base UI measured free
 * next to its trigger (`--available-height`). A popup whose classes set a
 * `max-h-*` keeps that limit.
 */
export function menuFit(className?: string): MenuFitStyle | undefined {
  return className && /(^|\s)max-h-/.test(className) ? undefined : { maxHeight: 'var(--available-height)', overflowY: 'auto' };
}

/** Where a panel with a planned height opens: above or below its trigger, and the most it may grow there. */
export interface SidePlan {
  side: 'top' | 'bottom';
  /** Set when the room on that side is less than the planned height (never under {@link PLAN_FLOOR}). */
  maxHeight: number | undefined;
}

/** Kept clear between a planned panel and the window's top or bottom edge. */
const PLAN_EDGE = 16;
/** The least height a planned panel is given, however little room there is. */
export const PLAN_FLOOR = 120;

/**
 * Picks the side for a panel planned `height` tall beside a trigger at `trigger` in a window `viewHeight` tall: the
 * side asked for when it has the room (or more room than the other), else the other one; never a side beside it.
 */
export function plannedSide(trigger: { top: number; bottom: number }, viewHeight: number, height: number, asked: 'top' | 'bottom'): SidePlan {
  const room = { top: trigger.top - PLAN_EDGE, bottom: viewHeight - trigger.bottom - PLAN_EDGE };
  const other = asked === 'top' ? 'bottom' : 'top';
  const side = room[asked] >= height || room[asked] >= room[other] ? asked : other;
  return { side, maxHeight: room[side] < height ? Math.max(room[side], PLAN_FLOOR) : undefined };
}
