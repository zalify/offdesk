import { Popover } from '../../kit/popover.tsx';
import { isComposingKey } from '@openartifactsai/ui/keys';
import { usePreloadWorkingMark } from '../../kit/agent-mark.tsx';
import { Button } from '../../kit/button.tsx';
import * as React from 'react';
import { useLayerFocusContext, Layers } from '../../ui/repeated-key-guards.tsx';
import { IS_APPLE_PLATFORM, preventMouseDownDefault } from '../../ui/dom-events.ts';
import { isEntryUntouched } from '../reference-pointing.ts';
import { askAgentToFixSelection, SpinnerOverChildren } from '../../agent/ask-agent-menu.tsx';
import { sheetMessages } from '../../i18n/sheet-messages.ts';
import { writingFormulasLabel, keepFixesLabel, errorCountLabel } from '../../i18n/grid-action-labels.ts';
import { escapeKeyHint } from '../../messages/formula-writing.ts';
import { listRowSize, useLastNonNull } from '../../ui/list-under-cell.tsx';
import { OfferRow, OfferWand, RowsThatFold } from '../from-words/offer-list.tsx';
import { doesKeyStepBackIntoCells } from '../../state/escape.ts';
import { useBottomInset, popupCollisionPadding } from '../../shell/bottom-insets.ts';
import { LiveAnnouncer } from '../../ui/live-announcer.tsx';
import { agentWritingFixesText, agentWroteFixesText } from '../../i18n/formula-fix-labels.ts';
import { CELL_POPUP_SIDE_OFFSETS } from '../../ui/popup-placement.ts';
import { DangerWarningIcon } from '../../ui/warning-icon.tsx';
import type { PopoverPopupProps, PopoverRootProps } from '../../kit/popover.tsx';
import type { PageMode } from '../../state/transitions.ts';
import type { SheetController } from '../../state/controller.ts';
import type { ChatWithAgent } from '../../agent/chat-with-agent.ts';
import type { SheetId } from '@openartifactsai/sheets-core';
import type { WhereFixesShow } from '../../i18n/formula-fix-labels.ts';
import type { OfferListRow } from '../from-words/offer-list.tsx';
import type { FixesBarStage } from './fixes-on-cells.ts';
import type { PressForFixesTracker } from './press-for-fixes.ts';
import { likelyHasKeyboard } from '../../kit/platform.ts';
/** What of the store asks the agent, in the chat, to fix the errors of the selection. */
export type StoreToAskFixes = Pick<SheetController, 'getView' | 'dispatch' | 'isEventUnfinished' | 'errorCountInSelection' | 'errorsToTellOfSelection'>;
/** The stage the notice of errors shows: fixes offered, asked for, or waiting to be kept. */
export type ErrorsNoticeStage = Exclude<FixesBarStage['stage'], 'undecided'>;
/** The stages in which the notice lists the fixes as rows to choose. */
export type FixesUnderWay = Extract<ErrorsNoticeStage, 'asked' | 'waiting'>;
/** What the person does with the fixes: asks for them, keeps them, or ends them. */
export type FixesAct = 'asked' | 'kept' | 'ended';
/** Whether the notice told of errors yet: not yet, now, or already. */
export type ErrorsAnnounceStage = 'notYet' | 'now' | 'already';
/** A key event's modifier keys, from the page or from the browser. */
type KeyWithModifiers = Pick<KeyboardEvent, 'altKey' | 'ctrlKey' | 'metaKey'>;
/** Where the errors known of are kept from one visit to the next. */
type GetStorage = () => Pick<Storage, 'getItem' | 'setItem'>;
/** What decides whether focus goes to the rows of fixes. */
export interface FixesFocusState {
  stage: ErrorsNoticeStage;
  isPressFresh: boolean;
  isFocusWithin: boolean;
  wouldFetchKeyboard: boolean;
}
export function readErrorsKnownOf(getStorage: GetStorage): Record<string, number> {
  let storedText = getStorage().getItem('sheets-errors-known-of') ?? '{}';
  let knownOf: unknown = null;
  try {
    knownOf = JSON.parse(storedText);
  } catch {}
  if (typeof knownOf !== 'object' || knownOf === null) return {};
  return Object.fromEntries(Object.entries(knownOf).filter((entry): entry is [string, number] => typeof entry[1] === 'number'));
}
export function noteErrorsKnownOf(sheetId: SheetId, count: number, getStorage: GetStorage = errorsKnownOfStorage): void {
  try {
    getStorage().setItem(
      'sheets-errors-known-of',
      JSON.stringify({
        ...readErrorsKnownOf(getStorage),
        [sheetId]: count,
      }),
    );
  } catch {}
}
export function areMoreErrorsThanKnown(sheetId: SheetId, count: number, getStorage: GetStorage = errorsKnownOfStorage): boolean {
  try {
    let knownCount = readErrorsKnownOf(getStorage)[sheetId] ?? 0;
    if (count < knownCount) noteErrorsKnownOf(sheetId, count, getStorage);
    return count > knownCount;
  } catch {
    return count > 0;
  }
}
export function trackErrorsOfferSighting(
  seenWithCount: number | null,
  countOffered: number | null,
  isInView: boolean,
  isShown: boolean,
): { seenWithCount: number | null; hasLeftView: boolean } {
  let isSeen = (isInView && isShown) || seenWithCount === countOffered;
  return {
    seenWithCount: isSeen ? countOffered : null,
    hasLeftView: isSeen && !isInView,
  };
}
export function scheduleErrorsOfferAnnounce(count: number | null, announce: () => void): (() => void) | undefined {
  if (count === null) return;
  let timer = setTimeout(announce, 6000);
  return () => clearTimeout(timer);
}
export function partStepOfTabInEntry(
  event: KeyWithModifiers & Pick<KeyboardEvent, 'key' | 'repeat' | 'shiftKey'>,
  mode: PageMode,
  cameInByPartTab: boolean,
  isApple = IS_APPLE_PLATFORM,
): 'partBefore' | 'nextPart' | null {
  if (event.key !== 'Tab' || hasShortcutModifier(event, isApple) || event.repeat) return null;
  if (!cameInByPartTab || !isEntryUntouched(mode)) return null;
  return event.shiftKey ? 'partBefore' : 'nextPart';
}
export async function askAgentToFixOfferedErrors(
  store: StoreToAskFixes,
  chat: Pick<ChatWithAgent, 'openWithWhatWasPressed'>,
  when: 'atOpening' | 'afterEdit',
): Promise<boolean> {
  let isAtOpening = when === 'atOpening';
  let view = store.getView();
  let offer = isAtOpening ? view.errorsAtOpening : view.errorsOffered;
  if (offer === null || store.isEventUnfinished()) return false;
  store.dispatch({
    kind: isAtOpening ? 'fixOfErrorsAtOpeningAsked' : 'fixOfErrorsAsked',
  });
  if (store.getView().selectionByAddress?.range !== offer.cells) return false;
  let wasAsked = await askAgentToFixSelection(chat, store);
  if (wasAsked)
    store.dispatch(
      view.errorsAtOpening !== null && isAtOpening
        ? {
            kind: 'errorsAtOpeningPutAway',
            sheetId: view.errorsAtOpening.sheetId,
          }
        : {
            kind: 'errorsOfferPutAway',
          },
    );
  return wasAsked;
}
export function focusPlaceForFixes(focusState: FixesFocusState, hasKeyboard: boolean = likelyHasKeyboard()): WhereFixesShow {
  if (!hasKeyboard) return 'nowhere';
  if (shouldFocusFixChoices(focusState)) return 'inRows';
  return focusState.wouldFetchKeyboard ? 'outsideFrame' : 'elsewhere';
}
export function fixChoiceRowsOf(
  stage: FixesUnderWay,
  count: number,
  hasRowFocus: boolean,
  onActedOn: (act: Exclude<FixesAct, 'asked'>) => void,
): [OfferListRow, OfferListRow] {
  let discardWords = count === 1 ? sheetMessages.discardFix() : sheetMessages.discardAllFixes();
  if (stage === 'asked')
    return [
      {
        words: writingFormulasLabel(count),
        isShimmering: true,
        isStopAtEnd: true,
        isKeyOfStopUnheard: !hasRowFocus,
        onChosen: () => onActedOn('ended'),
      },
      {
        words: discardWords,
        onChosen: null,
      },
    ];
  return [
    {
      words: keepFixesLabel(count),
      isKeyOfStopUnheard: !hasRowFocus,
      onChosen: () => onActedOn('kept'),
    },
    {
      words: discardWords,
      hint: hasRowFocus ? escapeKeyHint() : '',
      onChosen: () => onActedOn('ended'),
    },
  ];
}
interface FixChoicesProps {
  stage: FixesUnderWay;
  count: number;
  ids: [string, string];
  rowWithFocus: 1 | 2 | null;
  onActedOn: (act: Exclude<FixesAct, 'asked'>) => void;
}
export function FixChoices({
  stage,
  count,
  ids: [keepRowId, endRowId],
  rowWithFocus,
  onActedOn,
}: FixChoicesProps) {
  let [firstRow, secondRow] = fixChoiceRowsOf(stage, count, rowWithFocus !== null, onActedOn);
  let isAsked = stage === 'asked';
  return <div role="listbox" aria-label={sheetMessages.fixErrors()} data-size={listRowSize()}><OfferRow row={firstRow} id={keepRowId} placeInList={1} rowsInList={isAsked ? 1 : 2} isHighlighted={rowWithFocus === 1} isListNew={false}>{stage === 'asked' &&
          <OfferWand kind="asked" />}</OfferRow><RowsThatFold isFolded={isAsked} doesEase><OfferRow row={secondRow} id={endRowId} placeInList={2} isHighlighted={rowWithFocus === 2} isListNew={false} /></RowsThatFold></div>;
}

