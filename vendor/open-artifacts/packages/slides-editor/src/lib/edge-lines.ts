/**
 * Geometry and timing of the edge lines: a list drawn as short lines at the
 * stage's left edge (one per row), which opens into a card holding the list.
 *
 * The closed card is the open card shrunk and shifted: scaled so its rows
 * come `EDGE_LINE_STEP` apart and moved so their left edge sits at
 * `EDGE_LINES_LEFT`. Opening plays that transform back to none while the
 * lines fade out and the card's surface and list fade in; closing plays it
 * the other way. Everything here is pure, so it can be checked without a page.
 */

/** Distance between two lines, px. */
export const EDGE_LINE_STEP = 8;
/** Thickness of a line, px. */
export const EDGE_LINE_THICKNESS = 2;
/** Length of a line, px. */
export const EDGE_LINE_LENGTH = 8;
/** The most height the lines take, px (a longer list scrolls inside, its far lines fading). */
export const EDGE_CARD_MAX_ROOM = 320;
/** Left of the lines, from the stage's edge, px. */
export const EDGE_LINES_LEFT = 14;
/** Left of the card, px: the strip between the edge and the card closes it. */
export const EDGE_DOOR_REACH = 12;
/** Left of the button the lines are drawn on, px. */
export const EDGE_DOOR_LEFT = 6;
/** How far from the edge the pointer counts as being at the lines, px. */
export const EDGE_NEAR_REACH = 32;
/** Room kept above and below the lines for each end button, px. */
export const EDGE_END_ROOM = 24;
/** Row pitch assumed before any row is measured, px. */
export const EDGE_DEFAULT_PITCH = 29;
/** Length of the open and close morph, ms. */
export const EDGE_ANIMATION_MS = 200;
/** The morph's easing, as cubic Bézier control points (x1, y1, x2, y2). */
export const EDGE_EASING_POINTS = [0.32, 0.72, 0, 1] as const;
/** The morph's easing, as CSS. */
export const EDGE_EASING = `cubic-bezier(${EDGE_EASING_POINTS.join(', ')})`;
/** How long the card stays after the pointer leaves it, ms. */
export const EDGE_CLOSE_DELAY_MS = 100;
/** How long the pointer rests on the lines before the card opens, ms. */
export const EDGE_OPEN_DELAY_MS = 60;
/** The same, when the pointer came from an end button (it may only be passing through), ms. */
export const EDGE_OPEN_FROM_END_DELAY_MS = 200;
/** Movement that restarts the wait after coming from an end button, px. */
export const EDGE_MOVE_SLOP = 3;
/** How much longer than the lines the card's surface takes to fade, relative to the morph's scale. */
export const EDGE_FADE_RATIO = 1.5;
/** How far from the edge the lines still react while the slide reaches the edge, px. */
export const EDGE_QUIET_REACH = 30;
/** Room the stage keeps free at its left for the lines, px. */
export const EDGE_LINES_GUTTER = 48;

/** A line as drawn inside the card: its middle (in the list's scroll coordinates) and look. */
export interface EdgeLine {
  mid: number;
  /** Length on screen, px. */
  length: number;
  current: boolean;
}

/** What the lines need to know about the card and the room they have. */
export interface EdgeLinesLayout {
  lines: EdgeLine[];
  /** Left of the rows inside the card, px. */
  start: number;
  /** Distance between rows, px. */
  pitch: number;
  /** The card's height, px. */
  tall: number;
  /** How far the list scrolls, px. */
  hidden: number;
  /** How far it is scrolled, px. */
  scrolled: number;
  /** Height the lines may take, px (a multiple of the line step). */
  room: number;
}

/** How the closed card is shrunk and shifted. */
export interface EdgeLinesGeometry {
  scale: number;
  /** The list's whole height, scrolled-off part included. */
  whole: number;
  /** How far the lines run past the room at each end, px. */
  spill: number;
  /** How far the lines slide to keep the current one in the room, px. */
  slide: number;
  /** Horizontal shift of the closed card, px. */
  nudge: number;
  /** Vertical shift of the closed card, px. */
  shift: number;
  /** Middle of the current row, in scroll coordinates. */
  currentMid: number;
}

