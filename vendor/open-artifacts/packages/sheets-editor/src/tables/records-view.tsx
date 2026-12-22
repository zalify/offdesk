import * as React from 'react';
import { ROW_HEADER_WIDTH } from '../grid/cell-metrics-values.ts';
import { roundDownToStep, recordRunInView, ROWS_IN_A_STEP } from '../import/choose-file-pane.tsx';
import { IS_IOS_BROWSER } from '../grid/cell-drawing-values.ts';
import {
  RECORDS_DEFAULT_COLUMN_WIDTH,
  doesKeyStepBackIntoCellsButF6,
  isFilteredOrSortedRecord,
} from '../formulas/fix/errors-notice.tsx';
import { clampColumnWidth } from '../grid/geometry.ts';
import { isSameCell } from '../selection/model.ts';
import { scrollByDelta } from '../ui/overlay-scrollbar.tsx';
import { ShimmerText } from '../kit/shimmer-text.tsx';
import { connectedTableMessages } from './connected-table-messages.ts';
import { Icon } from '../kit/icon.tsx';
import { errorCellUnderMouse } from '../formulas/error-card.tsx';
import { ContentsBox } from '../ui/contents-box.tsx';
import { IS_ANDROID_SHEET_BROWSER } from '../agent/changes-by-agent-marks.tsx';
import { TAP_HOLD_LIMIT_MS } from '../selection/finger-taps.ts';
import { isContextMenuClick, opensMenuAtPointer } from '../ui/dom-events.ts';
import { Menu } from '../kit/menu.tsx';
import { Button } from '../kit/button.tsx';
import { MENU_CARETS } from '../ui/menu-trigger.tsx';
import { Layers } from '../ui/repeated-key-guards.tsx';
import { deleteColumnsLabel, resizeColumnsLabel } from '../i18n/grid-action-labels.ts';
import { filterByColumnLabel } from './filter-messages.ts';
import { ResizeHandle } from '../kit/resize-handle.tsx';
import { MAX_COLUMN_WIDTH } from '../model/line-sizes.ts';
import { referenceTintStyle } from '../grid/cell-drawing.tsx';
import type { ColumnId, SheetId } from '@openartifactsai/sheets-core';
import type { CellId } from '../model/workbook.ts';
import type { PaneRect } from '../grid/geometry.ts';
import type { RecordColumn, RecordsOfTable } from './sort.ts';
import type { MarkedInRecords } from './connected-table-view.ts';
import type { ErrorCardHover } from '../formulas/error-card.tsx';
import type { StyleWithVariables } from '../grid/cell-drawing.tsx';

/** A cell of the records: its line (0 is the names) and its column. */
export interface CellOfRecords {
  line: number;
  columnId: ColumnId;
}
/** What the find bar found in the records. */
export interface FoundInRecords {
  /** How far the find bar reaches down over the records, in pixels. */
  reachOfBar?: number;
  columnsByLine: Map<number, Set<ColumnId>>;
  goneTo: CellOfRecords | null;
  timesGoneToCell: number;
}
/** The selection as the records show it. */
export interface SelectedInRecords extends AreaOfRecords {
  /** The cells copied, when they are in these records. */
  copied: AreaOfRecords | null;
  active: CellOfRecords | null;
  corner: CellOfRecords;
}
/** Lines and columns of the records: lines from 1 (0 is the names), `end` past the last one. */
export interface AreaOfRecords {
  lines: { first: number; end: number };
  leftColumnIndex: number;
  columnCount: number;
}
/** Which way a scroll brings a cell into view: rows to the nearest edge, rows to the middle, or columns alone. */
export type RowsScrolledHow = 'nearest' | 'middle' | null;
/** What to scroll to bring the selection into view after a key. */
export interface ScrollToSelection {
  rows: boolean;
  columns: boolean;
}
/** A column being sized. */
export interface SizingOfColumn {
  columnId: ColumnId;
  atPress: number;
  width: number;
  isByMouse: boolean;
}
/** A drag across the records. */
export interface DraggingOverRecords {
  at: PointOnPage;
  over: CellId | null;
  /** Whether the drag started on the row numbers, which picks whole rows. */
  isFromNumber: boolean;
}
/** A point on the page, from its top left corner. */
export interface PointOnPage {
  x: number;
  y: number;
}
/** Where a point falls in the records: its line, from 1, and the nearest column. */
export interface PlaceInRecords {
  line: number;
  columnIndex: number;
}
/** How far the records are scrolled: to the step the drawn rows start at, and how tall the view is. */
export interface ScrolledRecords {
  topOfStep: number;
  height: number;
}
/** A finger on a record, which asks for the menu once held long enough. */
export interface TouchOnRecords {
  pointerId: number;
  on: Element;
  longPress?: ReturnType<typeof setTimeout>;
}
/** What asked for the menu of a record: the element a finger held, the mouse, or a key. */
export type RecordMenuAskedBy = Element | 'mouse' | null;
/** How a column's sizing ends: kept, or dropped. */
export type SizingEnd = 'size' | 'drop';
/** Which column a records cell is in use with: the last one, or one between. */
export type ColumnInUse = 'last' | 'too';
/** What pressed a record. */
export type RecordPressedBy = 'mouse' | 'fingerOrPen';
/** How a cell of the records was picked: by a press, or by a key that scrolls once the pick is done. */
export type RecordPickedBy = RecordPressedBy | { key: { oncePicked: () => void } };
/** What a column's menu does to a column filled by a formula. */
export type FormulaColumnAct = 'editFormula' | 'rename' | 'delete';
/** A reference of the entry drawn on the records. */
export type ReferenceInRecords = MarkedInRecords['references'][number];
/** How the text of a measured cell sits in it. */
export interface TextOfCellMeasured {
  clearBeforeText: number;
  fontSizeInPixels: number;
}
/** Where a cell of the records stands, from the grid's corner and unzoomed, as the page measured it. */
export interface CellOfTableMeasured extends TextOfCellMeasured {
  cellId: CellId;
  /** `null` when the cell is out of sight. */
  box: PaneRect | null;
  /** The part of the records the cell shows in. */
  showsIn: PaneRect;
}
/** A box on the page. */
export interface BoxOnPage {
  left: number;
  right: number;
  top: number;
  bottom: number;
}
export interface RecordsSkeletonBarsProps {
  columns: readonly RecordColumn[];
  /** How tall the bars may run, in pixels. */
  room: number;
  height: number;
}
export interface RecordsTableProps {
  records: RecordsOfTable;
  found: FoundInRecords | null;
  selected: SelectedInRecords | null;
  marked: MarkedInRecords;
  isLoading: boolean;
  /** Whether rows are being fetched now, not only waited for. */
  isFetching: boolean;
  zoom: number;
  scrollerRef: React.RefObject<HTMLTableElement | null>;
  /** How wide the side card is where it hangs over the records' end, in pixels. */
  widthUnderSideCardRef: React.RefObject<number>;
  /** Whether a pointer is picking a column. */
  isPointedIn: boolean;
  columnInUse: ColumnId | null;
  inUseFrom?: ColumnId | null;
  isViewOnly: boolean;
  /** Whether the entry of the active cell is open in the records. */
  isOwnEntryOpen: boolean;
  /** The text being typed in a cell the records do not show, or null. */
  textOfEntryOutOfView: string | null;
  isTextOfEntryPointed: boolean;
  mouseAroundErrors: ErrorCardHover;
  errorOfActiveRecordInWords: string | null;
  onCellPicked: (cell: CellId, isExtended: boolean, pickedBy: RecordPickedBy) => void;
  onMenuAsked: (at: PointOnPage, on: CellId | null, askedBy: RecordMenuAskedBy) => void;
  onCellMeasured: (cellId: CellId, box: DOMRect | null, showsIn: DOMRect, text: TextOfCellMeasured) => void;
  isEventUnfinished: () => boolean;
  onKeyForCells: (event: React.KeyboardEvent<HTMLTableElement>, scrollAfter: () => void) => void;
  onKeyDown: (event: React.KeyboardEvent) => void;
  wasKeyPressedLast: () => boolean;
  hasTabOrF6BroughtFocusFrom: (relatedTarget: EventTarget | null) => boolean;
  onNamePressed: (columnId: ColumnId, button: HTMLButtonElement, shiftKey: boolean) => void;
  onCopyChosen: (column: RecordColumn, what: 'column' | 'reference') => void;
  onColumnSized: (sheetId: SheetId, columnId: ColumnId, width: number, whenRefused: () => void) => void;
  onFormulaColumnAsked: () => void;
  onFormulaColumnActedOn: (columnId: ColumnId, act: FormulaColumnAct) => void;
}