export function isFocusInOrOnBody(popup: HTMLElement | null, hasFocus: boolean): boolean {
  if (popup === null || !hasFocus) return !1;
  let { activeElement, body } = popup.ownerDocument;
  return activeElement === body || popup.contains(activeElement);
}
export const RECORDS_DEFAULT_COLUMN_WIDTH = 120;
export const isFilteredOrSortedRecord = ({ isFiltered, sorted }: { isFiltered: boolean; sorted: unknown }): boolean =>
  isFiltered || sorted !== null;
export const errorsKnownOfStorage = () => localStorage;
export const nextErrorsOfferAnnounceStage = (announceStage: ErrorsAnnounceStage, isOffered: boolean, isShown: boolean): ErrorsAnnounceStage => {
  if (!isOffered) return 'notYet';
  return announceStage === 'now' && !isShown ? 'already' : announceStage;
};
export const ERRORS_NOTICE_TAB_STOP_ATTRIBUTE = 'data-tab-stop-of-errors-notice';
export const didFocusLeaveByTab = (
  relatedTarget: (EventTarget & Partial<Pick<Element, 'hasAttribute'>>) | null,
  lastKeyEvent: KeyboardEvent | null,
  isPointerDown: boolean,
): boolean =>
  !isPointerDown &&
  ((relatedTarget?.hasAttribute?.(ERRORS_NOTICE_TAB_STOP_ATTRIBUTE) === true && lastKeyEvent === null) ||
    (lastKeyEvent?.key === 'Tab' && !lastKeyEvent.defaultPrevented && lastKeyEvent.target === relatedTarget));
