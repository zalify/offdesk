import { Dialog } from '../kit/dialog.tsx';
import { Layers } from '../ui/repeated-key-guards.tsx';
import { Button } from '../kit/button.tsx';
import * as React from 'react';
import { whyNoAgentForImport, isImportPlanComing, openImportQuestionIds, openImportQuestionCount } from './import-review.ts';
import {
  hasFirstPlanFailed,
  isFirstPlanLeftUndone,
  IMPORT_FILE_NAME_MAX_CHARS,
  noRoomForImportWords,
  createTypedKeeper,
  ImportProposalOrError,
  AgentReadingMark,
  importStageWords,
  isWishLeftUndone,
  WishOutcomeLine,
  WishToAgentComposer,
} from './wish-to-agent.tsx';
import { importReviewMessages, agentUnavailableForImportWords, csvFileMessages } from './csv-file.tsx';
import {
  previewBeingReadLabel,
  readyToApplyWords,
  PICTURE_BOX_CLASS,
  SCROLLS_AROUND_PICTURE_ATTRIBUTE,
  importDialogLabels,
} from './import-picture.tsx';
import { truncateToCleanText } from './import-basics.ts';
import { importRecordCount } from './bring-in.ts';
import { useCompactLayout } from '../app/media-queries.ts';
import { focusIfStillWanted, pendingFocusTarget } from './picture-lines-and-focus.ts';
import { useFocusRescue } from '../ui/focus-rescue.ts';
import {
  PICTURE_BOX_ENABLED_BUTTONS_SELECTOR,
  IMPORT_PANE_ENABLED_BUTTONS_SELECTOR,
  ImportReviewInDialog,
  SettledAnnouncer,
} from './review-in-dialog.tsx';
import { watchCompositionAfterFocus } from '../ui/toolbar-tooltip.tsx';
import { isImportWithoutRoom } from '../chips/calendar-under-cell.tsx';
import { ContentsBox } from '../ui/contents-box.tsx';
import { ChooseFilePane } from './choose-file-pane.tsx';
import { sheetMessages } from '../i18n/sheet-messages.ts';
import { DiscardImportDialog } from './discard-import-dialog.tsx';
import type { DialogPopupProps } from '../kit/dialog.tsx';
import type { ChatComposerEditorHandle } from '../kit/chat-composer.tsx';
import type { FileAwaited, ImportFile, ImportOfAFile } from '../state/initial-state.ts';
import type { ImportChangeByHand } from '../state/event-reducer.ts';
import type { ChooseFilePaneProps } from './choose-file-pane.tsx';
import type { ImportOnGridDialog } from './import-on-grid.tsx';
import type { GiveFocus } from './picture-lines-and-focus.ts';
/** What the import dialog says of the import, so that it says it again only when the import has moved on. */
export interface ImportSayable {
  table: ImportFile;
  plansHeardCount: number;
  isAwaited: boolean;
}
/** What the import dialog last said, of what, and how many times. */
export interface ImportSaid {
  of: ImportSayable | null;
  words: string | false;
  times: number;
}
export interface ImportDialogProps extends ImportOnGridDialog {
  importOfAFile: ImportOfAFile | null;
  fileAwaited: FileAwaited | null;
  onKept: () => void;
  onFileAsked: () => void;
  onFileDropped: ChooseFilePaneProps['onDropped'];
  chooseButtonRef: React.RefObject<HTMLElement | null>;
  isKeyboardLeftOutside: () => boolean;
  wasKeyPressedLast: () => boolean;
  onCaretOwed: GiveFocus;
  onAnswered: (questionId: string, optionIndex: number) => void;
  onChangedByHand: (change: ImportChangeByHand) => void;
  onKindsWanted: (columnIndex: number) => void;
  onWished: (wish: string) => void;
  onAskedAgain: () => void;
  onAwaitedNoLonger: () => void;
}
export function wordOfAgentForImport(open: ImportOfAFile) {
  let wasStopped = open.agent.kind === 'wasStopped';
  let whyNoAgent = whyNoAgentForImport(open);
  if ((hasFirstPlanFailed(open) && !wasStopped) || isFirstPlanLeftUndone(open)) return importReviewMessages.firstPlanFailed();
  if (wasStopped) return importReviewMessages.stopped();
  return whyNoAgent === null ? null : agentUnavailableForImportWords(whyNoAgent);
}
export function importSummaryWords(open: ImportOfAFile, isWordOfAgentShown: boolean) {
  if (isImportPlanComing(open) || isWordOfAgentShown)
    return previewBeingReadLabel(truncateToCleanText(open.table.fileName, IMPORT_FILE_NAME_MAX_CHARS));
  let outcomeHeard =
    noRoomForImportWords(open) ??
    readyToApplyWords(open.newSheet.name, importRecordCount(open), openImportQuestionIds(open).length);
  let wordOfAgent = wordOfAgentForImport(open);
  return wordOfAgent === null ? outcomeHeard : [wordOfAgent, outcomeHeard].join(' ');
}
export const isWishComposerShown = (open: ImportOfAFile) =>
  isImportPlanComing(open) || (open.isPlanByAgent && open.agent.kind !== 'isNotToBeHad');
