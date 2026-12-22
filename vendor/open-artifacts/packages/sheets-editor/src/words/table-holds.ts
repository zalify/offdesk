import type { CellWrittenFromAnInteractive, ColumnOfATable, RowId, RowsOfACellTable, SheetId, TableWithColumns } from '@openartifactsai/sheets-core';
import { referencesWithNamedRangesExpanded } from '../formulas/references.ts';
import type { ColumnHolds, PageState, TableHolds } from '../state/initial-state.ts';
import type { CellArea } from '../selection/model.ts';
import type { RuleWordsNotRead } from './rule-formats.ts';
import { areaOfReference } from '../model/reference-areas.ts';
import {
  scenariosOfSheetView,
  scenarioCountsOf,
  scenarioValueOf,
  writtenValueOfCell,
  typedCellValueOf,
  areSameControlValues,
  DEFAULT_SCENARIO,
  isControlScenarioDriven,
} from '../state/places.ts';
import { readsAsStored } from '../model/workbook.ts';
import { scenarioRowsCache } from './scenario-caches.ts';
import { findSheetById } from '../grid/layout.ts';
import { columnLetters } from '../model/a1-references.ts';
import { cellValueOf, usersOfCell } from '../model/cell-values.ts';
import { tableReadAtCell, cellTableAt } from '../tables/filtered-rows.ts';
import { conditionalFormatSuggestionsOf } from '../format/conditional/agent-prompts.ts';
import type { CellId, CellOnShow, SheetRead, WorkbookReads } from '../model/workbook.ts';
/** Rows of a table that are not records (totals and the like), and what was seen while looking. */
export interface RowsNotRecords {
  rows: number[];
  isOneEmpty: boolean;
  /** The table is long, and its rows away from both ends were not looked at. */
  isMiddleUnread: boolean;
}
export interface ScenarioRowShared {
  key: string;
  label: string;
  was: string;
  now: string;
  putBack: CellWrittenFromAnInteractive;
  cell: { sheetId: SheetId; sheetName: string; address: string };
}
export interface ScenarioRowsShared {
  all: ScenarioRowShared[];
  scenarioName: string | null;
}
/** A cell on show in a row, at its column. */
interface CellShownInRow {
  columnIndex: number;
  shown: CellOnShow;
}
/** A number shown in a row, at its column. */
interface NumberInRow {
  columnIndex: number;
  number: number;
}
export function columnHoldsOf(reads: WorkbookReads, { table }: Pick<TableWithColumns, 'table'>, { c, name, kind }: ColumnOfATable): ColumnHolds {
  let found = reads.ask({
      kind: 'readValuesOfFilteredColumn',
      table,
      filter: null,
      c,
    }),
    valuesOfColumn = found?.kind === 'valuesOfFilteredColumn' ? found : null,
    cellAt = (rowId: RowId): CellId => ({
      sheetId: table.sheetId,
      rowId,
      columnId: c,
    }),
    [firstValue] = valuesOfColumn?.values.filter(({ value }) => value !== null) ?? [],
    dropdown = firstValue === void 0 ? null : reads.dropdownOf(cellAt(firstValue.firstInRow));
  return {
    c,
    name,
    kind,
    values: (valuesOfColumn?.values ?? []).map(({ value, firstInRow, records, indexAmongPicks = 0 }) => {
      let user = usersOfCell(reads.cellOf(cellAt(firstInRow)))[indexAmongPicks];
      return {
        value,
        records,
        userId: user?.userId ?? null,
      };
    }),
    areMoreValuesLeftOut: valuesOfColumn?.areMoreLeftOut ?? !0,
    optionsOfDropdown: dropdown?.options.map(({ label }) => label) ?? null,
  };
}
export function isTooMuchToRead(holds: TableHolds): boolean {
  let cached = tooMuchToReadCache.get(holds);
  if (cached !== undefined) return cached;
  let [optionCount, characterCount] = [0, 0];
  for (let { name, values, optionsOfDropdown } of holds.columns) {
    optionCount += optionsOfDropdown?.length ?? 0;
    characterCount += name?.length ?? 0;
    for (let option of optionsOfDropdown ?? []) characterCount += option.length;
    for (let { value } of values) characterCount += value?.kind === 'text' ? value.value.length : 0;
  }
  let isTooMuch = optionCount > MOST_DROPDOWN_OPTIONS_HELD || characterCount > MOST_TEXT_CHARACTERS_HELD;
  tooMuchToReadCache.set(holds, isTooMuch);
  return isTooMuch;
}
export function tableHoldsOf(reads: WorkbookReads, table: TableWithColumns): TableHolds {
  let sheet = reads.sheetAsItStands(table.table.sheetId);
  let key = JSON.stringify(table.table);
  let cached = sheet === null ? undefined : tableHoldsCache.get(sheet)?.get(key);
  if (cached !== undefined) return cached;
  let holds: TableHolds = {
    records: 0,
    columns: table.columns.map((column) => columnHoldsOf(reads, table, column)),
  };
  let isComplete = holds.columns.every(
    ({ values, areMoreValuesLeftOut }) => values.length > 0 || !areMoreValuesLeftOut,
  );
  if (sheet !== null && isComplete) tableHoldsCache.set(sheet, (tableHoldsCache.get(sheet) ?? new Map<string, TableHolds>()).set(key, holds));
  return holds;
}
export function tableAtCellCached(reads: WorkbookReads, cell: CellId): TableWithColumns | null {
  let sheet = reads.sheetAsItStands(cell.sheetId);
  let key = cell.rowId + ' ' + cell.columnId;
  let table = (sheet === null ? undefined : tableAtCellCache.get(sheet)?.get(key)) ?? tableReadAtCell(reads,cell);
  if (sheet !== null && table !== null) tableAtCellCache.set(sheet, (tableAtCellCache.get(sheet) ?? new Map<string, TableWithColumns | 'nowhere'>()).set(key, table));
  return table === 'nowhere' ? null : table;
}
export function footerRowsOfTableCached(reads: WorkbookReads, cell: CellId, tableAt: TableWithColumns): RowsOfACellTable | null {
  if (tableAt.table.rowUnderTheBody === null) return null;
  let cached = footerRowsCache.get(tableAt);
  if (cached !== undefined) return cached;
  let cellTable = cellTableAt(reads, cell);
  if (cellTable === null) return null;
  footerRowsCache.set(tableAt, cellTable.liveCellTable!.footerRows);
  return cellTable.liveCellTable!.footerRows;
}
export function lastRecordRowOfDeclaredTable(reads: WorkbookReads, cell: CellId, tableAt: TableWithColumns): RowId | null {
  if (tableAt.basis.kind !== 'declared') return null;
  let cached = lastRecordRowCache.get(tableAt);
  if (cached !== undefined) return cached;
  let suggestions = conditionalFormatSuggestionsOf(reads, cell, cell);
  if (suggestions === null) return null;
  lastRecordRowCache.set(tableAt, suggestions.table.records.bottomRight.r);
  return suggestions.table.records.bottomRight.r;
}
export function rowsThatAreNotRecords(
  reads: WorkbookReads,
  sheetId: SheetId,
  { topRowIndex, rowCount, leftColumnIndex, columnCount }: CellArea,
): RowsNotRecords {
  let rows: number[] = [];
  let isOneEmpty = false;
  let sumsByColumn = new Map<number, { sum: number; count: number }>();
  let rowsAtEachEnd = Math.max(Math.floor(MOST_CELLS_SCANNED_FOR_TOTALS / 2 / columnCount), 1);
  for (let index = 0; index < rowCount; index += 1) {
    if (index === rowsAtEachEnd && rowCount > 2 * rowsAtEachEnd) {
      index = rowCount - rowsAtEachEnd;
      sumsByColumn.clear();
    }
    let rowIndex = topRowIndex + index;
    let cells = reads
      .columnIndexesOnShowIn(sheetId, rowIndex)
      .filter((columnIndex) => columnIndex >= leftColumnIndex && columnIndex < leftColumnIndex + columnCount)
      .flatMap((columnIndex): CellShownInRow[] => {
        let cellId = reads.cellIdAt(sheetId, rowIndex, columnIndex);
        let shown = cellId === null ? null : reads.cellOnShowIn(cellId);
        return shown === null
          ? []
          : [
              {
                columnIndex,
                shown,
              },
            ];
      });
    isOneEmpty ||= cells.length === 0;
    let sumsReferencedRows = ({ columnIndex, shown }: CellShownInRow): boolean => {
      if (!('input' in shown) || shown.input.kind !== 'formula') return false;
      let spans = referencesWithNamedRangesExpanded(reads, shown.input.formula).slice(0, MOST_REFERENCES_READ).flatMap((reference) => {
        let area = reference.sheetId === sheetId ? areaOfReference(reads, reference) : null;
        let coversColumn = area !== null && area.leftColumnIndex <= columnIndex && columnIndex < area.leftColumnIndex + area.columnCount;
        let from = Math.max(area?.topRowIndex ?? 0, topRowIndex);
        let to = Math.min((area?.topRowIndex ?? 0) + (area?.rowCount ?? 0), topRowIndex + rowCount);
        return coversColumn && from < to
          ? [
              {
                from,
                to,
              },
            ]
          : [];
      });
      spans.sort((span, other) => span.from - other.from);
      let [rowsCovered, coveredTo] = [0, topRowIndex];
      for (let { from, to } of spans) {
        rowsCovered += Math.max(to - Math.max(from, coveredTo), 0);
        coveredTo = Math.max(coveredTo, to);
      }
      return rowsCovered >= 2;
    };
    let saysTotal = cells.slice(0, 2).some(({ shown }) => {
      let value = cellValueOf(shown);
      return value?.kind === 'text' && value.value.length <= MOST_NAME_CHARACTERS && totalRowLabelPattern.test(value.value);
    });
    let numbers = cells.flatMap(({ columnIndex, shown }): NumberInRow[] => {
      let value = cellValueOf(shown);
      return value?.kind === 'number' && value.value !== 0
        ? [
            {
              columnIndex,
              number: value.value,
            },
          ]
        : [];
    });
    let isSumOfRowsAbove = ({ columnIndex, number }: NumberInRow): boolean => {
      let { sum, count } = sumsByColumn.get(columnIndex) ?? {
        sum: 0,
        count: 0,
      };
      return count >= LEAST_ROWS_FOR_TOTAL && Math.abs(number - sum) <= 0.000000001 * Math.abs(sum);
    };
    let sumCount = numbers.filter(isSumOfRowsAbove).length;
    let isTotalRow = sumCount > 1 && sumCount * 2 > numbers.length;
    if (cells.length <= 1 || saysTotal || isTotalRow || cells.some(sumsReferencedRows)) {
      rows.push(rowIndex);
      continue;
    }
    for (let { columnIndex, number } of numbers) {
      let { sum, count } = sumsByColumn.get(columnIndex) ?? {
        sum: 0,
        count: 0,
      };
      sumsByColumn.set(columnIndex, {
        sum: sum + number,
        count: count + 1,
      });
    }
  }
  return {
    rows,
    isOneEmpty,
    isMiddleUnread: rowCount > 2 * rowsAtEachEnd,
  };
}

