import type { SheetController } from './controller.ts';
import * as React from 'react';
import { doesKeyStepBackIntoCells } from './escape.ts';
import { InFormatMenuContext } from '../ui/toolbar-tooltip.tsx';
import { LiveAnnouncer } from '../ui/live-announcer.tsx';
import { cellsInSightText } from '../i18n/notice-labels.ts';
import { DEFAULT_ROW_HEIGHT } from '../grid/cell-metrics-values.ts';
import { useGridTapStops } from '../ui/grid-tap-stops.ts';
import type { GridOfTapStops } from '../ui/grid-tap-stops.ts';
import type { PaneRect } from '../grid/geometry.ts';
export function useStepBackIntoCells({ store, gridRef, isSteppedOut }: StepBackIntoCellsProps): void {
  React.useLayoutEffect(() => {
    let grid = gridRef.current;
    if (grid === null || !isSteppedOut) return;
    let ownerDocument = grid.ownerDocument;
    let stepBack = () =>
      store.dispatch({
        kind: 'steppedBackIntoCells',
      });
    let onKeyDown = ({ key }: KeyboardEvent) => {
      if (doesKeyStepBackIntoCells(key)) stepBack();
    };
    ownerDocument.addEventListener('keydown', onKeyDown, true);
    ownerDocument.addEventListener('pointerdown', stepBack, true);
    ownerDocument.addEventListener('paste', stepBack, true);
    grid.addEventListener('blur', stepBack);
    return () => {
      ownerDocument.removeEventListener('keydown', onKeyDown, true);
      ownerDocument.removeEventListener('pointerdown', stepBack, true);
      ownerDocument.removeEventListener('paste', stepBack, true);
      grid.removeEventListener('blur', stepBack);
    };
  }, [store, gridRef, isSteppedOut]);
}
export function ReadersScroller(props: ReadersScrollerProps) {
  let { store, form } = props;
  let isPolishOn = React.useContext(InFormatMenuContext);
  let { scroll, pagesTurnedForReader: pagesTurned } = props.grid;
  let scrollerRef = React.useRef<HTMLDivElement>(null);
  let acrossRef = React.useRef<HTMLDivElement>(null);
  let isAtRest = React.useCallback(() => scrollerRef.current?.hasAttribute(READER_NO_ROOM_ATTRIBUTE) === false, []);
  let updateTapStops = useGridTapStops(scrollerRef, form === 'oneForEachWay' ? props.grid : null, isAtRest);
  let restingPlace = React.useRef({
    top: 0,
    left: 0,
    pagesTurned,
  });
  let settle = React.useRef(() => {});
  let settleTimer = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  let [top, left] = [readerScrollPlaceOf(scroll.rows), readerScrollPlaceOf(scroll.columns)];
  let [roomDown, roomAcross] = [readerScrollRoomOf(scroll.rows), readerScrollRoomOf(scroll.columns)];
  let waitToSettle = React.useCallback(() => {
    for (let element of [scrollerRef.current, acrossRef.current])
      if (element?.hasAttribute(READER_NO_ROOM_ATTRIBUTE) === false) element.setAttribute(READER_NO_ROOM_ATTRIBUTE, '');
    clearTimeout(settleTimer.current);
    settleTimer.current = setTimeout(() => settle.current(), READER_SCROLL_SETTLE_MS);
  }, []);
  React.useLayoutEffect(() => {
    let scroller = scrollerRef.current;
    if (scroller === null) return;
    let scrollerAcross = acrossRef.current ?? scroller;
    settle.current = () => {
      clearTimeout(settleTimer.current);
      scroller.removeAttribute(READER_NO_ROOM_ATTRIBUTE);
      scrollerAcross.removeAttribute(READER_NO_ROOM_ATTRIBUTE);
      scrollReaderElements(scroller, scrollerAcross, {
        top: Math.min(top, roomDown),
        left: Math.min(left, roomAcross),
      });
      if (scrollerAcross !== scroller) scrollerAcross.style.marginTop = `${scroller.scrollTop}px`;
      restingPlace.current = {
        top: scroller.scrollTop,
        left: scrollerAcross.scrollLeft,
        pagesTurned,
      };
      updateTapStops.current();
    };
    if (restingPlace.current.pagesTurned === pagesTurned) waitToSettle();
    else settle.current();
  }, [top, left, pagesTurned, roomDown, roomAcross, waitToSettle, updateTapStops]);
  React.useEffect(() => {
    let scroller = scrollerRef.current;
    if (scroller === null) return;
    let scrollerAcross = acrossRef.current ?? scroller;
    let onScroll = () => {
      if (scroller.hasAttribute(READER_NO_ROOM_ATTRIBUTE)) return;
      let { scroll: grid } = store.getView().grid;
      let { deltaX, deltaY } = readerScrollDeltas(scroller, scrollerAcross, restingPlace.current, grid);
      if (deltaX === 0 && deltaY === 0) return;
      scrollReaderElements(scroller, scrollerAcross, restingPlace.current);
      store.dispatch({
        kind: 'wheelTurned',
        deltaX,
        deltaY,
        isPageForReader: true,
      });
    };
    scroller.addEventListener('scroll', onScroll, {
      passive: true,
    });
    scrollerAcross.addEventListener('scroll', onScroll, {
      passive: true,
    });
    let waitToSettleOnTouch = ({ target }: Event) => {
      if (isPolishOn && form === 'one' && isAtRest() && target instanceof Element && isOutsideGrid(target)) return;
      waitToSettle();
    };
    for (let kind of READER_TOUCH_EVENTS)
      document.addEventListener(kind, waitToSettleOnTouch, READER_TOUCH_LISTENER_OPTIONS);
    return () => {
      scroller.removeEventListener('scroll', onScroll);
      scrollerAcross.removeEventListener('scroll', onScroll);
      for (let kind of READER_TOUCH_EVENTS)
        document.removeEventListener(kind, waitToSettleOnTouch, READER_TOUCH_LISTENER_OPTIONS);
    };
  }, [store, waitToSettle, isAtRest, isPolishOn, form]);
  React.useEffect(() => () => clearTimeout(settleTimer.current), []);
  if (form === 'off')
    return <>{props.children}</>;
  if (form === 'oneForEachWay')
    return <div ref={scrollerRef} className="sheet-readers-scroller" data-scrolls="rows" aria-owns={READER_SCROLLER_CLASS} onFocus={({ target }) => {
        if (target.matches('.sheet-readers-scroller')) props.onFocusedItself();
      }}><div aria-hidden style={{
            height: `calc(100% + ${roomDown}px)`,
            width: 1,
          }} /><div ref={acrossRef} className="sheet-readers-scroller" data-scrolls="columns" style={{
            height: props.grid.body.top,
          }}><div aria-hidden style={{
                width: `calc(100% + ${roomAcross}px)`,
                height: 1,
              }} /><div id={READER_SCROLLER_CLASS} role="group">{props.children}</div></div></div>;
  return <div ref={scrollerRef} role="presentation" className="sheet-readers-scroller"><div aria-hidden style={{
          width: `calc(100% + ${roomAcross}px)`,
          height: `calc(100% + ${roomDown}px)`,
        }} />{props.children}</div>;
}
export function rowsAndColumnsInSight(grid: Pick<GridForReader, 'rowsDrawn' | 'columnHeaders' | 'scroll'>): CellsInSight | null {
  let { rowsDrawn, columnHeaders, scroll } = grid;
  let rowsInSight = rowsDrawn.filter(
    ({ isBehindBars, top, height }) =>
      !isBehindBars && top + height > scroll.rows.from && top < scroll.rows.to,
  );
  let columnsInSight = columnHeaders.filter(
    ({ left, width }) => left + width > scroll.columns.from && left < scroll.columns.to,
  );
  let [firstRow, lastRow] = [rowsInSight[0], rowsInSight.at(-1)];
  let [firstColumn, lastColumn] = [columnsInSight[0], columnsInSight.at(-1)];
  if (firstRow === undefined || lastRow === undefined || firstColumn === undefined || lastColumn === undefined) return null;
  return {
    rows: [firstRow.headerText, lastRow.headerText],
    columns: [firstColumn.text, lastColumn.text],
  };
}
/**
 * Calls back once the view rests READER_SIGHT_SETTLE_MS after the reader was brought back or the room changed;
 * typing, a new name box text or a scroll by the person call the wait off.
 */
