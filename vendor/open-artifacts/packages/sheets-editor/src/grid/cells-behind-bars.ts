import { textLineMiddleY, textRoomInWidth, CELL_TEXT_PADDING_X, compactOneLineRowHeight } from './cell-metrics.ts';
import { rowHeightForLinesAtDensity } from './cell-metrics-values.ts';
import { isPlainDisplayCell } from '../view/frozen-cell-coverage.ts';
import { drawnFormatsOf } from '../format/conditional/drawn-looks.ts';
import { cellColorsOfFormat } from '../format/cell-colors.ts';
import { colorsEqual } from '../model/colors.ts';
import { cellsHeightAboveFloats } from './geometry.ts';
import type { PageState } from '../state/initial-state.ts';
import type { TextMeasurer } from '../state/controller.ts';
import type { CellDensity } from './cell-metrics-values.ts';
import type { DrawnCell, DrawnRow } from './grid-drawing.tsx';
import type { PaneRect } from './geometry.ts';
import type { PaintPair } from './cell-drawing.tsx';
import type { WorkbookReads } from '../model/workbook.ts';
import type { SheetId } from '@openartifactsai/sheets-core';
/** What of a drawn cell tells where the middle of its text is. */
export type CellToFindTextIn = Pick<
  DrawnCell,
  | 'left'
  | 'width'
  | 'height'
  | 'text'
  | 'textLeft'
  | 'textWidth'
  | 'alignment'
  | 'format'
  | 'hiddenByBorderAtFoot'
  | 'isTextWrapped'
  | 'isPerson'
  | 'pill'
  | 'linkUrl'
  | 'checkbox'
>;
export function middleOfCellTextFromTop(
  cell: CellToFindTextIn,
  density: CellDensity,
  measurer: Pick<TextMeasurer, 'lineCountsOfWrappedTexts'>,
): number {
  let { height, format, hiddenByBorderAtFoot, text } = cell;
  if (isCellMarkInMiddle(cell)) return height / 2;
  let { vertical } = format.alignment;
  let { size } = format.font;
  let middle = textLineMiddleY(height, size, vertical, density, hiddenByBorderAtFoot);
  if (!cell.isTextWrapped || vertical === 'center') return middle;
  let [lineCount = 1] = measurer.lineCountsOfWrappedTexts([
    {
      text,
      font: format.font,
      widthInPixels: textRoomInWidth(cell.width),
    },
  ]);
  let extraHeight = rowHeightForLinesAtDensity(lineCount, size, density) - rowHeightForLinesAtDensity(1, size, density);
  return middle + ((vertical === 'top' ? 1 : -1) * extraHeight) / 2;
}
export function rowsWithCellsBehindBars(
  rows: readonly DrawnRow[],
  edges: number,
  density: CellDensity,
  measurer: Pick<TextMeasurer, 'lineCountsOfWrappedTexts'>,
): DrawnRow[] {
  return rows.map((row): DrawnRow => {
    let height = Math.max(row.height, ...row.cells.map(({ top, height: cellHeight }: DrawnCell) => top + cellHeight));
    if (row.top + height <= edges) return row;
    let cells = row.cells.map((cell: DrawnCell): DrawnCell =>
      !cell.isActive && row.top + cell.top + middleOfCellTextFromTop(cell, density, measurer) > edges
        ? {
            ...cell,
            isBehindBars: true,
          }
        : cell,
    );
    let heightInView = row.height - row.outOfViewAbove - row.outOfViewBelow;
    let isNumberBehindBars = row.top + row.outOfViewAbove + heightInView / 2 > edges;
    return {
      ...row,
      cells,
      isNumberBehindBars,
      isBehindBars: isNumberBehindBars && cells.every(({ isBehindBars: isCellBehindBars }: DrawnCell) => isCellBehindBars),
    };
  });
}
/** What of a drawn cell tells where its text shows, for keeping it clear of the bars. */
export type CellToClearOfBars = Pick<
  DrawnCell,
  | 'left'
  | 'width'
  | 'height'
  | 'format'
  | 'text'
  | 'textLeft'
  | 'textWidth'
  | 'alignment'
  | 'isTextWrapped'
  | 'isPerson'
  | 'pill'
  | 'linkUrl'
  | 'listLines'
  | 'partsWithLinks'
  | 'isFixAskedFor'
  | 'hiddenByBorderAtFoot'
