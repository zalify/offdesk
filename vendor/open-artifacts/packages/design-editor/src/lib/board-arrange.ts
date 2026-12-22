/**
 * Arranging artboards: Tidy up lines selected artboards up in rows and
 * columns with even gaps, and Move takes artboards and notes to another page.
 * Notes near an artboard travel with it.
 */

import { intersects, pageOf, type Canvas, type CanvasNote, type Rect } from '@openartifactsai/design-core';

/** Gaps Tidy up leaves between artboards side by side, and between rows. */
export const TIDY_GAP = { x: 80, y: 120 } as const;
/** How far a note may sit from an artboard and still belong to it. */
export const NOTE_REACH = 320;
/** The room a group moved to a page keeps from what is already there. */
export const PAGE_MOVE_GAP = 160;
/** How far a line may reach into an artboard's span and still run between two artboards. */
const CONNECTOR_SLACK = 20;

/** Where a note is drawn: its box as measured on the page when it has been. */
type NoteBox = (note: CanvasNote, id: string) => Rect;

const DECOR = new Set(['line', 'arrow', 'pen', 'rect', 'oval']);
const CONNECTORS = new Set(['line', 'arrow']);

const right = (box: Rect) => box.x + box.w;
const bottom = (box: Rect) => box.y + box.h;
/** Overlapping, or meeting at an edge. */
const touches = (a: Rect, b: Rect): boolean => !(right(a) < b.x || right(b) < a.x || bottom(a) < b.y || bottom(b) < a.y);
const covers = (outer: Rect, inner: Rect): boolean => outer.x <= inner.x && outer.y <= inner.y && right(inner) <= right(outer) && bottom(inner) <= bottom(outer);

/** The gap between two boxes, 0 when they touch or overlap. */
function gapBetween(a: Rect, b: Rect): number {
  const dx = Math.max(0, a.x - (b.x + b.w), b.x - (a.x + a.w));
  const dy = Math.max(0, a.y - (b.y + b.h), b.y - (a.y + a.h));
  return Math.hypot(dx, dy);
}

interface Board extends Rect {
  path: string;
}

/** The selected artboards Tidy up arranges: framed, unlocked, on the page of the first of them. */
export function tidyCandidates(canvas: Canvas, paths: readonly string[]): Board[] {
  const boards = paths.flatMap((path) => {
    const entry = canvas.boards[path];
    return entry && !entry.frameless && !entry.locked ? [{ path, x: entry.x, y: entry.y, w: entry.w, h: entry.h }] : [];
  });
  const page = boards.length ? pageOf(canvas, canvas.boards[boards[0]!.path]!) : null;
  return boards.filter((board) => pageOf(canvas, canvas.boards[board.path]!) === page);
}

/** Whether Tidy up applies: two or more artboards to arrange. */
export const canTidy = (canvas: Canvas, paths: readonly string[]): boolean => tidyCandidates(canvas, paths).length > 1;

export interface Arrangement {
  boards: Record<string, { x: number; y: number }>;
  notes: Record<string, { x: number; y: number }>;
}

/** A block being laid out: its extent around where it is put, and how to put it. */
interface Block {
  left: number;
  right: number;
  top: number;
  bottom: number;
  boards: Board[];
  put(x: number, y: number): void;
}

type Axis = 'x' | 'y';
const sizeOf = (axis: Axis) => (axis === 'x' ? 'w' : 'h');

/**
 * Splits boxes into bands along an axis: a box starts a new band when it
 * begins after every box so far ends. `slack` (0 to ½) lets boxes overlap by
 * that share of their size and still count as apart.
 */
function bands<T extends Rect>(items: readonly T[], axis: Axis, slack: number): T[][] {
  const size = sizeOf(axis);
  const start = (item: T) => item[axis] + item[size] * slack;
  const out: T[][] = [];
  let reach = -Infinity;
  for (const item of [...items].sort((a, b) => start(a) - start(b))) {
    if (!out.length || start(item) >= reach) out.push([item]);
    else out[out.length - 1]!.push(item);
    reach = Math.max(reach, item[axis] + item[size] * (1 - slack));
  }
  return out;
}

/** Looser and looser readings of "apart", tried in turn until the artboards split. */
const SLACKS = [0, 0.1, 0.2, 0.3, 0.4, 0.49];

/**
 * How a group of artboards splits: into rows stacked down the page, or columns
 * side by side. Rows win when each of them starts near the group's left edge
 * (less than half its narrowest artboard in). Artboards that never split go
 * in one row, left to right.
 */
function splitOf(group: readonly Board[]): { axis: Axis; parts: Board[][] } {
  const leftEdge = Math.min(...group.map((board) => board.x));
  const nearLeft = (row: readonly Board[]) => {
    const start = Math.min(...row.map((board) => board.x));
    const narrowest = Math.min(...row.map((board) => board.w));
    return start - leftEdge < narrowest / 2;
  };
  for (const slack of SLACKS) {
    const rows = bands(group, 'y', slack);
    if (rows.length > 1 && rows.every(nearLeft)) return { axis: 'y', parts: rows };
    const columns = bands(group, 'x', slack);
    if (columns.length > 1) return { axis: 'x', parts: columns };
    if (rows.length > 1) return { axis: 'y', parts: rows };
  }
  const byPlace = [...group].sort((a, b) => a.x - b.x || a.y - b.y);
  return { axis: 'x', parts: byPlace.map((board) => [board]) };
}

