/**
 * When brush strokes are painted wet, and the cache key of one painting.
 * Pictures of the board always paint them wet; the board and the stroke
 * being drawn need the paint to run here, and draw vector paint in a frame
 * capture. While pictures and embeds are paused after an interrupted load,
 * the board's strokes draw vector paint, and so does a crayon being drawn.
 */

import { isWetBrush, type ColorScheme, type StrokeBrush, type WetStroke } from '@openartifactsai/whiteboard-core';

/** Where a stroke is drawn: on the board, as it is being drawn, or in a picture of the board. */
export type WetPlace = 'board' | 'drawing' | 'picture';

/** What decides whether a stroke is painted wet. */
export interface WetWay {
  brush: StrokeBrush | undefined;
  place: WetPlace;
  /** Pictures and embeds are paused after an interrupted load. */
  paused: boolean;
  /** The page is being captured frame by frame. */
  capture: boolean;
  /** Wet paint can be laid here. */
  engine: boolean;
}

/** True when a stroke is painted wet; otherwise it is drawn in vector paint. */
export function paintsWet({ brush, place, paused, capture, engine }: WetWay): boolean {
  if (!isWetBrush(brush)) return false;
  if (place === 'picture') return true;
  if (!engine || capture) return false;
  return !paused || (place === 'drawing' && brush !== 'pencil');
}

/** True when the page is being captured frame by frame. */
export function inFrameCapture(): boolean {
  return typeof document !== 'undefined' && document.documentElement.hasAttribute('data-frame-capture');
}

/** The fields a wet painting is made from. */
export interface WetStrokeFields extends Pick<WetStroke, 'wet' | 'edit'> {
  id: string;
  points: readonly number[];
  width: number;
  color: string;
  brush: StrokeBrush;
}

const pointKeys = new WeakMap<readonly number[], string>();

/** A short name of a stroke's points (FNV-1a of their values, and their count). */
export function wetPointsKey(points: readonly number[]): string {
  let key = pointKeys.get(points);
  if (key !== undefined) return key;
  let hash = 0x811c9dc5;
  for (const value of points) {
    const text = String(value);
    for (let index = 0; index < text.length; index++) hash = Math.imul(hash ^ text.charCodeAt(index), 0x01000193);
    hash = Math.imul(hash ^ 44, 0x01000193);
  }
  key = `${(hash >>> 0).toString(36)}.${points.length.toString(36)}`;
  pointKeys.set(points, key);
  return key;
}

const recordings = new WeakMap<object, string>();

function recordingKey(source: WetStrokeFields['edit'] | WetStrokeFields['wet']): string {
  if (!source) return '';
  const known = recordings.get(source);
  if (known) return known;
  const data = JSON.stringify(source);
  let hash = 0x811c9dc5;
  for (let i = 0; i < data.length; i++) hash = Math.imul(hash ^ data.charCodeAt(i), 0x01000193);
  const key = (hash >>> 0).toString(36) + '.' + data.length.toString(36);
  recordings.set(source, key);
  return key;
}

/** The cache key of one wet painting: the stroke, its points, width, color and brush, the scheme and the paint scale. */
export function wetStrokeKey(stroke: WetStrokeFields, scheme: ColorScheme, scale: number, seed?: number): string {
  // Identical coordinates can carry different pressure, tilt or timing.
  const recording = recordingKey(stroke.edit ?? stroke.wet);
  return `${stroke.id}|${recording}|${wetPointsKey(stroke.points)}|${String(stroke.width)}|${stroke.color}|${stroke.brush}|${scheme}|${String(scale)}${seed === undefined ? '' : `|${seed}`}`;
}