>;
/** The stretch across and down where a cell's text shows. */
export interface SpanForBars {
  across: readonly [number, number];
  down: readonly [number, number];
}
/** What rows are kept clear of the boxes over the grid with. */
export interface ClearOfBarsLayout {
  density: CellDensity;
  leftOfBody: number;
  zoom: number;
  clearBody: Pick<PaneRect, 'width' | 'height'>;
  frozenEndAt: { columns: number | null; rows: number | null };
  eachKeepsAPart?: boolean;
}
/** A color the selected cells are drawn with, how it came, whether every cell has it, and the first different ones. */
export interface ColorOfCells {
  by: 'rule' | 'dropdown';
  isInEveryCell: boolean;
  paints: (PaintPair | null)[];
}
/** The colors the selected cells are drawn with, for the format bar to tell. */
export interface ColorsOfCells {
  fillColor: ColorOfCells | null;
  textColor: ColorOfCells | null;
  groundOfHeader: 'filtered' | 'found' | null;
  isGroundOfHeaderShown: boolean;
}
export function isCellTextOnlyAtCentre(cell: CellToClearOfBars): boolean {
  let { text, linkUrl, isPerson } = cell;
  if (text.trim() === '' && linkUrl === null && !isPerson) return !0;
  let isTextOffCell = cell.textLeft !== cell.left || cell.textWidth !== cell.width;
  return (
    (isTextOffCell || cell.isFixAskedFor) &&
    linkUrl === null &&
    !isPerson &&
    cell.listLines.length === 0 &&
    (isTextOffCell || cell.partsWithLinks.every(({ url }) => url === null))
  );
}

export function cellSpanForBars(cell: CellToClearOfBars, top: number, density: CellDensity): SpanForBars {
  let { left, width, height, format } = cell,
    [middleAcross, middleDown] = [left + width / 2, top + height / 2];
  if (isCellTextOnlyAtCentre(cell))
    return {
      across: [middleAcross, middleAcross],
      down: [middleDown, middleDown],
    };
  let [textStart, textEnd] = [Math.min(left, cell.textLeft), Math.max(left + width, cell.textLeft + cell.textWidth)],
    [insetStart, insetEnd] = insetSpan(textStart, textEnd),
    across = (
      {
        left: [insetStart, textEnd],
        center: [textStart, textEnd],
        right: [textStart, insetEnd],
      } satisfies Record<CellToClearOfBars['alignment'], readonly [number, number]>
    )[cell.alignment],
    isOneLineInset = !cell.isTextWrapped && cell.listLines.length === 0 && height >= compactOneLineRowHeight(format.font.size);
  if (
    cell.isPerson ||
    cell.pill !== null ||
    cell.linkUrl !== null ||
    cell.listLines.length > 0 ||
    cell.partsWithLinks.some(({ url }) => url !== null) ||
    cell.isTextWrapped
  )
    return {
      across,
      down: isOneLineInset ? insetSpan(top, top + height) : [top, top + height],
    };
  let lineMiddle = top + textLineMiddleY(height, format.font.size, format.alignment.vertical, density, cell.hiddenByBorderAtFoot);
  return {
    across,
    down: [Math.min(lineMiddle, middleDown), Math.max(lineMiddle, middleDown)],
  };
}

export function doBoxesOverlapWithin(box: BoxOverGrid, others: readonly BoxOverGrid[], least: number): BoxOverGrid | null {
  let grown = others.map((other: BoxOverGrid) => ({
      left: other.left - least,
      top: other.top - least,
      right: other.right + least,
      bottom: other.bottom + least,
    })),
    doOverlap = (one: BoxOverGrid, other: BoxOverGrid) =>
      one.left < other.right && other.left < one.right && one.top < other.bottom && other.top < one.bottom,
    areaOf = ({ left, top, right, bottom }: BoxOverGrid) => (right - left) * (bottom - top),
    largest: BoxOverGrid | null = null;
  for (let fromLeft of [box.left, ...grown.map((other) => other.right)])
    for (let toRight of [box.right, ...grown.map((other) => other.left)])
      for (let fromTop of [box.top, ...grown.map((other) => other.bottom)])
        for (let toBottom of [box.bottom, ...grown.map((other) => other.top)]) {
          let candidate = {
            left: Math.max(fromLeft, box.left),
            top: Math.max(fromTop, box.top),
            right: Math.min(toRight, box.right),
            bottom: Math.min(toBottom, box.bottom),
          };
          if (
            candidate.right - candidate.left >= least &&
            candidate.bottom - candidate.top >= least &&
            grown.every((other) => !doOverlap(candidate, other)) &&
            (largest === null || areaOf(candidate) > areaOf(largest))
          )
            largest = candidate;
        }
  return largest;
}

