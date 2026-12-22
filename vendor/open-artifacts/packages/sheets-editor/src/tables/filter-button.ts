import { isCellShownBlank } from '../format/shown-text.ts';
import { activeAnchorCell } from '../selection/model.ts';
import { ownFilterAtCell, isOwnFilterDrawn, filterTableAtCell, saidOfSortColumn } from './own-filters.ts';
import type { SaidOfSortColumn, TableToFilter } from './own-filters.ts';
import type { ColumnId } from '@openartifactsai/sheets-core';
import { filterValueOfCell, isOneCellSelected, isCellInFilterRecords, ownFilterRecordsArea } from './own-filter-actions.ts';
import { cellShownText } from '../clipboard/text-escaping.ts';
import { hasOtherRanges } from '../selection/several-ranges.ts';
import type { PageState } from '../state/initial-state.ts';
import type { CellId, WorkbookReads } from '../model/workbook.ts';
/** A column of a table to sort, as said: its name, what it holds, and the first and last of its options, if it is a column of options. */
export interface SortColumnSaid extends Omit<SaidOfSortColumn, 'direction'> {
  c: ColumnId;
  ends: [string, string] | null;
}
/** What the filter button does: turn a filter on, or take the one drawn away (only a sort, when the table has no filter). */
export type FilterButtonAct = { kind: 'turnOn' } | { kind: 'remove'; tableKey: string; isOfSortAlone?: true };
/** What the filter buttons offer for the active cell: the filter act, and the cell's text to filter by. */
export interface FilterButtonOffer {
  filter: FilterButtonAct;
  /** `null` when filtering by the cell is not offered; `''` for a blank cell. */
  valueOfCell: string | null;
}
export function hasFilledNeighbour(reads: WorkbookReads, cell: CellId): boolean {
  const position = reads.positionOfCell(cell);
  return (
    position !== null &&
    NEIGHBOUR_STEPS.some(([rowStep, columnStep]) => {
      const cellId = reads.cellIdAt(cell.sheetId, position.rowIndex + rowStep, position.columnIndex + columnStep);
      return cellId !== null && !isCellShownBlank(reads.cellOnShowIn(cellId));
    })
  );
}
export function canFilterAtCell(reads: WorkbookReads, ownFilter: TableToFilter | null, cell: CellId): boolean {
  let filter = ownFilter ?? filterTableAtCell(reads, cell);
  if (filter !== null) return isCellInFilterRecords(reads, filter, cell);
  return filterValueOfCell(reads, cell) !== null || hasFilledNeighbour(reads, cell);
}
export function filterButtonOffer(state: PageState, reads: WorkbookReads): FilterButtonOffer | null {
  if (!isNavigatingOneRange(state)) return null;
  const cell = activeAnchorCell(state, reads);
  const ownFilter = ownFilterAtCell(state, reads, cell);
  const isBlank = filterValueOfCell(reads, cell) === null;
  const isValueOffered = isOneCellSelected(state, reads) && canFilterAtCell(reads, ownFilter, cell);
  return {
    filter:
      ownFilter === null || !isOwnFilterDrawn(state, ownFilter)
        ? {
            kind: 'turnOn',
          }
        : {
            kind: 'remove',
            tableKey: ownFilter.key,
            ...(ownFilter.filter === null && ownFilter.sort !== null ? { isOfSortAlone: true } : {}),
          },
    valueOfCell: !isValueOffered ? null : isBlank ? '' : cellShownText(reads.cellOnShowIn(cell), reads.decimalSign),
  };
}

/** A function that works its value out the first time it is called, and gives the same value after. */
export function onceLazily<Value>(workOut: () => Value): () => Value {
  let worked: { is: Value } | null = null;
  return () =>
    (worked ??= {
      is: workOut(),
    }).is;
}

/** The columns of a table to sort as said, with what each holds and, for a column of options, its first and last option. */
export function sortColumnsSaid(reads: WorkbookReads, ownFilter: TableToFilter): SortColumnSaid[] {
  let recordsArea = ownFilterRecordsArea(reads, ownFilter),
    { sheetId } = ownFilter.table;
  return ownFilter.columns.map(({ c: columnId }): SortColumnSaid => {
    let { column, holds } = saidOfSortColumn(reads, ownFilter, {
        c: columnId,
        direction: 'ascending',
      }),
      columnIndex = reads.columnIndexOf(sheetId, columnId),
      firstCell = holds !== 'options' || recordsArea === null || columnIndex === null ? null : reads.cellIdAt(sheetId, recordsArea.topRowIndex, columnIndex),
      options = firstCell === null ? undefined : reads.dropdownOf(firstCell)?.options,
      [first, last] = [options?.[0]?.label, options?.at(-1)?.label];
    return {
      c: columnId,
      column,
      holds,
      ends: first === undefined || last === undefined || first === last ? null : [first, last],
    };
  });
}
export const NEIGHBOUR_STEPS: [rowStep: number, columnStep: number][] = [
  [-1, 0],
  [1, 0],
  [0, -1],
  [0, 1],
];
export const isNavigatingOneRange = (state: PageState): boolean => state.mode.kind === 'navigating' && !hasOtherRanges(state);