/**
 * Where Tidy up puts the selected artboards and the notes that belong to
 * them; `null` when they are already tidy, `'blocked'` when an artboard would
 * land on one that is not selected.
 */
export function tidyBoards(canvas: Canvas, paths: readonly string[], noteBox: NoteBox): Arrangement | 'blocked' | null {
  const chosen = tidyCandidates(canvas, paths);
  if (chosen.length < 2) return null;
  const page = pageOf(canvas, canvas.boards[chosen[0]!.path]!);
  const framedHere: Board[] = Object.entries(canvas.boards)
    .filter(([, entry]) => !entry.frameless && pageOf(canvas, entry) === page)
    .map(([path, entry]) => ({ path, x: entry.x, y: entry.y, w: entry.w, h: entry.h }));

  // Notes near an artboard go with it; text and pictures widen its room, drawings don't.
  const followers = new Map<string, { id: string; box: Rect; room: boolean }[]>();
  const connectors: Rect[] = [];
  for (const [id, note] of Object.entries(canvas.notes)) {
    if (note.locked || pageOf(canvas, note) !== page) continue;
    const box = noteBox(note, id);
    if (framedHere.some((board) => covers(box, board))) continue;
    if (note.kind && CONNECTORS.has(note.kind)) connectors.push(box);
    const score = (board: Board) => gapBetween(board, box) + Math.abs(board.x - box.x) / 4;
    let nearest = framedHere[0]!;
    for (const board of framedHere) if (score(board) < score(nearest)) nearest = board;
    if (gapBetween(nearest, box) > NOTE_REACH) continue;
    const list = followers.get(nearest.path) ?? [];
    list.push({ id, box, room: !(note.kind && DECOR.has(note.kind)) });
    followers.set(nearest.path, list);
  }

  const placed = new Map<string, { x: number; y: number }>();
  const leaf = (board: Board): Block => {
    const room = (followers.get(board.path) ?? []).filter((note) => note.room).map((note) => note.box);
    const narrow = room.filter((box) => box.w <= board.w);
    return {
      left: Math.min(0, ...narrow.map((box) => box.x - board.x)),
      right: Math.max(board.w, ...narrow.map((box) => box.x + box.w - board.x)),
      top: Math.min(0, ...room.map((box) => box.y - board.y)),
      bottom: Math.max(board.h, ...room.map((box) => box.y + box.h - board.y)),
      boards: [board],
      put: (x, y) => placed.set(board.path, { x, y }),
    };
  };

  /** Lays blocks out one after another along an axis. */
  const line = (blocks: Block[], axis: Axis): Block => {
    const size = sizeOf(axis);
    const [lead, tail] = axis === 'x' ? (['left', 'right'] as const) : (['top', 'bottom'] as const);
    const startOf = (block: Block) => Math.min(...block.boards.map((board) => board[axis]));
    const endOf = (block: Block) => Math.max(...block.boards.map((board) => board[axis] + board[size]));
    const linked = (before: Block, after: Block) =>
      connectors.some((box) => box[axis] >= endOf(before) - CONNECTOR_SLACK && box[axis] + box[size] <= startOf(after) + CONNECTOR_SLACK);
    const offsets: number[] = [];
    blocks.forEach((block, i) => {
      if (i === 0) {
        offsets.push(0);
        return;
      }
      const before = blocks[i - 1]!;
      const packed = offsets[i - 1]! + before[tail] + TIDY_GAP[axis] - block[lead];
      // A line drawn between two artboards keeps its room.
      const kept = linked(before, block) ? offsets[i - 1]! + startOf(block) - startOf(before) : -Infinity;
      offsets.push(Math.max(packed, kept));
    });
    const along = (edge: 'left' | 'right' | 'top' | 'bottom', shifted: boolean, pick: (...values: number[]) => number) =>
      pick(...blocks.map((block, i) => block[edge] + (shifted ? offsets[i]! : 0)));
    const onX = axis === 'x';
    return {
      left: along('left', onX, Math.min),
      right: along('right', onX, Math.max),
      top: along('top', !onX, Math.min),
      bottom: along('bottom', !onX, Math.max),
      boards: blocks.flatMap((block) => block.boards),
      put: (x, y) => blocks.forEach((block, i) => block.put(x + (onX ? offsets[i]! : 0), y + (onX ? 0 : offsets[i]!))),
    };
  };

  const arrange = (group: Board[]): Block => {
    if (group.length === 1) return leaf(group[0]!);
    const split = splitOf(group);
    return line(split.parts.map(arrange), split.axis);
  };

  arrange(chosen).put(Math.min(...chosen.map((board) => board.x)), Math.min(...chosen.map((board) => board.y)));

  const others = Object.entries(canvas.boards)
    .filter(([path, entry]) => !placed.has(path) && pageOf(canvas, entry) === page)
    .map(([, entry]) => entry);
  const lands = (board: Board) => ({ ...board, ...placed.get(board.path)! });
  if (chosen.some((board) => others.some((other) => intersects(lands(board), other) && !intersects(board, other)))) return 'blocked';

  const out: Arrangement = { boards: {}, notes: {} };
  for (const board of chosen) {
    const at = placed.get(board.path)!;
    const to = { x: Math.round(at.x), y: Math.round(at.y) };
    const dx = to.x - board.x;
    const dy = to.y - board.y;
    if (!dx && !dy) continue;
    out.boards[board.path] = to;
    for (const note of followers.get(board.path) ?? []) {
      const from = canvas.notes[note.id]!;
      out.notes[note.id] = { x: Math.round(from.x + dx), y: Math.round(from.y + dy) };
    }
  }
  return Object.keys(out.boards).length ? out : null;
}