export function whenReaderSightSettles(
  subscribe: SheetController['subscribe'],
  getView: SheetController['getView'],
  onSettled: () => void,
): () => void {
  let viewBefore = getView();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let unsubscribe = subscribe(() => {
    let [before, now] = [viewBefore, getView()];
    viewBefore = now;
    let isBroughtBack = now.grid.timesBroughtBackForReader !== before.grid.timesBroughtBackForReader;
    if (timer === undefined && !isBroughtBack) return;
    let isRoomChanged = now.grid.scroll.rows.room !== before.grid.scroll.rows.room || now.grid.scroll.columns.room !== before.grid.scroll.columns.room;
    let isScrolled = now.grid.scroll.rows.by !== before.grid.scroll.rows.by || now.grid.scroll.columns.by !== before.grid.scroll.columns.by;
    let isCalledOff = now.nameBoxText !== before.nameBoxText || now.mode !== before.mode || (isScrolled && !isRoomChanged && !isBroughtBack);
    if (!isBroughtBack && !isRoomChanged && !isCalledOff) return;
    clearTimeout(timer);
    timer = undefined;
    if (isCalledOff) return;
    timer = setTimeout(() => {
      timer = undefined;
      onSettled();
    }, READER_SIGHT_SETTLE_MS);
  });
  return () => {
    unsubscribe();
    clearTimeout(timer);
  };
}
/**
 * Tells screen readers which rows and columns are in sight after a page is turned, or once the view settles
 * after the reader was brought back to the active cell.
 */
