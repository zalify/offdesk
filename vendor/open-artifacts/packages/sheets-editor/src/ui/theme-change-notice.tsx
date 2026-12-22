import { CoachMark } from '../kit/coach-mark.tsx';
import { Button } from '../kit/button.tsx';
import type { CoachMarkProps } from '../kit/coach-mark.tsx';
import type { ThemeMode } from '../kit/theme.tsx';
import * as React from 'react';
import { USE_MOBILE_KEYBOARD_HIDE } from '../agent/added-to-message-notices.tsx';
import { IS_IOS_BROWSER } from '../grid/cell-drawing-values.ts';
import { TOAST_SELECTOR, DIALOG_ROLE_SELECTOR } from '../shell/ui-root.tsx';
import { DATA_OPEN_ATTRIBUTE } from '../app/page-guards.ts';
import { useLayerFocusContext } from './repeated-key-guards.tsx';
import { InFormatMenuContext } from './toolbar-tooltip.tsx';
import { asThemeMode, THEME_CHOSEN_ATTRIBUTE, chooseSheetsTheme } from '../shell/root-theme.ts';
import {
  IS_APPLE_SYSTEM_FONT,
  openOverlaysIn,
  LAYER_ATTRIBUTE,
  watchAttributesInDocument,
} from '../editor/text-looks.ts';
import { sheetThemeFollowedNotice } from '../i18n/change-labels.ts';
import { LiveAnnouncer } from './live-announcer.tsx';
/** The theme the sheet changed from, and the one it now follows. */
export interface ThemeChange {
  from: ThemeMode;
  to: ThemeMode;
}
export interface ThemeChangeNoticeState {
  change: ThemeChange | null;
  isOpen: boolean;
}
export interface ThemeChangeWatch {
  subscribe(onChanged: () => void): () => void;
  now(): ThemeChangeNoticeState;
  isOver(): void;
}
/** Notes the theme drawn now, and returns the theme drawn last time when it was another one the person has not been told of. */
export function rememberThemeDrawn(themeMode: ThemeMode, isChosen: boolean, storage: () => Storage = themeNoticeStorage) {
  try {
    const store = storage();
    const lastDrawn = asThemeMode(store.getItem(THEME_LAST_DRAWN_KEY));
    store.setItem(THEME_LAST_DRAWN_KEY, themeMode);
    if (isChosen) store.setItem(THEME_CHANGE_TOLD_KEY, 'chosen');
    return lastDrawn === themeMode || store.getItem(THEME_CHANGE_TOLD_KEY) !== null ? null : lastDrawn;
  } catch {
    return null;
  }
}
export function markThemeChangeTold(storage: () => Storage = themeNoticeStorage) {
  try {
    storage().setItem(THEME_CHANGE_TOLD_KEY, 'told');
  } catch {}
}
export function createThemeChangeWatch(getElement: () => Element | null): ThemeChangeWatch {
  let noticeState: ThemeChangeNoticeState = {
    change: null,
    isOpen: false,
  };
  let onChange: (() => void) | null = null;
  let lastSeen = '';
  const setChange = (change: ThemeChange | null) => {
    if (change === null && !noticeState.isOpen) return;
    noticeState =
      change === null
        ? {
            ...noticeState,
            isOpen: false,
          }
        : {
            change,
            isOpen: true,
          };
    onChange?.();
  };
  const checkTheme = (defaultView: Window) => {
    const doc = defaultView.document;
    if (doc.visibilityState !== 'visible' || defaultView.matchMedia('print').matches) return;
    if ((getElement()?.getClientRects().length ?? 0) === 0) return;
    const root = doc.documentElement;
    const chosenTheme = asThemeMode(root.getAttribute(THEME_CHOSEN_ATTRIBUTE));
    const systemTheme = defaultView.matchMedia('(prefers-color-scheme:dark)').matches ? 'dark' : 'light';
    const drawnTheme = chosenTheme ?? asThemeMode(root.getAttribute('data-theme')) ?? systemTheme;
    if (lastSeen === `${drawnTheme} ${chosenTheme}`) return;
    lastSeen = `${drawnTheme} ${chosenTheme}`;
    const changedFrom = rememberThemeDrawn(drawnTheme, chosenTheme !== null);
    setChange(
      changedFrom === null
        ? null
        : {
            from: changedFrom,
            to: drawnTheme,
          },
    );
  };
  return {
    subscribe(onChanged: () => void) {
      const defaultView = getElement()?.ownerDocument.defaultView ?? null;
      if (defaultView === null)
        return () => {
          return;
        };
      onChange = onChanged;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const checkSoon = () => {
        clearTimeout(timer);
        timer = setTimeout(() => checkTheme(defaultView), THEME_CHECK_DELAY_MS);
      };
      const mutationObserver = new defaultView.MutationObserver(checkSoon);
      mutationObserver.observe(defaultView.document.documentElement, {
        attributeFilter: [THEME_CHOSEN_ATTRIBUTE, 'data-theme'],
      });
      const darkQuery = defaultView.matchMedia('(prefers-color-scheme:dark)');
      darkQuery.addEventListener('change', checkSoon);
      defaultView.document.addEventListener('visibilitychange', checkSoon);
      checkSoon();
      return () => {
        onChange = null;
        clearTimeout(timer);
        mutationObserver.disconnect();
        darkQuery.removeEventListener('change', checkSoon);
        defaultView.document.removeEventListener('visibilitychange', checkSoon);
      };
    },
    now: () => noticeState,
    isOver: () => setChange(null),
  };
}

