/**
 * On a narrow window the side panel comes up from the foot as a sheet over the film instead of squeezing it. The sheet
 * is dragged taller or shorter by its handle, and rides above a phone's on-screen keyboard.
 */

import { useSyncExternalStore } from 'react';

/** Narrower than this, the panel is a sheet. */
export const NARROW_QUERY = '(max-width: 47.99rem)';
/** The sheet is never shorter than this. */
export const SHEET_LEAST_PX = 160;
/** Of the window's height: where the sheet opens, and the most it takes. */
export const SHEET_OPENS_AT = 0.5;
export const SHEET_MOST = 0.9;

function watchQuery(query: string): (change: () => void) => () => void {
  return (change) => {
    if (typeof matchMedia !== 'function') return () => undefined;
    const list = matchMedia(query);
    list.addEventListener('change', change);
    return () => list.removeEventListener('change', change);
  };
}

const watchNarrow = watchQuery(NARROW_QUERY);
const isNarrow = (): boolean => typeof matchMedia === 'function' && matchMedia(NARROW_QUERY).matches;

/** Whether the window is narrow enough for the panel to be a sheet. */
export function useNarrowWindow(): boolean {
  return useSyncExternalStore(watchNarrow, isNarrow, () => false);
}

/** How much of the window's foot an on-screen keyboard covers, in px (0 with none). */
export function keyboardCover(view: Pick<VisualViewport, 'height' | 'offsetTop'> | null, windowHeight: number): number {
  if (view === null) return 0;
  return Math.max(0, Math.round(windowHeight - (view.height + view.offsetTop)));
}

function watchViewport(change: () => void): () => void {
  const view = typeof visualViewport === 'undefined' ? null : visualViewport;
  if (view === null) return () => undefined;
  view.addEventListener('resize', change);
  view.addEventListener('scroll', change);
  return () => {
    view.removeEventListener('resize', change);
    view.removeEventListener('scroll', change);
  };
}

const coverNow = (): number => keyboardCover(typeof visualViewport === 'undefined' ? null : visualViewport, typeof window === 'undefined' ? 0 : window.innerHeight);

/** The px an on-screen keyboard covers at the foot of the window, kept up to date. */
export function useKeyboardCover(): number {
  return useSyncExternalStore(watchViewport, coverNow, () => 0);
}

/** With the focus in it and an on-screen keyboard up, the sheet takes at most this much of the room left, and never less than {@link SHEET_CLEARED_LEAST_PX}. */
export const SHEET_CLEARED_SHARE = 0.55;
export const SHEET_CLEARED_LEAST_PX = 200;

/** The height of a sheet of `height` px that clears the keyboard while the focus is in it, `room` px being left above it. */
export function clearedSheetHeight(height: number, room: number): number {
  return Math.round(Math.max(0, Math.min(height, room, Math.max(SHEET_CLEARED_LEAST_PX, room * SHEET_CLEARED_SHARE))));
}

/** A sheet height kept between {@link SHEET_LEAST_PX} and {@link SHEET_MOST} of the room. */
export function sheetHeight(wanted: number, room: number): number {
  const most = room * SHEET_MOST;
  return Math.round(Math.max(Math.min(SHEET_LEAST_PX, most), Math.min(wanted, most)));
}
