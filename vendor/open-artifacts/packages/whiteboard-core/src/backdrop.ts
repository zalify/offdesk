/**
 * Text backdrops: a text element drawn over a note or a filled rectangle
 * reads against that fill, so the renderer picks its ink color from the
 * fill instead of the board paper. The backdrop is the topmost opaque
 * element under the text; it counts only when it is a note or a filled
 * rectangle that holds the whole text (rotation included).
 */

import { elementBounds, elementLayoutBox, rotatePointAround, type Box, type ElementMeasures } from './geometry.ts';
import { elementTurn, type BoardElement, type ElementId, type NoteElement, type ShapeElement } from './schema.ts';
import { noteFillColor, darkInkColor, shapeFillColor, strongerContrastColor, type ColorScheme } from './theme.ts';
import { drawingLookPaper, imageDrawingLook } from './drawn-svg/looks.ts';

/** Slack (board units) when deciding that text sits inside or overlaps a backdrop. */
export const TEXT_BACKDROP_TOLERANCE = 4;

/** True for elements that hide what is drawn under them. */
export function isOpaqueElement(element: BoardElement): boolean {
  return (
    element.type === 'note' ||
    (element.type === 'shape' && element.hollow !== true) ||
    ['image', 'html', 'table', 'link', 'timer', 'sticker'].includes(element.type)
  );
}

/** True for elements whose fill a text on top reads against: notes and filled rectangles. */
export function isTextBackdropElement(element: BoardElement): element is NoteElement | ShapeElement {
  return element.type === 'note' || (element.type === 'shape' && element.hollow !== true && (element.kind === 'rect' || element.kind === 'rounded'));
}

/**
 * True when every corner of `inner` (rotated by its turn) lies inside
 * `outer` (rotated by its turn), within {@link TEXT_BACKDROP_TOLERANCE}.
 */
export function isRotatedBoxInside(outer: BoardElement, outerBox: Box, inner: BoardElement, innerBox: Box): boolean {
  const innerCenter = { x: innerBox.x + innerBox.w / 2, y: innerBox.y + innerBox.h / 2 };
  const outerCenter = { x: outerBox.x + outerBox.w / 2, y: outerBox.y + outerBox.h / 2 };
  return [0, 1, 2, 3].every((corner) => {
    const point = rotatePointAround(
      rotatePointAround({ x: innerBox.x + (corner % 2) * innerBox.w, y: innerBox.y + (corner >> 1) * innerBox.h }, innerCenter, elementTurn(inner)),
      outerCenter,
      -elementTurn(outer),
    );
    return (
      Math.abs(point.x - outerCenter.x) <= outerBox.w / 2 + TEXT_BACKDROP_TOLERANCE && Math.abs(point.y - outerCenter.y) <= outerBox.h / 2 + TEXT_BACKDROP_TOLERANCE
    );
  });
}

/**
 * The fill color (hex) behind each text element that sits on a backdrop:
 * the topmost opaque element drawn before the text and overlapping it by
 * more than {@link TEXT_BACKDROP_TOLERANCE}, when that element is a
 * backdrop that holds the whole text. Given the board's `scheme`, a
 * drawing whose look lays paper behind it is a backdrop in that paper's tone.
 */
export function textBackdropColors(elements: readonly BoardElement[], measures?: ElementMeasures, scheme?: ColorScheme): Map<ElementId, string> {
  return new Map([...textBackdrops(elements, measures, scheme)].map(([id, backdrop]) => [id, backdrop.color]));
}

/** What a free text sits on. */
export interface TextBackdrop {
  /** The fill or paper color (hex). */
  color: string;
  /** A drawing's paper, rather than a note or a filled shape. */
  paper: boolean;
}