/** The part of the records the rows show in, in the page: below the names, beside the row numbers, short of a side card. */
export function recordsInnerBox(table: HTMLElement, headHeight: number, numbersWidth: number, widthUnder: number = 0): BoxOnPage {
  let box = table.getBoundingClientRect();
  let [left, top] = [box.left + table.clientLeft, box.top + table.clientTop];
  let isRightToLeft = getComputedStyle(table).direction === 'rtl';
  return {
    left: left + (isRightToLeft ? 0 : numbersWidth),
    right: widthUnder > 0 ? box.right - widthUnder : left + table.clientWidth - (isRightToLeft ? numbersWidth : 0),
    top: top + headHeight,
    bottom: top + table.clientHeight,
  };
}

/** The width of a bar of the skeleton, in percent of its cell: varied, but the same for a row and column each time. */
export function skeletonBarWidth(row: number, columnIndex: number, isAlignedRight: boolean): number {
  let spread = (((row + 3) * 37 + (columnIndex + 1) * 61) * ((row % 5) + columnIndex + 7)) % 100;
  return isAlignedRight ? 30 + spread * 0.14 : 33 + ((columnIndex * 21) % 26) + spread * 0.26;
}

/** Bars standing in for the rows of records still to come. */
export function RecordsSkeletonBars({ columns, room, height }: RecordsSkeletonBarsProps) {
  return <tr aria-hidden={!0} className="sheet-bars-for-records"><td aria-hidden={!0} style={{
        height: room,
        gridAutoRows: height,
      }}>{Array.from(
        {
          length: Math.ceil(room / height),
        },
        (_, row) =>
          columns.map(({ columnId, alignment }, columnIndex) =>
            (<span key={`${row}-${columnId}`} data-alignment={alignment} style={{
                  width: `${skeletonBarWidth(row, columnIndex, alignment === 'right')}%`,
                }} />),
          ),
      )}</td></tr>;
}

/** Makes the browser paint an element again, unless it holds the focus. */
export function repaintUnlessFocused(element: HTMLElement | null): void {
  if (element === null || element.contains(document.activeElement)) return;
  (element.style.display = 'none'), element.getBoundingClientRect(), element.style.removeProperty('display');
}

/** The rows to draw, from `first` up to `end`, with the active one too when it is out of them. */
export function rowIndexesToDraw(first: number, end: number, activeIndex: number): number[] {
  let indexes = Array.from(
    {
      length: Math.max(0, end - first),
    },
    (_, index) => first + index,
  );
  if (activeIndex < 0 || indexes.includes(activeIndex)) return indexes;
  return activeIndex < first ? [activeIndex, ...indexes] : [...indexes, activeIndex];
}
export const RECORD_HEIGHT_PX = 32;
export const RECORDS_OVERSCAN = 500;
export const MIN_RECORD_COLUMN_WIDTH = 48;
export const RECORDS_EDGE_SCROLL_SPEED = 0.4;
export const clampLeastValueMost = (least: number, value: number, most: number): number =>
  Math.max(least, Math.min(value, most));
