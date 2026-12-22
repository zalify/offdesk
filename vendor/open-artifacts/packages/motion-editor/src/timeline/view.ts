/**
 * The timeline's shared view: how far in it is zoomed and where it is scrolled to. Every row on the timeline (scene
 * cards, entrances, voiceover, and any row registered later) draws in the same window. The math is pure; the store
 * holds the view the page shows.
 */

import { create } from 'zustand';

export interface TimelineView {
  /** 1: the whole film fits; 2: half of it does. */
  zoom: number;
  /** The second at the left edge of the window. */
  offset: number;
}

export const WHOLE_VIEW: TimelineView = { zoom: 1, offset: 0 };
/** The fewest seconds the window may show. */
export const NARROWEST_SECONDS = 3;
const ZOOM_STEP = 1.5;

const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value));

/** As far in as the window may go: three seconds across, never less than the whole film. */
export const mostZoom = (total: number): number => (Number.isFinite(total) && total > 0 ? Math.max(1, total / NARROWEST_SECONDS) : 1);

/** How many seconds the window shows. */
export const seenSeconds = (total: number, view: TimelineView): number => total / view.zoom;

/** The view kept inside the film: zoom from 1 to {@link mostZoom}, the window inside the film's length. */
export function keepView(view: TimelineView, total: number): TimelineView {
  if (!(Number.isFinite(total) && total > 0)) return WHOLE_VIEW;
  const zoom = clamp(Number.isFinite(view.zoom) ? view.zoom : 1, 1, mostZoom(total));
  if (zoom === 1) return WHOLE_VIEW;
  return { zoom, offset: clamp(Number.isFinite(view.offset) ? view.offset : 0, 0, total - total / zoom) };
}

/** Where `t` sits in the window, 0 to 1; a moment out of sight counts as the middle. */
export function anchorShare(view: TimelineView, total: number, t: number): number {
  const share = (t - view.offset) / seenSeconds(total, view);
  return share >= 0 && share <= 1 ? share : 0.5;
}

/** The view zoomed by `by`, keeping the moment at `anchor` (0 to 1 across the window) where it is. */
export function zoomViewBy(view: TimelineView, total: number, by: number, anchor: number): TimelineView {
  const share = clamp(Number.isFinite(anchor) ? anchor : 0.5, 0, 1);
  const pinned = view.offset + share * seenSeconds(total, view);
  const zoom = clamp(view.zoom * by, 1, mostZoom(total));
  return keepView({ zoom, offset: pinned - share * (total / zoom) }, total);
}

export const zoomedIn = (view: TimelineView, total: number, playhead: number): TimelineView =>
  zoomViewBy(view, total, ZOOM_STEP, anchorShare(view, total, playhead));

/** Back out by a step; from less than a step in, the whole film. */
export const zoomedOut = (view: TimelineView, total: number, playhead: number): TimelineView =>
  view.zoom < ZOOM_STEP + 0.0015 ? WHOLE_VIEW : zoomViewBy(view, total, 1 / ZOOM_STEP, anchorShare(view, total, playhead));

export const pannedBy = (view: TimelineView, total: number, seconds: number): TimelineView => keepView({ zoom: view.zoom, offset: view.offset + seconds }, total);

/** The zoom slider's place, 0 to 1, on a log scale from the whole film to {@link mostZoom}. */
export function sliderShare(view: TimelineView, total: number): number {
  const range = Math.log(mostZoom(total));
  return range > 0 ? clamp(Math.log(view.zoom) / range, 0, 1) : 0;
}

export const zoomAtShare = (share: number, total: number): number => Math.exp(clamp(share, 0, 1) * Math.log(mostZoom(total)));

/** The view moved just enough to show `from` to `to`, with `margin` seconds to spare. */
export function revealed(view: TimelineView, total: number, from: number, to: number, margin = 0): TimelineView {
  const seen = seenSeconds(total, view);
  const low = Math.min(from, to) - margin;
  const high = Math.max(from, to) + margin;
  if (low >= view.offset && high <= view.offset + seen) return view;
  const offset = high - low > seen ? low : low < view.offset ? low : high - seen;
  return keepView({ zoom: view.zoom, offset }, total);
}

