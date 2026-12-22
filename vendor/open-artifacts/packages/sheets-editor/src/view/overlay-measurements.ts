import * as React from 'react';
import { watchAttributesInDocument, OPEN_OVERLAYS_SELECTOR } from '../editor/text-looks.ts';
import { DATA_OPEN_ATTRIBUTE } from '../app/page-guards.ts';
import { type BoxOverGrid, rowsClearOfBars } from '../grid/cells-behind-bars.ts';
import { IS_IOS_BROWSER } from '../grid/cell-drawing-values.ts';
import { IS_ANDROID_SHEET_BROWSER } from '../agent/changes-by-agent-marks.tsx';
import { watchAncestorStyles } from '../ui/list-under-cell.tsx';
import type { GridOfPage } from './page-view.ts';

/** Where an overlay stands, in whole pixels from the grid's root. */
export interface OverlayOffsets {
  left: number;
  top: number;
  right: number;
  bottom: number;
}
/** The corner of the grid an overlay is placed from, in the grid's body. */
export interface CornerOfOverlay {
  left: number;
  top: number;
}
const RECT_EDGES = ['left', 'top', 'right', 'bottom'] as const;

export const OVERLAY_POPUP_SELECTOR = `${OPEN_OVERLAYS_SELECTOR}:not([data-ui="ContextMenu"],[data-presentation="sheet"])`;

export const ANDROID_OVERLAY_SELECTOR = '[data-pill-of-fix], [data-errors-offered="underWay"]';

/** The list as it was when the other holds the same items, else the other. */
export const sameListOr = <Item>(list: Item[], other: Item[]): Item[] =>
  other.length === list.length && other.every((item, index) => item === list[index]) ? list : other;

export const UNDER_POPUP_ATTRIBUTE = 'data-is-under-popup';

export const INTERACTIVE_ELEMENTS = [
  'button',
  'a[href]',
  'select',
  'summary',
  'input',
  'textarea',
  ...['button', 'link', 'tab', 'checkbox', 'radio', 'switch', 'combobox', 'slider'].map((role) => `[role="${role}"]`),
];

export const INTERACTIVE_OVERLAY_SELECTOR = `:is(${INTERACTIVE_ELEMENTS.join()}):not(.sheet-rows *, .sheet-cell-editor, [data-ui-overlay] *, [inert], [inert] *, [aria-hidden="true"] *, :has([aria-owns])), [${UNDER_POPUP_ATTRIBUTE}]`;

export const clearUnderPopup = (element: Element): void => {
  (element.removeAttribute(UNDER_POPUP_ATTRIBUTE), element.removeAttribute('aria-hidden'));
};
/** Measures an overlay moved by a transform; keeps the last measure while it is within a pixel, and none while there is no transform. */
export function measureTransformedOverlay(
  previous: OverlayOffsets | null,
  referenceBounds: DOMRect,
  overlay: HTMLElement,
): OverlayOffsets | null {
  if (overlay.style.transform === '') return previous;
  let bounds = overlay.getBoundingClientRect();
  let offsets: OverlayOffsets = {
    left: Math.round(bounds.left - referenceBounds.left),
    top: Math.round(bounds.top - referenceBounds.top),
    right: Math.round(bounds.right - referenceBounds.left),
    bottom: Math.round(bounds.bottom - referenceBounds.top),
  };
  return previous !== null && RECT_EDGES.every((edge) => Math.abs(previous[edge] - offsets[edge]) <= 1) ? previous : offsets;
}

/** The grid with its cells kept clear of the overlays over it, and of the side card on phones, so their words show around them. */
export function overlayCutouts(grid: GridOfPage, overlays: readonly OverlayOffsets[], zoom: number, eachKeepsAPart: boolean): GridOfPage {
  let { width, height } = grid.body,
    underSideCard: BoxOverGrid[] =
      (IS_IOS_BROWSER || IS_ANDROID_SHEET_BROWSER) && grid.widthUnderSideCard > 0
        ? [
            {
              left: width,
              top: 0,
              right: width + grid.widthUnderSideCard,
              bottom: Math.min(height, grid.footOfSideCard),
            },
          ]
        : [];
  if (overlays.length + underSideCard.length === 0) return grid;
  let boxes = [
    ...overlays.map(({ left, top, right, bottom }) => ({
      left: left / zoom,
      top: top / zoom,
      right: right / zoom,
      bottom: bottom / zoom,
    })),
    ...underSideCard,
  ];
  return {
    ...grid,
    rowsDrawn: rowsClearOfBars(grid.rowsDrawn, boxes, {
      density: grid.density,
      leftOfBody: grid.body.left,
      zoom,
      clearBody: {
        width: grid.body.width,
        height: grid.clearBodyHeight,
      },
      frozenEndAt: {
        rows: grid.endOfFrozenRows?.isOverCells === !0 ? grid.endOfFrozenRows.at : null,
        columns: grid.endOfFrozenColumns?.isOverCells === !0 ? grid.endOfFrozenColumns.at : null,
      },
      eachKeepsAPart,
    }),
  };
}

/** Each overlay's place, kept from the last measure while it moved less than a pixel. */
export function measureOverlays(
  overlays: readonly HTMLElement[],
  measuredBefore: ReadonlyMap<HTMLElement, OverlayOffsets>,
  referenceBounds: DOMRect,
): Map<HTMLElement, OverlayOffsets> {
  let measured = new Map<HTMLElement, OverlayOffsets>();
  for (let overlay of overlays) {
    let offsets = measureTransformedOverlay(measuredBefore.get(overlay) ?? null, referenceBounds, overlay.parentElement ?? overlay);
    if (offsets !== null) measured.set(overlay, offsets);
  }
  return measured;
}

