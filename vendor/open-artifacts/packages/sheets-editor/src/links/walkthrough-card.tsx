import * as React from 'react';
import { guideEventsCounter, cellsSaidLabel, guideStepSaid } from '../selection/move-lines.ts';
import { makeTypedEcho } from '../ui/side-pane/named-ranges-pane.tsx';
import { notePopupPlaceBefore } from '../ui/overscroll-bounce.ts';
import { Avatar } from '../kit/avatar.tsx';
import { Button } from '../kit/button.tsx';
import { Popover } from '../kit/popover.tsx';
import { useRovingToolbar } from '../kit/roving-toolbar.ts';
import { BarSurface } from '../format/conditional/ask-agent-about-rule.tsx';
import { translateMessage } from '../i18n/messages.ts';
import { getHeaderWindowHeight } from '../shell/header-window.ts';
import { LiveAnnouncer } from '../ui/live-announcer.tsx';
import { useLastNonNull, useTopLayerClose } from '../ui/list-under-cell.tsx';
import { useFocusRescue } from '../ui/focus-rescue.ts';
import { isRepeatedEnterOrSpace, Layers } from '../ui/repeated-key-guards.tsx';
import { scrollByKeyInDialog } from '../clipboard/hidden-text-paste-dialog.tsx';
import { popupCollisionPadding, useBarsInsetAtFoot, useBottomInset } from '../shell/bottom-insets.ts';
import type { GuideFromStream, GuideStop } from '../shell/sheet-links.ts';
import type { SheetController } from '../state/controller.ts';
import type { TypedEchoWords } from '../ui/side-pane/named-ranges-pane.tsx';
import { goToPlace } from './sheet-link-sync.ts';
import { walkthroughControlLabels } from './walkthrough-card-values.ts';

type StoreOfWalkthrough = Pick<SheetController, 'getView' | 'dispatch'>;

/** A walkthrough on show: its stops, the one at, whether the artifact asked for it, and whether the person has yet to be taken to its cells. */
export interface WalkOfGuide {
  stops: GuideStop[];
  isFromArtifact: boolean;
  at: number;
  isUnseen: boolean;
}
/** What the page says when a walkthrough comes, and how many times it has said so. */
export interface WalkthroughSaid {
  words: string;
  times: number;
}
/** Where the guide comes from, and whether the person is busy in the page so its cells are not lit at once. */
export interface WalkthroughSource {
  from: GuideFromStream;
  isPersonAtWorkInPage: () => boolean;
}
/** Notes how far the person went in a walkthrough. The editor keeps no such count: the page hands a function that does nothing. */
export type GuideEventNote = (event: string, from?: string) => void;
/** The walkthrough on show and how to move through it, shared by its card and its controls. */
export interface WalkthroughOnShow {
  onShow: WalkOfGuide | null;
  said: WalkthroughSaid;
  /** The id of the card's words, which describe the controls. */
  idOfWords: string;
  /** Goes to a stop; whether it could. */
  goTo: (at: number, isKeyboardMoved?: boolean) => boolean;
  shut: (isKeyboardMoved?: boolean) => void;
  /** Tells whether the keys are in the walkthrough's controls now. */
  noteKeyboardInGuide: (isKeyboardIn: boolean) => void;
}
/** What the page does for the walkthrough card: where the caret goes, and the keys the card does not use. */
export interface GuideWayToCells {
  giveCaretOn: () => void;
  noteKeyboardInGuide: (isKeyboardIn: boolean) => void;
  onKeyDown: (keyEvent: React.KeyboardEvent<HTMLElement>) => void;
  giveCaretBack: () => void;
  shut: (isKeyboardMoved?: boolean) => void;
}
/** A box to hang the card from. */
export interface GuideAnchor {
  getBoundingClientRect: () => DOMRect;
}
export interface WayToCellsButtonProps {
  goToCells: (isKeyboardMoved: boolean) => void;
  giveCaretOn: () => void;
  noteKeyboardInGuide: (isKeyboardIn: boolean) => void;
}
/** Whether the walkthrough card is out of sight: short of room, and over the field where the person types. */
export interface GuideSightAsked {
  isShortOfRoom: boolean;
  isEntryOpen: boolean;
  onShow: WalkOfGuide | null;
  /** The walkthrough on show when the formula row was last used to type in. */
  asFormulaRowWasLastUsed: WalkOfGuide | null;
}
export interface WalkthroughCardProps extends Pick<WalkthroughOnShow, 'onShow' | 'said' | 'idOfWords' | 'goTo'> {
  areCellsLit: boolean;
  wayToCells: GuideWayToCells;
  anchor: GuideAnchor;
  isAtEnd: boolean;
  isShortOfRoom: boolean;
  isOutOfSight: boolean;
  /** How high the walkthrough's controls stand over the bars at the foot of the page, if they do. */
  heightOfControlsOverBars: number;
}
export interface WalkthroughNoteProps extends Pick<WalkthroughOnShow, 'idOfWords' | 'goTo' | 'shut' | 'noteKeyboardInGuide'> {
  /** Hands over the controls' element, for the page to measure and to move the keys to. */
  noteElement: (element: HTMLElement | null) => void;
  onShow: WalkOfGuide;
  areCellsLit: boolean;
  /** Whether the controls stand where the toolbar would be. */
  standsInPlaceOfTools: boolean;
  onKeyDown: (event: React.KeyboardEvent<HTMLElement>) => void;
  /** Called when the pointer and the keys have both left the controls. */
  onLeftAlone: () => void;
  giveCaretBack: () => void;
}

