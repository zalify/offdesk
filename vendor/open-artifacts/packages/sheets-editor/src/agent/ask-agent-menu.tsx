import { ContextMenu } from '../kit/context-menu.tsx';
import { connectedTableMessages } from '../tables/connected-table-messages.ts';
import { newChartTitle } from '../charts/chart-words.ts';
import { chartAskPayload, INSERT_CHART_LABEL } from '../charts/chart-offers.ts';
import { Spinner } from '../kit/spinner.tsx';
import { hasUnshownCharacters, cleanAskWords } from './chat-with-agent.ts';
import type { ChatWithAgent } from './chat-with-agent.ts';
import type { ErrorExplanation } from '../messages/formula-errors.ts';
import type { ErrorsToTellOfSelection } from '../formulas/errors-to-tell.ts';
import type { SheetController } from '../state/controller.ts';
import type { PageView } from '../view/page-view.ts';
import type { SelectionForAgent } from '../state/initial-state.ts';
import type { PlaceOfKeyboard } from './added-to-message-notices.tsx';
import type * as React from 'react';
import { errorExplanationWords } from '../messages/formula-errors.ts';
import { fixErrorsLabel } from '../i18n/change-labels.ts';
import { ASK_AGENT_TO_FIX_LABEL } from '../formulas/fix/errors-offer.tsx';
import { MenuItemWithWhyOff } from '../ui/menu-item-why-off.tsx';
import { oneRangeNeededText } from '../i18n/notice-labels.ts';
import { filterMessages, sortMessages } from '../tables/filter-messages.ts';
import { sheetMessages } from '../i18n/sheet-messages.ts';
/** A cell in error as the agent is told of it: its address, the error, why it shows, and that in words. */
export interface ErrorToldToAgent {
  cell: string;
  error: ErrorExplanation['code'];
  why: ErrorExplanation['tell'];
  explanation: string;
}
/** The errors of the selection the agent is told of, and how many were left out to keep them short. */
export interface ErrorsToldToAgent {
  errors?: ErrorToldToAgent[];
  errorsLeftOut?: number;
}
/** What of the store asks the agent to fix the selection. */
type ControllerToFixSelection = Pick<SheetController, 'getView' | 'errorCountInSelection' | 'errorsToTellOfSelection'>;
/** What of the store asks for fixes on the page. */
type ControllerToFix = Pick<SheetController, 'getView' | 'dispatch' | 'isEventUnfinished'>;
/** Which fix the menu offers: of the active cell, of the selected cells, one yet to be known, or none. */
export type FixOfferInMenu = 'ofActiveCell' | 'ofSelectedCells' | 'yetToBeKnown' | null;
/** What the person may do that bears on fixes in the menu. */
export interface AccessToFix {
  canPersonEdit: boolean;
  isChatToBeHad: boolean | null;
}
/** Whether a menu item is in, held as it was while the menu stays open. */
export interface MenuItemLatch {
  isMenuOpen: boolean;
  isIn: boolean;
}
interface AskAgentMenuItemsProps {
  isIn: boolean;
  isMenuOfContextBar: boolean;
  canAttach: boolean;
  isOneRangeNeeded: boolean;
  isCutByOwnFilters: boolean;
  isCutByOwnSort: boolean;
  doCellsShowError: boolean;
  isPointerCoarse: boolean;
  /** Whether the item for a comment comes right after, so no separator goes between them. */
  isBesideComment?: boolean;
  onAsked: (doCellsShowError: boolean) => void;
  onFixAsked?: (() => void) | null;
  isFixYetToBeKnown?: boolean;
}
export function errorsToTellAgent(errorsOfSelection: ErrorsToTellOfSelection | null, canEdit: boolean): ErrorsToldToAgent {
  if (errorsOfSelection === null) return {};
  let errors = errorsOfSelection.errors.map(({ cell, reason: { code, tell } }): ErrorToldToAgent => {
    let why = tell !== null && hasUnshownCharacters(JSON.stringify(tell)) ? null : tell;
    let explanation = cleanAskWords(
      errorExplanationWords(
        {
          code,
          tell: why,
        },
        canEdit,
      ),
    );
    return {
      cell,
      error: code,
      why,
      explanation,
    };
  });
  let bytesOf = (count: number) => new TextEncoder().encode(JSON.stringify(errors.slice(0, count))).length;
  let keptCount = errors.length;
  while (keptCount > 0 && bytesOf(keptCount) > MAX_ERRORS_BYTES_FOR_AGENT) keptCount -= 1;
  let leftOutCount = errorsOfSelection.leftOut + errors.length - keptCount;
  return {
    errors: errors.slice(0, keptCount),
    ...(leftOutCount === 0
      ? {}
      : {
          errorsLeftOut: leftOutCount,
        }),
  };
}
export function askAgentToFixSelection(
  chat: Pick<ChatWithAgent, 'openWithWhatWasPressed'>,
  controller: ControllerToFixSelection,
): Promise<boolean> {
  let { selectionByAddress, viewOnlyBecause } = controller.getView();
  if (selectionByAddress === null) return Promise.resolve(false);
  return chat.openWithWhatWasPressed(
    fixErrorsLabel(controller.errorCountInSelection()),
    selectionByAddress,
    ASK_AGENT_TO_FIX_LABEL,
    errorsToTellAgent(controller.errorsToTellOfSelection(), viewOnlyBecause !== 'readOnly'),
  );
}
export function askAgentAboutSelection(
  chat: Pick<ChatWithAgent, 'openAboutCells' | 'openWithWhatWasPressed'>,
  controller: ControllerToFixSelection & Pick<SheetController, 'isEventUnfinished'>,
  mayAskToFix: boolean,
): Promise<boolean> {
  let view = controller.getView();
  let selectionByAddress = view.selectionByAddress;
  if (selectionByAddress === null) return Promise.resolve(false);
  return mayAskToFix && view.viewOnlyBecause !== 'readOnly' && doesSelectionShowError(view) && !controller.isEventUnfinished()
    ? askAgentToFixSelection(chat, controller)
    : chat.openAboutCells(selectionByAddress).then(() => false);
}
export function askFixInPlace(controller: ControllerToFix, cardOf: string | null): boolean {
  if (controller.getView().noticeOfNoFix !== null)
    controller.dispatch({
      kind: 'noticeOfNoFixPutAway',
    });
  controller.dispatch({
    kind: 'fixInPlaceAsked',
    cardOf,
  });
  let { formulaFromWords, noticeOfNoFix } = controller.getView();
  return controller.isEventUnfinished() || formulaFromWords.stage?.kind === 'asked' || noticeOfNoFix !== null;
}
export function fixOfferInMenu(
  view: Pick<
    PageView,
    'canActiveCellBeFixedHere' | 'selectionByAddress' | 'fixesOfSelectedCells' | 'isFixOfActiveCellYetToBeKnown' | 'doesFixWaitForCalculation'
  >,
  access: AccessToFix,
): FixOfferInMenu {
  if (!access.canPersonEdit) return null;
  if (view.canActiveCellBeFixedHere) return 'ofActiveCell';
  let fixesOfSelectedCells = view.selectionByAddress === null ? null : view.fixesOfSelectedCells;
  if (fixesOfSelectedCells === 'offered') return 'ofSelectedCells';
  return (view.isFixOfActiveCellYetToBeKnown || fixesOfSelectedCells === 'undecided') && !(view.doesFixWaitForCalculation && access.isChatToBeHad)
    ? 'yetToBeKnown'
    : null;
}
export function AskAgentMenuItems({
  isIn,
  isMenuOfContextBar,
  canAttach,
  isOneRangeNeeded,
  isCutByOwnFilters,
  isCutByOwnSort,
  doCellsShowError,
  isPointerCoarse,
  isBesideComment = !1,
  onAsked,
  onFixAsked = null,
  isFixYetToBeKnown = !1,
}: AskAgentMenuItemsProps) {
  if (!isIn || isMenuOfContextBar) return null;
  let canAsk = !isFixYetToBeKnown && (canAttach || onFixAsked !== null),
    isAsk = onFixAsked === null && !isFixYetToBeKnown;
  return <><MenuItemWithWhyOff icon={isAsk ? 'Chats' : 'Wrench'} disabled={!canAsk} {...(!canAsk &&
          !isOneRangeNeeded && {
            'data-keeps-highlight': '',
          })} whyOff={isOneRangeNeeded
          ? oneRangeNeededText('askAgent')
          : isCutByOwnFilters && isCutByOwnSort && !isFixYetToBeKnown
            ? sortMessages.sortAndFilterCutCellsForAgent()
            : isCutByOwnFilters && !isFixYetToBeKnown
              ? filterMessages.filterCutsCellsForAgent()
              : isCutByOwnSort && !isFixYetToBeKnown
                ? sortMessages.sortCutsCellsForAgent()
                : null} isPointerCoarse={isPointerCoarse} onClick={onFixAsked ?? (() => onAsked(doCellsShowError))}>{isAsk ? askAgentMenuLabel(doCellsShowError) : sheetMessages.fixWithAgent()}</MenuItemWithWhyOff>{!isBesideComment && <ContextMenu.Separator />}</>;
}

