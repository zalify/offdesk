import { tableKeyOfHandleAt } from '../../tables/table-handle.tsx';
import {
  cellControlInsertChoices,
  cellControlsInMenuOrder,
  NumberFormatMenuItemsView,
  cellTypeMenuItems,
} from '../toolbar/number-format-menu.tsx';
import { cellTypeOfChoice } from '../../format/number-format-choices.ts';
import * as React from 'react';
import { useCoarsePointerMedia } from '../../app/media-queries.ts';
import {
  CLOSED_MENU_ITEM_LATCH,
  isCommentToGoToAgent,
  latchMenuItemWhileOpen,
  isAskAgentOffered,
  AskAgentMenuItems,
  askAgentChannelOf,
} from '../../agent/ask-agent-menu.tsx';
import { useShutOnWindowLeave, suggestedRuleItems, conditionalFormatItems } from './window-leave.tsx';
import { useToolSuggestions } from './tool-suggestions.tsx';
import {
  CHOSEN_IN_CELL_MENU,
  keyboardlessFlags,
  shortCellValue,
  SuggestedRulesWanted,
  SuggestedRulesSubmenu,
  EXPAND_ROWS_ITEM,
} from './suggested-rules.tsx';
import { releaseTouchOpenGuard, touchGuardCancelsClose, armTouchOpenGuard } from '../../kit/touch-open-guard.ts';
import { useBottomInsetWhileOpen, popupCollisionPadding } from '../../shell/bottom-insets.ts';
import { CONTEXT_BAR_PART_ATTRIBUTE } from '../toolbar-tooltip-values.ts';
import { oneRangeActOfCommand } from '../../selection/several-ranges.ts';
import { Fragment } from 'react/jsx-runtime';
import { MenuItemWithWhyOff } from '../menu-item-why-off.tsx';
import { oneRangeNeededText, pasteFromMenuHint, pasteValuesFromMenuHint } from '../../i18n/notice-labels.ts';
import { suggestedFreezeChoice } from '../../grid/freeze.ts';
import { ContextMenu } from '../../kit/context-menu.tsx';
import { sheetMessages, textStyleLabel } from '../../i18n/sheet-messages.ts';
import {
  sortOrderLabel,
  sortTableUnclearHint,
  sortMenuLabel,
  ascendingLabel,
  descendingLabel,
  sortRangeLabel,
  sortSheetLabel,
  byColumnLabel,
  byHeadingLabel,
  figureWithValueLabel,
  rowsAboveLabel,
  rowsBelowLabel,
  columnsLeftLabel,
  columnsRightLabel,
  insertRowsAboveLabel,
  insertRowsBelowLabel,
  insertColumnsLeftLabel,
  insertColumnsRightLabel,
  moveRowsUpLabel,
  moveRowsDownLabel,
  moveColumnsLeftLabel,
  moveColumnsRightLabel,
  rowCountLabel,
  columnCountLabel,
  deleteRowsLabel,
  deleteColumnsLabel,
  resizeRowsLabel,
  resizeColumnsLabel,
  addFormulaUnderNumbersLabel,
  shortHeadingLabel,
  rowsFromFirstLabel,
  freezeRowsLabel,
  columnsFromFirstLabel,
  freezeColumnsLabel,
} from '../../i18n/grid-action-labels.ts';
import { Menu } from '../../kit/menu.tsx';
import { labelWithCount } from '../ask-list/ask-or-pick-list.tsx';
import {
  filterForWhomLabel,
  filterMessages,
  showOnlyValueLabel,
  leaveOutValueLabel,
} from '../../tables/filter-messages.ts';
import { customSortMessages, sortAndFilterMessages } from '../../tables/sort-filter-labels.ts';
import { GROUP_CHANGES } from './menu-commands.ts';
import { groupLinesLabel, hideLinesLabel, lineGroupsLabel, ungroupLinesLabel, showToLevelLabel } from '../../messages/line-groups.ts';
import { expandGroupsLabel, collapseGroupsLabel, unhideLinesLabel } from '../../messages/formula-writing.ts';
import { shortcutFor } from '../../keys/key-press.ts';
import { CHART_MESSAGES } from '../../charts/chart-words.ts';
import { pivotTableMessages } from '../../tables/pivot-table-messages.tsx';
import { SUM_BAR_AGGREGATES } from '../../state/transitions.ts';
import { formatNumberWithSigns } from '../../format/number-signs.ts';
import { shortcutKeysFor } from '../../keys/shortcut-list.ts';
import { linkEditMessages } from '../../links/link-hover-card.tsx';
import { MenuWithField, MenuKeyboardTaker } from '../menu-with-field.tsx';
import { placementIdAttributes } from '../../charts/placed-views-layer.tsx';
import { chartMessages } from '../../messages/charts.ts';
import { askAgentOrEditLabel } from '../../i18n/find-labels.ts';
import { OPEN_LINK_SHORTCUT, shortBreakableUrl, breakableUrlText } from '../../links/cell-links-view.tsx';
import { builtLinkWarning } from '../../i18n/status-labels.ts';
import { protectionMessages } from '../../messages/protection.ts';
import { cellTypeLabel } from '../../i18n/format-labels.ts';
import { FONT_MARKS } from '../../editor/text-looks.ts';
import { formatToggleShortcut, TextWrappingItems } from '../toolbar/text-menus.tsx';
import { resetToDefaultsLabel, defaultsAndLimitsMessages } from '../../messages/defaults-and-limits.ts';
import { CONDITIONAL_FORMATTING_WORDS } from '../../messages/conditional-format.ts';
import { namedRangeMessages } from '../../messages/named-ranges.ts';
import { cellHistoryMessages } from '../../history/cell-history-popover.tsx';
import { MERGE_TOOL_ICONS } from '../search-menu/bar-commands.tsx';
import type { TouchGuardKey } from '../../kit/touch-open-guard.ts';
import type { IconName } from '../../kit/icon.tsx';
import type { LayerFinalFocus } from '../repeated-key-guards.tsx';
import type { SortDirection } from '@openartifactsai/sheets-core';
import type { MenuCommand, RememberedCommand, SearchableCommand } from '../search-menu/matching.ts';
import type { CommandsUnderHeading } from '../search-menu/command-groups.ts';
import type { ConditionalFormatsActedIn, GroupLevelChosen, SheetChange } from '../../state/event-reducer.ts';
import type { LinesAxisName } from '../../grid/geometry.ts';
import type { PageView, ConditionalFormatsView } from '../../view/page-view.ts';
import type { AnchorOnPage } from '../../chips/people-list-view.tsx';
import type { PagePoint } from '../../comments/page-comments.ts';
import type { ItemLitInMenu } from '../../tables/table-handle-menu.ts';
import type { CardUnderChart } from '../../charts/placed-views-layer.tsx';
import type { SumFigure } from '../../selection/figures.ts';
import type { ShownSuggestion } from '../../format/conditional/pane-state.ts';
import type { AskForCommands } from '../ask-for-commands.ts';
import type { CellControlInPlaceOfFormat } from '../../format/number-format-search.tsx';
import type { IconOfChoice, NumberFormatMenuItemsProps, CellTypeOptions } from '../toolbar/number-format-menu.tsx';
import type { ExamplesOfNumberFormats } from '../../state/initial-state.ts';
import type { CommandOfOneRange } from '../../selection/several-ranges.ts';
import type { MenuField } from '../menu-with-field.tsx';
import type { EnteredCommand, EnterMeaningKind } from './handyman-state.ts';
import type { CellMenuCommandsProps, SortScope } from './menu-commands.ts';
import type { SheetController } from '../../state/controller.ts';
import type { FormatCommand } from '../../format/format-commands.ts';
import type { RulesAskedFor, SuggestedRuleActions } from './rule-commands.tsx';
export function passPointerDownToCells(event: PointerEvent) {
  const { currentTarget: portal, target } = event;
  if (!(portal instanceof HTMLElement)) return;
  if ((target instanceof Element && target.closest('[role="menu"]') !== null) || event.pointerType === 'touch' || event.button !== 0) return;
  let elementBelow = portal.ownerDocument
    .elementsFromPoint(event.clientX, event.clientY)
    .find((element) => !portal.contains(element));
  if (portal.querySelector(`[${MENU_OF_HANDLE_ATTRIBUTE}]`) !== null && tableKeyOfHandleAt(elementBelow ?? null) !== undefined)
    return event.stopPropagation();
  if (elementBelow === undefined || elementBelow.closest('.sheet-grid, .sheet-record') === null) return;
  elementBelow.dispatchEvent(new PointerEvent('pointerdown', event));
  event.stopPropagation();
}
export function passPortalPointerDownToCells(menu: HTMLElement) {
  let portal = menu.closest<HTMLElement>('[data-base-ui-portal]');
  if (portal === null) reportError(Error('The menu is in no Base UI portal, so a click outside it will not reach the cells'));
  else portal.addEventListener('pointerdown', passPointerDownToCells);
}
export function passWheelThroughMenu(menu: HTMLElement, close: () => void) {
  let portal = menu.closest<HTMLElement>('[data-base-ui-portal]');
  let wheelDistance = 0;
  let resetWheelDistance = () => {
    wheelDistance = 0;
  };
  let onWheel = (event: WheelEvent) => {
    let target = event.target instanceof Element && !event.ctrlKey ? event.target : null;
    for (let element = target; element !== null && element !== portal; element = element.parentElement) {
      if (canScrollVertically(element)) return;
      if (holdsScrollerWithin(element)) return event.preventDefault();
    }
    if (!event.ctrlKey) event.preventDefault();
    let isOpen = menu.hasAttribute('data-open');
    let isPixelDelta = event.deltaMode === WheelEvent.DOM_DELTA_PIXEL && !event.ctrlKey;
    wheelDistance = isOpen ? wheelDistance + (isPixelDelta ? Math.hypot(event.deltaX, event.deltaY) : 1 / 0) : 0;
    if (isOpen && wheelDistance <= WHEEL_SLACK_BEFORE_CLOSE_PX) return;
    if (isOpen) close();
    if (
      menu.ownerDocument
        .elementsFromPoint(event.clientX, event.clientY)
        .find((elementBelow) => portal?.contains(elementBelow) === false)
        ?.dispatchEvent(new WheelEvent('wheel', event)) === false
    )
      event.preventDefault();
  };
  portal?.addEventListener('pointerdown', resetWheelDistance);
  portal?.addEventListener('wheel', onWheel, {
    passive: false,
  });
  return () => {
    portal?.removeEventListener('pointerdown', resetWheelDistance);
    portal?.removeEventListener('wheel', onWheel);
  };
}
export function cellTypeMenuPropsOf(
  { numberFormat, formatsThatFit, takesDropdownFromInsert, decimalPlaces, checkboxesToSet }: NonNullable<PageView['formatOfSelection']>,
  { arePeopleSelected, examples, ...options }: CellTypesOfMenu,
  { isOneRangeNeeded, isPointerCoarse, onChosen, onInsertChosen, onClosed }: CellTypeMenuCalls,
): NumberFormatMenuItemsProps {
  let inserts = cellControlInsertChoices({
    formatsThatFit,
    takesDropdown: takesDropdownFromInsert,
    isOneRangeNeeded,
    isDropdown: numberFormat.choice === 'dropdown',
  });
  return {
    choiceOfSelection: arePeopleSelected ? 'person' : numberFormat.choice,
    typeOfCells: cellTypeOfChoice(arePeopleSelected ? 'person' : numberFormat.name),
    inPlaceOfFormat: cellControlsInMenuOrder(inserts),
    inserts,
    onInsertChosen(chip) {
      if (chip === 'person') onClosed();
      onInsertChosen(chip);
    },
    formatsThatFit,
    onChosen,
    examples,
    isPointerCoarse,
    options: {
      ...options,
      decimalPlaces,
      checkboxesToSet,
      onCheckboxesSet(isChecking) {
        (onClosed(), options.onCheckboxesSet(isChecking));
      },
      onPaneOfDropdownAsked() {
        (onClosed(), options.onPaneOfDropdownAsked());
      },
    },
  };
}

