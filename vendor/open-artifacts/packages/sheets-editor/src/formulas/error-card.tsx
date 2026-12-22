import { Popover } from '../kit/popover.tsx';
import { Layers } from '../ui/repeated-key-guards.tsx';
import { Tooltip } from '../kit/tooltip.tsx';
import { Button } from '../kit/button.tsx';
import * as React from 'react';
import { CELL_POPUP_SIDE_OFFSETS } from '../ui/popup-placement.ts';
import { MOUSE_STILL_SLOP } from '../comments/mouse-around.ts';
import { askAgentToFixSelection, askFixInPlace, SpinnerOverChildren } from '../agent/ask-agent-menu.tsx';
import { useLastNonNull } from '../ui/list-under-cell.tsx';
import { useBottomInset, popupCollisionPadding } from '../shell/bottom-insets.ts';
import { useTouchBelowSm } from '../app/media-queries.ts';
import { errorExplanationWords, isImportFunctionError } from '../messages/formula-errors.ts';
import { sheetMessages } from '../i18n/sheet-messages.ts';
import { preventMouseDownDefault } from '../ui/dom-events.ts';
import type { SheetController } from '../state/controller.ts';
import type { PagePoint } from '../comments/page-comments.ts';
import type { SheetId } from '@openartifactsai/sheets-core';
import type { CellId } from '../model/workbook.ts';
import type { PageEvent } from '../state/event-reducer.ts';
import type { ChatWithAgent } from '../agent/chat-with-agent.ts';
import type { SideOfExplainedCard } from '../grid/cards-place.ts';
import type { ErrorExplanation } from '../messages/formula-errors.ts';
import type { CellExplained } from '../state/explained-under-cell.ts';
import type { AnchorOnPage } from '../chips/people-list-view.tsx';
import type { PopupCollisionPadding } from '../shell/bottom-insets.ts';
import type { trackCellsAddedToChat } from '../agent/added-to-message-notices.tsx';
import { connectedTableMessages } from '../tables/connected-table-messages.ts';
/** A point in the window's coordinates, as pointer events give it. */
export interface PointInWindow {
  x: number;
  y: number;
}
/** An error cell under the mouse, and where the mouse is on the page. */
export interface ErrorCellPointedAt {
  cell: Element;
  at: PagePoint;
  /** The cell of a connected table's records under the mouse. */
  cellOfTable?: CellId;
}
/** Follows the mouse over error cells and the error card, and tells the page when it rests on a cell. */
export interface ErrorCardHover {
  /** Returns whether the mouse is on the card. */
  tell(pointed: ErrorCellPointedAt | null, mouseAt?: PointInWindow): boolean;
  cardIs(card: (() => HTMLElement | null) | null, onShut?: () => void, cellBounds?: () => DOMRect): void;
  isAt(mouseAt: PointInWindow | null): void;
  cardIsPutAway(): void;
  mouseIsPressed(): void;
  linkCardIs(isLinkCardShown: boolean): void;
  stop(): void;
}
/** Whether the error card is shown as a card (not only a tooltip) and whether the mouse has left it. */
export interface ErrorCardState {
  of: string | null;
  isCard: boolean;
  hasMouseLeft: boolean;
}
/** The side of its cell the error card is on, kept while the card stays at the same place. */
export interface ErrorCardSide {
  of: string | null;
  side: SideOfExplainedCard;
}
/** A wait for the mouse to rest on a cell. */
interface RestOnCell {
  timer: ReturnType<typeof setTimeout>;
  cell: Element;
  from: PagePoint;
}
interface DataOffer {
  label: string;
  take: () => void;
}
interface CardPlacement {
  anchor: AnchorOnPage;
  side: 'right' | 'bottom';
  align: 'start';
  sideOffset: number;
  collisionPadding: PopupCollisionPadding;
}
interface ErrorCardProps {
  error: ErrorExplanation | null;
  by: CellExplained['by'] | null;
  cellKey: string | null;
  canPersonEdit: boolean;
  isHeldBack: boolean;
  anchor: AnchorOnPage;
  side: SideOfExplainedCard | null;
  /** Changes whenever the cell moves on the page. */
  placeOfCell: string;
  isFixOffered: boolean;
  isFixedHere: boolean;
  canAttach: boolean;
  isBusy: boolean;
  mouse: ErrorCardHover;
  /** Returns whether the fix was asked. */
  onFixAsked: (cardOf: string, isFixedHere: boolean) => boolean;
  /** Loads the table an error waits on; `null` while it cannot be loaded now. */
  onLoadAsked: ((sheetId: SheetId) => void) | null;
  onConnectAsked: (() => void) | null;
  onPutAway: (cardOf: string) => void;
  /** Returns whether the cells took the wheel. */
  onWheelTurned: (event: WheelEvent) => boolean;
}
export function createErrorCardHover(store: Pick<SheetController, 'dispatch'>): ErrorCardHover {
  let restTimer: RestOnCell | null = null;
  let cellRestedOn: Element | null = null;
  let cardElement: (() => HTMLElement | null) | null = null;
  let onCardShut: (() => void) | undefined;
  let cardBounds: (() => DOMRect) | undefined;
  let leaveTimer: ReturnType<typeof setTimeout> | null = null;
  let isMouseOnCard = false;
  let isLinkCard = false;
  let lastPressMs = Number.NEGATIVE_INFINITY;
  let stopRestTimer = () => {
    if (restTimer !== null) clearTimeout(restTimer.timer);
    restTimer = null;
  };
  let stopLeaveTimer = () => {
    if (leaveTimer !== null) clearTimeout(leaveTimer);
    leaveTimer = null;
  };
  let waitForRestOn = (pointed: ErrorCellPointedAt) => {
    let { cell, at } = pointed;
    restTimer = {
      timer: setTimeout(
        () => {
          restTimer = null;
          stopLeaveTimer();
          cellRestedOn = cell;
          store.dispatch(pointerRestedOnError(pointed));
        },
        Math.max(
          lastPressMs + FIX_PRESS_SETTLE_MS - performance.now(),
          isLinkCard || cardElement !== null ? ERROR_CARD_REST_AFTER_CARD_MS : ERROR_CARD_REST_MS,
        ),
      ),
      cell,
      from: at,
    };
  };
  let putCardAway = (isShutTold: boolean = true) => {
    stopLeaveTimer();
    if (cellRestedOn === null) return;
    cellRestedOn = null;
    store.dispatch({
      kind: 'pointerRested',
      at: null,
    });
    if (isShutTold) onCardShut?.();
  };
  let isOverCardOrCell = ({ x, y }: PointInWindow) => {
    let [cardRect, cellRect] = [cardElement?.()?.getBoundingClientRect(), cardBounds?.()];
    return (
      cardRect !== undefined &&
      cellRect !== undefined &&
      x >= Math.min(cardRect.left, cellRect.left) &&
      x <= Math.max(cardRect.right, cellRect.right) &&
      y >= Math.min(cardRect.top, cellRect.top) &&
      y <= Math.max(cardRect.bottom, cellRect.bottom)
    );
  };
  let leaveSoon = (mouseAt: PointInWindow | null = null) => {
    if (cellRestedOn === null) return;
    if (mouseAt !== null && isOverCardOrCell(mouseAt)) stopLeaveTimer();
    leaveTimer ??= setTimeout(putCardAway, ERROR_CARD_LEAVE_MS);
  };
  let isOnCard = ({ x, y }: PointInWindow) => {
    let cardRect = cardElement?.()?.getBoundingClientRect();
    return (
      cardRect !== undefined &&
      x >= cardRect.left - CELL_POPUP_SIDE_OFFSETS.right &&
      x <= cardRect.right &&
      y >= cardRect.top - CELL_POPUP_SIDE_OFFSETS.under &&
      y <= cardRect.bottom + CELL_POPUP_SIDE_OFFSETS.under
    );
  };
  return {
    tell(pointed, mouseAt) {
      if (
        restTimer !== null &&
        restTimer.cell === pointed?.cell &&
        Math.hypot(pointed.at.x - restTimer.from.x, pointed.at.y - restTimer.from.y) <= MOUSE_STILL_SLOP
      )
        return false;
      stopRestTimer();
      if (cardElement !== null) {
        isMouseOnCard = mouseAt !== undefined && isOnCard(mouseAt);
        if (isMouseOnCard || pointed !== null) stopLeaveTimer();
        else leaveSoon(mouseAt);
        if (!isMouseOnCard && pointed !== null && pointed.cell !== cellRestedOn) waitForRestOn(pointed);
        return isMouseOnCard;
      }
      if (cellRestedOn === (pointed?.cell ?? null)) return false;
      let wasRestingOnCell = cellRestedOn !== null;
      let stillOnError = wasRestingOnCell && pointed?.cell.hasAttribute('data-looks-like-error') === true ? pointed : null;
      cellRestedOn = stillOnError?.cell ?? null;
      if (wasRestingOnCell)
        store.dispatch(pointerRestedOnError( stillOnError));
      if (stillOnError === null && pointed !== null) waitForRestOn(pointed);
      return false;
    },
    cardIs(card, onShut, cellBounds) {
      cardElement = card;
      onCardShut = onShut;
      cardBounds = cellBounds;
      if (card === null && (isMouseOnCard || leaveTimer !== null)) putCardAway();
      if (card === null) isMouseOnCard = false;
    },
    isAt(mouseAt) {
      if (cardElement === null) return;
      isMouseOnCard = mouseAt !== null && isOnCard(mouseAt);
      if (!isMouseOnCard) return leaveSoon(mouseAt);
      stopRestTimer();
      return stopLeaveTimer();
    },
    cardIsPutAway() {
      stopLeaveTimer();
      cellRestedOn = null;
    },
    mouseIsPressed() {
      stopRestTimer();
      putCardAway(false);
      lastPressMs = performance.now();
    },
    linkCardIs(isLinkCardShown) {
      isLinkCard = isLinkCardShown;
    },
    stop() {
      stopRestTimer();
      stopLeaveTimer();
    },
  };
}
export function useErrorCardHover(store: Pick<SheetController, 'dispatch'>, isLinkCardShown: boolean): ErrorCardHover {
  let hover = React.useMemo(() => createErrorCardHover(store), [store]);
  React.useEffect(() => hover.linkCardIs(isLinkCardShown), [hover, isLinkCardShown]);
  React.useEffect(() => hover.stop, [hover]);
  return hover;
}
export function useCardShownAfterDelay(key: string | null, by: CellExplained['by'] | null): boolean {
  let [shownKey, setShownKey] = React.useState<string | null>(null);
  React.useEffect(() => {
    if (key === null) return;
    let timer = setTimeout(() => setShownKey(key), ERROR_CARD_KEYBOARD_DELAY_MS);
    return () => {
      clearTimeout(timer);
      setShownKey(null);
    };
  }, [key]);
  return by === 'pointer' || shownKey === key;
}
export function askAgentToFixErrorOfCard(
  store: SheetController,
  askComposer: ReturnType<typeof trackCellsAddedToChat>,
  cardOf: string,
): boolean {
  let errorExplained = store.getView().errorExplained;
  if (errorExplained?.cellKey !== cardOf || store.isEventUnfinished()) return false;
  store.dispatch({
    kind: 'fixOfErrorAsked',
    cardOf,
  });
  if (store.getView().selectionByAddress?.range !== errorExplained.cells) return false;
  askAgentToFixSelection(askComposer, store);
  return true;
}
export function fixErrorOfCardHere(store: SheetController, cardOf: string): boolean {
  let errorExplained = store.getView().errorExplained;
  if (errorExplained?.cellKey !== cardOf || !errorExplained.canBeFixedHere) return false;
  return askFixInPlace(store, cardOf);
}
export function nextErrorCardSide(state: ErrorCardSide, of: string | null, side: SideOfExplainedCard | null): ErrorCardSide {
  if (of !== null && of === state.of) return state;
  let next = {
    of,
    side: side ?? state.side,
  };
  return next.of === state.of && next.side === state.side ? state : next;
}
export function nextErrorCardState(state: ErrorCardState, of: string | null, isByPointer: boolean, isFixInCard: boolean): ErrorCardState {
  if (of === null) return ERROR_CARD_START_STATE;
  if (of !== state.of)
    return {
      ...ERROR_CARD_START_STATE,
      of,
      isCard: isByPointer && isFixInCard,
    };
  if (state.hasMouseLeft)
    return isByPointer
      ? state
      : {
          ...state,
          hasMouseLeft: !1,
        };
  return !state.isCard && isByPointer && isFixInCard
    ? {
        ...state,
        isCard: !0,
      }
    : state;
}
/** Asks the agent about the error of a connected table's formula column on the card; returns whether it was asked. */
export function askToFixConnectedColumn(
  store: Pick<SheetController, 'getView' | 'isEventUnfinished'>,
  chat: Pick<ChatWithAgent, 'openAboutFormulaColumn'>,
  cardOf: string,
): boolean {
  let { errorExplained, hasUnsavedEdits, listedSheets } = store.getView();
  let formulaColumnNumber = errorExplained?.cellKey === cardOf ? errorExplained.formulaColumnNumber : null;
  if (errorExplained === null || formulaColumnNumber === null || hasUnsavedEdits || store.isEventUnfinished()) return false;
  void chat.openAboutFormulaColumn(connectedTableMessages.errorInFormulaColumn(), {
    formulaColumnNumber,
    error: errorExplained.error.code,
    sheetNumber: listedSheets.findIndex(({ isShown }) => isShown) + 1,
  });
  return true;
}