export function sharedRowsOfInteractive(
  { scenariosLastOn }: Pick<PageState, 'scenariosLastOn'>,
  reads: WorkbookReads,
  viewId: string,
): ScenarioRowsShared | null {
  let scenarios = scenariosOfSheetView(reads, viewId),
    counts = scenarioCountsOf(scenarios, scenariosLastOn.get(viewId)),
    cached = scenarioRowsCache.get(counts);
  if (cached !== void 0) return cached;
  let stored = readsAsStored(reads),
    { controls, scenarios: scenarioTables } = scenarios,
    { scenario, changed } = counts,
    rows = changed.flatMap((index): ScenarioRowShared[] => {
      let control = controls[index],
        value = control === void 0 ? void 0 : scenarioValueOf(scenario, index, control);
      if (control === void 0 || value === void 0) return [];
      let { at, place, label, text } = control;
      return [
        {
          key: `${place.input} ${place.row} ${place.column}`,
          label,
          was: writtenValueOfCell(stored, value, control, scenario, index),
          now: text,
          putBack: {
            ...place,
            value: typedCellValueOf(value),
          },
          cell: {
            sheetId: at.sheetId,
            sheetName: findSheetById(stored, at.sheetId)?.name ?? '',
            address: `${columnLetters(at.columnIndex)}${at.rowIndex + 1}`,
          },
        },
      ];
    }),
    usualScenario = scenarioTables.find(({ sets }) =>
      [...sets].every(([index, { value }]) => areSameControlValues(value, controls[index]?.usual ?? null)),
    ),
    shared =
      rows.length === 0
        ? null
        : {
            all: rows,
            scenarioName: (scenario === DEFAULT_SCENARIO ? usualScenario : scenario)?.name ?? null,
          };
  return (scenarioRowsCache.set(counts, shared), shared);
}

