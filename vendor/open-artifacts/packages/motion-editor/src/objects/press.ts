/** A pointer move that comes with no button down: the press ended where the page did not see it. */
export const pressLost = (event: PointerEvent): boolean => event.buttons === 0;

/** Whether the pointer is still within `slop` page pixels of where it went down. */
export const heldWithin = (event: { clientX: number; clientY: number }, from: { x: number; y: number }, slop: number): boolean =>
  Math.hypot(event.clientX - from.x, event.clientY - from.y) <= slop;
