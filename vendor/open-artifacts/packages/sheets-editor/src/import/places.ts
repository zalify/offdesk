import type { SheetRead } from '../model/workbook.ts';
import type { RowId } from '@openartifactsai/sheets-core';
import type { ImportDestination, ImportFile, ImportPlace } from '../state/initial-state.ts';
import type { ImportReading } from '../state/event-reducer.ts';
/** An import into a table of a sheet. */
export type SheetDestination = Extract<ImportDestination, { kind: 'sheet' }>;
/** The best table of a sheet for a file, before its key columns are tried. */
export type ImportPlaceFound = Pick<ImportPlace, 'table' | 'intoColumns' | 'matchedCount'>;
interface ImportRowsCached {
  /** The line numbers the rows were taken from, joined. */
  lines: string;
  rows: string[][];
}
interface SharedRowsCached {
  sheet: SheetRead | null;
  /** What the rows were matched with, as JSON. */
  from: string;
  rowsShared: { rowId: RowId; at: number }[];
  /** Readings as the sheet holds, by JSON of the column and its reading. */
  readings: Map<string, ImportReading | null>;
}
export const importRowsCache = new WeakMap<string[][], ImportRowsCached>();
export const isLargeImportFile = ({ lines, columnCount }: Pick<ImportFile, 'lines' | 'columnCount'>) => lines.length * columnCount > 1e5;
export const sharedRowsCache = new WeakMap<string[][], SharedRowsCached>();
