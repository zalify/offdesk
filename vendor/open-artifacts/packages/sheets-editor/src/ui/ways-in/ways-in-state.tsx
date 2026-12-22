import * as React from 'react';
import { getBottomSafeAreaInset, subscribeBottomInsets } from '../../shell/bottom-insets.ts';
import { Tooltip } from '../../kit/tooltip.tsx';
import { translateMessage } from '../../i18n/messages.ts';
import type { SheetController } from '../../state/controller.ts';
import type { PageView } from '../../view/page-view.ts';
import type { SavingState } from '../../state/initial-state.ts';
/** What becomes of the caret once a way in that had it is gone. */
export type WaysInFocusFate = 'asItIs' | 'toCells' | 'leftAlone';
export interface WaysInFocusSituation {
  isButtonInPage: boolean;
  isCaretOnBody: boolean;
  hasFrameFocus: boolean;
  areWaysInDue: boolean;
}
/** What the focus keeper asks of the page. */
export interface WaysInPageParts {
  areWaysInDue: () => boolean;
  giveToCells: () => void;
}
export interface WaysInFocusKeepingParts extends WaysInPageParts {
  findWaysIn: () => Element | null;
}
/** Keeps the caret in the page when the way in that had it goes away. */
export interface WaysInFocusKeeper {
  remember: (button: Element | null) => void;
  goBy(parts: WaysInPageParts): void;
}
/** Whether the ways in have room for the ask to the agent beside them. */
export type WaysInRoom = 'waysInAreNotDue' | 'hasRoom' | 'hasNoRoom' | 'notSettled';
/** How the agent is offered among the ways in: asked by a call, awaited, or not offered. */
export type AgentAmongWaysIn = (() => void) | 'awaited' | null;
export interface WaysInSituation {
  areDue: boolean;
  mayBeSeen: boolean;
  offered: AgentAmongWaysIn;
}
export interface WaysInShown {
  room: WaysInRoom;
  areSeen: boolean;
  askAgent: AgentAmongWaysIn;
}
/** How far an ask to the agent from the ways in has come. */
export type AgentAskStep = 'no' | 'pressed' | 'asked' | 'drafted';
export interface AgentAskFromWaysIn {
  areWaysInDue: boolean;
  isDraftWaiting: boolean;
}
export interface AgentAskedFromWaysInOptions extends AgentAskFromWaysIn {
  /** The box to ask the agent in is awaited, so the cells take no text meanwhile. */
  isBoxAwaited: boolean;
}
/** What the word beside the file's name says of saving. */
export type SaveWordKind = 'waiting' | 'saving' | 'saved';
/** What the word of saving is worked out from. */
export interface SavingSeen {
  saving: SavingState;
  isRetryDue: boolean;
  isLongSaveTold: boolean;
  isOffline: boolean;
  isAllSavedSaid: boolean;
}
export interface SaveWordProps {
  word: SaveWordKind;
  /** Why the changes wait, told when the word is focused or pointed at. */
  why: string | null;
}
/** The lock the host puts on a page's frame, and whether the page may play media. */
export interface FrameLock {
  v: 2;
  media?: boolean;
}
export function useWaysInWaitedFor(store: Pick<SheetController, 'dispatch'>, waysIn: PageView['waysIn'], isWaitPutOff: boolean): void {
  React.useEffect(() => {
    if (waysIn !== 'areToCome' || isWaitPutOff || isFrameCapture(document)) return;
    let timer = setTimeout(
      () =>
        store.dispatch({
          kind: 'waysInWaitedFor',
        }),
      WAYS_IN_WAIT_MS,
    );
    return () => clearTimeout(timer);
  }, [store, waysIn, isWaitPutOff]);
}
export function useEscapeSendsWaysInAway(store: Pick<SheetController, 'dispatch'>, isActive: boolean): void {
  React.useEffect(() => {
    if (!isActive) return;
    let onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && document.activeElement === document.body)
        store.dispatch({
          kind: 'waysInSentAway',
        });
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [store, isActive]);
}
export function waysInFocusFate(situation: WaysInFocusSituation): WaysInFocusFate {
  if (situation.isButtonInPage) return 'asItIs';
  return situation.isCaretOnBody && situation.hasFrameFocus && !situation.areWaysInDue ? 'toCells' : 'leftAlone';
}
export function createWaysInFocusKeeper(): WaysInFocusKeeper {
  let rememberedButton: Element | null = null;
  let pageParts: WaysInPageParts | null = null;
  let mutationObserver: MutationObserver | null = null;
  let remember = (button: Element | null) => {
    rememberedButton = button;
    mutationObserver?.disconnect();
    let ownerDocument = button?.ownerDocument;
    let defaultView = ownerDocument?.defaultView ?? null;
    mutationObserver = defaultView === null ? null : new defaultView.MutationObserver(settleFocus);
    if (ownerDocument !== undefined)
      mutationObserver?.observe(ownerDocument.body, {
        childList: true,
        subtree: true,
      });
  };
  let settleFocus = () => {
    if (rememberedButton === null || pageParts === null) return;
    let ownerDocument = rememberedButton.ownerDocument;
    let fate = waysInFocusFate({
      isButtonInPage: rememberedButton.isConnected,
      isCaretOnBody: ownerDocument.activeElement === ownerDocument.body,
      hasFrameFocus: ownerDocument.hasFocus(),
      areWaysInDue: pageParts.areWaysInDue(),
    });
    if (fate === 'asItIs') return;
    remember(null);
    if (fate === 'toCells') pageParts.giveToCells();
  };
  return {
    remember,
    goBy(parts) {
      pageParts = parts;
    },
  };
}
export function useWaysInFocusKeeping({ findWaysIn, ...pageParts }: WaysInFocusKeepingParts): {
  onFocus: (event: React.FocusEvent) => void;
  onBlur: (event: React.FocusEvent) => void;
} {
  let [focusKeeper] = React.useState(createWaysInFocusKeeper);
  React.useEffect(() => focusKeeper.goBy(pageParts));
  React.useEffect(() => () => focusKeeper.remember(null), [focusKeeper]);
  let wayInOf = (target: EventTarget | null) => {
    let waysIn = findWaysIn();
    let defaultView = waysIn?.ownerDocument.defaultView ?? null;
    return defaultView !== null && target instanceof defaultView.Element && waysIn?.contains(target) === true ? target : null;
  };
  return {
    onFocus: ({ target }) => focusKeeper.remember(wayInOf(target)),
    onBlur: ({ relatedTarget }) => focusKeeper.remember(wayInOf(relatedTarget)),
  };
}
export function waysInRoom(lastRoom: WaysInRoom, areDue: boolean, offered: AgentAmongWaysIn): WaysInRoom {
  if (!areDue) return 'waysInAreNotDue';
  if (lastRoom === 'hasRoom' || typeof offered === 'function') return 'hasRoom';
  return lastRoom === 'hasNoRoom' || offered === null ? 'hasNoRoom' : 'notSettled';
}
export function waysInShown(lastRoom: WaysInRoom, { areDue, mayBeSeen, offered }: WaysInSituation): WaysInShown {
  let room = waysInRoom(lastRoom, areDue, offered);
  return {
    room,
    areSeen: areDue && mayBeSeen && room !== 'notSettled',
    askAgent: room === 'hasRoom' || room === 'notSettled' ? (offered ?? 'awaited') : null,
  };
}
export function useWaysInShown(situation: WaysInSituation): Omit<WaysInShown, 'room'> {
  let [lastRoom, setLastRoom] = React.useState<WaysInRoom>('waysInAreNotDue');
  let { room, ...shown } = waysInShown(lastRoom, situation);
  if (room !== lastRoom) setLastRoom(room);
  return shown;
}
export function useWaysInOutOfSightReport(store: Pick<SheetController, 'dispatch'>, areOutOfSight: boolean): void {
  React.useEffect(
    () =>
      store.dispatch({
        kind: 'waysInOutOfSightChanged',
        are: areOutOfSight,
      }),
    [store, areOutOfSight],
  );
}
export function useAgentAskedFromWaysIn({
  areWaysInDue,
  isDraftWaiting,
  isBoxAwaited,
}: AgentAskedFromWaysInOptions): { isAgentAsked: boolean; noteAgentAsked: () => void } {
  let [askStep, setAskStep] = React.useState<AgentAskStep>('no');
  let nextStep = agentAskStep(askStep, {
    areWaysInDue,
    isDraftWaiting,
  });
  if (nextStep !== askStep) setAskStep(nextStep);
  let forgetAsk = React.useCallback(() => setAskStep('no'), []);
  let isAgentAsked = nextStep === 'asked' || nextStep === 'drafted';
  React.useEffect(() => {
    if (!isAgentAsked) return;
    let latestScroll = getBottomSafeAreaInset();
    let stopWatching = subscribeBottomInsets(() => {
      let scrolledTo = getBottomSafeAreaInset();
      if (scrolledTo < latestScroll - ANNOUNCEMENT_SCROLL_SLACK) forgetAsk();
      latestScroll = Math.max(latestScroll, scrolledTo);
    });
    document.addEventListener('pointerdown', forgetAsk, true);
    document.addEventListener('keydown', forgetAsk, true);
    return () => {
      stopWatching();
      document.removeEventListener('pointerdown', forgetAsk, true);
      document.removeEventListener('keydown', forgetAsk, true);
    };
  }, [isAgentAsked, forgetAsk]);
  let wasBoxAwaitedRef = React.useRef(false);
  React.useEffect(() => {
    if (wasBoxAwaitedRef.current && !isBoxAwaited && document.hasFocus()) forgetAsk();
    wasBoxAwaitedRef.current = isBoxAwaited;
  }, [isBoxAwaited, forgetAsk]);
  React.useEffect(() => {
    if (nextStep !== 'drafted' || isDraftWaiting) return;
    let timer = setTimeout(forgetAsk, DRAFTED_ASK_LINGER_MS);
    return () => clearTimeout(timer);
  }, [nextStep, isDraftWaiting, forgetAsk]);
  return {
    isAgentAsked,
    noteAgentAsked: React.useCallback(() => setAskStep('asked'), []),
  };
}

