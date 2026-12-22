import { shortcutKeycapClassName } from '../kit/shortcut.tsx';
import * as React from 'react';
import { entryGridlineOverlap, cellEntryBoxStyle } from '../grid/grid-drawing.tsx';
import { entryFontStyle } from '../grid/cell-drawing.tsx';
import { afterNextFrameOrTimeout } from '../utils/next-frame.ts';
import { isSameCell } from '../selection/model.ts';
import { useSuggestionLabel, suggestionGoneText, suggestionHeardAs, tabKeyLabel } from '../i18n/menu-labels.ts';
import { isPageHiddenNow, listenToPageShown } from '../store/sheet-connection.ts';
import { PulseDot } from '../kit/pulse-dot.tsx';
import { translateMessage } from '../i18n/messages.ts';
import { OFFER_ANNOUNCE_DELAY_MS } from '../formulas/from-words/offer-list.tsx';
import { LiveAnnouncer } from '../ui/live-announcer.tsx';
import { TAP_HOLD_LIMIT_MS } from '../selection/finger-taps.ts';
import { type EntryEditorElement, isTextInputOrEntryEditor } from '../dom/entry-editor.ts';
import type { GridOfPage, WordsOfferedShown } from '../view/page-view.ts';
import type { WordsOffered as WordsOfferedOfPage } from '../state/initial-state.ts';
import type { SheetController } from '../state/controller.ts';
import type { CellEntryTyped, ChangedSheetSeen } from '../state/event-reducer.ts';
import type { ListedSheet } from '../view/page-view.ts';
import { IS_IOS_BROWSER } from '../grid/cell-drawing-values.ts';
import { zeroSizedTouchPointer } from '../app/synthetic-grid-touch.ts';
/** The grid's entry box the words offered are laid over. */
export type GridOfWordsOffered = Pick<GridOfPage, 'body' | 'editorKeepsClear' | 'editorBox' | 'editorScale' | 'editorFormat'>;
/** The words offered as they were last shown. */
export type WordsOfferedSeen = Pick<WordsOfferedOfPage, 'cellId' | 'typed' | 'offered'>;
/** The field an entry is typed in. */
export type EntryTextField = HTMLInputElement | HTMLTextAreaElement;
export interface WordsOfferedProps {
  grid: GridOfPage;
  offered: WordsOfferedShown | null;
  isKeyDrawn: boolean;
  store: Pick<SheetController, 'dispatch'>;
}
export interface WordsOfferedButtonProps {
  grid: GridOfPage;
  offered: WordsOfferedShown | null;
  isKeyDrawn: boolean;
  onPressed: (offered: WordsOfferedShown, pressedAtMs: number) => void;
}
export interface WordsOfferedAnnouncerProps {
  words: string | null;
  hasGone: boolean;
  isKeyDrawn: boolean;
}
export interface AgentSparkMarkProps {
  className?: string;
}
export type SheetSeenOrNot = Pick<ListedSheet, 'sheetId' | 'isShown' | 'isChangedSinceSeen' | 'hasTab'>;
export interface RestOfWordsOfferedProps {
  rest: string;
  keyIs: 'leftOut' | 'seen' | 'unseen';
}
export function wordsOfferedPlaceProps({
  body,
  editorKeepsClear,
  editorBox,
  editorScale,
  editorFormat,
}: GridOfWordsOffered) {
  if (editorBox === null) return null;
  return {
    'data-starts-on-line-at-left': entryGridlineOverlap(editorBox, editorScale).x > 0 || undefined,
    style: {
      ...cellEntryBoxStyle(editorBox, body, editorFormat, editorKeepsClear, {
        lineCount: 1,
        foldsAt: null,
        scale: editorScale,
      }),
      ...entryFontStyle(editorFormat.font, false),
    },
  };
}
export function WordsOffered({ grid, offered, isKeyDrawn, store }: WordsOfferedProps) {
  let { body, clearBodyHeight, editorLineCount, editorScale, editorBox } = grid;
  let wordsRef = React.useRef<HTMLSpanElement>(null);
  let bodyWidth = Math.max(body.width, (editorBox?.showsIn.left ?? 0) + (editorBox?.showsIn.width ?? 0));
  let [bodyRight, bodyBottom] = [body.left + bodyWidth + 1, body.top + clearBodyHeight + 1];
  React.useLayoutEffect(() => {
    if (offered === null) return;
    let wordsElement = wordsRef.current;
    let editorElement = wordsElement?.nextElementSibling ?? null;
    if (
      !(
        editorLineCount === 1 &&
        wordsElement !== null &&
        editorElement !== null &&
        doWordsOfferedFit(wordsElement, editorElement, {
          right: bodyRight,
          bottom: bodyBottom,
          scale: editorScale,
        })
      )
    )
      store.dispatch({
        kind: 'wordsOfferedWithdrawn',
        isOutOfView: true,
      });
  });
  let [offeredCellId, offeredTyped, offeredWords] = [offered?.cellId, offered?.typed, offered?.offered];
  let isWaitingToShow = offered?.isShown === false;
  let [lastShown, setLastShown] = React.useState<WordsOfferedSeen | null>(null);
  React.useEffect(() => {
    let defaultView = wordsRef.current?.ownerDocument.defaultView ?? null;
    if (!isWaitingToShow || defaultView === null) return;
    if (offeredCellId === undefined || offeredTyped === undefined || offeredWords === undefined) return;
    let timer: number | undefined;
    let isCancelled = false;
    let unlessCancelled =
      (act: () => void) =>
      () => {
        if (!isCancelled) act();
      };
    afterNextFrameOrTimeout(
      defaultView,
      unlessCancelled(() => {
        timer = defaultView.setTimeout(() => {
          setLastShown({
            cellId: offeredCellId,
            typed: offeredTyped,
            offered: offeredWords,
          });
          afterNextFrameOrTimeout(
            defaultView,
            unlessCancelled(
              () =>
                store.dispatch({
                  kind: 'wordsOfferedShown',
                  cellId: offeredCellId,
                  typed: offeredTyped,
                  offered: offeredWords,
                  ...(!isKeyDrawn && {
                    isWithNoKey: true,
                  }),
                }),
            ),
          );
        }, WORDS_OFFERED_SHOW_DELAY_MS);
      }),
    );
    return () => {
      isCancelled = true;
      defaultView.clearTimeout(timer);
      setLastShown(null);
    };
  }, [store, isWaitingToShow, offeredCellId, offeredTyped, offeredWords, isKeyDrawn]);
  let placeProps = wordsOfferedPlaceProps(grid);
  if (placeProps === null || offered === null) return null;
  let wasShownBefore =
    lastShown !== null && isSameCell(lastShown.cellId, offered.cellId) && lastShown.typed === offered.typed && lastShown.offered === offered.offered;
  return <span ref={wordsRef} aria-hidden className="sheet-words-offered" {...placeProps}><span className="invisible">{offered.typed}</span><RestOfWordsOffered rest={offered.rest} keyIs={!isKeyDrawn ? 'leftOut' : offered.isShown || wasShownBefore ? 'seen' : 'unseen'} /></span>;
}
export function WordsOfferedButton({ grid, offered, isKeyDrawn, onPressed }: WordsOfferedButtonProps) {
  let placeProps = wordsOfferedPlaceProps(grid);
  if (placeProps === null || offered === null || isKeyDrawn) return null;
  let { style: placeStyle } = placeProps;
  return <span className="sheet-words-offered" data-holds-only-button={!0} {...placeProps} style={grid.editorScale > 1
        ? placeStyle
        : {
            ...placeStyle,
            maxWidth: placeStyle.minWidth,
          }}><span>{offered.typed}</span><button type="button" tabIndex={-1} className={WORDS_OFFERED_BUTTON_CLASS} aria-label={useSuggestionLabel(offered.offered)} onClick={({ timeStamp }) => onPressed(offered, timeStamp)}><span className="invisible"><RestOfWordsOffered rest={offered.rest} keyIs="leftOut" /></span></button></span>;
}