export function CellMenuBody({
  isOpen,
  askForCommands,
  view,
  besideView,
  dispatch,
  onLinkOpened,
  onLinkCopied,
  onLinkFormAsked,
  onCopyOrCutChosen,
  onPasteChosen,
  onCommentChosen,
  onSortAndFilterAsked,
  onChartCardAsked,
  onOwnFilterRemoved,
  onFormatAsTableChosen,
  onGroupLevelChosen,
  onConditionalFormatsAsked,
  onChartEditChosen,
  onChartCopyChosen,
  onChartDeleteChosen,
  onWindowLeftWithMenuAskedAt,
  anchor,
  whatHasCaretAfter,
  wasChatToBeHad,
  onAgentAskedInComment,
  onFixAsked,
  onClosed,
  onKeyDownInMenuOfHandle,
  onInsertChosen,
  onAgentAsked,
  onOpened,
  couldCommentGoToAgent,
  onSuggestedRulesWanted,
}: CellContextMenuProps) {
  let viewNow = React.useMemo(
      () => ({
        ...view,
        ...besideView,
      }),
      [view, besideView],
    ),
    [keptView, setKeptView] = React.useState(viewNow);
  if (isOpen && keptView !== viewNow) setKeptView(viewNow);
  const shown = isOpen ? viewNow : keptView,
    { menu, rulesSuggested } = shown,
    side = menu?.side ?? null,
    isOfContextBar = menu?.isOfContextBar === !0,
    isOfHandleOfTable = menu?.ofHandleOfTable !== void 0,
    ofChart = menu?.ofChart ?? null,
    isChartSelected = ofChart !== null && viewNow.grid.placedViews.some(({ placementId, isSelected }) => isSelected && placementId === ofChart.placementId),
    holdsNoEdits = menu?.holds === 'noEdits',
    isOfRecords = shown.recordsOfTable !== null,
    isPointerCoarse = useCoarsePointerMedia(),
    isOfRightClick = !holdsNoEdits && !isOfContextBar && !isOfHandleOfTable && ofChart === null && !isPointerCoarse,
    [askLatch, setAskLatch] = React.useState(CLOSED_MENU_ITEM_LATCH),
    isCommentToAgent = isCommentToGoToAgent({
      isOfRightClick,
      isChatToBeHad: viewNow.isChatToBeHad ?? wasChatToBeHad,
      isCommentOffered: viewNow.isCommentOffered,
      doCellsShowError: viewNow.doCellsShowError,
      couldCommentGoToAgent: couldCommentGoToAgent(),
    }),
    askLatchNow = latchMenuItemWhileOpen(askLatch, isOpen, isCommentToAgent ? !0 : viewNow.isChatToBeHad, wasChatToBeHad);
  if (askLatchNow !== askLatch) setAskLatch(askLatchNow);
  let [fixLatch, setFixLatch] = React.useState(CLOSED_MENU_ITEM_LATCH),
    fixLatchNow = latchMenuItemWhileOpen(fixLatch, isOpen, viewNow.canActiveCellBeFixedHere || viewNow.isFixOfActiveCellYetToBeKnown, !1);
  if (fixLatchNow !== fixLatch) setFixLatch(fixLatchNow);
  let [chartLatch, setChartLatch] = React.useState(CLOSED_MENU_ITEM_LATCH),
    chartLatchNow = latchMenuItemWhileOpen(chartLatch, isOpen, viewNow.canCellsMakeChart, !1);
  if (chartLatchNow !== chartLatch) setChartLatch(chartLatchNow);
  let [linkLatch, setLinkLatch] = React.useState(CLOSED_MENU_ITEM_LATCH),
    isLinkOffOnFormula = viewNow.isPolishOn && viewNow.linkByHandOffered === 'notOnFormula',
    linkLatchNow = latchMenuItemWhileOpen(linkLatch, isOpen, !isLinkOffOnFormula, !0);
  if (linkLatchNow !== linkLatch) setLinkLatch(linkLatchNow);
  let [pasteValuesLatch, setPasteValuesLatch] = React.useState(CLOSED_MENU_ITEM_LATCH),
    pasteValuesLatchNow = latchMenuItemWhileOpen(pasteValuesLatch, isOpen, viewNow.canPasteValuesOnly, !1);
  if (pasteValuesLatchNow !== pasteValuesLatch) setPasteValuesLatch(pasteValuesLatchNow);
  let [pivotLatch, setPivotLatch] = React.useState(CLOSED_MENU_ITEM_LATCH),
    pivotLatchNow = latchMenuItemWhileOpen(pivotLatch, isOpen, viewNow.canPivotTableBeAsked, !1);
  if (pivotLatchNow !== pivotLatch) setPivotLatch(pivotLatchNow);
  const toolField = useToolSuggestions(
    menu !== null && isOfRightClick && !isOfRecords && !menu.isAskedByKey ? askForCommands : null,
    shown.formatOfSelection,
    choice => chooseFormat(choice),
    onClosed,
    viewNow.menu?.at ?? null,
  );
  let { isShut } = useShutOnWindowLeave({
    isOpen,
    placeAsked: viewNow.menu?.at ?? null,
    close: onWindowLeftWithMenuAskedAt,
  });
  React.useEffect(() => {
    if (isOpen) onOpened();
  }, [isOpen, onOpened]);
  let {
      linkByHandOffered,
      ownFilterOffers,
      formatAsTableOffer,
      formatOfSelection,
      cellTypes,
      figures,
      freezeChoices,
      groupChoices,
      selectionIsOf,
      selectedRowCount,
      selectedColumnCount,
      isOneRangeNeeded,
      isPolishOn,
      heldToPaste,
      canDeleteSelectedRows,
      canDeleteSelectedColumns,
      columnToSortBy,
      isActiveCellOfPivotTable,
      isChatToBeHad,
      isCommentOffered,
      doCellsShowError,
    } = shown,
    chooseFormat = (choice: FormatCommand) =>
      dispatch({
        kind: 'cellFormatChosen',
        choice,
        chosenIn: 'menu',
      }),
    dispatchFromMenu = (kind: Parameters<CellMenuCommandsProps['onDefaultsAsked']>[0]) =>
      dispatch({
        kind,
        ...CHOSEN_IN_CELL_MENU,
      }),
    actOnConditionalFormats = (act: ConditionalFormatsActedIn['act']) =>
      dispatch({
        kind: 'conditionalFormatsActedIn',
        act,
      }),
    hasAddressedSelection = (shown.selectionByAddress ?? shown.selectionInTable) !== null,
    cellTypeMenu =
      formatOfSelection === null
        ? null
        : cellTypeMenuPropsOf(formatOfSelection, cellTypes, {
            isOneRangeNeeded,
            isPointerCoarse,
            onChosen: chooseFormat,
            onInsertChosen,
            onClosed,
          }),
    areLinksLeftOut = ofChart !== null || isOfRecords,
    linkOfActiveCell = areLinksLeftOut ? null : shown.linkOfActiveCell,
    linkInWordsUrl = areLinksLeftOut ? null : (shown.linkInWordsOfActiveCell?.url ?? null),
    openLinkItemRef = React.useRef<HTMLElement | null>(null),
    focusedInMenuRef = React.useRef<Element | null>(null);
  (React.useEffect(() => {
    if (!isOpen || isShut) focusedInMenuRef.current = null;
    let ownerDocument = focusedInMenuRef.current?.isConnected === !1 ? focusedInMenuRef.current.ownerDocument : null,
      menuFocused = ownerDocument?.activeElement?.closest('[role="menu"]') ?? null;
    if (ownerDocument?.hasFocus() === !0 && menuFocused === null) onClosed();
  }),
    React.useEffect(() => (isOpen ? () => releaseTouchOpenGuard(CELL_MENU_TOUCH_GUARD) : void 0), [isOpen]));
  const bottomInset = useBottomInsetWhileOpen(isOpen, !1),
    padsForBottomInset = side === null && bottomInset > 0,
    collisionProps = React.useMemo(
      () =>
        padsForBottomInset
          ? {
              collisionPadding: popupCollisionPadding(bottomInset),
            }
          : {},
      [padsForBottomInset, bottomInset],
    ),
    contextBarPartProps =
      viewNow.menu?.isOfContextBar === !0
        ? {
            [CONTEXT_BAR_PART_ATTRIBUTE]: 'more',
          }
        : {},
    menuRef = React.useCallback(
      (menu: HTMLDivElement | null) => {
        if (menu === null) return;
        passPortalPointerDownToCells(menu);
        let stopWheel = passWheelThroughMenu(menu, onClosed);
        return () => {
          stopWheel();
        };
      },
      [onClosed],
    ),
    leavesOutOneRangeItems = isPolishOn && isOneRangeNeeded && menu?.isAskedByKey !== !0,
    overEveryRange = isPolishOn ? shown.overEveryRange : null,
    countsToDelete = {
      deleteRows: overEveryRange?.rowCountToDelete ?? null,
      deleteColumns: overEveryRange?.columnCountToDelete ?? null,
    },
    rowCountToDelete = countsToDelete.deleteRows ?? selectedRowCount,
    columnCountToDelete = countsToDelete.deleteColumns ?? selectedColumnCount,
    deletesOverRanges = countsToDelete.deleteRows !== null || countsToDelete.deleteColumns !== null,
    changeItem = (
      change: SheetChange,
      label: React.ReactNode,
      isDisabled = !1,
      whyOffAsked: string | null = null,
      shortcut: string | null = null,
      hasIcon = !0,
      { hint = null, foundByTyping = null }: ChangeItemWords = {},
    ) => {
      let isDeleteOverRanges = (change === 'deleteRows' || change === 'deleteColumns') && countsToDelete[change] !== null,
        oneRangeAct = isOneRangeNeeded && !isDeleteOverRanges ? oneRangeActOfCommand(change) : null;
      if (leavesOutOneRangeItems && oneRangeAct !== null) return null;
      return <MenuItemWithWhyOff {...(hasIcon && {
          icon: CHANGE_ICONS[change],
        })} {...(shortcut !== null && {
          shortcut,
        })} {...(hint !== null && {
          hint,
        })} {...(foundByTyping !== null && {
          label: foundByTyping,
        })} disabled={isDisabled || oneRangeAct !== null} whyOff={oneRangeAct === null ? whyOffAsked : oneRangeNeededText(oneRangeAct)} isPointerCoarse={isPointerCoarse} onClick={() =>
          dispatch({
            kind: 'sheetChangeChosen',
            change,
            ...keyboardlessFlags(),
          })}>{label}</MenuItemWithWhyOff>;
    },
    freezeSuggestionItems = () => {
      let lines = FREEZE_MENU_LINES.find(({ what }) => what === selectionIsOf);
      if (lines === void 0 || freezeChoices === null) return null;
      let choice = suggestedFreezeChoice(freezeChoices[lines.what]);
      if (choice === null) return null;
      return <><MenuItemWithWhyOff icon={choice.count === 0 ? 'PinSlash' : 'Pin'} disabled={!choice.isRoom} whyOff={choice.isRoom ? null : lines.whyNoRoom()} isPointerCoarse={isPointerCoarse} onClick={() =>
              dispatch({
                kind: 'freezeChosen',
                what: lines.what,
                count: choice.count,
              })}>{lines.forWholeLinesInWords(choice.count)}</MenuItemWithWhyOff><ContextMenu.Separator /></>;
    },
    whyNoDeleteLines =
      isOneRangeNeeded && !deletesOverRanges
        ? sheetMessages.oneRangeNeededToDeleteLines()
        : canDeleteSelectedRows || canDeleteSelectedColumns
          ? null
          : sheetMessages.sheetNeedsARowAndAColumn(),
    countedChangeItem = (
      change: SheetChange,
      labelOfCount: (count: number) => string,
      count: number,
      isDisabled = !1,
      whyOff: string | null = null,
    ) =>
      changeItem(change, labelOfCount(count), isDisabled, whyOff, null, !0, {
        foundByTyping: labelOfCount(1),
      }),
    submenuOrWhyOff = ({ icon, label, whyOff, rows }: SubmenuOrOff) =>
      leavesOutOneRangeItems && whyOff !== null
        ? null
        : whyOff === null
          ? <ContextMenu.Submenu><ContextMenu.SubmenuTrigger icon={icon}>{label}</ContextMenu.SubmenuTrigger><ContextMenu.SubmenuPopup {...contextBarPartProps}>{rows}</ContextMenu.SubmenuPopup></ContextMenu.Submenu>
          : <MenuItemWithWhyOff icon={icon} disabled={!0} whyOff={whyOff} isPointerCoarse={isPointerCoarse}>{label}</MenuItemWithWhyOff>,
    sortItem = (scope: SortScope, direction: SortDirection, label: string, hasIcon: boolean) => {
      let keys = scope === 'range' ? shown.keysToSortSelectedRangeBy : shown.keysToSortBy,
        orderHint = keys === null ? null : sortOrderLabel(keys, direction),
        isUnclear = shown.selectedCellCount === 1 && !shown.canSortTableAtCell,
        unclearHint = isUnclear ? sortTableUnclearHint(isActiveCellOfPivotTable) : null;
      return changeItem(SORT_CHANGES_BY_SCOPE[scope][direction], label, isUnclear, unclearHint, null, hasIcon, {
        hint: orderHint,
      });
    },
    sortGroup = (scope: SortScope) =>
      <ContextMenu.Group><Menu.GroupLabel>{labelWithCount(sortMenuLabel(), filterForWhomLabel(shown.menuSortsFor?.[scope] ?? null))}</Menu.GroupLabel>{sortItem(scope, 'ascending', ascendingLabel(), !1)}{sortItem(scope, 'descending', descendingLabel(), !1)}</ContextMenu.Group>,
    sortGroupWithHeading = (scope: SortScope, column: PageView['columnToSortBy']) => {
      let heading = scope === 'range' ? shown.headingToSortSelectedRangeBy : shown.headingToSortBy;
      return <ContextMenu.Group><Menu.GroupLabel><span className="flex items-baseline justify-between gap-md"><span className="shrink-0">{scope === 'range' ? sortRangeLabel() : sortSheetLabel()}</span>{column !== null &&
                  <span className="max-w-[max(160px,10rem)] min-w-0 truncate font-normal" dir="auto">{heading === '' ? byColumnLabel(column) : byHeadingLabel(heading)}</span>}</span></Menu.GroupLabel>{sortItem(scope, 'ascending', ascendingLabel(), !1)}{sortItem(scope, 'descending', descendingLabel(), !1)}{!(scope === 'range' && isOneRangeNeeded) &&
            (<ContextMenu.Item onClick={() =>
                dispatch({
                  kind: 'sortPaneAsked',
                  of: scope,
                  ...CHOSEN_IN_CELL_MENU,
                })}>{customSortMessages.customSort()}</ContextMenu.Item>)}</ContextMenu.Group>;
    },
    groupItems = ({
      of: lines,
      hideCountOverRanges,
      canUngroup,
      collapseCount,
      expandCount,
      levelCount,
    }: NonNullable<PageView['groupChoices']>) => {
      let lineCount = lines === 'rows' ? selectedRowCount : selectedColumnCount,
        changes = GROUP_CHANGES[lines],
        hasLevels = levelCount > 0,
        levelChangeItem = (change: SheetChange, label: string, shortcut: string) => (leavesOutOneRangeItems ? null : changeItem(change, label, !1, null, shortcut, !hasLevels)),
        groupItem = levelChangeItem(changes.group, groupLinesLabel(lines, lineCount), 'alt+shift+right');
      return <>{changeItem(changes.hide, hideLinesLabel(lines, isPolishOn ? (hideCountOverRanges ?? lineCount) : lineCount), !1, null, shortcutFor(changes.hide))}{expandCount > 0 && changeItem(changes.expand, isPolishOn ? unhideLinesLabel(lines) : expandGroupsLabel(expandCount), !1, null, 'alt+shift+down')}{!hasLevels
            ? groupItem
            : (<ContextMenu.Submenu><ContextMenu.SubmenuTrigger icon={CHANGE_ICONS[changes.group]}>{lineGroupsLabel(lines)}</ContextMenu.SubmenuTrigger><ContextMenu.SubmenuPopup {...contextBarPartProps}>{groupItem}{canUngroup && levelChangeItem(changes.ungroup, ungroupLinesLabel(lines), 'alt+shift+left')}{collapseCount > 0 && levelChangeItem(changes.collapse, collapseGroupsLabel(collapseCount), 'alt+shift+up')}{!leavesOutOneRangeItems && <ContextMenu.Separator />}{Array.from(
                        {
                          length: levelCount,
                        },
                        (_, index) => index + 1,
                      ).map((level) =>
                        <ContextMenu.Item key={level} onClick={() => onGroupLevelChosen(lines, level)}>{showToLevelLabel(lines, level)}</ContextMenu.Item>,
                      )}</ContextMenu.SubmenuPopup></ContextMenu.Submenu>)}</>;
    },
    copyItem =
      overEveryRange?.canCopy !== !1
        ? <ContextMenu.Item icon="Copy" shortcut="cmd+c" onClick={() => onCopyOrCutChosen('copy')}>{sheetMessages.copy()}</ContextMenu.Item>
        : leavesOutOneRangeItems
          ? null
          : <MenuItemWithWhyOff icon="Copy" shortcut="cmd+c" disabled={!0} whyOff={oneRangeNeededText('copy')} isPointerCoarse={isPointerCoarse}>{sheetMessages.copy()}</MenuItemWithWhyOff>,
    makeChartItem =
      shown.canInsertChart &&
      (<ContextMenu.Item icon="Chart" onClick={({ detail }) => onChartCardAsked(detail === 0)}>{CHART_MESSAGES.makeChart()}</ContextMenu.Item>),
    chartItem = chartLatchNow.isIn && !isOfContextBar && makeChartItem,
    pivotTableItem =
      ((formatOfSelection !== null && pivotLatchNow.isIn) || isOfRecords) &&
      !leavesOutOneRangeItems &&
      (<ContextMenu.Item icon="Table" onClick={() =>
          dispatch({
            kind: 'pivotTableAsked',
            nameOfNewSheet: pivotTableMessages.nameOfNewSheet(),
            ...CHOSEN_IN_CELL_MENU,
          })}>{isActiveCellOfPivotTable ? pivotTableMessages.edit() : pivotTableMessages.pivotTable()}</ContextMenu.Item>),
    clearSubmenu = <ContextMenu.Submenu><ContextMenu.SubmenuTrigger icon="Eraser">{sheetMessages.clear()}</ContextMenu.SubmenuTrigger><ContextMenu.SubmenuPopup {...contextBarPartProps}><ContextMenu.Item aria-label={sheetMessages.clearContents()} shortcut="backspace" onClick={() =>
                dispatch({
                  kind: 'sheetChangeChosen',
                  change: 'clearCells',
                  ...keyboardlessFlags(),
                })}>{sheetMessages.contentsToClear()}</ContextMenu.Item><ContextMenu.Item aria-label={sheetMessages.clearFormatting()} shortcut={shortcutFor('clearFormatting')} onClick={() =>
                chooseFormat({
                  clearsFormatting: !0,
                })}>{sheetMessages.formattingToClear()}</ContextMenu.Item></ContextMenu.SubmenuPopup></ContextMenu.Submenu>,
    ownFilterItems = (isInSubmenu: boolean) => {
      if (ownFilterOffers === null) return !1;
      let iconProps = isInSubmenu
          ? {}
          : {
              icon: 'FilterLines',
            },
        sortAndFilterItem =
          !holdsNoEdits &&
          !isOfRecords &&
          (<ContextMenu.Item {...iconProps} onClick={onSortAndFilterAsked}>{isInSubmenu ? sortAndFilterMessages.customFilter() : sortAndFilterMessages.sortAndFilter()}</ContextMenu.Item>),
        filterItem =
          ownFilterOffers.filter.kind === 'turnOn'
            ? holdsNoEdits &&
              !isOfRecords &&
              (<ContextMenu.Item {...iconProps} onClick={() =>
                  dispatch({
                    kind: 'ownFilterAsked',
                    ...CHOSEN_IN_CELL_MENU,
                  })}>{filterMessages.filter()}</ContextMenu.Item>)
            : <ContextMenu.Item {...iconProps} onClick={() => {
                  if (ownFilterOffers.filter.kind === 'remove') onOwnFilterRemoved(ownFilterOffers.filter.tableKey);
                }}>{ownFilterOffers.filter.isOfSortAlone === !0 ? filterMessages.clearSort() : filterMessages.clearFilter()}</ContextMenu.Item>,
        byValueItems =
          ownFilterOffers.valueOfCell !== null &&
          (<><ContextMenu.Item {...iconProps} onClick={() =>
                  dispatch({
                    kind: 'ownFilterByCellChosen',
                    keeps: 'only',
                    ...CHOSEN_IN_CELL_MENU,
                  })}><bdi className="sheet-menu-value">{showOnlyValueLabel(shortCellValue(ownFilterOffers.valueOfCell))}</bdi></ContextMenu.Item><ContextMenu.Item {...iconProps} onClick={() =>
                  dispatch({
                    kind: 'ownFilterByCellChosen',
                    keeps: 'allBut',
                    ...CHOSEN_IN_CELL_MENU,
                  })}><bdi className="sheet-menu-value">{leaveOutValueLabel(shortCellValue(ownFilterOffers.valueOfCell))}</bdi></ContextMenu.Item></>);
      return isInSubmenu
        ? <>{byValueItems}<ContextMenu.Separator />{sortAndFilterItem}{filterItem}</>
        : <>{sortAndFilterItem}{filterItem}{byValueItems}</>;
    },
    ownFilterItemsInMenu = ownFilterItems(!1),
    isOwnFilterToTurnOnOnly = isOfRecords && ownFilterOffers?.filter.kind === 'turnOn' && ownFilterOffers.valueOfCell === null,
    formatAsTableItem =
      formatAsTableOffer !== null &&
      (<ContextMenu.Item {...(holdsNoEdits && {
          icon: 'Table',
        })} checked={formatAsTableOffer.isOn} onClick={() => onFormatAsTableChosen(!formatAsTableOffer.isOn)}>{sheetMessages.formatAsTable()}</ContextMenu.Item>),
    figureItems =
      figures !== null &&
      SUM_BAR_AGGREGATES.map((aggregate) =>
        <ContextMenu.Item key={aggregate} onClick={() =>
              dispatch({
                kind: 'figureChosen',
                figure: aggregate,
              })}>{figureWithValueLabel(aggregate, formatNumberWithSigns(figures[aggregate], figures.signsOfNumbers))}</ContextMenu.Item>,
      ),
    isLinkItemShown = !isOfContextBar && selectionIsOf === 'cells' && linkByHandOffered !== null && linkLatchNow.isIn && !leavesOutOneRangeItems,
    isLinkItemFirst = isLinkItemShown && linkByHandOffered === 'edit',
    linkItem = <MenuItemWithWhyOff icon={linkByHandOffered === 'edit' ? 'Edit' : 'Link'} {...(shown.doesKeyOpenLinkForm && {
        shortcut: shortcutKeysFor('addLink'),
      })} disabled={linkByHandOffered === 'notOnFormula'} whyOff={linkByHandOffered === 'notOnFormula' ? linkEditMessages.whyNoLinkByHand() : null} isPointerCoarse={isPointerCoarse} onClick={onLinkFormAsked}>{linkByHandOffered === 'edit' ? sheetMessages.editLink() : linkEditMessages.insertLink()}</MenuItemWithWhyOff>,
    areRulesSuggested = isOfRightClick && rulesSuggested !== null,
    suggestedRuleRows = suggestedRuleItems(areRulesSuggested ? rulesSuggested : [], {
      onPointedAt: (rules) =>
        actOnConditionalFormats({
          kind: 'pointAtSuggestion',
          rules,
        }),
      onTaken: (rules) =>
        actOnConditionalFormats({
          kind: 'takeSuggestion',
          rules,
        }),
    }),
    ruleOpeners = areRulesSuggested
      ? conditionalFormatItems((opener) =>
          actOnConditionalFormats({
            kind: opener === 'newRule' ? 'startRule' : 'showInPane',
          }),
        )
      : [],
    canAttachToChat = isChatToBeHad === !0 && hasAddressedSelection,
    askAgentFlags = () => ({
      isOfRightClick,
      isChatToBeHad,
      isCommentOffered,
      doCellsShowError,
      couldCommentGoToAgent: couldCommentGoToAgent(),
    }),
    canAttach = canAttachToChat || (hasAddressedSelection && isCommentToGoToAgent(askAgentFlags())),
    isCutByOwnFilters = shown.isSelectionCutByOwnFilters && isAskAgentOffered(askAgentFlags()),
    isCutByOwnSort = shown.isSelectionCutByOwnSort && isAskAgentOffered(askAgentFlags()),
    isAskAgentIn = (askLatchNow.isIn && !leavesOutOneRangeItems) || fixLatchNow.isIn,
    commentItem = <ContextMenu.Item icon="Comment" shortcut="alt+cmd+m" {...(isPolishOn &&
        isAskAgentIn &&
        !isOneRangeNeeded && {
          'data-not-lit-first': '',
        })} onClick={onCommentChosen}>{sheetMessages.comment()}</ContextMenu.Item>,
    askAgentItems = <AskAgentMenuItems isIn={isAskAgentIn} isMenuOfContextBar={isOfContextBar} canAttach={isOfRightClick ? canAttach : canAttachToChat} isOneRangeNeeded={isOneRangeNeeded} isCutByOwnFilters={isCutByOwnFilters} isCutByOwnSort={isCutByOwnSort} doCellsShowError={doCellsShowError} isPointerCoarse={isPointerCoarse} isBesideComment={isCommentOffered} onAsked={isOfRightClick
        ? () => {
            if (askAgentChannelOf(askAgentFlags()) === 'comment') onAgentAskedInComment();
            else onAgentAsked(doCellsShowError);
          }
        : onAgentAsked} onFixAsked={shown.canActiveCellBeFixedHere ? onFixAsked : null} isFixYetToBeKnown={shown.isFixOfActiveCellYetToBeKnown || (!askLatchNow.isIn && !shown.canActiveCellBeFixedHere)} />;
  return <div className="contents" onPointerDown={({ pointerType }) => {
      if (pointerType !== 'touch') onClosed();
    }} onContextMenu={(event) => event.preventDefault()}><ContextMenu.Root open={isOpen && !isShut} onOpenChange={(isOpenNow, details) => {
        if (touchGuardCancelsClose(CELL_MENU_TOUCH_GUARD, isOpenNow, details)) return;
        if (isOpenNow) return;
        if (details.reason === 'list-navigation') return details.cancel();
        onClosed();
      }}><MenuWithField field={toolField} ref={menuRef} {...(!isOfContextBar && {
          [MENU_ON_CELLS_ATTRIBUTE]: '',
        })} {...contextBarPartProps} {...(isOfHandleOfTable && {
          [MENU_OF_HANDLE_ATTRIBUTE]: '',
        })} {...(isChartSelected && placementIdAttributes(ofChart.placementId))} aria-label={isOfHandleOfTable
          ? sheetMessages.menuOfTable()
          : ofChart !== null
            ? chartMessages.menuOfChart()
            : sheetMessages.menu()} {...(leavesOutOneRangeItems && {
          className: '[&_[role=separator]+[role=separator]]:hidden',
        })} anchor={anchor} side={side ?? void 0} {...collisionProps} finalFocus={whatHasCaretAfter} onPointerDown={(event: React.PointerEvent) => event.stopPropagation()} onKeyDownCapture={(event: React.KeyboardEvent<HTMLElement>) => {
          if (isOfHandleOfTable) {
            let highlightedIndex = [...event.currentTarget.querySelectorAll('[role^="menuitem"]')].findIndex((item) =>
              item.hasAttribute('data-highlighted'),
            );
            onKeyDownInMenuOfHandle(event, highlightedIndex === -1 ? 'none' : highlightedIndex === 0 ? 'first' : 'other');
          }
          if (event.isPropagationStopped()) return;
          let opensLink = (linkOfActiveCell ?? linkInWordsUrl) !== null && event.key === 'Enter' && isOnlyAltPressed(event),
            isRepeatedPress = event.repeat && (event.key === 'Enter' || event.key === ' ');
          if (!opensLink && !isRepeatedPress) return;
          if ((event.preventDefault(), event.stopPropagation(), !isRepeatedPress)) openLinkItemRef.current?.click();
          if (isRepeatedPress || linkInWordsUrl === null) return;
          (onClosed(),
            dispatch({
              kind: 'linkCardAsked',
              at: null,
            }));
        }} onMouseUpCapture={(event: React.MouseEvent) => {
          let { x: anchorX, y: anchorY } = anchor.getBoundingClientRect(),
            isNearAnchor = Math.hypot(event.clientX - anchorX, event.clientY - anchorY) < 4;
          if (event.button === 2 && isNearAnchor) event.stopPropagation();
        }} onFocus={({ target, currentTarget, relatedTarget }: React.FocusEvent<HTMLElement>) => {
          if (isOpen && !isShut) focusedInMenuRef.current = target;
          if (viewNow.menu?.isAskedByKey !== !0 || target !== currentTarget) return;
          if (currentTarget.contains(relatedTarget)) return;
          currentTarget.querySelector<HTMLElement>(
            '[role^="menuitem"]:is(:not([aria-disabled="true"]), [data-keeps-highlight]):not([data-not-lit-first])',
          )?.focus({
            focusVisible: !0,
          });
        }}>{holdsNoEdits &&
            ofChart === null &&
            isCommentOffered &&
            !isOfContextBar &&
            <><ContextMenu.Item icon="Comment" shortcut="alt+cmd+m" onClick={onCommentChosen}>{sheetMessages.comment()}</ContextMenu.Item><ContextMenu.Separator /></>}{holdsNoEdits &&
            ofChart === null &&
            <>{copyItem}{ownFilterOffers !== null && !isOwnFilterToTurnOnOnly && <ContextMenu.Separator />}{ownFilterItemsInMenu}{formatAsTableOffer !== null && <ContextMenu.Separator />}{formatAsTableItem}</>}{isOfHandleOfTable &&
            (<><ContextMenu.Item icon="FilterLines" onClick={onSortAndFilterAsked}>{sortAndFilterMessages.sortAndFilter()}</ContextMenu.Item>{makeChartItem}{copyItem}{formatAsTableOffer?.isOn === !0 &&
                  <><ContextMenu.Separator /><ContextMenu.Item icon="Table" onClick={() => onFormatAsTableChosen(!1)}>{sheetMessages.removeTableFormat()}</ContextMenu.Item></>}</>)}{ofChart !== null &&
            (<ContextMenu.Item icon="Table" disabled={!ofChart.hasDataToGoTo} onClick={() =>
                dispatch({
                  kind: 'placedViewActedOn',
                  placementId: ofChart.placementId,
                  act: {
                    kind: 'goToData',
                  },
                })}>{chartMessages.goToData()}</ContextMenu.Item>)}{ofChart !== null &&
            !holdsNoEdits &&
            (<><ContextMenu.Separator />{ofChart.canAgentChangeIt &&
                  <><ContextMenu.Item icon={isPolishOn ? 'Chats' : 'Edit'} onClick={() => onChartEditChosen(ofChart.placementId)}>{askAgentOrEditLabel(isPolishOn)}</ContextMenu.Item><ContextMenu.Separator /></>}<ContextMenu.Item icon="Copy" shortcut="cmd+c" onClick={onChartCopyChosen}>{chartMessages.copyChart()}</ContextMenu.Item><ContextMenu.Separator /><ContextMenu.Item variant="danger" icon="Trash" shortcut="backspace" onClick={({ detail }) => onChartDeleteChosen(detail === 0)}>{chartMessages.deleteChart()}</ContextMenu.Item></>)}{!holdsNoEdits &&
            isOfRecords &&
            (<>{isOpen &&
                  !isShut &&
                  isOfRightClick &&
                  <MenuKeyboardTaker onShut={onClosed} />}{askAgentItems}{copyItem}<ContextMenu.Separator />{chartItem}{pivotTableItem}<ContextMenu.Separator /><ContextMenu.Submenu><ContextMenu.SubmenuTrigger icon="Sort">{sortMenuLabel()}</ContextMenu.SubmenuTrigger><ContextMenu.SubmenuPopup>{sortGroup('sheet')}</ContextMenu.SubmenuPopup></ContextMenu.Submenu>{ownFilterItemsInMenu}</>)}{!holdsNoEdits &&
            !isOfRecords &&
            !isOfHandleOfTable &&
            ofChart === null &&
            (<>{isOpen &&
                  isOfRightClick &&
                  <SuggestedRulesWanted onAsked={onSuggestedRulesWanted} />}{isOpen &&
                  !isShut &&
                  isOfRightClick &&
                  <MenuKeyboardTaker onShut={onClosed} />}{isPolishOn && isCommentOffered && commentItem}{askAgentItems}{isCommentOffered &&
                  <>{!isPolishOn && commentItem}<ContextMenu.Separator /></>}{linkOfActiveCell !== null &&
                  <><ContextMenu.Item ref={openLinkItemRef} icon={isPolishOn ? 'ArrowUpRight' : 'ArrowOutSquare'} shortcut={OPEN_LINK_SHORTCUT} description={shortBreakableUrl(linkOfActiveCell)} descriptionDir="auto" onClick={() => onLinkOpened(linkOfActiveCell)}>{sheetMessages.openLink()}</ContextMenu.Item>{!isLinkItemFirst && <ContextMenu.Separator />}</>}{linkInWordsUrl !== null &&
                  (<><ContextMenu.Item icon="Copy" description={shown.isAddressOfActiveCellBuilt
                          ? builtLinkWarning(breakableUrlText(linkInWordsUrl))
                          : breakableUrlText(linkInWordsUrl)} descriptionDir="auto" onClick={() => onLinkCopied(linkInWordsUrl)}>{sheetMessages.copyLinkAddress()}</ContextMenu.Item>{!isLinkItemFirst && <ContextMenu.Separator />}</>)}{isLinkItemFirst &&
                  <>{linkItem}<ContextMenu.Separator /></>}{!leavesOutOneRangeItems &&
                  <MenuItemWithWhyOff icon="Scissors" shortcut="cmd+x" disabled={isOneRangeNeeded} whyOff={isOneRangeNeeded ? oneRangeNeededText('cut') : null} isPointerCoarse={isPointerCoarse} onClick={() => onCopyOrCutChosen('cut')}>{sheetMessages.cut()}</MenuItemWithWhyOff>}{copyItem}<MenuItemWithWhyOff icon="Clipboard" shortcut="cmd+v" disabled={heldToPaste === null} whyOff={heldToPaste === null ? pasteFromMenuHint(shown.keyThatPastes) : null} isPointerCoarse={isPointerCoarse} onClick={() => onPasteChosen('all')}>{sheetMessages.paste()}</MenuItemWithWhyOff>{pasteValuesLatchNow.isIn &&
                  <MenuItemWithWhyOff icon="PasteValues" shortcut="shift+cmd+v" disabled={!shown.canPasteValuesOnly} whyOff={shown.canPasteValuesOnly ? null : pasteValuesFromMenuHint(heldToPaste, shown.keyThatPastes)} isPointerCoarse={isPointerCoarse} onClick={() => onPasteChosen('valuesOnly')}>{sheetMessages.pasteValuesOnly()}</MenuItemWithWhyOff>}<ContextMenu.Separator />{freezeSuggestionItems()}{selectionIsOf === 'cells' &&
                  submenuOrWhyOff({
                    icon: 'Add',
                    label: sheetMessages.insertLines(),
                    whyOff: isOneRangeNeeded ? sheetMessages.oneRangeNeededToInsertLines() : null,
                    rows: <>{countedChangeItem('insertRowAbove', rowsAboveLabel, selectedRowCount)}{countedChangeItem('insertRowBelow', rowsBelowLabel, selectedRowCount)}<ContextMenu.Separator />{countedChangeItem('insertColumnLeft', columnsLeftLabel, selectedColumnCount)}{countedChangeItem('insertColumnRight', columnsRightLabel, selectedColumnCount)}</>,
                  })}{selectionIsOf === 'cells' && chartItem}{selectionIsOf === 'cells' && pivotTableItem}{isLinkItemShown && !isLinkItemFirst && linkItem}{selectionIsOf === 'rows' &&
                  <>{changeItem('insertRowAbove', insertRowsAboveLabel(selectedRowCount), !1, null, shortcutFor('insertRowsOrColumns'))}{changeItem('insertRowBelow', insertRowsBelowLabel(selectedRowCount))}</>}{selectionIsOf === 'columns' &&
                  <>{changeItem('insertColumnLeft', insertColumnsLeftLabel(selectedColumnCount), !1, null, shortcutFor('insertRowsOrColumns'))}{changeItem('insertColumnRight', insertColumnsRightLabel(selectedColumnCount))}</>}{selectionIsOf !== 'cells' && chartItem}{selectionIsOf !== 'cells' && pivotTableItem}{selectionIsOf === 'rows' &&
                  <><ContextMenu.Separator />{changeItem('moveRowsUp', moveRowsUpLabel(selectedRowCount), !shown.canMoveSelectionBack)}{changeItem('moveRowsDown', moveRowsDownLabel(selectedRowCount), !shown.canMoveSelectionOn)}</>}{selectionIsOf === 'columns' &&
                  <><ContextMenu.Separator />{changeItem('moveColumnsLeft', moveColumnsLeftLabel(selectedColumnCount), !shown.canMoveSelectionBack)}{changeItem('moveColumnsRight', moveColumnsRightLabel(selectedColumnCount), !shown.canMoveSelectionOn)}</>}<ContextMenu.Separator />{clearSubmenu}{shown.canDropdownBeRemoved &&
                  (<ContextMenu.Item icon="Minus" onClick={() =>
                      chooseFormat({
                        removesDropdown: !0,
                      })}>{sheetMessages.removeDropdown()}</ContextMenu.Item>)}{selectionIsOf === 'cells' &&
                  submenuOrWhyOff({
                    icon: 'Trash',
                    label: sheetMessages.deleteLines(),
                    whyOff: whyNoDeleteLines,
                    rows: <>{countedChangeItem('deleteRows', rowCountLabel, rowCountToDelete, !canDeleteSelectedRows, sheetMessages.sheetNeedsARow())}{countedChangeItem('deleteColumns', columnCountLabel, columnCountToDelete, !canDeleteSelectedColumns, sheetMessages.sheetNeedsAColumn())}</>,
                  })}{selectionIsOf === 'rows' &&
                  changeItem(
                    'deleteRows',
                    deleteRowsLabel(rowCountToDelete),
                    !canDeleteSelectedRows,
                    sheetMessages.sheetNeedsARow(),
                    shortcutFor('deleteRowsOrColumns'),
                  )}{selectionIsOf === 'columns' &&
                  changeItem(
                    'deleteColumns',
                    deleteColumnsLabel(columnCountToDelete),
                    !canDeleteSelectedColumns,
                    sheetMessages.sheetNeedsAColumn(),
                    shortcutFor('deleteRowsOrColumns'),
                  )}{(shown.areWholeRowsSelected || shown.areWholeColumnsSelected || groupChoices !== null) &&
                  <><ContextMenu.Separator />{shown.areWholeRowsSelected && changeItem('resizeRows', resizeRowsLabel(shown.rowCountToSize))}{shown.areWholeColumnsSelected && changeItem('resizeColumns', resizeColumnsLabel(shown.columnCountToSize))}{groupChoices !== null && groupItems(groupChoices)}</>}{columnToSortBy !== null &&
                  (<><ContextMenu.Separator />{shown.selectedCellCount === 1
                        ? (<ContextMenu.Submenu><ContextMenu.SubmenuTrigger icon="Sort">{sortMenuLabel()}</ContextMenu.SubmenuTrigger><ContextMenu.SubmenuPopup {...contextBarPartProps}>{sortGroup('sheet')}<ContextMenu.Separator /><ContextMenu.Item onClick={() =>
                                      dispatch({
                                        kind: 'sortPaneAsked',
                                        of: 'range',
                                        ...CHOSEN_IN_CELL_MENU,
                                      })}>{customSortMessages.customSort()}</ContextMenu.Item></ContextMenu.SubmenuPopup></ContextMenu.Submenu>)
                        : <ContextMenu.Submenu><ContextMenu.SubmenuTrigger icon="Sort">{sortMenuLabel()}</ContextMenu.SubmenuTrigger><ContextMenu.SubmenuPopup {...contextBarPartProps}>{shown.canSortSelectedRange && !leavesOutOneRangeItems && sortGroupWithHeading('range', shown.columnToSortSelectedRangeBy)}{shown.canSortSelectedRange && !leavesOutOneRangeItems && <ContextMenu.Separator />}{sortGroupWithHeading('sheet', columnToSortBy)}</ContextMenu.SubmenuPopup></ContextMenu.Submenu>}</>)}{ownFilterOffers !== null &&
                  (<>{columnToSortBy === null && <ContextMenu.Separator />}{ownFilterOffers.valueOfCell === null
                        ? ownFilterItemsInMenu
                        : <ContextMenu.Submenu><ContextMenu.SubmenuTrigger icon="FilterLines">{sortAndFilterMessages.sortAndFilter()}</ContextMenu.SubmenuTrigger><ContextMenu.SubmenuPopup {...contextBarPartProps}>{ownFilterItems(!0)}</ContextMenu.SubmenuPopup></ContextMenu.Submenu>}</>)}{freezeChoices !== null &&
                  selectionIsOf === 'cells' &&
                  (<>{columnToSortBy === null && ownFilterOffers === null && <ContextMenu.Separator />}<ContextMenu.Submenu><ContextMenu.SubmenuTrigger icon="Pin">{sheetMessages.freeze()}</ContextMenu.SubmenuTrigger><ContextMenu.SubmenuPopup {...contextBarPartProps}>{FREEZE_MENU_LINES.map(({ what, inWords, whyNoRoom }) =>
                              (<React.Fragment key={what}>{what === 'columns' && <ContextMenu.Separator />}<ContextMenu.Group>{freezeChoices[what].map(({ count, isInForce, isRoom }) =>
                                        (<MenuItemWithWhyOff key={count} checked={isInForce} checkedRole="radio" disabled={!isRoom} whyOff={isRoom ? null : whyNoRoom()} isPointerCoarse={isPointerCoarse} onClick={() =>
                                              dispatch({
                                                kind: 'freezeChosen',
                                                what,
                                                count,
                                              })}>{inWords(count)}</MenuItemWithWhyOff>),
                                      )}</ContextMenu.Group></React.Fragment>),
                            )}</ContextMenu.SubmenuPopup></ContextMenu.Submenu></>)}{!leavesOutOneRangeItems && <ContextMenu.Separator />}{!isOfContextBar && shown.canMergeSelection && changeItem('mergeCells', sheetMessages.mergeCells())}{!isOfContextBar && shown.canUnmergeSelection && changeItem('unmergeCells', sheetMessages.unmergeCells())}{!leavesOutOneRangeItems &&
                  (<MenuItemWithWhyOff icon="Lock" disabled={isOneRangeNeeded} whyOff={isOneRangeNeeded ? oneRangeNeededText('protect') : null} isPointerCoarse={isPointerCoarse} onClick={() =>
                      dispatch({
                        kind: 'protectionAsked',
                        of: 'selection',
                      })}>{protectionMessages.protectCells()}</MenuItemWithWhyOff>)}{formatOfSelection !== null &&
                  (<><ContextMenu.Separator />{!isOfContextBar &&
                        cellTypeMenu !== null &&
                        (<ContextMenu.Submenu><ContextMenu.SubmenuTrigger icon="Dropdown" {...(cellTypeMenu.typeOfCells !== null && {
                                hint: cellTypeLabel(cellTypeMenu.typeOfCells),
                              })}>{sheetMessages.cellType()}</ContextMenu.SubmenuTrigger><ContextMenu.SubmenuPopup>{NumberFormatMenuItemsView({
                                ...cellTypeMenu,
                                isEachOnePress: !0,
                                areCellsBlank: cellTypes.areCellsBlank,
                              })}</ContextMenu.SubmenuPopup></ContextMenu.Submenu>)}{formatOfSelection.holdsTextToConvert && changeItem('convertTexts', sheetMessages.convertTextToNumbers())}<ContextMenu.Submenu><ContextMenu.SubmenuTrigger icon="TextAa">{sheetMessages.formatting()}</ContextMenu.SubmenuTrigger><ContextMenu.SubmenuPopup {...contextBarPartProps} maxVisibleItems={FORMATTING_MENU_MAX_VISIBLE_ITEMS}>{!isOfContextBar && cellTypeMenu !== null && cellTypeMenuItems(cellTypeMenu)}{FONT_MARKS.map((mark) =>
                                (<ContextMenu.Item key={mark} checked={formatOfSelection.togglesOn[mark]} shortcut={formatToggleShortcut(mark)} onClick={() =>
                                      chooseFormat({
                                        toggle: mark,
                                      })}>{textStyleLabel(mark)}</ContextMenu.Item>),
                              )}<ContextMenu.Separator /><TextWrappingItems shared={formatOfSelection.shared} onChosen={chooseFormat} hasHeading={!0} />{formatAsTableOffer !== null && <ContextMenu.Separator />}{formatAsTableItem}<ContextMenu.Separator />{shown.resetOffered !== null &&
                                shown.viewOnlyBecause === null &&
                                <ContextMenu.Item onClick={() => dispatchFromMenu('resetToDefaultChosen')}>{resetToDefaultsLabel(shown.resetOffered)}</ContextMenu.Item>}<ContextMenu.Item onClick={() => dispatchFromMenu('saveAsDefaultChosen')}>{defaultsAndLimitsMessages.saveAsDefault()}</ContextMenu.Item><ContextMenu.Item onClick={() => dispatchFromMenu('defaultAndLimitsAsked')}>{defaultsAndLimitsMessages.defaultAndLimits()}</ContextMenu.Item><ContextMenu.Item onClick={() => dispatchFromMenu('changedCellsAsked')}>{defaultsAndLimitsMessages.changedCells()}</ContextMenu.Item></ContextMenu.SubmenuPopup></ContextMenu.Submenu>{!isOfContextBar &&
                        !areRulesSuggested &&
                        <ContextMenu.Item icon="ConditionalFormat" onClick={onConditionalFormatsAsked}>{CONDITIONAL_FORMATTING_WORDS.conditionalFormatting()}</ContextMenu.Item>}{areRulesSuggested &&
                        <SuggestedRulesSubmenu icon="ConditionalFormat" label={CONDITIONAL_FORMATTING_WORDS.conditionalFormatting()} headingOfSuggestions={CONDITIONAL_FORMATTING_WORDS.suggested()} suggestions={suggestedRuleRows} openers={ruleOpeners} isPointerCoarse={isPointerCoarse} onTaken={(suggestion) => suggestion.run()} />}<ContextMenu.Submenu><ContextMenu.SubmenuTrigger icon="Bookmark">{namedRangeMessages.namedRanges()}</ContextMenu.SubmenuTrigger><ContextMenu.SubmenuPopup {...contextBarPartProps}><ContextMenu.Item onClick={() =>
                                  dispatch({
                                    kind: 'namedRangesAsked',
                                    isToAdd: !0,
                                    ...CHOSEN_IN_CELL_MENU,
                                  })}>{namedRangeMessages.nameThisRange()}</ContextMenu.Item><ContextMenu.Item onClick={() =>
                                  dispatch({
                                    kind: 'namedRangesAsked',
                                    isToAdd: !1,
                                    ...CHOSEN_IN_CELL_MENU,
                                  })}>{namedRangeMessages.manage()}</ContextMenu.Item></ContextMenu.SubmenuPopup></ContextMenu.Submenu></>)}{figures !== null &&
                  (<><ContextMenu.Separator /><ContextMenu.Submenu><ContextMenu.SubmenuTrigger icon="Sigma">{addFormulaUnderNumbersLabel()}</ContextMenu.SubmenuTrigger><ContextMenu.SubmenuPopup {...contextBarPartProps}>{figures.heading === null
                                ? figureItems
                                : <ContextMenu.Group><Menu.GroupLabel><bdi>{shortHeadingLabel(figures.heading)}</bdi></Menu.GroupLabel>{figureItems}</ContextMenu.Group>}</ContextMenu.SubmenuPopup></ContextMenu.Submenu></>)}{shown.canCellHistoryBeAsked &&
                  (<><ContextMenu.Separator /><ContextMenu.Item icon="History" onClick={() =>
                          dispatch({
                            kind: 'cellHistoryAsked',
                            ...CHOSEN_IN_CELL_MENU,
                          })}>{cellHistoryMessages.show()}</ContextMenu.Item></>)}</>)}</MenuWithField></ContextMenu.Root></div>;
}
export const GROUP_ICON: IconOfChoice = {
  icon: 'Group',
};
export const UNGROUP_ICON: IconOfChoice = {
  icon: 'Ungroup',
};
export const CONVERT_TEXTS_ICON: IconOfChoice = {
  icon: 'Numbers',
};
export const CHANGE_ICONS: Partial<Record<SheetChange, MenuCommand['icon']>> = {
  insertRowAbove: 'TableRowInsertAbove',
  insertRowBelow: 'TableRowInsertBelow',
  insertColumnLeft: 'TableColumnInsertLeft',
  insertColumnRight: 'TableColumnInsertRight',
  moveRowsUp: 'ArrowUp',
  moveRowsDown: 'ArrowDown',
  moveColumnsLeft: 'ArrowLeft',
  moveColumnsRight: 'ArrowRight',
  resizeRows: 'RowHeight',
  resizeColumns: 'ColumnWidth',
  deleteRows: 'TableRowDelete',
  deleteColumns: 'TableColumnDelete',
  sortAscending: 'SortAscending',
  sortDescending: 'SortDescending',
  sortRangeAscending: 'SortAscending',
  sortRangeDescending: 'SortDescending',
  groupRows: GROUP_ICON.icon,
  groupColumns: GROUP_ICON.icon,
  ungroupRows: UNGROUP_ICON.icon,
  ungroupColumns: UNGROUP_ICON.icon,
  collapseRows: null,
  collapseColumns: null,
  expandRows: EXPAND_ROWS_ITEM.icon,
  expandColumns: EXPAND_ROWS_ITEM.icon,
  hideRows: 'EyeSlash',
  hideColumns: 'EyeSlash',
  ...MERGE_TOOL_ICONS,
  convertTexts: CONVERT_TEXTS_ICON.icon,
};
export const iconOfChange = (change: SheetChange) => CHANGE_ICONS[change];
export const SORT_CHANGES_BY_SCOPE: Record<SortScope, Record<SortDirection, SheetChange & CommandOfOneRange>> = {
  sheet: {
    ascending: 'sortAscending',
    descending: 'sortDescending',
  },
  range: {
    ascending: 'sortRangeAscending',
    descending: 'sortRangeDescending',
  },
};
/** The lines the freeze rows of the menu are for, and how the menu words them. */
export interface FreezeMenuLines {
  what: LinesAxisName;
  inWords(count: number): string;
  forWholeLinesInWords(count: number): string;
  whyNoRoom(): string;
}
export const FREEZE_MENU_LINES: FreezeMenuLines[] = [
  {
    what: 'rows',
    inWords: rowsFromFirstLabel,
    forWholeLinesInWords: freezeRowsLabel,
    whyNoRoom: sheetMessages.tooManyRowsToFreeze,
  },
  {
    what: 'columns',
    inWords: columnsFromFirstLabel,
    forWholeLinesInWords: freezeColumnsLabel,
    whyNoRoom: sheetMessages.tooManyColumnsToFreeze,
  },
];
export const MENU_OF_HANDLE_ATTRIBUTE = 'data-menu-of-handle';
export const isOnlyAltPressed = ({ altKey, shiftKey, ctrlKey, metaKey }: Pick<KeyboardEvent, 'altKey' | 'shiftKey' | 'ctrlKey' | 'metaKey'>) =>
  altKey && !shiftKey && !ctrlKey && !metaKey;
