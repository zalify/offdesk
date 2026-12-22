/**
 * A timeline lane that holds more rows than it shows: it scrolls, marks that there is more above or below, and keeps
 * the row being worked on in sight.
 */

import { useLayoutEffect, useState, type RefObject } from 'react';

export interface MoreRows {
  above: boolean;
  below: boolean;
}

const NONE: MoreRows = { above: false, below: false };

/** Whether `lane` has rows scrolled out of sight above and below it, kept as it scrolls and resizes. */
export function useMoreRows(lane: RefObject<HTMLElement | null>, capped: boolean, full: number): MoreRows {
  const [more, setMore] = useState<MoreRows>(NONE);
  useLayoutEffect(() => {
    const element = lane.current;
    if (!capped || element === null) {
      setMore(NONE);
      return;
    }
    const look = (): void => {
      const above = element.scrollTop > 1;
      const below = element.scrollTop + element.clientHeight < element.scrollHeight - 1;
      setMore((was) => (was.above === above && was.below === below ? was : { above, below }));
    };
    look();
    element.addEventListener('scroll', look, { passive: true });
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(look);
    observer?.observe(element);
    return () => {
      element.removeEventListener('scroll', look);
      observer?.disconnect();
    };
  }, [lane, capped, full]);
  return more;
}

/**
 * How far to scroll a lane spanning `lane` so a row spanning `row` (both top and bottom on screen) is in sight with
 * some room around it: up to three quarters of `rem`, less when the lane is barely taller than the row.
 */
export function sightShift(lane: { top: number; bottom: number }, row: { top: number; bottom: number }, rem: number): number {
  const room = Math.max(0, Math.min(0.75 * rem, (lane.bottom - lane.top - (row.bottom - row.top)) / 2));
  if (row.top - room < lane.top) return row.top - room - lane.top;
  if (row.bottom + room > lane.bottom) return row.bottom + room - lane.bottom;
  return 0;
}

export function keepRowInSight(lane: HTMLElement, row: HTMLElement): void {
  const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
  lane.scrollTop += sightShift(lane.getBoundingClientRect(), row.getBoundingClientRect(), rem);
}
