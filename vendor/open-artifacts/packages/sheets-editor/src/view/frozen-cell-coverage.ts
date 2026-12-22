import { OFF_SCREEN_TOP } from './page-view.ts';
import type { DrawnCell, DrawnRow, PlainGrid } from '../grid/grid-drawing.tsx';

/** Where the frozen lines end over the cells, as the grid is drawn. */
export type FrozenEnds = Pick<PlainGrid, 'endOfFrozenColumns' | 'endOfFrozenRows'>;
/** How far frozen columns reach from the left, and frozen rows from the top, over the cells that scroll under them. */
export interface FrozenOverlayEdges {
  left: number;
  top: number;
}
type CellPlace = Pick<DrawnCell, 'frozenBy' | 'left' | 'width' | 'top' | 'height'>;
const isFrozenAcross = ({ frozenBy }: Pick<DrawnCell, 'frozenBy'>): boolean => frozenBy === 'column' || frozenBy === 'both';
const isFrozenDown = ({ frozenBy }: Pick<DrawnCell, 'frozenBy'>): boolean => frozenBy === 'row' || frozenBy === 'both';
/** Whether more than half of a scrolled cell lies under frozen columns or rows. */
export function isCellCoveredByFrozenLines(cell: CellPlace, row: Pick<DrawnRow, 'top'>, viewport: FrozenEnds): boolean {
  let edges = frozenOverlayEdges(viewport);
  return (
    (!isFrozenAcross(cell) && cell.left + cell.width / 2 < edges.left) ||
    (!isFrozenDown(cell) && row.top + cell.top + cell.height / 2 < edges.top)
  );
}
/**
 * The rows with the cells and row numbers that lie mostly under frozen lines marked: a plain cell that still shows
 * enough is kept with how much of it is covered, anything else is put behind bars.
 */
export function rowsWithFrozenCoverage(rows: readonly DrawnRow[], viewport: FrozenEnds): DrawnRow[] {
  let { left: frozenRight, top: frozenBottom } = frozenOverlayEdges(viewport);
  return rows.map((row) => {
    if (row.top <= OFF_SCREEN_TOP / 2) return row;
    let cells = row.cells.map((cell): DrawnCell => {
      if (cell.isActive || cell.isBehindBars || !isCellCoveredByFrozenLines(cell, row, viewport)) return cell;
      let coveredAtLeft = isFrozenAcross(cell) ? 0 : Math.max(0, frozenRight - cell.left);
      let coveredAtTop = isFrozenDown(cell) ? 0 : Math.max(0, frozenBottom - (row.top + cell.top));
      return isPlainDisplayCell(cell) &&
        cell.width - coveredAtLeft >= MIN_PARTIAL_CELL_SIZE &&
        cell.height - coveredAtTop >= MIN_PARTIAL_CELL_SIZE
        ? { ...cell, coveredAtLeft, coveredAtTop }
        : { ...cell, isBehindBars: true };
    });
    let heightInView = row.height - row.outOfViewAbove - row.outOfViewBelow;
    let isNumberCovered =
      !row.isNumberBehindBars && !row.isFrozen && row.top + row.outOfViewAbove + heightInView / 2 < frozenBottom;
    if (!isNumberCovered && cells.every((cell, index) => cell === row.cells[index])) return row;
    let numberCoveredAtTop = isNumberCovered ? frozenBottom - row.top : 0;
    let isNumberShownInPart = row.height - row.outOfViewBelow - numberCoveredAtTop >= MIN_PARTIAL_CELL_SIZE;
    let isNumberBehindBars = row.isNumberBehindBars || (isNumberCovered && !isNumberShownInPart);
    return {
      ...row,
      cells,
      numberCoveredAtTop: isNumberShownInPart ? numberCoveredAtTop : 0,
      isNumberBehindBars,
      isBehindBars: isNumberBehindBars && cells.every(({ isBehindBars }) => isBehindBars),
    };
  });
}
/** The least of a cell, across or down, worth showing beside frozen lines. */
export const MIN_PARTIAL_CELL_SIZE = 6;
/** Whether a cell shows only text: no link, person, list or linked words that a part of it could not hold. */
export const isPlainDisplayCell = (cell: Pick<DrawnCell, 'linkUrl' | 'isPerson' | 'listLines' | 'partsWithLinks'>): boolean =>
  cell.linkUrl === null &&
  !cell.isPerson &&
  cell.listLines.length === 0 &&
  cell.partsWithLinks.every(({ url }) => url === null);
export const frozenOverlayEdges = ({ endOfFrozenColumns, endOfFrozenRows }: FrozenEnds): FrozenOverlayEdges => ({
  left: endOfFrozenColumns?.isOverCells === true ? endOfFrozenColumns.at : 0,
  top: endOfFrozenRows?.isOverCells === true ? endOfFrozenRows.at : 0,
});
