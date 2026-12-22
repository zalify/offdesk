/**
 * Pointers held down: pressed and not yet let go. A press that is held
 * still is forgotten after a while, so a lost pointerup cannot pin it.
 */

/** How long a held press counts after its last move, in milliseconds. */
const HELD_FOR_MS = 10_000;

const heldSince = new Map<number, number>();

/** Watches presses on `target` (capture, passive); returns a function that stops. */
export function trackHeldPointers(target: Pick<Window, 'addEventListener' | 'removeEventListener'>, now: () => number = Date.now): () => void {
  const press = (event: PointerEvent): void => {
    heldSince.set(event.pointerId, now());
  };
  const lift = (event: PointerEvent): void => {
    heldSince.delete(event.pointerId);
  };
  const move = (event: PointerEvent): void => {
    if (event.buttons === 0) heldSince.delete(event.pointerId);
    else if (heldSince.has(event.pointerId)) heldSince.set(event.pointerId, now());
  };
  const forgetAll = (): void => heldSince.clear();
  const options = { capture: true, passive: true } as const;
  target.addEventListener('pointerdown', press, options);
  target.addEventListener('pointerup', lift, options);
  target.addEventListener('pointercancel', lift, options);
  target.addEventListener('pointermove', move, options);
  target.addEventListener('blur', forgetAll);
  return () => {
    target.removeEventListener('pointerdown', press, options);
    target.removeEventListener('pointerup', lift, options);
    target.removeEventListener('pointercancel', lift, options);
    target.removeEventListener('pointermove', move, options);
    target.removeEventListener('blur', forgetAll);
    heldSince.clear();
  };
}

/** Whether some pointer is held down (pressed or dragged within the last ten seconds). */
export function pointerHeldRecently(now: number = Date.now()): boolean {
  for (const since of heldSince.values()) if (now - since < HELD_FOR_MS) return true;
  return false;
}
