/**
 * The box a note or shape takes for a new text size. The box each one had
 * before a size change is remembered with the box it got, so switching back
 * while it still has that box restores the one it had; the box is then
 * fitted to the text. Shapes keep their center, notes their corner.
 */

import { fittedBoxPatch, type BoardTextSize, type ElementId, type NoteElement, type ShapeElement } from '@openartifactsai/whiteboard-core';

interface Extent {
  w: number;
  h: number;
}

/** What one size change did to an item's box. */
interface SizeChange {
  before: Extent;
  after: Extent;
}

/** The size changes remembered per item. */
export type TextSizeBoxes = Map<ElementId, SizeChange>;

/** Where and how big `element` is drawn at `size`; remembers the change in `boxes`. */
export function boxForTextSize(element: NoteElement | ShapeElement, size: BoardTextSize, boxes: TextSizeBoxes): { x: number; y: number; w: number; h: number } {
  const last = boxes.get(element.id);
  const unchanged = last !== undefined && last.after.w === element.w && last.after.h === element.h;
  const base: Extent = unchanged ? last.before : { w: element.w, h: element.h };
  const placed =
    element.type === 'shape'
      ? { x: element.x + (element.w - base.w) / 2, y: element.y + (element.h - base.h) / 2, ...base }
      : { x: element.x, y: element.y, ...base };
  const box = { ...placed, ...fittedBoxPatch({ ...element, ...placed, size }) };
  boxes.set(element.id, { before: base, after: { w: box.w, h: box.h } });
  return box;
}
