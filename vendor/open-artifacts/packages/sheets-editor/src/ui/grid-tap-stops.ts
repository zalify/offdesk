import * as React from 'react';
import { frozenOverlayEdges, isCellCoveredByFrozenLines } from '../view/frozen-cell-coverage.ts';
import { OFF_SCREEN_TOP } from '../view/page-view.ts';
import { IS_ANDROID_SHEET_BROWSER } from '../agent/changes-by-agent-marks.tsx';
import type { GridOfPage } from '../view/page-view.ts';

/** What of the grid decides which of its letters, row numbers and cells a screen reader may tap. */
export type GridOfTapStops = Pick<GridOfPage, 'headersKept' | 'columnHeaders' | 'rowsDrawn' | 'endOfFrozenColumns' | 'endOfFrozenRows'>;
/** Which of a row's number and cells a screen reader may tap. */
export interface RowTapStops {
  key: string;
  isNumberAStop: boolean;
  areCellsStops: boolean[];
}
/** Which column letters and which of each row's number and cells a screen reader may tap. */
export interface GridTapStops {
  areLettersStops: boolean[];
  rows: RowTapStops[];
}
/** How the page tells what a tap landed on, for taps on the grid to reach the stop a screen reader moved to. */
export interface GridTapHitTest {
  isStop: (element: EventTarget | null) => boolean;
  whatIsUnder: (event: PointerEvent) => Element | null;
  hasStopTakenTapFrom: (elementUnder: Element, target: EventTarget | null) => boolean;
}
/** The letters, row numbers and cells in sight and not under a header kept in sight or under frozen lines. */
export function tapStopsOfGrid(grid: GridOfTapStops): GridTapStops {
  let frozenEdges = frozenOverlayEdges(grid);
  let headersAt = (y: number) => grid.headersKept.filter(({ top, height }) => isInsideTapSpan(y, top, height));
  return {
    areLettersStops: grid.columnHeaders.map(({ isFrozen, left, width }) => isFrozen || left + width / 2 >= frozenEdges.left),
    rows: grid.rowsDrawn.map((row) => {
      let middleOfRow = row.top + row.height / 2;
      let holdsActiveCell = row.cells.some(({ isActive }) => isActive);
      return {
        key: row.key,
        isNumberAStop:
          middleOfRow >= (row.isFrozen ? 0 : frozenEdges.top) &&
          !headersAt(middleOfRow).some(({ areRowNumbersItsOwn }) => areRowNumbersItsOwn),
        areCellsStops: row.cells.map(
          (cell) =>
            (holdsActiveCell || cell.isSelected) &&
            row.top + cell.top > OFF_SCREEN_TOP / 2 &&
            !isCellCoveredByFrozenLines(cell, row, grid) &&
            !headersAt(row.top + cell.top + cell.height / 2).some(({ parts }) =>
              parts.some(({ left, width }) => isInsideTapSpan(cell.left + cell.width / 2, left, width)),
            ),
        ),
      };
    }),
  };
}
/** The elements of the drawn grid that the stops name. */
export function elementsForGridTapStops(stops: GridTapStops, gridRoot: Element): Set<Element> {
  let rowsByKey = new Map(stops.rows.map((row) => [row.key, row]));
  let columnHeaders = gridRoot.querySelectorAll('.sheet-rows > .sheet-header-row > .sheet-column-header');
  return new Set([
    ...[...columnHeaders].filter((_header, index) => stops.areLettersStops[index] === true),
    ...[...gridRoot.querySelectorAll('.sheet-rows > [data-row]')].flatMap((rowElement) => {
      let { isNumberAStop, areCellsStops } = rowsByKey.get(rowElement.getAttribute('data-row') ?? '') ?? {};
      let children = [...rowElement.children];
      return children
        .filter(({ classList }) => classList.contains('sheet-cell'))
        .filter((_cell, index) => areCellsStops?.[index] === true)
        .concat(children.filter(({ classList }) => isNumberAStop === true && classList.contains('sheet-row-header')));
    }),
  ]);
}
export function setGridTapStops(nextStops: Set<Element>): void {
  for (let stop of installedGridTapStops) if (!nextStops.has(stop)) stop.removeEventListener('click', onGridTapStopClick);
  for (let stop of nextStops) if (!installedGridTapStops.has(stop)) stop.addEventListener('click', onGridTapStopClick);
  installedGridTapStops = nextStops;
}
/** Keeps the grid's tap stops in step with the grid; the ref it returns installs them again on demand. */
export function useGridTapStops(
  gridRef: React.RefObject<HTMLElement | null>,
  grid: GridOfTapStops | null,
  canInstall: () => boolean,
): React.RefObject<() => void> {
  let updateRef = React.useRef<() => void>(onGridTapStopClick);
  React.useLayoutEffect(() => {
    if (grid === null) return;
    updateRef.current = () => {
      if (gridRef.current !== null) setGridTapStops(elementsForGridTapStops(tapStopsOfGrid(grid), gridRef.current));
    };
    if (canInstall()) updateRef.current();
  }, [gridRef, grid, canInstall]);
  return updateRef;
}
/**
 * Makes a tap a screen reader sends to a stop land on that stop, and marks it as such: a touch keeps the element
 * under the finger as its target, and a mouse press with no pressure on a stop counts as a tap.
 */
