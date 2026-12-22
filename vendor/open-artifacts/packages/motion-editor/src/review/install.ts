/** The review tools: the More menu's rows, the safe zones over the picture, moment links, selecting and looping a stretch, and Watch. */

import { startStretches } from '../timeline/stretch.ts';
import { startLoopSpans } from './loop-span.ts';
import { startMoments } from './moment.ts';
import { setWatching, startWatch } from './watch.ts';
import { registerWatch } from './WatchButton.tsx';
import { registerReviewRows } from './ReviewRows.tsx';
import { registerSafeZones } from './SafeZones.tsx';

export function installReview(): () => void {
  const stops = [registerReviewRows(), registerSafeZones(), startMoments(() => setWatching(true)), startLoopSpans(), startStretches(), registerWatch(), startWatch()];
  return () => {
    for (const stop of stops) stop();
  };
}
