/**
 * Where the card of a video being added sits in the scene strip: right after the scene it goes after (the last part
 * of that scene, when it is split), else at the end; as wide as the part being added. Later cards move right by its
 * width.
 */

export interface AddingCardSpot {
  /** The index of the first card that moves right to make room. */
  from: number;
  left: number;
  width: number;
}

export function addingCardSpot(
  spans: readonly { key: string | null; left: number; width: number }[],
  after: string | null,
  seconds: number,
  pxPerSecond: number,
): AddingCardSpot | null {
  const last = spans.at(-1);
  if (last === undefined || !(seconds > 0) || !(pxPerSecond > 0)) return null;
  let behind = -1;
  if (after !== null) for (const [index, span] of spans.entries()) if (span.key === after) behind = index;
  const from = behind < 0 ? spans.length : behind + 1;
  const before = spans[from - 1] ?? last;
  return { from, left: before.left + before.width, width: seconds * pxPerSecond };
}

/** The video being made into a scene, for its card in the strip: set by the add dialog, `null` the rest of the time. */
export interface AddingCard {
  after: string | null;
  seconds: number;
  name: string;
  /** 0–1 through the making; 1 while it is saved. */
  progress: number;
}

interface Box {
  left: number;
  right: number;
  width: number;
}

/** Whether the add dialog can sit on the card: the card is wholly inside the timeline's window and at least `least` px wide. */
export const cardTakesDialog = (card: Box, window: Box, least: number): boolean =>
  card.width >= least && card.left >= window.left && card.right <= window.right;
