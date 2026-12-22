/** The items a picture of one area of the board draws (a comment's picture: area-picture.ts). */

import { arrowBoundsBox, arrowEndIds, elementBounds, type BoardElement, type Box, type ElementMeasures } from '@openartifactsai/whiteboard-core';

const overlaps = (a: Box, b: Box): boolean => a.x <= b.x + b.w && a.x + a.w >= b.x && a.y <= b.y + b.h && a.y + a.h >= b.y;

/** The items that show in an area (in the board's order), with the items the arrows among them join. */
export function itemsInArea(elements: readonly BoardElement[], box: Box, measures?: ElementMeasures): BoardElement[] {
  const byId = new Map(elements.map((element) => [element.id, element]));
  const kept = new Set<string>();
  for (const element of elements) {
    const at = element.type === 'arrow' ? arrowBoundsBox(element, byId, measures) : elementBounds(element, measures);
    if (!at || !overlaps(at, box)) continue;
    kept.add(element.id);
    if (element.type === 'arrow') for (const id of arrowEndIds(element)) kept.add(id);
  }
  return elements.filter((element) => kept.has(element.id));
}
