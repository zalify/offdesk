import { useLayoutEffect, useState } from 'react';
import type { DialogPlace } from '@openartifactsai/ui';
import { cardTakesDialog } from '../timeline/adding-card.ts';
import { ADDING_CARD } from '../timeline/adding-store.ts';

/** The narrowest card the add dialog sits on, in rem. */
const LEAST_REM = 6;

const samePlace = (a: DialogPlace | null, b: DialogPlace | null): boolean =>
  a === b || (a !== null && b !== null && a.left === b.left && a.top === b.top && a.width === b.width && a.height === b.height);

/** Where the strip's card of the video being added is on screen, followed every frame while `on`; `null` when it can't take the dialog. */
export function useAddingSpot(on: boolean): DialogPlace | null {
  const [spot, setSpot] = useState<DialogPlace | null>(null);
  useLayoutEffect(() => {
    if (!on) return;
    let frame = 0;
    const follow = (): void => {
      const card = document.querySelector(ADDING_CARD);
      const box = card?.getBoundingClientRect();
      const window_ = card?.closest('[data-timeline-window]')?.getBoundingClientRect();
      const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      const next = box !== undefined && window_ !== undefined && cardTakesDialog(box, window_, LEAST_REM * rem) ? { left: box.left, top: box.top, width: box.width, height: box.height } : null;
      setSpot((now) => (samePlace(now, next) ? now : next));
      frame = requestAnimationFrame(follow);
    };
    follow();
    return () => {
      cancelAnimationFrame(frame);
      setSpot(null);
    };
  }, [on]);
  return on ? spot : null;
}