/** Hides from readers the controls whose middles popups cover, and shows again those no longer covered. */
export function markOverlaysUnderPopups(
  popups: readonly Pick<DOMRect, 'left' | 'top' | 'right' | 'bottom'>[],
  controls: Iterable<Element>,
  hasFocus: (control: Element) => boolean,
  isOnTop: (control: Element, x: number, y: number) => boolean = () => !1,
): void {
  for (let control of controls) {
    let wasUnder = control.hasAttribute(UNDER_POPUP_ATTRIBUTE);
    if (popups.length === 0 && !wasUnder) continue;
    let { left, top, width, height } = control.getBoundingClientRect(),
      [middleX, middleY] = [left + width / 2, top + height / 2],
      isUnder =
        width > 0 &&
        height > 0 &&
        !hasFocus(control) &&
        popups.some((popup) => popup.left < middleX && middleX < popup.right && popup.top < middleY && middleY < popup.bottom) &&
        !isOnTop(control, middleX, middleY);
    if (!isUnder && wasUnder) clearUnderPopup(control);
    if (!isUnder || control.getAttribute('aria-hidden') === 'true') continue;
    (control.setAttribute(UNDER_POPUP_ATTRIBUTE, ''), control.setAttribute('aria-hidden', 'true'));
  }
}
/** On iOS and Android, follows where the popups over the grid stand (those `selector` picks), so the cells under them can be kept clear and the controls under them kept from readers. */
export function useOverlayMeasurements(
  gridRoot: Pick<Element, 'getBoundingClientRect'>,
  cellsRef: React.RefObject<HTMLElement | null>,
  selector: string | null = IS_IOS_BROWSER ? '*' : IS_ANDROID_SHEET_BROWSER ? ANDROID_OVERLAY_SELECTOR : null,
): OverlayOffsets[] {
  let [bounds, setBounds] = React.useState<OverlayOffsets[]>([]),
    gridRootRef = React.useRef(gridRoot),
    measureSoonRef = React.useRef(() => {});
  return (
    React.useLayoutEffect(() => {
      ((gridRootRef.current = gridRoot), measureSoonRef.current());
    }, [gridRoot]),
    React.useLayoutEffect(() => {
      let cells = cellsRef.current,
        ownerDocument = cells?.ownerDocument,
        view = ownerDocument?.defaultView ?? null;
      if (selector === null || cells === null || ownerDocument === void 0 || view === null) return;
      let measured = new Map<HTMLElement, OverlayOffsets>(),
        frame = 0,
        measure = () => {
          let popups = [...ownerDocument.querySelectorAll<HTMLElement>(OVERLAY_POPUP_SELECTOR)].filter(
            (popup) =>
              popup.matches(selector) &&
              (view.getComputedStyle(popup).pointerEvents !== 'none' || popup.querySelector(INTERACTIVE_ELEMENTS.join()) !== null),
          );
          if (popups.length === 0 && measured.size === 0) return;
          for (let popup of popups) if (!measured.has(popup)) resizeObserver.observe(popup);
          measured = measureOverlays(popups, measured, gridRootRef.current.getBoundingClientRect());
          let offsets = [...measured.values()];
          if ((setBounds((boundsBefore) => sameListOr(boundsBefore, offsets)), !IS_IOS_BROWSER)) return;
          markOverlaysUnderPopups(
            [...measured.keys()].map((popup) => (popup.parentElement ?? popup).getBoundingClientRect()),
            ownerDocument.querySelectorAll(INTERACTIVE_OVERLAY_SELECTOR),
            (control) => control.contains(ownerDocument.activeElement),
            (control, x, y) => control.contains(ownerDocument.elementFromPoint(x, y)),
          );
        },
        measureSoon = () => {
          (view.cancelAnimationFrame(frame), (frame = view.requestAnimationFrame(measure)));
        },
        stopWatching = watchAttributesInDocument(cells, ['style', DATA_OPEN_ATTRIBUTE, 'data-errors-offered'], measureSoon),
        resizeObserver = new view.ResizeObserver(measureSoon);
      resizeObserver.observe(cells);
      let measureSoonIfAny = () => {
          if (measured.size > 0) measureSoon();
        },
        onFocusIn = ({ target }: FocusEvent) => {
          if (!(target instanceof view.Element)) return;
          let underPopup = target.closest(`[${UNDER_POPUP_ATTRIBUTE}]`);
          if (underPopup !== null) clearUnderPopup(underPopup);
          if (underPopup !== null || measured.size > 0) measureSoon();
        };
      return (
        view.addEventListener('resize', measureSoon),
        ownerDocument.addEventListener('focusin', onFocusIn, !0),
        ownerDocument.addEventListener('focusout', measureSoonIfAny, !0),
        ownerDocument.addEventListener('scroll', measureSoonIfAny, !0),
        (measureSoonRef.current = measureSoon),
        measureSoon(),
        () => {
          ((measureSoonRef.current = () => {}),
            view.cancelAnimationFrame(frame),
            stopWatching(),
            resizeObserver.disconnect(),
            view.removeEventListener('resize', measureSoon),
            ownerDocument.removeEventListener('focusin', onFocusIn, !0),
            ownerDocument.removeEventListener('focusout', measureSoonIfAny, !0),
            ownerDocument.removeEventListener('scroll', measureSoonIfAny, !0),
            ownerDocument.querySelectorAll(`[${UNDER_POPUP_ATTRIBUTE}]`).forEach(clearUnderPopup),
            setBounds((boundsBefore) => (boundsBefore.length === 0 ? boundsBefore : [])));
        }
      );
    }, [cellsRef, selector]),
    bounds
  );
}
