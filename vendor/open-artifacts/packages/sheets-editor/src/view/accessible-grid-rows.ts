import { OFF_SCREEN_TOP, type GridOfPage } from './page-view.ts';
import type { DrawnRow } from '../grid/grid-drawing.tsx';
import * as React from 'react';
import { prefersReducedMotion } from '../kit/platform.ts';

/** Tells each chip's words how much room they have, as the observer measures it. */
export function noteChipWordsRoom(entries: readonly ResizeObserverEntry[]): void {
  for (let { target, contentRect } of entries)
    if (hasStyle(target)) target.style.setProperty('--sheet-room-of-chip-words', `${contentRect.width}px`);
}

/** Watches a chip's words for the room they have; the returned function stops watching. */
export function watchChipWordsRoom(element: HTMLElement | null): (() => void) | undefined {
  let view = element?.ownerDocument.defaultView ?? null;
  if (element === null || view?.ResizeObserver === void 0) return;
  let observer = CHIP_WORDS_OBSERVERS.get(view) ?? new view.ResizeObserver(noteChipWordsRoom);
  return (CHIP_WORDS_OBSERVERS.set(view, observer), observer.observe(element), () => observer.unobserve(element));
}

/** What stays the same while the grid stands still around the active cell; null while something else is marked on it. */
export function activeCellStillness(
  grid: Pick<
    GridOfPage,
    'otherRangeBoxes' | 'headersKept' | 'boxesLitByLink' | 'areColumnsDrawnAsLanded' | 'body' | 'activeCellElementId' | 'rows' | 'columnHeaders'
  >,
): string | null {
  if (
    grid.otherRangeBoxes.length > 0 ||
    grid.headersKept.some(({ selectionBoxes }) => selectionBoxes.length > 0) ||
    grid.boxesLitByLink.length > 0 ||
    grid.areColumnsDrawnAsLanded
  )
    return null;
  let { body } = grid;
  return [
    grid.activeCellElementId,
    [body.left, body.top, body.width, body.height],
    grid.rows.map(({ key, top, height }) => [key, top, height]),
    grid.columnHeaders.map(({ key, left, width }) => [key, left, width]),
  ].join();
}

/** A mark on the cells where it now stands, moving there from `from` when that is another place. */
export function cellMarkPlace(element: HTMLElement, from: BoxOfStyle | null): CellMark {
  let [place, cut] = [boxOfStyle(element.style), element.style.clipPath];
  if (from === null || isSamePlace(from, place))
    return {
      element,
      place,
      cut,
      from: place,
      motion: null,
    };
  let shown: Keyframe = element.hasAttribute('data-is-one-cell')
      ? {
          visibility: 'visible',
        }
      : {},
    motion = element.animate(
      [
        {
          ...from,
          ...shown,
        },
        {
          ...place,
          ...shown,
        },
      ],
      CELL_MARK_MOTION,
    );
  return {
    element,
    place,
    cut,
    from,
    motion,
  };
}

/** The mark once its element is drawn again: kept when it stands still, else moved from where `before` was. */
export function cellMarkAfter(element: HTMLElement | null, mark: CellMark | null, before: CellMark | null): CellMark | null {
  let sameCut = before?.cut === element?.style.clipPath ? before : null;
  if (element !== null && sameCut === mark && mark?.element === element && isSamePlace(mark.place, boxOfStyle(element.style))) return mark;
  let from = sameCut !== null && isMotionRunning(sameCut) ? boxOfStyle(getComputedStyle(sameCut.element)) : (sameCut?.place ?? null);
  return (mark?.motion?.cancel(), element === null ? null : cellMarkPlace(element, from));
}