export function saveWordOf(seen: SavingSeen): SaveWordKind | null {
  if (seen.saving === 'retrying') return seen.isRetryDue || seen.isLongSaveTold ? 'waiting' : null;
  if (seen.isLongSaveTold) return seen.isOffline ? 'waiting' : 'saving';
  return seen.saving === 'allSaved' && seen.isAllSavedSaid ? 'saved' : null;
}

export function listenToWindowState(onChange: () => void): () => void {
  let types = ['resize', 'online', 'offline'];
  for (let type of types) window.addEventListener(type, onChange);
  return () => types.forEach((type) => window.removeEventListener(type, onChange));
}

export function SaveWord({ word, why }: SaveWordProps) {
  return <Tooltip content={word === 'waiting' ? why : null} side="bottom"><span className="sheet-save-word" {...(word === 'waiting' && why !== null
        ? {
            tabIndex: 0,
            role: 'note',
            'aria-description': why,
          }
        : {
            'aria-hidden': !0,
          })}>{saveWordLabel(word)}</span></Tooltip>;
}

export const frameLockOf = (): FrameLock | undefined => {
  let lock: FrameLock | undefined = Object.getOwnPropertyDescriptor(globalThis, '__frameLock')?.value;
  return lock?.v === 2 ? lock : void 0;
};