export function clearCellsLinkedTo(store: StoreOfWalkthrough) {
  let shown = store.getView().listedSheets.find(({ isShown }) => isShown);
  if (shown !== undefined)
    store.dispatch({
      kind: 'cellsLinkedTo',
      place: {
        sheetId: shown.sheetId,
        ranges: [],
      },
    });
}

export function WayToCellsButton({ goToCells, giveCaretOn, noteKeyboardInGuide }: WayToCellsButtonProps) {
  return <div className="col-span-full flex shrink-0 justify-end group-data-button-beside/card:col-auto group-data-button-beside/card:-my-1 group-data-button-beside/card:pointer-coarse:-my-2.5"><Button variant="secondary" size="sm" tabIndex={-1} className="pointer-coarse:min-h-10" onMouseDown={(mouseEvent) => mouseEvent.preventDefault()} onFocus={({ relatedTarget }) => {
        if (!isInGuideControls(relatedTarget)) noteKeyboardInGuide(!0);
      }} onBlur={({ relatedTarget }) => {
        if (!isInGuideControls(relatedTarget)) noteKeyboardInGuide(!1);
      }} onClick={({ currentTarget }) => {
        let isFocused = currentTarget.matches(':focus');
        if ((goToCells(isFocused), isFocused)) giveCaretOn();
      }} {...{
        [WAY_TO_CELLS_ATTRIBUTE]: '',
      }}>{walkthroughControlLabels.goToCells()}</Button></div>;
}

