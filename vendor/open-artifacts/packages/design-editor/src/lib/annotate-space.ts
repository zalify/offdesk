/**
 * The spaces the marks of a Design comment are kept in (services/annotate.ts): an artboard's own pixels, with its
 * file as its id, or the pixels of a canvas page. Pure, so it can be tested without a canvas.
 */

import type { BoardEntry } from '@openartifactsai/design-core';
import type { AnnotationSpace } from '@openartifactsai/editor-kit';

/** Where the marks of a comment are kept: an artboard's pixels, or the canvas's. */
export type MarksPlace = { kind: 'artboard'; board: string } | { kind: 'canvas' };

export const CANVAS_PLACE: MarksPlace = { kind: 'canvas' };

/**
 * The space of a place on page `page` (`null`: a canvas without pages). An artboard's says its size; the canvas has
 * no edges. Written `artboard`, not `frame`, so the agent reads "artboard pixels" and the artboard's file.
 */
export function spaceOfPlace(place: MarksPlace, page: string | null, entry: BoardEntry | undefined): AnnotationSpace {
  if (place.kind === 'canvas') return { kind: 'canvas', unit: 'px', ...(page ? { at: { page } } : {}) };
  return {
    kind: 'artboard',
    unit: 'px',
    ...(entry ? { width: Math.round(entry.w), height: Math.round(entry.h) } : {}),
    at: { artboard: place.board, ...(page ? { page } : {}) },
  };
}

/** The place a stored space names, or `null` for a space Design does not keep marks in. */
export function placeOfSpace(space: AnnotationSpace): MarksPlace | null {
  if (space.kind === 'canvas' && space.unit === 'px') return CANVAS_PLACE;
  if (space.kind === 'artboard' && space.unit === 'px' && typeof space.at?.artboard === 'string') return { kind: 'artboard', board: space.at.artboard };
  return null;
}

/** Two spaces are one: the same artboard (its size and page describe it, they do not name it), or the canvas of one page. */
export function sameDesignSpace(a: AnnotationSpace, b: AnnotationSpace): boolean {
  if (a.kind !== b.kind || a.unit !== b.unit) return false;
  if (a.kind === 'artboard') return a.at?.artboard === b.at?.artboard;
  return (a.at?.page ?? null) === (b.at?.page ?? null);
}

/** The topmost of `shown` (bottom first) that a canvas point lands on, or `null`: the empty canvas. */
export function artboardAt(boards: Readonly<Record<string, BoardEntry>>, shown: readonly string[], point: { x: number; y: number }): string | null {
  for (const path of [...shown].reverse()) {
    const e = boards[path];
    if (e && point.x >= e.x && point.x <= e.x + e.w && point.y >= e.y && point.y <= e.y + e.h) return path;
  }
  return null;
}
