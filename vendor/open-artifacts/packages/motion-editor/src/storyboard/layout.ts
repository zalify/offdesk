/** How the storyboard lays its scenes out, and which scene the keys move to. Pure. */

/** Space between scenes, and around the grid. */
export const BOARD_GAP = 16;
/** Space between scenes when each still sits beside its caption. */
export const BOARD_GAP_BESIDE = 4;
/** What a scene's caption and padding add under its still, until the page has drawn one to measure. */
export const CAPTION_ROOM = 31;
/** A scene's padding left and right, until measured. */
export const CELL_PADDING = 8;
/** Most scenes in a row. */
const MOST_COLUMNS = 12;
/** Stills are drawn with at most this many pixels. */
const STILL_PIXELS = 409_600;
/** The share of a scene where its still is taken. */
export const STILL_AT = 0.6;

export interface BoardBox {
  width: number;
  /** 0 while not measured: the grid is laid out by width alone. */
  height: number;
  /** Height a scene adds under its still: caption, gap, padding. */
  caption?: number;
  /** A scene's padding left and right. */
  padding?: number;
  /** The page's text size over the usual 16 px. */
  textScale?: number;
}

export interface BoardLayout {
  columns: number;
  /** Width of each scene. */
  cell: number;
  /** Every scene fits without scrolling. */
  fits: boolean;
  /** In a box too short for a still over its caption: the still's width, beside the caption. */
  beside?: number;
  /** How many lines the caption beside a still may take. */
  lines?: 1 | 2;
}

/** The narrowest a scene gets before the grid scrolls instead: by the film's shape, larger with larger text. */
export function leastCell(ratio: number, textScale = 1): number {
  const base = ratio >= 1.25 ? 136 : ratio <= 0.8 ? 104 : 120;
  return Math.round(base * Math.max(1, textScale));
}

/** Stills keep the film's shape, kept between very tall and very wide. */
export const boardRatio = (ratio: number): number => Math.min(2.5, Math.max(0.4, ratio));

/** The box's own height left for the grid, under its padding. */
export const innerHeight = (offsetHeight: number, clientHeight: number): number => (offsetHeight > 0 ? Math.max(1, clientHeight - 2 * BOARD_GAP) : 0);

/** The columns and scene width for `count` scenes of shape `ratio` in `box`. */
export function boardLayout(box: BoardBox, ratio: number, count: number): BoardLayout {
  const { width, height } = box;
  const caption = box.caption ?? CAPTION_ROOM;
  const padding = box.padding ?? CELL_PADDING;
  if (count <= 0 || !(width > 0)) return { columns: 1, cell: Math.max(0, Math.floor(width)), fits: false };
  const tallest = Math.min(MOST_COLUMNS, count);
  /** How wide a scene can be in `columns` columns. */
  const across = (columns: number): number => (width - BOARD_GAP * (columns - 1)) / columns;
  /** How wide a scene can be with `rows` rows filling the height. */
  const down = (rows: number): number => {
    if (!(height > 0)) return Number.POSITIVE_INFINITY;
    const rowHeight = (height - BOARD_GAP * (rows - 1)) / rows;
    return (rowHeight - caption) * ratio + padding;
  };
  const least = leastCell(ratio, box.textScale);

  let bestColumns = 1;
  let bestCell = Number.NEGATIVE_INFINITY;
  for (let columns = 1; columns <= tallest; columns += 1) {
    const cell = Math.min(across(columns), down(Math.ceil(count / columns)));
    if (cell <= bestCell + 0.5) continue;
    bestColumns = columns;
    bestCell = cell;
  }
  if (height > 0 && bestCell >= least) return { columns: bestColumns, cell: Math.floor(bestCell), fits: true };

  const roomFor = Math.floor((width + BOARD_GAP) / (least + BOARD_GAP));
  const most = Math.max(1, Math.min(tallest, roomFor));
  const even = Math.ceil(count / Math.ceil(count / most));
  const scrolled = Math.min(across(even), Math.max(least, down(1)));
  if (!(height > 0) || down(1) >= Math.min(least, across(even))) return { columns: even, cell: Math.floor(scrolled), fits: false };

  return besideLayout(width, height, ratio, count, { caption, padding, least, tallest });
}

/** A box too short for a still over its caption: each still beside its caption, in as many columns as fit. */
function besideLayout(
  width: number,
  height: number,
  ratio: number,
  count: number,
  { caption, padding, least, tallest }: { caption: number; padding: number; least: number; tallest: number },
): BoardLayout {
  // The grid's own padding shrinks beside, so these use the room it gives back.
  const regained = 2 * (BOARD_GAP - BOARD_GAP_BESIDE);
  const wide = width + regained;
  const high = height + regained;
  const still = Math.floor(Math.max(8, Math.min((high - padding) * ratio, wide / 3)));
  const fit = Math.floor((wide + BOARD_GAP_BESIDE) / (still + least + BOARD_GAP_BESIDE));
  const columns = Math.max(1, Math.min(tallest, count, fit));
  const lines = 2 * (caption - padding) <= high - padding ? 2 : 1;
  return { columns, cell: Math.floor((wide - BOARD_GAP_BESIDE * (columns - 1)) / columns), fits: false, beside: still, lines };
}

/** How wide to draw a scene's still: 640 px for big scenes on a sharp screen, else 320, kept under a pixel count. */
export function stillWidth(cell: number, pixelRatio: number, coarse: boolean, ratio = 16 / 9): number {
  const sharp = Math.min(2, Math.max(1, pixelRatio));
  const wanted = !coarse && cell * sharp > 360 ? 640 : 320;
  const capped = Math.floor(Math.sqrt(STILL_PIXELS * (ratio > 0 ? ratio : 1)));
  return Math.max(64, Math.min(wanted, capped));
}

const MOVES: Readonly<Record<string, (at: number, columns: number, last: number, step: number) => number>> = {
  ArrowRight: (at, _columns, _last, step) => at + step,
  ArrowLeft: (at, _columns, _last, step) => at - step,
  ArrowDown: (at, columns) => at + columns,
  ArrowUp: (at, columns) => at - columns,
  Home: () => 0,
  End: (_at, _columns, last) => last,
};

/** Whether `key` is one the board moves by, handled even where it can go no further. */
export const isBoardMoveKey = (key: string): boolean => key in MOVES;

/** The scene `key` moves to from `index` in a grid `columns` wide, or `null`; right-to-left flips the side arrows. */
export function boardKeyTarget(key: string, index: number, count: number, columns: number, rtl = false): number | null {
  const move = MOVES[key];
  if (move === undefined) return null;
  const next = move(index, columns, count - 1, rtl ? -1 : 1);
  return next >= 0 && next < count ? next : null;
}