export const AgentSparkMark = ({ className = '-ms-1 flex-none' }: AgentSparkMarkProps) =>
  <PulseDot animate={!1} color="var(--ui-agent-tint)" className={className} />;

export const sheetChangedLabel = (name: string): string =>
  translateMessage(
    {
      defaultMessage: '{name}, changed',
      id: '3hylAo10lz',
    },
    {
      name,
    },
  );

export const allSheetsSomeChangedLabel = (): string =>
  translateMessage({
    defaultMessage: 'All sheets, some changed',
    id: 'KU9ghqmp5C',
  });
export function useWordsOfferedDelayPassed(isOn: boolean, delayMs: number): boolean {
  let [hasDelayPassed, setDelayPassed] = React.useState(false);
  if (!isOn && hasDelayPassed) setDelayPassed(false);
  React.useEffect(() => {
    if (!isOn) return;
    let timer = setTimeout(() => setDelayPassed(true), delayMs);
    return () => clearTimeout(timer);
  }, [isOn, delayMs]);
  return isOn && hasDelayPassed;
}
export function WordsOfferedAnnouncer({ words, hasGone, isKeyDrawn }: WordsOfferedAnnouncerProps) {
  let isGoneLongEnough = useWordsOfferedDelayPassed(hasGone, OFFER_ANNOUNCE_DELAY_MS);
  return <LiveAnnouncer words={words === null ? isGoneLongEnough && suggestionGoneText() : suggestionHeardAs(words, isKeyDrawn)} />;
}
export function useCellEntryFieldEvents(store: Pick<SheetController, 'dispatch'>) {
  let isComposingRef = React.useRef(false);
  return React.useMemo(
    () => ({
      // The same handlers serve a text field and the rich entry editor, a div that carries a field's value and caret.
      onKeyDown: ({ nativeEvent, keyCode }: React.KeyboardEvent<HTMLElement>) => {
        isComposingRef.current = nativeEvent.isComposing || keyCode === 229;
      },
      onSelect: ({ currentTarget }: React.SyntheticEvent<HTMLElement>) => {
        if (isTextInputOrEntryEditor(currentTarget) && !isCaretAtEndOfField(currentTarget))
          store.dispatch({
            kind: 'wordsOfferedWithdrawn',
          });
      },
      onInput: ({ currentTarget, nativeEvent }: React.FormEvent<HTMLElement>) => {
        if (!isTextInputOrEntryEditor(currentTarget)) return;
        let isComposing = isComposingRef.current || ('isComposing' in nativeEvent && nativeEvent.isComposing === true);
        let typedEvent: CellEntryTyped = {
          kind: 'cellEntryTyped',
          text: currentTarget.value,
          isOpenToOffer: !isComposing && isCaretAtEndOfField(currentTarget),
        };
        queueMicrotask(() => store.dispatch(typedEvent));
      },
    }),
    [store],
  );
}

