import type * as React from 'react';
import type { CancelableTimer, RunAfter } from '../format/border-pen-hover.tsx';
import type { PagePoint } from './page-comments.ts';
import { HAS_NATIVE_TEXT_SELECTION, watchAttributesInDocument } from '../editor/text-looks.ts';
import { useInvisibleGridText } from '../grid/cell-drawing-values.ts';
/** What a hover timer opens and shuts, how long the pointer rests before it opens, and how long after leaving it shuts. */
export interface HoverOpenTimerHooks {
  open(): void;
  shut(): void;
  restMs: number;
  leaveMs: number;
  after: RunAfter;
}
/** What the mouse around comment marks needs of the page: the preview or card shown, and how to show and hide them. */
export interface CommentPreviewHooks {
  shown(): string | null;
  isCardShown(): boolean;
  isMouseOnShown(): boolean;
  show(handle: string): void;
  showCard(handle: string): void;
  hide(): void;
  after: RunAfter;
}
/** What the page tells of the mouse around comment marks, to show a comment's preview while the mouse rests on it. */
export interface MouseAroundComments {
  isOver(markKey: string | null, point: PagePoint): void;
  hasLeftGrid(isOnPreview: boolean): void;
  hostSaysItIsOnPreview(isOnPreview: boolean): void;
  /** Puts away the preview or card shown, and tells the comment of a card put away. */
  putAway(): string | null;
  putAwayAtDraw(keepCard?: boolean): void;
  /** Nothing is in the way of the cards any longer, so a card a tap asked for comes now. */
  isNothingInTheWayAtDraw(): void;
  isPressedOnCells(point: PagePoint): void;
  isDraggedTo(point: PagePoint): void;
  isLetGo(markKey: string | null): void;
  isPressLost(): void;
  isTappedByFinger(markKey: string): void;
  isUp(): boolean;
  stop(): void;
}
/** What a card opened by a tap needs of the host's comment cards. */
export interface CommentCardOnTapHooks {
  cardAskedFor(): string | null;
  mayCome(): boolean;
  hasPageKeyboard(): boolean;
  open(handle: string): void;
  shut(): void;
}
/** A preview about to be shown, of a comment mark, from where the mouse rested. */
interface PreviewToShow extends CancelableTimer {
  of: string;
  from: PagePoint;
}
/** A press on a comment mark, and where it began. */
interface PressOnMark {
  of: string;
  at: PagePoint;
}
export function createHoverOpenTimer(hover: HoverOpenTimerHooks) {
  let { open, shut, restMs, leaveMs, after } = hover;
  let openTimer: CancelableTimer | null = null;
  let shutTimer: CancelableTimer | null = null;
  let isMenuOpen = false;
  let hasLeft = false;
  let restPoint = {
    x: 0,
    y: 0,
  };
  let cancelOpen = () => {
    openTimer?.cancel();
    openTimer = null;
  };
  let cancelShut = () => {
    shutTimer?.cancel();
    shutTimer = null;
  };
  let shutAfterLeave = () => {
    if (shutTimer !== null || isMenuOpen) return;
    shutTimer = after(leaveMs, () => {
      shutTimer = null;
      shut();
    });
  };
  return {
    restedOn(x: number, y: number) {
      if (openTimer !== null && Math.hypot(x - restPoint.x, y - restPoint.y) <= 3) return;
      cancelOpen();
      restPoint = {
        x,
        y,
      };
      hasLeft = false;
      openTimer = after(restMs, () => {
        openTimer = null;
        open();
      });
    },
    movedOff: cancelOpen,
    entered() {
      hasLeft = false;
      cancelShut();
    },
    left() {
      hasLeft = true;
      shutAfterLeave();
    },
    menuIsOpen(isOpen: boolean) {
      isMenuOpen = isOpen;
      if (isOpen) cancelShut();
      else if (hasLeft) shutAfterLeave();
    },
    stop() {
      cancelOpen();
      cancelShut();
    },
  };
}
export function createMouseAroundComments(previews: CommentPreviewHooks): MouseAroundComments {
  let {
    shown,
    isCardShown,
    isMouseOnShown,
    show,
    showCard,
    hide,
    after,
  } = previews;
  let isMouseOnPreview = false;
  let hasLeftGrid = false;
  let markUnderMouse: string | null = null;
  let markToIgnore: string | null = null;
  let ignoreNextMark = false;
  let press: PressOnMark | null = null;
  let showTimer: PreviewToShow | null = null;
  let cardDue: string | null = null;
  let hideTimer: CancelableTimer | null = null;
  let cancelShow = () => {
    showTimer?.cancel();
    showTimer = null;
  };
  let cancelHide = () => {
    hideTimer?.cancel();
    hideTimer = null;
  };
  let hideNow = () => {
    cancelHide();
    if (shown() !== null) hide();
  };
  let showAfterDelay = (markKey: string, point: PagePoint) => {
    showTimer = {
      ...after(COMMENT_PREVIEW_SHOW_DELAY_MS, () => {
        showTimer = null;
        hasLeftGrid = false;
        show(markKey);
      }),
      of: markKey,
      from: point,
    };
  };
  let showCardNow = (markKey: string) => {
    hasLeftGrid = false;
    showCard(markKey);
    cardDue = shown() === markKey || isCardShown() ? null : markKey;
  };
  let isCardComing = () => isCardShown() || cardDue !== null;
  let putAwayNow = () => {
    let wasMouseOnShown = isMouseOnPreview && isMouseOnShown();
    let shownCard = isCardShown() ? shown() : null;
    let putAway = cardDue ?? shownCard;
    cardDue = null;
    cancelShow();
    hideNow();
    [markToIgnore, ignoreNextMark] = [markUnderMouse, wasMouseOnShown];
    return putAway;
  };
  let hideSoon = () => {
    if (shown() === null || isCardShown()) return;
    hideTimer ??= after(COMMENT_PREVIEW_HIDE_DELAY_MS, () => {
      hideTimer = null;
      if (!(isMouseOnPreview && isMouseOnShown())) hideNow();
    });
  };
  return {
    isOver(markKey, point) {
      isMouseOnPreview = false;
      markUnderMouse = markKey;
      press = null;
      if (ignoreNextMark) markToIgnore = markKey;
      ignoreNextMark = false;
      if (markKey !== markToIgnore) markToIgnore = null;
      if (markKey !== null && markKey === shown()) {
        cancelShow();
        cancelHide();
        return;
      }
      hideSoon();
      if (markKey === null || markKey === markToIgnore) return cancelShow();
      if (showTimer?.of === markKey && Math.hypot(point.x - showTimer.from.x, point.y - showTimer.from.y) <= MOUSE_STILL_SLOP) return;
      cancelShow();
      showAfterDelay(markKey, point);
    },
    hasLeftGrid(isOnPreview) {
      hasLeftGrid = true;
      isMouseOnPreview = isOnPreview;
      [markUnderMouse, markToIgnore, ignoreNextMark, press] = [null, null, false, null];
      cancelShow();
      if (isOnPreview) cancelHide();
      hideSoon();
    },
    hostSaysItIsOnPreview(isOnPreview) {
      if (!isOnPreview && isMouseOnPreview) hideSoon();
      if (!isOnPreview || hasLeftGrid) return;
      isMouseOnPreview = true;
      cancelShow();
      cancelHide();
    },
    putAway() {
      press = null;
      return putAwayNow();
    },
    putAwayAtDraw(keepCard = false) {
      if (press === null && !(keepCard && isCardComing())) putAwayNow();
    },
    isPressedOnCells(point) {
      isMouseOnPreview = false;
      press =
        markUnderMouse === null
          ? null
          : {
              of: markUnderMouse,
              at: point,
            };
      if (press === null) putAwayNow();
    },
    isDraggedTo(point) {
      if (press === null || Math.hypot(point.x - press.at.x, point.y - press.at.y) <= MOUSE_STILL_SLOP) return;
      press = null;
      putAwayNow();
    },
    isLetGo(markKey) {
      let pressLetGo = press;
      press = null;
      cancelShow();
      if (pressLetGo === null || markKey !== pressLetGo.of) {
        if (pressLetGo !== null) hideNow();
        [markUnderMouse, markToIgnore, ignoreNextMark] = [markKey, markKey, false];
        return;
      }
      [markUnderMouse, markToIgnore, ignoreNextMark] = [markKey, null, false];
      if (shown() === markKey) return;
      hideNow();
      showAfterDelay(markKey, pressLetGo.at);
    },
    isPressLost() {
      if (press === null) return;
      press = null;
      putAwayNow();
    },
    isNothingInTheWayAtDraw() {
      if (cardDue !== null) showCardNow(cardDue);
    },
    isTappedByFinger(markKey) {
      cancelShow();
      showCardNow(markKey);
    },
    isUp: () => shown() !== null,
    stop() {
      cardDue = null;
      cancelShow();
      hideNow();
    },
  };
}
export function createCommentCardOnTap(cards: CommentCardOnTapHooks) {
  let { cardAskedFor, mayCome, hasPageKeyboard, open, shut } = cards;
  let cardOpenedByTap: string | null = null;
  let cardOfTap = () => {
    if (cardAskedFor() !== cardOpenedByTap) cardOpenedByTap = null;
    return cardOpenedByTap;
  };
  return {
    of: cardOfTap,
    show(markKey: string) {
      if (!mayCome() || cardAskedFor() !== null) return;
      open(markKey);
      if (cardAskedFor() === markKey) cardOpenedByTap = markKey;
    },
    hide() {
      if (cardOfTap() === null) return false;
      if (!hasPageKeyboard()) return true;
      cardOpenedByTap = null;
      shut();
      return true;
    },
    forget() {
      cardOpenedByTap = null;
    },
  };
}