export function useGuideControls(source: WalkthroughSource | null, store: StoreOfWalkthrough, noteGuideEvent: GuideEventNote): WalkthroughOnShow {
  let [guideEvents] = React.useState(() => guideEventsCounter(noteGuideEvent)),
    [onShow, setOnShow] = React.useState<WalkOfGuide | null>(null),
    [said, setSaid] = React.useState<WalkthroughSaid>({
      words: '',
      times: 0,
    }),
    [echo] = React.useState(() =>
      makeTypedEcho(
        (words) =>
          setSaid(({ times }) => ({
            words,
            times: times + 1,
          })),
        globalThis,
      ),
    ),
    stopsOnShowRef = React.useRef<GuideStop[] | null>(null),
    guideFrom = source?.from,
    isPersonAtWork = React.useEffectEvent(() => source?.isPersonAtWorkInPage() === !0);
  (React.useEffect(
    () =>
      guideFrom?.start(({ stops, isFromArtifact }, isRestored) => {
        let isUnseen = isRestored || isPersonAtWork();
        ((stopsOnShowRef.current = stops),
          guideEvents.came(stops.length),
          setOnShow({
            stops,
            isFromArtifact,
            at: 0,
            isUnseen,
          }),
          echo.say(
            (isFromArtifact ? walkthroughControlLabels.hasComeFromArtifact : walkthroughControlLabels.hasCome)(document.hasFocus()),
          ));
        let firstStop = stops[0];
        if (firstStop !== void 0 && !isUnseen)
          store.dispatch({
            kind: 'cellsLinkedTo',
            place: firstStop.place,
          });
        else if (!isRestored) clearCellsLinkedTo(store);
      }),
    [guideFrom, store, echo, guideEvents],
  ),
    React.useEffect(() => echo.callOffWhatWaits, [echo]));
  let cellsSaidOf = React.useCallback(
      (stop: GuideStop | undefined) => {
        let { whereCellsAreLit } = store.getView();
        return whereCellsAreLit !== null && whereCellsAreLit.place === stop?.place && whereCellsAreLit.ranges.length > 0 ? cellsSaidLabel(whereCellsAreLit) : null;
      },
      [store],
    ),
    idOfWords = React.useId(),
    goTo = React.useCallback(
      (at: number, isKeyboardMoved = !1) => {
        if (onShow === null || onShow.stops !== stopsOnShowRef.current) return !1;
        let stepSaid: TypedEchoWords = (wordsBefore) => guideStepSaid(onShow.stops, at, wordsBefore, cellsSaidOf(onShow.stops[at])),
          stop = onShow.stops[at];
        if (stop === void 0) return (echo.sayAtEnd(stepSaid), !1);
        let sheetShown = store.getView().listedSheets.find(({ isShown }) => isShown)?.sheetId;
        (notePopupPlaceBefore(stop.place, () => document.getElementById(idOfWords)?.closest('[role=dialog]') ?? null),
          setOnShow({
            ...onShow,
            at,
            isUnseen: !1,
          }),
          guideEvents.stepped(at === onShow.stops.length - 1));
        let isSheetToCome = goToPlace(store, stop.place) && stop.place.sheetId !== sheetShown;
        return (
          echo.sayAtPress(stepSaid, {
            isSheetToCome,
            isKeyboardMoved,
          }),
          !0
        );
      },
      [onShow, store, echo, cellsSaidOf, idOfWords, guideEvents],
    ),
    shut = React.useCallback(
      (isKeyboardMoved = !1) => {
        (setOnShow(null),
          guideEvents.shut(),
          guideFrom?.discard(),
          clearCellsLinkedTo(store),
          echo.sayAtPress(walkthroughControlLabels.closed, {
            isSheetToCome: !1,
            isKeyboardMoved,
          }));
      },
      [guideFrom, store, echo, guideEvents],
    ),
    noteKeyboardInGuide = React.useCallback(
      (isKeyboardIn: boolean) => {
        if (!isKeyboardIn) echo.keyboardLeft();
        else if (onShow !== null) echo.keyboardCame(() => guideStepSaid(onShow.stops, onShow.at, '', cellsSaidOf(onShow.stops[onShow.at])));
      },
      [onShow, echo, cellsSaidOf],
    );
  return {
    onShow,
    said,
    idOfWords,
    goTo,
    shut,
    noteKeyboardInGuide,
  };
}
export const WALKTHROUGH_GAP = 6;

export let GUIDE_SHORT_ROOM_PX = 140;

export let isShortOfGuideRoom = (cellsTop: number, roomBottom: number): boolean => roomBottom - cellsTop < GUIDE_SHORT_ROOM_PX;

export let isGuideOutOfSight = ({ isShortOfRoom, isEntryOpen, onShow, asFormulaRowWasLastUsed }: GuideSightAsked): boolean =>
  isShortOfRoom && (isEntryOpen || (onShow !== null && onShow === asFormulaRowWasLastUsed));

export let anchorUnderHeaderWindow = (anchor: GuideAnchor): GuideAnchor => ({
  getBoundingClientRect() {
    let { x, width } = anchor.getBoundingClientRect();
    return new DOMRect(x, getHeaderWindowHeight(), width, 0);
  },
});

export let WAY_TO_CELLS_ATTRIBUTE = 'data-way-to-cells';

export let GUIDE_CONTROLS_ATTRIBUTE = 'data-controls-of-guide';

export let isInGuideControls = (target: EventTarget | null): boolean =>
  target instanceof Element && target.closest(`[${WAY_TO_CELLS_ATTRIBUTE}], [${GUIDE_CONTROLS_ATTRIBUTE}]`) !== null;

