/**
 * Paper edges under lines on a dark board: a line that lies over a styled
 * drawing gets a band of the paper's color around it (`LINE_EDGE` on each
 * side) so it reads against the drawing. A light board has none; on a dark
 * one the drawings that count are those shown in a style (not plain).
 * Lines still being drawn, by anyone, get the
 * edge whenever such a drawing is on the board.
 */

import { elementBounds, isDrawingStyle, type BoardElement, type Box, type ColorScheme } from '@openartifactsai/whiteboard-core';

/** How far the paper edge reaches past a line on each side, board units. */
export const LINE_EDGE = 1.5;

const NO_BOXES: readonly Box[] = [];
const boxesOf = new WeakMap<readonly BoardElement[], readonly Box[]>();

/** The bounds of the styled drawings lines get an edge over (none on a light board). */
export function styledDrawingBoxes(elements: readonly BoardElement[], scheme: ColorScheme): readonly Box[] {
  if (scheme === 'light') return NO_BOXES;
  const known = boxesOf.get(elements);
  if (known !== undefined) return known;
  const boxes: Box[] = [];
  for (const element of elements) {
    if (element.type !== 'image' || !isDrawingStyle(element.style) || element.style === 'plain') continue;
    const box = elementBounds(element);
    if (box !== undefined) boxes.push(box);
  }
  const found = boxes.length === 0 ? NO_BOXES : boxes;
  boxesOf.set(elements, found);
  return found;
}

/** Whether lines being drawn get a paper edge: on a dark board with a styled drawing anywhere on it. */
export function edgesLinesInHand(elements: readonly BoardElement[], scheme: ColorScheme): boolean {
  return styledDrawingBoxes(elements, scheme).length > 0;
}

/** Whether a box overlaps any of `boxes` (touching edges do not count). */
export function overlapsAnyBox(box: Box, boxes: readonly Box[]): boolean {
  return boxes.some((other) => box.x < other.x + other.w && other.x < box.x + box.w && box.y < other.y + other.h && other.y < box.y + box.h);
}