/** The number (from 1) of the formula column of the records the active cell's error is in, when it shows an error. */
export function askFixErrorOfActiveCell(
  view: Pick<PageView, 'recordsOfTable' | 'selectedInTable' | 'errorOfActiveCell' | 'selectedRange' | 'calculating'>,
): number | null {
  let { recordsOfTable, selectedInTable } = view,
    columnAt = recordsOfTable?.columns.findIndex((column) => column.columnId === selectedInTable?.active?.columnId);
  return view.errorOfActiveCell !== null &&
    doesSelectionShowError(view) &&
    recordsOfTable?.columns[columnAt ?? -1]?.isFilledByFormula === !0
    ? (columnAt ?? 0) + 1
    : null;
}

/** Whether the range asked of the agent shows: always for a selection by address, else only while it can be asked. */
export function rangeAskedOfAgent(
  view: Pick<
    PageView,
    | 'selectionByAddress'
    | 'isOneRangeNeeded'
    | 'isSelectionCutByOwnFilters'
    | 'isSelectionCutByOwnSort'
    | 'isAddressBoxDrawn'
    | 'viewOnlyBecause'
    | 'saving'
  >,
  isEventUnfinished: boolean,
): boolean {
  if (view.selectionByAddress !== null || view.isOneRangeNeeded) return isEventUnfinished;
  return (
    !(
      view.isSelectionCutByOwnFilters ||
      view.isSelectionCutByOwnSort ||
      !view.isAddressBoxDrawn ||
      view.viewOnlyBecause !== null ||
      (view.saving !== 'saving' && view.saving !== 'allSaved')
    ) &&
    (isEventUnfinished || view.saving === 'saving')
  );
}