/** Where the caret is, as the page decides what to hide from screen readers around a layer. */
export type FocusPlace = 'nowhere' | 'inPopup' | 'atCells' | 'inPage';
/** Whether the page around the open layers is hidden from screen readers; with the caret nowhere, it stays as it was. */
export function doesThemeNoticeShow(
  layerModes: readonly (string | null)[],
  focusPlace: FocusPlace,
  wasHidden: boolean,
  hidesAroundEveryLayer: boolean = !IS_APPLE_SYSTEM_FONT,
): boolean {
  let isTakingLayer = layerModes.includes('takes');
  if (focusPlace === 'atCells' || !(isTakingLayer || layerModes.includes('assists'))) return !1;
  if (focusPlace === 'nowhere') return wasHidden;
  return hidesAroundEveryLayer || (isTakingLayer && focusPlace === 'inPopup');
}

/** Hides from screen readers everything in the root but the kept elements and what holds them, and shows again what was hidden before and is not now. */
export function hideAroundLayer(kept: readonly Element[] | null, root: Element, hiddenBefore: Iterable<Element>, alsoHidden: readonly Element[] = []) {
  let holdersOfKept = new Set<Element>();
  for (let element of kept ?? []) for (let holder = element.parentElement; holder !== null; holder = holder.parentElement) holdersOfKept.add(holder);
  let toHide = new Set<Element>(alsoHidden),
    hideChildrenOf = (parent: Element) => {
      for (let child of parent.children) {
        if (kept?.includes(child) === !0) continue;
        if (holdersOfKept.has(child)) hideChildrenOf(child);
        else toHide.add(child);
      }
    };
  if (kept !== null) hideChildrenOf(root);
  for (let element of hiddenBefore) {
    if (toHide.has(element)) continue;
    (element.removeAttribute(HIDDEN_AROUND_LAYER_ATTRIBUTE), element.removeAttribute('aria-hidden'));
  }
  for (let element of toHide) {
    if (element.getAttribute('aria-hidden') === 'true') continue;
    (element.setAttribute(HIDDEN_AROUND_LAYER_ATTRIBUTE, ''), element.setAttribute('aria-hidden', 'true'));
  }
}