/** A wheel's turn as a zoom factor: in for a turn up, faster for a pinch. */
export const wheelZoom = (deltaY: number, pinch: boolean): number => Math.exp(-clamp(deltaY, -60, 60) * (pinch ? 0.012 : 0.005));

const TICK_STEPS = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600];

/** The ruler's marks: every `step` seconds, as few as keep labels `room` pixels apart. */
export function rulerTicks(total: number, width: number, room = 48): { step: number; ticks: number[] } {
  if (!(total > 0) || !(width > 0)) return { step: 1, ticks: [] };
  const step = TICK_STEPS.find((each) => (each / total) * width >= room) ?? TICK_STEPS[TICK_STEPS.length - 1]!;
  const ticks: number[] = [];
  for (let n = 1; n * step < total - 1e-6 && ticks.length < 2000; n += 1) ticks.push(Math.round(n * step * 1000) / 1000);
  return { step, ticks };
}

/** The view with its window centred on `t`, the zoom kept. */
export const centredOn = (view: TimelineView, total: number, t: number): TimelineView => keepView({ zoom: view.zoom, offset: t - seenSeconds(total, view) / 2 }, total);

/**
 * The view with one edge of its window moved to `t` and the other held at `still` (both in seconds): the window
 * grows or shrinks, so the zoom changes. It keeps at least {@link NARROWEST_SECONDS} across.
 */
export function edgeMovedTo(edge: 'start' | 'end', still: number, t: number, total: number): TimelineView {
  const least = total / mostZoom(total);
  if (edge === 'start') {
    const from = Math.min(t, still - least);
    return keepView({ zoom: total / Math.max(least, still - from), offset: from }, total);
  }
  const to = Math.max(t, still + least);
  return keepView({ zoom: total / Math.max(least, to - still), offset: still }, total);
}

/** How a key pans the overview's window, in seconds; `null` for a key it leaves alone. */
export function overviewKeyPan(key: string, shift: boolean, view: TimelineView, total: number): number | null {
  const seen = seenSeconds(total, view);
  const steps: Record<string, number> = { ArrowLeft: -seen / 10, ArrowDown: -seen / 10, ArrowRight: seen / 10, ArrowUp: seen / 10, PageUp: seen, PageDown: -seen, Home: -total, End: total };
  const step = steps[key];
  if (step === undefined) return null;
  return shift && key.startsWith('Arrow') ? step * 10 : step;
}

/** A drag this close to the window's side scrolls it. */
export const EDGE_ZONE_PX = 36;
/** A drag scrolls the window only while the pointer stays this close to what it holds. */
export const EDGE_REACH_PX = 48;
/** A press becomes a drag that can scroll once the pointer has gone this far. */
export const EDGE_SLOP_PX = 4;
/** Keyboard focus revealed off the window's side lands this far in. */
export const REVEAL_MARGIN_PX = 24;
const LONGEST_FRAME_MS = 400;

/**
 * How far, in seconds, a drag at `x` (pixels into a window `width` wide) scrolls the window in a frame `ms` long:
 * half a window a second toward the side it is near, nothing away from the sides or with the whole film in view.
 */
export function edgeScrollStep(view: TimelineView, total: number, x: number, width: number, ms: number): number {
  if (view.zoom <= 1 || !(width > 0)) return 0;
  const toward = x < EDGE_ZONE_PX ? -1 : x > width - EDGE_ZONE_PX ? 1 : 0;
  if (toward === 0) return 0;
  return (toward * 0.5 * seenSeconds(total, view) * clamp(ms, 0, LONGEST_FRAME_MS)) / 1000;
}

/** True when a focused box (`left` to `right`, on screen) is out of the window or cut by its side, and fits inside it. */
export function boxNeedsReveal(box: { left: number; right: number }, window: { left: number; right: number }): boolean {
  const width = box.right - box.left;
  if (width <= 0) return false;
  const overlaps = box.right > window.left && box.left < window.right;
  if (overlaps && (width >= window.right - window.left || (box.left >= window.left && box.right <= window.right))) return false;
  return true;
}

export interface TimelineViewState extends TimelineView {
  set(view: TimelineView): void;
}

export const useTimelineView = create<TimelineViewState>()((set) => ({ ...WHOLE_VIEW, set: (view) => set({ zoom: view.zoom, offset: view.offset }) }));
