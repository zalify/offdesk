/** Readings made under an earlier load of the film, shown until their parts are read again. */

import { lineAsRetyped, retypedSince, type RetypedLine } from '@openartifactsai/motion-core';
import type { ReadLine } from './film-text.ts';

/** A reading made under an earlier load, with the retyped lines in force then. */
export interface EarlierReading {
  lines: readonly ReadLine[] | null;
  retyped: readonly RetypedLine[];
}

/** What the reader holds: this load's readings, the lines they were made with, and earlier loads' readings. */
export interface ReadingsHeld {
  load: unknown;
  retyped: readonly RetypedLine[];
  read: ReadonlyMap<string, readonly ReadLine[] | null>;
  earlier: ReadonlyMap<string, EarlierReading>;
}

/**
 * The readings to show for the load `meta`, its retyped lines being `retyped`: this load's, and where a part is not
 * read again yet, an earlier load's with its lines put as the film shows them now.
 */
export function readingsToShow(
  state: ReadingsHeld,
  meta: unknown,
  retyped: readonly RetypedLine[],
): ReadonlyMap<string, readonly ReadLine[] | null> {
  const current = state.load === meta;
  const older: [string, EarlierReading][] = [...state.earlier];
  if (!current) for (const [key, lines] of state.read) older.push([key, { lines, retyped: state.retyped }]);
  const shown = new Map<string, readonly ReadLine[] | null>(current ? state.read : []);
  for (const [key, reading] of older) {
    if (shown.has(key)) continue;
    const changes = retypedSince(reading.retyped, retyped);
    shown.set(key, reading.lines === null || changes.size === 0 ? reading.lines : reading.lines.map((line) => ({ ...line, text: lineAsRetyped(line.text, changes) })));
  }
  return shown;
}
