import type { RowId } from '@openartifactsai/sheets-core';
import type { CellArea } from '../../selection/model.ts';
/** A kind of value an area holds, as the formulas written from words tell them apart. */
export type HeldKind =
  | 'severalPeople'
  | 'trueOrFalse'
  | 'error'
  | 'number'
  | 'percent'
  | 'date'
  | 'time'
  | 'dateAndTime'
  | 'text'
  | 'numberAsText';
/** What the cells of an area hold, counted once for the words of a formula to be read against. */
export interface AreaHolds {
  filledCount: number;
  kinds: Set<HeldKind>;
  /** Each text held, lower-cased, to how it is first spelled. */
  spelled: Map<string, string>;
  /** Each text held, lower-cased with its spaces squeezed out, to the lower-cased text, or null when texts apart by spaces alone share it. */
  squeezed: Map<string, string | null>;
  isTooMany: boolean;
  isAnyRepeated: boolean;
  textCount: number;
  numberCount: number;
  sum: number;
  /** The number in each filled row, or null when that row holds something else. */
  byRow: Map<RowId, number | null>;
  /** The lowest and highest numbers held. */
  numbersLieIn: [number, number] | null;
  isEveryNumberWhole: boolean;
  isAnyFilledAndBlank: boolean;
}
