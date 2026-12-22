/** Where the page's notes stand and how often one may repeat. Pure; `toasts.ts` applies it. */

export const ONCE_TOAST_MS = 6000;
/** The notes' distance from the page's bottom edge when nothing lifts them. */
export const TOAST_GAP_PX = 16;
/** A gate that lets each key through at most once per `ms`. */
export function onceEvery(ms: number, now: () => number = Date.now): (key: string) => boolean {
  const last = new Map<string, number>();
  return (key) => {
    const at = now();
    const was = last.get(key);
    if (was !== undefined && at - was < ms) return false;
    last.set(key, at);
    return true;
  };
}

export interface Box {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

const overlaps = (a: Box, b: Box): boolean => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

/**
 * How far above the page's bottom edge the notes stand, in pixels. `onBar` and `cover`: how high the bottom bar and
 * the rows reach from the bottom edge. `toasts`: the notes' box as they are now, standing `current` above the edge.
 * `hold`: a place to keep (while the pointer is down on a note).
 */
export function toastFoot(input: { onBar: number; cover: number; toasts: Box | null; current: number; pageHeight: number; focus: Box | null; hold: number | null }): number {
  const height = input.toasts === null ? 0 : input.toasts.bottom - input.toasts.top;
  const room = Math.max(TOAST_GAP_PX, input.pageHeight - height - TOAST_GAP_PX);
  const clamp = (value: number): number => Math.min(room, Math.max(TOAST_GAP_PX, value));
  if (input.hold !== null) return clamp(input.hold);
  const lifted = Math.max(input.onBar, input.cover) + TOAST_GAP_PX;
  const foot = clamp(lifted);
  if (input.toasts === null || input.focus === null || foot <= TOAST_GAP_PX) return foot;
  const at = (rise: number): Box => {
    const shift = input.current - rise;
    return { ...input.toasts!, top: input.toasts!.top + shift, bottom: input.toasts!.bottom + shift };
  };
  const focus = input.focus;
  if (!overlaps(at(foot), focus)) return foot;
  // Covering the focused control: the gap at the bottom, else the top of the room, else where they were going.
  return [TOAST_GAP_PX, room].find((spot) => !overlaps(at(spot), focus)) ?? foot;
}
