import { AlertDialog } from '../kit/dialog.tsx';
import { Layers } from '../ui/repeated-key-guards.tsx';
import { Button } from '../kit/button.tsx';
import { connectedTableMessages } from '../tables/connected-table-messages.ts';
import { useBottomInsetWhileOpen } from '../shell/bottom-insets.ts';
import { Banner } from '../kit/banner.tsx';
import { SettledAnnouncer } from '../import/review-in-dialog.tsx';
import * as React from 'react';
import { sheetMessages } from '../i18n/sheet-messages.ts';
import type { PasteThatWaitsShown } from './paste-that-waits.ts';
import type { CallToConfirmShown } from '../tables/connected-table-view.ts';
import { WrittenCode, CallView } from '../tables/connected-table-call.tsx';
import { scrollByDelta } from '../ui/overlay-scrollbar.tsx';

interface HiddenTextPasteDialogProps {
  /** The paste that waits for an answer, or `null` when none does. */
  shown: PasteThatWaitsShown | null;
  onAnswered: (nth: number, isToBePasted: boolean) => void;
}
interface HiddenTextPasteCardProps {
  shown: CallToConfirmShown | null;
  onAnswered: (nth: number, isToBeRun: boolean) => void;
}
type GetStyle = (element: Element) => Pick<CSSStyleDeclaration, 'overflowY' | 'scrollPaddingTop' | 'scrollPaddingBottom'>;
type ScrollBox = Pick<Element, 'scrollTop' | 'scrollHeight' | 'clientHeight'>;
export interface BoxOverflowAsked {
  clientHeight: number;
  scrollHeight: number;
  boxHeight: number;
  boxMinHeight: number;
  isFlat: boolean;
}
export function preventRepeatedPress(keyEvent: React.KeyboardEvent<HTMLButtonElement>): void {
  if (keyEvent.repeat && (keyEvent.key === 'Enter' || keyEvent.key === ' ')) keyEvent.preventDefault();
}

export function scrollablesAround(box: HTMLElement, dialog: Element, styleOf: GetStyle): HTMLElement[] {
  let scrollables = [box];
  for (let parent = box.parentElement; parent !== null && dialog.contains(parent); parent = parent.parentElement)
    if (/auto|scroll/.test(styleOf(parent).overflowY)) scrollables.push(parent);
  return scrollables;
}

export function scrollPageHeightOf(scrollable: HTMLElement, styleOf: GetStyle): number {
  let { scrollPaddingTop, scrollPaddingBottom } = styleOf(scrollable),
    padding = [scrollPaddingTop, scrollPaddingBottom]
      .map((value) => Number.parseFloat(value))
      .reduce((total, value) => total + (Number.isNaN(value) ? 0 : value), 0);
  return Math.max(scrollable.clientHeight - padding, scrollable.clientHeight / 2);
}

export function scrollByKeyInDialog(box: HTMLElement | null, keyEvent: React.KeyboardEvent<HTMLElement>, styleOf: GetStyle = getComputedStyle): void {
  if (box === null) return;
  if (keyEvent.ctrlKey || keyEvent.metaKey || keyEvent.altKey) return;
  let pagesToScroll = SCROLL_KEY_STEPS.get(keyEvent.key);
  if (pagesToScroll === void 0) return;
  let scrollables = scrollablesAround(box, keyEvent.currentTarget, styleOf);
  if (scrollables.some((scrollable) => scrollable === keyEvent.target && canScrollFurther(scrollable, pagesToScroll > 0))) return;
  keyEvent.preventDefault();
  let scrollable = scrollableToMove(scrollables, pagesToScroll > 0);
  if (scrollable === void 0) return;
  let pageHeight = scrollPageHeightOf(scrollable, styleOf),
    distance = Math.max(Math.abs(pagesToScroll) * pageHeight, Math.min(SCROLL_EDGE_PX, pageHeight));
  scrollByDelta(scrollable, {
    top: Math.sign(pagesToScroll) * distance,
  });
}

