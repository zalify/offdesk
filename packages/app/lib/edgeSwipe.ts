/** A swipe in from the left edge of the screen, the way back on an iPhone. */

/** How far from the edge a finger may come down. */
export const EDGE_WIDTH = 24;
/** Let go past this, it goes back. */
const GO_BACK_AT = 64;
/** A quick flick needs less. */
const FLICK_AT = 28;
const FLICK_SPEED = 0.5;
/** Until then it could still be a tap or a scroll. */
const DECIDE_AT = 10;

export interface EdgeSwipe {
  x: number;
  y: number;
  at: number;
  phase: "undecided" | "swiping" | "given-up";
  /** How far in it is. */
  dx: number;
  /** Let go now, it goes back. */
  armed: boolean;
}

export function startEdgeSwipe(x: number, y: number, at: number): EdgeSwipe | null {
  if (x > EDGE_WIDTH) return null;
  return { x, y, at, phase: "undecided", dx: 0, armed: false };
}

export function moveEdgeSwipe(swipe: EdgeSwipe, x: number, y: number, at: number): EdgeSwipe {
  if (swipe.phase === "given-up") return swipe;
  const dx = x - swipe.x;
  const dy = Math.abs(y - swipe.y);
  if (swipe.phase === "undecided") {
    if (Math.max(Math.abs(dx), dy) < DECIDE_AT) return swipe;
    // Up or down it scrolls the page, and stays that
    if (dx <= 0 || dy > dx) return { ...swipe, phase: "given-up" };
  }
  const speed = dx / Math.max(1, at - swipe.at);
  return {
    ...swipe,
    phase: "swiping",
    dx: Math.max(0, dx),
    armed: dx >= GO_BACK_AT || (dx >= FLICK_AT && speed >= FLICK_SPEED),
  };
}