export const hasShortcutModifier = (event: KeyWithModifiers, isApple = IS_APPLE_PLATFORM): boolean =>
  (event.altKey && !isApple) || event.ctrlKey || event.metaKey;
export const isTrustedPlainTab = (
  event: KeyWithModifiers & Pick<KeyboardEvent, 'key' | 'isTrusted' | 'isComposing' | 'keyCode'>,
  hasWindowCaretReturned: boolean,
  isApple = IS_APPLE_PLATFORM,
): boolean =>
  event.key === 'Tab' && hasWindowCaretReturned && event.isTrusted && !isComposingKey(event) && !hasShortcutModifier(event, isApple);
export const doesKeyStepBackIntoCellsButF6 = (key: string): boolean => doesKeyStepBackIntoCells(key) && key !== 'F6';
export const isPlainTabWhileNavigating = (
  event: KeyWithModifiers & Pick<KeyboardEvent, 'key'>,
  mode: PageMode,
  isPointerDown: boolean,
  isApple = IS_APPLE_PLATFORM,
): boolean => event.key === 'Tab' && !hasShortcutModifier(event, isApple) && mode.kind === 'navigating' && !isPointerDown;
export const ERRORS_NOTICE_TAB_STOP_PROPS = {
  type: 'button' as const,
  tabIndex: 0,
  'aria-hidden': true,
  [ERRORS_NOTICE_TAB_STOP_ATTRIBUTE]: '',
  className: 'sr-only',
};
export const ERRORS_NOTICE_PLACE_ATTRIBUTE = 'data-place-of-errors-notice';
export const ERRORS_OFFERED_ATTRIBUTE = 'data-errors-offered';
export const UNDECIDED_FIXES_OFFER_DELAY_MS = 1000;
export const ERRORS_OFFER_BUTTON_LABELS = {
  chat: sheetMessages.askAgentToFix,
  offered: sheetMessages.fixErrors,
};
export const ERRORS_OFFER_OPTION_SELECTOR = '[role=option]:not([aria-disabled])';
export const shouldFocusFixChoices = (focusState: FixesFocusState): boolean =>
  (focusState.stage === 'asked' || focusState.stage === 'waiting') &&
  !focusState.wouldFetchKeyboard &&
  (focusState.isFocusWithin || focusState.isPressFresh);