/** What the selected records are taken to the chat for: to fix the error in them, for a chart, or to ask about them as they are. */
export type AskOfSelectedRecords = 'fix' | 'chart' | 'about';
/** Takes the selected records of a connected table to the chat, as asked. */
export function askAgentOfSelection(
  chat: Pick<ChatWithAgent, 'openAboutFormulaColumn' | 'openAboutRecords'>,
  controller: Pick<SheetController, 'getView' | 'isEventUnfinished'>,
  asked: AskOfSelectedRecords,
): Promise<boolean> {
  let view = controller.getView(),
    { selectionInTable, errorOfActiveCell } = view;
  if (selectionInTable === null) return Promise.resolve(!1);
  let formulaColumnNumber = asked === 'fix' && !controller.isEventUnfinished() ? askFixErrorOfActiveCell(view) : null;
  if (formulaColumnNumber !== null && errorOfActiveCell !== null)
    return chat.openAboutFormulaColumn(connectedTableMessages.errorInFormulaColumn(), {
      formulaColumnNumber,
      error: errorOfActiveCell.code,
      sheetNumber: selectionInTable.sheetNumber,
    });
  return asked === 'chart'
    ? chat.openAboutRecords(newChartTitle('any', ''), selectionInTable, {
        ...chartAskPayload('any', ''),
        pressed: INSERT_CHART_LABEL,
      })
    : chat.openAboutRecords(connectedTableMessages.connectedTable(), selectionInTable, {});
}

/** Shuts the menu and asks for the fix of the active cell in place. */
export function askFixOfCellShut(controller: ControllerToFix, closeMenu: () => void): void {
  (closeMenu(), askFixInPlace(controller, null));
}