export let WalkthroughCard = React.memo(function ({
  onShow,
  said,
  idOfWords,
  goTo,
  areCellsLit,
  wayToCells,
  anchor,
  isAtEnd,
  isShortOfRoom,
  isOutOfSight,
  heightOfControlsOverBars,
}: WalkthroughCardProps) {
  let roomAtFoot = Math.max(useBottomInset(), useBarsInsetAtFoot() + heightOfControlsOverBars),
    lastOnShow = useLastNonNull(onShow),
    wordsRef = React.useRef<HTMLParagraphElement | null>(null),
    stopShown = lastOnShow?.stops[lastOnShow.at];
  React.useLayoutEffect(() => {
    if (stopShown !== void 0 && wordsRef.current !== null) wordsRef.current.scrollTop = 0;
  }, [stopShown]);
  let focusRescue = useFocusRescue(wayToCells.giveCaretOn),
    isWayToCellsShown = onShow !== null && !areCellsLit,
    cardAnchor = React.useMemo(() => (isShortOfRoom ? anchorUnderHeaderWindow(anchor) : anchor), [anchor, isShortOfRoom]);
  return <Popover.Root open={onShow !== null}><LiveAnnouncer words={said.words} timesSaid={said.times} /><Layers.Card mode="beside" {...focusRescue} data-button-beside={isShortOfRoom && isWayToCellsShown ? '' : void 0} data-guide-out-of-sight={isOutOfSight ? '' : void 0} anchor={cardAnchor} side="bottom" align={isAtEnd ? 'end' : 'start'} sideOffset={WALKTHROUGH_GAP} collisionPadding={popupCollisionPadding(roomAtFoot)} aria-label={lastOnShow?.isFromArtifact === !0 ? walkthroughControlLabels.titleFromArtifact() : walkthroughControlLabels.title()} onKeyDown={(keyEvent: React.KeyboardEvent<HTMLElement>) => {
          if (isRepeatedEnterOrSpace(keyEvent)) return keyEvent.preventDefault();
          if ((scrollByKeyInDialog(wordsRef.current, keyEvent), keyEvent.key !== 'Escape' || keyEvent.ctrlKey || keyEvent.metaKey || keyEvent.altKey))
            return wayToCells.onKeyDown(keyEvent);
          if ((keyEvent.preventDefault(), keyEvent.stopPropagation(), keyEvent.repeat)) return;
          return (wayToCells.giveCaretBack(), wayToCells.shut(!0));
        }} className={`group/card max-h-[min(280px,var(--available-height))] w-80 max-w-[calc(100vw-16px)] gap-sm data-guide-out-of-sight:not-focus-within:pointer-events-none data-guide-out-of-sight:not-focus-within:opacity-0 ${lastOnShow?.isFromArtifact === !0 ? 'flex flex-col data-button-beside:grid data-button-beside:grid-cols-[minmax(0,1fr)_auto] data-button-beside:grid-rows-[auto_minmax(0,1fr)] data-button-beside:items-start' : 'grid grid-cols-[auto_minmax(0,1fr)] grid-rows-[minmax(0,1fr)] items-start data-button-beside:grid-cols-[auto_minmax(0,1fr)_auto]'}`}>{lastOnShow !== null &&
          (<>{lastOnShow.isFromArtifact
                ? <span aria-hidden={!0} className="col-span-full shrink-0 text-footnote text-primary">{walkthroughControlLabels.fromArtifact()}</span>
                : <span aria-hidden={!0} className="flex shrink-0"><Avatar size="xs" variant="agent" name={walkthroughControlLabels.title()} /></span>}<p ref={wordsRef} id={idOfWords} dir="auto" className="min-h-0 min-w-0 self-stretch overflow-y-auto text-body wrap-anywhere whitespace-pre-wrap text-primary">{lastOnShow.stops[lastOnShow.at]?.words}</p>{isWayToCellsShown &&
                <WayToCellsButton goToCells={(isKeyboardMoved) => goTo(lastOnShow.at, isKeyboardMoved)} giveCaretOn={wayToCells.giveCaretOn} noteKeyboardInGuide={wayToCells.noteKeyboardInGuide} />}</>)}</Layers.Card></Popover.Root>;
});
export const GUIDE_STEP_ATTRIBUTE = 'data-step-on';

export let WALKTHROUGH_CARD_ROUNDING = 'rounded-[8px]';

export let isWayToCellsFocused = ({ ownerDocument }: Pick<Element, 'ownerDocument'>): boolean =>
  ownerDocument.activeElement?.matches(`[${WAY_TO_CELLS_ATTRIBUTE}]`) === true;

