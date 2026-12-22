/**
 * Highlights under a note's words. A highlight drawn over a sticky note
 * also paints the part of it that crosses the note on the note's paper,
 * below the words: on a light board a white patch, so the highlight shows
 * its own color over the note's (none when the note is that color
 * already); on a dark board the highlight's own color (white when the
 * note is that color), so the words stay on top of it.
 */

import { highlighterLine, sweptHighlighterLine } from './brush-strokes.ts';
import { boxCenter, elementBounds, elementLayoutBox, rotatePointAround, rotatedBoundingBox, unionBounds, type Box, type ElementMeasures } from './geometry.ts';
import { elementTurn, type BoardElement, type ElementId, type NoteElement, type StrokeElement } from './schema.ts';
import { brushInkColor, fillTone, highlighterPalette, type ColorScheme } from './theme.ts';

/** One highlight's paint on a note: its outline in the highlight's own coordinates, the fill, and the matrix placing it on the note's paper. */
export interface NoteUnderlay {
  d: string;
  fill: string;
  at: readonly [number, number, number, number, number, number];
}

/** Each note's underlays, bottom first. */
export type NoteUnderlays = ReadonlyMap<ElementId, readonly NoteUnderlay[]>;

/** The most underlays drawn on one note, and on the whole board. */
export const UNDERLAYS_MOST = { onNote: 12, onBoard: 1000 } as const;

const NO_UNDERLAYS: NoteUnderlays = new Map();

/** The paper patch under a highlight on a note of another color. */
const UNDERLAY_PAPER = '#fff';

/** The named highlighter ink each note color matches. */
const NOTE_HIGHLIGHT_INKS: Readonly<Record<string, string>> = {
  yellow: 'ink',
  pink: 'terracotta',
  peach: 'terracotta',
  blue: 'blue',
  green: 'green',
  purple: 'purple',
};

/** Steps along a highlighter line looked at together before each step is. */
const LINE_CHUNK = 32;

/** Whether the span from `a0` to `a1` (either way round) shares a point with `low`..`high`. */
const spanMeets = (a0: number, a1: number, low: number, high: number): boolean => Math.max(Math.min(a0, a1), low) <= Math.min(Math.max(a0, a1), high);

const boxesMeet = (a: Box, b: Box): boolean => spanMeets(a.x, a.x + a.w, b.x, b.x + b.w) && spanMeets(a.y, a.y + a.h, b.y, b.y + b.h);

const thousandth = (value: number): number => Math.round(value * 1000) / 1000 + 0;

/** What a highlight drawn `ink` paints under a note's words, or `undefined` for nothing. */
export function underlayFill(note: NoteElement, ink: string, scheme: ColorScheme): string | undefined {
  const drawn = ink.toLowerCase();
  const named = NOTE_HIGHLIGHT_INKS[note.color];
  const tone = fillTone(note.color);
  const toneInk = tone === undefined ? undefined : highlighterPalette().find((entry) => entry.tone === tone)?.ink;
  const same =
    (named !== undefined && brushInkColor('highlighter', named, 'light') === drawn) || (toneInk !== undefined && brushInkColor('highlighter', toneInk, scheme).toLowerCase() === drawn);
  if (scheme === 'dark') return same ? UNDERLAY_PAPER : ink;
  return same ? undefined : UNDERLAY_PAPER;
}

const lineChunks = new WeakMap<readonly [number, number][], Box[]>();

/** Boxes around each run of {@link LINE_CHUNK} steps of a line. */
function chunkBoxes(line: readonly [number, number][]): Box[] {
  const known = lineChunks.get(line);
  if (known !== undefined) return known;
  const boxes = Array.from(
    { length: Math.ceil(line.length / LINE_CHUNK) },
    (_, index) => unionBounds(line.slice(index * LINE_CHUNK, (index + 1) * LINE_CHUNK + 1).map(([x, y]) => ({ x, y, w: 0, h: 0 })))!,
  );
  lineChunks.set(line, boxes);
  return boxes;
}

const lines = new WeakMap<readonly number[], [number, number][]>();

function strokeLine(points: readonly number[]): [number, number][] {
  const known = lines.get(points);
  if (known !== undefined) return known;
  const line = highlighterLine(points);
  lines.set(points, line);
  return line;
}

/** The outline of the stretches of a highlight that cross a note (`noteBounds`), in the highlight's coordinates. */
function crossingOutline(stroke: StrokeElement, strokeBox: Box, noteBounds: Box): string {
  const turn = elementTurn(stroke);
  const line = strokeLine(stroke.points);
  const half = stroke.width / 2;
  const center = rotatePointAround(boxCenter(noteBounds), boxCenter(strokeBox), -turn);
  const near = rotatedBoundingBox({ ...noteBounds, x: center.x - noteBounds.w / 2 - stroke.x, y: center.y - noteBounds.h / 2 - stroke.y }, -turn);
  const [left, top, right, bottom] = [near.x - half, near.y - half, near.x + near.w + half, near.y + near.h + half];
  const reach: Box = { x: left, y: top, w: right - left, h: bottom - top };
  if (line.length === 0) return '';
  const chunks = chunkBoxes(line);
  const steps = Math.max(1, line.length - 1);
  let d = '';
  let runFrom: number | undefined;
  const endRun = (at: number): void => {
    if (runFrom !== undefined) d += sweptHighlighterLine(line.slice(runFrom, at + 1), stroke.width);
    runFrom = undefined;
  };
  for (let step = 0; step < steps; step++) {
    if (runFrom === undefined && step % LINE_CHUNK === 0 && !boxesMeet(chunks[step / LINE_CHUNK]!, reach)) {
      step += LINE_CHUNK - 1;
      continue;
    }
    const [x0, y0] = line[step]!;
    const [x1, y1] = line[Math.min(step + 1, line.length - 1)]!;
    if (spanMeets(x0, x1, left, right) && spanMeets(y0, y1, top, bottom)) runFrom ??= step;
    else endRun(step);
  }
  endRun(steps);
  return d;
}