/** The fill handle's mark, moving along with the range's mark while that moves. */
export function cellMarkMoving(element: HTMLElement | null, mark: CellMark | null, range: CellMark | null): CellMark | null {
  if ((mark?.motion?.cancel(), element === null)) return null;
  if (range === null || !isMotionRunning(range)) return cellMarkPlace(element, null);
  let place = boxOfStyle(element.style),
    edgeFrom = (edge: 'left' | 'top'): string => `${parseFloat(place[edge]) + farEdgeOf(range.from, edge) - farEdgeOf(range.place, edge)}px`,
    moving = cellMarkPlace(element, {
      ...place,
      left: edgeFrom('left'),
      top: edgeFrom('top'),
    });
  if (moving.motion !== null) moving.motion.currentTime = range.motion?.currentTime ?? 0;
  return moving;
}

/** Moves the marks of the range, the fill handle and the fill preview with the active cell while the grid stands still; the refs go on their elements. */
export function useCellMarkMotion(stillness: string | null, looks: unknown): CellMarkRefs {
  let rangeRef = React.useRef<HTMLDivElement | null>(null),
    handleRef = React.useRef<HTMLDivElement | null>(null),
    fillRef = React.useRef<HTMLDivElement | null>(null),
    lastRef = React.useRef<{ stillness: string | null; marks: CellMarks }>({
      stillness,
      marks: NO_CELL_MARKS,
    }),
    looksKey = stillness === null ? null : JSON.stringify(looks);
  return (
    React.useLayoutEffect(() => {
      let { marks, stillness: stillnessBefore } = lastRef.current,
        movesWithCell = looksKey !== null && stillness === stillnessBefore && !prefersReducedMotion(),
        isFillGone = marks.fill !== null && fillRef.current === null,
        fill = cellMarkAfter(fillRef.current, marks.fill, movesWithCell ? (marks.fill ?? marks.range) : null),
        range = cellMarkAfter(rangeRef.current, marks.range, movesWithCell && !isFillGone ? marks.range : null),
        handle = cellMarkMoving(handleRef.current, marks.handle, range);
      lastRef.current = {
        stillness,
        marks: {
          range,
          handle,
          fill,
        },
      };
    }, [stillness, looksKey]),
    {
      range: rangeRef,
      handle: handleRef,
      fill: fillRef,
    }
  );
}
/** Where a mark on the cells stands, as its style tells it. */
export type BoxOfStyle = { left: string; top: string; width: string; height: string };
/** A mark on the cells, where it stands and where it moves from. */
export interface CellMark {
  element: HTMLElement;
  place: BoxOfStyle;
  cut: string;
  from: BoxOfStyle;
  motion: Animation | null;
}
interface CellMarks {
  range: CellMark | null;
  handle: CellMark | null;
  fill: CellMark | null;
}
/** The elements of the marks that move with the active cell. */
export interface CellMarkRefs {
  range: React.RefObject<HTMLDivElement | null>;
  handle: React.RefObject<HTMLDivElement | null>;
  fill: React.RefObject<HTMLDivElement | null>;
}
/** A cell of a heading row read to screen readers: the column's title, or `null` when the column has none. */
export interface CellForReader {
  key: string;
  columnNumber: number;
  left: number;
  width: number;
  words: string | null;
  headsItsColumn: boolean;
}
/** A table's heading row as screen readers are given it. */
export interface RowForReader {
  rowNumber: number;
  headerText: string;
  cells: CellForReader[];
}
/** A heading row the drawn rows leave out, and the drawn row it is read before. */
export interface HeaderMissingFromRows {
  row: RowForReader;
  goesBefore: DrawnRow | undefined;
}
type RowOfReader = Pick<DrawnRow, 'rowNumber' | 'top' | 'isBehindBars' | 'headerText'> & {
  cells: readonly { columnNumber: number }[];
};
/** Whether a row is parked above the grid, out of sight. */
export const isRowAtTop = ({ top }: Pick<DrawnRow, 'top'>): boolean => top <= OFF_SCREEN_TOP / 2;
/** The rows with those parked above the grid moved last, so readers meet the rows in sight first. */
export const rowsAtTopLast = <Row extends Pick<DrawnRow, 'top'>>(rows: readonly Row[]): readonly Row[] =>
  rows.some(isRowAtTop) ? [...rows.filter((row) => !isRowAtTop(row)), ...rows.filter(isRowAtTop)] : rows;