/** Keeps clicks in an element from being lost; leaves it be when the browser selects text by itself. */
export function swallowClicksIn(element: Element | null, isNeeded: boolean): (() => void) | undefined {
  if (element === null || !isNeeded) return;
  return (element.addEventListener('click', ignoreClick), () => element.removeEventListener('click', ignoreClick));
}
export function watchMouseAroundCells(
  cells: Element,
  isNeeded: boolean = HAS_NATIVE_TEXT_SELECTION,
  isGridTextInvisible: boolean = useInvisibleGridText,
): () => void {
  if (!isNeeded) return () => {};
  let { body } = cells.ownerDocument,
    groupingSelector = groupingElementsSelector(isGridTextInvisible),
    stopOnMain = swallowClicksIn(cells.closest('main'), !0),
    swallowed = new Map<Element, (() => void) | undefined>(),
    watchGroups = () => {
      let swallowedBefore = swallowed;
      swallowed = new Map();
      for (let child of body.children) {
        if (child.contains(cells)) continue;
        for (let group of child.querySelectorAll(groupingSelector)) swallowed.set(group, swallowClicksIn(group, !0));
        if (!isGridTextInvisible) continue;
        for (let menu of child.querySelectorAll('[role="menu"]'))
          for (let attribute of LABEL_ATTRIBUTES) menu.removeAttribute(attribute);
      }
      for (let [group, stop] of swallowedBefore) if (!swallowed.has(group)) stop?.();
    };
  watchGroups();
  let attributes = ['role', ...(isGridTextInvisible ? LABEL_ATTRIBUTES : [])],
    stopWatching = watchAttributesInDocument(cells, attributes, watchGroups);
  return () => {
    (stopWatching(), stopOnMain?.());
    for (let stop of swallowed.values()) stop?.();
  };
}
export const MOUSE_STILL_SLOP = 3;
export const COMMENT_PREVIEW_SHOW_DELAY_MS = 300;
export const COMMENT_PREVIEW_HIDE_DELAY_MS = 300;
export const noMouseAroundComments: MouseAroundComments = {
  isOver() {},
  hasLeftGrid() {},
  hostSaysItIsOnPreview() {},
  putAway: () => null,
  putAwayAtDraw() {},
  isNothingInTheWayAtDraw() {},
  isPressedOnCells() {},
  isDraggedTo() {},
  isLetGo() {},
  isPressLost() {},
  isTappedByFinger() {},
  isUp: () => false,
  stop() {},
};