export function watchRowsBoxFit(box: HTMLElement | null): (() => void) | undefined {
  let rowsBox = box?.parentElement ?? null,
    pageWindow = box?.ownerDocument.defaultView ?? null;
  if (box === null || rowsBox === null || pageWindow === null) return;
  let focusHolder = rowsBox.parentElement ?? rowsBox,
    hasFocusCome = !1,
    lastClientHeight = 0,
    fit = () => {
      let wasFlat = box.hasAttribute('data-is-flat'),
        isFlat = doesBoxOverflow({
          clientHeight: rowsBox.clientHeight,
          scrollHeight: rowsBox.scrollHeight,
          boxHeight: box.offsetHeight,
          boxMinHeight: Number.parseFloat(pageWindow.getComputedStyle(box).minHeight),
          isFlat: wasFlat,
        }),
        hasHeightChanged = rowsBox.clientHeight !== lastClientHeight;
      lastClientHeight = rowsBox.clientHeight;
      let focused = box.ownerDocument.activeElement;
      if ((box.toggleAttribute('data-is-flat', isFlat), !hasFocusCome || focused === null)) return;
      let isFocusFlattened = isFlat && !wasFlat && box.contains(focused),
        isFocusOnUnscrolled = focused === rowsBox && rowsBox.scrollHeight <= rowsBox.clientHeight;
      if (isFocusFlattened || isFocusOnUnscrolled)
        focusHolder.focus({
          preventScroll: !0,
        });
      else if (isFlat && (hasHeightChanged || !wasFlat) && focused !== rowsBox && rowsBox.contains(focused))
        focused!.scrollIntoView({
          block: 'nearest',
        });
    },
    observer = new pageWindow.ResizeObserver(fit);
  for (let element of [rowsBox, ...rowsBox.children]) observer.observe(element);
  fit();
  let onFocusCome = () =>
    void pageWindow.requestAnimationFrame(() => {
      if (box.hasAttribute('data-is-flat')) rowsBox.scrollTop = 0;
      hasFocusCome = !0;
    });
  return (
    focusHolder.addEventListener('focusin', onFocusCome, {
      once: !0,
    }),
    () => {
      (observer.disconnect(), focusHolder.removeEventListener('focusin', onFocusCome));
    }
  );
}
export const NO_HIDDEN_TEXT_ROWS: PasteThatWaitsShown = {
  nth: 0,
  rows: [],
};
export const SCROLL_KEY_STEPS = new Map<string, number>([
  ['ArrowDown', 0.1],
  ['ArrowUp', -0.1],
  ['PageDown', 0.9],
  ['PageUp', -0.9],
]);

export const SCROLL_EDGE_PX = 20;
export const canScrollFurther = ({ scrollTop, scrollHeight, clientHeight }: ScrollBox, isDown: boolean): boolean =>
  clientHeight > 0 && (isDown ? scrollTop + clientHeight < scrollHeight - 1 : scrollTop > 0);
export const scrollableToMove = <E extends ScrollBox>(scrollables: E[], isDown: boolean): E | undefined =>
  isDown ? scrollables.findLast((scrollable) => canScrollFurther(scrollable, true)) : scrollables.find((scrollable) => canScrollFurther(scrollable, false));
export const HiddenTextPasteDialog = React.memo(function ({ shown, onAnswered }: HiddenTextPasteDialogProps) {
  let [lastShown, setLastShown] = React.useState(NO_HIDDEN_TEXT_ROWS);
  if (shown !== null && shown !== lastShown) setLastShown(shown);
  let { nth, rows } = shown ?? lastShown;
  let cancelRef = React.useRef<HTMLButtonElement>(null);
  let rowsBoxRef = React.useRef<HTMLDivElement>(null);
  let onOpenChange = React.useCallback(
    (open: boolean) => {
      if (!open) onAnswered(nth, false);
    },
    [nth, onAnswered],
  );
  return <AlertDialog.Root open={shown !== null} onOpenChange={onOpenChange}><Layers.AlertDialog key={nth} initialFocus={cancelRef} onKeyDown={(keyEvent) => scrollByKeyInDialog(rowsBoxRef.current, keyEvent)}><AlertDialog.Title>{sheetMessages.pasteCellsWithHiddenText()}</AlertDialog.Title><AlertDialog.Description render={<div />} className="flex min-h-0 flex-col gap-md"><p>{sheetMessages.cellsContainTextNotShown()}</p><div className="flex min-h-0 flex-col rounded bg-alpha-1"><div ref={rowsBoxRef} className="scroll-fade-y min-h-0 overflow-y-auto p-md"><ul className="flex flex-col gap-sm text-primary">{rows.map(({ key, address, written }) =>
                      <li key={key} className="flex gap-md"><span className="min-w-12 shrink-0 text-secondary tabular-nums">{address}</span><span dir="ltr" className="min-w-0 wrap-anywhere whitespace-pre-wrap"><WrittenCode written={written} /></span></li>,
                    )}</ul></div></div></AlertDialog.Description><AlertDialog.Footer align="end"><AlertDialog.Close render={<Button ref={cancelRef} variant="secondary" data-initial-focus="" onKeyDown={preventRepeatedPress}>{sheetMessages.cancel()}</Button>} /><Button variant="primary" onKeyDown={preventRepeatedPress} onClick={() => onAnswered(nth, true)}>{sheetMessages.pasteAnyway()}</Button></AlertDialog.Footer></Layers.AlertDialog></AlertDialog.Root>;
});