/** The heading rows the drawn rows do not read out, each with the drawn row it goes before. */
export const headersMissingFromRows = (
  headers: readonly RowForReader[],
  rows: readonly Pick<DrawnRow, 'rowNumber' | 'top' | 'isBehindBars'>[],
  areRowsAtTopLeftOut: boolean,
): HeaderMissingFromRows[] =>
  headers
    .filter((header) =>
      rows.every((row) => row.rowNumber !== header.rowNumber || row.isBehindBars || (areRowsAtTopLeftOut && isRowAtTop(row))),
    )
    .map((row) => ({
      row,
      goesBefore: rows.find(({ rowNumber }) => rowNumber > row.rowNumber) as DrawnRow | undefined,
    }));
/** Every column some header or drawn row has a cell in, in order. */
export const accessibleColumnNumbers = (
  columnHeaders: readonly { columnNumber: number }[],
  rows: readonly Pick<RowOfReader, 'isBehindBars' | 'cells'>[],
): number[] =>
  [
    ...new Set([
      ...columnHeaders.map(({ columnNumber }) => columnNumber),
      ...rows.flatMap((row) => (row.isBehindBars ? [] : row.cells.map(({ columnNumber }) => columnNumber))),
    ]),
  ].toSorted((first, second) => first - second);
/** The columns among those given that the cells have no cell in. */
export const missingColumnNumbers = (cells: readonly { columnNumber: number }[], columnNumbers: readonly number[]): number[] =>
  columnNumbers.filter((columnNumber) => cells.every((cell) => cell.columnNumber !== columnNumber));
/** The columns strictly between two, either of which may be open. */
export const columnsInsideSpan = (
  columnNumbers: readonly number[],
  after: number | undefined,
  before: number | undefined,
): number[] =>
  columnNumbers.filter((columnNumber) => (after === undefined || columnNumber > after) && (before === undefined || columnNumber < before));
/** A key that changes whenever the rows and headers readers are given, or the columns they hold places for, change. */
export const accessibleGridHeaderKey = (
  rows: readonly Pick<DrawnRow, 'top' | 'isBehindBars' | 'headerText'>[],
  headers: readonly HeaderMissingFromRows[],
  columnNumbers: readonly number[],
): string =>
  [
    ...rows.flatMap((row) =>
      isRowAtTop(row)
        ? []
        : headers
            .filter(({ goesBefore }) => goesBefore === row)
            .map((header) => `for ${header.row.headerText}`)
            .concat(row.isBehindBars ? [] : [row.headerText]),
    ),
    '|',
    ...columnNumbers,
  ].join(' ');

export const CHIP_WORDS_OBSERVERS = new WeakMap<Window, ResizeObserver>();

export const hasStyle = (target: Element): target is HTMLElement => 'style' in target;

export const CELL_MARK_MOTION: KeyframeAnimationOptions = {
  duration: 60,
  delay: -16,
  easing: 'cubic-bezier(0.165, 0.84, 0.44, 1)',
};

export const boxOfStyle = ({ left, top, width, height }: Pick<CSSStyleDeclaration, 'left' | 'top' | 'width' | 'height'>): BoxOfStyle => ({
  left,
  top,
  width,
  height,
});

export const isSamePlace = (place: BoxOfStyle, otherPlace: BoxOfStyle): boolean => Object.values(place).join() === Object.values(otherPlace).join();

export const farEdgeOf = (place: BoxOfStyle, edge: 'left' | 'top'): number => parseFloat(place[edge]) + parseFloat(place[edge === 'left' ? 'width' : 'height']);

export const isMotionRunning = (mark: CellMark): boolean => mark.motion?.playState === 'running';

export const NO_CELL_MARKS: CellMarks = {
  range: null,
  handle: null,
  fill: null,
};