export function whereFocusIs(root: Element): FocusPlace {
  let { activeElement, body } = root.ownerDocument;
  if (activeElement === null || activeElement === body || activeElement.matches(FOCUS_GUARD_ONLY_SELECTOR)) return 'nowhere';
  if (!root.contains(activeElement)) return 'inPopup';
  let activeDescendant = root.ownerDocument.getElementById(activeElement.getAttribute('aria-activedescendant') ?? '');
  return activeElement.matches('[role="grid"]') || root.contains(activeDescendant) ? 'atCells' : 'inPage';
}

/**
 * Hides the page around an open layer from screen readers, keeping what the layer works with in reach; says
 * whether the grid itself is hidden, as it is on phones that hide the keyboard instead.
 */
export function useGridHiddenFromReaders(pageRef: React.RefObject<HTMLElement | null>, isHeld: boolean): boolean {
  let [isGridHidden, setGridHidden] = React.useState(!1),
    heldRef = React.useRef({
      isHeld,
      settle: (): void => {},
    });
  return (
    React.useLayoutEffect(() => {
      ((heldRef.current.isHeld = isHeld), heldRef.current.settle());
    }, [isHeld]),
    React.useLayoutEffect(() => {
      let { body, defaultView } = pageRef.current?.ownerDocument ?? {},
        pageRoot = [...(body?.children ?? [])].find((child) => child.contains(pageRef.current));
      if (pageRoot === void 0 || defaultView === void 0 || defaultView === null) return;
      let hiddenNow = () => pageRoot.ownerDocument.querySelectorAll(`[${HIDDEN_AROUND_LAYER_ATTRIBUTE}]`),
        [isHiding, wasAnythingHidden] = [!1, !1],
        settleTimer = 0,
        noticesHidden: Element[] = [],
        settle = (cause?: true | Event | MutationRecord[]) => {
          let overlays = openOverlaysIn(pageRoot.ownerDocument),
            layerModes = overlays.map((overlay) => overlay.getAttribute(LAYER_ATTRIBUTE));
          if (heldRef.current.isHeld) layerModes.push('assists');
          let focusPlace = whereFocusIs(pageRoot);
          if (focusPlace === 'inPage' || focusPlace === 'atCells') {
            pageRoot.querySelector(`[${HAD_FOCUS_LAST_ATTRIBUTE}]`)?.removeAttribute(HAD_FOCUS_LAST_ATTRIBUTE);
            let focused = pageRoot.ownerDocument.activeElement;
            if (focused?.matches('[role="grid"]') === !1)
              (focused.closest(TYPING_FIELD_SELECTOR) ?? focused).setAttribute(HAD_FOCUS_LAST_ATTRIBUTE, '');
          }
          let wasHiding = isHiding;
          isHiding = doesThemeNoticeShow(layerModes, focusPlace, wasHiding);
          let isFocusOutOfHidden = focusPlace !== 'atCells' && pageRoot.querySelector(`[${HIDDEN_AROUND_LAYER_ATTRIBUTE}]:focus-within`) === null;
          if (wasHiding && !isHiding && !USE_MOBILE_KEYBOARD_HIDE && isFocusOutOfHidden && cause !== !0) {
            ((isHiding = !0), (settleTimer ||= defaultView.setTimeout(() => settle(!0), LAYER_HIDE_SETTLE_MS)));
            return;
          }
          (defaultView.clearTimeout(settleTimer), (settleTimer = 0));
          let keptSelectors = [
              OWNING_SPAN_SELECTOR,
              ...(overlays.some((overlay) => overlay.matches(SHEET_PRESENTATION_SELECTOR)) || (IS_IOS_BROWSER && focusPlace !== 'inPage')
                ? []
                : [POPUP_OPEN_SELECTOR]),
              ...(focusPlace === 'inPopup' && layerModes.includes('takes')
                ? []
                : [`[${HAD_FOCUS_LAST_ATTRIBUTE}]`, `[${STAYS_WITH_TYPING_ATTRIBUTE}]`]),
            ],
            shownSelectors = [...keptSelectors, liveRegionSelector(keptSelectors.join())];
          if (!USE_MOBILE_KEYBOARD_HIDE) shownSelectors.push(TOOLBAR_WITH_POPUP_SELECTOR);
          if (focusPlace === 'inPage') shownSelectors.push(`[role="toolbar"]:has([${HAD_FOCUS_LAST_ATTRIBUTE}])`);
          if (!isHiding) noticesHidden = [];
          else if (!wasHiding && USE_MOBILE_KEYBOARD_HIDE)
            noticesHidden = [...pageRoot.ownerDocument.querySelectorAll(`${TOAST_SELECTOR} ${DIALOG_ROLE_SELECTOR}`)];
          let isFloatingMenuOnIos = IS_IOS_BROWSER && overlays.some((overlay) => overlay.matches(FLOATING_MENU_SELECTOR));
          if (isHiding || isFloatingMenuOnIos || wasAnythingHidden)
            hideAroundLayer(isHiding ? [...pageRoot.querySelectorAll(shownSelectors.join())] : null, pageRoot, hiddenNow(), [
              ...(isFloatingMenuOnIos ? pageRoot.ownerDocument.querySelectorAll(FOCUS_GUARD_ONLY_SELECTOR) : []),
              ...noticesHidden.filter((notice) => !notice.matches(':focus-within')),
            ]);
          if (((wasAnythingHidden = isHiding || isFloatingMenuOnIos), pageObserver.disconnect(), layerModes.includes('takes') || layerModes.includes('assists')))
            pageObserver.observe(pageRoot, {
              subtree: !0,
              childList: !0,
              attributeFilter: ['aria-hidden', 'aria-activedescendant', STAYS_WITH_TYPING_ATTRIBUTE],
            });
          setGridHidden(USE_MOBILE_KEYBOARD_HIDE && isHiding && !overlays.some((overlay) => overlay.matches(MODAL_LAYER_SELECTOR)));
        },
        pageObserver = new defaultView.MutationObserver((records) => {
          if (records.some(({ target }) => !isInsideGridRows(target))) settle();
        }),
        stopWatchingAttributes = watchAttributesInDocument(pageRoot, [DATA_OPEN_ATTRIBUTE, LAYER_ATTRIBUTE, 'aria-hidden'], settle);
      return (
        pageRoot.ownerDocument.addEventListener('focusin', settle, !0),
        (heldRef.current.settle = settle),
        settle(),
        () => {
          (defaultView.clearTimeout(settleTimer),
            hideAroundLayer(null, pageRoot, hiddenNow()),
            stopWatchingAttributes(),
            pageObserver.disconnect(),
            pageRoot.ownerDocument.removeEventListener('focusin', settle, !0));
        }
      );
    }, [pageRef]),
    isGridHidden
  );
}

