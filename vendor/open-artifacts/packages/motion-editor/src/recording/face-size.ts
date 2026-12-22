/**
 * Resizing a recorded face from its handle: the handle sits on the corner that faces the middle of the picture, and
 * the face grows from there, its far corner staying put, so it grows away from the edges it is near.
 */

import { fitFacePlace, type FacePlace, type FrameSize } from '@openartifactsai/motion-core';

/** Which way the face grows on each axis: 1 right or down, -1 left or up. */
export interface FaceSide {
  x: 1 | -1;
  y: 1 | -1;
}

/** How far in from the corner of the face's box the handle sits, as a share of its width (on the circle's rim). */
export const HANDLE_INSET = 0.146;
/** A side kept after a resize is kept this long for the same place, so the handle does not jump across. */
export const SIDE_KEPT_MS = 5000;

export const growSide = (place: FacePlace): FaceSide => ({ x: place.x > 0.5 ? -1 : 1, y: place.y > 0.5 ? -1 : 1 });

/** The face's box in the picture, as fractions of its width and height. */
export function faceRect(place: FacePlace, frame: FrameSize): { x: number; y: number; w: number; h: number } {
  const tall = (place.w * frame.width) / frame.height;
  return { x: place.x - place.w / 2, y: place.y - tall / 2, w: place.w, h: tall };
}

/** The face at width `w` (as it fits), its corner opposite `side` where it was. */
export function resizeToward(place: FacePlace, w: number, side: FaceSide, frame: FrameSize): FacePlace {
  const fitted = fitFacePlace({ ...place, w }, frame).w;
  const grown = fitted - place.w;
  return fitFacePlace({ x: place.x + (side.x * grown) / 2, y: place.y + (side.y * grown * frame.width) / frame.height / 2, w: fitted }, frame);
}

/** The width a drag of the handle by `dx`, `dy` (pixels, on a picture `across` pixels wide) gives a face `from` wide. */
export const dragWidth = (from: number, dx: number, dy: number, side: FaceSide, across: number): number =>
  across > 0 ? from + (side.x * dx + side.y * dy) / 2 / (1 - HANDLE_INSET) / across : from;
