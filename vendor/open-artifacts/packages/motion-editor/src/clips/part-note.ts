/**
 * The line under the part's Start and End fields: an edge the dialog held at a limit or pushed along (grey), or typed
 * text it could not read (red). Fields name the edge as their visible labels do ("Start", "End").
 */

import { heldAtLimitMessage, notANumberMessage } from '@openartifactsai/ui/number-entry';
import * as words from './words.ts';

export type PartEdge = 'start' | 'end';

export interface PartSpan {
  start: number;
  end: number;
}

export interface PartNote {
  edge: PartEdge;
  words: string;
  /** Nothing changed: shown as an error. */
  refused: boolean;
}

const tenths = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 });

export const edgeName = (edge: PartEdge): string => (edge === 'start' ? words.START : words.END);

/** A time in the part as the note writes it: "1.5 s", "12 s". */
export const partSeconds = (seconds: number): string => `${tenths.format(seconds)} ${words.SECONDS_UNIT}`;

const otherEdge = (edge: PartEdge): PartEdge => (edge === 'start' ? 'end' : 'start');

/** What moving `edge` did to the other one: pushed later (it can't go lower) or earlier, or nothing. */
export function pushedLine(edge: PartEdge, before: PartSpan, after: PartSpan): string | null {
  const other = otherEdge(edge);
  if (after[other] === before[other]) return null;
  return heldAtLimitMessage(after[other] > before[other] ? 'min' : 'max', partSeconds(after[other]), edgeName(other));
}

/**
 * The note after a typed value for `edge` was left: `held` says where the field kept it when that differs from what
 * was typed (higher than allowed: 'max'), then the other edge if it was pushed. `null` when nothing moved but the typed
 * edge.
 */
export function typedNote(edge: PartEdge, held: 'max' | 'min' | null, before: PartSpan, after: PartSpan): PartNote | null {
  const lines = [held === null ? null : heldAtLimitMessage(held, partSeconds(after[edge]), edgeName(edge)), pushedLine(edge, before, after)].filter(
    (line): line is string => line !== null,
  );
  return lines.length === 0 ? null : { edge, words: lines.join(' '), refused: false };
}

/** The note after a step (a key on the strip, Enter in a field): only an edge it pushed. */
export function steppedNote(edge: PartEdge, before: PartSpan, after: PartSpan): PartNote | null {
  const line = pushedLine(edge, before, after);
  return line === null ? null : { edge, words: line, refused: false };
}

/** The note when the typed text was no number (or nothing): the part stays as it was. */
export const refusedNote = (edge: PartEdge): PartNote => ({ edge, words: notANumberMessage(edgeName(edge), words.SECONDS_UNIT), refused: true });