/** {@link textBackdropColors}, telling a drawing's paper from a note or shape. */
export function textBackdrops(elements: readonly BoardElement[], measures?: ElementMeasures, scheme?: ColorScheme): Map<ElementId, TextBackdrop> {
  const backdrops: Array<{ el: BoardElement; seen: Box }> = [];
  const backdropByTextId = new Map<ElementId, TextBackdrop>();
  for (const element of elements) {
    const bounds = element.type === 'text' || isOpaqueElement(element) ? elementBounds(element, measures) : undefined;
    if (bounds === undefined) continue;
    if (element.type !== 'text') {
      backdrops.push({ el: element, seen: bounds });
      continue;
    }
    for (let index = backdrops.length - 1; index >= 0; index--) {
      const { el: backdrop, seen } = backdrops[index]!;
      if (
        Math.min(bounds.x + bounds.w, seen.x + seen.w) - Math.max(bounds.x, seen.x) <= TEXT_BACKDROP_TOLERANCE ||
        Math.min(bounds.y + bounds.h, seen.y + seen.h) - Math.max(bounds.y, seen.y) <= TEXT_BACKDROP_TOLERANCE
      )
        continue;
      const backdropBox = elementLayoutBox(backdrop, measures);
      const textBox = elementLayoutBox(element, measures);
      const look = scheme !== undefined && backdrop.type === 'image' ? imageDrawingLook(backdrop) : undefined;
      const paper = look !== undefined && scheme !== undefined ? drawingLookPaper(look, scheme) : undefined;
      const inside = backdropBox !== undefined && textBox !== undefined && isRotatedBoxInside(backdrop, backdropBox, element, textBox);
      if (inside && paper !== undefined) backdropByTextId.set(element.id, { color: paper, paper: true });
      else if (inside && isTextBackdropElement(backdrop))
        backdropByTextId.set(element.id, { color: backdrop.type === 'shape' ? shapeFillColor(backdrop) : noteFillColor(backdrop.color), paper: false });
      break;
    }
  }
  return backdropByTextId;
}

/* -------------------------------------------------------------------------- */
/* Plates under a drawing                                                     */
/* -------------------------------------------------------------------------- */

/** The warm grey a drawing set on a light plate is drawn in on a dark board. */
export const GRAPHITE_INK = '#6f6a63';

type Boxed = BoardElement & { x: number; y: number; w: number; h: number };

function isBoxed(element: BoardElement): element is Boxed {
  return 'w' in element && 'h' in element;
}

function isSolidFilled(element: BoardElement): element is NoteElement | ShapeElement {
  return element.type === 'note' || (element.type === 'shape' && element.hollow !== true);
}

/**
 * True for what a drawing on top reads as set on: a picture, an embedded
 * page, or a note or filled shape light enough that graphite reads on it
 * better than the board's light ink.
 */
function isPlate(element: BoardElement): boolean {
  if (element.type === 'image' || element.type === 'html') return true;
  if (!isSolidFilled(element)) return false;
  const fill = element.type === 'shape' ? shapeFillColor(element) : noteFillColor(element.color);
  return strongerContrastColor(fill, darkInkColor(GRAPHITE_INK), GRAPHITE_INK) === GRAPHITE_INK;
}

/**
 * The plate a drawing sits on, if any: walking the elements drawn before
 * it, bottom to top, the last plate overlapping the square at its middle
 * (as wide as its shorter side) — unless a solid note or rectangle that
 * holds the whole square was drawn over that plate. Elements `counts`
 * turns down are passed over.
 */
export function drawingPlate(drawing: Boxed, elements: readonly BoardElement[], counts: (element: BoardElement) => boolean = () => true): BoardElement | undefined {
  const middle = { x: drawing.x + drawing.w / 2, y: drawing.y + drawing.h / 2 };
  const reach = Math.min(drawing.w, drawing.h) / 2;
  let plate: BoardElement | undefined;
  for (const element of elements) {
    if (element.id === drawing.id) break;
    if (!isBoxed(element) || !counts(element)) continue;
    const turn = elementTurn(element);
    const { x, y } = turn === 0 ? middle : rotatePointAround(middle, { x: element.x + element.w / 2, y: element.y + element.h / 2 }, -turn);
    const [left, top, right, bottom] = [x - reach, y - reach, x + reach, y + reach];
    if (right <= element.x || element.x + element.w <= left || bottom <= element.y || element.y + element.h <= top) continue;
    if (isPlate(element)) plate = element;
    else if (
      isSolidFilled(element) &&
      (element.type === 'note' || element.kind === 'rect' || element.kind === 'rounded') &&
      element.x <= left &&
      right <= element.x + element.w &&
      element.y <= top &&
      bottom <= element.y + element.h
    )
      plate = undefined;
  }
  return plate;
}