/** A layout with nothing measured yet. */
export const EMPTY_EDGE_LAYOUT: EdgeLinesLayout = {
  lines: [],
  start: 0,
  pitch: EDGE_DEFAULT_PITCH,
  tall: 0,
  hidden: 0,
  scrolled: 0,
  room: EDGE_CARD_MAX_ROOM,
};

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/** The typical distance between rows: the median gap, rounded to 1/32 px. */
export function medianRowPitch(mids: readonly number[]): number {
  const gaps = mids
    .slice(1)
    .map((mid, index) => mid - mids[index]!)
    .filter((gap) => gap > 0)
    .sort((a, b) => a - b);
  return Math.round((gaps[Math.floor((gaps.length - 1) / 2)] ?? EDGE_DEFAULT_PITCH) * 32) / 32;
}

/** Height the lines may take in a column `height` px tall: at most 70% of it, clear of the end buttons, whole steps. */
export function edgeLinesRoom(height: number, ends: boolean): number {
  const free = Math.max(0, Math.min(height * 0.7, ends ? height - 2 * EDGE_END_ROOM - EDGE_LINE_STEP : height));
  return Math.min(EDGE_CARD_MAX_ROOM, Math.floor(free / EDGE_LINE_STEP) * EDGE_LINE_STEP);
}

/** What one row of the list looks like, measured inside the card (unscaled px). */
export interface EdgeRowMeasure {
  /** Middle of the row from the card's top, scroll offset included. */
  mid: number;
  /** Left of the row from the card's left. */
  left: number;
  length: number;
  current: boolean;
}

/** What {@link edgeLinesLayout} reads from the page. */
export interface EdgeLinesMeasure {
  rows: readonly EdgeRowMeasure[];
  /** The card's height. */
  tall: number;
  hidden: number;
  scrolled: number;
  /** Height of the column the lines sit in. */
  height: number;
  /** End buttons sit above and below the lines. */
  ends: boolean;
}

/**
 * The layout from what was measured. Each middle is snapped so that, once
 * the card is shrunk, the lines fall on whole steps around the card's middle
 * (they stay crisp and evenly spaced even when rows are not).
 */
export function edgeLinesLayout(measure: EdgeLinesMeasure): EdgeLinesLayout {
  const { rows } = measure;
  const pitch = medianRowPitch(rows.map((row) => row.mid));
  const snap = EDGE_LINE_STEP / pitch;
  const middle = (measure.tall + measure.hidden) / 2;
  return {
    lines: rows.map((row) => ({ mid: middle + Math.round((row.mid - middle) * snap) / snap, length: row.length, current: row.current })),
    start: rows.length === 0 ? 0 : Math.round(Math.min(...rows.map((row) => row.left))),
    pitch,
    tall: measure.tall,
    hidden: measure.hidden,
    scrolled: measure.scrolled,
    room: edgeLinesRoom(measure.height, measure.ends),
  };
}

/**
 * How the closed card is shrunk and shifted so its rows become lines
 * `EDGE_LINE_STEP` apart, centred in the room. When they need more than the
 * room, they slide (in whole steps) so the current one stays inside it.
 */
export function edgeLinesGeometry(layout: EdgeLinesLayout): EdgeLinesGeometry {
  const scale = EDGE_LINE_STEP / layout.pitch;
  const whole = layout.tall + layout.hidden;
  const spill = Math.max(0, Math.ceil((whole * scale - layout.room) / 2 / EDGE_LINE_STEP) * EDGE_LINE_STEP);
  const currentIndex = layout.lines.findLastIndex((line) => line.current);
  const along = currentIndex < 0 || layout.lines.length < 2 ? 0 : currentIndex / (layout.lines.length - 1);
  const slide = spill - Math.round((2 * spill * along) / EDGE_LINE_STEP) * EDGE_LINE_STEP;
  return {
    scale,
    whole,
    spill,
    slide,
    nudge: EDGE_LINES_LEFT - EDGE_DOOR_REACH - scale * layout.start,
    shift: scale * (layout.scrolled - layout.hidden / 2) + slide,
    currentMid: layout.lines[currentIndex]?.mid ?? 0,
  };
}