export const cancelEscapeDismissal: NonNullable<PopoverRootProps['onOpenChange']> = (open, details) => {
  if (details.reason !== 'escape-key') return;
  details.cancel();
  if (details.event.currentTarget instanceof Document) details.allowPropagation();
};

export const ErrorsNotice = React.memo(function ({
  count,
  countOffered,
  isHeldBack,
  areItsCellsInView,
  canAttach,
  isBusy,
  isChatToBeHad,
  anchor,
  stageOfFixes,
  countOfFixes,
  pressForFixes,
  onFixesActedOn,
  onFixAsked,
  onPutAway,
  onWheelTurned,
  onKeyPressed,
  onGoneWithFocus,
}: ErrorsOfferNoticeProps) {
  let lastCount: number | null = useLastNonNull(count),
    [lastSettledStage, setLastSettledStage] = React.useState<'offered' | null>(null);
  if ((stageOfFixes === 'offered' || stageOfFixes === null) && stageOfFixes !== lastSettledStage) setLastSettledStage(stageOfFixes);
  let stage: ErrorsNoticeStage | null = stageOfFixes === 'undecided' ? lastSettledStage : stageOfFixes,
    [isUndecidedLongEnough, setIsUndecidedLongEnough] = React.useState(!1);
  React.useEffect(() => {
    if (stageOfFixes !== 'undecided' || !isChatToBeHad) return;
    let timer = setTimeout(() => setIsUndecidedLongEnough(!0), UNDECIDED_FIXES_OFFER_DELAY_MS);
    return () => {
      (clearTimeout(timer), setIsUndecidedLongEnough(!1));
    };
  }, [stageOfFixes, isChatToBeHad]);
  let areFixesUnderWay = stage === 'asked' || stage === 'waiting',
    [highlightedRow, setHighlightedRow] = React.useState<1 | 2 | null>(null);
  if (!areFixesUnderWay && highlightedRow !== null) setHighlightedRow(null);
  let { wouldFocusFetchKeyboard } = useLayerFocusContext(),
    [fixesAnnouncement, setFixesAnnouncement] = React.useState<{ stage: FixesUnderWay; are: WhereFixesShow } | null>(null);
  if (!areFixesUnderWay && fixesAnnouncement !== null) setFixesAnnouncement(null);
  let hasFocusRef = React.useRef(!1),
    [frozenFixCount, setFrozenFixCount] = React.useState<number | null>(null),
    waitingFixCount = stage === 'waiting' ? (frozenFixCount ?? countOfFixes) : null;
  if (waitingFixCount !== frozenFixCount) setFrozenFixCount(waitingFixCount);
  let labelId = React.useId(),
    [keepRowId, endRowId] = [`${labelId}-first`, `${labelId}-second`],
    safeAreaInsets = useBottomInset(),
    [isOpen, setIsOpen] = React.useState(!1),
    mayOpen = count !== null && !isHeldBack && !(stageOfFixes === 'undecided' && !isOpen && !isUndecidedLongEnough),
    [seenWithCount, setSeenWithCount] = React.useState<number | null>(null),
    { seenWithCount: nextSeenWithCount, hasLeftView } = trackErrorsOfferSighting(
      seenWithCount,
      countOffered,
      areItsCellsInView || areFixesUnderWay,
      mayOpen && (isOpen || canAttach),
    );
  if (nextSeenWithCount !== seenWithCount) setSeenWithCount(nextSeenWithCount);
  let isShown = mayOpen && !hasLeftView && (isOpen || canAttach);
  if (isShown !== isOpen) setIsOpen(isShown);
  usePreloadWorkingMark(isShown && stage === 'offered');
  const shownStage: ErrorsNoticeStage | 'chat' | null = useLastNonNull(isShown ? (stage ?? 'chat') : null),
    isChoiceListShown = shownStage === 'asked' || shownStage === 'waiting',
    shownFixCount: number = useLastNonNull(areFixesUnderWay ? countOfFixes : null) ?? countOfFixes,
    [announceStage, setAnnounceStage] = React.useState<ErrorsAnnounceStage>('notYet'),
    nextAnnounceStage = nextErrorsOfferAnnounceStage(announceStage, countOffered !== null, isShown);
  if (nextAnnounceStage !== announceStage) setAnnounceStage(nextAnnounceStage);
  let canAct = stage !== null || canAttach,
    isAsking = isBusy && stage === null,
    countToAnnounce = isShown && canAct && !areFixesUnderWay && nextAnnounceStage === 'notYet' ? count : null;
  React.useEffect(
    () => scheduleErrorsOfferAnnounce(countToAnnounce, () => setAnnounceStage((stageBefore) => (stageBefore === 'notYet' ? 'now' : stageBefore))),
    [countToAnnounce],
  );
  let [toldCount, setToldCount] = React.useState<number | null>(null),
    countToTell = countOffered === null || areFixesUnderWay ? null : (count ?? toldCount);
  if (countToTell !== toldCount) setToldCount(countToTell);
  let isAskingRef = React.useRef(!1),
    popupRef = React.useRef<HTMLDivElement | null>(null),
    [isPopupMounted, setIsPopupMounted] = React.useState(!1),
    [tabStopBeforeRef, tabStopAfterRef] = [React.useRef<HTMLButtonElement>(null), React.useRef<HTMLButtonElement>(null)],
    focusableRows = React.useCallback(
      () => [...(popupRef.current?.querySelectorAll<HTMLElement>(`${ERRORS_OFFER_OPTION_SELECTOR}, button:not([role=option])`) ?? [])],
      [],
    ),
    focusRowAt = React.useCallback(
      (index: number) =>
        focusableRows().at(index)?.focus({
          preventScroll: !0,
        }),
      [focusableRows],
    ),
    onTabStopFocus = ({ relatedTarget }: React.FocusEvent, index: number) => {
      if ((relatedTarget instanceof Node && popupRef.current?.contains(relatedTarget)) !== !0) focusRowAt(index);
    },
    goneWithFocus = React.useEffectEvent(onGoneWithFocus);
  React.useLayoutEffect(() => {
    let popup = popupRef.current;
    if (!isShown && popup !== null && popup.contains(popup.ownerDocument.activeElement)) goneWithFocus();
  }, [isShown]);
  let wereFixesUnderWayRef = React.useRef(!1);
  (React.useLayoutEffect(() => {
    let wereUnderWay = wereFixesUnderWayRef.current;
    if (((wereFixesUnderWayRef.current = areFixesUnderWay), !wereUnderWay || areFixesUnderWay)) return;
    pressForFixes.forget();
    let hadFocus = isFocusInOrOnBody(popupRef.current, hasFocusRef.current);
    if (((hasFocusRef.current = !1), hadFocus && !wouldFocusFetchKeyboard())) goneWithFocus();
  }, [areFixesUnderWay, pressForFixes, wouldFocusFetchKeyboard]),
    React.useLayoutEffect(() => {
      if (!isPopupMounted || !isShown || (stage !== 'asked' && stage !== 'waiting')) return;
      let focusState: FixesFocusState = {
        stage,
        isPressFresh: pressForFixes.isFresh(),
        isFocusWithin: isFocusInOrOnBody(popupRef.current, hasFocusRef.current),
        wouldFetchKeyboard: wouldFocusFetchKeyboard(),
      };
      if (
        (pressForFixes.forget(),
        setFixesAnnouncement((previous) =>
          previous?.stage === stage
            ? previous
            : {
                stage,
                are: focusPlaceForFixes(focusState),
              },
        ),
        shouldFocusFixChoices(focusState))
      )
        focusRowAt(0);
    }, [stage, isPopupMounted, isShown, focusRowAt, pressForFixes, wouldFocusFetchKeyboard]));
  let attachPopup = React.useCallback(
      (popup: HTMLDivElement | null) => {
        if (((popupRef.current = popup), popup === null)) return;
        popup.parentElement?.style.setProperty('pointer-events', 'none');
        let onWheel = (event: WheelEvent) => {
          if (onWheelTurned(event)) event.preventDefault();
        };
        return (
          popup.addEventListener('wheel', onWheel, {
            passive: !1,
          }),
          setIsPopupMounted(!0),
          () => {
            (popup.removeEventListener('wheel', onWheel), setIsPopupMounted(!1));
          }
        );
      },
      [onWheelTurned],
    ),
    popover = <Popover.Root open={isShown} onOpenChange={cancelEscapeDismissal}><LiveAnnouncer words={areFixesUnderWay
            ? fixesAnnouncement?.stage === stage &&
              (stage === 'asked'
                ? agentWritingFixesText(fixesAnnouncement.are)
                : agentWroteFixesText(waitingFixCount ?? countOfFixes, fixesAnnouncement.are))
            : countToTell !== null && errorCountLabel(countToTell)} /><LiveAnnouncer words={nextAnnounceStage === 'now' && !areFixesUnderWay && ERRORS_OFFER_BUTTON_LABELS[stage === 'offered' ? 'offered' : 'chat']()} /><Layers.Card mode="beside" ref={attachPopup} anchor={anchor} side="bottom" align="start" sideOffset={CELL_POPUP_SIDE_OFFSETS.under} collisionPadding={popupCollisionPadding(safeAreaInsets)} collisionAvoidance={{
            side: 'none',
            fallbackAxisSide: 'none',
          }} padding={isChoiceListShown ? 'xs' : 'none'} role="group" aria-label={sheetMessages.errorsOnThisSheet()} data-errors-offered={areFixesUnderWay ? 'underWay' : ''} className={isChoiceListShown
            ? 'pointer-events-auto flex w-[304px] flex-col'
            : 'pointer-events-none flex h-9 items-center gap-1 ps-2.5 pe-1 whitespace-nowrap'} onMouseDown={isChoiceListShown ? preventMouseDownDefault : void 0} onFocus={({ target }) => {
            (setAnnounceStage('already'),
              setHighlightedRow(target.id === keepRowId ? 1 : target.id === endRowId ? 2 : null),
              (hasFocusRef.current = !0));
          }} onBlur={({ relatedTarget }) => {
            if ((setHighlightedRow(null), relatedTarget !== null)) hasFocusRef.current = !1;
          }} onKeyDown={(event) => {
            if (event.ctrlKey || event.metaKey || (event.altKey && event.key !== 'Tab')) return onKeyPressed(event);
            if ((event.key === 'Enter' || event.key === ' ') && event.repeat) return event.preventDefault();
            if (event.key === 'Escape' && areFixesUnderWay)
              return (event.preventDefault(), event.repeat ? void 0 : onFixesActedOn('ended'));
            let rows = focusableRows(),
              matchIndex = rows.findIndex((row) => row === event.target),
              [nextKey, previousKey] = areFixesUnderWay ? ['ArrowDown', 'ArrowUp'] : ['ArrowRight', 'ArrowLeft'],
              step = event.key === nextKey || (event.key === 'Tab' && !event.shiftKey) ? 1 : event.key === previousKey || event.key === 'Tab' ? -1 : 0,
              target = step === 0 ? void 0 : rows[matchIndex + step],
              tabStop = (step === 1 ? tabStopAfterRef : tabStopBeforeRef).current;
            if (target === void 0 && event.key === 'Tab' && tabStop !== null && !event.defaultPrevented)
              return tabStop.focus({
                preventScroll: !0,
              });
            if (target === void 0) return step !== 0 ? void 0 : onKeyPressed(event);
            return (
              event.preventDefault(),
              target.focus({
                preventScroll: !0,
              })
            );
          }}>{isChoiceListShown
            ? <FixChoices stage={shownStage} count={shownFixCount} ids={[keepRowId, endRowId]} rowWithFocus={highlightedRow} onActedOn={onFixesActedOn} />
            : (<><DangerWarningIcon /><span id={labelId} className="ps-0.5 pe-1.5">{lastCount === null ? '' : errorCountLabel(lastCount)}</span><Button variant="secondary" size="sm" aria-disabled={!canAct || isAsking} aria-busy={isAsking || void 0} aria-describedby={labelId} className={`pointer-events-auto ${canAct || isAsking ? '' : 'opacity-disabled'}`} tabIndex={-1} onMouseDown={preventMouseDownDefault} onClick={() => {
                      if (stage === 'offered') return onFixesActedOn('asked');
                      if (!canAttach || isAskingRef.current) return;
                      ((isAskingRef.current = !0),
                        onFixAsked().finally(() => {
                          isAskingRef.current = !1;
                        }));
                      return;
                    }}><SpinnerOverChildren isSpinner={isAsking}>{ERRORS_OFFER_BUTTON_LABELS[shownStage === 'offered' ? 'offered' : 'chat']()}</SpinnerOverChildren></Button><Button variant="ghost" size="sm" iconOnly={!0} icon="X" tooltip={!1} tabIndex={-1} aria-label={sheetMessages.dismissErrorsOffer()} className="pointer-events-auto text-secondary" onMouseDown={preventMouseDownDefault} onClick={onPutAway} /></>)}</Layers.Card></Popover.Root>;
  return <span className="contents" {...{
      [ERRORS_NOTICE_PLACE_ATTRIBUTE]: '',
    }}>{isShown &&
        <button {...ERRORS_NOTICE_TAB_STOP_PROPS} ref={tabStopBeforeRef} onFocus={(event) => onTabStopFocus(event, 0)} onKeyUp={() => focusRowAt(0)} />}{popover}{isShown &&
        <button {...ERRORS_NOTICE_TAB_STOP_PROPS} ref={tabStopAfterRef} onFocus={(event) => onTabStopFocus(event, -1)} onKeyUp={() => focusRowAt(-1)} />}</span>;
});
interface ErrorsOfferNoticeProps {
  count: number | null;
  countOffered: number | null;
  isHeldBack: boolean;
  areItsCellsInView: boolean;
  canAttach: boolean;
  isBusy: boolean;
  isChatToBeHad: boolean;
  anchor: PopoverPopupProps['anchor'];
  stageOfFixes: FixesBarStage['stage'] | null;
  countOfFixes: number;
  pressForFixes: PressForFixesTracker;
  onFixesActedOn: (act: FixesAct) => void;
  onFixAsked: () => Promise<boolean>;
  onPutAway: () => void;
  onWheelTurned: (event: WheelEvent) => boolean;
  onKeyPressed: (event: React.KeyboardEvent) => void;
  onGoneWithFocus: () => void;
}