export function rowsClearOfBars(
  rows: readonly DrawnRow[],
  boxes: readonly BoxOverGrid[],
  { density, leftOfBody, zoom, clearBody, frozenEndAt, eachKeepsAPart = !1 }: ClearOfBarsLayout,
): readonly DrawnRow[] {
  let clearance = BARS_CLEARANCE / zoom,
    boxesOver = ({ across: [acrossStart, acrossEnd], down: [downStart, downEnd] }: SpanForBars) =>
      boxes.filter(
        (box: BoxOverGrid) =>
          box.left - clearance < acrossEnd && acrossStart < box.right + clearance && box.top - clearance < downEnd && downStart < box.bottom + clearance,
      ),
    cellClearOfBars = (cell: DrawnCell, top: number, rowInView: { top: number; bottom: number }): DrawnCell => {
      if (cell.isBehindBars) return cell;
      let cellBox = {
        left: cell.left,
        top,
        right: cell.left + cell.width,
        bottom: top + cell.height,
      };
      if (boxesOver(cellSpanForBars(cell, top, density)).length === 0) return cell;
      let keepsAPart = eachKeepsAPart && isPlainDisplayCell(cell);
      if (!cell.isActive && !cell.isFixAskedFor && !keepsAPart)
        return {
          ...cell,
          isBehindBars: !0,
        };
      let scrollsOn = (axis: 'column' | 'row') => cell.frozenBy !== axis && cell.frozenBy !== 'both',
        shownBox = {
          left: Math.max(cellBox.left + cell.hiddenAtLeft, (scrollsOn('column') ? (frozenEndAt.columns ?? 0) : 0) + clearance),
          top: Math.max(cellBox.top + cell.hiddenAtTop, rowInView.top, (scrollsOn('row') ? (frozenEndAt.rows ?? 0) : 0) + clearance),
          right: Math.min(cellBox.right, clearBody.width),
          bottom: Math.min(cell.mergedRowCount === null ? Math.min(cellBox.bottom, rowInView.bottom) : cellBox.bottom, clearBody.height - clearance),
        },
        clearPart = isCellTextOnlyAtCentre(cell) || keepsAPart ? doBoxesOverlapWithin(shownBox, boxes, clearance) : null;
      if (clearPart !== null)
        return {
          ...cell,
          stopWithin: {
            left: clearPart.left - cellBox.left,
            top: clearPart.top - cellBox.top,
            width: clearPart.right - clearPart.left,
            height: clearPart.bottom - clearPart.top,
          },
        };
      return cell.isActive
        ? cell
        : {
            ...cell,
            isBehindBars: !0,
          };
    };
  return rows.map((row: DrawnRow): DrawnRow => {
    let rowInView = {
        top: row.top + row.outOfViewAbove,
        bottom: row.top + row.height - row.outOfViewBelow,
      },
      cells = row.cells.map((cell: DrawnCell) => cellClearOfBars(cell, row.top + cell.top, rowInView)),
      middleOfNumber = (rowInView.top + rowInView.bottom) / 2,
      isNumberBehindBars =
        row.isNumberBehindBars ||
        boxesOver({
          across: [-leftOfBody / 2, -leftOfBody / 2],
          down: [middleOfNumber, middleOfNumber],
        }).length > 0;
    if (isNumberBehindBars === row.isNumberBehindBars && cells.every((cell, index) => cell === row.cells[index])) return row;
    return {
      ...row,
      cells,
      isNumberBehindBars,
      isBehindBars: isNumberBehindBars && cells.every(({ isBehindBars }) => isBehindBars),
    };
  });
}

