/** The stretch the Loop button would loop now. Pure. */

import { longEnoughToLoop, makeRangeCommentAnchor, playSeconds, type AnchorClock, type LoopSpan } from '@openartifactsai/motion-core';
import { anchorSpan, type VideoAnchor } from '../comments/anchor-place.ts';

export interface LoopSources {
  /** Where R marked the start of a stretch, or null. */
  mark: number | null;
  /** The playhead. */
  now: number;
  /** The anchor of the comment open now, or null. */
  open: VideoAnchor | null;
  /** The film's length as played. */
  total: number;
  clock: AnchorClock;
}

/** From R's mark to the playhead, or else the open comment's stretch; null when neither is long enough. */
export function spanToLoop(sources: LoopSources): LoopSpan | null {
  const { mark, now, open, total, clock } = sources;
  let anchor: VideoAnchor | null = null;
  if (mark !== null) anchor = makeRangeCommentAnchor(playSeconds(mark), playSeconds(now), clock);
  else if (open !== null && open.kind === 'range') anchor = open;
  const played = anchor === null ? null : anchorSpan(anchor, clock);
  if (played === null) return null;
  const span = { from: played.from, to: Math.min(played.to, total) };
  return longEnoughToLoop(span) ? span : null;
}
