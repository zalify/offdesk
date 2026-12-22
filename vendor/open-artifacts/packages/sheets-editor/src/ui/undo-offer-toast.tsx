import { useToasts } from '../kit/toast.tsx';
import { Button } from '../kit/button.tsx';
import * as React from 'react';
import { useFollowed, useFollowedValueOf } from '../state/followed-values.ts';
import type { GridOfPage, ListedSheet } from '../view/page-view.ts';
import type { SlideTiming } from '../grid/lines-slide.ts';
import type { FollowedValue } from '../state/followed-values.ts';
import type { MoveReplacedCellsOffer, UndoOffer } from '../state/initial-state.ts';
import { sheetMessages } from '../i18n/sheet-messages.ts';
import { IS_IOS_BROWSER } from '../grid/cell-drawing-values.ts';
import { UncommentableToastText } from '../shell/ui-root.tsx';
import { describeUndoOffer } from '../i18n/change-labels.ts';
import {
  SLIDE_SETTLE_MS,
  START_WAIT_MS,
  PRESSABLE_SELECTOR,
  PAUSED_PRESS_MS,
  slideTimingOf,
} from '../grid/lines-slide.ts';
import { PRESS_LIFT_REPEAT_MAX_MS } from './press-swallow.ts';
import { useReducedMotion } from '../kit/platform.ts';
import type { UndoOfferWords } from '../i18n/change-labels.ts';
/** An undo offer shown as a toast; a move that replaced cells is offered elsewhere. */
export type UndoOfferInToast = Exclude<UndoOffer, MoveReplacedCellsOffer>;
export interface ToastTitleTextProps {
  text: FollowedValue<string>;
}
export function ToastTitleText({ text }: ToastTitleTextProps) {
  return useFollowed(text);
}
export interface UndoToastProps {
  words: UndoOfferWords;
  onTaken: () => void;
  onDismissed: () => void;
}
/** Puts up a toast that offers to undo, and takes it down when the offer goes. */
export function UndoToast({ words: { title, undoLabel, ...toastWords }, onTaken, onDismissed }: UndoToastProps) {
  let toasts = useToasts(),
    keptTitle = useFollowedValueOf(title),
    addToast = React.useEffectEvent(() =>
      toasts.add({
        ...toastWords,
        title: <UncommentableToastText><ToastTitleText text={keptTitle} /></UncommentableToastText>,
        action: <Button variant="secondary" size="sm" aria-label={undoLabel} onClick={() => onTaken()}>{sheetMessages.undo()}</Button>,
        onClose: ({ byUser }) => {
          if (byUser) onDismissed();
        },
      }),
    ),
    closeToast = React.useEffectEvent((toastId: string) => toasts.close(toastId));
  return (
    React.useEffect(() => {
      let toastId = addToast();
      return () => closeToast(toastId);
    }, []),
    null
  );
}

/** How far a sheet slides in as the page switches to it; further when the page follows the agent there. */
export const sheetSwitchSlidePx = (isAgentFollowed: boolean): number => (isAgentFollowed ? 32 : 16);

export const SHEET_COMES_VEIL_CLASS = 'sheet-veil-as-sheet-comes';

export const SHEET_COMES_GROUND_CLASS = 'sheet-ground-as-sheet-comes';

export const SHEET_COMES_STILL_CLASS = 'sheet-still-as-sheet-comes';

export const SHEET_COMES_OPACITY = 0.6;

export const SHEET_COMES_FROM_ATTRIBUTE = 'data-sheet-comes-from';

export const CELLS_TOP_PROPERTY = '--sheet-cells-top';

export const CELLS_REACH_RIGHT_PROPERTY = '--sheet-cells-reach-right';

export const CELLS_REACH_DOWN_PROPERTY = '--sheet-cells-reach-down';

export const LINES_UNDER_ROWS_PROPERTY = '--sheet-lines-under-rows';

export const GAP_LEFT_PROPERTY = '--sheet-gap-left';

export const GAP_WIDTH_PROPERTY = '--sheet-gap-width';

