import * as React from 'react';
import * as ReactDOM from 'react-dom';

/** Attributes of the grid's element, as strings or numbers; `undefined` takes one away. */
export type GridAttributes = Record<string, string | number | boolean | undefined>;

/** Keeps the touches on the screen now, by pointer id. */
export function trackTouchesInGrid(touches: Set<number>, event: Event) {
  if (!(event instanceof PointerEvent)) {
    if (event.type === 'blur' || (event instanceof TouchEvent && event.touches.length === 0)) touches.clear();
    return;
  }
  if (event.pointerType !== 'touch') return;
  if (event.type === 'pointerup') {
    touches.delete(event.pointerId);
    return;
  }
  if (event.isPrimary) touches.clear();
  touches.add(event.pointerId);
}
/** Calls `swap` a while after `places` change and no finger is down, unless the rows are held. */
export function useWaitForGridTouches(places: string, isHeld: boolean, swap: () => void) {
  let placesSwappedForRef = React.useRef(places);
  let [touches] = React.useState(() => new Set<number>());
  React.useEffect(() => {
    let onTouch = (event: Event) => trackTouchesInGrid(touches, event);
    let types = ['pointerdown', 'pointerup', 'touchend', 'touchcancel'];
    for (let type of types) window.addEventListener(type, onTouch, true);
    window.addEventListener('blur', onTouch);
    return () => {
      for (let type of types) window.removeEventListener(type, onTouch, true);
      window.removeEventListener('blur', onTouch);
    };
  }, [touches]);
  React.useEffect(() => {
    if (isHeld || placesSwappedForRef.current === places) return;
    let timer = setTimeout(function swapOnceUntouched() {
      if (touches.size > 0) {
        timer = setTimeout(swapOnceUntouched, DOM_SWAP_RELEASE_MS);
        return;
      }
      placesSwappedForRef.current = places;
      swap();
    }, DOM_SWAP_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [places, isHeld, swap, touches]);
}
/** An element that can move a child without taking it out of the document, keeping its focus and state. */
interface MovesBefore {
  moveBefore(node: Node, child: Node | null): void;
}
const canMoveBefore = (element: Element): element is Element & MovesBefore =>
  typeof (element as Partial<MovesBefore>).moveBefore === 'function';
/** Puts the rows in a new grid element like the old one, in place of it, keeping the keys if the old one had them. */
export function cloneAriaRowsHost(
  holder: HTMLElement,
  rows: HTMLElement,
  oldGrid: HTMLElement | null,
  setGrid: (grid: HTMLElement) => void,
) {
  let grid = holder.ownerDocument.createElement('div');
  for (let { name, value } of oldGrid?.attributes ?? []) grid.setAttribute(name, value);
  oldGrid?.removeAttribute('id');
  holder.append(grid);
  if (rows.isConnected && canMoveBefore(grid)) grid.moveBefore(rows, null);
  else grid.append(rows);
  setGrid(grid);
  let { activeElement } = holder.ownerDocument;
  if (oldGrid !== null && activeElement === oldGrid && holder.ownerDocument.hasFocus())
    grid.focus({
      preventScroll: true,
    });
  oldGrid?.remove();
}
export function syncGridAttributes(element: Element, attributes: GridAttributes) {
  for (let [name, value] of Object.entries(attributes))
    if (value === undefined) element.removeAttribute(name);
    else if (element.getAttribute(name) !== String(value)) element.setAttribute(name, String(value));
}
export function createAriaRowsHost(documentNode: Document): HTMLDivElement {
  let element = documentNode.createElement('div');
  element.className = 'sheet-rows';
  element.style.display = 'contents';
  element.setAttribute('role', 'none');
  return element;
}
/** Runs a change of the grid's elements with `guard` up, so focus moved by the change is not taken for the person's. */
export function guardGridDomChange(guard: React.RefObject<boolean>, change: () => void) {
  guard.current = true;
  try {
    change();
  } finally {
    guard.current = false;
  }
}
export interface ReplaceableRowsHostProps {
  /** The grid element in use, kept up to date as it is swapped. */
  gridRef: React.RefObject<HTMLElement | null>;
  attributes: GridAttributes;
  /** What the rows hold; the grid is swapped for a fresh one when it changes. */
  places: string;
  /** While the keys are out of the cells, the grid is not swapped. */
  isHeld: boolean;
  onFocus: (event: React.FocusEvent<HTMLDivElement>) => void;
  children: React.ReactNode;
}
/** Draws the grid's rows into a grid element swapped for a fresh copy each time what the rows hold changes, so screen readers read them anew. */
export function ReplaceableRowsHost(props: ReplaceableRowsHostProps) {
  let { gridRef, attributes } = props;
  let [rowsHost] = React.useState(() => createAriaRowsHost(document));
  let holderRef = React.useRef<HTMLDivElement>(null);
  let isChangingRef = React.useRef(false);
  let swapGrid = React.useCallback(() => {
    let holder = holderRef.current;
    if (holder === null) return;
    guardGridDomChange(isChangingRef, () =>
      cloneAriaRowsHost(holder, rowsHost, gridRef.current, (grid) => {
        gridRef.current = grid;
      }),
    );
  }, [gridRef, rowsHost]);
  React.useLayoutEffect(
    () => (
      swapGrid(),
      () => {
        gridRef.current?.remove();
        gridRef.current = null;
      }
    ),
    [gridRef, swapGrid],
  );
  useWaitForGridTouches(props.places, props.isHeld, swapGrid);
  React.useLayoutEffect(() => {
    if (gridRef.current !== null) syncGridAttributes(gridRef.current, attributes);
  });
  return <><div ref={holderRef} style={{
          display: 'contents',
        }} onFocus={(event) => {
          if (!isChangingRef.current) props.onFocus(event);
        }} />{ReactDOM.createPortal(props.children, rowsHost)}</>;
}
export const DOM_SWAP_TIMEOUT_MS = 300;
export const DOM_SWAP_RELEASE_MS = 100;