export const importDialogPopupSize = (hasImport: boolean): Pick<DialogPopupProps, 'size' | 'className'> => ({
  size: hasImport ? '3xl' : '2xl',
  className: `${hasImport ? 'max-h-[64rem] max-w-[110rem]' : 'max-h-[37.5rem] max-[640px]:max-h-[64rem]'} h-[calc(100dvh-max(4rem,2*var(--desktop-titlebar-inset,0px)))] w-[calc(100vw-4rem)] overflow-hidden max-[640px]:h-[calc(100dvh-max(1rem,2*var(--desktop-titlebar-inset,0px)))] max-[640px]:w-[calc(100vw-1rem)]`,
});
export const importDialogCloseKind = (isEscapeKey: boolean, isKeyRepeat: boolean, isOnGrid: boolean) =>
  isKeyRepeat ? 'stays' : isEscapeKey || isOnGrid ? 'isEscaped' : 'isDropped';
export const isPictureBoxElement = (element: (EventTarget & Partial<Pick<Element, 'classList'>>) | null) => element?.classList?.contains(PICTURE_BOX_CLASS) === true;
export const IMPORT_SAID_AT_START: ImportSaid = {
  of: null,
  words: false,
  times: 0,
};
export const canImportBeConfirmed = (open: ImportOfAFile) =>
  !isImportPlanComing(open) && importRecordCount(open) > 0 && open.newSheet.hasRoom;
