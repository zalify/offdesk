/**
 * Scrolling the board under a drag held near the view's edge: moving items,
 * a rubber band, a resize, an arrow's end or bend, or an item being drawn
 * keeps going past what is on screen. The drag asks for it with
 * {@link scrollAtEdges} once it is under way; the driver that runs the drag
 * starts an {@link edgeScroller} with it.
 */

import { useCamera } from '../state/camera.ts';
import { sampleOf, type Gesture } from './gesture.ts';
import { TOUCH_MOVE_SLOP_PX } from './touch.ts';

/** How the edges scroll: the zone's depth, how long the pointer waits in it, the speed at the very edge (screen pixels a second), and the longest step a slow frame takes. */
export const EDGE_SCROLL = { zonePx: 32, delayMs: 150, speed: 720, maxStepMs: 50 } as const;

/**
 * How hard a pointer at `at` along a side `length` long pushes the view:
 * 0 away from the edges, growing to -1 (toward the start) or 1 (toward the
 * end) at the edge and past it; 0 when the side is too short for edge zones.
 */
export function edgePush(at: number, length: number): number {
  const zone = EDGE_SCROLL.zonePx;
  if (length < 4 * zone) return 0;
  if (at < zone) return -Math.min(1, (zone - at) / zone);
  if (at > length - zone) return Math.min(1, (at - (length - zone)) / zone);
  return 0;
}

/** The scroll, in screen pixels, for a frame `stepMs` long with the pointer at `screen` in a view `width` × `height`. */
export function edgeScrollStep(screen: { x: number; y: number }, width: number, height: number, stepMs: number): { dx: number; dy: number } {
  const seconds = Math.min(stepMs, EDGE_SCROLL.maxStepMs) / 1000;
  return { dx: edgePush(screen.x, width) * EDGE_SCROLL.speed * seconds, dy: edgePush(screen.y, height) * EDGE_SCROLL.speed * seconds };
}

/** The scroller of the drag running now, if any. */
let running: { wanted: boolean } | null = null;

/** Lets the drag running now scroll the board at the view's edges (from now until it ends). */
export function scrollAtEdges(): void {
  if (running) running.wanted = true;
}

/** Follows `gesture` (pressed with `first` on `surface`): while it wants to, holding its pointer near an edge scrolls the board and replays the pointer. */
export function edgeScroller(surface: HTMLElement, gesture: Gesture, first: PointerEvent): { track(event: PointerEvent): void; stop(): void } {
  const state = { wanted: false };
  running = state;
  const start = { x: first.clientX, y: first.clientY };
  let last: PointerEvent = first;
  let travelled = false;
  let enteredAt: number | undefined;
  let previous: number | undefined;
  let frame = 0;
  const tick = (now: number): void => {
    frame = requestAnimationFrame(tick);
    const stepMs = previous === undefined ? 0 : now - previous;
    previous = now;
    if (!state.wanted || !travelled) return;
    const bounds = surface.getBoundingClientRect();
    const screen = { x: last.clientX - bounds.left, y: last.clientY - bounds.top };
    const { dx, dy } = edgeScrollStep(screen, bounds.width, bounds.height, stepMs);
    if (dx === 0 && dy === 0) {
      enteredAt = undefined;
      return;
    }
    enteredAt ??= now;
    if (now - enteredAt < EDGE_SCROLL.delayMs) return;
    const { camera, setCamera } = useCamera.getState();
    setCamera({ ...camera, x: camera.x + dx / camera.zoom, y: camera.y + dy / camera.zoom });
    gesture.move?.(sampleOf(last, surface));
  };
  frame = requestAnimationFrame(tick);
  return {
    track(event) {
      last = event;
      if (!travelled && Math.hypot(event.clientX - start.x, event.clientY - start.y) >= TOUCH_MOVE_SLOP_PX) travelled = true;
    },
    stop() {
      cancelAnimationFrame(frame);
      if (running === state) running = null;
    },
  };
}