/** Marks what stays in reach of screen readers while a cell is written in. */
export const STAYS_WITH_TYPING_ATTRIBUTE = 'data-stays-with-typing';

export const HAD_FOCUS_LAST_ATTRIBUTE = 'data-had-focus-last-in-page';

export const TYPING_FIELD_SELECTOR = '.sheet-field-of-chips,.sheet-formula-row';

export const HIDDEN_AROUND_LAYER_ATTRIBUTE = 'data-is-hidden-around-layer';

export const OWNING_SPAN_SELECTOR = 'span[aria-owns]:not(.sheet-rows *)';

/** Live regions outside toolbars and asides, or inside those that hold what is kept. */
export const liveRegionSelector = (keptSelector: string): string =>
  `:is([aria-live],[role="alert"],[role="status"],output):not(:is([role="toolbar"],aside):not(:has(${keptSelector})) *)`;

export const POPUP_OPEN_SELECTOR = '[data-popup-open]';

export const TOOLBAR_WITH_POPUP_SELECTOR = `[role="toolbar"]:has(${POPUP_OPEN_SELECTOR})`;

export const FOCUS_GUARD_ONLY_SELECTOR = '[data-base-ui-focus-guard]';

export const FLOATING_MENU_SELECTOR = '[data-ui="Menu"]:not([data-presentation="sheet"])';