export function createGridTapRedirector(hitTest: GridTapHitTest): (event: Event) => void {
  let mouseTapStop: EventTarget | null = null;
  let elementUnderTouch: Element | null = null;
  return (event) => {
    if (!(event instanceof MouseEvent) || !event.isTrusted) return;
    let { type, target } = event;
    let pointer = event instanceof PointerEvent ? event : null;
    let pointerType = pointer?.pointerType;
    let isTapWithNoPointerType = pointerType === '' && (pointer?.pointerId ?? -1) >= 0;
    if (type === 'pointerdown' && pointer !== null) {
      mouseTapStop =
        pointerType === 'mouse' && event.button === 0 && pointer.pressure === 0 && hitTest.isStop(target) ? target : null;
      elementUnderTouch = pointerType === 'touch' || isTapWithNoPointerType ? hitTest.whatIsUnder(pointer) : null;
    }
    if (type === 'pointermove') mouseTapStop = null;
    let isOfTap = GRID_TAP_EVENT_TYPES.has(type);
    if (isOfTap && elementUnderTouch !== null && hitTest.hasStopTakenTapFrom(elementUnderTouch, target))
      Object.defineProperty(event, 'target', { value: elementUnderTouch });
    if (isTapWithNoPointerType || (isOfTap && mouseTapStop !== null && mouseTapStop === target)) {
      redirectedGridTapEvents.add(event);
      if (pointerType !== undefined) Object.defineProperty(event, 'pointerType', { value: 'touch' });
    }
    if (type === 'click' || type === 'pointercancel') [mouseTapStop, elementUnderTouch] = [null, null];
  };
}
/** Whether a tap that began on one element ended on a stop in the same grid that took it. */
export function isTapTakenByGridStop(originalTarget: Element, target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  let stop = target.closest('.sheet-cell, .sheet-row-header, .sheet-column-header');
  if (stop === null || !installedGridTapStops.has(stop) || stop.contains(originalTarget)) return false;
  return stop.closest('.sheet-grid')?.contains(originalTarget) === true;
}

/** On the Android browser, sends taps that land on the grid's own stops to what is under the finger. */
export function installGridTapStops() {
  if (!IS_ANDROID_SHEET_BROWSER) return;
  let redirect = createGridTapRedirector({
    isStop: (element) => element instanceof Element && installedGridTapStops.has(element),
    whatIsUnder: ({ clientX, clientY }) => document.elementFromPoint(clientX, clientY),
    hasStopTakenTapFrom: isTapTakenByGridStop,
  });
  for (let type of [
    'pointerover',
    'pointerdown',
    'mousedown',
    'gotpointercapture',
    'pointermove',
    'pointerup',
    'mouseup',
    'pointercancel',
    'lostpointercapture',
    'pointerout',
    'click',
    'contextmenu',
  ])
    window.addEventListener(type, redirect, !0);
}
export const isInsideTapSpan = (at: number, start: number, length: number): boolean => at >= start && at < start + length;
export let installedGridTapStops = new Set<Element>();
export const onGridTapStopClick = (): void => {};
export const redirectedGridTapEvents = new WeakSet<Event>();
export const isRedirectedGridTapEvent = (event: Event): boolean => redirectedGridTapEvents.has(event);
export const GRID_TAP_EVENT_TYPES = new Set(['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']);