export let WalkthroughNote = React.memo(function ({
  noteElement,
  onShow,
  idOfWords,
  areCellsLit,
  standsInPlaceOfTools,
  goTo,
  shut,
  noteKeyboardInGuide,
  onKeyDown,
  onLeftAlone,
  giveCaretBack,
}: WalkthroughNoteProps) {
  let { at, stops } = onShow,
    roving = useRovingToolbar(),
    { ref: rovingRef } = roving,
    controlsRef = React.useRef<HTMLElement | null>(null),
    setControls = React.useCallback(
      (controls: HTMLElement | null) => {
        ((controlsRef.current = controls), rovingRef(controls), noteElement(controls));
      },
      [rovingRef, noteElement],
    );
  React.useLayoutEffect(() => {
    for (let control of controlsRef.current?.querySelectorAll<HTMLElement>(':scope > *') ?? [])
      ((control.style.minWidth = ''), (control.style.minWidth = `${Math.ceil(control.getBoundingClientRect().width)}px`));
  });
  let toRefocusRef = React.useRef<HTMLElement | null>(null);
  React.useLayoutEffect(() => {
    (toRefocusRef.current?.focus({
      preventScroll: true,
    }),
      (toRefocusRef.current = null));
  });
  let step = (to: number, { currentTarget }: React.MouseEvent<HTMLElement>) => {
      let isFocused = currentTarget.matches(':focus'),
        isFromWayToCells = !isFocused && isWayToCellsFocused(currentTarget),
        hasGone = goTo(to, isFromWayToCells);
      toRefocusRef.current = hasGone && (isFocused || isFromWayToCells) ? currentTarget : null;
    },
    close = () => {
      let controls = controlsRef.current,
        hadCaret = controls !== null && (controls.matches(':focus-within') || isWayToCellsFocused(controls));
      if (hadCaret) giveCaretBack();
      shut(hadCaret);
    };
  useTopLayerClose(true, close);
  let isFirstToCome = onShow.isUnseen && !areCellsLit,
    isAtLast = !isFirstToCome && at === stops.length - 1,
    isOneStop = stops.length === 1;
  return <BarSurface {...roving} ref={setControls} elevation="panel" role="toolbar" aria-label={onShow.isFromArtifact
      ? walkthroughControlLabels.controlsFromArtifact()
      : walkthroughControlLabels.controls()} className="sheet-guide-controls flex items-center gap-2 p-1" data-bar-over="" data-stands-in-place-of-tools={standsInPlaceOfTools || undefined} onPointerLeave={onLeftAlone} onFocus={(focusEvent: React.FocusEvent<HTMLElement>) => {
      if ((roving.onFocus(focusEvent), !isInGuideControls(focusEvent.relatedTarget) && toRefocusRef.current === null)) noteKeyboardInGuide(true);
    }} onBlur={({ currentTarget, relatedTarget }: React.FocusEvent<HTMLElement>) => {
      if (!isInGuideControls(relatedTarget)) noteKeyboardInGuide(false);
      if (!currentTarget.contains(relatedTarget)) onLeftAlone();
    }} {...{
      [GUIDE_CONTROLS_ATTRIBUTE]: '',
    }} onKeyDownCapture={(keyEvent: React.KeyboardEvent<HTMLElement>) => {
      if (keyEvent.key !== 'Escape' || keyEvent.ctrlKey || keyEvent.metaKey || keyEvent.altKey) return;
      if ((keyEvent.preventDefault(), keyEvent.stopPropagation(), !keyEvent.repeat)) close();
    }} onKeyDown={(keyEvent: React.KeyboardEvent<HTMLElement>) => {
      if (isRepeatedEnterOrSpace(keyEvent)) return keyEvent.preventDefault();
      return (onKeyDown(keyEvent), scrollByKeyInDialog(keyEvent.currentTarget.ownerDocument.getElementById(idOfWords), keyEvent), roving.onKeyDown(keyEvent));
    }}>{!isOneStop &&
        (<><Button variant="ghost" size="xs" icon="CaretLeft" aria-disabled={at === 0 || undefined} className={`${WALKTHROUGH_CARD_ROUNDING} aria-disabled:*:opacity-disabled`} onClick={(clickEvent) => step(at - 1, clickEvent)}>{walkthroughControlLabels.previous()}</Button><span className={`${stops.length < 10 ? 'min-w-10' : 'min-w-14'} text-center font-sans text-footnote font-normal whitespace-nowrap text-primary tabular-nums select-none`}>{walkthroughControlLabels.step(at + 1, stops.length)}</span><Button variant="ghost" size="xs" icon="CaretRight" iconPosition="end" aria-disabled={isAtLast || undefined} className={`${WALKTHROUGH_CARD_ROUNDING} aria-disabled:*:opacity-disabled`} onClick={(clickEvent) => step(isFirstToCome ? 0 : at + 1, clickEvent)} {...(!isAtLast && {
                [GUIDE_STEP_ATTRIBUTE]: '',
              })}>{walkthroughControlLabels.next()}</Button></>)}<Button variant="ghost" size="xs" iconOnly icon={isAtLast ? 'Check' : 'X'} aria-label={isAtLast ? walkthroughControlLabels.done() : walkthroughControlLabels.close()} className={isAtLast ? WALKTHROUGH_CARD_ROUNDING : `${WALKTHROUGH_CARD_ROUNDING} text-muted`} onClick={close} {...((isAtLast || isOneStop) && {
          [GUIDE_STEP_ATTRIBUTE]: '',
        })} /></BarSurface>;
});
export { walkthroughControlLabels } from './walkthrough-card-values.ts';
