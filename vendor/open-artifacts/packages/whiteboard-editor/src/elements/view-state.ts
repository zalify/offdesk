/**
 * View-only state of the element layer, shared with the tools and the
 * collaboration layer without touching the board:
 *
 * - `frozen`: sections that must not grow to fit their contents right now
 *   (a section being resized keeps the size the person drags it to);
 * - `lifted`: elements drawn with the "picked up" look while dragged;
 * - `rising`: elements drawn over the rest while they rise (a dragged note
 *   and what goes up with it, or a note that grew over something as typed);
 * - `erasing`: strokes a stylus's eraser has swept, hidden until it lifts;
 * - `reading` / `readingSize`: each element's position in reading order,
 *   which the layer computes once for every view's spoken label;
 * - `backdrops`: what each free text sits on (so its ink reads on it);
 * - `underlays`: the highlights painted under each note's words.
 *
 * The layer writes `reading`, `backdrops` and `underlays`; other areas call the setters.
 */

import { create } from 'zustand';
import type { ElementId, NoteUnderlays, TextBackdrop } from '@openartifactsai/whiteboard-core';

/** The element layer's view state (see the module comment). */
export interface ElementViewState {
  frozen: ReadonlySet<ElementId> | null;
  lifted: ReadonlySet<ElementId>;
  rising: ReadonlySet<ElementId>;
  erasing: ReadonlySet<ElementId>;
  reading: ReadonlyMap<ElementId, number>;
  readingSize: number;
  backdrops: ReadonlyMap<ElementId, TextBackdrop>;
  underlays: NoteUnderlays;
}

const NONE: ReadonlySet<ElementId> = new Set();

/** The element layer's view state. */
export const useElementView = create<ElementViewState>()(() => ({
  frozen: null,
  lifted: NONE,
  rising: NONE,
  erasing: NONE,
  reading: new Map(),
  readingSize: 0,
  backdrops: new Map(),
  underlays: new Map(),
}));

/** Freezes sections at their current size (`null` lets them grow again). */
export function setFrozenSections(ids: ReadonlySet<ElementId> | null): void {
  useElementView.setState({ frozen: ids });
}

/** Sets the elements drawn lifted (being dragged). */
export function setLiftedElements(ids: ReadonlySet<ElementId>): void {
  useElementView.setState({ lifted: ids.size === 0 ? NONE : ids });
}

/** Sets the elements drawn over the rest while they rise (none when empty). */
export function setRisingElements(ids: Iterable<ElementId>): void {
  const next = new Set(ids);
  const { rising } = useElementView.getState();
  if (next.size === rising.size && [...next].every((id) => rising.has(id))) return;
  useElementView.setState({ rising: next.size === 0 ? NONE : next });
}

/** Sets the strokes hidden under the eraser (`null` shows them all again). */
export function setErasingElements(ids: ReadonlySet<ElementId> | null): void {
  useElementView.setState({ erasing: ids === null || ids.size === 0 ? NONE : ids });
}
