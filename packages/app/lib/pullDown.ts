/** A pull down on a list that is at its top, which opens something from above it. */

/** Let go past this, it opens. */
export const PULL_DOWN_TRIGGER_PX = 64;
/** The list never comes further down than this. */
export const PULL_DOWN_MAX_PX = 112;
/** Until then it could still be a tap, or go another way. */
export const PULL_DOWN_DECIDE_PX = 4;

export interface PullDown {
  x: number;
  y: number;
  phase: "undecided" | "pulling" | "given-up";
  /** How far down the list is. */
  offset: number;
  /** Let go now, it opens. */
  armed: boolean;
}

/** Where the list is for how far the finger went: ever slower, so it feels held back. */
export function pullDownOffset(distance: number): number {
  if (!Number.isFinite(distance) || distance <= 0) return 0;
  return (PULL_DOWN_MAX_PX * distance) / (distance + PULL_DOWN_MAX_PX * 0.9);
}

export function startPullDown(x: number, y: number): PullDown {
  return { x, y, phase: "undecided", offset: 0, armed: false };
}

export function movePullDown(pull: PullDown, x: number, y: number): PullDown {
  if (pull.phase === "given-up") return pull;
  const dx = Math.abs(x - pull.x);
  const dy = y - pull.y;
  if (pull.phase === "undecided") {
    if (Math.max(dx, Math.abs(dy)) < PULL_DOWN_DECIDE_PX) return pull;
    // Up it scrolls the list, sideways it is something else, and stays that
    if (dy <= 0 || dx > dy * 0.75) return { ...pull, phase: "given-up" };
    // It starts from here, so the list doesn't jump to the finger
    return { ...pull, y, phase: "pulling" };
  }
  const offset = pullDownOffset(dy);
  return { ...pull, offset, armed: offset >= PULL_DOWN_TRIGGER_PX };
}