export function writeScenarioCells(
  { scenariosLastOn }: Pick<PageState, 'scenariosLastOn'>,
  reads: WorkbookReads,
  viewId: string,
  cells: readonly CellWrittenFromAnInteractive[],
): 'switch' | 'unlisted' | 'listed' {
  let scenarios = scenariosOfSheetView(reads, viewId),
    { controls, scenarios: scenarioTables } = scenarios,
    written = new Map(
      cells.map(({ input, row, column, value }) => [
        controls.findIndex(({ place }) => place.input === input && place.row === row && place.column === column),
        value !== null && 'value' in value ? value.value : null,
      ]),
    ),
    isScenarioWritten = ({ sets }: (typeof scenarioTables)[number]) =>
      [...sets].every(([index, { value }]) => written.has(index) && areSameControlValues(value, written.get(index) ?? null)),
    writtenControls = [...written.keys()].flatMap((index) => {
      let control = controls[index];
      return control === void 0
        ? []
        : [
            {
              index,
              control,
            },
          ];
    });
  if (writtenControls.some(({ control }) => isControlScenarioDriven(control, scenarioTables)) || (written.size >= 2 && scenarioTables.some(isScenarioWritten)))
    return 'switch';
  let { scenario } = scenarioCountsOf(scenarios, scenariosLastOn.get(viewId));
  return writtenControls.some(({ index, control }) => scenarioValueOf(scenario, index, control) === void 0) ? 'unlisted' : 'listed';
}
export const RULE_WORDS_NOT_READ: RuleWordsNotRead = {
  kind: 'notRead',
  isOnItsWay: false,
};
export const tableHoldsCache = new WeakMap<SheetRead, Map<string, TableHolds>>();
export const MOST_DROPDOWN_OPTIONS_HELD = 500;
export const MOST_TEXT_CHARACTERS_HELD = 500000;
export const tooMuchToReadCache = new WeakMap<TableHolds, boolean>();
export const tableAtCellCache = new WeakMap<SheetRead, Map<string, TableWithColumns | 'nowhere'>>();
export const footerRowsCache = new WeakMap<TableWithColumns, RowsOfACellTable | null>();
export const lastRecordRowCache = new WeakMap<TableWithColumns, RowId>();
export const MOST_CELLS_SCANNED_FOR_TOTALS = 1e5;
export const MOST_REFERENCES_READ = 100;
export const MOST_NAME_CHARACTERS = 100;
export const LEAST_ROWS_FOR_TOTAL = 3;
export const MOST_RULE_RANGES = 40;
export const totalRowLabelPattern =
  /^\s*(?:(?:grand\s+|sub-?\s*)?totals?|average|avg)\b|\b(?:(?:sub-?\s*)?totals?|average|avg|mean|roll-?\s?up)\s*[.:]?\s*$|^\s*(?:sum|mean|median|max|min|maximum|minimum|overall|grand|count|all|net|ytd|tot|Σ)\s*[.:]?\s*$/i;

export const NO_SHARED_ROWS: ScenarioRowsShared = {
  all: [],
  scenarioName: null,
};