/** The canvas with an arrangement applied. */
export function applyArrangement(canvas: Canvas, arrangement: Arrangement): Canvas {
  const boards = { ...canvas.boards };
  for (const [path, at] of Object.entries(arrangement.boards)) boards[path] = { ...boards[path]!, ...at };
  const notes = { ...canvas.notes };
  for (const [id, at] of Object.entries(arrangement.notes)) notes[id] = { ...notes[id]!, ...at };
  return { ...canvas, boards, notes };
}

/**
 * How far right a group moved to `page` shifts: past what already sits in its
 * band there, or not at all when it lands on empty canvas.
 */
export function pageMoveShift(canvas: Canvas, boards: readonly string[], notes: readonly string[], page: string, noteBox: NoteBox): number {
  const moving = new Set(boards);
  const movingNotes = new Set(notes);
  const boxes = [...boards.flatMap((path) => (canvas.boards[path] ? [canvas.boards[path]!] : [])), ...notes.flatMap((id) => (canvas.notes[id] ? [noteBox(canvas.notes[id]!, id)] : []))];
  if (!boxes.length) return 0;
  const x = Math.min(...boxes.map((box) => box.x));
  const y = Math.min(...boxes.map((box) => box.y));
  const group = { x, y, w: Math.max(...boxes.map((box) => box.x + box.w)) - x, h: Math.max(...boxes.map((box) => box.y + box.h)) - y };
  const there = [
    ...Object.entries(canvas.boards).filter(([path, entry]) => !moving.has(path) && pageOf(canvas, entry) === page).map(([, entry]) => entry as Rect),
    ...Object.entries(canvas.notes).filter(([id, note]) => !movingNotes.has(id) && pageOf(canvas, note) === page).map(([id, note]) => noteBox(note, id)),
  ];
  const inBand = there.filter((box) => touches(box, { ...group, x: box.x }));
  if (!inBand.some((box) => touches(box, group))) return 0;
  return Math.round(Math.max(...inBand.map((box) => box.x + box.w)) + PAGE_MOVE_GAP - x);
}

/**
 * Artboards and notes moved to `page`, shifted clear of what is there. A moved
 * note leaves the groups it shared with notes that stay.
 */
export function moveToPage(canvas: Canvas, boards: readonly string[], notes: readonly string[], page: string, noteBox: NoteBox): Canvas {
  const dx = pageMoveShift(canvas, boards, notes, page, noteBox);
  const moving = new Set(notes);
  const staying = new Set(Object.entries(canvas.notes).flatMap(([id, note]) => (moving.has(id) ? [] : (note.groups ?? []))));
  const nextBoards = { ...canvas.boards };
  for (const path of boards) if (nextBoards[path]) nextBoards[path] = { ...nextBoards[path]!, page, x: nextBoards[path]!.x + dx };
  const nextNotes = { ...canvas.notes };
  for (const id of notes) {
    const note = nextNotes[id];
    if (!note) continue;
    const { groups, ...rest } = note;
    const kept = (groups ?? []).filter((group) => !staying.has(group));
    nextNotes[id] = { ...rest, page, x: note.x + dx, ...(kept.length ? { groups: kept } : {}) };
  }
  return { ...canvas, boards: nextBoards, notes: nextNotes };
}

/**
 * For a step that took artboards or notes to another page: the page undoing it
 * shows (where they were) and the page redoing it shows (where they went).
 */
export function pagesOfMove(before: Canvas, after: Canvas): { undo: string; redo: string } | null {
  const crossed = <T extends { page?: string }>(was: Record<string, T>, now: Record<string, T>) => {
    for (const [key, item] of Object.entries(now)) {
      const earlier = was[key];
      if (!earlier) continue;
      // A canvas without pages has one, unnamed: the other side's first page.
      const from = pageOf(before, earlier) ?? pageOf(after, earlier);
      const to = pageOf(after, item) ?? pageOf(before, item);
      if (from !== null && to !== null && from !== to) return { undo: from, redo: to };
    }
    return null;
  };
  return crossed(before.boards, after.boards) ?? crossed(before.notes, after.notes);
}