export const doesBoxOverflow = ({ clientHeight, scrollHeight, boxHeight, boxMinHeight, isFlat }: BoxOverflowAsked): boolean =>
  clientHeight - (isFlat ? 2 : 0) < scrollHeight - boxHeight + boxMinHeight;
export const HiddenTextPasteCard = React.memo(function ({ shown, onAnswered }: HiddenTextPasteCardProps) {
  let [lastShown, setLastShown] = React.useState(shown);
  if (shown !== null && shown !== lastShown) setLastShown(shown);
  let call = shown ?? lastShown,
    nth = call?.nth ?? 0,
    cancelRef = React.useRef<HTMLButtonElement>(null),
    callBoxRef = React.useRef<HTMLDivElement>(null),
    isAskedByAgent = call?.isAskedByAgent === !0,
    howOftenItRuns = call?.hasFollowUp === !0 ? connectedTableMessages.mayRunManyTimes() : connectedTableMessages.mayRunTwice(),
    coveredAtFoot = useBottomInsetWhileOpen(shown?.isAskedByAgent === !0, !1),
    style = React.useMemo(
      (): React.CSSProperties & Record<'--sheet-covered-at-foot', string> => ({
        '--sheet-covered-at-foot': `${coveredAtFoot}px`,
      }),
      [coveredAtFoot],
    ),
    onOpenChange = React.useCallback(
      (open: boolean) => {
        if (!open) onAnswered(nth, !1);
      },
      [nth, onAnswered],
    );
  return <AlertDialog.Root open={shown !== null} onOpenChange={onOpenChange}><Layers.AlertDialog key={nth} className={`sheet-dialog-unfaded-in-safari ${isAskedByAgent && coveredAtFoot > 0 ? 'sheet-dialog-above-cover' : ''}`} style={style} initialFocus={cancelRef} onKeyDown={(keyEvent) => scrollByKeyInDialog(callBoxRef.current, keyEvent)}><AlertDialog.Title>{connectedTableMessages.runWithYourAccess()}</AlertDialog.Title><AlertDialog.Description ref={watchRowsBoxFit} render={<div />} className="group/box scroll-fade-y -mx-1 -mb-1 flex min-h-32 flex-col gap-md overflow-y-auto px-1 pb-1 data-is-flat:shrink-0 data-is-flat:overflow-visible"><p>{connectedTableMessages.whoSees()}</p>{call?.isMarkedReadOnly === !1
                ? <Banner variant="warning" role="none">{connectedTableMessages.mayChangeData()}{' '}{howOftenItRuns}</Banner>
                : <p>{howOftenItRuns}</p>}{call !== null &&
                <div ref={callBoxRef} className="scroll-fade-y flex min-h-32 flex-col gap-sm overflow-y-auto group-data-is-flat/box:shrink-0 group-data-is-flat/box:overflow-visible"><h3 dir="auto" className="text-body-semibold wrap-anywhere text-primary"><WrittenCode written={call.call.title} /></h3><CallView call={call.call} /></div>}</AlertDialog.Description><AlertDialog.Footer align="end"><AlertDialog.Close render={<Button ref={cancelRef} variant="secondary" data-initial-focus="" onKeyDown={preventRepeatedPress}>{sheetMessages.cancel()}</Button>} /><Button variant="primary" onKeyDown={preventRepeatedPress} onClick={() => onAnswered(nth, !0)}>{connectedTableMessages.run()}</Button></AlertDialog.Footer><SettledAnnouncer words={shown?.isAskedByAgent === !0 && connectedTableMessages.agentAsksToRefresh()} timesSaid={nth} inPageOf={cancelRef} /></Layers.AlertDialog></AlertDialog.Root>;
});