export function differentColorsOfFirst(paints: readonly (PaintPair | null)[]): (PaintPair | null)[] {
  let [first = null] = paints,
    other = paints.find((paint) => !isSameColorPair(paint, first));
  return other === void 0 ? [first] : [first, other];
}

export function formatsDrawnForBars(reads: WorkbookReads, sheetId: SheetId, cells: readonly DrawnCell[]): ColorsOfCells {
  let givenFormats = reads.formatsGivenIn(sheetId),
    hasRules = givenFormats.formats.length + givenFormats.colorScales.length > 0,
    looks = drawnFormatsOf(reads, sheetId, givenFormats),
    looksOfCells = (hasRules ? cells : []).flatMap((cell: DrawnCell) => {
      let position = {
          rowIndex: cell.rowNumber - 1,
          columnIndex: cell.columnNumber - 1,
        },
        cellId = reads.cellIdAt(sheetId, position.rowIndex, position.columnIndex);
      return cellId === null
        ? []
        : {
            cell,
            own: reads.formatOf(cellId),
            look: looks.lookOf(cellId, position),
          };
    }),
    fillsByRule = looksOfCells.filter(({ own, look }) => !isSameColorPair(look.paints.fill, cellColorsOfFormat(own).fill)).length,
    cellsWithText = cells.filter(({ text }) => text !== ''),
    textColorsByRule = looksOfCells.filter(
      ({ cell, own, look }) => cell.text !== '' && cell.pill === null && !colorsEqual(look.format.font.color, own.font.color),
    ).length,
    textColorsOfOptions = cellsWithText.filter(({ pill }) => pill !== null && pill.text !== null).length,
    [firstCell] = cells,
    areAllHeadings = cells.every(({ isHeadingOfTable }) => isHeadingOfTable);
  return {
    fillColor:
      fillsByRule === 0
        ? null
        : {
            by: 'rule',
            isInEveryCell: fillsByRule === cells.length,
            paints: differentColorsOfFirst(cells.map(({ paints }) => paints.fill)),
          },
    textColor:
      textColorsByRule + textColorsOfOptions === 0
        ? null
        : {
            by: textColorsByRule > 0 ? 'rule' : 'dropdown',
            isInEveryCell: Math.max(textColorsByRule, textColorsOfOptions) === cellsWithText.length,
            paints: differentColorsOfFirst(cellsWithText.map(({ pill, paints }) => pill?.text ?? paints.text)),
          },
    groundOfHeader: firstCell !== void 0 && areAllHeadings ? (firstCell.hasTintOfFilterHeader ? 'filtered' : 'found') : null,
    isGroundOfHeaderShown: areAllHeadings && cells.every(({ paints }) => paints.fill === null),
  };
}
/** The edges of a box over the grid, measured in the grid's body. */
export interface BoxOverGrid {
  left: number;
  top: number;
  right: number;
  bottom: number;
}
export const BARS_CLEARANCE = 3;
export const isCellMarkInMiddle = (cell: Pick<DrawnCell, 'checkbox' | 'text' | 'isPerson'>): boolean => cell.checkbox !== null || (cell.text.trim() === '' && !cell.isPerson);

export const cellsTopClearOfBars = (
  view: Pick<PageState, 'isNarrowByTouch' | 'isWideByTouch' | 'zoom' | 'gridHeight' | 'heightUnderWhatFloats'>,
): number => (view.isNarrowByTouch || view.isWideByTouch ? cellsHeightAboveFloats(view) - BARS_CLEARANCE / view.zoom : 1 / 0);

export const CELL_TEXT_INSET = CELL_TEXT_PADDING_X / 2 - 1;

export const insetSpan = (start: number, end: number): readonly [number, number] =>
  end - start > 2 * CELL_TEXT_INSET ? [start + CELL_TEXT_INSET, end - CELL_TEXT_INSET] : [start, end];

export const NO_COLORS_OF_CELLS: ColorsOfCells = {
  fillColor: null,
  textColor: null,
  groundOfHeader: null,
  isGroundOfHeaderShown: !1,
};

export const isSameColorPair = (one: PaintPair | null | undefined, other: PaintPair | null | undefined): boolean =>
  one?.onLight === other?.onLight && one?.onDark === other?.onDark;