export const frameDocumentLock = (): FrameLock | undefined => void 0;

export const isMediaBlockedInFrame = (): boolean => !1;

export const SAVE_WORD_MIN_WIDTH = 560;

export const useIsOffline = (): boolean =>
  React.useSyncExternalStore(
    listenToWindowState,
    () => !window.navigator.onLine,
    () => !1,
  );

export const useShowsSaveWord = (): boolean =>
  React.useSyncExternalStore(
    listenToWindowState,
    () =>
      window.innerWidth >= SAVE_WORD_MIN_WIDTH &&
      window.matchMedia('(hover:hover)').matches &&
      /^(en|$)/.test(document.body.lang),
    () => !1,
  );

export const saveWordLabel = (word: SaveWordKind): string =>
  word === 'waiting'
    ? translateMessage({
        defaultMessage: 'Changes waiting',
        id: 'kNhNlnEyQz',
      })
    : word === 'saving'
      ? translateMessage({
          defaultMessage: 'Saving…',
          id: 'DcQIUIht/W',
        })
      : translateMessage({
          defaultMessage: 'Saved',
          id: '4zsP6cWPjG',
        });
export const isFrameCapture = (doc: Document): boolean => doc.documentElement.hasAttribute('data-frame-capture');
export const WAYS_IN_WAIT_MS = 800;
export const areAnnouncementsUnderWay = (): boolean => getBottomSafeAreaInset() > 0;
export const useAnnouncementsUnderWay = (): boolean =>
  React.useSyncExternalStore(subscribeBottomInsets, areAnnouncementsUnderWay, () => false);
export const DRAFTED_ASK_LINGER_MS = 1500;
export const ANNOUNCEMENT_SCROLL_SLACK = 40;
export const agentAskStep = (askStep: AgentAskStep, { areWaysInDue, isDraftWaiting }: AgentAskFromWaysIn): AgentAskStep => {
  if (!areWaysInDue) return 'no';
  return askStep === 'asked' && isDraftWaiting ? 'drafted' : askStep;
};