/** The matrix taking a highlight's own coordinates to the paper of a note (`noteBox` its layout box). */
function paperMatrix(stroke: StrokeElement, strokeBox: Box, note: NoteElement, noteBox: Box): NoteUnderlay['at'] {
  const strokeCenter = boxCenter(strokeBox);
  const noteCenter = boxCenter(noteBox);
  const paperTurn = (-(note.tilt + elementTurn(note)) * Math.PI) / 180;
  const relative = ((elementTurn(stroke) - note.tilt - elementTurn(note)) * Math.PI) / 180;
  const [cos, sin] = [Math.cos(relative), Math.sin(relative)];
  const dx = strokeCenter.x - noteCenter.x;
  const dy = strokeCenter.y - noteCenter.y;
  const onPaper = { x: noteBox.w / 2 + dx * Math.cos(paperTurn) - dy * Math.sin(paperTurn), y: noteBox.h / 2 + dx * Math.sin(paperTurn) + dy * Math.cos(paperTurn) };
  const [ownX, ownY] = [strokeCenter.x - stroke.x, strokeCenter.y - stroke.y];
  return [thousandth(cos), thousandth(sin), thousandth(-sin), thousandth(cos), thousandth(onPaper.x - ownX * cos + ownY * sin), thousandth(onPaper.y - ownX * sin - ownY * cos)];
}

const placed = new WeakMap<StrokeElement, WeakMap<NoteElement, { h: number; d: string; at: NoteUnderlay['at'] }>>();

function placedUnderlay(stroke: StrokeElement, strokeBox: Box, note: NoteElement, noteBox: Box, noteBounds: Box): { d: string; at: NoteUnderlay['at'] } {
  const byNote = placed.get(stroke) ?? new WeakMap<NoteElement, { h: number; d: string; at: NoteUnderlay['at'] }>();
  const known = byNote.get(note);
  if (known?.h === noteBox.h) return known;
  const made = { h: noteBox.h, d: crossingOutline(stroke, strokeBox, noteBounds), at: paperMatrix(stroke, strokeBox, note, noteBox) };
  placed.set(stroke, byNote.set(note, made));
  return made;
}

const sameUnderlays = (a: readonly NoteUnderlay[], b: readonly NoteUnderlay[]): boolean =>
  a.length === b.length && a.every((each, index) => each.d === b[index]?.d && each.fill === b[index].fill && String(each.at) === String(b[index].at));

/**
 * The underlays of every note: the highlights drawn over it (above it in
 * drawing order, crossing it), bottom first, at most
 * {@link UNDERLAYS_MOST} of them. A note whose underlays did not change
 * keeps its list from `previous`.
 */
export function noteUnderlays(elements: readonly BoardElement[], scheme: ColorScheme, measures?: ElementMeasures, previous: NoteUnderlays = NO_UNDERLAYS): NoteUnderlays {
  const highlights = elements
    .flatMap((element, index) => {
      if (element.type !== 'stroke' || element.brush !== 'highlighter') return [];
      const box = elementLayoutBox(element);
      const bounds = elementBounds(element);
      return box === undefined || bounds === undefined ? [] : [{ stroke: element, z: index, box, bounds, ink: brushInkColor('highlighter', element.color, scheme) }];
    })
    .reverse();
  if (highlights.length === 0) return NO_UNDERLAYS;
  const underlays = new Map<ElementId, readonly NoteUnderlay[]>();
  const notes = elements.flatMap((element, index) => (element.type === 'note' ? [{ note: element, index }] : [])).reverse();
  let room: number = UNDERLAYS_MOST.onBoard;
  for (const { note, index } of notes) {
    if (room <= 0) break;
    const noteBox = elementLayoutBox(note, measures);
    const noteBounds = elementBounds(note, measures);
    if (noteBox === undefined || noteBounds === undefined) continue;
    const under: NoteUnderlay[] = [];
    for (const highlight of highlights) {
      if (highlight.z < index || under.length === UNDERLAYS_MOST.onNote) break;
      const fill = boxesMeet(highlight.bounds, noteBounds) ? underlayFill(note, highlight.ink, scheme) : undefined;
      if (fill === undefined) continue;
      const { d, at } = placedUnderlay(highlight.stroke, highlight.box, note, noteBox, noteBounds);
      if (d !== '') under.unshift({ d, fill, at });
    }
    room -= under.length;
    const before = previous.get(note.id);
    if (under.length > 0) underlays.set(note.id, before !== undefined && sameUnderlays(before, under) ? before : under);
  }
  return underlays;
}