export const SHEET_PRESENTATION_SELECTOR = '[data-presentation="sheet"]';

export const MODAL_LAYER_SELECTOR = `[data-ui="Dialog"], [data-ui="ContextMenu"], ${SHEET_PRESENTATION_SELECTOR}`;

export const isInsideGridRows = ({ parentElement }: Node): boolean => (parentElement?.closest('.sheet-rows') ?? null) !== null;

export const LAYER_HIDE_SETTLE_MS = 300;
export const THEME_LAST_DRAWN_KEY = 'sheets-theme-last-drawn';
export const THEME_CHANGE_TOLD_KEY = 'sheets-theme-change-told';
export const themeNoticeStorage = () => localStorage;
export const THEME_CHECK_DELAY_MS = 1000;
export const NO_THEME_CHANGE: ThemeChangeNoticeState = {
  change: null,
  isOpen: false,
};
export interface ThemeChangeNoticeProps {
  /** Gets the zoom button, which the notice points at. */
  zoomButton: () => HTMLElement | null;
  side: CoachMarkProps['side'];
  /** The notice hangs under the name of the view rather than at the zoom button. */
  isUnderView?: boolean;
  isEntryOpen: boolean;
}
export const ThemeChangeNotice = React.memo(function ({
  zoomButton,
  side,
  isUnderView,
  isEntryOpen,
}: ThemeChangeNoticeProps) {
  let { afterClose: whatHasCaretAfter } = useLayerFocusContext();
  let [themeWatch] = React.useState(() => createThemeChangeWatch(zoomButton));
  let { change, isOpen } = React.useSyncExternalStore(themeWatch.subscribe, themeWatch.now, () => NO_THEME_CHANGE);
  let isShown = isOpen && !isEntryOpen;
  let isPolishOn = React.useContext(InFormatMenuContext);
  let noticeWords = React.useMemo(
    () => (change === null ? null : sheetThemeFollowedNotice(change.to, isPolishOn, isUnderView)),
    [change, isPolishOn, isUnderView],
  );
  let coachMarkRef = React.useRef<HTMLDivElement>(null);
  let onOpenChange = React.useCallback(
    (nextOpen: boolean) => {
      if (!nextOpen) themeWatch.isOver();
    },
    [themeWatch],
  );
  let finalFocus = React.useCallback(() => {
    let coachMark = coachMarkRef.current;
    let activeElement = coachMark?.ownerDocument.activeElement ?? null;
    return coachMark !== null && (coachMark.contains(activeElement) || activeElement === coachMark.ownerDocument.body)
      ? whatHasCaretAfter()
      : false;
  }, [whatHasCaretAfter]);
  let keepOtherButton = React.useMemo(
    () =>
      change !== null &&
      noticeWords !== null &&
      (<Button variant="secondary" size="sm" onClick={({ currentTarget }) => {
          chooseSheetsTheme(currentTarget.ownerDocument.documentElement, change.from);
          themeWatch.isOver();
        }}>{noticeWords.keepOther}</Button>),
    [change, noticeWords, themeWatch],
  );
  return <><LiveAnnouncer words={isShown && noticeWords !== null && noticeWords.said} />{noticeWords !== null &&
        <CoachMark key={isUnderView ? 'name' : side} ref={coachMarkRef} open={isShown} onOpenChange={onOpenChange} onShown={markThemeChangeTold} anchor={zoomButton} finalFocus={finalFocus} side={isUnderView ? 'bottom' : side} align={isUnderView ? 'start' : 'end'} variant="neutral" aria-label={noticeWords.title} title={noticeWords.title} showClose lightDismiss action={keepOtherButton}>{noticeWords.whereToChange}</CoachMark>}</>;
});
