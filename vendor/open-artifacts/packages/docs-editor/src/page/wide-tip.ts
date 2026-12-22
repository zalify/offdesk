/** When the "Need more room?" tip (WideTip.tsx) is due. */
import type { Zoom } from './zoom.ts';

/** How long after the trigger the tip waits, and how many times it tries again while the person is busy. */
export const WAIT = { open: 2500, room: 900 } as const;
export const TRIES = 8;
/** A window that grew by this much (the window itself the same size: a panel closed) has room to offer. */
export const GREW = 200;

export type WideTipTrigger = keyof typeof WAIT;

/** Whether the tip is due: not shown before, the page not wide or fitted, and room for a wider page at this zoom. Pure. */
export function wideTipDue(trigger: WideTipTrigger, state: { done: boolean; wide: boolean; zoom: Zoom; pane: number }): boolean {
  if (state.done || state.wide || state.zoom === 'fit') return false;
  if (state.pane < (900 * Math.max(100, state.zoom)) / 100 + 176) return false;
  return trigger === 'room' || state.pane >= 1280;
}