export const ignoreClick = (): void => {};
export const GROUPING_ROLES = [
  'dialog',
  'alertdialog',
  'group',
  'radiogroup',
  'application',
  'grid',
  'toolbar',
  'tablist',
  'tabpanel',
  'list',
];
export const LIST_POPUP_ROLES = ['menu', 'listbox'];
export const groupingElementsSelector = (withListPopups: boolean): string =>
  [...GROUPING_ROLES, ...(withListPopups ? LIST_POPUP_ROLES : [])]
    .map((role) => `[role="${role}"]`)
    .concat('fieldset', 'table', 'ul', 'ol', '[data-ui-popover-body]')
    .join();
export const LABEL_ATTRIBUTES = ['aria-labelledby', 'aria-label'];
/** A ref callback that keeps clicks in its element from being lost, and passes the element on to `ref`. */
export const swallowClicksForRef =
  <T extends Element>(ref?: React.RefCallback<T>, isNeeded: boolean = HAS_NATIVE_TEXT_SELECTION) =>
  (element: T | null) => {
    let stopSwallowing = swallowClicksIn(element, isNeeded),
      cleanup = ref?.(element);
    return () => {
      if ((stopSwallowing?.(), typeof cleanup === 'function')) cleanup();
      else ref?.(null);
    };
  };