export function ReaderPageAnnouncer({ grid, store }: { grid: GridForReader; store: Pick<SheetController, 'subscribe' | 'getView'> }) {
  let [said, setSaid] = React.useState<SaidOfReaderPage>({
    pagesTurned: grid.pagesTurnedForReader,
    inSight: null,
    timesSaid: 0,
  });
  let toSay = readerSightAfterPagesTurned(said, grid);
  if (toSay !== said) setSaid(toSay);
  React.useEffect(
    () => whenReaderSightSettles(store.subscribe, store.getView, () => setSaid((saidBefore) => readerSightSaid(saidBefore, store.getView().grid))),
    [store],
  );
  return <LiveAnnouncer words={toSay.inSight !== null && cellsInSightText(toSay.inSight.rows, toSay.inSight.columns)} timesSaid={toSay.timesSaid} />;
}
/** Scrolls the reader's scrollers to a place: the one scroller both ways, or the down one and the across one each their way. */
export function scrollReaderElements(scroller: Element, scrollerAcross: Element, { top, left }: ReaderPlace): void {
  if (scrollerAcross === scroller) {
    scroller.scrollTo({ top, left, behavior: 'instant' });
    return;
  }
  scroller.scrollTo({ top, behavior: 'instant' });
  scrollerAcross.scrollTo({ left, behavior: 'instant' });
}
export const READER_SCROLL_STEP = {
  rows: DEFAULT_ROW_HEIGHT,
  columns: 60,
};
export const MOST_READER_SCROLL_ROOM = 4000000;
export const LEAST_READER_SCROLL_MOVE = 2;
export const READER_SCROLL_SETTLE_MS = 200;
export const readerScrollRoomOf = ({ most }: Pick<ReaderScrollAxis, 'most'>): number => Math.max(0, Math.min(most, MOST_READER_SCROLL_ROOM));
export const readerScrollPlaceOf = (axis: Pick<ReaderScrollAxis, 'by' | 'most'>): number => {
  let by = Math.min(axis.by, axis.most);
  return Math.round(axis.most <= MOST_READER_SCROLL_ROOM ? by : (by / axis.most) * MOST_READER_SCROLL_ROOM);
};
export const readerScrollTurn = (moved: number, { room }: Pick<ReaderScrollAxis, 'room'>, step: number): number =>
  Math.abs(moved) < LEAST_READER_SCROLL_MOVE ? 0 : Math.sign(moved) * Math.max(room / 2, room - step, DEFAULT_ROW_HEIGHT);