export const STILL_PARTS_SELECTORS = [
  '.sheet-corner',
  '.sheet-row-header:not(.sheet-header-kept *)',
  '.sheet-header-kept[data-is-on-headers]',
  '.sheet-ring-of-header-kept[data-is-over-headers]',
  '.sheet-shadow-of-header-kept[data-is-over-headers]',
  '.sheet-handle-of-table[data-is-over-row-number]',
  '.sheet-own-filter-outline[data-is-over-headers]',
  '.sheet-seam[data-of="rows"]',
  '.sheet-end-of-frozen[data-is-of="rows"][data-is-on-headers]',
  '.sheet-freeze-bar[data-is-of="rows"]',
  '.sheet-freeze-bar[data-is-in-corner]',
].join(',');

export const slideInKeyframes = (fromPx: number): Keyframe[] => [
  {
    translate: `${fromPx}px 0`,
  },
  {
    translate: '0 0',
  },
];

export const isSmallScreen = (): boolean => Math.min(screen.width, screen.height) < 600;

/** Whether Hangul is being typed on iOS, where its keyboard composes without telling: in a text area, or on a phone. */
export const isHangulTypingOnIos = (
  { value, tagName }: Pick<HTMLInputElement, 'value' | 'tagName'>,
  isIos: boolean = IS_IOS_BROWSER,
  isSmall: () => boolean = isSmallScreen,
): boolean => isIos && /^\p{Script=Hangul}/u.test(value) && (tagName === 'TEXTAREA' || isSmall());
/** A key that changes when the offer is a new one, so its toast is put up again. */
export function undoOfferKey(offer: UndoOfferInToast): string {
  switch (offer.kind) {
    case 'sheetDeleted':
    case 'sheetHidden':
    case 'placedViewDeleted':
    case 'namedViewDeleted':
    case 'namedViewUpdated':
    case 'namedRangeDeleted':
      return offer.name;
    case 'tableImportedAsNewSheet':
      return `${offer.sheetName} ${offer.rowCount}`;
    case 'mergeClearedCells':
    case 'filledByFinger':
    case 'clearedWithNoKeyboard':
      return offer.cells;
    case 'dropdownClearedCells':
      return `${offer.cells} ${offer.formulaCount} ${offer.otherCount}`;
    case 'optionsGoneClearedCells':
    case 'allowsSeveralChangedCells':
      return String(offer.count);
    case 'dropdownOptionDeleted':
      return `${offer.label} ${offer.cellCount} ${offer.onlyIn}`;
    case 'rowsDeleted':
    case 'columnsDeleted':
      return `${offer.first}:${offer.last}`;
    case 'sortedWithNoKeyboard':
      return `${offer.column} ${offer.direction}`;
    case 'sortChangedResults':
      return `${offer.column} ${offer.direction} ${offer.results.firstCell} ${offer.results.count} ${offer.results.errorCount}`;
    case 'moveOfColumnsChangedResults':
      return `${offer.count} ${offer.results.firstCell} ${offer.results.count} ${offer.results.errorCount}`;
    case 'replacedInCells':
      return `${offer.count} ${offer.leftCount}`;
    case 'textsConverted':
      return `${offer.count} ${offer.leftCount}`;
    case 'interactiveDefaultsSaved':
      return '';
    case 'versionRestored':
      return String(offer.atMs);
  }
}
export interface UndoOfferToastProps extends Pick<UndoToastProps, 'onTaken' | 'onDismissed'> {
  offer: UndoOfferInToast;
}
export function UndoOfferToast({ offer, ...toastProps }: UndoOfferToastProps) {
  return <UndoToast key={`${offer.kind} ${undoOfferKey(offer)}`} words={describeUndoOffer(offer)} {...toastProps} />;
}

