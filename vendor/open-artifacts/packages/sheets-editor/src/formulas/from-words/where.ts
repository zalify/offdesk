import type { DecimalSignName } from '@openartifactsai/sheets-core';
import { rowSpansIn, mergedSpans } from '../../model/line-ids.ts';
import { rowSpanOfArea, areaToA1, areaWithRowSpan } from '../../model/a1-references.ts';
import type { LineSpan, OwnRowOrder } from '../../model/line-ids.ts';
import type { CellArea, CellPosition } from '../../selection/model.ts';
import type { HeldKind } from './area-holds.ts';
import type { HeadedColumn } from './plain-table.ts';
/** Where a formula is written from words: the cell's place and sheet, the headed columns around it, and what the areas it may name hold. */
export interface FormulaWhere extends CellPosition {
  rowCount: number;
  columnCount: number;
  ownRowOrder: null;
  decimalSign: DecimalSignName;
  columns: HeadedColumn[];
  firstColumnIndexOfTable: number | null;
  areRecordsPeriods: boolean;
  isWordOfAHeading(word: string): boolean;
  headings: string[];
  countOfColumnsThatHold(text: string): number;
  textHeldIn(area: CellArea, text: string): string | null;
  isTextPartOfALongerOneIn(area: CellArea, text: string): boolean;
  textsWrittenOtherwiseIn(area: CellArea, text: string): string[];
  canBeAddedUpIn(area: CellArea, label: string, otherLabels: string[]): boolean;
  endsInZerosAloneIn(area: CellArea): boolean;
  mayTextBeHeldIn(area: CellArea, text: string): boolean;
  kindsHeldIn(area: CellArea): Set<HeldKind>;
  mayStartWithAHeading(area: CellArea): boolean;
  areTooManyToKnow(area: CellArea): boolean;
  holdsTextsApartBySpacesAlone(area: CellArea): boolean;
  holdsNumbersAlone(area: CellArea): boolean;
  isAnyBlankIn(area: CellArea): boolean;
  isAnyFilledAndBlankIn(area: CellArea): boolean;
  isEveryNumberWholeIn(area: CellArea): boolean;
  risesOrFallsThroughoutIn(area: CellArea): boolean;
  isAnyRepeatedIn(area: CellArea): boolean;
  numbersLieIn(area: CellArea): [number, number] | null;
  runsOnFromRowToRow(area: CellArea): boolean;
}
export function areaToA1AsStored(area: CellArea, ownRowOrder: OwnRowOrder | null): string {
  let runs = rowSpansIn('stored', ownRowOrder, rowSpanOfArea(area));
  return [
    ...runs.slice(0, ROW_RUNS_SHOWN_IN_A1).map((run) => areaToA1(areaWithRowSpan(area, run))),
    ...(runs.length > ROW_RUNS_SHOWN_IN_A1 ? ['…'] : []),
  ].join(', ');
}
export function areasToA1AsStored(areas: CellArea[], ownRowOrder: OwnRowOrder | null): string {
  if (ownRowOrder === null) return areas.map(areaToA1).join(', ');
  let [firstArea] = areas;
  if (firstArea !== undefined && areas.length === 1) return areaToA1AsStored(firstArea, ownRowOrder);
  let byColumns = new Map<string, { like: CellArea; rows: LineSpan[] }>();
  for (let area of areas) {
    let key = `${area.leftColumnIndex} ${area.columnCount}`;
    let entry = byColumns.get(key) ?? {
      like: area,
      rows: [],
    };
    byColumns.set(key, entry);
    for (let run of rowSpansIn('stored', ownRowOrder, rowSpanOfArea(area))) entry.rows.push(run);
  }
  let storedAreas = [...byColumns.values()].flatMap(
    ({ like, rows }) => mergedSpans(rows).map((run) => areaWithRowSpan(like, run)),
  );
  let shownCount = Math.max(areas.length, ROW_RUNS_SHOWN_IN_A1);
  return [...storedAreas.slice(0, shownCount).map(areaToA1), ...(storedAreas.length > shownCount ? ['…'] : [])].join(', ');
}
export const ROW_RUNS_SHOWN_IN_A1 = 3;
export const labelWords = (text: string): string[] =>
  text
    .normalize('NFKD')
    .toLowerCase()
    .replaceAll('&', ' and ')
    .replaceAll(/[\p{M}'’]+|\.(?=[\p{L}\p{N}.])/gu, '')
    .split(/[^\p{L}\p{N}.]+/u)
    .filter((word) => word !== '' && word !== '.');
export const MIN_TYPO_WORD_LENGTH = 0;