/**
 * Where to scroll the list as the card opens: the row under the pointer
 * (`pointerY` from the column's middle) where the open card puts it, or the
 * current row in the middle when the card opens from the keyboard or a tap
 * (`null`). Near the current row it stays in view; the result snaps to a row
 * or to either end.
 */
export function edgeOpenScrollTop(layout: EdgeLinesLayout, pointerY: number | null): number {
  const geometry = edgeLinesGeometry(layout);
  const aimed = pointerY === null ? geometry.currentMid : (pointerY - geometry.slide) / geometry.scale + geometry.whole / 2;
  let top = pointerY === null ? aimed - layout.tall / 2 : aimed - layout.tall / 2 - pointerY;
  if (Math.abs(aimed - geometry.currentMid) <= layout.tall - 2 * layout.pitch) {
    top = clamp(top, geometry.currentMid + layout.pitch - layout.tall, geometry.currentMid - layout.pitch);
  }
  if (top < layout.pitch / 2) return 0;
  if (top > layout.hidden - layout.pitch / 2) return layout.hidden;
  return layout.lines.reduce((best, line) => (Math.abs(line.mid - top) < Math.abs(best - top) ? line.mid : best), 0);
}

/** A line's opacity: past the room, lines fade out toward the end that has more beyond it. */
export function edgeLineOpacity(layout: EdgeLinesLayout, mid: number): number {
  const geometry = edgeLinesGeometry(layout);
  if (geometry.spill === 0) return 1;
  const at = (mid - geometry.whole / 2) * geometry.scale + geometry.slide;
  const more = at < 0 ? geometry.slide < geometry.spill : geometry.slide > -geometry.spill;
  return more ? clamp((layout.room / 2 - Math.abs(at)) / (3 * EDGE_LINE_STEP), 0, 1) : 1;
}

/** One layer of the open card. */
export type EdgeLayer = 'surface' | 'lines' | 'list';

/** When a layer fades during the morph: its target opacity, and the start and end of the fade (fractions of the morph). */
export type EdgeFade = [to: number, start: number, end: number];

/**
 * When each layer fades during the open or close morph. Opening, the lines
 * go and the surface comes early (sooner the smaller the closed card is),
 * the list a little later; closing reverses that, so the list is gone before
 * the card is small.
 */
export function edgeFadeTimings(scale: number, phase: 'opening' | 'closing'): Record<EdgeLayer, EdgeFade> {
  const lead = Math.min(0.5, ((EDGE_FADE_RATIO - 1) * scale) / (1 - scale));
  return phase === 'opening'
    ? { surface: [1, 0, lead], lines: [0, 0, lead], list: [1, 0.6 * lead, lead + 0.2] }
    : { surface: [0, 1 - lead - 0.04, 1 - 0.4 * lead], lines: [1, 1 - lead, 1 - 0.1 * lead], list: [0, 1 - lead - 0.12, 1 - 0.6 * lead] };
}

/**
 * Opacity keyframes for one layer: holding `from` until the fade starts (or
 * until `at`, where a reversed morph picks up), then fading to the target
 * over the fade's length.
 */
export function edgeFadeKeyframes(from: number, at: number, [to, start, end]: EdgeFade): Keyframe[] {
  const begin = Math.max(start, at);
  return [
    { opacity: from, offset: 0 },
    { opacity: from, offset: begin },
    { opacity: to, offset: Math.min(1, begin + end - start) },
    { opacity: to, offset: 1 },
  ];
}

/**
 * The time (a fraction of the morph) at which the morph's easing has
 * reached `progress`: a morph reversed halfway starts from there, so the
 * card turns back from where it is instead of jumping.
 */
export function easedTimeAt(progress: number): number {
  const [x1, y1, x2, y2] = EDGE_EASING_POINTS;
  const bezier = (t: number, a: number, b: number): number => 3 * (1 - t) ** 2 * t * a + 3 * (1 - t) * t ** 2 * b + t ** 3;
  let low = 0;
  let high = 1;
  for (let step = 0; step < 24; step++) {
    const mid = (low + high) / 2;
    if (bezier(mid, y1, y2) < progress) low = mid;
    else high = mid;
  }
  return bezier(low, x1, x2);
}