/** The side a sheet comes in from: the side its tab is on, against the tab of the sheet shown before. */
export type SheetSwitchSide = 'left' | 'right';
/** What the sheet switch reads of the page as it is drawn. */
export interface SheetSwitchDrawn {
  tabs: readonly Pick<ListedSheet, 'sheetId' | 'isShown'>[];
  isAgentFollowed: boolean;
  isEntryOpen: boolean;
  zoom: number;
  grid: CellsOfGrid;
}
export type CellsOfGrid = Pick<GridOfPage, 'body' | 'columnHeaders' | 'rowsDrawn' | 'endOfFrozenRows' | 'areGridlinesHidden'>;
/** Where the cells drawn are in the grid, and the lines under their rows, for the ground behind a sheet that comes in. */
export interface CellsPicture {
  top: number;
  left: number;
  right: number;
  bottom: number;
  /** The columns go on past the right edge, so the ground goes on as the sheet slides. */
  doColumnsGoOn: boolean;
  lines: string;
}
export interface SheetSwitchMotion {
  side: SheetSwitchSide;
  isAgentFollowed: boolean;
  zoom: number;
  cells: CellsPicture;
}
/** The box the sheet slides in, its window, and the pace of the slide. */
export interface SheetSwitchStage {
  box: HTMLElement;
  ownWindow: Window & typeof globalThis;
  pace: SlideTiming;
}
export interface SheetSwitchPlayer {
  atDraw: (drawn: SheetSwitchDrawn, isMotionReduced: boolean, stage: SheetSwitchStage | null) => void;
  end: () => void;
}
interface SheetSwitchPlaying {
  box: HTMLElement;
  sized: HTMLElement[];
  played: Animation[];
  heard: AbortController;
  fitTo: (cells: CellsPicture) => void;
}
export function sideOfSheetSwitch(tabsBefore: SheetSwitchDrawn['tabs'], tabsNow: SheetSwitchDrawn['tabs']): SheetSwitchSide | null {
  let sheetBefore = tabsBefore.find(({ isShown }) => isShown)?.sheetId,
    sheetNow = tabsNow.find(({ isShown }) => isShown)?.sheetId;
  if (sheetBefore === void 0 || sheetNow === void 0 || sheetBefore === sheetNow) return null;
  for (let tabs of [tabsNow, tabsBefore]) {
    let placeBefore = tabs.findIndex(({ sheetId }) => sheetId === sheetBefore),
      placeNow = tabs.findIndex(({ sheetId }) => sheetId === sheetNow);
    if (placeBefore !== -1 && placeNow !== -1) return placeNow > placeBefore ? 'right' : 'left';
  }
  return null;
}

export function cellsPictureOf({ body, columnHeaders, rowsDrawn, ...grid }: CellsOfGrid): CellsPicture {
  let columnsEnd = Math.max(0, ...columnHeaders.map(({ left, width }) => left + width)),
    rowEnds = rowsDrawn
      .filter((row) => row.isFrozen || row.top + row.height > (grid.endOfFrozenRows?.at ?? 0))
      .map(({ top, height }) => body.top + top + height)
      .filter((rowEnd, index, ends) => rowEnd > (ends[index - 1] ?? 0)),
    bottom = Math.min(body.top + body.height, Math.max(body.top, ...rowEnds)),
    lineEnds = grid.areGridlinesHidden ? [] : rowEnds.filter((rowEnd) => rowEnd <= bottom),
    stops = [body.top, ...lineEnds].flatMap((lineEnd, index, ends) => [
      `transparent ${ends[index - 1] ?? 0}px ${lineEnd - 1}px`,
      `var(--sheet-grid-line) ${lineEnd - 1}px ${lineEnd}px`,
    ]);
  return {
    top: body.top,
    left: body.left,
    right: body.left + columnsEnd,
    bottom,
    doColumnsGoOn: columnsEnd >= body.width,
    lines: [...stops, 'transparent 0'].join(','),
  };
}

/** How the sheet comes in as the page switches sheets, or null when it does not slide. */
export function sheetSwitchMotionOf(before: SheetSwitchDrawn, now: SheetSwitchDrawn, isMotionReduced: boolean): SheetSwitchMotion | null {
  if (isMotionReduced || now.isEntryOpen || before.grid.body.height <= 0) return null;
  let side = sideOfSheetSwitch(before.tabs, now.tabs),
    { isAgentFollowed, zoom, grid } = now;
  return side === null
    ? null
    : {
        side,
        isAgentFollowed,
        zoom,
        cells: cellsPictureOf(grid),
      };
}