export const ERROR_CARD_REST_MS = 100;
export const ERROR_CARD_REST_AFTER_CARD_MS = 300;
export const ERROR_CARD_KEYBOARD_DELAY_MS = 300;
export const ERROR_CARD_LEAVE_MS = 300;
export const FIX_PRESS_SETTLE_MS = 500;
export const errorCellUnderMouse = ({ pointerType, buttons, target }: React.PointerEvent): Element | null =>
  pointerType === 'mouse' && buttons === 0 && target instanceof Element ? target.closest('[data-is-error]') : null;
export const pointerRestedOnError = (pointed: ErrorCellPointedAt | null): PageEvent => ({
  kind: 'pointerRested',
  at: pointed?.at ?? null,
  ...(pointed?.cellOfTable !== undefined && { cellOfTable: pointed.cellOfTable }),
});
export const askFixOfErrorCard = (
  store: SheetController,
  askComposer: ReturnType<typeof trackCellsAddedToChat>,
  cardOf: string,
  isFixedHere: boolean,
): boolean =>
  isFixedHere ? fixErrorOfCardHere(store, cardOf) : askAgentToFixErrorOfCard(store, askComposer, cardOf);
export const ERROR_CARD_START_STATE: ErrorCardState = {
  of: null,
  isCard: false,
  hasMouseLeft: false,
};
export const ERROR_CARD_SIDE_START: ErrorCardSide = {
  of: null,
  side: 'right',
};
export const errorCardAfterMouseLeft = ({ of }: ErrorCardState): ErrorCardState => ({
  of,
  isCard: false,
  hasMouseLeft: true,
});
export const ErrorCard = React.memo(function ({
  error,
  by,
  cellKey,
  canPersonEdit,
  isHeldBack,
  anchor,
  side,
  placeOfCell,
  isFixOffered,
  isFixedHere,
  canAttach,
  isBusy,
  mouse,
  onFixAsked,
  onLoadAsked,
  onConnectAsked,
  onPutAway,
  onWheelTurned,
}: ErrorCardProps) {
  let isShownNow = useCardShownAfterDelay(cellKey, by);
  let shownError: ErrorExplanation | null = useLastNonNull(error);
  let bottomInset = useBottomInset();
  let isOpen = error !== null && isShownNow && !isHeldBack;
  let isTouchSmall = useTouchBelowSm();
  let isFixShown = (isFixOffered || isFixedHere) && error?.code !== '#TIMEOUT!';
  let sheetToLoad = onLoadAsked !== null && shownError?.tell?.cause === 'tableIsYetToBeLoaded' ? shownError.tell.sheetId : null;
  let isConnectOffered = onConnectAsked !== null && shownError !== null && isImportFunctionError(shownError.tell);
  let dataOffer: DataOffer | null =
    sheetToLoad !== null
      ? {
          label: connectedTableMessages.loadData(),
          take: () => onLoadAsked?.(sheetToLoad),
        }
      : isConnectOffered
        ? {
            label: connectedTableMessages.connectData(),
            take: onConnectAsked!,
          }
        : null;
  let isFixInCard = !isTouchSmall && (isFixShown || dataOffer !== null);
  let [cardState, setCardState] = React.useState(ERROR_CARD_START_STATE);
  let nextCardState = nextErrorCardState(cardState, isOpen ? cellKey : null, by === 'pointer', isFixInCard);
  if (nextCardState !== cardState) setCardState(nextCardState);
  let cardOf = isOpen && nextCardState.isCard ? cellKey : null;
  let [sideState, setSideState] = React.useState(ERROR_CARD_SIDE_START);
  let nextSideState = nextErrorCardSide(
    sideState,
    cardOf === null ? null : `${cardOf} ${placeOfCell} ${bottomInset}`,
    isOpen ? side : null,
  );
  if (nextSideState !== sideState) setSideState(nextSideState);
  let side2 = nextSideState.side;
  let cardRef = React.useRef<HTMLDivElement | null>(null);
  let isCardShown = cardOf !== null;
  React.useEffect(() => {
    if (!isCardShown) return mouse.cardIs(null);
    return mouse.cardIs(
      () => cardRef.current,
      () => setCardState(errorCardAfterMouseLeft),
      () => anchor.getBoundingClientRect(),
    );
  }, [mouse, isCardShown, anchor]);
  let attachCard = React.useCallback(
    (element: HTMLDivElement | null) => {
      if (element === null) return;
      cardRef.current = element;
      element.parentElement?.style.setProperty('pointer-events', 'none');
      let onWheel = (event: WheelEvent) => {
        if (onWheelTurned(event)) event.preventDefault();
      };
      element.addEventListener('wheel', onWheel, {
        passive: false,
      });
      let onPointerMove = ({ pointerType, clientX, clientY }: PointerEvent) => {
        if (pointerType === 'mouse')
          mouse.isAt({
            x: clientX,
            y: clientY,
          });
      };
      let onPointerLeave = ({ pointerType }: PointerEvent) => {
        if (pointerType === 'mouse') mouse.isAt(null);
      };
      let ownerDocument = element.ownerDocument;
      ownerDocument.addEventListener('pointermove', onPointerMove, true);
      ownerDocument.documentElement.addEventListener('pointerleave', onPointerLeave);
      return () => {
        cardRef.current = null;
        element.removeEventListener('wheel', onWheel);
        ownerDocument.removeEventListener('pointermove', onPointerMove, true);
        ownerDocument.documentElement.removeEventListener('pointerleave', onPointerLeave);
      };
    },
    [onWheelTurned, mouse],
  );
  let errorWords =
    shownError === null
      ? ''
      : <span aria-hidden>{errorExplanationWords(shownError, canPersonEdit, isCardShown && dataOffer !== null)}</span>;
  let placement: CardPlacement = {
    anchor,
    side: side2 === 'right' ? 'right' : 'bottom',
    align: 'start',
    sideOffset: CELL_POPUP_SIDE_OFFSETS[side2],
    collisionPadding: popupCollisionPadding(bottomInset),
  };
  let canFix = (canAttach || isFixedHere) && isFixShown;
  let isAsking = isBusy && !isFixedHere && isFixShown;
  return <><Tooltip {...placement} content={errorWords} open={isOpen && isTouchSmall} multiline className="max-w-[320px]" /><Popover.Root open={isOpen && !isTouchSmall}><Layers.Card mode="beside" {...placement} ref={attachCard} data-error-card collisionAvoidance={{
            fallbackAxisSide: 'none',
          }} padding="md" aria-label={sheetMessages.errorInThisCell()} aria-hidden={!isCardShown} className="pointer-events-none flex max-w-[320px] min-w-[240px] flex-col items-start gap-2">{errorWords}{cardOf !== null &&
              dataOffer !== null &&
              (<Button variant="secondary" size="sm" className="pointer-events-auto" tabIndex={-1} onMouseDown={preventMouseDownDefault} onClick={() => {
                  mouse.cardIsPutAway();
                  onPutAway(cardOf);
                  dataOffer.take();
                }}>{dataOffer.label}</Button>)}{cardOf !== null &&
              dataOffer === null &&
              (<Button variant="secondary" size="sm" aria-disabled={!canFix || isAsking} aria-busy={isAsking || undefined} className={`pointer-events-auto ${canFix || isAsking ? '' : 'opacity-disabled'}`} tabIndex={-1} onMouseDown={preventMouseDownDefault} onClick={() => {
                  if (!canFix || !onFixAsked(cardOf, isFixedHere)) return;
                  mouse.cardIsPutAway();
                  onPutAway(cardOf);
                }}><SpinnerOverChildren isSpinner={isAsking}>{isFixedHere ? sheetMessages.fixWithAgent() : sheetMessages.askAgentToFix()}</SpinnerOverChildren></Button>)}</Layers.Card></Popover.Root></>;
});
