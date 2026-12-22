/**
 * Seams later parts of the page plug into the timeline: extra lanes under the scene strip (the voiceover lane),
 * handles on a scene card's edges (recut's edge drag) and on both its ends (a video scene's trim). All are drawn in
 * strip pixels.
 */

import type { ReactNode } from 'react';
import { create } from 'zustand';
import type { PartSpan } from './timeline-math.ts';

/**
 * What every row of the timeline draws by. A row draws in the content's pixels, from 0 to `width` for the whole
 * film (use `timeToX(t, total, width)`); the timeline zooms and scrolls all rows together, so a row never moves
 * itself. `offset` and `seen` say which seconds are in the window now, for a row that draws only what shows.
 */
export interface LaneContext {
  /** The film's length as played, and the content's width in pixels (the window's width times the zoom). */
  total: number;
  width: number;
  spans: readonly PartSpan[];
  /** Pixels per second as drawn. */
  pxPerSecond: number;
  /** The second at the window's left edge, and how many seconds the window shows. */
  offset: number;
  seen: number;
}

/**
 * A row of the timeline, under the scene cards. Register one with {@link registerTimelineLane}: rows are stacked by
 * `order` (entrances 10, voiceover after), each `height` pixels tall, and drawn by `render` with the shared
 * {@link LaneContext}. A row handles its own keys: its controls are ordinary buttons and sliders in tab order.
 */
export interface TimelineLane {
  id: string;
  order: number;
  /** The lane's height in pixels. */
  height: number;
  render: (context: LaneContext) => ReactNode;
}

/** Draws on a scene card's edges (e.g. a drag handle that retimes the scene); `null` draws nothing. */
export type SceneEdgeRenderer = (span: PartSpan, context: LaneContext) => ReactNode;

/** Draws a scene card's ends in place of the edge (e.g. a video scene's trim handles); given what the edge draws, to keep it. */
export type SceneEndsRenderer = (span: PartSpan, context: LaneContext, edge: ReactNode) => ReactNode;

/** A title among the shared rows, and when it shows on the timeline. */
export interface RowTitle {
  id: string;
  at: number;
  end: number;
}

/** Where a shared row is drawn in its lane, in pixels from the lane's top. */
export interface RowBox {
  top: number;
  height: number;
}

/**
 * The titles, when they are drawn on the rows of what is laid over the picture rather than in a lane of their own:
 * `render` draws each title's chip in the box `place` gives it, and leaves out one without a box.
 */
export interface SharedRowTitles {
  titles: readonly RowTitle[];
  render: (context: LaneContext, place: (id: string) => RowBox | null) => ReactNode;
}

interface SeamsState {
  lanes: readonly TimelineLane[];
  sceneEdge: SceneEdgeRenderer | null;
  sceneEnds: SceneEndsRenderer | null;
  /** A lane takes the titles onto its rows (the laid rows); while it does, the titles have no lane of their own. */
  sharedRows: boolean;
  rowTitles: SharedRowTitles | null;
}

export const useTimelineSeams = create<SeamsState>()(() => ({ lanes: [], sceneEdge: null, sceneEnds: null, sharedRows: false, rowTitles: null }));

/** Says that a lane draws the titles on its rows; the returned function takes that back. */
export function shareRows(): () => void {
  useTimelineSeams.setState({ sharedRows: true });
  return () => useTimelineSeams.setState({ sharedRows: false, rowTitles: null });
}

export function setRowTitles(titles: SharedRowTitles | null): void {
  if (useTimelineSeams.getState().rowTitles !== titles) useTimelineSeams.setState({ rowTitles: titles });
}

export function registerTimelineLane(lane: TimelineLane): () => void {
  useTimelineSeams.setState((state) => ({ lanes: [...state.lanes.filter((known) => known.id !== lane.id), lane].sort((a, b) => a.order - b.order) }));
  return () => useTimelineSeams.setState((state) => ({ lanes: state.lanes.filter((known) => known !== lane) }));
}

export function setSceneEdge(renderer: SceneEdgeRenderer | null): () => void {
  useTimelineSeams.setState({ sceneEdge: renderer });
  return () => {
    if (useTimelineSeams.getState().sceneEdge === renderer) useTimelineSeams.setState({ sceneEdge: null });
  };
}

export function setSceneEnds(renderer: SceneEndsRenderer | null): () => void {
  useTimelineSeams.setState({ sceneEnds: renderer });
  return () => {
    if (useTimelineSeams.getState().sceneEnds === renderer) useTimelineSeams.setState({ sceneEnds: null });
  };
}