/** Copies the parts of the grid that stay still as the sheet slides into a box of their own, and hides them where they were; or only shows them again. */
export function copyStillOfCells(box: Element, still: Element, flattened: HTMLElement[], isCopied: boolean) {
  for (let part of flattened.splice(0)) part.style.removeProperty('scale');
  still.replaceChildren();
  let copies = new Map<Node, Node>([[box, still]]),
    copyOf = (node: ParentNode | null): Node => {
      if (node === null) return still;
      let copy = copies.get(node) ?? copyOf(node.parentNode).appendChild(node.cloneNode(!1));
      return (copies.set(node, copy), copy);
    };
  for (let part of isCopied ? box.querySelectorAll<HTMLElement>(STILL_PARTS_SELECTORS) : [])
    (copyOf(part.parentNode).appendChild(part.cloneNode(!0)), part.style.setProperty('scale', '0 1'), flattened.push(part));
}

/** Plays the slide of a sheet that comes in, ending it at once on a press, a key or the page going away; a press on a button holds it a while. */
export function makeSheetSwitchPlayer(): SheetSwitchPlayer {
  let playing: SheetSwitchPlaying | null = null,
    flattened: HTMLElement[] = [],
    end = () => {
      if (playing === null) return;
      let { box, sized, played, heard } = playing;
      ((playing = null), heard.abort());
      for (let animation of played) animation.cancel();
      box.removeAttribute(SHEET_COMES_FROM_ATTRIBUTE);
      for (let still of box.querySelectorAll(`.${SHEET_COMES_STILL_CLASS}`)) copyStillOfCells(box, still, flattened, !1);
      for (let element of sized)
        for (let property of [
          CELLS_TOP_PROPERTY,
          CELLS_REACH_RIGHT_PROPERTY,
          CELLS_REACH_DOWN_PROPERTY,
          LINES_UNDER_ROWS_PROPERTY,
          GAP_LEFT_PROPERTY,
          GAP_WIDTH_PROPERTY,
        ])
          element.style.removeProperty(property);
    },
    play = ({ box, ownWindow, pace }: SheetSwitchStage, motion: SheetSwitchMotion) => {
      let { side, zoom } = motion;
      if ((end(), ownWindow.document.hidden)) return;
      let slidePx = sheetSwitchSlidePx(motion.isAgentFollowed),
        slideFrom = side === 'right' ? slidePx : -slidePx,
        played: Animation[] = [],
        animate = (element: Element, keyframes: Keyframe[]) => {
          let animation = element.animate(keyframes, pace);
          return (played.push(animation), animation);
        },
        boxSlide = animate(box, slideInKeyframes(slideFrom));
      for (let veil of box.querySelectorAll(`.${SHEET_COMES_VEIL_CLASS}`))
        animate(veil, [
          {
            opacity: SHEET_COMES_OPACITY,
          },
          {
            opacity: 0,
          },
        ]);
      for (let still of box.querySelectorAll(`.${SHEET_COMES_STILL_CLASS}`)) animate(still, slideInKeyframes(-slideFrom / zoom));
      let heldPointer: number | null = null,
        sized = Array.from(box.querySelectorAll<HTMLElement>(`.${SHEET_COMES_GROUND_CLASS},.${SHEET_COMES_VEIL_CLASS}`)),
        fitTo = (cells: CellsPicture) => {
          for (let still of box.querySelectorAll(`.${SHEET_COMES_STILL_CLASS}`)) copyStillOfCells(box, still, flattened, !0);
          let reachPast = cells.doColumnsGoOn ? slidePx / zoom : 0;
          for (let { style } of sized)
            (style.setProperty(CELLS_TOP_PROPERTY, `${cells.top}px`),
              style.setProperty(CELLS_REACH_RIGHT_PROPERTY, `${cells.right + reachPast}px`),
              style.setProperty(CELLS_REACH_DOWN_PROPERTY, `${cells.bottom}px`),
              style.setProperty(LINES_UNDER_ROWS_PROPERTY, cells.lines),
              style.setProperty(GAP_LEFT_PROPERTY, `${side === 'right' ? 0 : cells.right}px`),
              style.setProperty(GAP_WIDTH_PROPERTY, `${side === 'right' ? cells.left : reachPast}px`));
        },
        thisPlay: SheetSwitchPlaying = {
          box,
          sized,
          played,
          heard: new AbortController(),
          fitTo,
        };
      ((playing = thisPlay), box.setAttribute(SHEET_COMES_FROM_ATTRIBUTE, side), fitTo(motion.cells));
      let endThisPlay = () => void (playing === thisPlay && end()),
        endAfter = (ms: number) => void ownWindow.setTimeout(endThisPlay, ms),
        endAfterSlide = () => void ownWindow.setTimeout(() => void (heldPointer === null && endThisPlay()), Number(pace.duration) + SLIDE_SETTLE_MS),
        hasStarted = !1,
        start = () => {
          if (playing !== thisPlay) return;
          hasStarted = !0;
          let [{ startTime }, timeNow] = [boxSlide, boxSlide.timeline?.currentTime ?? null];
          if (startTime !== null && timeNow !== null && heldPointer === null) for (let animation of played) animation.startTime = timeNow;
          (boxSlide.finished.then(endThisPlay, endThisPlay), boxSlide.ready.then(endAfterSlide, endThisPlay));
        };
      (ownWindow.requestAnimationFrame(start), ownWindow.setTimeout(() => void ((boxSlide.pending || !hasStarted) && heldPointer === null && endThisPlay()), START_WAIT_MS));
      let onPointerDown = ({ target, button, isPrimary, pointerId }: PointerEvent) => {
          let isIn = (selector: string) => target instanceof ownWindow.Element && target.closest(selector) !== null,
            isOnButtonOfSheet = isIn(PRESSABLE_SELECTOR) && isIn(`[${SHEET_COMES_FROM_ATTRIBUTE}]`) && !isIn('.sheet-row');
          if (button !== 0 || !isPrimary || !isOnButtonOfSheet) return end();
          heldPointer = pointerId;
          for (let animation of played) animation.pause();
          return endAfter(PAUSED_PRESS_MS);
        },
        listening = {
          capture: !0,
          passive: !0,
          signal: thisPlay.heard.signal,
        };
      (ownWindow.addEventListener('pointerdown', onPointerDown, listening),
        ownWindow.addEventListener('pointerup', ({ pointerId }) => void (pointerId === heldPointer && endAfter(PRESS_LIFT_REPEAT_MAX_MS)), listening));
      for (let eventType of ['click', 'pointercancel', 'keydown', 'wheel', 'contextmenu', 'dragstart'])
        ownWindow.addEventListener(eventType, end, listening);
      (ownWindow.addEventListener('blur', ({ target, currentTarget }) => void (target === currentTarget && end()), listening),
        ownWindow.document.addEventListener('visibilitychange', end, listening));
    },
    drawnBefore: SheetSwitchDrawn | null = null;
  return {
    atDraw: (drawn, isMotionReduced, stage) => {
      let before = drawnBefore;
      if (((drawnBefore = drawn), before === null)) return;
      let motion = sheetSwitchMotionOf(before, drawn, isMotionReduced);
      if (motion !== null && stage !== null) play(stage, motion);
      else if (before.grid !== drawn.grid) playing?.fitTo(cellsPictureOf(drawn.grid));
    },
    end,
  };
}

/** Slides the sheet in from the side of its tab when the page switches sheets. */
export function useSheetSwitchMotion(gridRef: React.RefObject<HTMLElement | null>, drawn: SheetSwitchDrawn) {
  let isMotionReduced = useReducedMotion(),
    [player] = React.useState(makeSheetSwitchPlayer);
  (React.useLayoutEffect(() => {
    let [box, ownWindow] = [gridRef.current, gridRef.current?.ownerDocument.defaultView ?? null],
      stage =
        box === null || ownWindow === null
          ? null
          : {
              box,
              ownWindow,
              pace: slideTimingOf(box),
            };
    player.atDraw(drawn, isMotionReduced, stage);
  }),
    React.useLayoutEffect(() => player.end, [player]));
}
