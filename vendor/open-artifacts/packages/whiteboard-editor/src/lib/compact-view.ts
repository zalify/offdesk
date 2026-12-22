/**
 * The opening view on a small or touch screen. Fitting a big board there
 * leaves every word too small to read, so when the fit would go below
 * {@link COMPACT_ZOOM} the view opens at that zoom on one part of the board:
 * the top-left of the content when enough of it shows from there, else the
 * item nearest that corner from which at least half as much shows as from
 * the best place. Content shorter than the view (by more than
 * {@link CENTER_SPARE}) is centered top to bottom.
 */

import { unionBounds, type Box, type Camera, type Point } from '@openartifactsai/whiteboard-core';

/** The zoom a small screen opens at, at the least. */
export const COMPACT_ZOOM = 0.6;
/** Screens this wide or narrower are small, px. */
export const COMPACT_MAX_WIDTH = 900;
/** Room kept between the view's edge and the content, board units. */
const EDGE = 24;
/** Content this much shorter than the view or more is centered, board units. */
const CENTER_SPARE = 48;
/** This much solid content in view is always enough, board units². */
const PLENTY = 16000;

/** True on a screen narrow enough, or with a pointer coarse enough, to open close up. */
export function isCompactScreen(width: number, coarsePointer: boolean): boolean {
  return coarsePointer || width <= COMPACT_MAX_WIDTH;
}

/** How long a stretch the spans `[a, a + aLength)` and `[b, b + bLength)` have in common. */
function sharedSpan(a: number, aLength: number, b: number, bLength: number): number {
  return Math.max(0, Math.min(a + aLength, b + bLength) - Math.max(a, b));
}

/** How much of the solid boxes shows in a window of `size` whose top-left is `at`. */
function showing(solid: readonly Box[], at: Point, size: { w: number; h: number }): number {
  return solid.reduce((total, box) => total + sharedSpan(box.x, box.w, at.x, size.w) * sharedSpan(box.y, box.h, at.y, size.h), 0);
}

/** The board point the view's top-left goes to: the content's corner, or the nearest item that shows well. */
export function compactLookAt(items: readonly Box[], solid: readonly Box[], size: { w: number; h: number }): Point | undefined {
  const whole = unionBounds(items);
  if (whole === undefined) return undefined;
  const corner = { x: whole.x, y: whole.y };
  const away = (box: Box): number => Math.hypot(box.x - corner.x, box.y - corner.y);
  const byNearness = [...items].sort((a, b) => away(a) - away(b));
  const fromCorner = showing(solid, corner, size);
  const fromItems = byNearness.map((box) => showing(solid, box, size));
  const best = Math.max(fromCorner, ...fromItems);
  if (fromCorner > 0 && (fromCorner >= PLENTY || 2 * fromCorner >= best)) return corner;
  const pick = byNearness[fromItems.findIndex((shown) => 2 * shown >= best)];
  return pick === undefined ? corner : { x: pick.x, y: pick.y };
}

/** The view's size and the room the chrome takes at its top and bottom, px. */
export interface CompactScreen {
  width: number;
  height: number;
  top: number;
  bottom: number;
}

/** The close-up opening camera for the boxes of what is on the board; `solid` are the items that are not frames, lines or outlines. */
export function compactCamera(items: readonly Box[], solid: readonly Box[], screen: CompactScreen): Camera | undefined {
  const zoom = COMPACT_ZOOM;
  const whole = unionBounds(items);
  if (whole === undefined) return undefined;
  const top = screen.top / zoom;
  const tall = (screen.height - screen.bottom) / zoom - top;
  const look = compactLookAt(items, solid, { w: screen.width / zoom - EDGE, h: tall - EDGE }) ?? whole;
  const spare = tall - whole.h;
  const y = spare > CENTER_SPARE ? whole.y - top - spare / 2 : look.y - EDGE - top;
  return { x: look.x - EDGE, y, zoom };
}