export const READER_TOUCH_EVENTS = ['touchstart', 'touchmove', 'touchend', 'touchcancel'];
export const READER_TOUCH_LISTENER_OPTIONS: AddEventListenerOptions = {
  passive: true,
  capture: true,
};
/** How far a reader's scroll from where the scrollers rested turns the grid, each way. */
export const readerScrollDeltas = (
  scroller: Pick<Element, 'scrollTop'>,
  scrollerAcross: Pick<Element, 'scrollLeft'>,
  resting: ReaderPlace,
  { rows, columns }: GridForReader['scroll'],
): { deltaX: number; deltaY: number } => ({
  deltaX: readerScrollTurn(scrollerAcross.scrollLeft - resting.left, columns, READER_SCROLL_STEP.columns),
  deltaY: readerScrollTurn(scroller.scrollTop - resting.top, rows, READER_SCROLL_STEP.rows),
});
export const READER_NO_ROOM_ATTRIBUTE = 'data-has-no-room';
export const READER_SCROLLER_CLASS = 'sheet-scrolled-for-readers';

/** Whether an element lies outside the grid. */
export const isOutsideGrid = (element: Element): boolean => element.closest('.sheet-grid') === null;
export const READER_SIGHT_SETTLE_MS = 2500;
export const readerSightSaid = (said: SaidOfReaderPage, grid: GridForReader): SaidOfReaderPage => ({
  pagesTurned: grid.pagesTurnedForReader,
  inSight: rowsAndColumnsInSight(grid),
  timesSaid: said.timesSaid + 1,
});
export const readerSightAfterPagesTurned = (said: SaidOfReaderPage, grid: GridForReader): SaidOfReaderPage =>
  said.pagesTurned === grid.pagesTurnedForReader ? said : readerSightSaid(said, grid);
export interface StepBackIntoCellsProps {
  store: Pick<SheetController, 'dispatch'>;
  gridRef: React.RefObject<HTMLElement | null>;
  isSteppedOut: boolean;
}
/** Of one axis of the grid's scroll as drawn, what the reader's scroller reads: how far it is scrolled, how far it can be, and the room shown. */
export interface ReaderScrollAxis {
  by: number;
  most: number;
  from: number;
  to: number;
  room: number;
}
/** Of a drawn row of the grid, what is read here to tell the rows in sight. */
export interface RowOfReader {
  isBehindBars: boolean;
  top: number;
  height: number;
  headerText: string;
}
/** Of a drawn column header of the grid, what is read here to tell the columns in sight. */
export interface ColumnOfReader {
  left: number;
  width: number;
  text: string;
}
/** Of the grid as drawn, what a screen reader's scroller and its announcer read. */
export interface GridForReader {
  scroll: { rows: ReaderScrollAxis; columns: ReaderScrollAxis };
  pagesTurnedForReader: number;
  rowsDrawn: readonly RowOfReader[];
  columnHeaders: readonly ColumnOfReader[];
}
/** Where the reader's scrollers rest, in pixels. */
export interface ReaderPlace {
  top: number;
  left: number;
}
/** How the grid is laid out for a screen reader to scroll: not at all, with one scroller, or with one scroller each way. */
export type ReaderScrollerForm = 'off' | 'one' | 'oneForEachWay';
export interface ReadersScrollerProps {
  store: Pick<SheetController, 'dispatch' | 'getView'>;
  grid: GridForReader & GridOfTapStops & { body: Pick<PaneRect, 'top'> };
  form: ReaderScrollerForm;
  /** The scroller itself took the caret, not a cell in it. */
  onFocusedItself: () => void;
  children?: React.ReactNode;
}
/** The first and last rows and columns in sight, by their headers. */
export interface CellsInSight {
  rows: [string, string];
  columns: [string, string];
}
interface SaidOfReaderPage {
  pagesTurned: number;
  inSight: CellsInSight | null;
  timesSaid: number;
}