export const WHEEL_SLACK_BEFORE_CLOSE_PX = 8;
export const canScrollVertically = (element: Element) =>
  element.scrollHeight > element.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(element).overflowY);
export const holdsScrollerWithin = (element: Element) =>
  Array.from(element.children).some((child) => canScrollVertically(child) || Array.from(child.children).some(canScrollVertically));
export const CELL_MENU_TOUCH_GUARD: TouchGuardKey = {};
export const FORMATTING_MENU_MAX_VISIBLE_ITEMS = 26;
export const MENU_ON_CELLS_ATTRIBUTE = 'data-menu-on-cells';
export const armCellMenuTouchGuard = (menu: Element) => armTouchOpenGuard(CELL_MENU_TOUCH_GUARD, menu.ownerDocument, menu);

export const CellMenu = React.memo(CellMenuBody, (before, after) => !before.isOpen && !after.isOpen);
/** The chart a menu opened on, and the attributes that mark the menu as its. */
export interface ChartOfMenu extends NonNullable<NonNullable<PageView['menu']>['ofChart']> {
  mark: ReturnType<typeof placementIdAttributes>;
}
/** What the cell type rows of the menu read of the selection, and what they call besides choosing a format. */
export type CellTypesOfMenu = {
  arePeopleSelected: boolean;
  areCellsBlank: boolean;
  examples: ExamplesOfNumberFormats;
} & Omit<CellTypeOptions, 'decimalPlaces' | 'checkboxesToSet'>;
/** What the cell type rows of the menu call, and how the menu stands. */
interface CellTypeMenuCalls {
  isOneRangeNeeded: boolean;
  isPointerCoarse: boolean;
  onChosen: NumberFormatMenuItemsProps['onChosen'];
  onInsertChosen(what: CellControlInPlaceOfFormat): void;
  onClosed(): void;
}
/** What the page adds to its view for the cell menu. */
export interface CellMenuShown extends Pick<CellMenuCommandsProps, 'heldToPaste' | 'keyThatPastes'> {
  isCommentOffered: boolean;
  canPasteValuesOnly: boolean;
  canInsertChart: boolean;
  canCellsMakeChart: boolean;
  cellTypes: CellTypesOfMenu;
  isChatToBeHad: boolean | null;
  doCellsShowError: boolean;
  canActiveCellBeFixedHere: boolean;
  isFixOfActiveCellYetToBeKnown: boolean;
  rulesSuggested: readonly ShownSuggestion[] | null;
  isPolishOn: boolean;
}
export interface CellContextMenuProps
  extends Pick<
    CellMenuCommandsProps,
    | 'onLinkOpened'
    | 'onLinkCopied'
    | 'onLinkFormAsked'
    | 'onCopyOrCutChosen'
    | 'onPasteChosen'
    | 'onCommentChosen'
    | 'onSortAndFilterAsked'
    | 'onOwnFilterRemoved'
    | 'onFormatAsTableChosen'
  > {
  isOpen: boolean;
  askForCommands: AskForCommands | null;
  view: PageView;
  besideView: CellMenuShown;
  dispatch: SheetController['dispatch'];
  onChartCardAsked(isByKey: boolean): void;
  onGroupLevelChosen(lines: GroupLevelChosen['of'], level: GroupLevelChosen['level']): void;
  onConditionalFormatsAsked(): void;
  onChartEditChosen(placementId: string): void;
  onChartCopyChosen(): void;
  onChartDeleteChosen(isByKey: boolean): void;
  onWindowLeftWithMenuAskedAt(at: PagePoint): void;
  anchor: AnchorOnPage;
  whatHasCaretAfter: LayerFinalFocus;
  wasChatToBeHad: boolean;
  onAgentAskedInComment(): void;
  onFixAsked(): void;
  onClosed(): void;
  onKeyDownInMenuOfHandle(event: React.KeyboardEvent<HTMLElement>, lit: ItemLitInMenu): void;
  onInsertChosen(what: CellControlInPlaceOfFormat): void;
  onAgentAsked(doCellsShowError: boolean): void;
  onOpened(): void;
  couldCommentGoToAgent(): boolean;
  onSuggestedRulesWanted(): void;
}
/** The words of a row a sheet change makes, besides its label. */
interface ChangeItemWords {
  hint?: string | null;
  foundByTyping?: string | null;
}
/** A submenu, or in its place a row that tells why it is off. */
interface SubmenuOrOff {
  icon: IconName;
  label: string;
  whyOff: string | null;
  rows: React.ReactNode;
}