/** Shuts the menu and asks for fixes of the selected cells. */
export function askFixesOfSelection(controller: Pick<SheetController, 'dispatch'>, closeMenu: () => void): void {
  (closeMenu(),
    controller.dispatch({
      kind: 'fixesOfSelectedCellsAsked',
    }));
}
export const CLOSED_MENU_ITEM_LATCH: MenuItemLatch = {
  isMenuOpen: false,
  isIn: false,
};
export const latchMenuItemWhileOpen = (
  latch: MenuItemLatch,
  isMenuOpen: boolean,
  isInNow: boolean | null,
  isInBefore: boolean,
): MenuItemLatch =>
  isMenuOpen === latch.isMenuOpen
    ? latch
    : {
        isMenuOpen,
        isIn: isMenuOpen ? (isInNow ?? isInBefore) : latch.isIn,
      };
export const doesSelectionShowError = ({
  errorOfActiveCell,
  selectedRange,
  calculating,
}: Pick<PageView, 'errorOfActiveCell' | 'selectedRange' | 'calculating'>): boolean =>
  calculating !== 'wrong' && errorOfActiveCell?.code !== '#TIMEOUT!' && (errorOfActiveCell !== null || selectedRange?.summary?.kind === 'errors');
export const MAX_ERRORS_BYTES_FOR_AGENT = 3000;

/** The children, hidden under a spinner while `isSpinner`, so that what holds them keeps its size. */
export const SpinnerOverChildren = ({ isSpinner, children }: { isSpinner: boolean; children: React.ReactNode }) =>
  isSpinner
    ? <><span className="opacity-0">{children}</span><span className="absolute inset-0 grid place-items-center"><Spinner size="sm" inheritColor={!0} /></span></>
    : children;
export const askAgentMenuLabel = (doCellsShowError: boolean): string =>
  doCellsShowError ? sheetMessages.askAgentToFix() : sheetMessages.askAgentAboutCells();

/** What decides whether an ask of the agent about cells goes to the chat or into a comment. */
export interface AskAgentFlags {
  isOfRightClick: boolean;
  /** Whether the chat can be had; null while that is not known. */
  isChatToBeHad: boolean | null;
  isCommentOffered: boolean;
  doCellsShowError: boolean;
  couldCommentGoToAgent: boolean;
}
/** Where an ask of the agent goes. */
export type AskAgentChannel = 'chat' | 'comment';
/** Where the keyboard was as an ask about the selection came, and whether the cells asked about still show. */
export interface WhereAskOfSelectionCame {
  selected: Pick<SelectionForAgent, 'sheetNumber' | 'range'> | null;
  place: PlaceOfKeyboard;
  isInMenuThatPressShut: boolean;
  hasWaitLasted: boolean;
  isEventUnfinished: boolean;
  areCellsInView: boolean;
}

/** With no chat to be had, a right click asks the agent in a comment, when comments can reach it. */
export const isCommentToGoToAgent = (flags: AskAgentFlags): boolean =>
  flags.isOfRightClick &&
  flags.isChatToBeHad === !1 &&
  flags.isCommentOffered &&
  !flags.doCellsShowError &&
  flags.couldCommentGoToAgent;

export const isAskAgentOffered = (flags: AskAgentFlags): boolean =>
  flags.isChatToBeHad !== !1 || isCommentToGoToAgent(flags);

/** Where an ask about cells goes: into a comment when the chat cannot be had, or when a comment is preferred and can be. */
export const askAgentChannelOf = (flags: AskAgentFlags, preferred: AskAgentChannel = 'chat'): AskAgentChannel =>
  isCommentToGoToAgent(flags) ||
  (preferred === 'comment' && flags.isOfRightClick && flags.isChatToBeHad === !0 && flags.isCommentOffered && !flags.doCellsShowError)
    ? 'comment'
    : 'chat';

/** Whether an ask about the selection lights the comment to the agent: the cells are still selected and in view. */
export const isCommentAskOfSelectionLit = (
  flags: AskAgentFlags,
  cells: Pick<SelectionForAgent, 'sheetNumber' | 'range'>,
  where: WhereAskOfSelectionCame,
): boolean =>
  askAgentChannelOf(flags) === 'comment' &&
  where.selected?.sheetNumber === cells.sheetNumber &&
  where.selected.range === cells.range &&
  (where.place === 'inCells' || (where.place === 'inMenu' && where.isInMenuThatPressShut)) &&
  where.hasWaitLasted &&
  !where.isEventUnfinished &&
  where.areCellsInView;
