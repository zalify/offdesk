/**
 * Where a link card goes when showing its page (or its card again) changed
 * its size: it stays where it is if that is clear; inside a section it keeps
 * to the section, below whatever it would cover, and the section grows to
 * hold it when it can; elsewhere it moves to the nearest free spot.
 */

import { boxCenter, containerTitleBandHeight, elementLayoutBox, unionBounds, type Box, type ElementMeasures } from './geometry.ts';
import { findFreeSpots } from './layout.ts';
import { ridesHost } from './attachments.ts';
import { isElementLocked, type BoardElement, type ContainerElement, type ElementId } from './schema.ts';

/** How far a link that changed size keeps from what it is moved clear of, board pixels. */
export const SHOWN_LINK_MARGIN = 24;

/** Whether two spans share more than an edge. */
const meets = (start: number, end: number, otherStart: number, otherEnd: number): boolean => start < otherEnd && otherStart < end;
const overlaps = (a: Box, b: Box): boolean => meets(a.x, a.x + a.w, b.x, b.x + b.w) && meets(a.y, a.y + a.h, b.y, b.y + b.h);
const holds = (outer: Box, inner: Box): boolean => inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.w <= outer.x + outer.w && inner.y + inner.h <= outer.y + outer.h;
const pointIn = (outer: Box, at: { x: number; y: number }): boolean => holds(outer, { ...at, w: 0, h: 0 });

/** The room an item takes, a section's title included. */
function roomOf(element: BoardElement, measures: ElementMeasures | undefined): Box | undefined {
  if (element.type === 'arrow' || ridesHost(element)) return undefined;
  const box = elementLayoutBox(element, measures);
  if (box === undefined) return undefined;
  return element.type === 'container' ? { ...box, y: box.y - containerTitleBandHeight, h: box.h + containerTitleBandHeight } : box;
}

/**
 * `elements` with link `id`, which took up `before` and now has its new size,
 * moved clear of its neighbours. `view` is the visible board area, searched
 * for a free spot when it has to leave.
 */
export function placeResizedLink(elements: readonly BoardElement[], id: ElementId, before: Box, view: Box, measures?: ElementMeasures): readonly BoardElement[] {
  const link = elements.find((element) => element.id === id);
  const now = link && elementLayoutBox(link, measures);
  if (link?.type !== 'link' || now === undefined) return elements;
  const others = elements.filter((element) => element.id !== id);
  const middle = boxCenter(before);
  const sections = others
    .filter((element): element is ContainerElement => element.type === 'container' && pointIn(element, middle))
    .sort((a, b) => a.w * a.h - b.w * b.h);
  const inner = sections[0];
  const obstacles = others.flatMap((element) => {
    const room = roomOf(element, measures);
    return room === undefined || sections.includes(element as ContainerElement) || holds(before, room) ? [] : [{ element, room }];
  });
  const moveTo = (at: Box): readonly BoardElement[] =>
    elements.map((element) => (element.id === id ? { ...element, x: Math.round(link.x + at.x - now.x), y: Math.round(link.y + at.y - now.y) } : element));
  if (inner === undefined && !obstacles.some(({ room }) => overlaps(room, now))) return elements;
  if (inner !== undefined) {
    // Pull it in from the section's right edge, but never past its left edge or nearer the left than the margin needs.
    const rightmost = Math.max(inner.x + SHOWN_LINK_MARGIN, inner.x + inner.w - SHOWN_LINK_MARGIN - now.w);
    const at: Box = { ...now, x: Math.max(inner.x, Math.min(now.x, rightmost)), y: Math.max(inner.y, now.y) };
    const within = obstacles.filter(({ room }) => pointIn(inner, boxCenter(room)));
    for (let hit = within.find(({ room }) => overlaps(room, at)); hit !== undefined; hit = within.find(({ room }) => overlaps(room, at))) {
      at.y = hit.room.y + hit.room.h + SHOWN_LINK_MARGIN;
    }
    if (holds(inner, at)) return moveTo(at);
    const grown = unionBounds([inner, { ...at, w: at.w + SHOWN_LINK_MARGIN, h: at.h + SHOWN_LINK_MARGIN }])!;
    const outerHold = sections.slice(1).every((outer) => holds(outer, grown));
    const clear = !obstacles.some(({ room }) => !within.some((entry) => entry.room === room) && overlaps(room, grown) && !overlaps(room, inner));
    if (!isElementLocked(inner) && outerHold && clear) {
      return moveTo(at).map((element) => (element.id === inner.id ? { ...element, w: Math.ceil(grown.w), h: Math.ceil(grown.h) } : element));
    }
  }
  const [spot] = findFreeSpots({ content: { elements: others }, ...(measures ? { measures } : {}), sizes: [{ w: now.w, h: now.h }], area: view, near: before, dry: true });
  if (spot === undefined) return elements;
  return moveTo({ ...now, x: spot.x, y: spot.y });
}