export function useSeeChangedSheet(sheets: readonly SheetSeenOrNot[], dispatch: (event: ChangedSheetSeen) => void): void {
  let shownChangedSheetId = sheets.find((sheet) => sheet.isShown && sheet.isChangedSinceSeen)?.sheetId;
  React.useEffect(() => {
    if (shownChangedSheetId === void 0) return;
    let markSeen = () =>
        dispatch({
          kind: 'changedSheetSeen',
          sheetId: shownChangedSheetId,
        }),
      markSeenIfShown = () => {
        if (!document.hidden && !isPageHiddenNow()) markSeen();
      };
    (markSeenIfShown(), document.addEventListener('visibilitychange', markSeenIfShown), document.addEventListener('pointerdown', markSeen, !0));
    let stopListening = listenToPageShown(markSeenIfShown);
    return () => {
      (document.removeEventListener('visibilitychange', markSeenIfShown), document.removeEventListener('pointerdown', markSeen, !0), stopListening());
    };
  }, [shownChangedSheetId, dispatch]);
}

export function useChangedSheetsAnnounced(sheets: readonly SheetSeenOrNot[], tabListRef: React.RefObject<HTMLElement | null>): boolean {
  let changedSheetIds = sheets
      .filter((sheet) => sheet.isChangedSinceSeen && !sheet.isShown)
      .flatMap(({ sheetId, hasTab }) => (hasTab ? [sheetId] : []))
      .join(),
    [isSomeOutOfSight, setSomeOutOfSight] = React.useState(!1);
  return (
    React.useEffect(() => {
      let tabList = tabListRef.current;
      if (changedSheetIds === '' || tabList === null) return;
      let outOfSight = new Set<Element>(),
        observer = new IntersectionObserver(
          (entries) => {
            for (let { target, isIntersecting } of entries)
              if (isIntersecting) outOfSight.delete(target);
              else outOfSight.add(target);
            setSomeOutOfSight(outOfSight.size > 0);
          },
          {
            root: tabList.closest('.sheet-scroller'),
            rootMargin: '0px -32px',
          },
        );
      for (let mark of tabList.querySelectorAll('[data-ui="Pulse"]')) observer.observe(mark);
      return () => observer.disconnect();
    }, [changedSheetIds, tabListRef]),
    changedSheetIds !== '' && isSomeOutOfSight
  );
}
export const WORDS_OFFERED_SHOW_DELAY_MS = 300;
export const doWordsOfferedFit = (
  wordsElement: HTMLElement,
  editorElement: Element,
  { right, bottom, scale }: { right: number; bottom: number; scale: number },
): boolean =>
  wordsElement.scrollWidth <= wordsElement.clientWidth &&
  editorElement.scrollWidth <= editorElement.clientWidth &&
  wordsElement.offsetLeft + wordsElement.offsetWidth * scale <= right &&
  wordsElement.offsetTop + wordsElement.offsetHeight * scale <= bottom;
export const RestOfWordsOffered = ({ rest, keyIs }: RestOfWordsOfferedProps) =>
  <><span className="sheet-rest-of-words-offered text-secondary">{rest}</span>{keyIs !== 'leftOut' &&
        <span className={`sheet-key-that-takes-words ml-1 text-caption ${shortcutKeycapClassName('Tab')} ${keyIs === 'seen' ? '' : 'invisible'}`}>{tabKeyLabel()}</span>}</>;
export const isWordsOfferedKeyDrawn = (offered: WordsOfferedOfPage | null, isKeyDrawnNow: boolean): boolean =>
  offered?.isShown === true ? offered.isKeyDrawn : isKeyDrawnNow;
export const WORDS_OFFERED_BUTTON_CLASS = 'sheet-button-over-words-offered';
export const isOnWordsOfferedButton = (target: EventTarget | null): boolean =>
  target instanceof Element && target.closest(`.${WORDS_OFFERED_BUTTON_CLASS}`) !== null;
export const isCaretAtEndOfField = (field: EntryTextField | EntryEditorElement): boolean =>
  field.selectionStart === field.value.length && field.selectionEnd === field.value.length;
