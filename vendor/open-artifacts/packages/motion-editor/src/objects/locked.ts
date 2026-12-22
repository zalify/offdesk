/** What a locked thing refuses, and how its states are said. */

import { toast } from '@openartifactsai/ui';
import * as words from './words.ts';

export { nameWithStates, onlyStatesChanged } from './states.ts';

let lockedToastUp = false;

/** Says why a locked thing will not change, one toast at a time. */
export function showLockedToast(): void {
  if (lockedToastUp) return;
  lockedToastUp = true;
  toast.add({ title: words.LOCKED_WHY, onRemove: () => void (lockedToastUp = false) });
}

/** Refuses with the reason when the thing is locked; true when it is. */
export function refuseIfLocked(entry: { locked?: true } | undefined): boolean {
  if (entry?.locked !== true) return false;
  showLockedToast();
  return true;
}

/** How far a pointer goes before a press on a locked thing counts as trying to drag it. */
const LOCKED_SLOP_PX = 4;

/**
 * For a press on a thing that may be locked: when it is, nothing moves, and the reason shows once the pointer goes
 * past the slop (a click alone still picks it). True when it is locked.
 */
export function holdLocked(event: { clientX: number; clientY: number; pointerId: number }, entry: { locked?: true } | undefined): boolean {
  if (entry?.locked !== true) return false;
  const { clientX: x0, clientY: y0, pointerId } = event;
  const move = (pointer: PointerEvent): void => {
    if (pointer.pointerId !== pointerId || Math.hypot(pointer.clientX - x0, pointer.clientY - y0) <= LOCKED_SLOP_PX) return;
    stop();
    showLockedToast();
  };
  const stop = (): void => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', stop);
    window.removeEventListener('pointercancel', stop);
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', stop);
  window.addEventListener('pointercancel', stop);
  return true;
}