export const ImportDialog = React.memo(function ({
  importOfAFile,
  fileAwaited,
  onConfirmed,
  onDropped,
  onEscaped,
  onKept,
  onFileAsked,
  onFileDropped,
  chooseButtonRef,
  isKeyboardLeftOutside,
  wasKeyPressedLast,
  onCaretOwed,
  onGrid,
  ...dialogProps
}: ImportDialogProps) {
  let [lastImport, setLastImport] = React.useState<ImportOfAFile | null>(null);
  if (importOfAFile !== null && importOfAFile !== lastImport) setLastImport(importOfAFile);
  if (fileAwaited !== null && lastImport !== null) setLastImport(null);
  let importShown = importOfAFile ?? lastImport;
  let [fileAwaitedShown, setFileAwaitedShown] = React.useState(fileAwaited);
  if (fileAwaited !== null && fileAwaited !== fileAwaitedShown) setFileAwaitedShown(fileAwaited);
  let keepButtonRef = React.useRef<HTMLElement>(null);
  let isOpen = importOfAFile !== null;
  let [onGridShown, setOnGridShown] = React.useState(onGrid);
  if ((isOpen || fileAwaited !== null) && onGridShown !== onGrid) setOnGridShown(onGrid);
  let isOnGrid = onGridShown !== null;
  let isCompact = useCompactLayout();
  let caretOwedToPopupRef = React.useRef(false);
  let giveCaretBack = React.useCallback(
    (element: HTMLElement) => {
      caretOwedToPopupRef.current = element === popupRef.current;
      onCaretOwed(element);
    },
    [onCaretOwed],
  );
  let isRevealPlaying = onGridShown !== null && onGridShown.columnsRevealed !== null;
  let isKeepButtonFirst = importOfAFile !== null && canImportBeConfirmed(importOfAFile);
  let firstFocusTarget = () => (isKeepButtonFirst ? keepButtonRef.current : popupRef.current);
  let scrollToKeepButton = () => {
    let scroller = keepButtonRef.current?.closest(`[${SCROLLS_AROUND_PICTURE_ATTRIBUTE}]`);
    scroller?.scrollTo({
      top: scroller.scrollHeight,
    });
  };
  let focusElement = (element: HTMLElement | null) => {
    caretOwedToPopupRef.current = element !== null && element === popupRef.current;
    let isFocusVisible = !caretOwedToPopupRef.current && wasKeyPressedLast();
    element?.focus({
      preventScroll: true,
      focusVisible: isFocusVisible,
    });
    if (caretOwedToPopupRef.current || element === null || element.ownerDocument.activeElement !== element) return;
    if (element === keepButtonRef.current) scrollToKeepButton();
    else if (isCompact)
      element.scrollIntoView({
        block: 'nearest',
      });
  };
  let wasKeepButtonFirstRef = React.useRef(false);
  let wasReadyRef = React.useRef(false);
  React.useLayoutEffect(() => {
    let hasKeepButtonBecomeFirst = isKeepButtonFirst && !wasKeepButtonFirstRef.current;
    wasKeepButtonFirstRef.current = isKeepButtonFirst;
    let isReadyNow = importOfAFile !== null && !isImportPlanComing(importOfAFile);
    let hasBecomeReady = isReadyNow && !wasReadyRef.current;
    wasReadyRef.current = isReadyNow;
    let [popup, keepButtonElement] = [popupRef.current, keepButtonRef.current];
    if ((!hasKeepButtonBecomeFirst && !hasBecomeReady) || !caretOwedToPopupRef.current) return;
    if (popup === null || popup.ownerDocument.activeElement !== popup) return;
    if (hasBecomeReady) scrollToKeepButton();
    if (hasKeepButtonBecomeFirst && !focusIfStillWanted(keepButtonElement, isKeyboardLeftOutside, giveCaretBack)) focusElement(keepButtonElement);
  });
  let tableRef = React.useRef(importOfAFile?.table ?? null);
  React.useLayoutEffect(() => {
    let table = importOfAFile?.table ?? null;
    let hasTableChanged = table !== null && tableRef.current !== null && table !== tableRef.current;
    tableRef.current = table;
    let keepButtonElement = keepButtonRef.current;
    if (hasTableChanged && !isKeepButtonFirst && keepButtonElement?.ownerDocument.activeElement === keepButtonElement)
      focusElement(popupRef.current);
  });
  let wasOpenRef = React.useRef(false);
  let isFileAwaited = fileAwaited !== null;
  React.useLayoutEffect(() => {
    let focusTarget = isOpen ? firstFocusTarget() : chooseButtonRef.current;
    let hasOpened = isOpen !== wasOpenRef.current && (isOpen || isFileAwaited);
    wasOpenRef.current = isOpen;
    if (hasOpened && !focusIfStillWanted(focusTarget, isKeyboardLeftOutside, giveCaretBack)) focusElement(focusTarget);
  });
  let wasOnGridRef = React.useRef(isOnGrid);
  React.useLayoutEffect(() => {
    if (wasOnGridRef.current === isOnGrid) return;
    wasOnGridRef.current = isOnGrid;
    let focusTarget = firstFocusTarget();
    if (isOpen && !focusIfStillWanted(focusTarget, isKeyboardLeftOutside, giveCaretBack)) focusElement(focusTarget);
  });
  let popupRef = React.useRef<HTMLDivElement>(null);
  let wishFieldRef = React.useRef<ChatComposerEditorHandle>(null);
  let wishButtonsRef = React.useRef<HTMLDivElement>(null);
  let leftUndoneRef = React.useRef<HTMLOutputElement>(null);
  let [typedKeeper] = React.useState(createTypedKeeper);
  let isCaretInWishFieldRef = React.useRef(false);
  let isCaretInWishAreaRef = React.useRef(false);
  let wasCompactRef = React.useRef(isCompact);
  React.useLayoutEffect(() => {
    if (wasCompactRef.current === isCompact) return;
    wasCompactRef.current = isCompact;
    let wishField = wishFieldRef.current?.getElement();
    if (!isCaretInWishFieldRef.current || wishField === null || wishField === undefined) return;
    isCaretInWishFieldRef.current = false;
    let { activeElement, body } = wishField.ownerDocument;
    if (activeElement !== null && activeElement !== body) return;
    wishField.focus({
      preventScroll: true,
    });
    if (isCompact)
      wishField.scrollIntoView({
        block: 'nearest',
      });
    if (wishField instanceof HTMLTextAreaElement) wishField.setSelectionRange(wishField.value.length, wishField.value.length);
  }, [isCompact]);
  let focusRescueProps = useFocusRescue(() => {
    let pictureBoxButton = popupRef.current?.querySelector<HTMLElement>(PICTURE_BOX_ENABLED_BUTTONS_SELECTOR);
    let paneButton = [...(popupRef.current?.querySelectorAll<HTMLElement>(IMPORT_PANE_ENABLED_BUTTONS_SELECTOR) ?? [])].find(
      (button) => button.getClientRects().length > 0,
    );
    let wishTarget = isCaretInWishAreaRef.current
      ? ((isCompact ? null : wishFieldRef.current?.getElement()) ?? leftUndoneRef.current)
      : null;
    isCaretInWishAreaRef.current = false;
    let focusTarget =
      wishTarget ??
      pictureBoxButton ??
      wishButtonsRef.current?.querySelector('button') ??
      (isCompact ? paneButton : null) ??
      wishFieldRef.current?.getElement() ??
      paneButton;
    if (focusTarget === undefined) return;
    focusTarget.focus({
      preventScroll: true,
    });
    if (isCompact)
      focusTarget.scrollIntoView({
        block: 'nearest',
      });
    watchCompositionAfterFocus(focusTarget);
  });
  React.useEffect(() => {
    if (!isOnGrid || !isOpen) return;
    let onMouseDown = (event: MouseEvent) => {
      if (!isPictureBoxElement(event.target)) return;
      event.preventDefault();
      caretOwedToPopupRef.current = false;
      popupRef.current?.focus({
        preventScroll: true,
        focusVisible: false,
      });
    };
    document.addEventListener('mousedown', onMouseDown, true);
    return () => document.removeEventListener('mousedown', onMouseDown, true);
  }, [isOnGrid, isOpen]);
  let caretBeforeDiscardRef = React.useRef<HTMLElement | null>(null);
  let whatHasCaretAfterDiscard = React.useCallback(() => {
    let caretTarget = pendingFocusTarget(
      caretBeforeDiscardRef.current,
      isOpen ? popupRef.current : null,
      isKeyboardLeftOutside,
      onCaretOwed,
    );
    if (caretTarget === false || caretTarget.tabIndex >= 0) return caretTarget;
    caretTarget.focus({
      preventScroll: true,
    });
    return false;
  }, [isOpen, isKeyboardLeftOutside, onCaretOwed]);
  let leftToCheckId = React.useId();
  let hasSettingsLeftToCheck = importShown !== null && !isImportPlanComing(importShown) && openImportQuestionCount(importShown) > 0;
  let warningId = React.useId();
  let warning = importShown === null ? null : noRoomForImportWords(importShown);
  let describedBy = [...(warning === null ? [] : [warningId]), ...(hasSettingsLeftToCheck ? [leftToCheckId] : [])];
  let keepArea = (open: ImportOfAFile) =>
    <>{hasSettingsLeftToCheck &&
          <span id={leftToCheckId} hidden>{importReviewMessages.settingsLeftToCheck(openImportQuestionCount(open))}</span>}{warning !== null &&
          <span id={warningId} hidden>{warning}</span>}{keepButton(open)}</>;
  let keepButton = (open: ImportOfAFile) =>
    <Button ref={keepButtonRef} variant="primary" aria-disabled={!canImportBeConfirmed(open)} aria-describedby={describedBy.length > 0 ? describedBy.join(' ') : undefined} className={`min-w-28 flex-none ${canImportBeConfirmed(open) ? '' : 'opacity-50'}`} onKeyDown={(event) => {
        if (event.repeat && (event.key === 'Enter' || event.key === ' ')) event.preventDefault();
      }} onClick={() => {
        if (canImportBeConfirmed(open)) onConfirmed(open.plansHeardCount);
      }}>{importDialogLabels.apply()}</Button>;
  let sayable: ImportSayable | null =
    importOfAFile === null || !isOnGrid
      ? null
      : {
          table: importOfAFile.table,
          plansHeardCount: importOfAFile.plansHeardCount,
          isAwaited: isImportPlanComing(importOfAFile) || isRevealPlaying,
        };
  let [saidState, setSaidState] = React.useState(IMPORT_SAID_AT_START);
  let isSameSaid =
    saidState.of?.table === sayable?.table &&
    saidState.of?.plansHeardCount === sayable?.plansHeardCount &&
    saidState.of?.isAwaited === sayable?.isAwaited;
  let summaryWords = importOfAFile !== null && isOnGrid && importSummaryWords(importOfAFile, isRevealPlaying);
  if (isSameSaid && saidState.words !== false && saidState.words !== summaryWords)
    setSaidState({
      ...saidState,
      words: false,
    });
  if (!isSameSaid)
    setSaidState({
      of: sayable,
      words: summaryWords,
      times: saidState.times + (sayable?.isAwaited === true && saidState.of?.table === sayable.table ? 0 : 1),
    });
  return <Dialog.Root open={isOpen || fileAwaited !== null} disablePointerDismissal={isOpen} onOpenChange={(willOpen, { reason, event }) => {
      if (willOpen) return;
      let isKeyRepeat = event instanceof KeyboardEvent && event.repeat;
      let closeKind = importDialogCloseKind(reason === 'escape-key', isKeyRepeat, isOnGrid);
      if (closeKind === 'stays') return;
      if (closeKind === 'isDropped') return onDropped();
      const activeElement = popupRef.current?.ownerDocument.activeElement;
      const isCaretInPopup = activeElement instanceof HTMLElement && popupRef.current?.contains(activeElement) === true;
      caretBeforeDiscardRef.current = isCaretInPopup ? activeElement : null;
      return onEscaped(isOnGrid && (typedKeeper.last()?.wish.trim() ?? '') !== '');
    }} onOpenChangeComplete={(isOpenAfter) => {
      if (isOpenAfter) return;
      setLastImport(null);
      setFileAwaitedShown(null);
    }}><Layers.Dialog ref={popupRef} {...importDialogPopupSize(importShown !== null)} onPointerDownCapture={() => void (caretOwedToPopupRef.current = false)} initialFocus={() => {
        if (isOpen) {
          let focusTarget = firstFocusTarget();
          if (!focusIfStillWanted(focusTarget, isKeyboardLeftOutside, giveCaretBack)) focusElement(focusTarget);
          return false;
        }
        let chooseButton = chooseButtonRef.current;
        let focusOptions = {
          preventScroll: true,
          focusVisible: (fileAwaited?.refusedCount ?? 0) > 0 ? wasKeyPressedLast() : fileAwaited?.isAskedByKey === true,
        };
        chooseButton?.focus(focusOptions);
        if (chooseButton?.ownerDocument.activeElement !== chooseButton) chooseButton?.focus(focusOptions);
        return false;
      }}>{importShown !== null &&
          onGridShown !== null &&
          (<div role="presentation" className={`flex min-h-0 flex-1 flex-col ${isCompact ? '-mx-[var(--ui-pad-xl)] -mb-[var(--ui-pad-xl)] overflow-y-auto px-xl pb-xl' : ''}`} {...{
              [SCROLLS_AROUND_PICTURE_ATTRIBUTE]: isCompact || undefined,
            }} {...focusRescueProps}><Dialog.Header className="mb-0 after:hidden">{importDialogLabels.importCsv()}</Dialog.Header><ImportReviewInDialog open={importShown} isInTabs={isCompact} picture={isOpen ? onGridShown.picture : null} zoom={onGridShown.zoom} proposal={<ImportProposalOrError form={onGridShown} />} errorForPicture={onGridShown.cannotBeDrawn
                  ? importReviewMessages.previewNotShown()
                  : onGridShown.proposal === null && isImportWithoutRoom(importShown)
                    ? csvFileMessages.noRoom()
                    : null} whyNot={warning} shimmer={onGridShown.shimmer} columnsRevealed={onGridShown.columnsRevealed} lastRow={onGridShown.lastRow} hasPictureLinesUnfolded={onGridShown.hasLinesUnfolded} onRoomMeasured={onGridShown.onRoomMeasured} keepButton={keepArea(importShown)} agentAtWork={<AgentReadingMark>{importStageWords(importShown)}</AgentReadingMark>} agentAtWorkInWords={importStageWords(importShown)} wishToAgent={isWishComposerShown(importShown) || isWishLeftUndone(importShown)
                    ? (<ContentsBox onFocus={(event) => {
                          let target: EventTarget = event.target;
                          isCaretInWishAreaRef.current = true;
                          isCaretInWishFieldRef.current = target === wishFieldRef.current?.getElement();
                        }} onBlur={() => {
                          isCaretInWishAreaRef.current = false;
                          isCaretInWishFieldRef.current = false;
                        }}><WishOutcomeLine open={importShown} leftUndoneRef={leftUndoneRef} />{isWishComposerShown(importShown) &&
                            <div className="px-px"><WishToAgentComposer open={importShown} typedKept={typedKeeper} fieldRef={wishFieldRef} buttonsRef={wishButtonsRef} onWished={dialogProps.onWished} onAwaitedNoLonger={dialogProps.onAwaitedNoLonger} /></div>}</ContentsBox>)
                    : null} onDiscarded={onDropped} wordOfAgent={wordOfAgentForImport(importShown)} onAskedAgain={hasFirstPlanFailed(importShown) ? dialogProps.onAskedAgain : null} onKindsWanted={dialogProps.onKindsWanted} onAnswered={dialogProps.onAnswered} onChangedByHand={dialogProps.onChangedByHand} onColumnsPointedAt={onGridShown.onColumnsPointedAt} onNoRowPointedAt={onGridShown.onNoRowPointedAt} onColumnWanted={onGridShown.onColumnWanted} onRowWanted={onGridShown.onRowWanted} firstTextCells={onGridShown.firstTextCells} columnsUnfolded={onGridShown.columnsUnfolded} onLeftOutShown={onGridShown.onLeftOutShown} /></div>)}{importShown === null &&
          fileAwaitedShown !== null &&
          <><Dialog.Header>{importReviewMessages.titleWithNoFile()}</Dialog.Header><ChooseFilePane fileAwaited={fileAwaitedShown} chooseRef={chooseButtonRef} onChoose={onFileAsked} onDropped={onFileDropped} /><Dialog.Footer align="end"><Dialog.Close render={<Button variant="secondary">{sheetMessages.cancel()}</Button>} /></Dialog.Footer></>}<DiscardImportDialog isAsked={importOfAFile?.isDiscardAsked === true} whatHasCaretAfter={whatHasCaretAfterDiscard} onKept={onKept} onDropped={onDropped} /><SettledAnnouncer words={saidState.words} timesSaid={saidState.times} inPageOf={popupRef} /></Layers.Dialog></Dialog.Root>;
});