export const headerCellsOf = (table: HTMLElement): HTMLTableCellElement[] => [...table.querySelectorAll('th')];
export const recordColumnWidth = (width: number): number => Math.max(MIN_RECORD_COLUMN_WIDTH, clampColumnWidth(width));
export const RecordsTable = React.memo(function (props: RecordsTableProps) {
  let { records, found, selected, marked, isLoading, zoom, scrollerRef, isPointedIn, columnInUse } = props;
  let [isFocusByKey, setIsFocusByKey] = React.useState(false);
  let [isComeToByTabOrF6, setIsComeToByTabOrF6] = React.useState(false);
  let { recordCount } = records;
  let [recordsBefore, setRecordsBefore] = React.useState(records);
  if (!records.areOnTheirWay && recordsBefore !== records) setRecordsBefore(records);
  let recordsShown = records.areOnTheirWay ? recordsBefore : records;
  let recordCountShown = recordsShown.recordCount;
  let isEmpty = recordCountShown === 0 && !recordsShown.areAllFilteredOut;
  let columns = !records.areOnTheirWay
    ? records.columns
    : records.columns.map((column) => {
        let columnBefore = recordsBefore.columns.find(({ columnId }) => columnId === column.columnId) ?? column;
        let { widthInPixels } = column.isFitted ? columnBefore : column;
        return {
          ...column,
          widthInPixels,
          alignment: columnBefore.alignment,
        };
      });
  let [lastInUseIndex = -1, firstInUseIndex = -1] = [columnInUse, props.inUseFrom ?? columnInUse].map((columnId) =>
    columns.findIndex(({ columnId: each }) => each === columnId),
  );
  let inUseOfColumn = (index: number): ColumnInUse | undefined => {
    if (index === lastInUseIndex) return 'last';
    return (index - firstInUseIndex) * (index - lastInUseIndex) <= 0 && firstInUseIndex >= 0 && lastInUseIndex >= 0
      ? 'too'
      : undefined;
  };
  let rowHeight = RECORD_HEIGHT_PX * zoom;
  let numbersWidth = ROW_HEADER_WIDTH * zoom;
  let [scrolled, setScrolled] = React.useState<ScrolledRecords>({
    topOfStep: 0,
    height: 0,
  });
  let scrollTopRef = React.useRef(0);
  let noteScrolled = React.useCallback(
    (scroller: HTMLElement) => {
      scrollTopRef.current = scroller.scrollTop;
      let next = {
        topOfStep: roundDownToStep(scroller.scrollTop, rowHeight),
        height: scroller.clientHeight,
      };
      setScrolled((before) => (before.topOfStep === next.topOfStep && before.height === next.height ? before : next));
    },
    [rowHeight],
  );
  React.useLayoutEffect(() => {
    let scroller = scrollerRef.current;
    if (scroller === null) return;
    let measureScrolled = () => noteScrolled(scroller);
    let observer = new ResizeObserver(measureScrolled);
    observer.observe(scroller);
    scroller.addEventListener('scroll', measureScrolled, { passive: true });
    return () => {
      observer.disconnect();
      scroller.removeEventListener('scroll', measureScrolled);
    };
  }, [scrollerRef, noteScrolled]);
  let reachOfBar = found?.reachOfBar ?? 0;
  let borderTopBeforeRef = React.useRef(0);
  React.useLayoutEffect(() => {
    let table = scrollerRef.current;
    if (table === null) return;
    let borderTop = reachOfBar > 0 ? table.clientTop : 0;
    if (scrollTopRef.current > 0) table.scrollTop = scrollTopRef.current + borderTop - borderTopBeforeRef.current;
    borderTopBeforeRef.current = borderTop;
  }, [scrollerRef, reachOfBar]);
  React.useLayoutEffect(() => {
    if (columnInUse === null) return;
    scrollerRef.current?.querySelector('[data-is-in-use="last"]')?.scrollIntoView({
      block: 'nearest',
      inline: 'nearest',
    });
  }, [scrollerRef, columnInUse]);
  let { line: goneToLine = null, columnId: goneToColumnId = null } = found?.goneTo ?? {};
  let foundOf = (line: number, columnId: ColumnId | undefined): 'now' | 'too' | undefined =>
    columnId === undefined || found?.columnsByLine.get(line)?.has(columnId) !== true
      ? undefined
      : line === goneToLine && columnId === goneToColumnId
        ? 'now'
        : 'too';
  let { first: firstLineDrawn, end: endLineDrawn } = recordRunInView({
    topOfStep: scrolled.topOfStep,
    heightInView: scrolled.height,
    heightOfRecord: rowHeight,
    recordCount,
  });
  let drawnHeight = (endLineDrawn - firstLineDrawn) * rowHeight;
  let [firstPlaceKept, setFirstPlaceKept] = React.useState(0);
  let [topOfStepSeen, setTopOfStepSeen] = React.useState(0);
  if (scrolled.topOfStep !== topOfStepSeen) {
    setTopOfStepSeen(scrolled.topOfStep);
    let longestStep = Math.max(scrolled.height, ROWS_IN_A_STEP * rowHeight);
    if (Math.abs(scrolled.topOfStep - topOfStepSeen) > longestStep) setFirstPlaceKept(Math.max(0, firstLineDrawn - RECORDS_OVERSCAN));
  }
  if (firstLineDrawn < firstPlaceKept || firstLineDrawn - firstPlaceKept > 2 * RECORDS_OVERSCAN)
    setFirstPlaceKept(Math.max(0, firstLineDrawn - RECORDS_OVERSCAN));
  let [timesRepainted, setTimesRepainted] = React.useState(0);
  let wasHiddenRef = React.useRef(false);
  React.useLayoutEffect(() => {
    let table = scrollerRef.current;
    if (!IS_IOS_BROWSER || table === null) return;
    let watchHiding = () => {
      let hidden = table.querySelector('.sheet-records-drawn')?.closest('[aria-hidden="true"]') ?? null;
      observer.disconnect();
      if (hidden !== null)
        observer.observe(hidden, {
          attributeFilter: ['aria-hidden'],
        });
      else if (wasHiddenRef.current) {
        setTimesRepainted((times) => times + 1);
        repaintUnlessFocused(table.tHead);
      }
      wasHiddenRef.current = hidden !== null;
    };
    let observer = new MutationObserver(watchHiding);
    watchHiding();
    return () => observer.disconnect();
  });
  let [widthsSet, setWidthsSet] = React.useState(new Map<ColumnId, number>());
  let [widthsWhileNamed, setWidthsWhileNamed] = React.useState(new Map<ColumnId, number>());
  let columnStartingNaming = columns.find(
    ({ columnId }) => marked.columnsBeingNamed.includes(columnId) && !widthsWhileNamed.has(columnId),
  );
  if (columnStartingNaming !== undefined)
    setWidthsWhileNamed(new Map(widthsWhileNamed).set(columnStartingNaming.columnId, columnStartingNaming.widthInPixels));
  let widthOf = (column: RecordColumn): number =>
    isEmpty && column.isFitted
      ? RECORDS_DEFAULT_COLUMN_WIDTH
      : recordColumnWidth(
          widthsSet.get(column.columnId) ??
            Math.max(column.widthInPixels, (column.isFitted ? widthsWhileNamed.get(column.columnId) : null) ?? 0),
        );
  let sizingRef = React.useRef<SizingOfColumn | null>(null);
  let setWidths = () => {
    let widths = columns.map(
      (column) =>
        `max(${(sizingRef.current?.columnId === column.columnId ? sizingRef.current.width : widthOf(column)) * zoom}px, 2 * var(--ui-gap-sm))`,
    );
    scrollerRef.current?.style.setProperty('--sheet-records-widths', widths.join(' '));
  };
  React.useLayoutEffect(setWidths);
  let scrollToCell = (cell: CellOfRecords, rowsHow: RowsScrolledHow, alsoColumn: boolean) => {
    let scroller = scrollerRef.current;
    if (scroller === null) return;
    let top = cell.line * rowHeight;
    let [highest, lowest] = [top - rowHeight, top + rowHeight - scroller.clientHeight];
    let nearest = Math.min(highest, Math.max(lowest, scroller.scrollTop));
    if (rowsHow === 'nearest') scroller.scrollTop = nearest;
    else if (rowsHow === 'middle' && nearest !== scroller.scrollTop) scroller.scrollTop = top - scroller.clientHeight / 2;
    noteScrolled(scroller);
    let columnIndex = columns.findIndex(({ columnId }) => columnId === cell.columnId);
    if (alsoColumn) headerCellsOf(scroller)[columnIndex]?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  };
  let goToFound = React.useEffectEvent(() => {
    let goneTo = found?.goneTo ?? null;
    if (goneTo !== null) scrollToCell(goneTo, goneTo.line > 0 ? 'middle' : null, true);
  });
  let timesGoneToCell = found?.timesGoneToCell;
  React.useLayoutEffect(() => {
    if (timesGoneToCell !== undefined) goToFound();
  }, [timesGoneToCell]);
  let scrollToActive = () => {
    let active = selected?.active ?? null;
    if (active !== null) scrollToCell(active, active.line > 0 ? 'nearest' : null, true);
  };
  let scrollToActiveNow = React.useEffectEvent(scrollToActive);
  let { isOwnEntryOpen } = props;
  let wasOwnEntryOpenRef = React.useRef(false);
  let isActiveInFormulaColumn = columns.some(
    (column) => column.isFilledByFormula && column.columnId === selected?.active?.columnId,
  );
  React.useLayoutEffect(() => {
    if (isOwnEntryOpen !== wasOwnEntryOpenRef.current && isActiveInFormulaColumn) scrollToActiveNow();
    wasOwnEntryOpenRef.current = isOwnEntryOpen;
  }, [isOwnEntryOpen, isActiveInFormulaColumn]);
  let { textOfEntryOutOfView, isTextOfEntryPointed } = props;
  let textOfEntryBeforeRef = React.useRef(textOfEntryOutOfView);
  React.useLayoutEffect(() => {
    let textBefore = textOfEntryBeforeRef.current;
    textOfEntryBeforeRef.current = textOfEntryOutOfView;
    if (textBefore !== null && textOfEntryOutOfView !== null && !isTextOfEntryPointed) scrollToActiveNow();
  }, [textOfEntryOutOfView, isTextOfEntryPointed]);
  let measure = () => {
    let [toMeasure, table] = [marked.toMeasure, scrollerRef.current];
    if (toMeasure === null || table === null) return;
    let headerCell = headerCellsOf(table)[columns.findIndex((column) => column.columnId === toMeasure.columnId)];
    if (headerCell === undefined) return;
    let widthUnder = props.widthUnderSideCardRef.current;
    let box = recordsInnerBox(table, toMeasure.line === 0 ? 0 : rowHeight, numbersWidth, widthUnder);
    let { left, right, width } = headerCell.getBoundingClientRect();
    let { paddingLeft, fontSize } = getComputedStyle(headerCell);
    let top = box.top + (toMeasure.line === 0 ? 0 : (toMeasure.line - 1) * rowHeight - table.scrollTop);
    let isInView = right > box.left && left < box.right && top + rowHeight > box.top && top < box.bottom;
    props.onCellMeasured(
      toMeasure.cellId,
      isInView ? new DOMRect(left, top, width, rowHeight) : null,
      new DOMRect(box.left, box.top, box.right - box.left, box.bottom - box.top),
      {
        clearBeforeText: Number.parseFloat(paddingLeft),
        fontSizeInPixels: Number.parseFloat(fontSize),
      },
    );
  };
  React.useLayoutEffect(measure);
  let measureNow = React.useEffectEvent(measure);
  React.useLayoutEffect(() => {
    let scroller = scrollerRef.current;
    let measureOnScroll = () => measureNow();
    scroller?.addEventListener('scroll', measureOnScroll, { passive: true });
    return () => scroller?.removeEventListener('scroll', measureOnScroll);
  }, [scrollerRef]);
  let [toScrollToSelection, setToScrollToSelection] = React.useState<ScrollToSelection | null>(null);
  let scrollToSelection = React.useEffectEvent((how: ScrollToSelection) => {
    if (selected === null) return;
    let { lines, corner, columnCount } = selected;
    let isWholeColumns = lines.first === 0 && lines.end > recordCount;
    let scrollsRows = how.rows || (corner.line > 0 && !isWholeColumns);
    scrollToCell(corner, scrollsRows ? 'nearest' : null, how.columns || columnCount < columns.length);
  });
  React.useLayoutEffect(() => {
    if (toScrollToSelection !== null) scrollToSelection(toScrollToSelection);
  }, [toScrollToSelection]);
  React.useLayoutEffect(() => {
    scrollTopRef.current = scrollerRef.current?.scrollTop ?? 0;
  });
  let askMenuAtActive = (): boolean => {
    let [active, table] = [selected?.active ?? null, scrollerRef.current];
    if (active === null || active.line === 0 || table === null) return false;
    scrollToActive();
    let headerCell = headerCellsOf(table)[columns.findIndex((column) => column.columnId === active.columnId)];
    let top = recordsInnerBox(table, rowHeight, numbersWidth).top + active.line * rowHeight - table.scrollTop;
    props.onMenuAsked(
      {
        x: headerCell?.getBoundingClientRect().left ?? 0,
        y: top,
      },
      null,
      null,
    );
    return true;
  };
  let onKeyDown = (event: React.KeyboardEvent<HTMLTableElement>) => {
    if (event.target !== event.currentTarget || event.defaultPrevented || isPointedIn) return;
    let { key, shiftKey } = event;
    if (doesKeyStepBackIntoCellsButF6(key)) setIsComeToByTabOrF6(false);
    if (key === 'F10' && shiftKey && askMenuAtActive()) return event.preventDefault();
    let isCommand = event.ctrlKey || event.metaKey;
    let isHomeOrEnd = key === 'Home' || key === 'End';
    let isUpOrDown = /(?:Up|Down)$/u.test(key);
    let scrollAfter = () =>
      setToScrollToSelection({
        rows: isUpOrDown || (isHomeOrEnd && isCommand),
        columns: !isUpOrDown,
      });
    let pageStep = ({ PageDown: 1, PageUp: -1 } as Partial<Record<string, number>>)[key];
    if (pageStep === undefined || isCommand || event.altKey) return props.onKeyForCells(event, scrollAfter);
    event.preventDefault();
    if (selected === null) return;
    let from = (shiftKey ? null : selected.active) ?? selected.corner;
    let lines = pageStep * Math.max(1, Math.floor(scrolled.height / rowHeight) - 1);
    let cell = records.cellAt(
      clampLeastValueMost(0, from.line + lines, recordCount),
      columns.findIndex(({ columnId }) => columnId === from.columnId),
    );
    if (cell !== null) props.onCellPicked(cell, shiftKey, { key: { oncePicked: scrollAfter } });
  };
  let draggingRef = React.useRef<DraggingOverRecords | null>(null);
  let [isDragging, setIsDragging] = React.useState(false);
  let isPressByMouseRef = React.useRef(false);
  let isOnNumbers = (point: PointOnPage): boolean => {
    if (scrollerRef.current === null) return false;
    let { left, right } = recordsInnerBox(scrollerRef.current, rowHeight, numbersWidth);
    return point.x < left || point.x > right;
  };
  let placeAtPoint = (point: PointOnPage): PlaceInRecords | null => {
    let table = scrollerRef.current;
    if (table === null || recordCount === 0) return null;
    let widthUnder = props.widthUnderSideCardRef.current;
    let box = recordsInnerBox(table, rowHeight, numbersWidth, widthUnder);
    let [x, y] = [clampLeastValueMost(box.left, point.x, box.right), clampLeastValueMost(box.top, point.y, box.bottom - 1)];
    let line = Math.floor((y - box.top + table.scrollTop) / rowHeight) + 1;
    let distanceTo = (headerCell: HTMLTableCellElement) => {
      let { left, right } = headerCell.getBoundingClientRect();
      return Math.abs(x - clampLeastValueMost(left, x, right));
    };
    let distances = headerCellsOf(table).map(distanceTo);
    return {
      line: Math.min(recordCount, line),
      columnIndex: distances.indexOf(Math.min(...distances)),
    };
  };
  let cellAtPoint = (point: PointOnPage): CellId | null => {
    let place = placeAtPoint(point);
    return place === null ? null : records.cellAt(place.line, place.columnIndex);
  };
  let pickAtPoint = (point: PointOnPage, isExtended: boolean) => {
    let place = placeAtPoint(point);
    let isFromNumber = draggingRef.current?.isFromNumber ?? isOnNumbers(point);
    if (place === null || (isFromNumber && isPointedIn)) return;
    let cell = records.cellAt(place.line, isFromNumber ? columns.length - 1 : place.columnIndex);
    let overBefore = draggingRef.current?.over ?? null;
    if (cell === null || (overBefore !== null && isSameCell(overBefore, cell))) return;
    if (draggingRef.current !== null) draggingRef.current.over = cell;
    let pickedBy: RecordPressedBy = isPressByMouseRef.current ? 'mouse' : 'fingerOrPen';
    let lineOfRowStart = (isExtended ? selected?.active?.line : null) ?? place.line;
    let rowStart = isFromNumber && overBefore === null ? records.cellAt(Math.min(recordCount, lineOfRowStart), 0) : null;
    if (rowStart !== null) props.onCellPicked(rowStart, false, pickedBy);
    props.onCellPicked(cell, isExtended || rowStart !== null, pickedBy);
  };
  let stopDragging = () => {
    if (draggingRef.current === null) return;
    draggingRef.current = null;
    setIsDragging(false);
  };
  let scrollAtEdge = React.useEffectEvent(() => {
    let [dragging, table] = [draggingRef.current, scrollerRef.current];
    if (dragging === null || table === null) return;
    let widthUnder = props.widthUnderSideCardRef.current;
    let box = recordsInnerBox(table, rowHeight, numbersWidth, widthUnder);
    let byX = dragging.isFromNumber ? 0 : dragging.at.x - clampLeastValueMost(box.left, dragging.at.x, box.right);
    let byY = dragging.at.y - clampLeastValueMost(box.top, dragging.at.y, box.bottom);
    if ((byX === 0 && byY === 0) || props.isEventUnfinished()) return;
    scrollByDelta(table, {
      left: byX * RECORDS_EDGE_SCROLL_SPEED,
      top: byY * RECORDS_EDGE_SCROLL_SPEED,
    });
    pickAtPoint(dragging.at, true);
  });
  React.useEffect(() => {
    if (!isDragging) return;
    let keepScrollingAtEdge = () => {
      frame = requestAnimationFrame(keepScrollingAtEdge);
      scrollAtEdge();
    };
    let frame = requestAnimationFrame(keepScrollingAtEdge);
    return () => cancelAnimationFrame(frame);
  }, [isDragging]);
  let isOnRecord = ({ target }: { target: EventTarget | null }): boolean =>
    (!isPointedIn || isOwnEntryOpen) && target instanceof Element && target.closest('.sheet-record') !== null;
  let touchRef = React.useRef<TouchOnRecords | null>(null);
  let pointerOfMenuRef = React.useRef<number | null>(null);
  let forgetTouch = () => {
    clearTimeout(touchRef.current?.longPress);
    touchRef.current = null;
  };
  React.useLayoutEffect(() => () => clearTimeout(touchRef.current?.longPress), []);
  let askMenuAt = (point: PointOnPage) => {
    let [cell, touch] = [cellAtPoint(point), touchRef.current];
    forgetTouch();
    if (cell === null) return;
    pointerOfMenuRef.current = touch?.pointerId ?? null;
    props.onMenuAsked(point, cell, touch?.on ?? (isPressByMouseRef.current ? 'mouse' : null));
  };
  let isSelected = (line: number, columnIndex: number): boolean =>
    selected !== null &&
    line >= selected.lines.first &&
    line < selected.lines.end &&
    columnIndex >= selected.leftColumnIndex &&
    columnIndex < selected.leftColumnIndex + selected.columnCount;
  let drawnArea = (area: AreaOfRecords, className: string) => {
    let [first, end] = [Math.max(firstLineDrawn + 1, area.lines.first), Math.min(endLineDrawn + 1, area.lines.end)];
    let style = {
      gridColumn: `${area.leftColumnIndex + 2} / ${area.leftColumnIndex + area.columnCount + 2}`,
      top: (first - 1 - firstLineDrawn) * rowHeight,
      height: (end - first) * rowHeight,
    };
    return end > first && <tr aria-hidden className={className} style={style} />;
  };
  let isSelectionDrawn = selected !== null && (selected.columnCount > 1 || selected.lines.end - selected.lines.first > 1);
  let cellIdPrefix = React.useId();
  let idOfCell = (line: number, columnId: ColumnId | undefined): string => `${cellIdPrefix}${line}-${columnId}`;
  let isActive = (line: number, columnId: ColumnId | undefined): boolean =>
    selected?.active?.line === line && selected.active.columnId === columnId;
  let activeLine = selected?.active?.line;
  let isActiveDrawn =
    activeLine === 0 || (activeLine !== undefined && activeLine > firstLineDrawn && activeLine <= endLineDrawn);
  let isActiveInRecords = activeLine !== undefined && activeLine <= recordCount;
  let activeIndex = isActiveInRecords ? activeLine! - 1 : -1;
  let indexesDrawn = rowIndexesToDraw(
    clampLeastValueMost(firstLineDrawn - 2 * RECORDS_OVERSCAN, firstPlaceKept, firstLineDrawn),
    endLineDrawn,
    activeIndex,
  );
  let placesOfRecords = React.useMemo(
    () =>
      Array.from({ length: 2 * RECORDS_OVERSCAN }, (_, index) => firstPlaceKept + index).map((index) => (
        <tr
          key={index}
          aria-rowindex={index + 2}
          className="sheet-place-of-record"
          style={{
            height: rowHeight,
            top: `calc(${index * rowHeight}px - var(--sheet-top-of-drawn))`,
          }}
        />
      )),
    [firstPlaceKept, rowHeight],
  );
  let endSizing = (column: RecordColumn, how: SizingEnd) => {
    let width = sizingRef.current?.columnId === column.columnId ? sizingRef.current.width : null;
    if (width === null) return;
    sizingRef.current = null;
    if (how === 'drop' || width === widthOf(column)) return setWidths();
    setWidthsSet((widths) => new Map(widths).set(column.columnId, width));
    props.onColumnSized(records.sheetId, column.columnId, width, () =>
      setWidthsSet(
        (widths) => new Map([...widths].filter(([columnId, each]) => columnId !== column.columnId || each !== width)),
      ),
    );
  };
  let endSizingAndFocus = (column: RecordColumn, how: SizingEnd) => {
    endSizing(column, how);
    scrollerRef.current?.focus({ preventScroll: true });
  };
  let namesId = React.useId();
  let isFocusLeftToActRef = React.useRef(false);
  let actOnFormulaColumn = ({ columnId }: RecordColumn, act: FormulaColumnAct) => {
    isFocusLeftToActRef.current = act !== 'delete';
    props.onFormulaColumnActedOn(columnId, act);
  };
  let [columnWithMenuOpen, setColumnWithMenuOpen] = React.useState<ColumnId | null>(null);
  let focusAfterMenu = (columnId: ColumnId): false | HTMLTableElement | null => {
    let isFocusGoingElsewhere = isFocusLeftToActRef.current || (columnWithMenuOpen ?? columnId) !== columnId;
    isFocusLeftToActRef.current = false;
    return !isFocusGoingElsewhere && scrollerRef.current;
  };
  let nameOfColumn = ({ columnId, name, isFilledByFormula }: RecordColumn) => (
    <>
      <bdi id={`${namesId}${columnId}`}>
        {marked.columnsBeingNamed.includes(columnId) ? <ShimmerText variant="secondary">{name}</ShimmerText> : name}
      </bdi>
      {isFilledByFormula && (
        <span aria-hidden title={connectedTableMessages.formulaColumn()} data-is-mark-of-formula>
          <Icon name="Function" size="xs" />
        </span>
      )}
    </>
  );
  let tableStyle: StyleWithVariables = {
    '--sheet-width-of-numbers': `${numbersWidth}px`,
    fontSize: `calc(var(--ui-font-size-body) * ${zoom})`,
    '--sheet-zoom-of-records': String(zoom),
  };
  let drawnStyle: StyleWithVariables = {
    top: `min(${rowHeight}px, 100% - ${drawnHeight}px)`,
    bottom: firstLineDrawn > 0 ? `min(0px, 100% - ${rowHeight + drawnHeight}px)` : undefined,
    '--sheet-top-of-drawn': `${firstLineDrawn * rowHeight}px`,
  };
  let referenceAt = (line: number, columnId: ColumnId | undefined): ReferenceInRecords | undefined => {
    let ofColumn = marked.references.filter((reference) => reference.columnId === columnId);
    return (
      ofColumn.find((reference) => reference.line === null) ??
      ofColumn.find((reference) => line === 0 || reference.line === line)
    );
  };
  let tellErrorUnderMouse = (event: React.PointerEvent<HTMLTableElement>) => {
    if (event.pointerType !== 'mouse') return;
    let [errorCell, mouseAt] = [errorCellUnderMouse(event), { x: event.clientX, y: event.clientY }];
    let record = Number(errorCell?.parentElement?.getAttribute('aria-rowindex')) - 1;
    let cellOfTable = errorCell instanceof HTMLTableCellElement ? records.cellAt(record, errorCell.cellIndex) : null;
    props.mouseAroundErrors.tell(
      errorCell === null || cellOfTable === null ? null : { cell: errorCell, at: mouseAt, cellOfTable },
      mouseAt,
    );
  };
  let wasPressOnRecordRef = React.useRef(false);
  let errorWordsId = React.useId();
  let roomForRecords = Math.max(0, scrolled.height - rowHeight);
  let onTheirWayStyle: StyleWithVariables = {
    top: rowHeight + reachOfBar,
    maxHeight: isEmpty ? roomForRecords : Math.min(roomForRecords, recordCountShown * rowHeight),
    '--sheet-height-of-record': `${rowHeight}px`,
  };
  let canAddColumn = !isPointedIn && !props.isViewOnly && recordCount > 0;
  return (
    <ContentsBox
      onFocus={({ relatedTarget }) => {
        setIsFocusByKey(props.wasKeyPressedLast());
        setIsComeToByTabOrF6(props.hasTabOrF6BroughtFocusFrom(relatedTarget));
      }}
      onKeyDown={props.onKeyDown}
      onMouseDown={isPointedIn ? (event) => event.preventDefault() : undefined}
    >
      <table
        ref={scrollerRef}
        role="grid"
        tabIndex={0}
        aria-label={records.name}
        aria-rowcount={recordCount + 1}
        aria-readonly={!IS_ANDROID_SHEET_BROWSER || undefined}
        aria-multiselectable
        aria-activedescendant={
          isActiveInRecords && activeLine !== undefined ? idOfCell(activeLine, selected?.active?.columnId) : undefined
        }
        onKeyDown={onKeyDown}
        onPointerDown={(event) => {
          stopDragging();
          setIsComeToByTabOrF6(false);
          isPressByMouseRef.current = event.pointerType === 'mouse';
          let { target } = event;
          let at = { x: event.clientX, y: event.clientY };
          wasPressOnRecordRef.current = isOnRecord(event) && !isPointedIn && !isOnNumbers(at);
          if (isPressByMouseRef.current) props.mouseAroundErrors.mouseIsPressed();
          forgetTouch();
          pointerOfMenuRef.current = null;
          if (!isOnRecord(event) || !(target instanceof Element)) return;
          if (event.pointerType === 'touch') {
            touchRef.current = { pointerId: event.pointerId, on: target };
            if (IS_IOS_BROWSER && !isPointedIn) touchRef.current.longPress = setTimeout(askMenuAt, TAP_HOLD_LIMIT_MS, at);
            return;
          }
          if (event.button !== 0 || isContextMenuClick(event)) return;
          if (isPointedIn) return pickAtPoint(at, false);
          let { right } = event.currentTarget.getBoundingClientRect();
          if (at.x > right - props.widthUnderSideCardRef.current) return pickAtPoint(at, event.shiftKey);
          event.currentTarget.setPointerCapture(event.pointerId);
          draggingRef.current = { at, over: null, isFromNumber: isOnNumbers(at) };
          setIsDragging(true);
          pickAtPoint(at, event.shiftKey);
        }}
        onPointerMove={(event) => {
          if (event.buttons === 0) stopDragging();
          if (draggingRef.current === null) return tellErrorUnderMouse(event);
          draggingRef.current.at = { x: event.clientX, y: event.clientY };
          return pickAtPoint(draggingRef.current.at, true);
        }}
        onPointerLeave={({ pointerType }) => {
          if (pointerType === 'mouse') props.mouseAroundErrors.tell(null);
        }}
        onDoubleClick={() => {
          let activeColumn = columns.find((column) => column.columnId === selected?.active?.columnId);
          if (wasPressOnRecordRef.current && !isPointedIn && !props.isViewOnly && activeColumn?.isFilledByFormula === true)
            props.onFormulaColumnActedOn(activeColumn.columnId, 'editFormula');
        }}
        onLostPointerCapture={stopDragging}
        onContextMenu={(event) => {
          stopDragging();
          let { currentTarget, target, clientX, clientY } = event;
          if (isPointedIn && !isOwnEntryOpen) return;
          if (!opensMenuAtPointer(event)) {
            if (target === currentTarget && askMenuAtActive()) event.preventDefault();
            return;
          }
          let under = document.elementFromPoint(clientX, clientY);
          if (under === null || !isOnRecord({ target: under })) return;
          event.preventDefault();
          if (!isPointedIn || touchRef.current === null) askMenuAt({ x: clientX, y: clientY });
        }}
        onWheel={({ isTrusted, ctrlKey, deltaMode, deltaX, deltaY, currentTarget }) => {
          let unit = deltaMode === WheelEvent.DOM_DELTA_PIXEL ? 1 : rowHeight;
          if (!isTrusted && !ctrlKey) scrollByDelta(currentTarget, { left: deltaX * unit, top: deltaY * unit });
        }}
        onPointerCancel={forgetTouch}
        onPointerUp={(event) => {
          forgetTouch();
          if (event.pointerId === pointerOfMenuRef.current) pointerOfMenuRef.current = null;
          else if (isOnRecord(event) && event.pointerType === 'touch') pickAtPoint({ x: event.clientX, y: event.clientY }, false);
        }}
        aria-roledescription={connectedTableMessages.connectedTable()}
        className="sheet-records"
        data-uncommentable=""
        style={{ ...tableStyle, borderBlockStartWidth: reachOfBar }}
        data-are-loading={isLoading || undefined}
        data-is-ringed={isComeToByTabOrF6 || (isFocusByKey && !isActiveDrawn) || undefined}
        data-is-own-entry-open={isOwnEntryOpen || undefined}
        data-is-empty={isEmpty || undefined}
        data-can-column-be-added={canAddColumn || undefined}
        data-is-focus-by-key={isFocusByKey || undefined}
      >
        <thead>
          <tr
            aria-rowindex={1}
            className="sheet-records-names"
            style={{ height: rowHeight }}
            data-can-be-filtered={records.canBeFiltered || undefined}
            data-has-filter-on={columns.some(isFilteredOrSortedRecord) || undefined}
          >
            {columns.map((column, columnIndex) => (
              <th
                key={column.columnId}
                scope="col"
                role="columnheader"
                id={idOfCell(0, column.columnId)}
                aria-selected={isSelected(0, columnIndex)}
                data-is-active={isActive(0, column.columnId) || undefined}
                aria-label={column.name}
                aria-description={column.isFilledByFormula ? connectedTableMessages.formulaColumn() : undefined}
                data-alignment={column.alignment}
                aria-sort={column.sorted ?? undefined}
                data-is-in-use={inUseOfColumn(columnIndex)}
                data-found={foundOf(0, column.columnId)}
                data-has-menu-open={columnWithMenuOpen === column.columnId || undefined}
                {...recordReferenceAttributes(referenceAt(0, column.columnId))}
                onDoubleClick={({ target, currentTarget }) => {
                  let title = currentTarget.querySelector('.sheet-records-title');
                  let isOnTitle = target instanceof Node && title?.contains(target) === true;
                  if (!(target === currentTarget || isOnTitle) || isPointedIn) return;
                  if (!column.isFilledByFormula || props.isViewOnly) return;
                  setColumnWithMenuOpen(null);
                  props.onFormulaColumnActedOn(column.columnId, 'rename');
                }}
                onClick={({ target, currentTarget, shiftKey }) => {
                  let cell = records.cellAt(0, columnIndex);
                  if (target === currentTarget && !isPointedIn && cell !== null) props.onCellPicked(cell, shiftKey, 'mouse');
                }}
                onContextMenu={(event) => {
                  if (isPointedIn) return;
                  event.preventDefault();
                  setColumnWithMenuOpen(column.columnId);
                }}
              >
                {!isPointedIn && (
                  <Menu.Root
                    modal={false}
                    open={columnWithMenuOpen === column.columnId}
                    onOpenChange={(isOpen) =>
                      setColumnWithMenuOpen((open) => (isOpen ? column.columnId : open === column.columnId ? null : open))
                    }
                  >
                    <Menu.Trigger
                      render={
                        <Button variant="ghost" size="xs" className="sheet-records-title">
                          {nameOfColumn(column)}
                          {MENU_CARETS.headingOfColumn}
                        </Button>
                      }
                    />
                    <Layers.Menu
                      align={column.alignment === 'right' ? 'end' : 'start'}
                      finalFocus={() => focusAfterMenu(column.columnId)}
                    >
                      {column.isFilledByFormula && !props.isViewOnly && (
                        <>
                          <Menu.Item disabled={recordCount === 0} onClick={() => actOnFormulaColumn(column, 'editFormula')}>
                            {connectedTableMessages.editFormula()}
                          </Menu.Item>
                          <Menu.Item onClick={() => actOnFormulaColumn(column, 'rename')}>
                            {connectedTableMessages.renameColumn()}
                          </Menu.Item>
                        </>
                      )}
                      <Menu.Item onClick={() => props.onCopyChosen(column, 'column')}>
                        {connectedTableMessages.copyColumn()}
                      </Menu.Item>
                      <Menu.Item onClick={() => props.onCopyChosen(column, 'reference')}>
                        {connectedTableMessages.copyNameForFormulas()}
                      </Menu.Item>
                      {column.isFilledByFormula && !props.isViewOnly && columns.length > 1 && (
                        <Menu.Item variant="danger" onClick={() => actOnFormulaColumn(column, 'delete')}>
                          {deleteColumnsLabel(1)}
                        </Menu.Item>
                      )}
                    </Layers.Menu>
                  </Menu.Root>
                )}
                {isPointedIn && (
                  <button
                    type="button"
                    className="sheet-records-name outline-none focus-visible:shadow-focus"
                    onClick={({ currentTarget, shiftKey }) => props.onNamePressed(column.columnId, currentTarget, shiftKey)}
                  >
                    {nameOfColumn(column)}
                  </button>
                )}
                {!isPointedIn && records.canBeFiltered && (
                  <Button
                    variant="ghost"
                    size="xxs"
                    iconOnly
                    icon={<Icon name="FilterLines" size="xs" />}
                    className="sheet-own-filter-button"
                    aria-label={filterByColumnLabel({ kind: 'named', name: column.name }, column.isFiltered)}
                    aria-haspopup="dialog"
                    aria-expanded={columnInUse === column.columnId}
                    data-is-on={isFilteredOrSortedRecord(column) || undefined}
                    data-is-of-found-table
                    onClick={({ currentTarget, shiftKey }) => props.onNamePressed(column.columnId, currentTarget, shiftKey)}
                  />
                )}
                {!isPointedIn && !props.isViewOnly && !isEmpty && (
                  <ResizeHandle
                    side="inline-end"
                    className="sheet-records-edge"
                    aria-label={resizeColumnsLabel(1)}
                    aria-describedby={`${namesId}${column.columnId}`}
                    aria-valuenow={widthOf(column)}
                    aria-valuemin={MIN_RECORD_COLUMN_WIDTH}
                    aria-valuemax={MAX_COLUMN_WIDTH}
                    onResizeStart={() => {
                      let { columnId } = column;
                      let width = sizingRef.current?.columnId === columnId ? sizingRef.current.width : widthOf(column);
                      sizingRef.current = {
                        columnId,
                        atPress: width,
                        width,
                        isByMouse: false,
                      };
                    }}
                    onMouseDown={({ button, currentTarget }) => {
                      if (button !== 0 || sizingRef.current === null) return;
                      sizingRef.current.isByMouse = true;
                      currentTarget.focus({ preventScroll: true });
                    }}
                    onResize={(by) => {
                      let [sizing, table] = [sizingRef.current, scrollerRef.current];
                      if (sizing === null || table === null) return;
                      let isRightToLeft = getComputedStyle(table).direction === 'rtl';
                      sizing.width = recordColumnWidth(sizing.atPress + (isRightToLeft ? -by : by) / zoom);
                      setWidths();
                    }}
                    onResizeEnd={(isSized) => {
                      if (sizingRef.current?.isByMouse === true) endSizingAndFocus(column, isSized ? 'size' : 'drop');
                    }}
                    onKeyDown={({ currentTarget }) => {
                      if (sizingRef.current?.isByMouse === true) endSizingAndFocus(column, 'drop');
                      else currentTarget.scrollIntoView({ block: 'nearest', inline: 'nearest' });
                    }}
                    onKeyUp={() => {
                      if (sizingRef.current?.isByMouse === false) endSizing(column, 'size');
                    }}
                    onBlur={() => endSizing(column, 'drop')}
                  />
                )}
              </th>
            ))}
            {canAddColumn && (
              <td className="sheet-records-add">
                <Button
                  variant="ghost"
                  size="xxs"
                  iconOnly
                  icon="Add"
                  aria-label={connectedTableMessages.addFormulaColumn()}
                  onClick={props.onFormulaColumnAsked}
                />
              </td>
            )}
          </tr>
          {isEmpty && isLoading && <RecordsSkeletonBars columns={columns} room={roomForRecords} height={rowHeight} />}
        </thead>
        <tbody aria-hidden className="sheet-records-spacer" style={{ height: firstLineDrawn * rowHeight }} />
        <tbody key={timesRepainted} className="sheet-records-drawn" style={drawnStyle}>
          {indexesDrawn.map((line) => {
            if (line < firstLineDrawn && line !== activeIndex) return placesOfRecords[line - firstPlaceKept] ?? null;
            let errors = records.errorsOf(line);
            let isAway = line < firstLineDrawn || line >= endLineDrawn;
            return (
              <tr
                key={line}
                aria-rowindex={line + 2}
                className="sheet-record"
                data-number={records.numberOf(line)}
                data-has-selected={isSelected(line + 1, selected?.leftColumnIndex ?? -1) || undefined}
                data-is-away={isAway || undefined}
                style={{ height: rowHeight, top: isAway ? (line - firstLineDrawn) * rowHeight : undefined }}
              >
                {records.textsOf(line).map((text, columnIndex) => {
                  let columnId = columns[columnIndex]?.columnId;
                  return (
                    <td
                      key={columnId}
                      role="gridcell"
                      id={idOfCell(line + 1, columnId)}
                      aria-selected={isSelected(line + 1, columnIndex)}
                      data-is-active={isActive(line + 1, columnId) || undefined}
                      data-alignment={columns[columnIndex]?.alignment}
                      data-found={foundOf(line + 1, columnId)}
                      className="sheet-record-cell"
                      data-is-error={errors[columnIndex] !== null || undefined}
                      data-looks-like-error={errors[columnIndex] === 'marked' || undefined}
                      aria-describedby={isActive(line + 1, columnId) ? errorWordsId : undefined}
                      {...recordReferenceAttributes(referenceAt(line + 1, columnId))}
                    >
                      <bdi>{text}</bdi>
                    </td>
                  );
                })}
              </tr>
            );
          })}
          {isSelectionDrawn && drawnArea(selected!, 'sheet-selection')}
          {selected !== null && selected.copied !== null && drawnArea(selected.copied, 'sheet-copied-cells')}
          {records.areAllFilteredOut && (
            <tr className="sheet-records-none">
              <td>{connectedTableMessages.noRowsMatch()}</td>
            </tr>
          )}
        </tbody>
        <tbody
          aria-hidden
          className="sheet-records-spacer"
          data-is-last=""
          style={{ height: (recordCountShown - endLineDrawn) * rowHeight }}
        />
      </table>
      {isLoading && (
        <div
          aria-hidden
          className="sheet-records-on-their-way"
          style={onTheirWayStyle}
          data-over={isEmpty ? 'bars' : 'records'}
          data-sweeps={props.isFetching || undefined}
        />
      )}
      <span id={errorWordsId} hidden>
        {props.errorOfActiveRecordInWords}
      </span>
    </ContentsBox>
  );
});
export const recordReferenceAttributes = (
  reference: ReferenceInRecords | undefined,
): { 'data-is-referred-to'?: 'withItsColumn' | 'alone'; style?: StyleWithVariables } =>
  reference === undefined
    ? {}
    : {
        'data-is-referred-to': reference.line === null ? 'withItsColumn' : 'alone',
        style: referenceTintStyle(reference.hue),
      };
