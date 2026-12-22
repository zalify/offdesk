import { DEFAULT_TOAST_TIMEOUT_MS, useToasts } from '../kit/toast.tsx';
import { focusAnnotateToolbar } from '@openartifactsai/editor-kit';
import { isComposingKey } from '@openartifactsai/ui/keys';
import { insertIntoTextSelection, textCaretAfterKey, type TextSelection } from '../editor/text-caret.ts';
import { WaitOnPersonContext } from '../kit/wait-on-person.ts';
import { getHeaderWindowHeight } from '../shell/header-window.ts';
import type { ScenarioRowShared } from '../words/table-holds.ts';
import type { WaitOnPerson } from '../agent/activity.ts';
import { UiRoot } from '../kit/theme.tsx';
import { useStore } from 'zustand';
import { useConnectionProblem } from '../shell/connection-news.ts';
import { rotatedResizeCursor } from '../kit/selection-frame.tsx';
import { likelyHasKeyboard, subscribeSheetMedia, usesCoarsePointer } from '../kit/platform.ts';
import { Button } from '../kit/button.tsx';
import { Icon, type IconName } from '../kit/icon.tsx';
import { TooltipGroup } from '../kit/tooltip.tsx';
import type { BrowserSide, CellsHeldForChart, SheetController } from '../state/controller.ts';
import type { SheetClipboard } from '../clipboard/page-clipboard.ts';
import type { FrameChrome } from '../shell/frame-chrome.ts';
import type { ConnectionNews } from '../shell/connection-news.ts';
import type { WordsOfLoad } from '../shell/load-announcer.ts';
import type { ChatWithAgent } from '../agent/chat-with-agent.ts';
import type { StockChartMaker, ChartWriterByAgent } from '../charts/new-charts.ts';
import type { ChartEditsByAgent } from '../charts/agent-edits.ts';
import type { ChartCardCount } from '../agent/changes-by-agent.ts';
import type { HostComments } from '../comments/agent-ai-comments.ts';
import type { MouseAroundComments } from '../comments/mouse-around.ts';
import type { ChartsRunOn, CardUnderChart } from '../charts/placed-views-layer.tsx';
import type { LinkPlace } from '../links/cell-links-view.tsx';
import type { PasteKeyTracker } from '../clipboard/paste-keys.ts';
import type { FindTextGiven } from '../ui/find-bar.tsx';
import type { PagePoint } from '../comments/page-comments.ts';
import type { FilesForAgent } from '../agent/files-for-agent.ts';
import type { ZoomStore } from '../grid/zoom.ts';
import type { PersonInputWatch } from './input-watch.ts';
import type { GridPoint, PaneRect } from '../grid/geometry.ts';
import type { PointBox } from '../grid/zoom.ts';
import type { AnchorOnPage } from '../chips/people-list-view.tsx';
import type { GridDrawingProps } from '../grid/grid-drawing.tsx';
import type { GridOfPage, PageView } from '../view/page-view.ts';
import type { PageMode } from '../state/transitions.ts';
import type { KeyPress, LinkCardAsked, ChosenIn, PageEvent } from '../state/event-reducer.ts';
import type { KeyEventFields, KeyWithModifiers } from '../keys/key-press.ts';
import type { Wait } from '../state/calculating-shown.ts';
import type { AllSavedSay, LongCalculationSay } from '../ui/save-status.tsx';
import type { EntryBox } from '../editor/entry-boxes.ts';
import type { EntryEditorElement } from '../dom/entry-editor.ts';
import type { DrawnBox } from '../grid/view-boxes.ts';
import type { EditingMode } from '../state/transitions.ts';
import type { EditTextChanged } from '../state/event-reducer.ts';
import type { PlaceOfKeyboard } from '../agent/added-to-message-notices.tsx';
import type { PressTracker } from './press-tracker.ts';
import type { WindowFocusWatch } from './focus-guards.ts';
import type { PopupOverEntry } from '../state/list-cards.ts';
import type { SelectionHandle } from '../kit/selection-frame.tsx';
import type { KeyAct } from '../keys/key-acts.ts';
import type { CaretGoneTo, CaretOtherEnd } from '../charts/placed-views-layer.tsx';
import type { PlacedViewAct } from '../state/event-reducer.ts';
import type { LinkCardAskedAtPointer } from '../links/cell-links-view.tsx';
import type { ZoomFit } from '../grid/zoom.ts';
import type { TapOnPlacedView } from '../charts/placed-views-layer.tsx';
import type { Taps } from '../selection/finger-taps.ts';
import type { Finger } from '../grid/pinch-zoom.ts';
import type { CaretAtEnd } from '../state/initial-state.ts';
import type { EntryEditorChange } from '../editor/entry-field.tsx';
import type { PickerAskedInCellsMenuBy } from '../ui/format-toolbar.tsx';
import type { MenuOpenChange } from '../ui/sheet-tabs/add-sheet.tsx';
import type { CellAt } from '@openartifactsai/sheets-core';
import type { ActInDropdownPane } from '../chips/dropdown-pane.tsx';
import type { ActInRulesPane } from '../format/conditional/pane-state.ts';
import {
  connectedTableMessages,
  connectedTableStandsWordParts,
  unnamedConnectedColumnLabel,
  aggregateColumnWordOrder,
  emptyConnectedTableWords,
  connectedTableRowCountWords,
} from '../tables/connected-table-messages.ts';
import { ConnectedTableBar } from '../tables/connected-table-bar.tsx';
import { isConnectedTableBarShown } from '../tables/connected-table-view.ts';
import { TableSourcePane } from '../tables/table-source-pane.tsx';
import type { ActInSortPane } from '../tables/sort-pane-view.tsx';
import type { VersionHistoryAct } from '../state/event-reducer.ts';
import type { ItemLitInMenu } from '../tables/table-handle-menu.ts';
import type { FieldOfChipsBox } from '../chips/field-of-chips.tsx';
import type { FixPillAct } from '../formulas/fix/fix-pill.tsx';
import type { CellsToSortChosen } from '../state/event-reducer.ts';
import type { GroupLevelChosen, OwnFiltersCleared } from '../state/event-reducer.ts';
import type { CellHistoryScope } from '../state/initial-state.ts';
import type { ColumnId, SheetId, SortDirection } from '@openartifactsai/sheets-core';
import type { OwnFilterListActs } from '../tables/own-filter-list-view.tsx';
import type { FilterButtonPressed } from '../tables/filter-buttons-layer.tsx';
import type { BorderChoice } from '../format/borders.ts';
import type { FormatCommand } from '../format/format-commands.ts';
import type { FileOrWhyNotRead } from '../import/csv-file.tsx';
import type { RulesPaneAction } from '../format/conditional/pane-state.ts';
import type { RuleNumber } from '../format/conditional/ask-agent-about-rule.tsx';
import type { FixesAct } from '../formulas/fix/errors-notice.tsx';
import type { ChartKindOrAny, WhyNoChart } from '../charts/chart-words.ts';
import type { ChartEndWord, ChartLane } from '../agent/changes-by-agent.ts';
import type { ChartMaking } from '../charts/chart-making.ts';
import type { AskSentToChat, ChartChangeOutcome } from '../messages/charts.ts';
import type { ChartNodeSwap } from '../charts/widget-nodes.ts';
import type { SendToAgentAboutView } from '../charts/placed-views-layer.tsx';
import type { OfferAtSelection } from '../ui/offers-at-selection.tsx';
import type { ContextToolsState } from '../ui/toolbar/context-tools.ts';
import type { ConnectionBackSay } from '../ui/save-status.tsx';
import type { FontMark } from '../state/initial-state.ts';
import type { SelectionForAgent } from '../state/initial-state.ts';
import type { LinkExplainedView } from '../view/page-view.ts';
import type { BlankCellWords, StyleWithVariables } from '../grid/cell-drawing.tsx';
import type { CalendarUnderCellProps } from '../chips/calendar-under-cell.tsx';
import type { DropdownListUnderCellProps } from '../chips/dropdown-list.tsx';
import type { PeopleListProps } from '../chips/people-list-view.tsx';
import type { TimeListPopupProps } from '../editor/time-list-popup.tsx';
import type { WordsOfferedButtonProps } from '../editor/words-offered-view.tsx';
import type { ConditionalFormattingPaneProps } from '../format/conditional/pane.tsx';
import type { CustomNumberFormatDialogProps } from '../format/custom-number-format-dialog.tsx';
import type { ColumnWidthDialogProps } from '../grid/column-width-dialog.tsx';
import type { GroupMarginProps } from '../grid/group-margin.tsx';
import type { RowHeightDialogProps } from '../grid/row-height-dialog.tsx';
import type { ImportDialogProps } from '../import/import-dialog.tsx';
import type { CaretTarget, OwnFilterBarViewProps } from '../tables/own-filter-bar-view.tsx';
import type { SortFilterCardListProps } from '../tables/sort-filter-card.tsx';
import type { CellContextMenuProps } from '../ui/cell-menu/cell-menu.tsx';
import type { FormattingToolbarProps } from '../ui/format-toolbar.tsx';
import type { LocaleTimeZoneDialogProps } from '../ui/locale-time-zone-dialog.tsx';
import type { SheetPickerProps } from '../ui/sheet-tabs/sheet-picker.tsx';
import type { ViewMenuProps } from '../ui/view-menu.tsx';
import * as React from 'react';
import * as ReactDOM from 'react-dom';
import { TOOLBAR_TAB_STOP_SELECTOR, toolbarTabStopOf, notifyKeysHintListeners } from '../ui/toolbar/keys-hint.tsx';
import {
  LINK_AMONG_TEXT_ATTR,
  LINK_IN_WORDS_ATTR,
  openLinkIfShown,
  openLinkUnlessCommentMode,
  linkPlaceOfUrl,
  openLinkFromKey,
  useLinkPressHandler,
  useLinkPressCursor,
  LINK_ADDRESS_ID,
} from '../links/cell-links-view.tsx';
import {
  cellPositionOfElement,
  GridDrawing,
  boxInBody,
  zoomedEntryBox,
  entryTextLinesBox,
  boxClampedBetween,
  cellEntryBoxStyle,
  entryGridlineOverlap,
  gridlinesDataAttribute,
  outlineBoxInBody,
  ColumnButtonsShownContext,
  USE_HIDDEN_CELL_TEXT,
} from '../grid/grid-drawing.tsx';
import { registerMarkingGrid } from '../comments/annotate.ts';
import { pointInZoomedElement, unzoomLength, boxOnScreen, clampZoom, zoomToFit, zoomForFitting, withFitZoom, zoomedStyle, useZoom, zoomToFitWidth, cellsWidthWithMargins } from '../grid/zoom.ts';
import { sheetMessages } from '../i18n/sheet-messages.ts';
import { CHARTS_ALWAYS_KEPT } from '../charts/agent-edits.ts';
import { BlankCellWordsContext, BLANK_CELL_WORDS_BY_PLATFORM, textClearanceStyle, fillPaintStyle, textPaintStyle, paintDataAttributes, TextWidthProvider, peopleListKeepsToColumn, personChipLinesOfCell, KeyboardLikelyContext } from '../grid/cell-drawing.tsx';
import { useInvisibleGridText } from '../grid/cell-drawing-values.ts';
import { useCellsAsBefore, useChangesComingIn, useChangesComingInClock, ChangesComingInLayer } from '../agent/changes-coming-in.tsx';
import { useLingeringRows } from '../ui/lingering-rows.ts';
import { IS_IOS_BROWSER } from '../grid/cell-drawing-values.ts';
import { useLineKeys } from '../grid/line-keys.ts';
import { NO_WORDS_OF_LOAD } from '../shell/load-announcer.ts';
import { NO_CHAT_WITH_AGENT, cleanAskWords } from '../agent/chat-with-agent.ts';
import { NO_CHART_MAKER, insertChartWrittenByAgent, insertChartWrittenForTables } from '../charts/new-charts.ts';
import { NO_AGENT_AI_COMMENTS } from '../comments/agent-ai-comments.ts';
import { noMouseAroundComments } from '../comments/mouse-around.ts';
import { CHARTS_RUN_ON_NOTHING, findPlacedViewCaret, PLACED_VIEW_CARET_SELECTOR, isPlacedViewAskInput, placementIdOfElement, findPlacedViewAskInput, doesCaretStayWithPlacement, isInPlacedViewAskBox, isInPlacedViewControls, getPlacedViewRect, isInPlacedViewCardOrTools, howCaretComesToPlacedView, PlacedViewsLayer, placedViewDrawingId } from '../charts/placed-views-layer.tsx';
import { DRAG_START_DISTANCE } from '../grid/geometry.ts';
import { useIsTrueForVisibleMs, LONG_RETRY_WARNING_MS, saveStatusCard, LONG_SAVE_NOTICE_DELAY_MS, nextIsLongSaveTold, lossNewsAtAllSaved, nextAllSavedSay, areEditsNewlyDropped, SAID_NOTICE_SHOWN_MS, nextLongCalculationSay, doesStepOutLeaveNotice, nextConnectionBackSay as nextConnectionBackSayImported, isNoticeApartFromSaveCard, SaveStatusToast, isSavingStoppedRefusal, calculatingWords } from '../ui/save-status.tsx';
import { useKeysOffCells, doCellsTakeNoText } from './keys-off-cells.ts';
import { preventMouseDownDefault, IS_APPLE_PLATFORM, isContextMenuClick, isTouchOrPenPointer, opensMenuAtPointer } from '../ui/dom-events.ts';
import { preventPageScrollOverField } from '../shell/touch-scroll-under-keyboard.ts';
import { isEntryEditor, entryEditorOf, isTextInputOrEntryEditor } from '../dom/entry-editor.ts';
import {
  useCellEntryFieldEvents,
  isWordsOfferedKeyDrawn,
  isOnWordsOfferedButton,
  WordsOfferedAnnouncer,
  WordsOffered,
  WordsOfferedButton,
} from '../editor/words-offered-view.tsx';
import { useEntryBoxes, giveEntryBoxOfItsOwn, caretInEntryPatch, typingBoxOf, giveEntryBoxToFormat, forgetCaretPlacement, isPastingIntoEntryNow, writeIntoBox } from '../editor/entry-boxes.ts';
import { initialSidePaneWidth, focusPaneStart, focusSidePaneOrTitle, SHEET_BEHIND_SIDE_PANE_CLASS, SidePaneShutContext, isPanePropertyRow, besideSidePaneProps } from '../ui/side-pane/side-pane.tsx';
import { useWaysInWaitedFor, useAnnouncementsUnderWay, useAgentAskedFromWaysIn, useWaysInShown, useWaysInOutOfSightReport, useEscapeSendsWaysInAway, useWaysInFocusKeeping } from '../ui/ways-in/ways-in-state.tsx';
import { setWaysInShown } from '../ui/toolbar/ways-in-shown.ts';
import {
  TOAST_SELECTOR,
  OPEN_DIALOG_SELECTOR,
  AT_FOOT_ATTRIBUTE,
  DIALOG_ROLE_SELECTOR,
  MOVED_WHILE_FADING_ATTRIBUTE,
  STATUS_ROLE_SELECTOR,
  isInsideUnpinnedToast,
  isInsideToast,
  hasInteractiveToast,
} from '../shell/ui-root.tsx';
import { COLUMN_HEADER_HEIGHT, cellPaddingBesideBox } from '../grid/cell-metrics.ts';
import { clipBoxToShown, commentMarksAtPoint } from '../grid/view-boxes.ts';
import {
  boxesNoticesMustNotCover,
  shouldNoticesSitAtFoot,
  noticeSpotAtFoot,
  noticeLiftToClearCells,
  NOTICE_STACK_STEP_PX,
} from '../shell/notice-placement.ts';
import { useColumnGripCalled, cellOfGripPressed, ColumnGrips, ColumnsRiding, UndoAgentTurnCard, DoneByAgentCard, useLingeringValue } from '../agent/done-by-agent.tsx';
import { useCommentMode } from '../comments/comment-mode.ts';
import { commentCornerKeyOf, commentCardPlaces, markCommentLayersUnderMouse, didMouseLeaveIntoOverlay } from '../comments/card-places.ts';
import {
  OFFERS_AT_SELECTION_BUTTONS_SELECTOR,
  isInOffersAtSelection,
  focusNeighbourOffer,
  isInExpandedEntry,
  OffersAtSelection,
  ExpandedEntryFinishButton,
  ExpandButtonAtSelection,
} from '../ui/offers-at-selection.tsx';
import {
  AT_END_OF_SHEET_FIELDS,
  isInAtEndOfSheet,
  isAtEndOfSheetInput,
  focusAtEndOfSheetField,
  ADD_MORE_COLUMNS_BUTTON_ID,
  AddAtEndOfSheet,
} from '../grid/add-at-end.tsx';
import { ERRORS_OFFERED_ATTRIBUTE, isPlainTabWhileNavigating, didFocusLeaveByTab, partStepOfTabInEntry, hasShortcutModifier, askAgentToFixOfferedErrors, areMoreErrorsThanKnown, noteErrorsKnownOf, doesKeyStepBackIntoCellsButF6, isTrustedPlainTab, ErrorsNotice } from '../formulas/fix/errors-notice.tsx';
import {
  useIsComposing,
  withoutOfferWhenComposing,
  formulaOfferActiveDescendant,
  WaitForFormula,
  FormulaArriving,
  FormulaFromWordsHelp,
} from '../formulas/from-words/offer-list.tsx';
import { watchWindowFocusLeft, createScrollGestureTimer, holdProgrammaticFocus, isTrustedPointerDownEvent } from './focus-guards.ts';
import { areFocusLeftChecksHeld, whenWindowBlurred, isFocusWithinSameMenu, whenBlurredToNothing, GOES_TO_CELL_BEHIND_ATTRIBUTE, CellBehindBar, CellAddressAnnouncement, whenBlurredToNothingChecked } from '../grid/focus-left.tsx';
import { RecordsTable, RECORD_HEIGHT_PX } from '../tables/records-view.tsx';
import { scrollByDelta } from '../ui/overlay-scrollbar.tsx';
import { cornerStyleOnTables } from '../agent/agent-at-work.tsx';
import { joinMessageParts, sheetLanguageMarker } from '../i18n/messages.ts';
import type { RecordsTableProps } from '../tables/records-view.tsx';
import { ProtectionDialog } from '../ui/protection-dialog.tsx';
import type { ProtectionDialogProps } from '../ui/protection-dialog.tsx';
import { DefaultAndLimitsDialog } from '../ui/defaults-and-limits-dialog.tsx';
import type { DefaultAndLimitsDialogProps } from '../ui/defaults-and-limits-dialog.tsx';
import { NamedRangesPane } from '../ui/side-pane/named-ranges-pane.tsx';
import type { NamedRangesPaneProps } from '../ui/side-pane/named-ranges-pane.tsx';
import { ChangedCellsPane } from '../ui/side-pane/changed-cells-pane.tsx';
import type { ChangedCellsPaneProps } from '../ui/side-pane/changed-cells-pane.tsx';
import { copyKeyEventForHandOver, HANDED_OVER_KEY_EVENTS } from '../ui/keyboard-handoff.ts';
import { focusMoveOfKey, isActLeftToCtrlAlt, keyActOf, doesPopupLetLineBreak, listKindOfShortcut, movesCaretInEntry } from '../keys/key-acts.ts';
import { slideOffsetNow, useTabsAway, watchKeyboardSlides } from '../shell/tabs-away.ts';
import {
  getBottomSafeAreaInset,
  getKeyboardInset,
  setBarsInsetAtFoot,
  subscribeBottomInsets,
  useCoveredUnderCellsProperty,
  useFootInsetOf,
  getCoveredUnderCells,
} from '../shell/bottom-insets.ts';
import { isOnPhone, isNarrowByTouch, isCoarsePointerNow, useNarrowPhone, useOnPhone, isTouchBelowSm, useCoarsePointer, useNarrowByTouch, isPhoneWide, useIsPhoneWide } from './media-queries.ts';
import { defaultRowHeightAtDensity } from '../grid/cell-metrics-values.ts';
import { useFormulaBarRemountKey } from '../editor/formula-bar-remount.ts';
import { isModalOpen, FIND_BAR_INSET } from '../ui/find.ts';
import { groupLevelCount, gridHeaderRoomStyle, groupMarginRoomStyle, GroupMargin } from '../grid/group-margin.tsx';
import { useFormulaBarLines, firstLineWidthStyle } from '../editor/formula-bar-folding.tsx';
import { isFormulaText, DROPDOWN_SCROLL_SLOP } from '../chips/dropdown-pane-edits.ts';
import { useAnnouncedLastDone, announcementOfLastDone } from '../ui/last-done-announcer.ts';
import { afterNextFrameOrTimeout } from '../utils/next-frame.ts';
import { useNameFlagsAtPointer } from '../presence/flags-at-pointer-hook.ts';
import { useFilterButtonPointedAt, useOfFoundTablesShown, FilterTableOutlines, FilterButtonsLayer } from '../tables/filter-buttons-layer.tsx';
import {
  useTableHandleCall,
  tableKeyOfHandleAt,
  isAtTableHandleOverRowNumber,
  TableHandle,
  activeTableHandleKey,
  rowNumberUnderTableHandle,
} from '../tables/table-handle.tsx';
import { useGridZoomGestures, isMomentumWheel, readZoomLeftToPage, writeZoomLeftToPage } from '../grid/zoom-gestures.ts';
import { useStepBackIntoCells, ReaderPageAnnouncer, ReadersScroller } from '../state/step-back-into-cells.tsx';
import type { ReaderScrollerForm } from '../state/step-back-into-cells.tsx';
import {
  useErrorCardHover,
  errorCellUnderMouse,
  askFixOfErrorCard,
  ErrorCard,
  askToFixConnectedColumn,
} from '../formulas/error-card.tsx';
import {
  useLinkCardHover,
  useLinkCardSeen,
  copyTextWithExecCommand,
  linkUnderMouse,
  linkAtPointerPoint,
  LinkCard,
} from '../links/link-hover-card.tsx';
import { findStepShortcut, isFindShortcut, isReplaceShortcut, FindBarUnlessGivenUp, MAX_FIND_SEED_LENGTH } from '../ui/find-bar.tsx';
import { isKeyboardShortcutsKey, isElementLiveAndNotInert, KeyboardShortcutsDialog } from '../ui/keyboard-shortcuts-dialog.tsx';
import { HideKeyboardButton, isGoToCellKey } from '../keys/all-commands-menu-key.tsx';
import { CELL_HISTORY_CARD_ATTRIBUTE, CellHistoryPopover } from '../history/cell-history-popover.tsx';
import { INITIAL_FOCUS_IS_SAFE_ATTRIBUTE } from '../import/discard-import-dialog.tsx';
import { refocusInContextBar, createWindowFocusCheck, createFingerPressTracker, createFingerTapCaret, isFocusOutsideSearchOrErrors, useFocusKeptOnLeave, caretOffsetAtPoint } from '../grid/focus-keeping.ts';
import {
  shownSheetIdOf,
  dropAddedChartMaking,
  chartMakingForView,
  placedViewOfAddedChart,
  addedChartForCard,
  dropChartMakingOfNth,
  awaitedChartMaking,
  settleChartMaking,
  chartMakingOutcome,
  isAddedChartStillAtPress,
} from '../charts/chart-making.ts';
import { EMPTY_CLIPBOARD_CONTENT } from '../clipboard/formats.ts';
import { pasteChosenFrom, wasExecCommandHandled, pasteOfLastPutHere, isEmptyDocsPaste, listPasteAsText } from '../clipboard/page-clipboard.ts';
import { normalizeLineBreaks, flattenEnteredText, trimTrailingNewlines } from '../format/shown-text.ts';
import { isOneLineEditor, NAVIGATING_MODE, isMenuHoldingField } from '../state/transitions.ts';
import { MODIFIER_KEYS } from '../state/escape.ts';
import {
  isAltCommandPress,
  isFillDownOrRightKey,
  isCommandHeld,
  isTypingKey,
  latinKeyOf,
  readKeyPress,
  isAlignRightKey,
} from '../keys/key-press.ts';
import { createPressTracker } from './press-tracker.ts';
import { tellPopupOfPlaceholder } from '../charts/chart-placeholders.tsx';
import { createPasteKeyTracker } from '../clipboard/paste-keys.ts';
import { TABLE_CARD_WIDTH, useHungTableCardPlace } from '../tables/hung-card-place.ts';
import { BLANK_AND_FORMULA_ENTRY_MODES } from '../editor/typed-keys.ts';
import { isOpenLinkShortcut } from '../links/url-display.ts';
import { isInClosingContextBar, watchCompositionAfterFocus, InFormatMenuContext } from '../ui/toolbar-tooltip.tsx';
import { CONTEXT_BAR_PART_ATTRIBUTE } from '../ui/toolbar-tooltip-values.ts';
import { isRepeatedEnterOrSpace, LayerFocusContext, type LayerFocus, type LayerFocusGiveBack, type LayerFocusOptions } from '../ui/repeated-key-guards.tsx';
import { placedViewKeyAct, isUndoOrFormulasToggle } from '../charts/placed-views.ts';
import { fontMarkOfShortcut, IS_APPLE_SYSTEM_FONT, OPEN_OVERLAYS_SELECTOR, isPointerPressed } from '../editor/text-looks.ts';
import { defaultSheetName } from '../i18n/sheet-names.ts';
import { fixWaitingUnderPointer, pointClampedToRight, useFixPointer, FixPill } from '../formulas/fix/fix-pill.tsx';
import { useOverscrollBounce, overscrollOf } from '../ui/overscroll-bounce.ts';
import { useFingerFling } from '../grid/finger-fling.ts';
import { usePinchZoom } from '../grid/pinch-zoom.ts';
import { createChartTapTracker } from '../charts/chart-taps.ts';
import { createLineBoxPresses, undoOfferToShow, LingeringEntryInput, CalculatingSpinner } from '../editor/entry-field.tsx';
import { NO_TAPS, isTapOnGrid, TAP_HOLD_LIMIT_MS, isSoonAfterCellTap, tapsAfterPress, tapOnGrid, gridSpotAt, settleTaps, DOUBLE_TAP_GAP_MS, TAP_SLOP_PX, mayTapBeTold, tapsAfterLift } from '../selection/finger-taps.ts';
import { armCellMenuTouchGuard, MENU_ON_CELLS_ATTRIBUTE, CellMenu, type CellTypesOfMenu } from '../ui/cell-menu/cell-menu.tsx';
import { historyStepOfInputType, isHistoryOrDropInputType, isTypingInputType } from '../editor/commit-entry.ts';
import { isFilterBarAskOpen, SortFilterCardPopover, OwnFilterBarView, SheetChangesBar } from '../tables/own-filter-bar-view.tsx';
import { isPaneMenuOfContextBar } from '../state/context-bar.ts';
import { CustomSortPane } from '../tables/sort-pane-view.tsx';
import { contextBarMenuHandlers } from '../ui/context-bar-menus.ts';
import { isFormatMenuKeepingEntrySelection, isFormatChoiceKeepingEntrySelection } from '../ui/toolbar-entry-selection.ts';
import { sheetPrefixForFormula } from '../formulas/references.ts';
import { GUESS_TABLE_FOR_ROWS_ASK, ROWS_ASK_PRESSED_LABEL } from '../tables/rows-asked-for.ts';
import { keyTargetAtTableMenu } from '../tables/table-handle-menu.ts';
import { DEFAULT_CELL_FORMAT } from '../model/cell-format.ts';
import { POPUP_EDGE_GAP } from '../ui/popup-placement.ts';
import { exampleOfChoice, CUSTOM_FORMAT_PRESS } from '../format/number-format-choices.ts';
import { isDialogAskBeyondFormats } from '../format/custom-number-format.ts';
import { browserTimeZone } from './browser-locale.ts';
import { doesSelectionShowError, fixOfferInMenu, askAgentAboutSelection, isCommentAskOfSelectionLit, rangeAskedOfAgent, askAgentOfSelection, askFixOfCellShut, askFixesOfSelection, askFixErrorOfActiveCell, type AskOfSelectedRecords } from '../agent/ask-agent-menu.tsx';
import { watchAgentAskedUnderAt } from '../agent/chat-or-comment.ts';
import { storeDensity } from './density-preference.ts';
import { readTablesNotFormatted, writeTablesNotFormatted } from '../tables/tables-not-formatted.ts';
import { OwnFilterListView } from '../tables/own-filter-list-view.tsx';
import { askPersonActions } from '../chips/people-list.ts';
import { insertCellControl, cellControlInsertChoices, type CellControlInsertCalls } from '../ui/toolbar/number-format-menu.tsx';
import { ConditionalAskCard } from '../format/conditional/ask-list.tsx';
import { closeOpenMenusAndPopovers } from './page-guards.ts';
import { canSwitchSheetWhileEditing } from '../formulas/sheet-pointed-in.ts';
import { isFormulaAskedOrProposed } from '../formulas/from-words/actions.ts';
import { useImportFilePicker, importFileChoices } from '../import/csv-file.tsx';
import { PageFileDrop, canTakeDroppedFile, isExcelFileName, isUnimportableFile } from '../import/page-file-drop.tsx';
import { NO_FILES_FOR_AGENT, type AgentFileSource } from '../agent/files-for-agent.ts';
import { AGENT_NOT_AT_WORK } from '../debug/start.ts';
import { trackCellsAddedToChat, CellsAddedAnnouncer, AddedToMessageToast } from '../agent/added-to-message-notices.tsx';
import { newInteractiveSitting } from '../charts/interactive-frame-talk.ts';
import { askAgentForRulesInChat, askAgentAboutRule, translateYOf, useBarsPulledByFinger, BarSurface } from '../format/conditional/ask-agent-about-rule.tsx';
import { FOOT_ROOM_OF_SIDE_CARD_PROPERTY, SIDE_CARD_ROOM_CHANGED_EVENT } from '../ui/toolbar/more-menu.tsx';
import { createPressForFixesTracker } from '../formulas/fix/press-for-fixes.ts';
import { chartMessages, chartChangeOutcomeWords } from '../messages/charts.ts';
import { tabStopBefore, tabStopsIn } from '../ui/last-tab-stop-focus.ts';
import { GUIDE_STEP_ATTRIBUTE, useGuideControls, WAY_TO_CELLS_ATTRIBUTE, isShortOfGuideRoom, WalkthroughNote, WalkthroughCard, isGuideOutOfSight, type WalkOfGuide } from '../links/walkthrough-card.tsx';
import { pivotTableMessages, PivotTableOutOfDateBar, pivotOutOfDateWords } from '../tables/pivot-table-messages.tsx';
import { PivotTablePane } from '../tables/pivot-table-pane.tsx';
import type { PivotTablePaneProps } from '../tables/pivot-table-pane.tsx';
import { personChipLinesInRowHeight } from '../grid/chip-metrics.ts';
import type { GuideFromStream } from '../shell/sheet-links.ts';
import { InteractiveSheetSection } from '../charts/interactive-sheet-view.tsx';
import type { InteractivesRunOn } from '../charts/interactive-sheet-view.tsx';
import type { NamedViewsMenuProps } from '../tables/named-views-menu.tsx';
import type { PlacedViewFix } from '../charts/fix-of-placed-view.tsx';
import { SettledWordsAnnouncer, OpenedWordsAnnouncer, UndoOfferAnnouncer } from '../ui/settled-announcers.tsx';
import { areFixesOnOffer, ErrorsAtOpeningAnnouncer, ErrorsAtOpeningToast } from '../formulas/fix/errors-at-opening.tsx';
import { askChatAfterNoFix, NoFixToast, labelForFixRejection } from '../formulas/fix/no-fix-notice.tsx';
import { undoOfferOfChartAdded, ChartNotAddedToast, chartAddedAnnouncement, chartChangeAnnouncement } from '../charts/chart-added-toast.tsx';
import {
  chartCaptionOrName,
  chartKindNameOrAny,
  newChartTitle,
  CHART_MESSAGES,
  chartRefusalText,
  insertChartKindLabel,
  askWordsOfKind,
  mostAskedUnitsWithKind,
} from '../charts/chart-words.ts';
import { CHART_END_WORDS, chartEndWordOfAgent, countChartAsk, chartAskKindWord } from '../agent/changes-by-agent.ts';
import { isSingleCellSample } from '../charts/cells-held.ts';
import { STOCK_CHART_PROGRAMS } from '../charts/stock-programs.ts';
import { isChartMadeByPage, INSERT_CHART_LABEL, chartAskPayload, chartOffersForPage } from '../charts/chart-offers.ts';
import { shouldAskInChatInstead, chartAskFaultShown } from '../charts/ask-to-change-chart.ts';
import { ChartAskMenu } from '../charts/chart-ask-menu.tsx';
import { SortFilterCardList } from '../tables/sort-filter-card.tsx';
import { rootFontScale } from '../agent/agent-rows.tsx';
import { tableCardPlacement, hungCardUnderFilterButton } from '../tables/table-outlines.ts';
import { wrapTextTool } from '../ui/toolbar/wrap-text-tool.tsx';
import { chartThumbnailIcon } from '../charts/chart-thumbnail.tsx';
import { focusControlInWrapper, disabledByViewOnly, isWrapperOfDisabledControl } from '../ui/why-not.tsx';
import { useImportOnGrid, addPeopleOrOptionsLabel, ChipPickerList } from '../import/import-on-grid.tsx';
import { saveStatusText, savingChangesText, allChangesSavedText, editingBackOnText, reconnectedText, formulasCalculatedText, noticeText } from '../i18n/notice-labels.ts';
import { noticeGivesWay } from '../state/queries.ts';
import {
  highlightedOptionAnnouncement,
  betterListAnchorRect,
  comboboxAriaProps,
  listenForListUnderCellEvents,
  isListUnderCellRow,
  isRowFocusOnIos,
  isInListUnderCell,
} from '../ui/list-under-cell.tsx';
import { dropdownListIds, dropdownListIdsForVoiceOver, dropdownListWordsToSay, DropdownListUnderCell, openAboutInteractiveChart } from '../chips/dropdown-list.tsx';
import { peopleListCardIds, peopleListIdsForVoiceOver, peopleListLabel, peopleListRowWords, PeopleList } from '../chips/people-list-view.tsx';
import { timeListActiveDescendant, TimeListPopup, isOnFaceElement } from '../editor/time-list-popup.tsx';
import { functionListActiveDescendant, OPENS_FUNCTION_LIST_ATTRIBUTE, FunctionHelp } from '../formulas/function-list.tsx';
import { editingCellLabel, editingCellOnSheetLabel } from '../i18n/grid-action-labels.ts';
import { calendarCellComboboxProps, CalendarUnderCell } from '../chips/calendar-under-cell.tsx';
import { entryEditorLineStyle, entryEditorStyle, growEditorOnIos } from '../editor/ios-grown-editor.ts';
import { CHIP_FIELD_LINE_HEIGHT } from '../chips/field-of-chips.tsx';
import { NO_REFERENCES, isEntryUntouched } from '../formulas/reference-pointing.ts';
import { contextToolsShapeOf, nextContextToolsState } from '../ui/toolbar/context-tools.ts';
import { FormattingToolbar } from '../ui/format-toolbar.tsx';
import { rangeOfLinesOf } from '../agent/shown-by-agent.ts';
import { INTERACTIVE_SHEET_WORDS } from '../messages/line-groups.ts';
import { ViewMenu, isNavigationKeyEvent, DRAG_AFTER_PRESS_MS, VIEW_SETTLE_MS, describedByOfCellEditor } from '../ui/view-menu.tsx';
import { HARD_RELOAD_KEY_ROW_ATTRIBUTE } from '../ui/toolbar/text-menus.tsx';
import { SheetPicker, useSheetPickerKeys } from '../ui/sheet-tabs/sheet-picker.tsx';
import { personChipRemoveHint } from '../i18n/menu-labels.ts';
import { functionListLabel } from '../messages/formula-autocomplete.ts';
import { filterBarToAnnounce, FilterBarAnnouncer } from '../tables/filter-bar-announcer.tsx';
import { isFieldInList } from '../ui/field-in-list.tsx';
import { LINK_FORM_ATTR, LinkEditPopup } from '../links/link-edit-popup.tsx';
import { formulaBarPlaceholder, CellEntryHint } from '../editor/entry-hint.tsx';
import { FormulaBarReferenceHues } from '../editor/formula-bar-hues.tsx';
import { versionHistoryMessages } from '../history/version-text.ts';
import { ThemeChangeNotice, useGridHiddenFromReaders } from '../ui/theme-change-notice.tsx';
import { useNarrowLayout, RowsInView } from '../ui/sheet-tabs/tab-menu.tsx';
import { SelectedRangeAnnouncer, PointedCellsAnnouncer } from '../ui/selection-announcers.tsx';
import { AgentSaidAnnouncer } from '../agent/agent-said-announcer.tsx';
import { RuleEditorCursor } from '../format/conditional/rule-editor.tsx';
import { EarlierVersionAnnouncer, EarlierVersionBar, VersionNameField } from '../history/earlier-version-bar.tsx';
import { WaysInHintAnnouncer, WaysInToolbar } from '../ui/ways-in/ways-in-toolbar.tsx';
import { describeLastDone } from '../i18n/last-done-labels.ts';
import { shortcutListMessages } from '../messages/shortcut-labels.ts';
import { LiveAnnouncer, askAgentInWords } from '../ui/live-announcer.tsx';
import { formulasTookTooLongWords, ERROR_DESCRIPTION_ID, errorExplanationWords } from '../messages/formula-errors.ts';
import { PeopleListAnnouncer } from '../chips/people-list-announcer.tsx';
import { linkPositionText, commentModeHint, builtLinkAddressLabel, cellWithSelectionLabel } from '../i18n/status-labels.ts';
import { UndoOfferToast, isHangulTypingOnIos, useSheetSwitchMotion, SHEET_COMES_GROUND_CLASS, SHEET_COMES_VEIL_CLASS, SHEET_COMES_STILL_CLASS } from '../ui/undo-offer-toast.tsx';
import { MountedToast } from '../ui/mounted-toast.tsx';
import { PlacedViewFixAsk } from '../charts/fix-of-placed-view.tsx';
import { AgentUnavailableToast } from '../agent/agent-unavailable-toast.tsx';
import { LeaveCellsHint } from '../ui/leave-cells-hint.tsx';
import { CellsHeld } from '../tables/cells-held-copy.tsx';
import { GridScrollbars } from '../grid/scrollbars.tsx';
import { AddColumnsPopover } from '../ui/add-columns-popover.tsx';
import { ContentsBox } from '../ui/contents-box.tsx';
import { SelectionFigures } from '../ui/selection-figures.tsx';
import { ConditionalFormattingPane } from '../format/conditional/pane.tsx';
import { DropdownPane } from '../chips/dropdown-pane.tsx';
import { VersionHistoryPane } from '../history/version-history-pane.tsx';
import { ColumnWidthDialog } from '../grid/column-width-dialog.tsx';
import { RowHeightDialog } from '../grid/row-height-dialog.tsx';
import { SortScopeDialog } from '../tables/sort-scope-dialog.tsx';
import { CustomNumberFormatDialog } from '../format/custom-number-format-dialog.tsx';
import { HiddenTextPasteDialog, HiddenTextPasteCard } from '../clipboard/hidden-text-paste-dialog.tsx';
import { LocaleTimeZoneDialog } from '../ui/locale-time-zone-dialog.tsx';
import { ImportDialog } from '../import/import-dialog.tsx';
import { ExportReadyDialog, useZoomKeys } from '../export/export-ready-dialog.tsx';
import { DateInputLocaleContext, readDateInputShown } from '../chips/date-input.tsx';
import { DRAG_SLOP } from '../selection/pointer.ts';
import { DangerWarningIcon } from '../ui/warning-icon.tsx';
import { isoDayOfDate } from '../chips/calendar.ts';
import { canDownloadFromHost } from '../export/file-export.ts';
import { rowsWithFrozenCoverage } from '../view/frozen-cell-coverage.ts';
import { rowsAtTopLast, accessibleGridHeaderKey, headersMissingFromRows, accessibleColumnNumbers } from '../view/accessible-grid-rows.ts';
import { ReplaceableRowsHost } from '../grid/replaceable-rows.tsx';
import type { ReplaceableRowsHostProps } from '../grid/replaceable-rows.tsx';
import { ConnectedTableIssueMessage } from '../export/google-sheets-send-notice.tsx';
import { ADDRESS_FIELD_ATTRIBUTE, isAddressField, AddressField, isAddressComposing, useActiveCellHighlight } from '../ui/address-field.tsx';
import { isRedirectedGridTapEvent } from '../ui/grid-tap-stops.ts';
import { useOverlayMeasurements, overlayCutouts } from '../view/overlay-measurements.ts';
import { IS_ANDROID_SHEET_BROWSER } from '../agent/changes-by-agent-marks.tsx';
import { OpenedSheetAnnouncer } from '../ui/sheet-tabs/tab-strip.tsx';
import { TableLookTransitions } from '../grid/table-look-transitions.tsx';
/** A pointer held down on the grid while it drags: where it is, and which way the cells last scrolled under it. */
interface DragHold {
  at: GridPoint;
  atLastTime: GridPoint | null;
  times: number;
  way: GridPoint;
  isByFinger: boolean;
}
/** How the pointer moved while it is held down. */
interface DragMove {
  pressedAt: GridPoint;
  isButtonDown: boolean;
  isByFinger: boolean;
}
/** The finger pressed on a placed view, kept until it lifts. */
interface PlacedViewPointer {
  pointerId: number;
  placementId: string;
}
/** Where and when a finger last lifted from a quick tap on a placed view, to tell a double tap. */
interface PlacedViewLift {
  placementId: string;
  at: GridPoint;
  liftedAtMs: number;
}
/** A change in a field an entry is typed in: the cell's input, the formula bar, or the rich entry editor. */
interface FieldInput {
  target: HTMLInputElement | HTMLTextAreaElement | EntryEditorElement;
  nativeEvent: Event;
}
/** The filter button or chip a column's own filter list was opened from, and where the list hangs. */
interface FilterListOpener {
  isChip: boolean;
  anchor: Pick<Element, 'getBoundingClientRect'>;
  tableKey: string;
  c: ColumnId;
}
/** Which part of the page the side pane, drawn as a card, lies over. */
type SidePaneCardOver = 'cells' | 'whatStandsForCells';
/** A toast that offers to undo a change kept on a chart: what came of keeping it, and the nodes swapped. */
interface ChartChangeUndoNotice {
  says: ChartChangeOutcome;
  nodes: ChartNodeSwap;
}
/** Why the last ask for a chart came to nothing, to tell in the chart menu. */
interface ChartAskFault {
  why: WhyNoChart;
  wasByRow: boolean;
  /** The start of the area to chart when the ask was made, so that the fault is no longer told once it moves. */
  tableAtPress?: string | null;
}
/** A chart the agent is writing: what was asked, and the sheet it was asked on. */
interface ChartBeingWritten {
  asked: string;
  sheetId: SheetId | null;
}
/** An ask for a chart the page takes up after the agent did not, or after a while: the cells it was for, and whether the page may take the caret from the bar. */
interface LateChartAsk {
  cells: PageView['selectionByAddress'];
  mayTakeCaretFromBar: boolean;
}
/** Attributes spread on the fields text is typed in, `data-*` ones included. */
type FieldAttributes = React.InputHTMLAttributes<HTMLElement> & { [dataAttribute: `data-${string}`]: string | boolean };
/** The table a sort and filter card is for, and whether it hangs beside the table. */
interface TableCardHang {
  tableKey: string;
  hangBeside: boolean;
}
export let lastObjectKey: number;
export function createDragHoldTracker(store: SheetController) {
  let held: DragHold | null = null;
  let scrollNow = () => {
    let { rows, columns } = store.getView().grid.scroll;
    return {
      x: columns.by,
      y: rows.by,
    };
  };
  return {
    lastAt: () => held?.at ?? null,
    forget: () => void (held = null),
    movedTo(at: GridPoint, { pressedAt, isButtonDown, isByFinger }: DragMove) {
      held =
        (held !== null || !isWithinTapSlop(at, pressedAt)) && isButtonDown
          ? {
              atLastTime: null,
              times: 0,
              way: NO_DRAG_WAY,
              ...held,
              at,
              isByFinger,
            }
          : null;
      store.dispatch({
        kind: 'pointerDragged',
        ...at,
      });
    },
    timeCame(isPointerCaptured: boolean) {
      let hold = held;
      if (hold === null) return;
      let isStill = hold.atLastTime !== null && isWithinTapSlop(hold.at, hold.atLastTime);
      hold.atLastTime = hold.at;
      if (!(store.getView().grid.isFingerSelecting ? isPointerCaptured : isStill) || store.isEventUnfinished()) return;
      hold.times += 1;
      if ((hold.way.x !== 0 || hold.way.y !== 0) && !hold.isByFinger && !isHeldStillTickToScroll(hold.times)) return;
      let scrollBefore = scrollNow();
      store.dispatch({
        kind: 'pointerDragged',
        ...hold.at,
        isHeldStill: true,
      });
      let scrollAfter = scrollNow();
      let way = {
        x: Math.sign(scrollAfter.x - scrollBefore.x),
        y: Math.sign(scrollAfter.y - scrollBefore.y),
      };
      if ((way.x !== 0 && way.x !== hold.way.x) || (way.y !== 0 && way.y !== hold.way.y)) hold.times = 0;
      hold.way = way;
    },
  };
}
/** Something on the page that may hold the focused node. */
interface HoldsNodes {
  contains(node: Node | null): boolean;
}
/** The tool parts that may hold a menu, and the bar a reader sees in place of the format tools. */
export interface ToolPartsOfPage extends Record<ToolPartWithMenu['part'], HoldsNodes | null> {
  barOfReader: HoldsNodes | null;
}
export function toolPartWithMenuHolding(target: Node, { barOfReader, ...parts }: ToolPartsOfPage) {
  return TOOL_PARTS_WITH_MENUS.find(
    ({ part }) => (part === 'formatTools' ? (parts.formatTools ?? barOfReader) : parts[part])?.contains(target) === true,
  );
}
export function focusFirstMatching(holder: HTMLElement | null, selector: string) {
  let candidates: Iterable<HTMLElement | null> = selector === ':scope' ? [holder] : (holder?.querySelectorAll<HTMLElement>(selector) ?? []);
  for (let candidate of candidates)
    if (
      (candidate?.focus({
        preventScroll: true,
      }),
      candidate !== null && candidate === candidate.ownerDocument.activeElement)
    )
      return true;
  return false;
}
export function scrollIntoSheetScroller(element: Element) {
  let scroller = element.closest('.sheet-scroller');
  if (scroller === null) return;
  let [{ left: elementLeft, right: elementRight }, scrollerBox] = [element.getBoundingClientRect(), scroller.getBoundingClientRect()];
  scroller.scrollLeft +=
    Math.min(0, elementLeft - SHEET_SCROLLER_MARGIN - scrollerBox.left) + Math.max(0, elementRight + SHEET_SCROLLER_MARGIN - scrollerBox.right);
}
export function focusFirstControl(holder: HTMLElement | null) {
  notifyKeysHintListeners();
  let isFocused = focusFirstMatching(holder, TOOLBAR_TAB_STOP_SELECTOR) || focusFirstMatching(holder, 'button:not(:disabled)');
  let activeElement = holder?.ownerDocument.activeElement ?? null;
  if (isFocused && activeElement !== null) scrollIntoSheetScroller(activeElement);
  return isFocused;
}
export function moveCaretToEndOfField(field: HTMLInputElement | HTMLTextAreaElement) {
  let text = field.value;
  field.value = '';
  field.value = text;
}
export function objectKey(object: object) {
  let knownKey = objectKeys.get(object);
  if (knownKey !== undefined) return knownKey;
  lastObjectKey += 1;
  objectKeys.set(object, lastObjectKey);
  return lastObjectKey;
}
export function keepCaretAtEndOnTyping({
  currentTarget,
  key,
  ctrlKey,
  metaKey,
  keyCode,
  nativeEvent,
}: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) {
  if ((key.length === 1 || key === 'Dead') && !ctrlKey && !metaKey && !isComposingKey(nativeEvent))
    currentTarget.setSelectionRange(currentTarget.value.length, currentTarget.value.length);
}
export function cellTextUnderPointer(
  textElement: Element,
  grid: Element,
  zoom: number,
  { rows, columns }: GridOfPage['scroll'],
  { clientX, clientY }: Pick<MouseEvent, 'clientX' | 'clientY'>,
): NonNullable<LinkCardAsked['link']> | null {
  let address = textElement.hasAttribute(LINK_AMONG_TEXT_ATTR) ? textElement.getAttribute(LINK_IN_WORDS_ATTR) : null;
  let inCell = cellPositionOfElement(textElement);
  if (address === null || inCell === null) return null;
  let lineRect =
    [...textElement.getClientRects()].find(({ top: lineTop, bottom: lineBottom }) => clientY >= lineTop && clientY <= lineBottom) ??
    textElement.getBoundingClientRect();
  let gridBox = grid.getBoundingClientRect();
  let left = Math.max(lineRect.left, gridBox.left, clientX - POINTER_TEXT_REACH_PX);
  let right = Math.min(lineRect.right, gridBox.right);
  return {
    address,
    inCell,
    box: {
      ...pointInZoomedElement(grid, zoom, {
        clientX: left,
        clientY: lineRect.top,
      }),
      width: unzoomLength(Math.max(0, right - left), zoom),
      height: unzoomLength(lineRect.height, zoom),
    },
    scroll: {
      scrollLeft: columns.by,
      scrollTop: rows.by,
    },
  };
}
export function scheduleWorkShownLongEnough(wait: Wait | null, store: SheetController) {
  if (wait === null) return;
  let timer = setTimeout(
    () =>
      store.dispatch({
        kind: 'workShownLongEnough',
        wait,
      }),
    wait.ms,
  );
  return () => clearTimeout(timer);
}
export function useZoomedVirtualAnchor(
  anchorRef: React.RefObject<Element | null>,
  zoom: number,
  fallbackRect: PointBox | null,
  placeOfLines: PointBox | null = null,
): AnchorOnPage {
  let lastPlaceRef = React.useRef<{ place: PointBox | null; placeOfLines: PointBox | null }>({
    place: fallbackRect,
    placeOfLines,
  });
  React.useLayoutEffect(() => {
    if (fallbackRect !== null)
      lastPlaceRef.current = {
        place: fallbackRect,
        placeOfLines,
      };
  }, [fallbackRect, placeOfLines]);
  return React.useMemo(
    () => ({
      getBoundingClientRect() {
        let element = anchorRef.current;
        if (element === null) return new DOMRect();
        let rectOnScreen = (rect: PointBox) => {
          let box = boxOnScreen(element, zoom, rect);
          return new DOMRect(box.x, box.y, box.width, box.height);
        };
        let places =
          fallbackRect === null
            ? lastPlaceRef.current
            : {
                place: fallbackRect,
                placeOfLines,
              };
        let placeRect = rectOnScreen(places.place ?? new DOMRect());
        if (places.placeOfLines === null) return placeRect;
        let viewportHeight = element.ownerDocument.documentElement.clientHeight;
        return betterListAnchorRect(placeRect, rectOnScreen(places.placeOfLines), viewportHeight - getCoveredUnderCells());
      },
    }),
    [anchorRef, zoom, fallbackRect, placeOfLines],
  );
}
export interface ReloadPageButtonProps {
  reload: () => void;
}
export function ReloadPageButton({ reload }: ReloadPageButtonProps) {
  let [isReloading, setIsReloading] = React.useState(false);
  React.useEffect(() => {
    if (!isReloading) return;
    let timer = setTimeout(() => setIsReloading(false), RELOAD_BUTTON_BUSY_MS);
    return () => clearTimeout(timer);
  }, [isReloading]);
  return <Button variant="secondary" size="sm" busy={isReloading} onClick={() => {
      setIsReloading(true);
      reload();
    }}>{sheetMessages.reload()}</Button>;
}
/** What the page hands the grid when its rows are drawn into a grid element swapped for each new set of rows. */
export type FreshGridHost = Omit<ReplaceableRowsHostProps, 'places' | 'children'>;
type LightOfAgent = ReturnType<typeof useChangesComingInClock>;
export interface SheetGridDrawingProps
  extends Omit<GridDrawingProps, 'cellsAsBefore' | 'rows' | 'keysOfColumns' | 'areRowsNamed' | 'doAllRowsHoldTheSamePlaces' | 'isAgentShownAsLight'> {
  /** `null` draws the rows into the page's own grid element. */
  freshGrid: FreshGridHost | null;
  lightOfAgent: LightOfAgent;
  isAgentWorking: boolean;
}
export function SheetGridDrawing({ freshGrid, lightOfAgent, isAgentWorking, ...props }: SheetGridDrawingProps) {
  let { rowsDrawn, columnHeaders, pagesTurnedForReader, headingsForReaders } = props.grid;
  let blankCellWords: BlankCellWords = BLANK_CELL_WORDS_BY_PLATFORM === 'all' && pagesTurnedForReader > 0 ? 'allAndText' : BLANK_CELL_WORDS_BY_PLATFORM;
  let rowsForReaders = BLANK_CELL_WORDS_BY_PLATFORM === 'allByName' ? rowsWithFrozenCoverage(rowsDrawn, props.grid) : rowsDrawn;
  let rows = useLingeringRows(freshGrid === null ? rowsForReaders : rowsAtTopLast(rowsForReaders), pagesTurnedForReader, IS_IOS_BROWSER);
  let drawing = <BlankCellWordsContext value={blankCellWords}>{lightOfAgent !== 'off' && <ChangesComingInLayer grid={props.grid} isAgentWorking={isAgentWorking} light={lightOfAgent} />}<GridDrawing {...props} cellsAsBefore={useCellsAsBefore(props.grid)} rows={rows} doAllRowsHoldTheSamePlaces={freshGrid !== null} keysOfColumns={useLineKeys(columnHeaders.map(({ key }) => key), pagesTurnedForReader, IS_IOS_BROWSER)} areRowsNamed={USE_HIDDEN_CELL_TEXT} isAgentShownAsLight={lightOfAgent === 'on' || lightOfAgent === 'stopped'} /></BlankCellWordsContext>;
  if (freshGrid === null) return drawing;
  let places = accessibleGridHeaderKey(rows, headersMissingFromRows(headingsForReaders.lastRowsOfHeaders, rows, true), accessibleColumnNumbers(columnHeaders, rows));
  return <ReplaceableRowsHost {...freshGrid} places={places}>{drawing}</ReplaceableRowsHost>;
}
/** Where typing goes: into an entry box, or onto the grid. */
export type TypingTarget = EditingMode['typingIn'] | 'grid';
/** The caret of an entry box, kept while the caret is with the cells before the entry ends. */
interface CaretKept {
  box: EntryBox;
  text: string;
  selected: [number, number, 'forward' | 'backward' | 'none'];
}
/** Text typed into the waiting box ahead of the cell it goes onto. */
/** Text typed into the waiting box, and how it came. */
interface TypedIntoWaitingBox {
  text: string;
  isOfInputMethod: boolean;
  isNotTyped: boolean;
}
interface TypingHeldAhead extends TypedIntoWaitingBox {
  typeOntoCell: () => void;
}
/** Which field of the page an entry box is. */
type PlaceOfField = 'chart' | 'cell' | 'formulaBar' | 'sheetName' | 'sidePane';
/** A text field the caret left for a menu or another window, to come back to as it was. */
interface FieldLeft {
  place: PlaceOfField | 'grid' | null;
  text: string;
  indexInPane: number;
  picked: [number | null, number | null, ('forward' | 'backward' | 'none')?];
  pressesBefore: number;
}
/** Whether the person was on the page when something was asked, to tell later whether they have left since. */
interface FocusPresence {
  wasHere: boolean;
  timesFocusHadLeft: number;
}
/** What the page asks of the frame around it. */
export interface SheetsPageShell extends Pick<FrameChrome, 'drawsHistory' | 'offerFind' | 'offerImport' | 'offerHistory'> {
  askForCommands: CellContextMenuProps['askForCommands'];
  /** The cells have been measured, so they can be shown. */
  cellsAreMeasured(): void;
}
/** Where the caret goes as the page opens, from what was kept of the last visit. */
export interface CaretAtFirst {
  mayCellsTake(): boolean;
  /** Whether the rules that let the cells take the keyboard at the start still hold, with nothing pressed since the page started. */
  doRulesStillHold(rules: PressesHeardAtStart): boolean;
  /** Whether the cells are drawn in the same step that hands them the caret. */
  areCellsDrawnInThisStep(): boolean;
  wasPointerPressedLast: boolean;
  actsHeard: PersonInputWatch;
}
/** What the page has heard of the person since it started, as the keyboard comes to it. */
export interface PressesHeardAtStart {
  pressesBegun: number;
  hasAnythingHadCaret: boolean;
}
/** Whether a connected table may be refreshed now, and word when that changes. */
export interface RefreshOffered {
  now(): boolean;
  onChanged(listener: () => void): () => void;
}
/** The walkthrough the agent hands this page, and whether the person is at work in it. */
export interface GuideOfPage {
  from: GuideFromStream;
  isPersonAtWorkInPage: () => boolean;
}
export interface SheetsPageProps {
  store: SheetController;
  people: BrowserSide['people'];
  clipboard: SheetClipboard;
  reloadPage: (() => void) | null;
  shell: SheetsPageShell;
  atEndOfSheetBar?: React.ReactNode;
  isInStaffTrials?: () => boolean;
  connectionNews: ConnectionNews;
  isRefreshOffered?: RefreshOffered;
  /** Whether charts the agent changed are kept as they are, and word when that changes. */
  areChartsKept?: ChartsKept;
  wordsOfLoad?: Pick<WordsOfLoad, 'areWordsToCome' | 'onChanged'>;
  caretAtFirst?: CaretAtFirst;
  isEarlierVersionLeft?: boolean;
  oncePlaceholderIsOff?: (run: () => void) => () => void;
  chatWithAgent?: ChatWithAgent;
  guide?: GuideOfPage;
  chartsMadeByPage?: StockChartMaker;
  versionSummaries?: BrowserSide['versionSummaries'];
  chartCardCounted?: (card: ChartCardCount) => void;
  ownToolOfFormatCounted?: (format: 'currency' | 'percent') => void;
  commentsOfHost?: HostComments;
  commentsLayer?: React.ReactNode;
  mouseAroundComments?: MouseAroundComments;
  chartsRunOn?: ChartsRunOn;
  interactivesRunOn?: InteractivesRunOn | null;
  changesOfCharts?: ChartEditsByAgent | null;
  chartsWrittenByAgent?: ChartWriterByAgent | null;
  filesForAgent?: FilesForAgent;
  gridZoom: ZoomStore;
  isAgentWorkingNow?: () => boolean;
  waitOnPerson?: WaitOnPerson;
}
/** Whether charts the agent changed are kept as they are, and word when that changes. */
export interface ChartsKept {
  now(): boolean;
  onChanged(listener: () => void): () => void;
}
export function SheetsPage({
  store,
  people,
  clipboard,
  reloadPage,
  shell,
  atEndOfSheetBar,
  isInStaffTrials = isNeverInStaffTrials,
  connectionNews,
  isRefreshOffered = NO_REFRESH_OFFER,
  areChartsKept = CHARTS_ALWAYS_KEPT,
  wordsOfLoad = NO_WORDS_OF_LOAD,
  caretAtFirst,
  isEarlierVersionLeft = false,
  oncePlaceholderIsOff = runAtOnce,
  chatWithAgent = NO_CHAT_WITH_AGENT,
  guide,
  chartsMadeByPage = NO_CHART_MAKER,
  versionSummaries,
  chartCardCounted = countsNothing,
  ownToolOfFormatCounted = countsNothing,
  commentsOfHost = NO_AGENT_AI_COMMENTS,
  commentsLayer = null,
  mouseAroundComments = noMouseAroundComments,
  chartsRunOn = CHARTS_RUN_ON_NOTHING,
  interactivesRunOn = null,
  changesOfCharts = null,
  chartsWrittenByAgent = null,
  filesForAgent = NO_FILES_FOR_AGENT,
  gridZoom,
  isAgentWorkingNow = isAgentNeverWorking,
  waitOnPerson = AGENT_NOT_AT_WORK,
}: SheetsPageProps) {
  const view = useStore(store.viewStore, store.getView);
  let zoom = useZoom(gridZoom);
  let [isColumnCountCardOpen, setIsColumnCountCardOpen] = React.useState(false);
  let wasColumnCountCardOpenRef = React.useRef(false);
  if (isColumnCountCardOpen && view.grid.headerThatAddsColumns === null) setIsColumnCountCardOpen(false);
  let zoomedGridRef = React.useRef<HTMLDivElement | null>(null);
  let edgeStretch = useOverscrollBounce(zoomedGridRef, gridZoom.now, IS_APPLE_PLATFORM);
  let pointInGrid = ({ currentTarget, clientX, clientY }: React.MouseEvent<Element>) => {
    let { x: stretchX, y: stretchY } = edgeStretch.heldAway();
    return pointInZoomedElement(currentTarget, zoom, {
      clientX: clientX - stretchX,
      clientY: clientY - stretchY,
    });
  };
  let cellPointOf = (cell: Element, event: React.MouseEvent<Element>) => {
    let at = pointInGrid(event);
    let link = cellTextUnderPointer(cell, event.currentTarget, zoom, view.grid.scroll, event);
    return link === null
      ? {
          cell,
          at,
        }
      : {
          cell,
          at,
          link,
        };
  };
  let dragStartDistance = unzoomLength(DRAG_START_DISTANCE, zoom);
  let connection = useConnectionProblem(connectionNews);
  let isRetryingLong = useIsTrueForVisibleMs(view.saving === 'retrying', LONG_RETRY_WARNING_MS);
  let isEditingPaused = view.viewOnlyBecause === 'editingPaused';
  let saveCard = saveStatusCard(view.saving, view.hasUnsavedEdits, connection, isRetryingLong, isEditingPaused);
  let [wasEditingPaused, setWasEditingPaused] = React.useState(isEditingPaused);
  let [isEditingBackNoticeShown, setIsEditingBackNoticeShown] = React.useState(false);
  if (isEditingPaused !== wasEditingPaused) {
    setWasEditingPaused(isEditingPaused);
    setIsEditingBackNoticeShown(!isEditingPaused && view.viewOnlyBecause === null);
  }
  let [announcedConnectionWords, setAnnouncedConnectionWords] = React.useState<string | null>(null);
  let connectionWords = saveCard?.isAboutConnection === true && connection?.mayPass === true ? saveCard.words : null;
  if (announcedConnectionWords !== null && announcedConnectionWords !== connectionWords) setAnnouncedConnectionWords(null);
  let isSavingLong = useIsTrueForVisibleMs(view.saving === 'saving' && view.calculating !== 'underWay', LONG_SAVE_NOTICE_DELAY_MS);
  let [isLongSaveTold, setIsLongSaveTold] = React.useState(false);
  let isLongSaveToldNow = nextIsLongSaveTold(isLongSaveTold, isSavingLong, view.saving);
  if (isLongSaveToldNow !== isLongSaveTold) setIsLongSaveTold(isLongSaveToldNow);
  let [allSavedSay, setAllSavedSay] = React.useState<AllSavedSay>('none');
  let [lossNews, setLossNews] = React.useState<PageView['newsOfLoss']>(null);
  let nextLossNews = lossNewsAtAllSaved(lossNews, allSavedSay, view);
  if (nextLossNews !== lossNews) setLossNews(nextLossNews);
  let allSavedSayNext = nextAllSavedSay(allSavedSay, {
    saving: view.saving,
    isCardDue: saveCard !== null,
    wereEditsDropped: areEditsNewlyDropped(view, nextLossNews),
  });
  if (allSavedSayNext !== allSavedSay) setAllSavedSay(allSavedSayNext);
  let isAllSavedSaid = allSavedSay === 'said' || allSavedSay === 'saidInLine';
  if (useIsTrueForVisibleMs(isAllSavedSaid, SAID_NOTICE_SHOWN_MS) && isAllSavedSaid) setAllSavedSay('none');
  let [longCalculationSay, setLongCalculationSay] = React.useState<LongCalculationSay>('none');
  let isWorkPending = () => store.isWorkYetToReachWorkbook() || store.areFormulasLeft();
  let longCalculationSayNext = nextLongCalculationSay(
    longCalculationSay,
    view,
    useStore(store.viewStore, isWorkPending),
  );
  if (longCalculationSayNext !== longCalculationSay) setLongCalculationSay(longCalculationSayNext);
  if (useIsTrueForVisibleMs(longCalculationSay === 'endSaid', SAID_NOTICE_SHOWN_MS) && longCalculationSay === 'endSaid')
    setLongCalculationSay('none');
  let isViewOnly = view.viewOnlyBecause !== null;
  let versionLook = view.versionHistory?.look ?? null;
  let [isRestoreInBar, setIsRestoreInBar] = React.useState(false);
  let { isBoxAwaited } = useKeysOffCells();
  let canPersonEdit = view.viewOnlyBecause !== 'readOnly';
  let cellsRef = React.useRef<HTMLDivElement | null>(null);
  let filesOfferedToAgent = React.useSyncExternalStore<readonly AgentFileSource[]>(filesForAgent.onChanged, filesForAgent.offered, filesForAgent.offered);
  let toastsOfPage = useToasts();
  React.useEffect(
    () =>
      filesForAgent.onTold?.((words: string, isProblem: boolean) =>
        toastsOfPage.add({ title: words, variant: isProblem ? 'warning' : 'neutral' }),
      ),
    [filesForAgent, toastsOfPage],
  );
  let cellEditorRef = React.useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);
  let pendingTypingRef = React.useRef<TypingHeldAhead | null>(null);
  let typingFieldRef = React.useRef<HTMLTextAreaElement | EntryEditorElement | null>(null);
  let activeEditorRef = React.useRef<EntryBox | null>(null);
  let cellEditorCleanupRef = React.useRef<(() => void) | null>(null);
  let setCellEditorElement = React.useCallback(
    (element: HTMLInputElement | HTMLTextAreaElement | null) => {
      let undoOrRedoInCells = (direction: 'undo' | 'redo') => {
        if (store.getView().mode.kind !== 'editing')
          store.dispatch({
            kind: 'undoOrRedoChosen',
            direction,
          });
      };
      cellEditorCleanupRef.current?.();
      cellEditorCleanupRef.current = element === null ? null : watchHistoryInputOfField(element, undoOrRedoInCells);
      cellEditorRef.current = element;
      activeEditorRef.current = typingFieldRef.current ?? element;
    },
    [store],
  );
  let typingFieldCleanupRef = React.useRef<(() => void) | null>(null);
  let setTypingFieldElement = React.useCallback((element: HTMLTextAreaElement | EntryEditorElement | null) => {
    typingFieldCleanupRef.current?.();
    typingFieldCleanupRef.current = element === null ? null : preventPageScrollOverField(element);
    typingFieldRef.current = element;
    activeEditorRef.current = element ?? cellEditorRef.current;
    if (element !== null && !isEntryEditor(element)) moveCaretToEndOfField(element);
  }, []);
  let gridFocusRef = React.useRef<HTMLDivElement | null>(null);
  let interactiveSectionRef = React.useRef<HTMLDivElement | null>(null);
  let recordsScrollerRef = React.useRef<HTMLTableElement | null>(null);
  let getGridOrEditorElement = React.useCallback(() => {
    let currentView = store.getView();
    if (currentView.interactive !== null) return interactiveSectionRef.current;
    if (currentView.recordsOfTable !== null && currentView.sheetPointedIn === null) return recordsScrollerRef.current;
    return (areCellsOffLimits(currentView) ? gridFocusRef : cellEditorRef).current;
  }, [store]);
  let getSelectedPlacementId = React.useCallback(
    () => store.getView().grid.placedViews.find(({ isSelected }) => isSelected)?.placementId ?? null,
    [store],
  );
  let getCaretElement = React.useCallback(
    (placementId: string | null = getSelectedPlacementId()) => {
      if (whereTypingGoes(store.getView()) !== 'grid') return activeEditorRef.current;
      let ownerDocument = cellsRef.current?.ownerDocument;
      return (
        (placementId === null || ownerDocument === undefined ? null : findPlacedViewCaret(ownerDocument, placementId)) ?? getGridOrEditorElement()
      );
    },
    [store, getSelectedPlacementId, getGridOrEditorElement],
  );
  let focusCaret = React.useCallback(
    () =>
      getCaretElement()?.focus({
        preventScroll: true,
      }),
    [getCaretElement],
  );
  let cellFieldKeyProps = useCellEntryFieldEvents(store);
  let functionsButtonRef = React.useRef<HTMLSpanElement | null>(null);
  let formulaBarRef = React.useRef<HTMLTextAreaElement | null>(null);
  let formulaBarCleanupRef = React.useRef<(() => void) | null>(null);
  let setFormulaBarElement = React.useCallback((element: HTMLTextAreaElement | null) => {
    formulaBarCleanupRef.current?.();
    formulaBarCleanupRef.current = element === null ? null : preventPageScrollOverField(element);
    formulaBarRef.current = element;
    if (element !== null) moveCaretToEndOfField(element);
  }, []);
  let entryFieldRefs = React.useMemo(
    () => ({
      cell: activeEditorRef,
      formulaBar: formulaBarRef,
    }),
    [],
  );
  let entryBoxes = useEntryBoxes(store, entryFieldRefs);
  let rowViewToolsRef = React.useRef<HTMLDivElement | null>(null);
  let footViewToolsRef = React.useRef<HTMLDivElement | null>(null);
  let getZoomButton = React.useCallback(
    () => (footViewToolsRef.current ?? rowViewToolsRef.current)?.querySelector('button') ?? null,
    [],
  );
  let underNameRef = React.useRef<HTMLSpanElement | null>(null);
  let getThemeNoticeAnchor = React.useCallback(
    (): HTMLElement | null => underNameRef.current ?? getZoomButton(),
    [getZoomButton],
  );
  let isInViewTools = React.useCallback(
    (node: Node | null) => rowViewToolsRef.current?.contains(node) === true || footViewToolsRef.current?.contains(node) === true,
    [],
  );
  let formulaRowRef = React.useRef<HTMLDivElement | null>(null);
  let boxAtStartRef = React.useRef<HTMLSpanElement | null>(null);
  let formatToolsRef = React.useRef<HTMLDivElement | null>(null);
  let readerBarRef = React.useRef<HTMLDivElement | null>(null);
  let versionBarRef = React.useRef<HTMLDivElement | null>(null);
  let sidePaneRef = React.useRef<HTMLElement | null>(null);
  let sideCardOverlapRef = React.useRef(0);
  React.useEffect(() => {
    document.documentElement.toggleAttribute('data-prints-cells-only', true);
  }, []);
  let [sidePaneWidth, setSidePaneWidth] = React.useState(() => initialSidePaneWidth(true));
  let sheetTabsRef = React.useRef<HTMLDivElement | null>(null);
  let addSheetButtonRef = React.useRef<HTMLElement | null>(null);
  let calendarPopupRef = React.useRef<HTMLDivElement | null>(null);
  let [footBar, setFootBar] = React.useState<HTMLDivElement | null>(null);
  let overGridRef = React.useRef<HTMLDivElement | null>(null);
  let [footNotice, setFootNotice] = React.useState<HTMLDivElement | null>(null);
  let [undoOfTurnCard, setUndoOfTurnCard] = React.useState<HTMLDivElement | null>(null);
  let areToolsAtFoot = view.formatOfSelection !== null || versionLook !== null;
  let [guideControls, setGuideControls] = React.useState<HTMLElement | null>(null);
  let [heightOfControlsOverBars, setHeightOfControlsOverBars] = React.useState(0);
  let [isGuideShortOfRoom, setIsGuideShortOfRoom] = React.useState(false);
  let walkthrough = useGuideControls(guide ?? null, store, countsNothing);
  let isWalkthroughOn = walkthrough.onShow !== null;
  let [guideLastUsedIn, setGuideLastUsedIn] = React.useState<WalkOfGuide | null>(null);
  let footNoticeRef = React.useRef<HTMLDivElement | null>(null);
  let setFootNoticeElement = React.useCallback((element: HTMLDivElement | null) => {
    footNoticeRef.current = element;
    setFootNotice(element);
  }, []);
  useWaysInWaitedFor(store, view.waysIn, view.isWaitForWaysInPutOff);
  let areWaysInUp = view.waysIn === 'areUp';
  React.useEffect(() => (setWaysInShown(areWaysInUp || isWalkthroughOn), () => setWaysInShown(false)), [areWaysInUp, isWalkthroughOn]);
  let isWaysInMenuOpen = useAnnouncementsUnderWay();
  let { isAgentAsked, noteAgentAsked } = useAgentAskedFromWaysIn({
    areWaysInDue: areWaysInUp,
    isDraftWaiting: false,
    isBoxAwaited,
  });
  let isSidePaneDrawn = view.isSidePaneOpen || view.find?.isReplaceShown === true;
  let heldBackLayersRef = React.useRef(new Set<HeldBackLayer>());
  let [isAnyLayerHeldBack, setIsAnyLayerHeldBack] = React.useState(false);
  let [isNonWaysInLayerHeldBack, setIsNonWaysInLayerHeldBack] = React.useState(false);
  let [headerExtra, setHeaderExtra] = React.useState<HTMLFieldSetElement | null>(null);
  let [footerExtra, setFooterExtra] = React.useState<HTMLFieldSetElement | null>(null);
  let toastResizeObserverRef = React.useRef<ResizeObserver | null>(null);
  let toastMutationObserverRef = React.useRef<MutationObserver | null>(null);
  let toastRoomRef = React.useRef({
    top: 0,
    right: 0,
  });
  let isFindBarShown = view.find !== null && !view.find.isReplaceShown;
  let placeToastRoom = React.useEffectEvent((isFindShown: boolean = isFindBarShown) => {
    let cells = cellsRef.current;
    let root = cells?.ownerDocument.documentElement;
    let toasts = root?.querySelector<HTMLElement>(TOAST_SELECTOR) ?? null;
    if (cells === null || root === undefined || toasts === null) return;
    let { top: cellsTop, right: cellsRight } = cells.getBoundingClientRect();
    let cellsBox = {
      top: cellsTop,
      right: cellsRight - sideCardOverlapRef.current,
    };
    let topBelowHeaders = cellsBox.top + cells.clientTop + COLUMN_HEADER_HEIGHT * gridZoom.now();
    let findBox = isFindShown ? root.querySelector('.sheet-find-parts')?.getBoundingClientRect() : undefined;
    let roomOverToasts = Math.max(topBelowHeaders, findBox?.bottom ?? 0);
    let rem = Number.parseFloat(getComputedStyle(root).fontSize);
    let rightOfToasts = findBox === undefined ? cellsBox.right : findBox.right + rem;
    toasts.style.setProperty('--sheet-room-over-toasts', `${roomOverToasts}px`);
    toasts.style.setProperty('--sheet-room-right-of-toasts', `${root.clientWidth - rightOfToasts}px`);
    toasts.style.setProperty('--sheet-room-kept-at-right', `${root.clientWidth - cellsBox.right}px`);
    toastRoomRef.current = {
      top: roomOverToasts + rem,
      right: rightOfToasts - rem,
    };
  });
  let findBarPlace = isFindBarShown ? `${view.find?.liftOfBar} ${view.find?.sizeOfBar?.height}` : null;
  React.useLayoutEffect(() => placeToastRoom(findBarPlace !== null), [findBarPlace]);
  let [seenDialogs] = React.useState(() => new WeakSet<Element>());
  let placeNotices = React.useEffectEvent((gridPlaced: GridOfPage, placedZoom: number, reason?: 'measure' | 'toasts') => {
    let cells = cellsRef.current;
    let toasts = cells?.ownerDocument.querySelector<HTMLElement>(TOAST_SELECTOR) ?? null;
    if (cells === null || toasts === null) return;
    if (placedZoom !== zoom) return;
    if (gridPlaced.yetToGlide !== null) return reason === 'toasts' ? placeToastRoom() : undefined;
    let [frontDialog, ...otherDialogs] = toasts.querySelectorAll<HTMLElement>(OPEN_DIALOG_SELECTOR);
    let isAtFoot = toasts.hasAttribute(AT_FOOT_ATTRIBUTE);
    let isToastsInUse = toasts.matches(':hover') || toasts.contains(cells.ownerDocument.activeElement);
    let isFrontNew = frontDialog !== undefined && !seenDialogs.has(frontDialog) && !isToastsInUse;
    for (let dialog of toasts.querySelectorAll(DIALOG_ROLE_SELECTOR)) seenDialogs.add(dialog);
    if (frontDialog === undefined && !isAtFoot) return;
    if (reason === 'toasts') placeToastRoom();
    let boxesOnScreen = (cellRanges: readonly DrawnBox[]) =>
      cellRanges.flatMap((range) => {
        let { left, top, width, height } = boxInBody(clipBoxToShown(range), gridPlaced.body);
        if (width <= 0 || height <= 0) return [];
        let {
          x,
          y,
          ...size
        } = boxOnScreen(cells, placedZoom, {
          x: left,
          y: top,
          width,
          height,
        });
        return [
          {
            left: x,
            top: y,
            right: x + size.width,
            bottom: y + size.height,
          },
        ];
      });
    let boxesNotToCover = boxesOnScreen(boxesNoticesMustNotCover(gridPlaced));
    let openEntry = cells.querySelector(OPEN_ENTRY_SELECTOR);
    let { top: roomTop, right: roomRight } = toastRoomRef.current;
    let [toastsWidth, frontDialogHeight] = [toasts.offsetWidth, frontDialog?.offsetHeight ?? 0];
    let root = cells.ownerDocument.documentElement;
    let pinnedCard = toasts.querySelector('[data-pinned]')?.parentElement ?? null;
    let shouldSitAtFoot = shouldNoticesSitAtFoot({
      isAtFoot,
      howManyUp: frontDialog === undefined ? 0 : 1 + otherDialogs.length,
      isAnyLeft: toasts.querySelector(DIALOG_ROLE_SELECTOR) !== null,
      isFrontNew,
      spot: {
        left: roomRight - toastsWidth,
        top: roomTop,
        right: roomRight,
        bottom: roomTop + frontDialogHeight,
      },
      spotAtFoot: noticeSpotAtFoot({
        heightOfWindow: root.clientHeight,
        roomUnder: Number.parseFloat(toasts.style.getPropertyValue('--sheet-room-under-notices')),
        rem: Number.parseFloat(getComputedStyle(root).fontSize),
        topOfPinnedCard: pinnedCard?.getBoundingClientRect().top ?? null,
        rightOfCells: cells.getBoundingClientRect().right - sideCardOverlapRef.current,
        width: toastsWidth,
        height: frontDialogHeight,
      }),
      notToCover: openEntry === null ? boxesNotToCover : [...boxesNotToCover, openEntry.getBoundingClientRect()],
      betterNotCovered: isToastsInUse ? [] : boxesOnScreen(gridPlaced.changedInTurnOffered),
    });
    if (shouldSitAtFoot === isAtFoot) return;
    for (let dialog of toasts.querySelectorAll(DIALOG_ROLE_SELECTOR))
      dialog.toggleAttribute(MOVED_WHILE_FADING_ATTRIBUTE, dialog.hasAttribute('data-ending-style'));
    toasts.toggleAttribute(AT_FOOT_ATTRIBUTE, shouldSitAtFoot);
    if (reason === 'measure') return;
    toastResizeObserverRef.current?.unobserve(toasts);
    toastResizeObserverRef.current?.observe(toasts);
  });
  let grid = view.grid;
  React.useLayoutEffect(() => placeNotices(grid, zoom), [grid, zoom]);
  let barTopRef = React.useRef(0);
  let guideControlsLiftRef = React.useRef(0);
  let guideControlsHeightRef = React.useRef(0);
  let roomOverGuideControlsRef = React.useRef(0);
  /** Lifts the walkthrough's controls over the tools at the foot; answers the room they take there. */
  let placeGuideControls = React.useEffectEvent((isRemeasured = false): number => {
    if (isRemeasured) guideControlsHeightRef.current = guideControls?.offsetHeight ?? 0;
    let ownerDocument = guideControls?.ownerDocument;
    let isInUse =
      guideControls?.matches(':hover') === true ||
      (ownerDocument?.hasFocus() === true && guideControls?.contains(ownerDocument.activeElement) === true);
    let isOverTools = guideControls !== null && areToolsAtFoot;
    let lift = !isOverTools ? 0 : Math.max(barTopRef.current, isInUse ? guideControlsLiftRef.current : 0);
    let room = isOverTools ? lift + guideControlsHeightRef.current + SHEET_FOOT_GAP : 0;
    if (room === roomOverGuideControlsRef.current) return room;
    guideControlsLiftRef.current = lift;
    roomOverGuideControlsRef.current = room;
    footBar?.style.setProperty('--sheet-lift-of-guide-controls', `${lift}px`);
    footBar?.style.setProperty('--sheet-guide-controls-above-card', `${room}px`);
    return room;
  });
  let liftUndoCard = React.useEffectEvent((card: HTMLDivElement | null, { activeCellElementId }: Pick<GridOfPage, 'activeCellElementId'>) => {
    let cells = cellsRef.current;
    if (cells === null || card === null || !card.isConnected) return;
    let currentLift = Number.parseFloat(card.style.getPropertyValue(UNDO_OF_TURN_LIFT_PROPERTY));
    let lift = Number.isNaN(currentLift) ? 0 : currentLift;
    let { left, top, right, bottom } = card.getBoundingClientRect();
    let ownerDocument = cells.ownerDocument;
    let [, translateY = '0'] = (ownerDocument.defaultView?.getComputedStyle(card).translate ?? '').split(' ');
    let translatedLift = -Number.parseFloat(translateY);
    let shownLift = Number.isNaN(translatedLift) ? lift : translatedLift;
    let activeCellElement = activeCellElementId === null ? null : ownerDocument.getElementById(activeCellElementId);
    let openEntry = cells.querySelector(OPEN_ENTRY_SELECTOR);
    let isInUse = card.querySelector('button:hover') !== null || (ownerDocument.hasFocus() && card.contains(ownerDocument.activeElement));
    let barOverlap = Math.max(0, barTopRef.current - guideControlsLiftRef.current);
    let nextLift = noticeLiftToClearCells({
      spot: {
        left,
        right,
        top: top + shownLift,
        bottom: bottom + shownLift,
      },
      aboveBar: barOverlap,
      keptClear: [activeCellElement, openEntry].flatMap((element) => element?.getBoundingClientRect() ?? []),
      topOfCells: toastRoomRef.current.top,
      gap: SHEET_FOOT_GAP,
      liftInUse: isInUse && !Number.isNaN(currentLift) ? lift : null,
    });
    if (nextLift === currentLift) return;
    let isRising = nextLift > barOverlap && nextLift > lift;
    let jumps = Number.isNaN(currentLift) || isRising;
    card.toggleAttribute('data-jumps', jumps);
    card.style.setProperty(UNDO_OF_TURN_LIFT_PROPERTY, `${nextLift}px`);
  });
  React.useLayoutEffect(() => {
    placeGuideControls();
    liftUndoCard(undoOfTurnCard, grid);
  }, [undoOfTurnCard, grid]);
  let liftUndoCardNextFrame = () =>
    void cellsRef.current?.ownerDocument.defaultView?.requestAnimationFrame(() => liftUndoCard(undoOfTurnCard, store.getView().grid));
  let observeToasts = React.useEffectEvent(() => {
    let toasts = cellsRef.current?.ownerDocument.querySelector(TOAST_SELECTOR) ?? null;
    let observed = toasts === null ? [] : [toasts, toasts.querySelector(STATUS_ROLE_SELECTOR)];
    for (let element of observed) if (element !== null) toastResizeObserverRef.current?.observe(element);
    if (toasts !== null)
      toastMutationObserverRef.current?.observe(toasts, {
        childList: true,
        subtree: true,
      });
  });
  let canEndCommentMode = React.useCallback(() => commentsOfHost.canEndMode(), [commentsOfHost]);
  useCommentMode(store, cellsRef, canEndCommentMode, noCommentButton);
  // The cells the annotation tools draw on, while this page shows the workbook comments are on (not an earlier version).
  let hasCommentsLayer = commentsLayer !== null;
  React.useEffect(
    () =>
      hasCommentsLayer
        ? registerMarkingGrid({
            controller: store,
            cells: () => cellsRef.current,
            zoom: () => gridZoom.now(),
            subscribe(listener) {
              let stopView = store.subscribe(listener);
              let stopZoom = gridZoom.subscribe(() => listener());
              return () => {
                stopView();
                stopZoom();
              };
            },
          })
        : undefined,
    [store, gridZoom, hasCommentsLayer],
  );
  let commentCornerKeyAtTarget = ({ target }: Pick<Event, 'target'>) =>
    store.getView().mode.kind === 'navigating' ? commentCornerKeyOf(target) : null;
  let mousePointOverCellsRef = React.useRef<Pick<MouseEvent, 'clientX' | 'clientY'> | null>(null);
  let putAwayCommentsRef = React.useRef<string | null>(null);
  React.useLayoutEffect(() => {
    let cells = cellsRef.current;
    if (cells === null) return;
    if (!view.grid.mayCommentBePreviewed || isAnyLayerHeldBack)
      mouseAroundComments.putAwayAtDraw(!view.grid.wouldCommentBeInTheWay && !isAnyLayerHeldBack);
    else mouseAroundComments.isNothingInTheWayAtDraw();
    let placement = {
      grid: view.grid,
      gridElement: cells,
      zoom,
    };
    commentsOfHost.tellPlaces(
      commentCardPlaces(placement, {
        asked: commentsOfHost.cardAskedFor(),
        onItsPoint: commentsOfHost.cardOnItsPoint()?.handle ?? null,
        heightOfCard: (handle: string) => commentsOfHost.heightOfCard(handle),
        heightOfPreview: (handle: string) => commentsOfHost.heightOfPreview(handle),
      }),
    );
    markCommentLayersUnderMouse(placement, mousePointOverCellsRef.current);
  });
  let isKeyboardLikely = React.useSyncExternalStore(subscribeSheetMedia, likelyHasKeyboard, likelyHasKeyboard);
  let isOfferKeyDrawn = isWordsOfferedKeyDrawn(view.wordsOffered, isKeyboardLikely);
  let [isKeyboardSeenInMoves, setIsKeyboardSeenInMoves] = React.useState(false);
  let lastPutHereHolds = React.useSyncExternalStore(clipboard.onLastPutHereChange, clipboard.whatLastPutHereHolds, () => null);
  let valuesOfLastPutHere = React.useSyncExternalStore(clipboard.onLastPutHereChange, clipboard.valuesOfLastPutHere, () => null);
  let doesCommentModePickCells = view.doesCommentModePickCells;
  let isAnyNoticeUp =
    view.notice !== null ||
    view.newsOfLoss !== null ||
    view.undoOffer !== null ||
    saveCard !== null ||
    view.fractionSavedToShow !== null ||
    isLongSaveToldNow ||
    view.isLongCalculationTold ||
    doesCommentModePickCells ||
    allSavedSay === 'said' ||
    isEditingBackNoticeShown;
  React.useEffect(() => {
    if (isAnyNoticeUp) observeToasts();
  }, [isAnyNoticeUp]);
  let findBarRef = React.useRef<HTMLInputElement | null>(null);
  let replaceFieldRef = React.useRef<HTMLInputElement | null>(null);
  let chooseFileButtonRef = React.useRef<HTMLElement | null>(null);
  let ownFilterBarRef = React.useRef<HTMLFieldSetElement | null>(null);
  let pivotTableBarRef = React.useRef<HTMLFieldSetElement | null>(null);
  let changesBarRef = React.useRef<HTMLFieldSetElement | null>(null);
  let connectedTableMessageRef = React.useRef<HTMLDivElement | null>(null);
  let connectedTableBarRef = React.useRef<HTMLFieldSetElement | null>(null);
  let isNotComeToByTabRef = React.useRef(true);
  let [isComeToByTab, setIsComeToByTab] = React.useState(false);
  let forgetComeToByTab = () => {
    isNotComeToByTabRef.current = true;
    setIsComeToByTab(false);
  };
  let markComeToByTab = React.useCallback(() => {
    isNotComeToByTabRef.current = false;
    setIsComeToByTab(true);
  }, []);
  let wasTabKeyDownRef = React.useRef(false);
  /** The window took focus with no press, in a browser that moves the caret only with the next key. */
  let wasFocusedWithoutPressRef = React.useRef(false);
  let wasFormulaBarFocusedRef = React.useRef(false);
  let isFocusMoveExpectedRef = React.useRef(false);
  let isFocusMovingByCodeRef = React.useRef(false);
  let moveCaretTo = React.useCallback(
    (fromPart: PagePart, step: number, skipOffersAtSelection: boolean = false) => {
      ReactDOM.flushSync(() => {
        return;
      });
      let focusPart: Record<PagePart, () => boolean> = {
        address: () => focusFirstMatching(formulaRowRef.current, `[${ADDRESS_FIELD_ATTRIBUTE}]`),
        functionsButton: () => focusFirstMatching(functionsButtonRef.current, 'button'),
        formulaBar: () => {
          let isFocused = focusFirstMatching(formulaBarRef.current, ':scope');
          if (isFocused) wasFormulaBarFocusedRef.current = true;
          return isFocused || focusFirstMatching(formulaRowRef.current, `[${GOES_TO_CELL_BEHIND_ATTRIBUTE}]`);
        },
        viewTools: () => focusFirstMatching(rowViewToolsRef.current, 'button'),
        findBar: () => store.getView().find?.isReplaceShown !== true && focusFirstMatching(findBarRef.current, ':scope'),
        cells: () => focusFirstMatching(getCaretElement(), ':scope'),
        guideCard: () =>
          focusFirstMatching(cellsRef.current?.ownerDocument.querySelector<HTMLElement>(`[${WAY_TO_CELLS_ATTRIBUTE}]:not([data-ending-style] *)`) ?? null, ':scope'),
        guide: () => focusFirstMatching(guideControls, `[${GUIDE_STEP_ATTRIBUTE}]`),
        offersAtSelection: () => focusFirstMatching(cellsRef.current, OFFERS_AT_SELECTION_BUTTONS_SELECTOR),
        charts: () => focusFirstMatching(cellsRef.current, PLACED_VIEW_CARET_SELECTOR),
        endOfSheet: () => focusFirstMatching(cellsRef.current, AT_END_OF_SHEET_FIELDS),
        errorsNotice: () =>
          focusFirstMatching(
            cellsRef.current?.ownerDocument.querySelector(`[${ERRORS_OFFERED_ATTRIBUTE}]:not([data-ending-style])`) ?? null,
            'button:not([role=option][aria-disabled])',
          ),
        undoOfTurn: () => focusFirstMatching(undoOfTurnCard, 'button'),
        waysIn: () => focusFirstControl(footNoticeRef.current),
        // In comment mode the annotation toolbar takes the formatting bar's place.
        formatTools: () => focusAnnotateToolbar(cellsRef.current?.ownerDocument) || focusFirstControl(versionBarRef.current) || focusFirstControl(formatToolsRef.current ?? readerBarRef.current),
        toasts: () =>
          focusFirstMatching(
            cellsRef.current?.ownerDocument.querySelector(TOAST_SELECTOR) ?? null,
            ':is(a[href], button):not([data-ending-style] *)',
          ),
        ownFilterBar: () => focusFirstMatching(ownFilterBarRef.current, 'button:enabled'),
        pivotTableBar: () => focusFirstMatching(pivotTableBarRef.current, 'button'),
        changesBar: () => focusFirstMatching(changesBarRef.current, 'button'),
        connectedTableBar: () =>
          focusFirstMatching(connectedTableMessageRef.current, 'button:enabled') ||
          focusFirstMatching(connectedTableBarRef.current, 'button:enabled'),
        sheets: () => focusFirstMatching(sheetTabsRef.current, '[role="tab"][aria-selected="true"]'),
        sidePane: () => focusPaneStart(sidePaneRef.current, 'lastUsed'),
      };
      let index = PAGE_PARTS_IN_F6_ORDER.indexOf(fromPart) + step;
      for (let part = PAGE_PARTS_IN_F6_ORDER[index]; part !== undefined; part = PAGE_PARTS_IN_F6_ORDER[index]) {
        if (!(skipOffersAtSelection && (part === 'offersAtSelection' || part === 'guideCard')) && focusPart[part]()) return true;
        index += step;
      }
      return false;
    },
    [store, getCaretElement, undoOfTurnCard, guideControls],
  );
  let moveCaretFromCells = React.useCallback(
    (fromPart: PagePart, step: number) => {
      let hasMoved = moveCaretTo(fromPart, step, true);
      let cellsElement = getGridOrEditorElement();
      if (hasMoved && cellsElement !== null && cellsElement === cellsElement.ownerDocument.activeElement) markComeToByTab();
      return hasMoved;
    },
    [moveCaretTo, getGridOrEditorElement, markComeToByTab],
  );
  let tabIntoFormulaBar = React.useCallback((event: React.KeyboardEvent<Element>, part: 'functionsButton' | 'viewTools' | 'cells') => {
    let isTowardFormulaBar = event.shiftKey === (part !== 'functionsButton');
    if (event.defaultPrevented || event.key !== 'Tab' || !isTowardFormulaBar) return false;
    if (hasShortcutModifier(event)) return false;
    if (part === 'viewTools' && event.target !== rowViewToolsRef.current?.querySelector('button')) return false;
    let formulaBar = formulaBarRef.current;
    if (formulaBar === null) return false;
    if (part === 'cells' && tabStopBefore(formulaBar.ownerDocument.body, gridFocusRef.current) !== formulaBar) return false;
    isFocusMovingByCodeRef.current = true;
    formulaBar.setSelectionRange(0, formulaBar.value.length);
    formulaBar.focus({
      preventScroll: true,
    });
    isFocusMovingByCodeRef.current = false;
    if (formulaBar !== formulaBar.ownerDocument.activeElement) return false;
    event.preventDefault();
    formulaRowRef.current?.querySelector('.sheet-formula-sign')?.scrollIntoView({
      block: 'nearest',
      inline: 'nearest',
    });
    return true;
  }, []);
  let typingTarget = whereTypingGoes(view);
  let isComposing = useIsComposing(entryFieldRefs);
  let isComposingOverOffer = isComposing && !IS_ANDROID_SHEET_BROWSER;
  let formulaFromWords = React.useMemo(
    () => withoutOfferWhenComposing(view.formulaFromWords, isComposingOverOffer),
    [view.formulaFromWords, isComposingOverOffer],
  );
  let isFormulaOfferDrawn = view.formulaFromWords.stage?.kind === 'offered' ? view.formulaFromWords.stage.isDrawn : null;
  React.useEffect(() => {
    if (isFormulaOfferDrawn === isComposingOverOffer)
      store.dispatch({
        kind: 'formulaOfferDrawn',
        isDrawn: !isComposingOverOffer,
      });
  }, [isComposingOverOffer, isFormulaOfferDrawn, store]);
  let noteInputMethodIfKeyboard = React.useCallback(() => {
    if (likelyHasKeyboard()) store.noteInputMethodInUse();
  }, [store]);
  React.useEffect(() => {
    if (isComposing) noteInputMethodIfKeyboard();
  }, [isComposing, noteInputMethodIfKeyboard]);
  let lastTypingTargetRef = React.useRef(typingTarget);
  let isFocusingFieldRef = React.useRef(false);
  let focusTypingTarget = (target: TypingTarget, caretKept: CaretKept | null = null) => {
    if (target === 'grid') return focusCaret();
    let field = (target === 'cell' ? activeEditorRef : formulaBarRef).current;
    if (field === null || field === field.ownerDocument.activeElement) return;
    isFocusingFieldRef.current = true;
    try {
      field.focus({
        preventScroll: true,
      });
    } finally {
      isFocusingFieldRef.current = false;
    }
    if (field !== field.ownerDocument.activeElement) return;
    if (field === caretKept?.box && field.value === caretKept.text && caretKept.selected[0] !== field.value.length)
      return field.setSelectionRange(...caretKept.selected);
    field.setSelectionRange(field.value.length, field.value.length);
    field.scrollTo({
      top: field.scrollHeight,
      ...(field.value.includes(`
`)
        ? {}
        : {
            left: field.scrollWidth,
          }),
    });
    if (isEntryEditor(field)) field.bringCaretIntoSight();
    return;
  };
  let dispatchEditText = (typingIn: EditingMode['typingIn'], text: string, more: Omit<EditTextChanged, 'kind' | 'text' | 'typingIn'> = {}) =>
    store.dispatch({
      kind: 'editTextChanged',
      text,
      typingIn,
      ...more,
    });
  let completeEditText = (
    { text, typingIn }: Pick<EditingMode, 'text' | 'typingIn'>,
    complete: (selection: TextSelection) => TextSelection | null,
    isNotTyped: boolean = false,
  ) => {
    let field = (typingIn === 'cell' ? activeEditorRef : formulaBarRef).current;
    let selectionBefore: TextSelection =
      field?.value === text
        ? textSelectionOfField(field)
        : {
            text,
            start: text.length,
            end: text.length,
          };
    let completed = complete(selectionBefore);
    if (completed === null) return;
    if (completed.text !== text && !isNotTyped && field !== null && field === getActiveElement()) writeIntoBox(field, completed.text, completed.end);
    else if (completed.text !== text)
      dispatchEditText(typingIn, completed.text, {
        caretAt: completed.end,
        ...(isNotTyped && {
          isNotTyped: true,
        }),
      });
    else if (completed.start !== selectionBefore.start || completed.end !== selectionBefore.end)
      field?.setSelectionRange(completed.start, completed.end, completed.isBackward === true ? 'backward' : 'forward');
  };
  let getActiveElement = () => cellsRef.current?.ownerDocument.activeElement ?? null;
  let isFocusInCells = () =>
    (cellsRef.current?.contains(getActiveElement()) === true &&
      !isInAtEndOfSheet(getActiveElement()) &&
      !isPlacedViewAskInput(getActiveElement()) &&
      !isInOffersAtSelection(getActiveElement())) ||
    getActiveElement() === formulaBarRef.current;
  let whereIsFocus = (): PlaceOfKeyboard => {
    if (cellsRef.current?.ownerDocument.hasFocus() !== true) return 'elsewhere';
    if (isFocusInCells()) return 'inCells';
    return (getActiveElement()?.closest('[role="menu"]') ?? null) === null ? 'elsewhere' : 'inMenu';
  };
  let hasPageFocus = React.useCallback(() => cellsRef.current?.ownerDocument.hasFocus() === true, []);
  let isFocusNowhere = () => {
    let active = getActiveElement();
    let isInCalendarPopup = store.getView().calendar === null && calendarPopupRef.current?.contains(active) === true;
    return active === active?.ownerDocument.body || active?.matches(':disabled') === true || isInCalendarPopup;
  };
  let focusTrackerRef = React.useRef<PressTracker | null>(null);

  let isPageLeftUntouched = React.useCallback(
    () => cellsRef.current?.ownerDocument.hasFocus() !== true && focusTrackerRef.current?.hasPersonActedSinceFocusLeft() !== true,
    [],
  );
  let isPageLeftUnpressed = React.useCallback(
    () =>
      cellsRef.current?.ownerDocument.hasFocus() !== true && focusTrackerRef.current?.hasPersonActedSinceFocusLeft('pressesOnly') !== true,
    [],
  );
  let windowFocusWatchRef = React.useRef<WindowFocusWatch | null>(null);
  React.useEffect(() => {
    let win = cellsRef.current?.ownerDocument.defaultView ?? null;
    if (win === null) return;
    let watch = watchWindowFocusLeft(win);
    windowFocusWatchRef.current = watch;
    return () => watch.stop();
  }, []);
  let isPageReallyLeft = React.useCallback(
    () =>
      isPageLeftUnpressed() &&
      (cellsRef.current?.ownerDocument.visibilityState !== 'hidden' || windowFocusWatchRef.current?.hadFocusLeftBefore() === true),
    [isPageLeftUnpressed],
  );
  let isBlurringByCodeRef = React.useRef(false);
  let blurQuietly = React.useCallback((element: Element | null) => {
    isBlurringByCodeRef.current = true;
    try {
      if (element instanceof HTMLElement) element.blur();
    } finally {
      isBlurringByCodeRef.current = false;
    }
  }, []);
  let isEditKeptOnBlurRef = React.useRef(false);
  let isPointerHeldOutsideRef = React.useRef(false);
  let isPageLeftWithoutPointer = React.useCallback(
    () => isPageLeftUnpressed() && !isPointerHeldOutsideRef.current,
    [isPageLeftUnpressed],
  );
  let [scrollGesture] = React.useState(createScrollGestureTimer);
  let mayFocusReturnToCells = () =>
    isPageReallyLeft() &&
    focusTrackerRef.current?.hasPressJustEnded() !== true &&
    !isPointerHeldOutsideRef.current &&
    !scrollGesture.isUnderWay() &&
    !areFocusLeftChecksHeld();
  let mayFocusReturnToCellsEvent = React.useEffectEvent(mayFocusReturnToCells);
  let whenFocusStays = (action: () => void, dispatchMode: 'mayDispatch' | 'dispatchesNothing' = 'mayDispatch') => {
    let active = getActiveElement();
    let timesLeft = focusTrackerRef.current?.timesFocusLeft();
    let check = () => {
      if (focusTrackerRef.current?.timesFocusLeft() !== timesLeft && cellsRef.current?.ownerDocument.hasFocus() !== true) return;
      if (getActiveElement() === active || isFocusNowhere() || isFocusInCells()) action();
    };
    if (dispatchMode === 'mayDispatch') store.onceEventsAreFinished(check);
    else store.lookOnceEventsAreFinished(check);
  };
  let pressKeyOnFocused = (keyEvent: KeyboardEvent) => {
    let press = copyKeyEventForHandOver(keyEvent);
    REDISPATCHED_KEYDOWNS.add(press);
    let pressedOn = getActiveElement();
    let isCharacter = press.key.length === 1 && !isCommandHeld(press);
    let isUnhandled = pressedOn?.dispatchEvent(press) === true && (!isCharacter || isTypingKey(press, IS_APPLE_PLATFORM));
    let focused = getActiveElement();
    if (isUnhandled && isTextInputOrEntryEditor(focused) && focused.selectionStart !== null) {
      let isNewLine = focused instanceof HTMLTextAreaElement && press.key === 'Enter';
      let keyPress = normalizedKeyEvent(press);
      let after = textCaretAfterKey(
        textSelectionOfField(focused),
        isNewLine
          ? {
              ...keyPress,
              key: '\n',
            }
          : keyPress,
        isCommandPress(press),
      );
      if (after !== null && after.text !== focused.value) writeIntoBox(focused, after.text, after.end);
      else if (after !== null) focused.setSelectionRange(after.start, after.end, after.isBackward === true ? 'backward' : 'forward');
      else if (isCommandHeld(press) && /^[zy]$/i.test(press.key)) {
        let direction = press.shiftKey || /y/i.test(press.key) ? 'redo' : 'undo';
        let historyInput = new InputEvent('beforeinput', {
          inputType: direction === 'undo' ? 'historyUndo' : 'historyRedo',
          bubbles: true,
          cancelable: true,
        });
        if (focused.dispatchEvent(historyInput)) focused.ownerDocument.execCommand(direction);
      }
    } else if (isUnhandled && isRadioInput(focused) && isArrowKeyPress(press)) {
      let radios = Array.from(focused.ownerDocument.querySelectorAll('input')).filter(
        (input) => isRadioInput(input) && input.name === focused.name && !input.disabled,
      );
      let nextRadio = radios.at((radios.indexOf(focused) + (/Up|Left/.test(press.key) ? -1 : 1)) % radios.length);
      nextRadio?.focus();
      nextRadio?.click();
    } else if (isUnhandled && isRangeOrNumberInput(focused) && isArrowKeyPress(press)) {
      if (/Up|Right/.test(press.key)) focused.stepUp();
      else focused.stepDown();
      focused.dispatchEvent(
        new Event('input', {
          bubbles: true,
        }),
      );
    } else if (isUnhandled && focused instanceof HTMLElement && /^(?:Enter| )$/.test(press.key)) {
      if (focused.matches(press.key === ' ' ? 'button,input,summary' : 'button,a[href],summary')) focused.click();
    }
    if (isUnhandled && press.key === 'Tab' && focused !== null && focused === pressedOn) {
      let tabStops = Array.from(focused.ownerDocument.querySelectorAll<HTMLElement>('a[href],button,input,textarea,[tabindex]')).filter(
        (stop) => stop === focused || (stop.tabIndex >= 0 && stop.getClientRects().length > 0 && !stop.matches(':disabled')),
      );
      tabStops[tabStops.findIndex((stop) => stop === focused) + (press.shiftKey ? -1 : 1)]?.focus();
    }
    focused?.dispatchEvent(new globalThis.KeyboardEvent('keyup', press));
  };
  let pressKeysOnFocused = (keys: Iterable<string>) => {
    for (let key of keys)
      pressKeyOnFocused(
        new KeyboardEvent('keydown', {
          key,
          view: window,
          bubbles: true,
          cancelable: true,
        }),
      );
  };
  let afterFocusLeaves = (keepCells: () => void, leave: () => void, shouldKeepEdit: (mode: EditingMode) => boolean = () => false) => {
    let checkWhereFocusWent = () => {
      if (isModalOpen(store.getView())) {
        let stopWaiting = store.subscribe(() => {
          if (isModalOpen(store.getView())) return;
          stopWaiting();
          store.onceEventsAreFinished(checkWhereFocusWent);
        });
        return;
      }
      if (store.getView().menu !== null && isPageLeftUnpressed())
        store.dispatch({
          kind: 'menuClosed',
        });
      ReactDOM.flushSync(() => {
        return;
      });
      let { mode: latestMode, menu: latestMenu } = store.getView();
      let keepsEdit = isEditKeptOnBlurRef.current && latestMode.kind === 'editing' && shouldKeepEdit(latestMode);
      let isWithCells = (isFocusInCells() || isFocusNowhere()) && placementIdOfElement(getActiveElement()) === null;
      if (keepsEdit || (isWithCells && latestMenu === null)) keepCells();
      else leave();
    };
    return checkWhereFocusWent;
  };
  let afterFocusLeavesTypedAhead = (keepCells: () => void, leave: () => void, shouldKeepEdit: (mode: EditingMode) => boolean = () => false) => {
    let timesLeft = focusTrackerRef.current?.timesFocusLeft();
    let hasFocusLeftSince = (mode: EditingMode) => focusTrackerRef.current?.timesFocusLeft() !== timesLeft && shouldKeepEdit(mode);
    store.onceEventsAreFinished(afterFocusLeaves(keepCells, leave, hasFocusLeftSince));
  };
  useSheetPickerKeys({
    store,
    paneRef: sidePaneRef,
    always: cellsRef,
    isFieldToCome: () => store.getView().find?.isReplaceShown !== true,
    inTurn: (run: () => void) => afterFocusLeavesTypedAhead(run, run),
    press: pressKeyOnFocused,
    write: (written: string) => {
      let field = getActiveElement();
      if (!isTextInputOrEntryEditor(field) || field.selectionStart === null) return;
      let after = insertIntoTextSelection(textSelectionOfField(field), written);
      writeIntoBox(field, after.text, after.end);
    },
  });
  let refocusTypingTarget = () => {
    let target = whereTypingGoes(store.getView());
    focusTypingTarget(target);
    if (target === 'grid') lastTypingTargetRef.current = target;
  };
  let refocusTypingTargetEvent = React.useEffectEvent(refocusTypingTarget);
  let refocusFromBehindToast = React.useEffectEvent(() => {
    let ownerDocument = cellsRef.current?.ownerDocument;
    let active = ownerDocument?.activeElement;
    let isBehind =
      ((isInsideUnpinnedToast(active) ? active?.closest(DIALOG_ROLE_SELECTOR) : null)?.querySelector('[data-behind]') ?? null) !== null;
    if (ownerDocument?.hasFocus() === true && isBehind) refocusTypingTarget();
  });
  let hasFormulaOfFix = view.formulaOfFixOnEntryCell !== null;
  React.useEffect(() => {
    if (!hasFormulaOfFix) return;
    return () => {
      let formulaBar = formulaBarRef.current;
      if (formulaBar !== null && formulaBar === formulaBar.ownerDocument.activeElement) refocusTypingTargetEvent();
    };
  }, [hasFormulaOfFix]);
  React.useEffect(() => {
    let ownerDocument = cellsRef.current?.ownerDocument;
    if (ownerDocument === undefined) return;
    let onKeyDown = (event: KeyboardEvent) => {
      let isInToast = event.target instanceof Element && isInsideToast(event.target);
      let keyEvent = normalizedKeyEvent(event);
      let focusMove = isInToast ? focusMoveOfKey(keyEvent) : null;
      if (focusMove === 'cells') {
        if (isInsideToast(ownerDocument.activeElement)) refocusTypingTargetEvent();
        if (!store.getView().isCommentModeOn) event.preventDefault();
        return;
      }
      if (event.key !== 'F6' || !isInToast || !hasInteractiveToast(ownerDocument)) return;
      if ((keyEvent.isRepeat && !keyEvent.isAltHeld) || (focusMove !== null && moveCaretTo('toasts', focusMove === 'nextPart' ? 1 : -1)))
        event.preventDefault();
    };
    ownerDocument.addEventListener('keydown', onKeyDown);
    return () => ownerDocument.removeEventListener('keydown', onKeyDown);
  }, [store, moveCaretTo]);
  let bottomInsetRef = React.useRef(0);
  let keyboardInsetRef = React.useRef(0);
  let wasPaneFullWidthRef = React.useRef(false);
  let pageSizeKeyRef = React.useRef<string | null>(null);
  let measureGridRef = React.useRef<(() => void) | null>(null);
  let sidePaneCardOverRef = React.useRef<SidePaneCardOver | null>(null);
  React.useEffect(() => {
    let [cells, zoomedGrid] = [cellsRef.current, zoomedGridRef.current];
    if (cells === null || zoomedGrid === null) return;
    let root = cells.ownerDocument.documentElement;
    let observedDialogs = new WeakSet<Element>();
    let measuredPane: HTMLElement | null = null;
    let measure = (entries: readonly ResizeObserverEntry[], isZoomAboutPointer: boolean = false) => {
      if (!cells.isConnected) return;
      let zoomNow = gridZoom.now();
      for (let { target } of entries) if (!target.isConnected) resizeObserver.unobserve(target);
      let cellsBox = cells.getBoundingClientRect();
      let paneAsCard = sidePaneCardOverRef.current === null ? null : sidePaneRef.current;
      if (paneAsCard !== measuredPane) {
        if (measuredPane !== null) resizeObserver.unobserve(measuredPane);
        if (paneAsCard !== null) resizeObserver.observe(paneAsCard);
        measuredPane = paneAsCard;
      }
      let paneHolderBox = paneAsCard?.offsetParent?.getBoundingClientRect();
      if (paneAsCard !== null && paneHolderBox !== undefined) {
        paneAsCard.style.setProperty('--sheet-top-of-grid', `${cellsBox.top - paneHolderBox.top}px`);
        paneAsCard.style.setProperty('--sheet-room-under-grid', `${paneHolderBox.bottom - cellsBox.bottom}px`);
      }
      let sideCardBox = paneAsCard?.hasAttribute('data-mc-card') === true ? paneAsCard.getBoundingClientRect() : null;
      let sideCardOverlap =
        sideCardBox === null || sideCardBox.left < cellsBox.left ? 0 : Math.max(0, Math.round(2 * cellsBox.right - sideCardBox.left - sideCardBox.right));
      sideCardOverlapRef.current = sideCardOverlap;
      let footOfSideCardOnPage = sideCardBox === null ? 0 : sideCardBox.bottom + cellsBox.right - sideCardBox.right;
      let footOfSideCard =
        sideCardBox === null || footOfSideCardOnPage >= cellsBox.bottom - 1
          ? null
          : Math.ceil(unzoomLength(footOfSideCardOnPage - cellsBox.top - cells.clientTop, zoomNow)) - COLUMN_HEADER_HEIGHT;
      let slideOffset = footBar === null ? 0 : slideOffsetNow(footBar) + translateYOf(footBar);
      if (footBar !== null && (sideCardOverlap > 0 || footBar.style.getPropertyValue(FOOT_ROOM_OF_SIDE_CARD_PROPERTY) !== '')) {
        footBar.style.removeProperty('--sheet-foot-gives-way');
        let roomBefore = footBar.style.getPropertyValue(FOOT_ROOM_OF_SIDE_CARD_PROPERTY);
        if (sideCardOverlap === 0) footBar.style.removeProperty(FOOT_ROOM_OF_SIDE_CARD_PROPERTY);
        else footBar.style.setProperty(FOOT_ROOM_OF_SIDE_CARD_PROPERTY, `${sideCardOverlap}px`);
        if (footBar.style.getPropertyValue(FOOT_ROOM_OF_SIDE_CARD_PROPERTY) !== roomBefore) footBar.dispatchEvent(new Event(SIDE_CARD_ROOM_CHANGED_EVENT));
        let { left: footLeft, right: footRight } = footBar.getBoundingClientRect();
        let cardsAtFoot = footBar.querySelectorAll('.sheet-ways-in, .sheet-done-by-agent');
        let footWidth = Math.max(footRight - footLeft, ...Array.from(cardsAtFoot, (card) => card.getBoundingClientRect().width));
        let halfOfFoot = footWidth / 2 + parseFloat(getComputedStyle(footBar).right);
        let overlapOfCard = (footLeft + footRight) / 2 + halfOfFoot - (cellsBox.right - sideCardOverlap);
        if (sideCardOverlap > 0 && overlapOfCard > 0)
          footBar.style.setProperty('--sheet-foot-gives-way', `${Math.min(Math.ceil(overlapOfCard), sideCardOverlap / 2)}px`);
      }
      let { top: cellsTop } = cellsBox;
      let cellsBottom = cellsTop + cells.clientTop + cells.clientHeight;
      let footBox = footBar?.getClientRects()[0] ?? null;
      let barAtFoot = root.querySelector<HTMLElement>('[data-bars-at-foot] > .sheet-bar');
      let isBarAway = (barAtFoot?.closest('[data-bars-at-foot="away"]') ?? null) !== null;
      let footTop = isBarAway ? cellsBottom : footBox === null ? cellsBottom - (barAtFoot?.offsetHeight ?? 0) : footBox.top - slideOffset;
      let heightUnderFoot = root.clientHeight - footTop;
      let bottomInset = getBottomSafeAreaInset();
      let isCoveredMoreByComposer = bottomInset > bottomInsetRef.current;
      if (cells.clientHeight > 0) bottomInsetRef.current = bottomInset;
      let isCoveredMoreByKeyboard = getKeyboardInset() > keyboardInsetRef.current;
      let isCoveredLessByKeyboard = getKeyboardInset() < keyboardInsetRef.current;
      keyboardInsetRef.current = getKeyboardInset();
      let composerOverlap = Math.max(0, bottomInset - heightUnderFoot);
      barTopRef.current = composerOverlap;
      let roomOverGuideControls = placeGuideControls(true);
      setHeightOfControlsOverBars(roomOverGuideControls);
      if (cells.clientHeight > 0)
        setIsGuideShortOfRoom(
          isShortOfGuideRoom(
            cellsTop + cells.clientTop + COLUMN_HEADER_HEIGHT * zoomNow,
            root.clientHeight - heightUnderFoot - Math.max(roomOverGuideControls, composerOverlap),
          ),
        );
      liftUndoCard(undoOfTurnCard, store.getView().grid);
      footBar?.style.setProperty('--sheet-width-of-grid', `${cells.clientWidth - sideCardOverlap}px`);
      placeToastRoom();
      let footNoticeHeight = footNotice === null ? 0 : footNotice.offsetHeight + SHEET_FOOT_GAP;
      let roomUnderCards = Math.max(composerOverlap, roomOverGuideControls + footNoticeHeight);
      let undoCardHeight =
        undoOfTurnCard === null ? 0 : Math.max(composerOverlap, roomOverGuideControls) + undoOfTurnCard.offsetHeight + SHEET_FOOT_GAP;
      const toasts = root.querySelector<HTMLElement>(TOAST_SELECTOR);
      toasts?.style.setProperty('--sheet-room-under-notices', `${heightUnderFoot + Math.max(roomUnderCards, undoCardHeight)}px`);
      placeNotices(store.getView().grid, gridZoom.now(), 'measure');
      const isAtFoot = toasts?.hasAttribute(AT_FOOT_ATTRIBUTE) === true;
      let noticesBox = (isAtFoot ? toasts : toasts?.querySelector('[data-pinned]')?.parentElement)?.getBoundingClientRect();
      let openDialogs: ArrayLike<HTMLElement> & Iterable<HTMLElement> = isAtFoot ? toasts.querySelectorAll<HTMLElement>(OPEN_DIALOG_SELECTOR) : [];
      for (let target of openDialogs) {
        if (observedDialogs.has(target)) continue;
        observedDialogs.add(target);
        resizeObserver.observe(target);
      }
      let dialogTops = Array.from<HTMLElement, number>(
        openDialogs,
        (dialog) => (dialog.offsetParent?.getBoundingClientRect().bottom ?? cellsBottom) - dialog.offsetHeight,
      );
      let topOfNotices =
        noticesBox === undefined || noticesBox.height === 0
          ? cellsBottom
          : Math.min(noticesBox.top, ...dialogTops) - NOTICE_STACK_STEP_PX * Math.max(0, openDialogs.length - 1);
      let topOfCards = footTop - roomUnderCards;
      let topOfFloating = Math.min(topOfCards, topOfNotices);
      let isPaneFullWidth = (sidePaneRef.current?.offsetWidth ?? 0) >= Math.max(1, root.clientWidth - 1);
      setBarsInsetAtFoot(isPaneFullWidth ? 0 : heightUnderFoot);
      let pageSizeKey = `${root.clientWidth} ${root.clientHeight}`;
      let isPageResized = (pageSizeKeyRef.current ?? pageSizeKey) !== pageSizeKey;
      pageSizeKeyRef.current = pageSizeKey;
      store.dispatch({
        kind: 'gridResized',
        width: Math.floor(unzoomLength(cells.clientWidth - sideCardOverlap, zoomNow)),
        ...(sideCardOverlap > 0 &&
          sidePaneCardOverRef.current === 'cells' && {
            widthUnderSideCard:
              Math.ceil(unzoomLength(cells.clientWidth, zoomNow)) - Math.floor(unzoomLength(cells.clientWidth - sideCardOverlap, zoomNow)),
            ...(footOfSideCard !== null && {
              footOfSideCard,
            }),
          }),
        height: Math.floor(unzoomLength(cells.clientHeight, zoomNow)),
        pageWidth: root.clientWidth,
        heightUnderWhatFloats: Math.ceil(unzoomLength(cellsBottom - topOfFloating, zoomNow)),
        ...(noticesBox !== undefined &&
          topOfNotices < topOfCards && {
            noticesAtFoot: {
              left: Math.floor(
                pointInZoomedElement(cells, zoomNow, {
                  clientX: noticesBox.left,
                  clientY: noticesBox.top,
                }).x,
              ),
              heightUnderTheRest: Math.ceil(unzoomLength(cellsBottom - topOfCards, zoomNow)),
            },
          }),
        heightUnderCardAtFoot: Math.ceil(unzoomLength(cellsBottom - footTop, zoomNow)),
        isCoveredMoreByComposer,
        isComposerOpen: bottomInset > 0,
        isCoveredMoreByKeyboard,
        isCoveredLessByKeyboard,
        zoom: zoomNow,
        isZoomAboutPointer,
        isPageResizedWithCaretInCells: isPageResized && cells.ownerDocument.hasFocus() && cells.ownerDocument.activeElement === getGridOrEditorElement(),
        isOnPhone: isOnPhone(),
        isNarrowByTouch: isNarrowByTouch(),
        areListRowsTall: usesCoarsePointer(),
        isWideByTouch: footBox !== null && isCoarsePointerNow() && !isNarrowByTouch(),
      });
      let ownerDocument = cells.ownerDocument;
      let isFocusOnBody = ownerDocument.activeElement === ownerDocument.body;
      let hasPaneJustFilled = isPaneFullWidth && !wasPaneFullWidthRef.current;
      if (root.clientWidth > 0) wasPaneFullWidthRef.current = isPaneFullWidth;
      let isFocusLost = ownerDocument.activeElement?.getClientRects().length === 0 || (hasPaneJustFilled && isFocusOnBody);
      let isSelectionCollapsed = ownerDocument.hasFocus() && ownerDocument.getSelection()?.isCollapsed !== false;
      if (isFocusLost && isSelectionCollapsed) focusPaneStart(sidePaneRef.current, 'start');
      shell.cellsAreMeasured();
    };
    let resizeObserver = new ResizeObserver((entries) => measure(entries));
    let remeasure = () => measure([]);
    let modeObserver = new MutationObserver(remeasure);
    modeObserver.observe(cells.ownerDocument.documentElement, {
      attributes: true,
      attributeFilter: ['data-mode'],
    });
    let win = cells.ownerDocument.defaultView;
    let frameId = 0;
    let remeasureNextFrame = () => {
      remeasure();
      win?.cancelAnimationFrame(frameId);
      frameId = win?.requestAnimationFrame(remeasure) ?? 0;
    };
    let mediaQueries = ['(prefers-color-scheme:dark)', '(forced-colors:active)'].map((query) => win?.matchMedia(query));
    for (let mediaQuery of mediaQueries) mediaQuery?.addEventListener('change', remeasureNextFrame);
    let stopZoomWatch = gridZoom.subscribe((isAboutPointer) => measure([], isAboutPointer));
    measureGridRef.current = remeasure;
    let lastBottomInset = getBottomSafeAreaInset();
    let stopInsetWatch = subscribeBottomInsets(() => {
      if (getBottomSafeAreaInset() === lastBottomInset) return;
      lastBottomInset = getBottomSafeAreaInset();
      measure([]);
    });
    resizeObserver.observe(root);
    toastResizeObserverRef.current = resizeObserver;
    let toastObserver =
      win === null
        ? null
        : new win.MutationObserver(() => {
            refocusFromBehindToast();
            placeNotices(store.getView().grid, gridZoom.now(), 'toasts');
          });
    toastMutationObserverRef.current = toastObserver;
    observeToasts();
    let observedElements = footBar === null ? [cells] : [cells, footBar];
    for (let element of observedElements) resizeObserver.observe(element);
    resizeObserver.observe(cells.ownerDocument.body);
    if (overGridRef.current !== null) resizeObserver.observe(overGridRef.current);
    if (guideControls !== null) resizeObserver.observe(guideControls);
    let wheelTargets: HTMLElement[] = [...observedElements, headerExtra, footerExtra].filter((element) => element !== null);
    let onWheel = (event: WheelEvent) => {
      if (event.ctrlKey && !isMomentumWheel(event)) return;
      mouseAroundComments.putAway();
      let isShiftTurnedSideways = !IS_APPLE_PLATFORM && event.shiftKey && event.deltaX === 0;
      let [deltaX, deltaY] = isShiftTurnedSideways ? [event.deltaY, 0] : [event.deltaX, event.deltaY];
      let scroller = event.target instanceof Element ? event.target.closest('.sheet-scroller') : null;
      if (scroller !== null && scroller.scrollWidth > scroller.clientWidth && Math.abs(deltaX) > Math.abs(deltaY)) return;
      let entryEditor = entryEditorOf(event.target);
      if (
        (entryEditor instanceof HTMLTextAreaElement || isEntryEditor(entryEditor)) &&
        entryEditor !== cellEditorRef.current &&
        entryEditor.scrollHeight > entryEditor.clientHeight &&
        Math.abs(event.deltaY) >= Math.abs(event.deltaX) &&
        !(event.altKey || event.shiftKey || event.metaKey)
      )
        return;
      event.preventDefault();
      if (recordsScrollerRef.current !== null) {
        let nativeEvent = event.deltaMode === WheelEvent.DOM_DELTA_PIXEL ? 1 : RECORD_HEIGHT_PX;
        return scrollByDelta(recordsScrollerRef.current, {
          left: deltaX * nativeEvent,
          top: deltaY * nativeEvent,
        });
      }
      let deltaScale =
        event.deltaMode === WheelEvent.DOM_DELTA_PIXEL ? unzoomLength(1, gridZoom.now()) : defaultRowHeightAtDensity(store.getView().density);
      store.dispatch({
        kind: 'wheelTurned',
        deltaX: deltaX * deltaScale,
        deltaY: deltaY * deltaScale,
      });
    };
    for (let element of wheelTargets)
      element.addEventListener('wheel', onWheel, {
        passive: false,
      });
    return () => {
      resizeObserver.disconnect();
      modeObserver.disconnect();
      for (let mediaQuery of mediaQueries) mediaQuery?.removeEventListener('change', remeasureNextFrame);
      win?.cancelAnimationFrame(frameId);
      stopZoomWatch();
      stopInsetWatch();
      measureGridRef.current = null;
      toastResizeObserverRef.current = null;
      toastObserver?.disconnect();
      toastMutationObserverRef.current = null;
      let toastsLayer = root.querySelector<HTMLElement>(TOAST_SELECTOR);
      for (let room of ['over-toasts', 'right-of-toasts', 'kept-at-right', 'under-notices'])
        toastsLayer?.style.removeProperty(`--sheet-room-${room}`);
      for (let element of wheelTargets) element.removeEventListener('wheel', onWheel);
    };
  }, [
    store,
    gridZoom,
    footBar,
    footNotice,
    undoOfTurnCard,
    guideControls,
    headerExtra,
    footerExtra,
    shell,
    mouseAroundComments,
    getGridOrEditorElement,
  ]);
  React.useLayoutEffect(() => {
    if (guideControls !== null) measureGridRef.current?.();
  }, [guideControls]);
  let remeasureGridNextFrame = React.useCallback(
    () => void cellsRef.current?.ownerDocument.defaultView?.requestAnimationFrame(() => measureGridRef.current?.()),
    [],
  );
  let caretKeptBeforeEntryEndsRef = React.useRef<CaretKept | null>(null);
  React.useLayoutEffect(() => {
    let isCaretWithCellsBeforeEntryEnds = view.isCaretWithCellsBeforeEntryEnds;
    let keptCaret = caretKeptBeforeEntryEndsRef.current;
    if (!isCaretWithCellsBeforeEntryEnds) caretKeptBeforeEntryEndsRef.current = null;
    if (lastTypingTargetRef.current === typingTarget) return;
    let active = getActiveElement();
    let hasPageFocusNow = active?.ownerDocument.hasFocus() === true;
    let activeField =
      [activeEditorRef.current, formulaBarRef.current, cellEditorRef.current].find((field) => field === active) ?? null;
    if (isCaretWithCellsBeforeEntryEnds && (!hasPageFocusNow || activeField === null)) return;
    lastTypingTargetRef.current = typingTarget;
    if (typingTarget === 'grid') isEditKeptOnBlurRef.current = false;
    if (isCaretWithCellsBeforeEntryEnds && activeField !== null)
      caretKeptBeforeEntryEndsRef.current = {
        box: activeField,
        text: activeField.value,
        selected: [
          activeField.selectionStart ?? activeField.value.length,
          activeField.selectionEnd ?? activeField.value.length,
          activeField.selectionDirection ?? 'none',
        ],
      };
    if (keptCaret !== null && typingTarget !== 'grid' && active !== cellEditorRef.current) return;
    let sidePane = sidePaneRef.current;
    let isFocusOutsideCells =
      sidePane?.contains(sidePane.ownerDocument.activeElement) === true ||
      isInAtEndOfSheet(active) ||
      isPlacedViewAskInput(active) ||
      isAddressField(active);
    if (typingTarget === 'grid' && isFocusOutsideCells) return;
    let isPageLeft = isPageLeftUntouched() || (view.isEntryEndedUnasked && cellsRef.current?.ownerDocument.hasFocus() !== true);
    if (typingTarget === 'grid' && isPageLeft) {
      formulaBarRef.current?.blur();
      if (active instanceof HTMLElement && active.hasAttribute('data-is-going')) active.blur();
      return;
    }
    let field = (typingTarget === 'cell' ? activeEditorRef : formulaBarRef).current;
    let isLeftOutside = keptCaret === null ? isPageLeftWithoutPointer() : !hasPageFocusNow;
    if (typingTarget !== 'grid' && active !== field && isLeftOutside) {
      isEditKeptOnBlurRef.current = true;
      if (isFocusInCells() || !isTextInputOrEntryEditor(active)) blurQuietly(active);
      return;
    }
    focusTypingTarget(typingTarget, keptCaret);
  });
  let isGridFocusHeld = areCellsOffLimits(view);
  React.useLayoutEffect(() => {
    let moveFocus = () => {
      let [cellEditorElement, gridFocus] = [cellEditorRef.current, gridFocusRef.current];
      let [from, to] = isGridFocusHeld ? [cellEditorElement, gridFocus] : [gridFocus, cellEditorElement];
      if (
        from !== null &&
        from.ownerDocument.hasFocus() &&
        from === from.ownerDocument.activeElement &&
        store.getView().mode.kind !== 'editing'
      )
        to?.focus({
          preventScroll: true,
        });
    };
    if (isGridFocusHeld) return moveFocus();
    let timer = setTimeout(moveFocus);
    return () => clearTimeout(timer);
  }, [store, isGridFocusHeld]);
  let formulaBarKey = useFormulaBarRemountKey(
    view.mode.kind === 'editing' && view.mode.typingIn === 'formulaBar',
    isModalOpen(view) || view.menu !== null,
  );
  let isNarrowPhone = useNarrowPhone();
  let isOnPhoneHere = useOnPhone();
  let isHistoryControlInHeader: boolean = shell.drawsHistory() && view.viewOnlyBecause !== 'readOnly';
  let areViewToolsAtFoot = !isOnPhoneHere;
  let isHistoryInViewTools = view.viewOnlyBecause !== 'readOnly' && !isHistoryControlInHeader;
  let groupLevels = groupLevelCount(view.groupMargins.rows);
  let headerRoomStyle = React.useMemo(
    (): StyleWithVariables => gridHeaderRoomStyle(groupLevels, zoom, view.density),
    [groupLevels, zoom, view.density],
  );
  let formulaBarLines = useFormulaBarLines({
    field: formulaBarRef,
    text: view.formulaOfFixOnEntryCell === null ? view.formulaBarText : '',
    boxAtStart: boxAtStartRef,
    isBoxAtStart: view.isAddressBoxDrawn || view.columnsInPlaceOfAddress !== null,
    toolsAtEnd: rowViewToolsRef,
    areToolsAtEnd: !areViewToolsAtFoot || isHistoryInViewTools,
    isCardAsWideAsStrip: isNarrowPhone,
    isOnlyRead: isNarrowPhone && view.isFormulaBarReadOnly,
  });
  let formulaFirstLineStyle = React.useMemo(
    (): StyleWithVariables | undefined => firstLineWidthStyle(formulaBarLines.widthOfFirstLineOfSeveral),
    [formulaBarLines.widthOfFirstLineOfSeveral],
  );
  React.useLayoutEffect(() => {
    let { mode: latestMode } = store.getView();
    let isEditingText = latestMode.kind === 'editing' && !isFormulaText(latestMode.text);
    if (typingTarget === 'formulaBar' && isEditingText && isNarrowPhone) activeEditorRef.current?.scrollTo(0, 0);
  }, [store, typingTarget, isNarrowPhone]);
  useCoveredUnderCellsProperty(formulaRowRef);
  React.useLayoutEffect(() => {
    let ownerDocument = cellsRef.current?.ownerDocument;
    if (!isViewOnly || ownerDocument === undefined) return;
    if (
      (ownerDocument.activeElement?.matches(':disabled') === true || ownerDocument.activeElement === ownerDocument.body) &&
      ownerDocument.hasFocus()
    )
      focusCaret();
  }, [isViewOnly, focusCaret]);
  let { calculatingShownWait: calculatingShownWait, savingBarWait, longCalculationWait: longCalculationWait } = view;
  let { waitForNextEditOfAgent, waitToSayWhatAgentWrote, waitForAgentOnComments } = view;
  let doneByAgentWait = view.doneByAgent?.wait ?? null;

  React.useEffect(() => scheduleWorkShownLongEnough(calculatingShownWait, store), [store, calculatingShownWait]);
  React.useEffect(() => scheduleWorkShownLongEnough(savingBarWait, store), [store, savingBarWait]);
  React.useEffect(() => scheduleWorkShownLongEnough(longCalculationWait, store), [store, longCalculationWait]);
  React.useEffect(() => scheduleWorkShownLongEnough(waitForNextEditOfAgent, store), [store, waitForNextEditOfAgent]);
  React.useEffect(() => scheduleWorkShownLongEnough(waitToSayWhatAgentWrote, store), [store, waitToSayWhatAgentWrote]);
  React.useEffect(() => scheduleWorkShownLongEnough(waitForAgentOnComments, store), [store, waitForAgentOnComments]);
  let lastDoneAnnouncement = useAnnouncedLastDone(
    store,
    () => cellsRef.current?.ownerDocument.hasFocus() === true && isFocusInCells(),
  );
  let lastDoneWords = view.lastDone === null ? null : announcementOfLastDone(view.lastDone, lastDoneAnnouncement);
  let [isZoomSettling, setIsZoomSettling] = React.useState(false);
  let [isEditorBlurredOnAndroid, setIsEditorBlurredOnAndroid] = React.useState(false);
  let wasEditorLeftForNothingRef = React.useRef(false);
  let noteEditorBlur = (relatedTarget: EventTarget | null, ownerDocument: Document) => {
    if (IS_ANDROID_SHEET_BROWSER && relatedTarget !== null) setIsEditorBlurredOnAndroid(true);
    wasEditorLeftForNothingRef.current = relatedTarget === null && !ownerDocument.hasFocus();
  };
  let noteEditorFocus = () => {
    wasEditorLeftForNothingRef.current = false;
    if (IS_ANDROID_SHEET_BROWSER) setIsEditorBlurredOnAndroid(false);
  };
  let zoomSettleCountRef = React.useRef(0);
  let markZoomSettling = React.useCallback(() => {
    let win = cellsRef.current?.ownerDocument.defaultView ?? null;
    if (win === null) return setIsZoomSettling(false);
    zoomSettleCountRef.current += 1;
    let count = zoomSettleCountRef.current;
    setIsZoomSettling(true);
    let settle = () => {
      if (count === zoomSettleCountRef.current) setIsZoomSettling(false);
    };
    afterNextFrameOrTimeout(
      win,
      () => afterNextFrameOrTimeout(win, IS_ANDROID_SHEET_BROWSER ? () => void win.setTimeout(settle, FILL_HANDLE_TOUCH_WINDOW_MS) : settle),
      ACTIVE_DESCENDANT_PAUSE_MS,
    );
  }, []);
  let isDoneByAgentShownLongEnough = useIsTrueForVisibleMs(doneByAgentWait !== null, doneByAgentWait?.ms ?? 0);
  React.useEffect(() => {
    if (isDoneByAgentShownLongEnough && doneByAgentWait !== null)
      store.dispatch({
        kind: 'workShownLongEnough',
        wait: doneByAgentWait,
      });
  }, [store, doneByAgentWait, isDoneByAgentShownLongEnough]);
  let columnHeadingsCall = useColumnGripCalled({
    drawn: view.grid,
    gridRef: cellsRef,
    zoom,
  });
  let nameFlagsAtPointer = useNameFlagsAtPointer({
    store,
    drawn: view.grid,
    gridRef: cellsRef,
    zoom,
  });
  let filterButtonPointedAt = useFilterButtonPointedAt({
    drawn: view.grid,
    gridRef: cellsRef,
    zoom,
  });

  let tableHandleCall = useTableHandleCall({
    drawn: view.grid,
    gridRef: cellsRef,
    zoom,
  });
  let { menuOfHandleShut } = tableHandleCall;
  let tableHandleCalledFor = activeTableHandleKey(view.grid, view.menu?.ofHandleOfTable, tableHandleCall.calledFor);
  let [isZoomLeftToPage, setIsZoomLeftToPage] = React.useState(readZoomLeftToPage);
  let isPageZoomOffered = !isOnPhoneHere;
  let isZoomLeftToPageNow = isPageZoomOffered && isZoomLeftToPage;
  useZoomKeys({
    gridZoom,
    isApple: IS_APPLE_PLATFORM,
    isOn: isPageZoomOffered && !isZoomLeftToPageNow,
  });
  useGridZoomGestures({
    gridRef: cellsRef,
    overGridRef,
    gridZoom,
    isLeftToPage: isZoomLeftToPageNow,
    zoomTo: (nextZoom, pointer) => {
      let [cells, zoomBefore, zoomAfter] = [cellsRef.current, gridZoom.now(), clampZoom(nextZoom)];
      if (cells === null || zoomAfter === zoomBefore) return;
      mouseAroundComments.putAway();
      let point = pointInZoomedElement(cells, zoomBefore, pointer);
      gridZoom.set(zoomAfter, true);
      store.dispatch({
        kind: 'wheelTurned',
        deltaX: point.x * (1 - zoomBefore / zoomAfter),
        deltaY: point.y * (1 - zoomBefore / zoomAfter),
      });
    },
  });
  useStepBackIntoCells({
    store,
    gridRef: gridFocusRef,
    isSteppedOut: view.isSteppedOutOfCells,
  });
  useChangesComingIn(cellsRef, view.grid);
  let linesOnShow = store.linesOnShow();

  let errorCardHover = useErrorCardHover(store, view.linkExplained !== null);
  let pointerDispatch = React.useMemo(
    () => ({
      dispatch(event: PageEvent) {
        if (event.kind === 'pointerRested' && event.at !== null) errorCardHover.cardIsPutAway();
        store.dispatch(event);
      },
    }),
    [store, errorCardHover],
  );
  let linkCardHover = useLinkCardHover(pointerDispatch, view.linkExplained?.cellKey ?? null);
  let [isLinkCardPressedAway, setIsLinkCardPressedAway] = React.useState(true);
  let linkCardSeen = useLinkCardSeen();
  let openLink = React.useMemo(() => openLinkIfShown(linkCardSeen, openLinkUnlessCommentMode(store)), [linkCardSeen, store]);
  let leaveLinkCard = React.useCallback(
    () =>
      store.dispatch({
        kind: 'linkCardLeftByPointer',
        cardOf: store.getView().linkExplained?.cellKey ?? null,
        isDoneWith: true,
      }),
    [store],
  );
  let openLinkFromCard = React.useCallback(
    (url: string, place?: LinkPlace) => {
      let linkPlace = place ?? linkPlaceOfUrl(store.getView().linkExplained, url);
      let isOpened = linkPlace !== null && openLink(url, linkPlace);
      if (isOpened) leaveLinkCard();
      return isOpened;
    },
    [store, openLink, leaveLinkCard],
  );
  let copyLinkAddress = React.useCallback(
    (url: string) => {
      let ownerDocument = cellsRef.current?.ownerDocument;
      if (!(ownerDocument !== undefined && copyTextWithExecCommand(ownerDocument, url)))
        return store.dispatch({
          kind: 'sheetLinkCopyAnswered',
          whyNot: 'refused',
        });
      clipboard.somethingElseCopiedHere();
      store.dispatch({
        kind: 'linkAddressCopied',
      });
      return leaveLinkCard();
    },
    [store, clipboard, leaveLinkCard],
  );
  let copyLinkIfSeen = React.useCallback(
    (url: string) => {
      let linkPlace = linkPlaceOfUrl(store.getView().linkExplained, url);
      if (
        linkPlace === 'typed' ||
        (linkPlace !== null &&
          linkCardSeen.hasShown({
            ...linkPlace,
            url,
          }))
      )
        copyLinkAddress(url);
    },
    [store, linkCardSeen, copyLinkAddress],
  );
  let chooseLinkEdit = React.useCallback(
    (address: string) =>
      store.onceEventsAreFinished(() => {
        if (!isPageReallyLeft())
          store.dispatch({
            kind: 'linkEditChosen',
            address,
          });
      }),
    [store, isPageReallyLeft],
  );
  let chooseLinkRemove = React.useCallback(
    (address: string) => {
      let { cellKey, urlsOnWords } = store.getView().linkExplained ?? {};
      if (cellKey === undefined) return;
      let ofAddress =
        urlsOnWords?.includes(address) === true
          ? {
              address,
            }
          : {};
      store.dispatch({
        kind: 'linkRemoveChosen',
        cardOf: cellKey,
        ...ofAddress,
      });
      leaveLinkCard();
    },
    [store, leaveLinkCard],
  );
  let askLinkForm = React.useCallback(() => {
    giveEntryBoxOfItsOwn(store, entryFieldRefs);
    store.dispatch({
      kind: 'linkFormAsked',
      ...caretInEntryPatch(store.getView().mode, entryFieldRefs),
    });
  }, [store, entryFieldRefs]);
  let giveLink = React.useCallback(
    (text: string, address: string) => {
      let isFormInEntry = store.getView().linkForm?.inEntry !== undefined;
      ReactDOM.flushSync(
        () =>
          store.dispatch({
            kind: 'linkGiven',
            text,
            address,
          }),
      );
      if (!isFormInEntry) return;
      store.lookOnceEventsAreFinished(() => {
        let { mode: latestMode, linkForm } = store.getView();
        let { end } = (latestMode.kind === 'editing' ? latestMode.selectedInEntry : undefined) ?? {};
        if (linkForm === null && end !== undefined) typingBoxOf(latestMode, entryFieldRefs)?.setSelectionRange(end, end);
      });
    },
    [store, entryFieldRefs],
  );
  let shutLinkForm = React.useCallback(
    () =>
      store.dispatch({
        kind: 'linkFormShut',
      }),
    [store],
  );
  let forwardWheelToCells = React.useCallback(
    (event: WheelEvent) => cellsRef.current?.dispatchEvent(new WheelEvent(event.type, event)) === false,
    [],
  );
  let refocusFromUnpinnedToast = React.useEffectEvent(() => {
    if (isInsideUnpinnedToast(cellsRef.current?.ownerDocument.activeElement)) focusTypingTarget(typingTarget);
  });
  let hasUndoOffer = view.undoOffer !== null;
  React.useLayoutEffect(() => {
    if (!hasUndoOffer) refocusFromUnpinnedToast();
  }, [hasUndoOffer]);
  let placeOfField = (field: Element): PlaceOfField | null => {
    if (isPlacedViewAskInput(field)) return 'chart';
    if (field === activeEditorRef.current) return 'cell';
    if (field === formulaBarRef.current) return 'formulaBar';
    if (field.classList.contains('sheet-name-field')) return 'sheetName';
    return sidePaneRef.current?.contains(field) === true ? 'sidePane' : null;
  };
  let sidePaneInputs = () => [...(sidePaneRef.current?.querySelectorAll('input') ?? [])];
  let fieldLeftForMenuRef = React.useRef<FieldLeft | null>(null);
  let focusBeforeMenuRef = React.useRef<EventTarget | null>(null);
  let closeMenuAndRefocus = React.useCallback(() => {
    let focusBefore = focusBeforeMenuRef.current;
    fieldLeftForMenuRef.current = null;
    store.dispatch({
      kind: 'menuClosed',
    });
    if (!(focusBefore instanceof HTMLElement && (focusBefore.closest('[role="menu"]') === null || isTextInputOrEntryEditor(focusBefore))))
      return focusCaret();
    let textField = isTextInputOrEntryEditor(focusBefore) && focusBefore.selectionStart !== null ? focusBefore : null;
    let picked: FieldLeft['picked'] = [textField?.selectionStart ?? null, textField?.selectionEnd ?? null, textField?.selectionDirection ?? undefined];
    let [scrollLeft, scrollTop] = [focusBefore.scrollLeft, focusBefore.scrollTop];
    focusBefore.focus({
      preventScroll: true,
    });
    textField?.setSelectionRange(...picked);
    focusBefore.scrollTo(scrollLeft, scrollTop);
    return focusBefore.ownerDocument.activeElement === focusBefore ? undefined : focusCaret();
  }, [focusCaret, store]);
  let pasteKeyRef = React.useRef<PasteKeyTracker | null>(null);

  let focusLeftRef = React.useRef<{ left: FieldLeft; timer: ReturnType<typeof setTimeout> } | null>(null);
  let isBlurDuringEventRef = React.useRef(false);
  let noteFieldLeft = (field: Element | null) => {
    if (focusTrackerRef.current?.isUnderWay() === true) return false;
    let { mode: latestMode, peopleList: latestPeopleList, isInFieldOfOptions } = store.getView();
    let isPeopleListInField = latestMode.kind !== 'editing' && ((latestPeopleList?.inField ?? null) !== null || isInFieldOfOptions);
    if (field === getGridOrEditorElement() && isPeopleListInField) {
      fieldLeftForMenuRef.current = {
        place: 'grid',
        text: '',
        indexInPane: -1,
        picked: [0, 0],
        pressesBefore: focusTrackerRef.current?.timesBegun() ?? 0,
      };
      return true;
    }
    if (!isTextInputOrEntryEditor(field)) return false;
    if (field.hasAttribute('data-is-going')) return false;
    if (field === cellEditorRef.current && whereTypingGoes(store.getView()) === 'grid') return false;
    let { selectionStart, selectionEnd, selectionDirection } = field;
    if (selectionStart === null) return false;
    fieldLeftForMenuRef.current = {
      place: placeOfField(field),
      text: field.value,
      indexInPane: sidePaneInputs().findIndex((paneInput) => paneInput === field),
      picked: [selectionStart, selectionEnd, selectionDirection ?? undefined],
      pressesBefore: focusTrackerRef.current?.timesBegun() ?? 0,
    };
    return true;
  };
  let isEntryWithoutTextRef = React.useRef(false);
  React.useEffect(() => {
    let isEntryOpen = store.isEntryOpen();
    return store.subscribe(() => {
      if (store.isEntryOpen() === isEntryOpen) return;
      isEntryOpen = !isEntryOpen;
      isEntryWithoutTextRef.current = isEntryOpen && doCellsTakeNoText();
    });
  }, [store]);
  let loseFocus = (mayComeBack: boolean, isOfWindow: boolean = false) => {
    let { mode: latestMode, openUnderCell, isListOfKeysOpen, linkForm } = store.getView();
    if (latestMode.kind !== 'editing' && openUnderCell === null) return;
    if (isListOfKeysOpen) return;
    if ((mayComeBack || isOfWindow) && isEntryWithoutTextRef.current) return;
    if (isOfWindow && linkForm?.inEntry !== undefined)
      return store.dispatch({
        kind: 'pageMayBeEnded',
      });
    let typingField = typingFieldRef.current;
    store.dispatch({
      kind: 'focusLost',
      mayComeBack,
      ...(isOfWindow && {
        isOfWindow,
      }),
      ...caretInEntryPatch(latestMode, entryFieldRefs),
    });
    let blurFields = () => {
      let target = whereTypingGoes(store.getView());
      lastTypingTargetRef.current = target;
      if (target === 'grid') formulaBarRef.current?.blur();
      if (target === 'grid') typingField?.blur();
      if (target === 'grid' && latestMode.kind === 'editing') cellEditorRef.current?.blur();
    };
    if (!store.isEventUnfinished()) return blurFields();
    return store.lookOnceEventsAreFinished(() => {
      if (cellsRef.current?.ownerDocument.hasFocus() === true && isFocusInCells() && focusLeftRef.current === null) return;
      blurFields();
    });
  };
  let focusPresence = (isByPress: boolean = false): FocusPresence => {
    let isUntouched = !isByPress && focusTrackerRef.current?.hasPersonActedSinceFocusLeft('keysToo') === false;
    return {
      wasHere: !isPageReallyLeft() || isUntouched,
      timesFocusHadLeft: focusTrackerRef.current?.timesFocusLeft() ?? 0,
    };
  };
  let isStillPresent = (presence: FocusPresence | null) =>
    presence !== null && isPageReallyLeft() && (presence.wasHere || (focusTrackerRef.current?.timesFocusLeft() ?? 0) !== presence.timesFocusHadLeft);
  let findPresenceRef = React.useRef<FocusPresence | null>(null);
  let [findBarKey, setFindBarKey] = React.useState(0);
  let [findTextGiven, setFindTextGiven] = React.useState<FindTextGiven | null>(null);
  let wasFindSeededRef = React.useRef(false);
  let isFindClosed = view.find === null;
  let [wasFindClosed, setWasFindClosed] = React.useState(isFindClosed);
  if (isFindClosed !== wasFindClosed) {
    setWasFindClosed(isFindClosed);
    if (isFindClosed) setFindTextGiven(null);
  }
  let findSeedFromSelection = () => {
    let field = [activeEditorRef.current, formulaBarRef.current].find((element) => element !== null && element === document.activeElement) ?? null;
    if (!isTextInputOrEntryEditor(field)) return '';
    let picked = field.value.slice(field.selectionStart ?? 0, field.selectionEnd ?? 0).trim();
    return picked.length > MAX_FIND_SEED_LENGTH || /[\n\r]/u.test(picked) ? '' : picked;
  };
  let wasFindFilledInWhenAskedRef = React.useRef(false);
  let [timesReplaceAsked, setTimesReplaceAsked] = React.useState(0);
  let openFind = (isByScroll: boolean = false) => {
    if (isModalOpen(store.getView())) return;
    if (isByScroll) scrollGesture.begin();
    findPresenceRef.current = focusPresence(isByScroll);
    if (store.getView().find !== null && findBarRef.current === null) setFindBarKey((key) => key + 1);
    let seed = findSeedFromSelection();
    wasFindSeededRef.current = seed !== '';
    setFindTextGiven(
      seed === ''
        ? null
        : {
            text: seed,
          },
    );
    store.dispatch({
      kind: 'findOpened',
    });
    loseFocus(false);
    findBarRef.current?.focus({
      preventScroll: true,
    });
    findBarRef.current?.select();
  };
  let openFindEmpty = () => openFind();
  let openFindEvent = React.useEffectEvent(openFindEmpty);
  let openFindByScrollEvent = React.useEffectEvent(() => openFind(true));
  let showReplace = () => {
    let presence = focusPresence();
    findPresenceRef.current = presence;
    wasFindFilledInWhenAskedRef.current = (findBarRef.current?.value ?? '') !== '' || wasFindSeededRef.current;
    let showReplaceNow = () => {
      if (isStillPresent(presence) || isModalOpen(store.getView())) return;
      store.dispatch({
        kind: 'replaceShownChanged',
        isShown: true,
      });
      setTimesReplaceAsked((times) => times + 1);
    };
    if (store.getView().isSidePaneOpen || store.isActYetToBeTaken()) store.onceWhatIsShownOfSelectionIsKnown(showReplaceNow);
    else showReplaceNow();
  };
  let showReplaceEvent = React.useEffectEvent(showReplace);
  let openReplace = () => {
    openFindEmpty();
    showReplace();
  };
  let closeFind = () => {
    let target = whereTypingGoes(store.getView());
    store.dispatch({
      kind: 'findClosed',
    });
    focusTypingTarget(target);
  };
  let stepFind = (by: number) =>
    store.dispatch({
      kind: 'findStepped',
      by,
    });
  let stepFindEvent = React.useEffectEvent(stepFind);
  React.useEffect(() => {
    let ownerDocument = cellsRef.current?.ownerDocument;
    if (ownerDocument === undefined) return;
    let onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || isComposingKey(event)) return;
      let findStep = findStepShortcut(event);
      let isFromCells = [gridFocusRef, cellEditorRef, activeEditorRef, formulaBarRef, recordsScrollerRef].some(
        (ref) => ref.current === event.target,
      );
      if (isUndoKeyForCells(event, store.getView())) return event.preventDefault();
      if (isFindShortcut(event) || (findStep !== null && store.getView().find === null)) openFindEvent();
      else if (isReplaceShortcut(event)) {
        openFindEvent();
        showReplaceEvent();
      } else if (findStep === null) return;
      else if (event.target instanceof Node && findBarRef.current?.closest('search')?.contains(event.target) === true) return;
      else if (isFromCells) stepFindEvent(findStep);
      event.preventDefault();
      event.stopPropagation();
    };
    ownerDocument.addEventListener('keydown', onKeyDown, true);
    return () => ownerDocument.removeEventListener('keydown', onKeyDown, true);
  }, [store]);
  let focusBeforeKeysListRef = React.useRef<Element | null>(null);
  let placementBeforeKeysListRef = React.useRef<string | null>(null);
  let cardUnderChartRef = React.useRef<CardUnderChart | null>(null);
  React.useEffect(() => {
    let ownerDocument = cellsRef.current?.ownerDocument;
    if (ownerDocument === undefined) return;
    let onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || isComposingKey(event) || !isKeyboardShortcutsKey(event, IS_APPLE_PLATFORM)) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.repeat) return;
      if (store.getView().isListOfKeysOpen)
        return store.dispatch({
          kind: 'listOfKeysShut',
        });
      let active = ownerDocument.activeElement;
      let placementId = placementIdOfElement(active);
      let returnTo = isPlacedViewAskInput(active) && placementId !== null ? findPlacedViewCaret(ownerDocument, placementId) : active;
      focusBeforeKeysListRef.current = active === ownerDocument.body ? null : returnTo;
      placementBeforeKeysListRef.current = isPlacedViewAskInput(active) ? placementId : null;
      return store.dispatch({
        kind: 'listOfKeysAsked',
      });
    };
    ownerDocument.addEventListener('keydown', onKeyDown, true);
    return () => ownerDocument.removeEventListener('keydown', onKeyDown, true);
  }, [store]);
  React.useEffect(() => (shell.offerFind(openFindByScrollEvent), () => shell.offerFind(null)), [shell]);
  React.useEffect(() => {
    let ownerDocument = cellsRef.current?.ownerDocument;
    let ownWindow = ownerDocument?.defaultView ?? null;
    if (ownerDocument === undefined || ownWindow === null) return;
    return growEditorOnIos({
      page: ownerDocument,
      ownWindow,
      tabStops: () => tabStopsIn(ownerDocument.body),
      isLeftAlone: (element: Element) =>
        scrollGesture.isUnderWay() || element.closest('[role="dialog"], [role="alertdialog"], [role="menu"]') !== null,
    });
  }, [scrollGesture]);
  let isPointerPressedLastRef = React.useRef(caretAtFirst?.wasPointerPressedLast === true);
  React.useLayoutEffect(
    () => () => caretAtFirst?.actsHeard.notePointerPressedLast(isPointerPressedLastRef.current),
    [caretAtFirst],
  );
  let isEscapeHeldInEditRef = React.useRef(false);
  let wasPointerPressedLast = React.useCallback(() => isPointerPressedLastRef.current, []);
  let isBeforeAnyInputRef = React.useRef(true);
  let wasKeyPressedLast = React.useCallback(() => !isBeforeAnyInputRef.current && !isPointerPressedLastRef.current, []);
  let lastFocusedByKeyRef = React.useRef<HTMLElement | null>(null);
  let noteFocusByKey = ({ target, currentTarget }: { target: EventTarget | null; currentTarget: Element }, isInPaneToo: boolean = false) => {
    if (!(target instanceof Element) || !currentTarget.contains(target)) return;
    let isInPane = sidePaneRef.current?.contains(target) === true;
    if (isInPane && !isInPaneToo) return;
    let isOutsideCells = !isInPane && cellsRef.current?.contains(target) !== true;
    lastFocusedByKeyRef.current =
      isOutsideCells && !isPointerPressedLastRef.current ? target.closest<HTMLElement>(':is(button,input,[role=tab],[role=button])') : null;
  };
  let getLastFocusedByKey = React.useCallback(() => {
    let element = lastFocusedByKeyRef.current;
    if (element === null || !isElementLiveAndNotInert(element)) return null;
    if (element.getClientRects().length > 0 && !element.matches(':disabled')) return element;
    let tabStop = formatToolsRef.current?.contains(element) === true ? toolbarTabStopOf(formatToolsRef.current) : null;
    return tabStop?.matches(':disabled') === false ? tabStop : null;
  }, []);
  let lastReplaced = view.lastDone?.what === 'replaced' ? view.lastDone : null;
  let replaced = view.undoOffer?.kind === 'replacedInCells' ? view.undoOffer : lastReplaced;
  let isFindBarOverRow = view.ownFilterBar === null && view.connectedTableBar === null && view.pivotTableOutOfDate === null;
  let findBarLiftSentRef = React.useRef<string | null>(null);
  React.useLayoutEffect(() => {
    if (!isFindBarShown) return void (findBarLiftSentRef.current = null);
    let rowHeight = getHeaderWindowHeight() === 0 && !areViewToolsAtFoot ? (formulaRowRef.current?.offsetHeight ?? 0) : 0;
    let lift = isFindBarOverRow && !isCoarsePointerNow() ? rowHeight - FIND_BAR_INSET : 0;
    let barWithOptions = findBarRef.current?.closest<HTMLElement>('[data-has-options]') ?? null;
    let sizeOfBar =
      barWithOptions === null
        ? null
        : {
            width: barWithOptions.offsetWidth,
            height: barWithOptions.offsetHeight,
          };
    let { find: findNow } = store.getView();
    let placeKey = JSON.stringify([lift, sizeOfBar]);
    let isPlaced = placeKey === JSON.stringify([findNow?.liftOfBar, findNow?.sizeOfBar]);
    if (!isPlaced && findBarLiftSentRef.current !== placeKey)
      store.dispatch({
        kind: 'findBarLifted',
        by: lift,
        sizeOfBar,
      });
    findBarLiftSentRef.current = isPlaced ? null : placeKey;
  });
  let findBar =
    view.find === null
      ? null
      : <FindBarUnlessGivenUp key={findBarKey} find={view.find} fieldRef={findBarRef} replaceFieldRef={replaceFieldRef} canReplace={view.viewOnlyBecause === null && view.recordsOfTable === null} areFormulasShown={view.areFormulasShown} isPolishOn replaced={replaced} wordsPicked={findTextGiven} onText={(text) =>
              store.dispatch({
                kind: 'findTextChanged',
                text,
                goesToCellFound: [findBarRef, replaceFieldRef].some(
                  ({ current }) => current !== null && current === current.ownerDocument.activeElement,
                ),
              })} onStep={stepFind} onReplaceAsked={showReplace} timesReplaceAsked={timesReplaceAsked} onOptions={(options) =>
              store.dispatch({
                kind: 'findOptionsChanged',
                ...options,
              })} pane={{
              ref: sidePaneRef,
              width: sidePaneWidth,
              onWidthChange: setSidePaneWidth,
            }} onReplace={(text, where) =>
              store.dispatch({
                kind: 'replaceChosen',
                text,
                where,
              })} onUndoOrRedo={(event) =>
              store.dispatch({
                kind: 'keyPressed',
                ...normalizedKeyEvent(event),
              })} onLookAgain={() =>
              store.dispatch({
                kind: 'findLookedAgain',
              })} onCountOtherSheets={() =>
              store.dispatch({
                kind: 'findCountedOtherSheets',
              })} onGoToOtherSheets={() =>
              store.dispatch({
                kind: 'findWentToOtherSheets',
              })} onGoOn={(step) => moveCaretTo(view.find?.isReplaceShown === true ? 'sidePane' : 'findBar', step)} onClose={closeFind} hasLeftSinceAsked={() => isStillPresent(findPresenceRef.current)} wasFilledInWhenAsked={() => wasFindFilledInWhenAskedRef.current} onGivenUp={() =>
              store.dispatch({
                kind: 'findClosed',
              })} />;
  let isCompositionWatchedRef = React.useRef(false);
  let isKeyboardOfferedRef = React.useRef(false);
  let isFocusLostUntouchedRef = React.useRef(false);
  let [isFocusLostUntouched, setIsFocusLostUntouched] = React.useState(false);
  let noteFocusLostUntouched = (isLost: boolean) => {
    isFocusLostUntouchedRef.current = isLost;
    setIsFocusLostUntouched(isLost);
  };
  let pressesAtWindowBlurRef = React.useRef(-1);
  let focusLostToNothingRef = React.useRef<EventTarget | null>(null);
  let isDialogOwedCaretRef = React.useRef(false);
  let focusOpenModal = () => {
    if (!isModalOpen(store.getView())) return false;
    let ownerDocument = cellsRef.current?.ownerDocument;
    let dialog = [
      ...(ownerDocument?.querySelectorAll(`:is([data-ui=Dialog], [${CELL_HISTORY_CARD_ATTRIBUTE}]):not([data-ending-style])`) ?? []),
    ].at(-1);
    let initialFocus = dialog?.hasAttribute(INITIAL_FOCUS_IS_SAFE_ATTRIBUTE) === true ? dialog.querySelector('[data-initial-focus]') : null;
    let fallbackFocus = dialog?.querySelector(INITIAL_FOCUS_SELECTOR);
    for (let candidate of [focusLostToNothingRef.current, chooseFileButtonRef.current, initialFocus, fallbackFocus, dialog]) {
      if (!(candidate instanceof HTMLElement) || dialog?.contains(candidate) !== true) continue;
      candidate.focus({
        preventScroll: true,
      });
      if (ownerDocument?.activeElement === candidate) break;
    }
    return true;
  };
  let restoreFocus = (retry?: () => void, beforeRestore?: () => void) => {
    let ownerDocument = cellsRef.current?.ownerDocument;
    if (ownerDocument === undefined) return;
    noteFocusLostUntouched(false);
    if (ownerDocument.activeElement !== ownerDocument.body && ownerDocument.activeElement?.matches(':disabled') !== true) return;
    let noteFocusLost = () =>
      noteFocusLostUntouched(
        !mayFocusReturnToCells() &&
          ownerDocument.activeElement === ownerDocument.body &&
          ownerDocument.defaultView?.navigator.userActivation?.hasBeenActive !== true,
      );
    if (ownerDocument.getSelection()?.isCollapsed === false) return;
    if (focusLeftRef.current !== null) return;
    beforeRestore?.();
    if (beforeRestore !== undefined && ownerDocument.activeElement !== ownerDocument.body) return;
    let focusAfterModal = focusLostToNothingRef.current instanceof HTMLElement ? focusLostToNothingRef.current : null;
    let contextBarField = () =>
      ownerDocument.querySelector<HTMLElement>('[data-part-of-context-bar] :is([role="combobox"], [role="listbox"][tabindex="0"])');
    let isUntouchedSinceModal =
      focusTrackerRef.current?.timesBegun() === pressesAtWindowBlurRef.current &&
      !focusTrackerRef.current.hasPersonActedSinceFocusLeft('pressesOnly') &&
      store.getView().mode.kind === 'navigating';
    if (
      !focusOpenModal() &&
      !refocusInContextBar(focusAfterModal, () => ownerDocument.activeElement, contextBarField) &&
      !(isUntouchedSinceModal && focusSidePaneOrTitle(sidePaneRef.current, focusAfterModal))
    )
      refocusTypingTarget();
    noteFocusLost();
  };
  let isCellsCopyTarget = () => {
    let active = getActiveElement();
    if (active === null) return false;
    if (active === cellEditorRef.current) return whereTypingGoes(store.getView()) === 'grid';
    if (active === activeEditorRef.current) return store.getView().mode.kind !== 'editing';
    if (active instanceof HTMLInputElement) return false;
    if (active === recordsScrollerRef.current) return true;
    return active === gridFocusRef.current || calendarPopupRef.current?.contains(active) === true;
  };
  let isTextPicked = () => (cellsRef.current?.ownerDocument.getSelection()?.toString() ?? '') !== '';
  /** Copying and cutting take the selected cells from the format tools; pasting reaches them from a property row of the side pane too. */
  let isFormatToolsCopyTarget = (use: 'copyOrCut' | 'paste') => {
    let active = getActiveElement();
    if (active === null || active instanceof HTMLInputElement || (use !== 'paste' && isTextPicked())) return false;
    if (use === 'paste' && store.isEventUnfinished()) return false;
    let isInFormatTools = use !== 'paste' && formatToolsRef.current?.contains(active) === true;
    let isInPaneRow = sidePaneRef.current?.contains(active) === true && isPanePropertyRow(active);
    let gridOrEditor = getGridOrEditorElement();
    let isCaretOnCells = gridOrEditor !== null && (gridOrEditor === cellEditorRef.current || gridOrEditor === gridFocusRef.current);
    if (!isInFormatTools && !(isInPaneRow && isCaretOnCells)) return false;
    return store.getView().mode.kind !== 'editing' && getSelectedPlacementId() === null;
  };
  let isPasteChosenInMenu = () => {
    let { menu: menuNow } = store.getView();
    return (
      menuNow?.holds === 'all' &&
      menuNow.ofHandleOfTable === undefined &&
      (getActiveElement()?.closest('[role="menu"]') ?? null) !== null &&
      pasteKeyRef.current?.isByKey() === true
    );
  };
  let isFocusInEntryField = () => {
    let active = getActiveElement();
    return active !== null && (active === activeEditorRef.current || active === formulaBarRef.current);
  };
  let mayEntryTakeClipboard = () => isFocusInEntryField() && store.mayAnEntryOpenOrEnd();
  let isPlacedViewFocused = () => placementIdOfElement(getActiveElement()) !== null && !isPlacedViewAskInput(getActiveElement());
  let isPlacedViewFocusedWithoutText = () => isPlacedViewFocused() && !isTextPicked();
  let onCopyOrCut = React.useEffectEvent((event: ClipboardEvent) => {
    let { clipboardData } = event;
    let isEntryCopy = event.type === 'copy' && isFocusInEntryField() && store.mayWhatACopyHoldsChange();
    let isEntryCut = event.type === 'cut' && store.getView().mode.kind === 'editing';
    let isCellsTarget = (isCellsCopyTarget() && !isEntryCut) || isFormatToolsCopyTarget('copyOrCut');
    if (!(clipboard.isBrowserAskedForCells() || isCellsTarget || isEntryCopy) || clipboardData === null) {
      clipboard.somethingElseCopiedHere();
      if (!isPlacedViewFocusedWithoutText() || clipboardData === null)
        return store.dispatch({
          kind: 'otherThanCellsCopied',
        });
      event.preventDefault();
      let latestView = store.getView();
      let sheetId = shownSheetIdOf(latestView);
      let placementId = placementIdOfElement(getActiveElement());
      let placedView = latestView.grid.placedViews.find((placed) => placed.placementId === placementId);
      if (event.type === 'cut' || sheetId === null || placedView === undefined) {
        clipboard.duringCopy(clipboardData, () => clipboard.putOnClipboard(EMPTY_CLIPBOARD_CONTENT));
        return store.dispatch({
          kind: 'otherThanCellsCopied',
          ...(event.type === 'cut' && {
            ofChart: 'notCut',
          }),
        });
      }
      clipboard.duringCopy(
        clipboardData,
        () =>
          clipboard.putChartOnClipboard(
            {
              sheetId,
              placementId: placedView.placementId,
            },
            placedView.name,
            () => drawingOfPlacedView(placedView.placementId),
          ),
      );
      return store.dispatch({
        kind: 'otherThanCellsCopied',
        ofChart: 'copied',
      });
    }
    event.preventDefault();
    clipboard.duringCopy(
      clipboardData,
      () =>
        store.dispatch(
          event.type === 'cut'
            ? {
                kind: 'cutChosen',
                token: crypto.randomUUID(),
              }
            : {
                kind: 'copyChosen',
              },
        ),
    );
    if (likelyHasKeyboard() && cellsRef.current?.ownerDocument.hasFocus() === false) clipboard.forgetLastPutHere();
  });
  let onBeforeClipboard = React.useEffectEvent((event: Event) => {
    let isEntryTarget = event.type !== 'beforecut' && mayEntryTakeClipboard();
    let isEntryCut = event.type === 'beforecut' && store.getView().mode.kind === 'editing';
    if (
      clipboard.isBrowserAskedForCells() ||
      (isCellsCopyTarget() && !isEntryCut) ||
      isFormatToolsCopyTarget(event.type === 'beforepaste' ? 'paste' : 'copyOrCut') ||
      isEntryTarget ||
      (event.type === 'beforepaste' ? isPlacedViewFocused() || isPasteChosenInMenu() : isPlacedViewFocusedWithoutText())
    )
      event.preventDefault();
  });
  let onPaste = React.useEffectEvent((event: ClipboardEvent) => {
    let isPasteAfterBlur = isBlurDuringEventRef.current && isFocusNowhere();
    let isPasteFromMenu = isPasteChosenInMenu();
    let isCellsPaste =
      isCellsCopyTarget() ||
      isFormatToolsCopyTarget('paste') ||
      mayEntryTakeClipboard() ||
      isPasteAfterBlur ||
      isPasteFromMenu;
    let { clipboardData } = event;
    let isWithoutFormatting = pasteKeyRef.current?.isWithoutFormatting() === true;
    let chart = isWithoutFormatting ? null : clipboard.chartAtPasteOf(clipboardData);
    if (!isCellsPaste && (chart === null || !isPlacedViewFocused())) return;
    event.preventDefault();
    if (pasteKeyRef.current?.isHeldDown() === true) return;
    if (isEmptyDocsPaste(clipboardData)) return;
    let pastedData = listPasteAsText(clipboardData);
    let pasteEvent: PageEvent =
      chart === null
        ? pasteChosenFrom(clipboard, pastedData, isWithoutFormatting)
        : {
            kind: 'chartPasteChosen',
            chart,
          };
    if (isPasteFromMenu) {
      store.dispatch({
        kind: 'menuClosed',
      });
      return store.dispatch(pasteEvent);
    }
    if (!isCellsPaste || !store.isEventUnfinished()) return store.dispatch(pasteEvent);
    let text = normalizeLineBreaks(clipboardData?.getData('text/plain') ?? '');
    let isCopyPending = store.isCopyOrCutYetToBeMade();
    return afterFocusLeavesTypedAhead(
      () => {
        let { mode: latestMode } = store.getView();
        let lastPutHere = isCopyPending ? clipboard.lastPutHere() : null;
        if (latestMode.kind !== 'editing')
          return store.dispatch(lastPutHere === null ? pasteEvent : pasteChosenFrom(clipboard, lastPutHere, isWithoutFormatting));
        let pastedText = lastPutHere === null ? text : normalizeLineBreaks(lastPutHere.getData('text/plain'));
        let enteredText = isOneLineEditor(latestMode) ? flattenEnteredText(pastedText) : trimTrailingNewlines(pastedText);
        return completeEditText(latestMode, (selection) => insertIntoTextSelection(selection, enteredText), true);
      },
      () => {
        let field = getActiveElement();
        if (!isTextInputOrEntryEditor(field) || field.selectionStart === null) return store.dispatch(pasteEvent);
        let pasted = insertIntoTextSelection(textSelectionOfField(field), text);
        return writeIntoBox(field, pasted.text, pasted.end);
      },
      () => true,
    );
  });
  let restoreFieldLeft = (left: FieldLeft) => {
    let ownerDocument = cellsRef.current?.ownerDocument;
    let active = ownerDocument?.activeElement ?? null;
    if (active === null) return;
    let field: Element = active;
    if (left.place === 'sidePane' && active === ownerDocument?.body) {
      let paneInput = sidePaneInputs()[left.indexInPane];
      if (paneInput?.value !== left.text.trim() || paneInput.selectionStart === null) {
        focusPaneStart(sidePaneRef.current, 'lastUsed');
        return;
      }
      field = paneInput;
    }
    let placementId = getSelectedPlacementId();
    if (left.place === 'chart' && active === ownerDocument?.body && placementId !== null)
      field = findPlacedViewAskInput(ownerDocument, placementId) ?? active;
    if (left.place === null || placeOfField(field) !== left.place) return;
    if (!isTextInputOrEntryEditor(field)) return;
    field.focus({
      preventScroll: true,
    });
    if (field.value.trim() === left.text.trim()) field.setSelectionRange(...left.picked);
  };
  let settleFocusLeft = (how: 'windowLeft' | 'timeOrKey' | 'pressOrFocus') => {
    let focusLeft = focusLeftRef.current;
    if (focusLeft === null) return;
    clearTimeout(focusLeft.timer);
    focusLeftRef.current = null;
    if (how === 'windowLeft') return void (fieldLeftForMenuRef.current = focusLeft.left);
    let asItLeft = how === 'timeOrKey' && focusLeft.left.place !== 'sidePane';
    store.dispatch({
      kind: 'focusCameBack',
      asItLeft,
    });
    if (how === 'pressOrFocus') return;
    let wasInEntry = focusLeft.left.place === 'cell' || focusLeft.left.place === 'formulaBar';
    isBlurDuringEventRef.current = wasInEntry && store.isEventUnfinished();
    store.lookOnceEventsAreFinished(() => {
      isBlurDuringEventRef.current = false;
      ReactDOM.flushSync(() => {
        return;
      });
      restoreFieldLeft(focusLeft.left);
      restoreFocus();
    });
  };
  let [dragHoldTracker] = React.useState(() => createDragHoldTracker(store));
  let onWindowLeft = React.useEffectEvent(() => {
    settleFocusLeft('windowLeft');
    lastFocusedByKeyRef.current = null;
    loseFocus(noteFieldLeft(cellsRef.current?.ownerDocument.activeElement ?? null), true);
    store.dispatch({
      kind: 'dropdownEditorActedIn',
      act: {
        kind: 'enter',
        thenStartsOption: false,
      },
    });
    store.dispatch({
      kind: 'menuClosed',
    });
    store.dispatch({
      kind: 'calendarClosed',
    });
    let { isFillHandleHeld, areCellsHeld, placedViewHeldBy } = store.getView().grid;
    if (isFillHandleHeld || areCellsHeld || placedViewHeldBy !== null)
      store.dispatch({
        kind: 'pointerCanceled',
      });
    dragHoldTracker.forget();
  });
  let onWindowBlur = React.useEffectEvent(() => {
    pressesAtWindowBlurRef.current = focusTrackerRef.current?.timesBegun() ?? -1;
    wasTabKeyDownRef.current = false;
    wasFocusedWithoutPressRef.current = false;
    isPointerHeldOutsideRef.current = false;
    scrollGesture.end();
    setIsFocusLostUntouched(false);
    isEscapeHeldInEditRef.current = false;
    if (likelyHasKeyboard()) clipboard.forgetLastPutHere();
    let ownerDocument = cellsRef.current?.ownerDocument;
    if (ownerDocument !== undefined) whenWindowBlurred(ownerDocument, () => onWindowLeft());
  });
  let restoreFocusOnClick = React.useEffectEvent(() => restoreFocus());
  let {
    leaveCaretToBox: noteCommentChosen,
    leaveCaretInFirefox: isCaretLeftForComment,
    isCaretLeftToBox,
  } = useFocusKeptOnLeave(restoreFocus);
  let isModalOpenNow = React.useEffectEvent(() => isModalOpen(store.getView()));
  let onWindowFocus = React.useEffectEvent(() => {
    let ownerDocument = cellsRef.current?.ownerDocument;
    if (ownerDocument !== undefined && ownerDocument.activeElement === ownerDocument.body) wasTabKeyDownRef.current = true;
    if (focusLeftRef.current !== null) return;
    let fieldLeft = fieldLeftForMenuRef.current;
    fieldLeftForMenuRef.current = null;
    if (fieldLeft === null || fieldLeft.pressesBefore !== focusTrackerRef.current?.timesBegun())
      return store.dispatch({
        kind: 'focusCameBack',
        asItLeft: false,
      });
    let timer = setTimeout(() => settleFocusLeft('timeOrKey'), FOCUS_COMING_BACK_WAIT_MS);
    focusLeftRef.current = {
      left: fieldLeft,
      timer,
    };
  });
  let isPressOnActiveCellAfterLeave = ({ target, clientX, clientY }: Pick<MouseEvent, 'target' | 'clientX' | 'clientY'>) => {
    let placeLeft = focusLeftRef.current?.left.place;
    let activeCellElementId = store.getView().grid.activeCellElementId;
    if ((placeLeft !== 'cell' && placeLeft !== 'formulaBar') || activeCellElementId === null) return false;
    if (!(target instanceof Node) || cellsRef.current?.contains(target) !== true) return false;
    let activeCellBox = cellsRef.current.ownerDocument.getElementById(activeCellElementId)?.getBoundingClientRect();
    if (activeCellBox === undefined) return false;
    return activeCellBox.left <= clientX && clientX <= activeCellBox.right && activeCellBox.top <= clientY && clientY <= activeCellBox.bottom;
  };
  let takeCaretAtFirst = () => restoreFocus(offerCaretAtFirst);
  let offerCaretAtFirst = () => {
    if (cellsRef.current?.ownerDocument.hasFocus() !== true) return;
    if (caretAtFirst === undefined) return;
    if (!caretAtFirst.mayCellsTake()) return;
    takeCaretAtFirst();
    let caret = !isCompositionWatchedRef.current && caretAtFirst.areCellsDrawnInThisStep() ? getCaretElement() : null;
    if (caret === null) return;
    isCompositionWatchedRef.current = true;
    watchCompositionAfterFocus(caret);
  };
  let offerCaretAtFirstEvent = React.useEffectEvent(offerCaretAtFirst);
  let takeCaretWhenPlaceholderOff = React.useEffectEvent(() => {
    ReactDOM.flushSync(() => {
      return;
    });
    offerCaretAtFirst();
  });
  React.useEffect(() => {
    let isAtOnce = true;
    let stopWaiting = oncePlaceholderIsOff(() => {
      if (!isAtOnce) takeCaretWhenPlaceholderOff();
    });
    isAtOnce = false;
    return stopWaiting;
  }, [oncePlaceholderIsOff]);
  let hasAnythingHadCaretRef = React.useRef(false);
  let noteNothingLostUnlessAwaited = React.useEffectEvent(() => {
    setIsFocusLostUntouched(false);
  });
  let checkWindowFocus = React.useEffectEvent(() => {
    if (
      caretAtFirst?.doRulesStillHold({
        pressesBegun: focusTrackerRef.current?.timesBegun() ?? 0,
        hasAnythingHadCaret: hasAnythingHadCaretRef.current,
      }) === true
    )
      offerCaretAtFirst();
    else restoreFocus();
  });
  let forwardKeyToCaret = (event: KeyboardEvent, isFocusComingBack: boolean) => {
    let focusedBefore = isFocusComingBack ? getActiveElement() : null;
    let caret = isBlurDuringEventRef.current ? getCaretElement() : focusedBefore;
    if (caret === null || caret === event.target || event.target !== caret.ownerDocument.body) return false;
    let isComposingNow = isComposingKey(event) || event.key === 'Dead';
    if (!event.isTrusted || event.defaultPrevented || isComposingNow || MODIFIER_KEYS.has(event.key)) return false;
    let focused = getActiveElement();
    if (!caret.dispatchEvent(copyKeyEventForHandOver(event)) || (event.key === 'Tab' && getActiveElement() !== focused)) event.preventDefault();
    event.stopImmediatePropagation();
    return true;
  };
  let onWindowKeyDown = React.useEffectEvent((event: KeyboardEvent) => {
    let isByPerson = event.isTrusted || HANDED_OVER_KEY_EVENTS.has(event);
    if (!isKeyboardLikely && !isKeyboardSeenInMoves && isByPerson && isNavigationKeyEvent(event)) setIsKeyboardSeenInMoves(true);
    let isFocusComingBack = focusLeftRef.current !== null;
    settleFocusLeft('timeOrKey');
    if (forwardKeyToCaret(event, isFocusComingBack)) return;
    if (isAltCommandPress(normalizedKeyEvent(event), IS_APPLE_PLATFORM)) event.preventDefault();
    let { viewOnlyBecause, mode: latestMode } = store.getView();
    if (viewOnlyBecause === null && isAlignRightKey(event, IS_APPLE_PLATFORM)) {
      event.preventDefault();
      let hardReloadRow =
        event.target instanceof Element && event.target.closest('[role=menu]') !== null
          ? document.querySelector<HTMLElement>(`[data-rootownerid][data-open] [${HARD_RELOAD_KEY_ROW_ATTRIBUTE}]`)
          : null;
      if (hardReloadRow !== null) {
        event.stopPropagation();
        return hardReloadRow.click();
      }
    }
    if (viewOnlyBecause !== null || !isFillDownOrRightKey(event, IS_APPLE_PLATFORM)) return;
    event.preventDefault();
    let isSyntheticOnCaret = !event.isTrusted && event.target === getCaretElement();
    let isOnCells = (isCellsCopyTarget() && event.target !== recordsScrollerRef.current) || isSyntheticOnCaret;
    if (!event.repeat && (latestMode.kind === 'editing' || !isOnCells))
      store.dispatch({
        kind: 'fillKeyPressedOutsideCells',
      });
  });
  let onWindowKeyDownFirst = React.useEffectEvent((event: KeyboardEvent) => {
    if (!event.isTrusted || MODIFIER_KEYS.has(event.key)) return;
    let isForOpenModal = event.target === cellsRef.current?.ownerDocument.body && isModalOpen(store.getView());
    let isKeyLeftOnBody =
      (isKeyboardOfferedRef.current || isCaretLeftToBox()) && event.target === cellsRef.current?.ownerDocument.body;
    if (isKeyLeftOnBody && isKeyboardOfferedRef.current && event.repeat) {
      event.preventDefault();
      return event.stopImmediatePropagation();
    }
    if (!isFocusLostUntouchedRef.current && !isForOpenModal && !isKeyLeftOnBody) return;
    noteFocusLostUntouched(false);
    let ownerDocument = cellsRef.current?.ownerDocument;
    if (ownerDocument === undefined || event.target !== ownerDocument.body) return;
    let isComposingNow = isComposingKey(event) || event.key === 'Dead';
    let mayForward = !event.defaultPrevented && !isComposingNow;
    let forwardTo = (target: Element | null) => {
      if (target === null || target === ownerDocument.body || !mayForward) return;
      if (!target.dispatchEvent(copyKeyEventForHandOver(event))) event.preventDefault();
      event.stopImmediatePropagation();
    };
    if (isForOpenModal) {
      if (isDialogOwedCaretRef.current) focusLostToNothingRef.current = null;
      isDialogOwedCaretRef.current = false;
      focusOpenModal();
      let isSafeFocus =
        ownerDocument.activeElement === chooseFileButtonRef.current ||
        ownerDocument.activeElement?.matches(`[${INITIAL_FOCUS_IS_SAFE_ATTRIBUTE}] [data-initial-focus],${INITIAL_FOCUS_SELECTOR}`) === true;
      if (event.key === 'Tab' && isSafeFocus) return event.preventDefault();
      return forwardTo(ownerDocument.activeElement);
    }
    if (store.getView().find !== null) {
      findBarRef.current?.focus({
        preventScroll: true,
      });
      return forwardTo(ownerDocument.activeElement);
    }
    return restoreFocus(undefined, () => {
      forwardTo(getCaretElement());
      ReactDOM.flushSync(() => {
        return;
      });
    });
  });
  React.useEffect(() => {
    let win = cellsRef.current?.ownerDocument.defaultView ?? null;
    if (win === null) return;
    let onBlur = () => onWindowBlur();
    let onFocusMove = ({ type, target, relatedTarget }: FocusEvent) => {
      isDialogOwedCaretRef.current = false;
      if (type === 'focusin') {
        isKeyboardOfferedRef.current = false;
        hasAnythingHadCaretRef.current = true;
        noteNothingLostUnlessAwaited();
      }
      focusLostToNothingRef.current = type === 'focusout' && relatedTarget === null ? target : null;
      if (focusLostToNothingRef.current !== null) isPointerHeldOutsideRef.current = false;
    };
    let check = () => {
      wasFocusedWithoutPressRef.current = false;
      checkWindowFocus();
    };
    let onClick = () => restoreFocusOnClick();
    let onKeyDownOnBodyFirst = (event: KeyboardEvent) => {
      let ownerDocument = win.document;
      if (!event.isTrusted || event.target !== ownerDocument.body) return;
      if (!focusCheck.checkNowIfPutOff() || MODIFIER_KEYS.has(event.key)) return;
      let focused = ownerDocument.activeElement;
      let isComposingNow = isComposingKey(event) || event.key === 'Dead';
      if (focused === null || focused === ownerDocument.body || isComposingNow || event.defaultPrevented) return;
      if (!focused.dispatchEvent(copyKeyEventForHandOver(event)) || (event.key === 'Tab' && ownerDocument.activeElement !== focused))
        event.preventDefault();
      event.stopImmediatePropagation();
    };
    win.addEventListener('keydown', onKeyDownOnBodyFirst, true);
    let pressTracker = createPressTracker(win);
    focusTrackerRef.current = pressTracker;
    let stopHoldingFocus = holdProgrammaticFocus(win, () => !isTrustedPointerDownEvent(win) && mayFocusReturnToCellsEvent(), tellPopupOfPlaceholder);
    let pasteKeys = createPasteKeyTracker(win);
    pasteKeyRef.current = pasteKeys;
    let focusCheck = createWindowFocusCheck({
      check,
      isDialogOpen: () => isModalOpenNow(),
      isDialogOwedCaret: () => isDialogOwedCaretRef.current,
      timesFocusLeft: pressTracker.timesFocusLeft,
    });
    let onFocus = () => {
      try {
        onWindowFocus();
      } finally {
        let isCheckPutOff = IS_APPLE_SYSTEM_FONT && !pressTracker.isUnderWay();
        wasFocusedWithoutPressRef.current = isCheckPutOff;
        pressTracker.afterPress(() => focusCheck.windowGotFocus(isCheckPutOff));
      }
    };
    let onCopy = (event: ClipboardEvent) => onCopyOrCut(event);
    let onPasteEvent = (event: ClipboardEvent) => onPaste(event);
    let onBeforeClipboardEvent = (event: Event) => onBeforeClipboard(event);
    let onKeyDownEvent = (event: KeyboardEvent) => onWindowKeyDown(event);
    let onKeyDownFirstEvent = (event: KeyboardEvent) => onWindowKeyDownFirst(event);
    let beforeEvents = ['beforecopy', 'beforecut', 'beforepaste'];
    win.addEventListener('blur', onBlur);
    win.addEventListener('focusout', onFocusMove);
    win.addEventListener('focusin', onFocusMove);
    win.addEventListener('focus', onFocus);
    win.addEventListener('click', onClick);
    win.addEventListener('copy', onCopy);
    win.addEventListener('cut', onCopy);
    win.addEventListener('paste', onPasteEvent);
    win.addEventListener('keydown', onKeyDownFirstEvent, true);
    win.addEventListener('keydown', onKeyDownEvent, true);
    for (let type of beforeEvents) win.addEventListener(type, onBeforeClipboardEvent);
    offerCaretAtFirstEvent();
    return () => {
      clearTimeout(focusLeftRef.current?.timer);
      isCompositionWatchedRef.current = false;
      focusCheck.stop();
      win.removeEventListener('blur', onBlur);
      win.removeEventListener('focusout', onFocusMove);
      win.removeEventListener('focusin', onFocusMove);
      pressTracker.stop();
      stopHoldingFocus();
      pasteKeys.stop();
      win.removeEventListener('focus', onFocus);
      win.removeEventListener('click', onClick);
      win.removeEventListener('copy', onCopy);
      win.removeEventListener('cut', onCopy);
      win.removeEventListener('paste', onPasteEvent);
      win.removeEventListener('keydown', onKeyDownFirstEvent, true);
      win.removeEventListener('keydown', onKeyDownOnBodyFirst, true);
      win.removeEventListener('keydown', onKeyDownEvent, true);
      for (let type of beforeEvents) win.removeEventListener(type, onBeforeClipboardEvent);
    };
  }, []);
  let askLinkCard = React.useCallback(
    () =>
      store.dispatch({
        kind: 'linkCardAsked',
        at: null,
      }),
    [store],
  );
  let linkOpener = React.useMemo(
    () => ({
      open: (url: string, place: LinkPlace) =>
        place !== 'typed' && store.getView().linksAmongTextOfActiveCell?.urls.includes(url) === true
          ? openLinkFromCard(url, place)
          : openLink(url, place),
      askForCard: askLinkCard,
      isCardHeldBack: isAnyLayerHeldBack,
    }),
    [store, openLink, openLinkFromCard, askLinkCard, isAnyLayerHeldBack],
  );
  let menuKeyEventRef = React.useRef<Event | null>(null);
  let isKeyForLayer = React.useCallback(
    (event: React.KeyboardEvent<Element>, layer: HeldBackLayer | null) =>
      (layer !== null && heldBackLayersRef.current.has(layer)) ||
      (event.key === 'Escape' && heldBackLayersRef.current.size > 0) ||
      event.nativeEvent === menuKeyEventRef.current,
    [],
  );
  let isKeyOfMenu = React.useCallback(
    (event: React.KeyboardEvent<Element>) => isKeyForLayer(event, null) || (event.key === 'Enter' && heldBackLayersRef.current.size > 0),
    [isKeyForLayer],
  );
  let mayKeyActHere = (event: KeyEventFields, act: KeyAct, latestMode: PageMode) => {
    let { formatOfSelection: latestFormatOfSelection, viewOnlyBecause } = store.getView();
    let isActOfModifiedKey =
      (act.kind === 'showSheetBeside' && isVerticalArrowKey(event)) ||
      act.kind === 'shutList' ||
      act.kind === 'actOnGroups' ||
      act.kind === 'writeInEntry' ||
      (act.kind === 'actOnLists' && act.key === 'lineBreak');
    if (isAltShortcutKey(event) && !isActOfModifiedKey) return false;
    if (event.ctrlKey && event.altKey && isActLeftToCtrlAlt(normalizedKeyEvent(event).key, act)) return false;
    if ((act.kind === 'formatCells' || act.kind === 'drawOuterBorders') && latestFormatOfSelection === null) return false;
    if (IS_APPLE_PLATFORM && event.ctrlKey && event.metaKey && event.key === ' ') return false;
    if (act.kind === 'fill' && viewOnlyBecause !== null) return false;
    if (act.kind === 'askForLinkForm') return !isMacCtrlLetterWhileEditing(event, latestMode) && store.isNextEventHandledAtOnce();
    return !(act.kind === 'formatCells' && isMacCtrlLetterWhileEditing(event, latestMode));
  };
  let typeAheadIntoEntry = (
    event: React.KeyboardEvent<HTMLElement>,
    onKeyDown: (event: React.KeyboardEvent<HTMLElement>, isReplayed: boolean) => void,
  ) => {
    if (!store.mayAnEntryOpenOrEnd() || REDISPATCHED_KEYDOWNS.has(event.nativeEvent)) return false;
    let keyEvent = normalizedKeyEvent(event);
    let {
      mode: latestMode,
      openUnderCell,
      escapeInCells,
      isSteppedOutOfCells,
    } = store.getView();
    if (keyEvent.key === 'Tab' && isSteppedOutOfCells) return false;
    if (keyEvent.key.length === 1 && !keyEvent.isModifierHeld && event.ctrlKey && event.altKey && !isTypingKey(event, IS_APPLE_PLATFORM)) return false;
    let isKeyOfAnAct = (
      [[NAVIGATING_MODE, null], ...BLANK_AND_FORMULA_ENTRY_MODES.map((entryMode): [PageMode, null] => [entryMode, null]), [latestMode, openUnderCell]] satisfies [
        PageMode,
        PopupOverEntry | null,
      ][]
    ).some(([modeTried, popupTried]) => {
      let act = keyActOf(modeTried, keyEvent, popupTried, escapeInCells);
      return act !== null && mayKeyActHere(event, act, modeTried);
    });
    let isKeyOfAPage = isOpenLinkShortcut(NAVIGATING_MODE, keyEvent) || isUndoKeyForCells(event.nativeEvent, store.getView());
    if (!isKeyOfAnAct && !isKeyOfAPage) return false;
    event.preventDefault();
    afterFocusLeavesTypedAhead(
      () => onKeyDown(event, true),
      () => pressKeyOnFocused(event.nativeEvent),
      (modeNow) => {
        let latestView = store.getView();
        let actNow = keyActOf(modeNow, keyEvent, latestView.openUnderCell, latestView.escapeInCells, latestView);
        let { text } = modeNow;
        let caretAfter = textCaretAfterKey(
          {
            text,
            start: text.length,
            end: text.length,
          },
          keyEvent,
        );
        return actNow === null && caretAfter !== null && caretAfter.start === caretAfter.text.length;
      },
    );
    return true;
  };
  let endWaitForPeopleOnKey = (event: React.KeyboardEvent<Element>, isComposingKey: boolean) => {
    if (isComposingKey) noteInputMethodIfKeyboard();
    if (isComposingKey) store.endWaitForPeople('goOn');
    else if (event.key === 'Escape' && !isKeyForLayer(event, null)) store.endWaitForPeople('callOff');
  };
  let isComposingRef = React.useRef(false);
  let isSpaceHeldRef = React.useRef(false);
  let isShiftHeldRef = React.useRef(false);
  let noteModifierKeys = ({ type, key, code, keyCode, shiftKey }: React.KeyboardEvent<Element>) => {
    if (type === 'keyup' || code !== 'Space') isSpaceHeldRef.current = false;
    if (type === 'keyup' && keyCode === 229) return;
    isShiftHeldRef.current = type === 'keydown' ? shiftKey || key === 'Shift' : shiftKey && key !== 'Shift';
  };
  let placedViewPressRef = React.useRef<SelectionHandle | null>(null);
  let notePlacedViewPress = React.useCallback((sides: SelectionHandle) => {
    placedViewPressRef.current = sides;
  }, []);
  let placementLeftRef = React.useRef<string | null>(null);
  let notePlacementLeft = React.useCallback((placementId: string) => {
    placementLeftRef.current = placementId;
  }, []);
  let onPlacedViewCaret = (placementId: string, how: 'come' | 'left', target: CaretOtherEnd) => {
    let caretTarget: CaretGoneTo =
      typeof target === 'string'
        ? target
        : {
            partOf: placementIdOfElement(target),
          };
    if (how === 'left' && doesCaretStayWithPlacement(placementId, caretTarget)) return;
    let isLeftForNothing = target === 'onNothing' && placementIdOfElement(getActiveElement()) !== null;
    if (how === 'left' && !isLeftForNothing) placementLeftRef.current = placementId;
    let isByKey = typeof target !== 'string' && !isPointerPressedLastRef.current;
    let isFromCells = target === cellEditorRef.current || target === gridFocusRef.current;
    let act: PlacedViewAct =
      how === 'come'
        ? {
            kind: 'select',
            isByKey,
            isForAskBox: isPlacedViewAskInput(getActiveElement()),
          }
        : {
            kind: 'leave',
            isForCells: isByKey && isFromCells,
          };
    store.dispatch({
      kind: 'placedViewActedOn',
      placementId,
      act,
    });
  };
  let actOnPlacedView = (placementId: string, act: PlacedViewAct) => {
    store.dispatch({
      kind: 'placedViewActedOn',
      placementId,
      act,
    });
    whenFocusStays(refocusTypingTarget, 'dispatchesNothing');
  };
  let askForPlacedViewMenu = (placementId: string, at: GridPoint | null) => {
    if (cardUnderChartRef.current?.isChangeUnderWay(placementId) === true) return;
    actOnPlacedView(placementId, {
      kind: 'askForMenu',
      at,
      canAgentChangeIt: cardUnderChartRef.current?.canAgentChange(placementId) === true,
    });
  };
  let leavePlacedViewOnPress = (event: React.MouseEvent<Element>) => {
    let { target, button } = event;
    let placementId = getSelectedPlacementId();
    let isOnBarButton = button === 0 && target instanceof Element && target.closest(`button, [${CONTEXT_BAR_PART_ATTRIBUTE}]`) !== null;
    if (placementId !== null && isOnBarButton)
      actOnPlacedView(placementId, {
        kind: 'leave',
        isForCells: false,
      });
  };
  let placedViewPressedRef = React.useRef<string | null>(null);
  let placedViewPointerRef = React.useRef<PlacedViewPointer | null>(null);
  let tapHoldEndRef = React.useRef<(() => void) | null>(null);
  let placedViewLiftRef = React.useRef<PlacedViewLift | null>(null);
  let fitZoomRef = React.useRef<ZoomFit | null>(null);
  React.useEffect(() => gridZoom.subscribe(() => void (fitZoomRef.current = null)), [gridZoom]);
  let [placedViewTap, setPlacedViewTap] = React.useState<TapOnPlacedView | null>(null);
  let noteCaretAtEnd = () =>
    store.dispatch({
      kind: 'caretAtEndChanged',
      at: caretAtEndRef.current,
    });
  let noteCaretAtEndOnKey = (key: string) => {
    if (!MODIFIER_KEYS.has(key) && !/^(?:F\d+|Page(?:Up|Down)|ContextMenu|Tab)$/.test(key)) noteCaretAtEnd();
  };
  let onAtEndOfSheetKeyDown = (event: React.KeyboardEvent<HTMLElement>) => {
    if (!isAtEndOfSheetInput(event.target) && isRepeatedEnterOrSpace(event)) return event.preventDefault();
    if (event.key !== 'Escape') noteCaretAtEndOnKey(event.key);
    if (event.key === 'ArrowDown' && event.target === getAddColumnsButton()) {
      event.preventDefault();
      return askColumnCountCard(true);
    }
    let focusMove = focusMoveOfKey(normalizedKeyEvent(event));
    let isArrowKey = !isAtEndOfSheetInput(event.target) && event.key in ARROW_KEY_STEPS;
    if (event.key === 'F6' || isArrowKey || focusMove !== null) event.preventDefault();
    if (focusMove === 'cells') return focusTypingTarget('grid');
    if (focusMove !== null) return void moveCaretTo('endOfSheet', focusMove === 'nextPart' ? 1 : -1);
    if (isArrowKey) return void focusAtEndOfSheetField(event.target, ARROW_KEY_STEPS[event.key] ?? 1);
    if (event.key !== 'Tab') return;
    let step = event.shiftKey ? -1 : 1;
    let hasMoved = focusAtEndOfSheetField(event.target, step);
    if (hasMoved) noteCaretAtEnd();
    let isTypingElsewhere = whereTypingGoes(store.getView()) !== 'grid';
    if (hasMoved || (isTypingElsewhere && moveCaretFromCells(step === -1 ? 'charts' : 'endOfSheet', step))) event.preventDefault();
    return;
  };
  let startsEditing = (event: KeyEventFields) => {
    let latestView = store.getView();
    let { mode: latestMode, openUnderCell, escapeInCells } = latestView;
    let act = keyActOf(latestMode, normalizedKeyEvent(event), openUnderCell, escapeInCells, latestView);
    return act?.kind === 'startEditing' && act.text !== null && act.text !== ' ' && mayKeyActHere(event, act, latestMode);
  };
  let onOffersAtSelectionKeyDown = (event: React.KeyboardEvent<HTMLElement>) => {
    if (isRepeatedEnterOrSpace(event)) return event.preventDefault();
    let focusMove = focusMoveOfKey(normalizedKeyEvent(event));
    let step = ARROW_KEY_STEPS[event.key];
    if (event.key === 'F6' || event.key === 'Tab' || step !== undefined || focusMove !== null) event.preventDefault();
    if (focusMove === 'cells' || event.key === 'Tab') return focusTypingTarget('grid');
    if (focusMove !== null) return void moveCaretTo('offersAtSelection', focusMove === 'nextPart' ? 1 : -1);
    if (step !== undefined) focusNeighbourOffer(event.target, step);
    return;
  };
  let onCellsKeyDown = (event: React.KeyboardEvent<HTMLElement>, isReplayed = false) => {
    isComposingRef.current = isAddressComposing(event.nativeEvent);
    if (!isReplayed) noteModifierKeys(event);
    if (!isReplayed) endWaitForPeopleOnKey(event, isComposingRef.current);
    if (isComposingRef.current && isInAtEndOfSheet(event.target)) noteCaretAtEnd();
    if (isComposingRef.current) return;
    let wereCommentsUp = mouseAroundComments.isUp();
    if (!MODIFIER_KEYS.has(event.key)) mouseAroundComments.putAway();
    if (wereCommentsUp && event.key === 'Escape' && store.getView().escapeInCells !== 'leaves') {
      event.preventDefault();
      return;
    }
    let isInEndOfSheetArea = isInAtEndOfSheet(event.target) && !isAtEndOfSheetInput(event.target);
    let isCommandInAtEnd = isInEndOfSheetArea && isCommandHeld(event);
    let startsEditingFromEnd = isInEndOfSheetArea && !isCommandInAtEnd && (isReplayed || startsEditing(event));
    if (isInAtEndOfSheet(event.target) && !isCommandInAtEnd && !startsEditingFromEnd) return onAtEndOfSheetKeyDown(event);
    if (startsEditingFromEnd && !isReplayed) {
      forgetComeToByTab();
      focusTypingTarget('grid');
    }
    if (isInOffersAtSelection(event.target) && !isCommandHeld(event)) return onOffersAtSelectionKeyDown(event);
    let placementId = placementIdOfElement(event.target);
    if (placementId !== null) {
      let ownerDocument = cellsRef.current?.ownerDocument;
      if (
        ownerDocument !== undefined &&
        !isPlacedViewAskInput(event.target) &&
        cardUnderChartRef.current?.takeKey(placementId, {
          key: event.key,
          isCharacter: isTypingKey(event, IS_APPLE_PLATFORM),
          isOnChartItself: event.target === findPlacedViewCaret(ownerDocument, placementId),
        }) === true
      ) {
        event.preventDefault();
        return;
      }
      let focusMove = focusMoveOfKey(normalizedKeyEvent(event));
      if (event.key === 'F6' && !event.altKey) event.preventDefault();
      if (focusMove === 'nextPart' || focusMove === 'partBefore') {
        notePlacementLeft(placementId);
        store.dispatch({
          kind: 'placedViewActedOn',
          placementId,
          act: {
            kind: 'leave',
            isForCells: focusMove === 'partBefore',
          },
        });
        return whenFocusStays(() => {
          if (!moveCaretTo('charts', focusMove === 'nextPart' ? 1 : -1)) focusCaret();
        });
      }
      if (isPlacedViewAskInput(event.target)) return;
      if ((event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey)) && !isInPlacedViewAskBox(event.target)) {
        event.preventDefault();
        return askForPlacedViewMenu(placementId, null);
      }
      let keyAct = placedViewKeyAct(normalizedKeyEvent(event));
      let actHere = isInPlacedViewControls(event.target) && keyAct?.kind !== 'leave' ? null : keyAct;
      if (actHere === null && !isCommandHeld(event)) return;
      if (actHere !== null) {
        event.preventDefault();
        let pressAgainOnFocused = () => pressKeyOnFocused(event.nativeEvent);
        return store.isEventUnfinished() ? afterFocusLeavesTypedAhead(pressAgainOnFocused, pressAgainOnFocused) : actOnPlacedView(placementId, actHere);
      }
    }
    if (!isReplayed && typeAheadIntoEntry(event, onCellsKeyDown)) return;
    if (isKeyForLayer(event, null)) return;
    let isAltEnter = event.key === 'Enter' && event.altKey && !event.metaKey && (IS_APPLE_PLATFORM || !event.ctrlKey);
    let isCommandEnter = event.key === 'Enter' && isCommandHeld(event) && !event.altKey && !event.shiftKey;
    let { openUnderCell, viewOnlyBecause, hasCellsToFill } = store.getView();
    if ((isAltEnter || (isCommandEnter && !hasCellsToFill)) && doesPopupLetLineBreak(openUnderCell, isAltEnter) && viewOnlyBecause === null)
      giveEntryBoxOfItsOwn(store, entryFieldRefs);
    if (event.key === 'Enter' && isCommandHeld(event) && event.shiftKey && !event.altKey && openUnderCell === null && viewOnlyBecause === null)
      giveEntryBoxOfItsOwn(store, entryFieldRefs);
    if (fontMarkOfShortcut(normalizedKeyEvent(event)) !== undefined && viewOnlyBecause === null) giveEntryBoxToFormat(store, entryFieldRefs);
    if (listKindOfShortcut(normalizedKeyEvent(event)) !== undefined && viewOnlyBecause === null) giveEntryBoxOfItsOwn(store, entryFieldRefs);
    let latestView = store.getView();
    let isPlainTabFromCells =
      !isReplayed && placementId === null && isPlainTabWhileNavigating(event, latestView.mode, isNotComeToByTabRef.current);
    if (isPlainTabFromCells && HANDED_OVER_KEY_EVENTS.has(event.nativeEvent)) {
      event.preventDefault();
      return markComeToByTab();
    }
    if ((isPlainTabFromCells || (!isReplayed && latestView.isSteppedOutOfCells)) && tabIntoFormulaBar(event, 'cells')) return;
    if (isPlainTabFromCells) {
      ReactDOM.flushSync(
        () =>
          store.dispatch({
            kind: 'tabGoesOnFromCells',
          }),
      );
      return gridFocusRef.current?.focus({
        preventScroll: true,
      });
    }
    let isCtrlAltEnter =
      IS_APPLE_PLATFORM && event.ctrlKey && event.altKey && !event.metaKey && event.key === 'Enter' && latestView.mode.kind === 'editing';
    let keyEvent = {
      ...normalizedKeyEvent(event),
      ...(isCtrlAltEnter && {
        isAltHeld: true,
      }),
      ...caretInEntryPatch(latestView.mode, entryFieldRefs),
    };
    if (placementId === null && openLinkFromKey(event, keyEvent, latestView, linkOpener)) return;
    let { mode: latestMode, openUnderCell: latestOpenUnderCell, escapeInCells, notice: latestNotice } = latestView;
    if (
      isWalkthroughOn &&
      keyEvent.key === 'Escape' &&
      !isCommandHeld(event) &&
      !keyEvent.isAltHeld &&
      placementId === null &&
      latestMode.kind === 'navigating' &&
      latestOpenUnderCell === null &&
      latestView.isEscapeFreeForGuide &&
      !latestView.isEscapeForFix
    ) {
      event.preventDefault();
      return event.repeat ? undefined : walkthrough.shut();
    }
    if (
      isUndoKeyForCells(event.nativeEvent, latestView) &&
      placementId === null &&
      latestMode.kind === 'navigating' &&
      latestOpenUnderCell === null &&
      latestView.menu === null
    ) {
      event.preventDefault();
      return void focusFirstMatching(formulaRowRef.current, `[${ADDRESS_FIELD_ATTRIBUTE}]`);
    }
    let act = keyActOf(latestMode, keyEvent, latestOpenUnderCell, escapeInCells, latestView);
    if ((placementId !== null || isCommandInAtEnd || isInOffersAtSelection(event.target)) && act !== null && !isUndoOrFormulasToggle(act)) return;
    let isAltEnterInEntry = latestMode.kind === 'editing' && keyEvent.key === 'Enter' && keyEvent.isAltHeld;
    if (act === null && isAltEnterInEntry) return event.preventDefault();
    if (act === null || !mayKeyActHere(event, act, latestMode)) {
      if (isReplayed && latestMode.kind === 'editing')
        completeEditText(latestMode, (selection) => {
          let caretAfter = textCaretAfterKey(selection, keyEvent, isCommandPress(event.nativeEvent));
          if (caretAfter === null) pressKeyOnFocused(event.nativeEvent);
          return caretAfter;
        });
      let isModifierHeld = isCommandHeld(event) || (IS_APPLE_PLATFORM && event.ctrlKey);
      let isUnhandled =
        act === null || ((act.kind === 'formatCells' || act.kind === 'askForLinkForm') && isMacCtrlLetterWhileEditing(event, latestMode));
      if (
        isUnhandled &&
        latestMode.kind === 'editing' &&
        movesCaretInEntry({
          ...keyEvent,
          isModifierHeld,
        })
      )
        store.dispatch({
          kind: 'caretPlacedInEntry',
        });
      let isPageKey = /^Page(?:Up|Down)$/.test(keyEvent.key) && !isCommandHeld(event) && !event.altKey;
      let isOneLineEntry =
        latestMode.kind === 'editing' &&
        (latestMode.typingIn === 'formulaBar'
          ? formulaBarLines.lineCountWithCaret === 1
          : !latestMode.text.includes(`
`) && latestView.grid.editorLineCount === 1);
      let { caretInEntry } = keyEvent;
      let isCaretAtEnd = caretInEntry !== undefined && caretInEntry.start === caretInEntry.text.length;
      let isShiftPageDownAtEnd = keyEvent.key === 'PageDown' && keyEvent.isShiftHeld && isCaretAtEnd;
      if (isUnhandled && isPageKey && (isOneLineEntry || isShiftPageDownAtEnd)) event.preventDefault();
      return;
    }
    if (
      act.kind === 'startEditing' &&
      act.text !== null &&
      act.text !== ' ' &&
      !event.repeat &&
      event.target === activeEditorRef.current &&
      event.nativeEvent.isTrusted &&
      !isReplayed
    )
      return;
    event.preventDefault();
    if (latestNotice !== null && doesStepOutLeaveNotice(act, latestNotice, saveCard))
      return event.repeat
        ? undefined
        : store.dispatch({
            kind: 'noticeDismissed',
            notice: latestNotice,
          });
    let opensCell = act.kind === 'openCell' || (act.kind === 'startEditing' && act.text === null);
    let { isFormulaBarReadOnly, isPressOrEnterAComment } = store.getView();
    if (opensCell && isFormulaBarReadOnly && !isPressOrEnterAComment) return event.repeat ? undefined : focusTypingTarget('formulaBar');
    let todayPatch =
      act.kind === 'enterToday' || act.kind === 'enterCurrentTime' || act.kind === 'showSheetBeside'
        ? {
            today: todayDate(),
          }
        : null;
    let currentTimePatch =
      act.kind === 'enterCurrentTime'
        ? {
            currentTime: currentClockTime(),
          }
        : null;
    let newSheetPatch =
      act.kind === 'addSheet'
        ? {
            newSheetNameStem: defaultSheetName(),
          }
        : null;
    store.dispatch({
      kind: 'keyPressed',
      ...keyEvent,
      ...todayPatch,
      ...currentTimePatch,
      ...newSheetPatch,
    });
    if (act.kind === 'goOnOutOfGrid' && !event.repeat) whenFocusStays(() => void moveCaretTo('cells', act.by));
    if (act.kind === 'writeInEntry' && !event.repeat) entryBoxes(act);
    if (act.kind === 'askForLinkForm' && !event.repeat) askLinkForm();
    return;
  };
  let clicksSinceCaretMovedRef = React.useRef(false);
  let isChartMenuRef = React.useRef(false);
  let lastKeyDownRef = React.useRef<KeyboardEvent | null>(null);
  let didFocusLeaveByTabNow = (relatedTarget: EventTarget | null) =>
    didFocusLeaveByTab(relatedTarget, lastKeyDownRef.current, isPointerPressedLastRef.current);
  let hasTabOrF6BroughtFocusFrom = React.useCallback(
    (relatedTarget: EventTarget | null) =>
      didFocusLeaveByTab(relatedTarget, lastKeyDownRef.current, isPointerPressedLastRef.current) ||
      (lastKeyDownRef.current?.key === 'F6' && !isPointerPressedLastRef.current),
    [],
  );
  let wasFocusLostToNothingRef = React.useRef(false);
  let isFocusBackWithoutPress = (relatedTarget: EventTarget | null) =>
    (focusLeftRef.current !== null && relatedTarget === null) ||
    (wasFocusedWithoutPressRef.current && wasTabKeyDownRef.current && relatedTarget === null) ||
    (wasFocusLostToNothingRef.current && relatedTarget !== null && lastKeyDownRef.current === null);
  let hasKeyBroughtKeyboard = (relatedTarget: EventTarget | null) => {
    if (isFocusBackWithoutPress(relatedTarget)) {
      isPointerPressedLastRef.current = false;
      isBeforeAnyInputRef.current = false;
    }
    return !isPointerPressedLastRef.current;
  };
  let pressPointRef = React.useRef<GridPoint | null>(null);
  let speedAtLetGoRef = React.useRef({
    x: 0,
    y: 0,
  });
  let edgeStretchPressProps = {
    onPointerDownCapture: () => void edgeStretch.letGo(),
    onPointerUpCapture: ({ pointerType }: React.PointerEvent<Element>) => {
      if (pointerType === 'touch') speedAtLetGoRef.current = edgeStretch.letGo();
    },
    onPointerUp: ({ pointerType }: React.PointerEvent<Element>) => {
      if (pointerType !== 'touch') edgeStretch.letGo(true);
    },
    onPointerCancelCapture: () => void edgeStretch.letGo(),
    onLostPointerCaptureCapture: () => void edgeStretch.letGo(),
  };
  let scrollPastEdges = React.useCallback((delta: GridPoint) => overscrollOf(store.getView().grid.scroll, delta), [store]);
  let bumpAtStandstill = React.useCallback(
    (speed: GridPoint) => {
      let pastEdges = scrollPastEdges(speed);
      edgeStretch.bumpedAt({
        x: pastEdges.x === 0 ? 0 : speed.x,
        y: pastEdges.y === 0 ? 0 : speed.y,
      });
    },
    [edgeStretch, scrollPastEdges],
  );
  let fingerFling = useFingerFling({
    store,
    grid: cellsRef,
    gridZoom,
    isOnApple: IS_APPLE_PLATFORM,
    atStandstill: bumpAtStandstill,
  });
  let stopOnFingerDown = React.useCallback(() => fingerFling.stop(), [fingerFling]);
  let captureSwipe = React.useCallback((pointerId: number) => {
    try {
      cellsRef.current?.setPointerCapture(pointerId);
    } catch {}
  }, []);
  let pullByFinger = (delta: GridPoint) => {
    let zoomNow = gridZoom.now();
    let eased = edgeStretch.easedBy({
      x: delta.x * zoomNow,
      y: delta.y * zoomNow,
    });
    let wheelDelta = {
      x: eased.x / zoomNow,
      y: eased.y / zoomNow,
    };
    let pastEdges = scrollPastEdges(wheelDelta);
    edgeStretch.pulledBy(
      {
        x: pastEdges.x * zoomNow,
        y: pastEdges.y * zoomNow,
      },
      delta,
    );
    store.dispatch({
      kind: 'wheelTurned',
      deltaX: wheelDelta.x,
      deltaY: wheelDelta.y,
      isByFinger: true,
    });
  };
  let pinchZoom = usePinchZoom({
    store,
    grid: cellsRef,
    gridZoom,
  });
  let isClickToSwallowRef = React.useRef(false);
  let lastPointerRef = React.useRef({
    at: {
      x: 0,
      y: 0,
    },
    atMs: 0,
  });
  let pressPointerIdRef = React.useRef<number | null>(null);
  let [fingerPresses] = React.useState(createFingerPressTracker);
  let [chartTaps] = React.useState(createChartTapTracker);
  let [fingerTapCaret] = React.useState(createFingerTapCaret);
  let dragStartMsRef = React.useRef<number | null>(null);
  let hasPointerMovedRef = React.useRef(false);
  let askLinkCardAtPointer = React.useCallback<LinkCardAskedAtPointer>(
    (cell, event) => {
      let cells = cellsRef.current;
      if (cells === null) return;
      let zoomNow = gridZoom.now();
      let link = cellTextUnderPointer(cell, cells, zoomNow, store.getView().grid.scroll, event);
      if (link !== null)
        store.dispatch({
          kind: 'linkCardAsked',
          at: pointInZoomedElement(cells, zoomNow, event),
          link,
        });
    },
    [store, gridZoom],
  );
  let linkPress = useLinkPressHandler(openLink, linkCardSeen, askLinkCardAtPointer);
  let lineBoxPresses = React.useMemo(
    () =>
      createLineBoxPresses(
        (paragraph) =>
          store.dispatch({
            kind: 'boxOfLinePressedInCell',
            paragraph,
          }),
      ),
    [store],
  );
  let opensNoLink = React.useCallback(() => {
    let { mode: latestMode, isCommentModeOn } = store.getView();
    return latestMode.kind === 'editing' || isCommentModeOn;
  }, [store]);
  useLinkPressCursor({
    gridRef: cellsRef,
    card: linkCardSeen,
    opensNone: opensNoLink,
  });
  let [isPointerHeldInCells, setIsPointerHeldInCells] = React.useState(false);
  let heldPointerIdRef = React.useRef<number | null>(null);
  let isPointerKeptRef = React.useRef(true);
  let mayEndDoubleClickRef = React.useRef(false);
  let isPressForMenuRef = React.useRef(false);

  let wasPressOnOfferRef = React.useRef(false);
  let isMouseDownHandledRef = React.useRef(false);

  let tapsRef = React.useRef(NO_TAPS);
  let actsCountRef = React.useRef(0);
  let actsAtLastPressRef = React.useRef({
    act: 0,
    timesFocusLeft: 0,
  });
  let updateTaps = (update: (taps: Taps) => Taps) => {
    let apply = () => {
      tapsRef.current = update(tapsRef.current);
    };
    if (store.mayAnEntryOpenOrEnd()) store.onceEventsAreFinished(apply);
    else apply();
  };
  let isGridHeld = () => {
    let {
      edgeHeldOf,
      isFillHandleHeld,
      isFingerSelecting,
      areCellsHeld,
      freezeBarHeld,
      placedViewHeldBy,
    } = store.getView().grid;
    return edgeHeldOf !== null || isFillHandleHeld || isFingerSelecting || areCellsHeld || freezeBarHeld !== null || placedViewHeldBy !== null;
  };
  let isOtherPointerWhileHeld = ({ pointerId }: Pick<PointerEvent, 'pointerId'>) => isGridHeld() && pointerId !== heldPointerIdRef.current;
  let firstFingerIdRef = React.useRef<number | null>(null);
  let secondFingerIdRef = React.useRef<number | null>(null);
  let isSecondFinger = ({ pointerType, pointerId }: Pick<PointerEvent, 'pointerType' | 'pointerId'>) =>
    pointerType === 'touch' && firstFingerIdRef.current !== null && pointerId !== firstFingerIdRef.current;
  let beginPinch = (element: Element, finger: Finger, atMs: number) => {
    if (finger.pointerId === secondFingerIdRef.current) secondFingerIdRef.current = null;
    try {
      element.setPointerCapture(finger.pointerId);
    } catch {
      return pinchZoom.forget();
    }
    firstFingerIdRef.current = finger.pointerId;
    pinchZoom.firstCameDown(finger);
    pressPointRef.current = pointInZoomedElement(element, gridZoom.now(), finger);
    hasPointerMovedRef.current = true;
    fingerFling.stop();
    fingerFling.fingerMovedTo(finger, atMs);
  };
  let tapHoldTimerRef = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  let pressTargetRef = React.useRef<Element | null>(null);
  let returnFocusAfterPressMenu = () =>
    store.onceEventsAreFinished(() => {
      if (store.getView().menu === null) return;
      tapsRef.current = NO_TAPS;
      if (pressTargetRef.current !== null) armCellMenuTouchGuard(pressTargetRef.current);
      pressPointRef.current = null;
    });
  let [isFilterCleared, setIsFilterCleared] = React.useState(false);
  let dispatchToOwnFilterList = React.useCallback(
    (event: PageEvent) => {
      let hadOwnFilterBar = store.getView().ownFilterBar !== null;
      store.dispatch(event);
      store.lookOnceEventsAreFinished(() => setIsFilterCleared(hadOwnFilterBar && store.getView().ownFilterBar === null));
    },
    [store],
  );

  let dispatchPointerEvent = (event: PageEvent) =>
    store.getView().ownFilterList === null ? store.dispatch(event) : dispatchToOwnFilterList(event);
  let startTapHoldMenu = (at: GridPoint, isOnBoxOfEntry: boolean) => {
    if (!IS_IOS_BROWSER) return;
    tapHoldTimerRef.current = setTimeout(() => {
      if (!isTapOnGrid(at, store.getView().grid)) return;
      dispatchPointerEvent({
        kind: 'menuAsked',
        at,
        ...(isOnBoxOfEntry && {
          isOnBoxOfEntry,
        }),
      });
      whenFocusStays(refocusTypingTarget, 'dispatchesNothing');
      returnFocusAfterPressMenu();
    }, TAP_HOLD_LIMIT_MS);
  };
  React.useEffect(() => () => clearTimeout(tapHoldTimerRef.current), [tapHoldTimerRef]);
  let isFillHandleJustTouched = () => {
    let dragStartMs = dragStartMsRef.current;
    return (
      store.getView().grid.isFillHandleOnlyTouched && dragStartMs !== null && dragStartMs - lastPointerRef.current.atMs < DRAG_AFTER_PRESS_MS
    );
  };
  let isCellEditorTarget = (target: EventTarget | null) => entryEditorOf(target) === activeEditorRef.current;
  let isPressInEntryBox = ({ target }: Pick<Event, 'target'>) =>
    isCellEditorTarget(target) && store.getView().mode.kind === 'editing' && store.mayAnEntryOpenOrEnd();
  let isRefocusingAfterPressRef = React.useRef(false);
  let refocusAfterPress = (when: 'atPress' | 'atLift', placementId: string | null) => {
    if (store.isEventUnfinished() && !isFocusInCells()) {
      if (when === 'atLift')
        ReactDOM.flushSync(() => {
          return;
        });
      getCaretElement(placementId)?.focus({
        preventScroll: true,
      });
    }
    whenFocusStays(() => {
      isRefocusingAfterPressRef.current = true;
      try {
        if (when === 'atLift' || cellsRef.current?.contains(getActiveElement()) !== true)
          ReactDOM.flushSync(() => {
            return;
          });
        let { calendar, mode: modeNow } = store.getView();
        let isCalendarOverCells = calendar !== null && modeNow.kind !== 'editing';
        if (when === 'atPress' || !isCalendarOverCells) refocusTypingTarget();
      } finally {
        isRefocusingAfterPressRef.current = false;
      }
    }, 'dispatchesNothing');
  };
  let pointInPlacedView = (
    { currentTarget, clientX, clientY }: Pick<React.MouseEvent<Element>, 'currentTarget' | 'clientX' | 'clientY'>,
    placementId: string,
  ) => {
    let placedRect = getPlacedViewRect(currentTarget.ownerDocument, placementId);
    return placedRect === null
      ? null
      : {
          x: (clientX - placedRect.left) / zoom,
          y: (clientY - placedRect.top) / zoom,
        };
  };
  let onGridPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {

    if (event.pointerType === 'touch' && event.isPrimary) {
      firstFingerIdRef.current = null;
      secondFingerIdRef.current = null;
      pinchZoom.forget();
      if (isPressForMenuRef.current && isGridHeld())
        store.dispatch({
          kind: 'pointerCanceled',
        });
    }
    let onlyFinger = firstFingerIdRef.current === null ? pinchZoom.onlyFingerDown() : null;
    if (event.pointerType === 'touch' && onlyFinger !== null) beginPinch(event.currentTarget, onlyFinger, event.timeStamp);
    clearTimeout(tapHoldTimerRef.current);
    tapHoldEndRef.current = null;
    let isFlingStopped = !isSecondFinger(event) && fingerFling.stop() && event.pointerType === 'touch';
    isClickToSwallowRef.current = isFlingStopped;
    if (!isSecondFinger(event) && event.button === 0) edgeStretch.heldAgain();
    wasColumnCountCardOpenRef.current = isColumnCountCardOpen;
    isShiftHeldRef.current = event.shiftKey;
    isSpaceHeldRef.current = false;
    if (event.pointerType === 'mouse') linkCardHover.isPressed();
    let isOnCommentCorner = commentCornerKeyAtTarget(event) !== null;
    let isPlainMousePress =
      event.pointerType === 'mouse' && event.button === 0 && !(event.ctrlKey || event.shiftKey || event.metaKey || event.altKey);
    let isOnControl =
      tableKeyOfHandleAt(event.target) !== undefined ||
      isInPlacedViewControls(event.target) ||
      isAtEndOfSheetInput(event.target) ||
      isOnWordsOfferedButton(event.target) ||
      isInExpandedEntry(event.target) ||
      isInAtEndOfSheet(event.target) ||
      isInOffersAtSelection(event.target);
    putAwayCommentsRef.current = null;
    if (isPlainMousePress && !isOnCommentCorner && !isOnControl)
      mouseAroundComments.isPressedOnCells({
        x: event.clientX,
        y: event.clientY,
      });
    else if (event.button !== 0 || event.ctrlKey || !isOnCommentCorner) putAwayCommentsRef.current = mouseAroundComments.putAway();
    setIsLinkCardPressedAway(event.pointerType === 'mouse');
    pressPointerIdRef.current = null;
    mayEndDoubleClickRef.current = false;
    chartTaps.forget();
    fingerTapCaret.forget();
    setPlacedViewTap(null);
    let actsNow = {
      act: actsCountRef.current,
      timesFocusLeft: focusTrackerRef.current?.timesFocusLeft() ?? 0,
    };
    let { act: actBefore, timesFocusLeft: timesFocusLeftBefore } = actsAtLastPressRef.current;
    let hasPersonActedSinceLast = actsNow.act !== actBefore + 1 || actsNow.timesFocusLeft !== timesFocusLeftBefore;
    actsAtLastPressRef.current = actsNow;
    let tapsBefore = NO_TAPS;
    updateTaps((taps) => ((tapsBefore = taps), tapsAfterPress(taps, null)));
    let placedViewPress = placedViewPressRef.current;
    placedViewPressRef.current = null;
    let placementOfCardOrTools = isInPlacedViewCardOrTools(event.target) ? placementIdOfElement(event.target) : null;
    if (event.button === 0 && placementOfCardOrTools !== null && placementOfCardOrTools !== getSelectedPlacementId()) {
      let select: PlacedViewAct = {
        kind: 'select',
        isByKey: false,
      };
      store.dispatch({
        kind: 'placedViewActedOn',
        placementId: placementOfCardOrTools,
        act: select,
      });
      refocusAfterPress('atPress', placementOfCardOrTools);
    }
    if (isInPlacedViewControls(event.target) || isAtEndOfSheetInput(event.target)) return;
    if (isOnWordsOfferedButton(event.target) || isInExpandedEntry(event.target)) return;
    let placementId = placementIdOfElement(event.target);
    let selectedPlacementIdNow = getSelectedPlacementId();
    let isOnSelectedPlacement = placementId !== null && placementId === selectedPlacementIdNow;
    let isPlacementCaretElsewhere =
      !event.currentTarget.ownerDocument.hasFocus() || placementIdOfElement(getActiveElement()) !== selectedPlacementIdNow;
    if (selectedPlacementIdNow !== null && !isOnSelectedPlacement && isPlacementCaretElsewhere)
      store.dispatch({
        kind: 'placedViewActedOn',
        placementId: selectedPlacementIdNow,
        act: {
          kind: 'leave',
          isForCells: false,
        },
      });
    let isInEntryBox = isPressInEntryBox(event);
    let isInCellEditor = isCellEditorTarget(event.target) && store.getView().mode.kind === 'editing' && !isInEntryBox;
    let isMiddleButton = event.button === 1;
    let isPrimaryButton = event.button === 0 && !isContextMenuClick(event);
    isMouseDownHandledRef.current = false;
    if (isInCellEditor)
      store.dispatch({
        kind: 'caretPlacedInEntry',
      });
    let isPrimaryFinger = event.pointerType === 'touch' && event.isPrimary && !isFlingStopped;
    if (isInCellEditor && isPrimaryFinger && activeEditorRef.current !== null)
      fingerTapCaret.fingerCameDownIn(activeEditorRef.current, event.pointerId, {
        x: event.clientX,
        y: event.clientY,
      });
    if (isInCellEditor && isPrimaryButton && event.pointerType !== 'touch' && activeEditorRef.current !== null)
      forgetCaretPlacement(activeEditorRef.current, store.getView().mode);
    if (!(isMiddleButton || isPrimaryButton) || isInCellEditor) return;
    if (store.getView().recordsOfTable !== null) return;
    if (!isInEntryBox && event.pointerType === 'touch') isMouseDownHandledRef.current = true;
    else if (!isInEntryBox) event.preventDefault();

    let { isTapYetToBeTold, isFingerSelecting } = store.getView().grid;
    if (isSecondFinger(event) && (!isGridHeld() || isTapYetToBeTold)) {
      store.dispatch({
        kind: 'pointerCanceled',
      });
      if (isFingerSelecting) pressPointRef.current = dragHoldTracker.lastAt() ?? lastPointerRef.current.at;
    }
    if (isSecondFinger(event)) {
      secondFingerIdRef.current = event.pointerId;
      let canPinch = pressPointRef.current !== null && !isGridHeld();
      if (pinchZoom.secondCameDown(event, canPinch)) {
        event.currentTarget.setPointerCapture(event.pointerId);
        hasPointerMovedRef.current = true;
        fingerFling.stop();
      }
    }
    if (isOtherPointerWhileHeld(event) || isSecondFinger(event)) return;
    if (isGridHeld())
      store.dispatch({
        kind: 'pointerCanceled',
      });
    let isEditing = store.getView().mode.kind === 'editing';
    let linkPressResult = isFlingStopped ? 'isForCells' : linkPress.pressed(event, isEditing);
    let { doesCommentModePickCells, viewOnlyBecause } = store.getView();
    let isLineBoxPress = lineBoxPresses.pressed(event, isEditing || isFlingStopped || doesCommentModePickCells || viewOnlyBecause !== null);
    let showsLinkCard = linkPressResult === 'showsCardFirst' && store.getView().canLinkCardCome && !isAnyLayerHeldBack;
    let linkAmongText = event.target instanceof Element ? event.target.closest(`[${LINK_AMONG_TEXT_ATTR}]`) : null;
    if (showsLinkCard && linkAmongText !== null) askLinkCardAtPointer(linkAmongText, event);
    else if (showsLinkCard)
      store.dispatch({
        kind: 'linkCardAsked',
        at: pointInGrid(event),
      });
    let isLinkPress = linkPressResult === 'opensLink' || showsLinkCard;
    let isOnSheetEndOrOffers = isInAtEndOfSheet(event.target) || isInOffersAtSelection(event.target);
    clicksSinceCaretMovedRef.current = isLinkPress || isOnSheetEndOrOffers || isLineBoxPress;
    if (isLinkPress) hasPointerMovedRef.current = false;
    if ((isOnSheetEndOrOffers || isLinkPress || commentCornerKeyAtTarget(event) !== null) && !isMiddleButton && !isFlingStopped) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    if (event.pointerType === 'touch') {
      firstFingerIdRef.current = event.pointerId;
      pinchZoom.firstCameDown(event);
      fingerFling.fingerMovedTo(event, event.timeStamp);
    }
    if (isMiddleButton || isFlingStopped) {
      pressPointRef.current = pointInGrid(event);
      hasPointerMovedRef.current = isFlingStopped;
      return setIsPointerHeldInCells(isMiddleButton);
    }
    let isByFinger = event.pointerType === 'touch';
    let isByAssistiveTool = isRedirectedGridTapEvent(event.nativeEvent);
    mayEndDoubleClickRef.current =
      !isByFinger && !isPressForMenuRef.current && isSoonAfterCellTap(event.timeStamp - lastPointerRef.current.atMs);
    isPressForMenuRef.current = isByFinger;

    let at = pointInGrid(event);
    let { pointerId, timeStamp } = event;
    pressPointRef.current = isByFinger ? at : null;
    dragHoldTracker.forget();
    lastPointerRef.current = {
      at,
      atMs: timeStamp,
    };
    isPointerKeptRef.current = false;
    dragStartMsRef.current = null;
    hasPointerMovedRef.current = false;
    pressPointerIdRef.current = pointerId;
    let [pressedElement] = event.nativeEvent.composedPath();
    pressTargetRef.current = isByFinger && pressedElement instanceof Element ? pressedElement : null;
    if (isByFinger && placementId === null) startTapHoldMenu(at, isInEntryBox);
    let isPhoneFingerOnPlacement = isByFinger && placedViewPress === null && isOnPhone();
    placedViewPressedRef.current = isByFinger && (!isOnSelectedPlacement || isPhoneFingerOnPlacement) ? placementId : null;
    placedViewPointerRef.current =
      isByFinger && placementId !== null
        ? {
            pointerId,
            placementId,
          }
        : null;
    let pointInPlacement = placementId === null ? null : pointInPlacedView(event, placementId);
    chartTaps.cameDown(
      event,
      placementId !== null && pointInPlacement !== null && placedViewPress === null && !isEditing
        ? {
            placementId,
            at: pointInPlacement,
          }
        : null,
      store.getView().grid.placedViews,
    );
    let gripOfColumn = cellOfGripPressed(event.target, store.getView().grid);
    if (event.pointerType === 'mouse') errorCardHover.mouseIsPressed();
    let tableHandleKey = tableKeyOfHandleAt(event.target);
    wasPressOnOfferRef.current = tableHandleKey !== undefined;
    if (event.pointerType === 'mouse') tableHandleCall.pointerMovedTo(event, true);
    if (placementId === null)
      dispatchPointerEvent({
        kind: 'pointerPressed',
        ...at,
        isShiftHeld: event.shiftKey,
        isModifierHeld: event.metaKey || event.ctrlKey,
        isByFinger,
        ...(event.pointerType === 'mouse' && {
          isByMouse: true,
        }),
        ...(mayEndDoubleClickRef.current && {
          mayEndDoubleClick: true,
        }),
        ...(isInEntryBox && {
          isOnBoxOfEntry: isInEntryBox,
        }),
        ...(tableHandleKey !== undefined && {
          onHandleOfTable: tableHandleKey,
        }),
        ...(gripOfColumn !== undefined && {
          onGripOfColumn: gripOfColumn,
        }),
        ...caretInEntryPatch(store.getView().mode, entryFieldRefs),
      });
    let takeHoldOfPlacement = (heldPlacementId: string) => {
      loseFocus(false);
      store.dispatch({
        kind: 'placedViewActedOn',
        placementId: heldPlacementId,
        act: {
          kind: 'takeHold',
          at,
          sides: placedViewPress,
          isByFinger,
        },
      });
    };
    if (placementId !== null && placedViewPressedRef.current === null) takeHoldOfPlacement(placementId);
    if (!isByFinger || placementId === null) placedViewLiftRef.current = null;
    if (placementId !== null && isPhoneFingerOnPlacement && !isViewOnly) {
      let ownerDocument = event.currentTarget.ownerDocument;
      let { clientX, clientY } = event;
      let holdPlacement = () => {
        tapHoldEndRef.current = null;
        if (
          !(
            placedViewPressedRef.current === placementId &&
            dragStartMsRef.current === null &&
            pinchZoom.onlyFingerDown()?.pointerId === pointerId &&
            placementIdOfElement(ownerDocument.elementFromPoint(clientX, clientY)) === placementId
          )
        )
          return;
        chartTaps.forget();
        takeHoldOfPlacement(placementId);
        store.onceEventsAreFinished(() => {
          let isSamePress = lastPointerRef.current.atMs === timeStamp && placedViewPointerRef.current?.pointerId === pointerId;
          let isHeld = store
            .getView()
            .grid.placedViews.some((placed) => placed.placementId === placementId && placed.isHeld);
          if (!isSamePress && isHeld)
            store.dispatch({
              kind: 'pointerCanceled',
            });
          if (!isSamePress || !isHeld) return;
          placedViewPressedRef.current = null;
          pressPointRef.current = null;
          heldPointerIdRef.current = pointerId;
          findPlacedViewCaret(ownerDocument, placementId)?.focus({
            preventScroll: true,
          });
        });
      };
      tapHoldEndRef.current = holdPlacement;
      if (IS_IOS_BROWSER)
        tapHoldTimerRef.current = setTimeout(() => {
          if (tapHoldEndRef.current === holdPlacement) holdPlacement();
        }, TAP_HOLD_LIMIT_MS);
    }
    if (isInEntryBox)
      store.onceEventsAreFinished(() => {
        if (store.getView().mode.kind === 'editing') moveEntryToUnlessThere('cell');
      });
    store.onceEventsAreFinished(() => {
      let isFingerDragSelecting =
        lastPointerRef.current.atMs === timeStamp && hasPointerMovedRef.current && store.getView().grid.isFingerSelecting;
      if (isFillHandleJustTouched() || isFingerDragSelecting)
        store.dispatch({
          kind: 'pointerCanceled',
        });
      let isHeld = isGridHeld();
      if (isHeld) heldPointerIdRef.current = pointerId;
      if (isHeld) pressPointRef.current = null;
      let tap = tapOnGrid(at, store.getView().grid);
      if (isByFinger && tap !== null && placementId === null)
        tapsRef.current = tapsAfterPress(tapsBefore, {
          pointerId,
          atMs: timeStamp,
          at,
          on: tap.on,
          hasPersonActedSinceLast,
          isByAssistiveTool,
        });
    });
    let isOnChart = placementId !== null;
    if (
      !fingerPresses.notePress({
        pointerId,
        isByFinger,
        isOnChart,
        hadCaret: getActiveElement(),
      })
    )
      return;
    refocusAfterPress('atPress', placedViewPressedRef.current === null ? placementId : null);
  };
  let onGridMouseDown = (event: React.MouseEvent<HTMLDivElement>) => {
    let isHandled = isMouseDownHandledRef.current;
    isMouseDownHandledRef.current = false;
    if (isPickerField(event.target)) return;
    let isEditing = store.getView().mode.kind === 'editing';
    let gridOrEditor = getGridOrEditorElement();
    let keepsFocus = isEditing
      ? !isCellEditorTarget(event.target)
      : gridOrEditor !== null && gridOrEditor === gridOrEditor.ownerDocument.activeElement;
    let isOnPlacement = placementIdOfElement(event.target) !== null;
    let isOnSheetEndOrOffers = isInAtEndOfSheet(event.target) || isInOffersAtSelection(event.target) || isInExpandedEntry(event.target);
    if (isHandled || keepsFocus || isOnPlacement || isOnSheetEndOrOffers) event.preventDefault();
  };
  let askLinesAtEnd = (what: 'rows' | 'columns', count: number) => {
    let { rowCount, columnCount } = store.getView().grid;
    let countSeen = what === 'rows' ? rowCount : columnCount;
    if (isAtEndOfSheetInput(getActiveElement())) {
      if (what === 'rows') noteCaretAtEnd();
      setCaretAtEnd(null);
      focusTypingTarget('grid');
      forgetComeToByTab();
    }
    store.dispatch({
      kind: 'linesAtEndAsked',
      what,
      count,
      countSeen,
    });
  };
  let caretAtEndRef = React.useRef<CaretAtEnd | null>(null);
  let setCaretAtEnd = (at: CaretAtEnd | null, nextFocus: Element | null = null) => {
    if (at === caretAtEndRef.current || (at === null && isColumnCountCardOpen)) return;
    let isLeaving = at === null && caretAtEndRef.current !== null;
    caretAtEndRef.current = at;
    store.dispatch({
      kind: 'caretAtEndChanged',
      at,
    });
    if (
      isLeaving &&
      nextFocus !== null &&
      !isPointerPressedLastRef.current &&
      (nextFocus === cellEditorRef.current || nextFocus === gridFocusRef.current)
    )
      store.dispatch({
        kind: 'endOfSheetLeftByKey',
      });
    if (at !== null) loseFocus(false);
  };
  let syncCaretAtEndWithCard = React.useEffectEvent((isCardOpen: boolean) => {
    if (isCardOpen) setCaretAtEnd('columns');
    else if (!isInAtEndOfSheet(getActiveElement())) setCaretAtEnd(null);
  });
  React.useEffect(() => syncCaretAtEndWithCard(isColumnCountCardOpen), [isColumnCountCardOpen]);
  let askColumnCountCard = (isByKey: boolean) => setIsColumnCountCardOpen(isByKey || !wasColumnCountCardOpenRef.current);
  let getAddColumnsButton = () => cellsRef.current?.querySelector<HTMLElement>(`#${ADD_MORE_COLUMNS_BUTTON_ID}`) ?? null;
  let onGridContextMenu = (event: React.MouseEvent<HTMLDivElement>) => {
    let isOnBoxOfEntry = isPressInEntryBox(event);
    let isEditing = store.getView().mode.kind === 'editing';
    if (isCellEditorTarget(event.target) && isEditing && !isOnBoxOfEntry) return;
    if (isPickerField(event.target)) return;
    event.preventDefault();
    clearTimeout(tapHoldTimerRef.current);
    let placementId = placementIdOfElement(event.target);
    if (placementId !== null && isTouchOrPenPointer(event)) return tapHoldEndRef.current?.();
    if (placementId !== null && isInPlacedViewAskBox(event.target)) return;
    if (placementId !== null) return askForPlacedViewMenu(placementId, opensMenuAtPointer(event) ? pointInGrid(event) : null);
    if (isInAtEndOfSheet(event.target) || isInOffersAtSelection(event.target)) return;
    if (isOnWordsOfferedButton(event.target) || isInExpandedEntry(event.target)) return;
    let handleOfTable = tableKeyOfHandleAt(event.target);
    if (handleOfTable !== undefined && !isAtTableHandleOverRowNumber(event.target)) {
      if (isGridHeld() || isTouchOrPenPointer(event)) return;
      errorCardHover.mouseIsPressed();
      dispatchPointerEvent({
        kind: 'pointerPressed',
        ...pointInGrid(event),
        isShiftHeld: false,
        isModifierHeld: false,
        isByFinger: false,
        isByMouse: true,
        onHandleOfTable: handleOfTable,
      });
      store.dispatch({
        kind: 'pointerReleased',
      });
      return whenFocusStays(refocusTypingTarget, 'dispatchesNothing');
    }
    let { grid: latestGrid } = store.getView();
    let isFillHandleTap = latestGrid.isFillHandleOnlyTouched && tapOnGrid(lastPointerRef.current.at, latestGrid) !== null;
    if (isGridHeld() && !isFillHandleTap && !latestGrid.isTapYetToBeTold && !isContextMenuClick(event)) return;
    let isByMouse = isContextMenuClick(event) && !isTouchOrPenPointer(event);
    if (isByMouse) errorCardHover.mouseIsPressed();
    dispatchPointerEvent({
      kind: 'menuAsked',
      at: opensMenuAtPointer(event) ? pointInGrid(event) : null,
      ...(isByMouse && {
        isByMouse,
      }),
      ...(isOnBoxOfEntry && {
        isOnBoxOfEntry,
      }),
    });
    whenFocusStays(refocusTypingTarget, 'dispatchesNothing');
    if (isPressForMenuRef.current && pressPointerIdRef.current !== null) returnFocusAfterPressMenu();
  };
  let onGridPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    nameFlagsAtPointer.pointerMovedTo(event.pointerType === 'touch' ? null : event);
    filterButtonPointedAt.pointerMovedTo(event.pointerType === 'touch' ? null : event);
    tableHandleCall.pointerMovedTo(event.pointerType === 'touch' ? null : event);
    columnHeadingsCall.pointerMovedTo(event.pointerType === 'touch' ? null : event);
    let pinch = event.pointerType === 'touch' ? pinchZoom.fingerMovedTo(event) : 'isOfNoPinch';
    if (pinch === 'isOfPinch') return;
    if (
      (event.pointerType === 'touch' &&
        firstFingerIdRef.current === null &&
        (event.pointerId === secondFingerIdRef.current ||
          event.pointerId === pinchZoom.onlyFingerDown()?.pointerId ||
          event.currentTarget.hasPointerCapture(event.pointerId))) ||
      pinch === 'isFirstAfterPinch'
    )
      return beginPinch(event.currentTarget, event, event.timeStamp);
    if (isSecondFinger(event)) return;
    let commentLayer: string | null = null;
    if (event.pointerType === 'mouse') {
      mousePointOverCellsRef.current = {
        clientX: event.clientX,
        clientY: event.clientY,
      };
      commentLayer = markCommentLayersUnderMouse(
        {
          grid: view.grid,
          gridElement: event.currentTarget,
          zoom,
        },
        mousePointOverCellsRef.current,
      );
    }
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) {
      if (event.pointerType !== 'mouse') return;
      if (view.fixesOnCells?.stage === 'waiting') {
        let fixCell = fixWaitingUnderPointer(event);
        let fixAt = fixCell === null ? null : pointInZoomedElement(event.currentTarget, zoom, pointClampedToRight(fixCell, event));
        fixPointer.isOver(fixCell, fixAt);
      }
      let errorCell = errorCellUnderMouse(event);
      let isErrorCardTold = errorCardHover.tell(
        errorCell === null
          ? null
          : {
              cell: errorCell,
              at: pointInGrid(event),
            },
        {
          x: event.clientX,
          y: event.clientY,
        },
      );
      let linkElement = isErrorCardTold ? null : linkUnderMouse(event);
      linkCardHover.isOver(linkElement === null ? null : cellPointOf(linkElement, event));
      let isOverCardTarget = errorCell !== null || isErrorCardTold || linkElement !== null;
      let isOverPlacedView = event.target instanceof Element && event.target.closest('.sheet-placed-view') !== null;
      mouseAroundComments.isOver(isOverCardTarget || isOverPlacedView || isAnyLayerHeldBack ? null : commentLayer, {
        x: event.clientX,
        y: event.clientY,
      });
      return;
    }
    if (event.pointerType === 'mouse')
      mouseAroundComments.isDraggedTo({
        x: event.clientX,
        y: event.clientY,
      });
    if (isOtherPointerWhileHeld(event)) return;
    if ((event.buttons & -2) !== 0) chartTaps.forget();
    let at = pointInGrid(event);
    let lastPointer = lastPointerRef.current;
    if (dragStartMsRef.current === null) {
      let nativeEvent = event.nativeEvent;
      let match = ('getCoalescedEvents' in nativeEvent ? [...nativeEvent.getCoalescedEvents(), nativeEvent] : [nativeEvent]).find(
        ({ clientX, clientY }) =>
          Math.hypot(
            at.x + unzoomLength(clientX - event.clientX, zoom) - lastPointer.at.x,
            at.y + unzoomLength(clientY - event.clientY, zoom) - lastPointer.at.y,
          ) >= dragStartDistance,
      );
      dragStartMsRef.current = match?.timeStamp ?? null;
    }
    if (isFillHandleJustTouched()) {
      store.dispatch({
        kind: 'pointerCanceled',
      });
      pressPointRef.current = lastPointer.at;
    }
    let pressPoint = pressPointRef.current;
    let buttonsNeeded = pressPoint === null ? 1 : 4;
    let isWrongButton = event.buttons !== 0 && (event.buttons & buttonsNeeded) === 0;
    let isLostRelease = event.buttons === 0 && isGridHeld();
    let isByFingerOrPen = event.pointerType === 'touch' || event.pointerType === 'pen';
    if ((isWrongButton || isLostRelease) && !isByFingerOrPen) return event.currentTarget.releasePointerCapture(event.pointerId);
    if (pressPoint === null)
      return dragHoldTracker.movedTo(at, {
        pressedAt: lastPointer.at,
        isButtonDown: event.buttons !== 0,
        isByFinger: event.pointerType === 'touch',
      });
    if (event.pointerType === 'touch') fingerFling.fingerMovedTo(event, event.timeStamp);
    if (event.pointerType === 'touch' && !hasPointerMovedRef.current && Math.hypot(pressPoint.x - at.x, pressPoint.y - at.y) < dragStartDistance)
      return;
    hasPointerMovedRef.current = true;
    pressPointRef.current = at;
    if (event.pointerType === 'touch') {
      let zoomNow = gridZoom.now();
      barsPulledByFinger.swipedBy({
        x: (pressPoint.x - at.x) * zoomNow,
        y: (pressPoint.y - at.y) * zoomNow,
      });
      return pullByFinger({
        x: pressPoint.x - at.x,
        y: pressPoint.y - at.y,
      });
    }
    return store.dispatch({
      kind: 'wheelTurned',
      deltaX: pressPoint.x - at.x,
      deltaY: pressPoint.y - at.y,
      ...(isByFingerOrPen
        ? {
            isByFinger: true,
          }
        : {}),
    });
  };
  let shutDropdownLeftOpenByPress = () => {
    if (mayEndDoubleClickRef.current && store.getView().dropdownList !== null)
      store.dispatch({
        kind: 'dropdownShut',
        ifLeftOpenByPress: true,
      });
  };
  let onGridPointerCancel = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.pointerType === 'mouse') mouseAroundComments.isPressLost();
    pinchZoom.fingerLifted(event.pointerId);
    if (event.pointerId === secondFingerIdRef.current) secondFingerIdRef.current = null;
    if (isSecondFinger(event)) return;
    clearTimeout(tapHoldTimerRef.current);
    tapHoldEndRef.current = null;
    fingerFling.stop();
    updateTaps(() => NO_TAPS);
    placedViewPressedRef.current = null;
    placedViewPointerRef.current = null;
    chartTaps.forget();
    if (!isOtherPointerWhileHeld(event))
      store.dispatch({
        kind: 'pointerCanceled',
      });
    shutDropdownLeftOpenByPress();
  };
  let fitPlacedViewInSight = (placementId: string, isForced: boolean) => {
    let {
      placedViews,
      clearBodyHeight: heightOfClearBody,
      endOfFrozenRows,
      endOfFrozenColumns,
    } = store.getView().grid;
    let placed = placedViews.find((view) => view.placementId === placementId);
    if (placed === undefined || cellsRef.current === null) return;
    let zoomNow = gridZoom.now();
    let fitZoom = zoomToFit(
      {
        width: (endOfFrozenColumns?.at ?? 0) + placed.box.width,
        height: (endOfFrozenRows?.at ?? 0) + placed.box.height,
      },
      {
        width: cellsRef.current.clientWidth - sideCardOverlapRef.current,
        height: (COLUMN_HEADER_HEIGHT + heightOfClearBody) * zoomNow,
      },
    );
    let fitting = zoomForFitting(placementId, fitZoom, zoomNow, fitZoomRef.current);
    if (isForced || fitting.fit !== null) {
      gridZoom.set(fitting.zoom);
      fitZoomRef.current = fitting.fit === null ? null : withFitZoom(fitting.fit, gridZoom.now());
    }
    store.dispatch({
      kind: 'placedViewActedOn',
      placementId,
      act: {
        kind: 'select',
        isByKey: true,
      },
    });
  };
  let onPressedTwice = (at: GridPoint, isByFinger: boolean, isUnhurried = false) => {
    if (clicksSinceCaretMovedRef.current) return;
    let noticeBefore = store.getView().notice;
    store.dispatch({
      kind: 'pointerPressedTwice',
      ...(isUnhurried && {
        isUnhurried,
      }),
      ...at,
      isByFinger,
    });
    if (!isByFinger || !isNarrowPhone) return;
    store.onceEventsAreFinished(() => {
      let { notice: latestNotice, linkExplained, grid: latestGrid } = store.getView();
      let isEditRefused = latestNotice !== noticeBefore && latestNotice?.kind === 'editRefused';
      let isOnActiveCell = gridSpotAt(at, latestGrid) === latestGrid.activeCellElementId;
      if (isEditRefused && isOnActiveCell && linkExplained === null && formulaBarLines.opensAsCard)
        setTimeout(
          () =>
            formulaBarRef.current?.focus({
              preventScroll: true,
            }),
        );
    });
  };
  let placeCaretAtPressInLeftCell = ({ clientX, clientY }: Pick<React.PointerEvent<HTMLDivElement>, 'clientX' | 'clientY'>) => {
    let activeCell = store
      .getView()
      .grid.rows.flatMap((row) => row.cells)
      .find(({ isActive }) => isActive);
    if (activeCell?.alignment !== 'left') return;
    store.onceEventsAreFinished(() =>
      requestAnimationFrame(() => {
        let editor = activeEditorRef.current;
        if (editor === null || editor !== editor.ownerDocument.activeElement || editor.value !== activeCell.text) return;
        if (editor.selectionStart !== editor.value.length) return;
        let { scrollLeft, scrollTop } = editor;
        editor.scrollTo(0, 0);
        let offset = caretOffsetAtPoint(editor, {
          x: clientX,
          y: clientY,
        });
        if (offset === null)
          editor.scrollTo({
            left: scrollLeft,
            top: scrollTop,
          });
        else editor.setSelectionRange(offset, offset);
      }),
    );
  };
  let onGridPointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.currentTarget.hasPointerCapture(event.pointerId) || isSecondFinger(event)) return;
    if (event.pointerType === 'mouse') mouseAroundComments.isPressLost();
    if (event.pointerType === 'mouse') tableHandleCall.buttonLetGo();
    if (event.pointerId === firstFingerIdRef.current) firstFingerIdRef.current = null;
    clearTimeout(tapHoldTimerRef.current);
    tapHoldEndRef.current = null;
    pressPointerIdRef.current = null;
    chartTaps.forget();
    setIsPointerHeldInCells(false);
    if (!isOtherPointerWhileHeld(event)) {
      dragHoldTracker.forget();
      dispatchPointerEvent({
        kind: 'pointerReleased',
        ...(!isPointerKeptRef.current && {
          isPointerLost: true,
        }),
      });
    }
    if (!isPointerKeptRef.current) shutDropdownLeftOpenByPress();
    let { pointerId } = event;
    if (fingerPresses.noteLift(pointerId, isFocusNowhere() ? null : getActiveElement())) refocusAfterPress('atLift', null);
    let [pressAtMs, putAwayComment] = [lastPointerRef.current.atMs, putAwayCommentsRef.current];
    store.onceEventsAreFinished(() => {
      let down = tapsRef.current.down;
      let { taps, pressedTwiceAt } = settleTaps(
        tapsRef.current,
        pointerId,
        (point) => gridSpotAt(point, store.getView().grid),
      );
      tapsRef.current = taps;
      if (pressedTwiceAt !== null) onPressedTwice(pressedTwiceAt, true, down?.isUnhurried);
      let latestGrid = store.getView().grid;
      if (!(down?.pointerId === pointerId && taps.last?.on === latestGrid.activeCellElementId) || lastPointerRef.current.atMs !== pressAtMs) return;
      let commentMark = commentMarksAtPoint(latestGrid, down.at).at(-1);
      if (commentMark === undefined || latestGrid.explainedCellBox !== null) return;
      if (commentMark === putAwayComment) mouseAroundComments.putAway();
      else mouseAroundComments.isTappedByFinger(commentMark);
    });
  };
  let { isDragToldOfWhileStill } = view.grid;
  React.useEffect(() => {
    if (!isDragToldOfWhileStill) return;
    let interval = setInterval(() => {
      let heldPointerId = heldPointerIdRef.current;
      dragHoldTracker.timeCame(heldPointerId !== null && cellsRef.current?.hasPointerCapture(heldPointerId) === true);
    }, DRAG_HELD_STILL_TICK_MS);
    return () => clearInterval(interval);
  }, [isDragToldOfWhileStill, dragHoldTracker, heldPointerIdRef]);
  let moveEntryTo = (target: EditingMode['typingIn']) => {
    let isEditing = store.getView().mode.kind === 'editing';
    let move = () => {
      let latestView = store.getView();
      let { formulaBarText, mode: latestMode } = latestView;
      let isReadOnly = latestView.isFormulaBarReadOnly || latestView.formulaOfFixOnEntryCell !== null;
      let mayMove = target === 'formulaBar' || latestMode.kind === 'editing';
      if (isReadOnly || !mayMove || whereTypingGoes(latestView) === target) return;
      if (target === 'formulaBar' && latestMode.kind !== 'editing') ReactDOM.flushSync(() => dispatchEditText(target, formulaBarText));
      else dispatchEditText(target, formulaBarText);
    };
    if (isEditing) store.onceEventsAreFinished(move);
    else store.onceWhatIsShownOfSelectionIsKnown(move);
  };
  let moveEntryToUnlessThere = (target: EditingMode['typingIn']) => {
    if (typingTarget === target || whereTypingGoes(store.getView()) === target) return;
    moveEntryTo(target);
  };
  let moveEntryToFormulaBar = () => {
    if (store.mayAnEntryOpenOrEnd()) moveEntryTo('formulaBar');
  };
  let isInBoxOfOneLine = view.mode.kind === 'editing' && view.mode.isInBoxOfOneLine === true && !view.isCaretWithCellsBeforeEntryEnds;
  React.useLayoutEffect(() => {
    let cellEditorElement = cellEditorRef.current;
    if (isInBoxOfOneLine || cellEditorElement === null || store.getView().mode.kind !== 'editing') return;
    if (cellEditorElement === cellEditorElement.ownerDocument.activeElement && cellEditorElement.ownerDocument.hasFocus()) refocusTypingTargetEvent();
  }, [store, isInBoxOfOneLine]);
  let { isEntryAmongChips: isEntryAmongPeople } = view.grid;
  let entryCellOnPhone = isOnPhoneHere ? view.entryCellKey : null;
  let entryPlaceKey = `${isEntryAmongPeople} ${entryCellOnPhone}`;
  let entryPlaceKeyRef = React.useRef(entryPlaceKey);
  React.useLayoutEffect(() => {
    let ownerDocument = cellsRef.current?.ownerDocument;
    let isSame = entryPlaceKeyRef.current === entryPlaceKey;
    entryPlaceKeyRef.current = entryPlaceKey;
    if (isSame || ownerDocument === undefined || whereTypingGoes(store.getView()) !== 'cell') return;
    if (ownerDocument.activeElement === ownerDocument.body && ownerDocument.hasFocus()) refocusTypingTargetEvent();
  }, [store, entryPlaceKey]);
  let [waitingBoxText, setWaitingBoxText] = React.useState('');
  let typeHeldIntoCell = ({ text: typedText, isOfInputMethod, isNotTyped }: TypedIntoWaitingBox) => {
    let { mode: latestMode } = store.getView();
    if (typedText === '') return;
    if (latestMode.kind === 'navigating')
      dispatchEditText('cell', typedText, {
        ...(isOfInputMethod && {
          isInBoxOfOneLine: true,
        }),
        ...(isNotTyped && {
          isNotTyped: true,
        }),
      });
    if (latestMode.kind === 'editing') completeEditText(latestMode, (selection) => insertIntoTextSelection(selection, typedText), isNotTyped);
  };
  let typeIntoWaitingBox = (typed: TypedIntoWaitingBox) => {
    let pending = pendingTypingRef.current;
    if (pending !== null && !typed.isOfInputMethod && store.isMoreHeldBehind(pending.typeOntoCell)) {
      let typedSince = typed.text.slice(pending.text.length);
      return afterFocusLeavesTypedAhead(
        () =>
          typeHeldIntoCell({
            ...typed,
            text: typedSince,
          }),
        () => pressKeysOnFocused(typedSince),
      );
    }
    setWaitingBoxText(typed.text);
    if (pending !== null)
      return void (pendingTypingRef.current = {
        ...pending,
        text: typed.text,
        isOfInputMethod: pending.isOfInputMethod || typed.isOfInputMethod,
        isNotTyped: pending.isNotTyped || typed.isNotTyped,
      });
    let clear = () => {
      pendingTypingRef.current = null;
      setWaitingBoxText('');
    };
    let typeOntoCell = afterFocusLeaves(
      () => {
        if (pendingTypingRef.current === null) throw Error('the text kept in the waiting box was gone before its turn to be typed');
        let held = pendingTypingRef.current;
        clear();
        typeHeldIntoCell(held);
      },
      () => {
        let { text: textHeld = '' } = pendingTypingRef.current ?? {};
        clear();
        pressKeysOnFocused(textHeld);
      },
      () => true,
    );
    pendingTypingRef.current = {
      ...typed,
      typeOntoCell,
    };
    store.onceEventsAreFinished(typeOntoCell, clear);
  };
  let onFieldInput = (typingIn: EditingMode['typingIn'], { target, nativeEvent }: FieldInput) => {
    forgetComeToByTab();
    wasFormulaBarFocusedRef.current = false;
    let isInWaitingBox = target === cellEditorRef.current;
    let { isCaretWithCellsBeforeEntryEnds } = store.getView();
    if (isInWaitingBox && isCaretWithCellsBeforeEntryEnds) store.endWaitForPeople('goOn');
    let isComposingText =
      isComposingRef.current || ('isComposing' in nativeEvent && nativeEvent.isComposing === true) || (isInWaitingBox && isHangulTypingOnIos(target));
    let inputType = 'inputType' in nativeEvent && typeof nativeEvent.inputType === 'string' ? nativeEvent.inputType : undefined;
    let isNotTyped = !isTypingInputType(inputType) || isPastingIntoEntryNow();
    const { mode: latestMode } = store.getView();
    const isEditing = latestMode.kind === 'editing';
    if (store.mayAnEntryOpenOrEnd())
      return isKeptInWaitingBox({
        isInWaitingBox,
        isCaretWithCellsBeforeEntryEnds,
        isEntryOpen: isEditing,
        text: target.value,
      })
        ? typeIntoWaitingBox({
            text: target.value,
            isOfInputMethod: isComposingText,
            isNotTyped,
          })
        : undefined;
    let isInGridFocus = isInWaitingBox && !isEditing;
    if (isInWaitingBox && isEditing && latestMode.isInBoxOfOneLine !== true) return;
    if (typingIn === 'cell' && !isInWaitingBox && !isEditing) return;
    if (isInGridFocus && isSpaceText(target.value)) {
      if (isSpaceHeldRef.current) return;
      isSpaceHeldRef.current = true;
      if (isShiftHeldRef.current) {
        store.dispatch({
          kind: 'keyPressed',
          ...SHIFT_SPACE_KEY,
        });
        return;
      }
    }
    if (isEditing && isEntryEditor(target) && target.value === latestMode.text)
      return store.dispatch({
        kind: 'entryLooksChanged',
        looks: target.looks,
      });
    let signsInLastInput = isEntryEditor(target) ? target.signsInLastInput : null;
    let areSignsRead = signsInLastInput === 'read';
    let stepInHistory = historyStepOfInputType(inputType);
    dispatchEditText(typingIn, target.value, {
      ...(target.selectionEnd !== null && {
        caretAt: target.selectionEnd,
      }),
      ...(isInGridFocus &&
        isComposingText && {
          isInBoxOfOneLine: true,
        }),
      ...(isHistoryOrDropInputType(inputType) && {
        isOfHistory: true,
      }),
      ...(isNotTyped && {
        isNotTyped: true,
      }),
      ...(isEntryEditor(target) &&
        (isHistoryOrDropInputType(inputType) || areSignsRead) && {
          looks: target.looks,
        }),
      ...(stepInHistory !== undefined && {
        stepInHistory,
      }),
      ...(areSignsRead &&
        target.selectionStart !== null && {
          caretAfterSignsRead: target.selectionStart,
        }),
      ...(signsInLastInput === 'putBack' && {
        areSignsPutBack: true,
      }),
    });
  };
  let onFieldKeyDown = (event: React.KeyboardEvent<HTMLElement>, isReplayed = false) => {
    let isComposingNow = isAddressComposing(event.nativeEvent);
    if (event.key === 'F6' && event.repeat && !event.altKey && !isComposingNow) return event.preventDefault();
    if (!isReplayed) endWaitForPeopleOnKey(event, isComposingNow);
    if (!isComposingNow && !isReplayed && typeAheadIntoEntry(event, onFieldKeyDown)) return;
    let isReplayedOutsideEdit = isReplayed && store.getView().mode.kind !== 'editing';
    let { mode: latestMode, openUnderCell } = store.getView();
    let tabStep = openUnderCell === null ? partStepOfTabInEntry(event, latestMode, wasFormulaBarFocusedRef.current) : null;
    let focusMove = isComposingNow || isReplayedOutsideEdit ? null : (tabStep ?? focusMoveOfKey(normalizedKeyEvent(event)));
    let moveCaretOn = tabStep === null ? moveCaretTo : moveCaretFromCells;
    let isFunctionsButtonGone = functionsButtonRef.current === null && !store.getView().isAddressBoxDrawn;
    if ((focusMove === 'nextPart' || (focusMove === 'partBefore' && !isFunctionsButtonGone)) && !isKeyForLayer(event, null)) {
      event.preventDefault();
      lastTypingTargetRef.current = 'grid';
      store.dispatch({
        kind: 'entryLeft',
      });
      return whenFocusStays(() => {
        let latestView = store.getView();
        if (latestView.mode.kind === 'editing') focusTypingTarget(whereTypingGoes(latestView));
        else if (!moveCaretOn('formulaBar', focusMove === 'nextPart' ? 1 : -1)) focusTypingTarget('grid');
      });
    }
    if (isReplayedOutsideEdit || store.getView().mode.kind === 'editing') return onCellsKeyDown(event, isReplayed);
    if (event.key === 'Escape' && !isKeyForLayer(event, null)) focusTypingTarget('grid');
    return;
  };
  let chooseChartDelete = React.useCallback(
    (isByKey: boolean) => {
      let placementId = store.getView().menu?.ofChart?.placementId;
      if (placementId === undefined) return;
      store.dispatch({
        kind: 'placedViewActedOn',
        placementId,
        act: {
          kind: 'delete',
          isByKey,
        },
      });
    },
    [store],
  );
  let menuAt = view.menu?.at ?? null;
  let menuAnchor = useZoomedVirtualAnchor(
    cellsRef,
    zoom,
    React.useMemo(() => (menuAt === null ? null : new DOMRect(menuAt.x, menuAt.y)), [menuAt]),
  );
  let contextBarMenuOpenedByRef = React.useRef<PickerAskedInCellsMenuBy>(null);
  let getContextBarMenuOpenedBy = React.useCallback(() => contextBarMenuOpenedByRef.current, []);
  let getTypingTargetElement = React.useCallback(() => {
    switch (whereTypingGoes(store.getView())) {
      case 'grid':
        return getGridOrEditorElement();
      case 'cell':
        return activeEditorRef.current;
      case 'formulaBar':
        return formulaBarRef.current;
    }
  }, [store, getGridOrEditorElement]);
  let giveCaretBackToTyping = React.useCallback(
    () =>
      getTypingTargetElement()?.focus({
        preventScroll: true,
      }),
    [getTypingTargetElement],
  );
  let dispatchThenFocusTyping = React.useCallback(
    (kind: 'entryExpandedOrCollapsed' | 'expandedEntryFinished') =>
      store.onceEventsAreFinished(() => {
        if (isPageReallyLeft()) return;
        ReactDOM.flushSync(
          () =>
            store.dispatch({
              kind,
            }),
        );
        giveCaretBackToTyping();
      }),
    [store, isPageReallyLeft, giveCaretBackToTyping],
  );
  let whatHasCaretAfter = React.useCallback((): CaretTarget => {
    if (cellsRef.current?.ownerDocument.hasFocus() !== true) return false;
    if (isCaretLeftForComment()) return false;
    let latestView = store.getView();
    let isCalendarOpen = latestView.calendar !== null && latestView.mode.kind === 'navigating';
    let sidePane = sidePaneRef.current;
    let isInSidePane = sidePane?.contains(sidePane.ownerDocument.activeElement) === true;
    let isInFindFields = [findBarRef, replaceFieldRef].some(
      ({ current }) => current !== null && current === current.ownerDocument.activeElement,
    );
    let isAtEndOfSheet =
      isAtEndOfSheetInput(cellsRef.current.ownerDocument.activeElement) ||
      isAddressField(cellsRef.current.ownerDocument.activeElement);
    let active = cellsRef.current.ownerDocument.activeElement;
    let isOnPlacement = placementIdOfElement(active) !== null && (active?.closest('[role="menu"]') ?? null) === null;
    let isRenamingSheet = latestView.listedSheets.some(({ renaming }) => renaming !== null);
    let isFocusTaken =
      isFilterBarAskOpen(latestView) ||
      isInSidePane ||
      isInFindFields ||
      isRenamingSheet ||
      isCalendarOpen ||
      latestView.linkForm !== null ||
      isAtEndOfSheet ||
      isOnPlacement;
    if (latestView.menu !== null || isFocusTaken || isModalOpen(latestView)) return false;
    let { contextBarMenu: latestContextBarMenu } = latestView;
    if (
      (latestContextBarMenu !== null && isPaneMenuOfContextBar(latestContextBarMenu) && isTouchBelowSm()) ||
      (latestContextBarMenu !== null && contextBarMenuOpenedByRef.current === 'key')
    )
      return false;
    return latestView.mode.kind === 'editing' &&
      latestView.mode.isInBoxOfOneLine !== true &&
      whereTypingGoes(latestView) === 'cell' &&
      typingFieldRef.current === null
      ? false
      : (getTypingTargetElement() ?? false);
  }, [store, getTypingTargetElement, isCaretLeftForComment]);
  let giveCaretAfterClose = React.useCallback(() => {
    let target = whatHasCaretAfter();
    if (target !== false)
      target.focus({
        preventScroll: true,
      });
  }, [whatHasCaretAfter]);
  let whatHasCaretAfterLayer = React.useCallback(
    (focused: Element | null, { isAfterChoiceToo = false, isDialog = false }: LayerFocusOptions): CaretTarget => {
      let caretAfter = store.getView().ownFilterList === null && whatHasCaretAfter();
      if (caretAfter === false) return false;
      if (focused !== null)
        return (
          ((isPointerPressedLastRef.current && !isTextInputOrEntryEditor(focused) && focused.closest(OPEN_OVERLAYS_SELECTOR) === null) ||
            cellsRef.current?.contains(focused) === true) &&
          caretAfter
        );
      let lastKey = lastKeyDownRef.current?.key;
      let lastFocused =
        (lastKey === 'Escape' || lastKey === 'Tab' || isAfterChoiceToo) && whereTypingGoes(store.getView()) === 'grid' ? getLastFocusedByKey() : null;
      if (lastFocused !== null) {
        queueMicrotask(() =>
          queueMicrotask(() => {
            if (document.activeElement === document.body)
              lastFocused.focus({
                preventScroll: true,
              });
            if (document.activeElement === document.body) giveCaretAfterClose();
          }),
        );
        return lastFocused;
      }
      if (isDialog && caretAfter === cellEditorRef.current && !IS_APPLE_SYSTEM_FONT) markZoomSettling();
      return caretAfter;
    },
    [store, whatHasCaretAfter, giveCaretAfterClose, getLastFocusedByKey, markZoomSettling],
  );
  let layerFocus = React.useMemo(
    (): LayerFocus => ({
      giveHome: giveCaretBackToTyping,
      afterClose: whatHasCaretAfter,
      afterPopup: whatHasCaretAfterLayer,
      giveAfterClose: giveCaretAfterClose,
      wasPointerPressedLast,
      wouldFocusFetchKeyboard: isPageReallyLeft,
    }),
    [giveCaretBackToTyping, whatHasCaretAfter, whatHasCaretAfterLayer, giveCaretAfterClose, wasPointerPressedLast, isPageReallyLeft],
  );
  let whatHasCaretAfterKeysList = React.useCallback((caretAfterPopup: () => CaretTarget) => {
    let focusBefore = focusBeforeKeysListRef.current;
    let caretAfter = whatHasCaretAfter();
    let isTypingTarget =
      focusBefore === gridFocusRef.current ||
      focusBefore === cellEditorRef.current ||
      focusBefore === activeEditorRef.current ||
      (focusBefore === formulaBarRef.current && !store.getView().isFormulaBarReadOnly);
    let returnTo = focusBefore instanceof HTMLElement && isElementLiveAndNotInert(focusBefore) && !isTypingTarget ? focusBefore : null;
    let target = caretAfter !== false && (returnTo ?? caretAfterPopup());
    if (target === false || placementIdOfElement(target) !== placementBeforeKeysListRef.current) placementBeforeKeysListRef.current = null;
    return target;
  }, [store, whatHasCaretAfter]);
  let menu = view.menu;
  React.useEffect(() => {
    if (menu === null || isMenuHoldingField(menu)) return;
    isChartMenuRef.current = menu.ofChart !== undefined;
  }, [menu]);
  let isOneCellSelected = view.selectedCellCount === 1;
  React.useEffect(() => {
    if (menu?.holds === 'all' && isOneCellSelected && menu.tableToSort === undefined)
      store.dispatch({
        kind: 'tableToSortAsked',
      });
    else if (menu?.holds === 'all' && menu.sortsFor === undefined)
      store.dispatch({
        kind: 'whomSortsAreForAsked',
      });
  }, [store, menu, isOneCellSelected]);
  let { sortPane } = view;
  let sortPaneStepKey = sortPane === null ? null : JSON.stringify([sortPane, view.latestStep]);
  React.useEffect(() => {
    if (sortPaneStepKey !== null)
      store.dispatch({
        kind: 'whomSortsAreForAsked',
      });
  }, [store, sortPaneStepKey]);
  let whatHasCaretAfterContextBarMenu = React.useCallback(
    (giveBack: LayerFocusGiveBack): CaretTarget => {
      if (isCaretLeftToBox()) {
        isKeyboardOfferedRef.current = true;
        return false;
      }
      let active = cellsRef.current?.ownerDocument.activeElement ?? null;
      let caretAfter = giveBack({
        isAfterChoiceToo: true,
      });
      let chartPlacementId = caretAfter !== false && isChartMenuRef.current ? getSelectedPlacementId() : null;
      if (chartPlacementId !== null && active !== null) return findPlacedViewCaret(active.ownerDocument, chartPlacementId) ?? caretAfter;
      if (!useInvisibleGridText || caretAfter !== cellEditorRef.current) return caretAfter;
      isKeyboardOfferedRef.current = true;
      setTimeout(() => {
        isKeyboardOfferedRef.current = false;
        let ownerDocument = cellsRef.current?.ownerDocument;
        if (ownerDocument !== undefined && ownerDocument.activeElement === ownerDocument.body) giveCaretAfterClose();
      });
      return false;
    },
    [giveCaretAfterClose, isCaretLeftToBox, getSelectedPlacementId],
  );
  let askContextBarMenu = React.useCallback(
    (button: Element, isByKey: boolean) => {
      let cells = cellsRef.current;
      if (cells === null) return;
      let { left, top, height } = button.getBoundingClientRect();
      let zoomNow = gridZoom.now();
      store.dispatch({
        kind: 'menuAsked',
        at: pointInZoomedElement(cells, zoomNow, {
          clientX: left,
          clientY: top,
        }),
        inContextBar: {
          height: unzoomLength(height, zoomNow),
          isByKey,
        },
      });
    },
    [store, gridZoom],
  );
  let closeMenu = React.useCallback(() => {
    if (store.getView().menu?.ofHandleOfTable !== undefined) menuOfHandleShut();
    store.dispatch({
      kind: 'menuClosed',
    });
  }, [store, menuOfHandleShut]);
  let closeMenuIfAskedAt = React.useCallback(
    (at: PagePoint | null) =>
      store.dispatch({
        kind: 'menuClosed',
        onlyIfAskedAt: at,
      }),
    [store],
  );
  let onLayerOpenChange = React.useCallback(
    (layer: HeldBackLayer, isOpen: boolean, event: Event | null) => {
      let win = cellsRef.current?.ownerDocument.defaultView;
      let isNewlyOpen = isOpen && !heldBackLayersRef.current.has(layer);
      let isUserActive = win?.navigator.userActivation?.isActive !== false;
      if (isNewlyOpen && isUserActive && win?.document.hasFocus() === false) {
        win.focus();
        if (!win.document.hasFocus()) giveCaretBackToTyping();
      }
      if (isOpen) heldBackLayersRef.current.add(layer);
      else heldBackLayersRef.current.delete(layer);
      setIsAnyLayerHeldBack(heldBackLayersRef.current.size > 0);
      setIsNonWaysInLayerHeldBack([...heldBackLayersRef.current].some((heldLayer) => heldLayer !== 'ofWaysIn'));
      menuKeyEventRef.current = event;
    },
    [giveCaretBackToTyping],
  );
  let notedContextBarMenuRef = React.useRef<string | null>(null);
  let isPickerAskedByKeyRef = React.useRef(false);
  let makeContextBarMenuHandlers = React.useCallback(
    () =>
      contextBarMenuHandlers({
        store,
        noted: notedContextBarMenuRef,
        note: (isMenuNoted, closedBy) => onLayerOpenChange('ofToolbar', isMenuNoted, closedBy),
        onCardAsked: () =>
          store.lookOnceEventsAreFinished(() => {
            if (!((formatToolsRef.current?.getClientRects().length ?? 0) > 0) || store.getView().isAgentWorking) return;
            let { isOfFilterBar = false, isFilterNotDrawnYet = false } = store.getView().rowsAskedFor ?? {};
            if (isOfFilterBar && !isFilterNotDrawnYet && !isTouchBelowSm()) return;
          }),
      }),
    [store, shell, onLayerOpenChange],
  );
  let chartMenuOpenCountRef = React.useRef(0);
  let leaveEntryKeepingSelection = React.useCallback(() => {
    let selectedCaretInEntry = () => {
      let { caretInEntry: caretRange } = caretInEntryPatch(store.getView().mode, entryFieldRefs);
      return caretRange !== undefined && caretRange.start < caretRange.end ? caretRange : undefined;
    };
    if (selectedCaretInEntry() === undefined) return false;
    giveEntryBoxToFormat(store, entryFieldRefs);
    let caretInEntry = selectedCaretInEntry();
    if (caretInEntry !== undefined)
      store.dispatch({
        kind: 'entryLeft',
        isForToolAboutWholeCells: true,
        caretInEntry,
      });
    return caretInEntry !== undefined;
  }, [store, entryFieldRefs]);
  let [menuKeepingEntrySelection, setMenuKeepingEntrySelection] = React.useState<string | null>(null);
  let onMenuOpenChange = React.useCallback(
    (menuKind: string, isOpen: boolean, event: Event | null, at?: string | CellAt) => {
      contextBarMenuOpenedByRef.current = null;
      if (menuKind === 'chart' && isOpen) chartMenuOpenCountRef.current += 1;
      if (menuKind === 'chart' && isOpen && store.getView().mode.kind === 'editing')
        store.dispatch({
          kind: 'entryLeft',
        });
      if (menuKind === 'sort' && isOpen && store.getView().mode.kind === 'editing')
        store.dispatch({
          kind: 'entryLeft',
        });
      let isEntrySelectionKept = isOpen && isFormatMenuKeepingEntrySelection(menuKind) && leaveEntryKeepingSelection();
      if (isOpen) setMenuKeepingEntrySelection(isEntrySelectionKept ? menuKind : null);
      makeContextBarMenuHandlers().onOpenChange(menuKind, isOpen, event, at);
    },
    [store, makeContextBarMenuHandlers, leaveEntryKeepingSelection],
  );
  let { contextBarMenu } = view;
  React.useEffect(() => {
    if (contextBarMenu === null) makeContextBarMenuHandlers().onNoMenuInState();
  });
  useActiveCellHighlight(cellsRef, contextBarMenu === menuKeepingEntrySelection && (contextBarMenu === 'textColor' || contextBarMenu === 'fontSize'));
  let onWaysInLayerOpenChange = React.useCallback<MenuOpenChange>(
    (isOpen, event) => onLayerOpenChange('ofWaysIn', isOpen, isOpen ? null : event),
    [onLayerOpenChange],
  );
  let onZoomLayerOpenChange = React.useCallback<MenuOpenChange>(
    (isOpen, event) => onLayerOpenChange('ofZoom', isOpen, isOpen ? null : event),
    [onLayerOpenChange],
  );
  let onNamedViewsLayerOpenChange = React.useCallback<MenuOpenChange>(
    (isOpen, event) => onLayerOpenChange('ofNamedViews', isOpen, isOpen ? null : event),
    [onLayerOpenChange],
  );
  let onFiguresLayerOpenChange = React.useCallback<MenuOpenChange>(
    (isOpen, event) => onLayerOpenChange('ofFigures', isOpen, isOpen ? null : event),
    [onLayerOpenChange],
  );
  let onNamedRangesLayerOpenChange = React.useCallback<MenuOpenChange>(
    (isOpen, event) => onLayerOpenChange('ofNamedRanges', isOpen, isOpen ? null : event),
    [onLayerOpenChange],
  );
  let onSheetsLayerOpenChange = React.useCallback<MenuOpenChange>(
    (isOpen, event) => onLayerOpenChange('ofSheets', isOpen, isOpen ? null : event),
    [onLayerOpenChange],
  );
  let entryCellLabel =
    view.entrySheetName === null
      ? null
      : {
          sheet: sheetPrefixForFormula(view.entrySheetName).slice(0, -1),
          cell: view.isEntryInConnectedTable ? `[${view.entryCellText}]` : `!${view.entryCellText}`,
        };
  let { body: gridBody } = view.grid;
  let entryBox = view.grid.editorBox ?? view.grid.activeCellBox;
  let isCalendarShown = view.calendar !== null && entryBox !== null;
  let {
    left: entryBoxLeft,
    top: entryBoxTop,
    width: entryBoxWidth,
    height: entryBoxHeight,
  } = entryBox === null
    ? {
        ...gridBody,
        width: 0,
        height: 0,
      }
    : zoomedEntryBox(entryBox, gridBody, view.grid.editorScale);
  let { top: entryLinesTop, height: entryLinesHeight } =
    entryBox === null
      ? {
          top: entryBoxTop,
          height: 0,
        }
      : entryTextLinesBox(entryBox, gridBody, view.grid.editorFormat, view.grid.editorKeepsClear, {
          lineCount: view.grid.editorLineCount,
          scale: view.grid.editorScale,
          footOfView: view.grid.clearBodyHeight,
        });
  let entryLinesBox = React.useMemo(
    () => ({
      x: entryBoxLeft,
      y: entryLinesTop,
      width: entryBoxWidth,
      height: entryLinesHeight,
    }),
    [entryBoxLeft, entryLinesTop, entryBoxWidth, entryLinesHeight],
  );
  let calendarAnchor = useZoomedVirtualAnchor(
    cellsRef,
    zoom,
    React.useMemo(
      () => (isCalendarShown ? new DOMRect(entryBoxLeft, entryBoxTop, entryBoxWidth, entryBoxHeight) : null),
      [isCalendarShown, entryBoxLeft, entryBoxTop, entryBoxWidth, entryBoxHeight],
    ),
  );
  let boxesLitByLink = view.grid.boxesLitByLink.map(({ box }) => clipBoxToShown(box));
  let areCellsLit = boxesLitByLink.length > 0;
  let litTop = Math.min(...boxesLitByLink.map(({ top }) => top));
  let litBottom = Math.max(...boxesLitByLink.map(({ top, height }) => top + height));
  let [guideLeft, guideTop, guideRight, guideBottom] =
    boxesLitByLink.length === 0 || Math.max(litTop, gridBody.height - litBottom) < GUIDE_ROOM_ABOVE_OR_BELOW
      ? [0, 0, gridBody.width - GUIDE_EDGE_GAP, 0]
      : [
          Math.min(...boxesLitByLink.map(({ left }) => left)),
          litTop,
          Math.max(...boxesLitByLink.map(({ left, width }) => left + width)),
          litBottom,
        ];
  let isGuideAtEnd =
    guideBottom === 0 &&
    (boxesLitByLink.length > 0 || entryBoxTop - gridBody.top > GUIDE_CARD_HEIGHT / zoom || entryBoxLeft - gridBody.left < gridBody.width / 2);
  let guideAnchor = useZoomedVirtualAnchor(
    cellsRef,
    zoom,
    React.useMemo(
      () => ({
        x: gridBody.left + guideLeft,
        y: gridBody.top + guideTop,
        width: guideRight - guideLeft,
        height: guideBottom - guideTop,
      }),
      [gridBody.left, gridBody.top, guideLeft, guideTop, guideRight, guideBottom],
    ),
  );
  let isLinkFormShown = view.linkForm !== null && entryBox !== null;
  let linkFormAnchor = useZoomedVirtualAnchor(
    cellsRef,
    zoom,
    React.useMemo(
      () => (isLinkFormShown ? new DOMRect(entryBoxLeft, entryBoxTop, entryBoxWidth, entryBoxHeight) : null),
      [isLinkFormShown, entryBoxLeft, entryBoxTop, entryBoxWidth, entryBoxHeight],
    ),
  );
  let isCellHistoryShown = view.cellHistory !== null && entryBox !== null;
  let cellHistoryAnchor = useZoomedVirtualAnchor(
    cellsRef,
    zoom,
    React.useMemo(
      () => (isCellHistoryShown ? new DOMRect(entryBoxLeft, entryBoxTop, entryBoxWidth, entryBoxHeight) : null),
      [isCellHistoryShown, entryBoxLeft, entryBoxTop, entryBoxWidth, entryBoxHeight],
    ),
  );
  let { dropdownAnchorBox, editorScale } = view.grid;
  let { editorFormat, editorKeepsClear, editorLineCount, clearBodyHeight: bodyHeightClear } = view.grid;
  let onDropdownRowChosen = React.useCallback(
    (rowKey: string) => {
      store.dispatch({
        kind: 'dropdownListRowChosen',
        key: rowKey,
      });
    },
    [store],
  );
  let onDropdownBlur = React.useCallback(
    (event: Event) => {
      let goingTo = 'relatedTarget' in event && event.relatedTarget !== null ? event.relatedTarget : event.target;
      if (goingTo instanceof Node && cellsRef.current?.contains(goingTo) === true) return;
      store.dispatch({
        kind: 'dropdownShut',
      });
    },
    [store],
  );
  let giveUpSidePane = React.useCallback(() => {
    store.dispatch({
      kind: 'sidePaneShut',
      isGivenUp: true,
    });
  }, [store]);
  let shutSidePane = React.useCallback(() => {
    getLastFocusedByKey()?.focus({
      preventScroll: true,
    });
    store.dispatch({
      kind: 'sidePaneShut',
    });
  }, [store, getLastFocusedByKey]);
  let dispatchThenNoteChange = React.useCallback(
    (event: PageEvent, onDone?: (isDone: boolean) => void) => {
      if (onDone === undefined) return store.dispatch(event);
      return store.tellIfChangedBy(() => store.dispatch(event), onDone);
    },
    [store],
  );
  let onDropdownEditorAct = React.useCallback<ActInDropdownPane>(
    (act, onDone) =>
      dispatchThenNoteChange(
        {
          kind: 'dropdownEditorActedIn',
          act,
        },
        onDone,
      ),
    [dispatchThenNoteChange],
  );
  let onConditionalFormatsAct = React.useCallback<ActInRulesPane>(
    (act, onDone) =>
      dispatchThenNoteChange(
        {
          kind: 'conditionalFormatsActedIn',
          act,
        },
        onDone,
      ),
    [dispatchThenNoteChange],
  );
  let onSortPaneAct = React.useCallback<ActInSortPane>(
    (act, onDone) => {
      let isWithNoKeyboard = act.kind === 'sort' && !likelyHasKeyboard();
      dispatchThenNoteChange(
        {
          kind: 'sortPaneActedIn',
          act: isWithNoKeyboard
            ? {
                ...act,
                isWithNoKeyboard,
              }
            : act,
        },
        onDone,
      );
    },
    [dispatchThenNoteChange],
  );
  let onPivotTablePaneAct = React.useCallback<PivotTablePaneProps['onAct']>(
    (act, onDone) => {
      let of = store.getView().pivotTablePane?.cellId;
      if (of === undefined) return;
      dispatchThenNoteChange(
        {
          kind: 'pivotTablePaneActedIn',
          act,
          of,
        },
        onDone,
      );
    },
    [store, dispatchThenNoteChange],
  );
  let onNamedRangesPaneAct = React.useCallback<NamedRangesPaneProps['onAct']>(
    (act) => {
      dispatchThenNoteChange({
        kind: 'namedRangesPaneActedIn',
        act,
      });
    },
    [dispatchThenNoteChange],
  );
  let onChangedCellsPaneAct = React.useCallback<ChangedCellsPaneProps['onAct']>(
    (act) => {
      dispatchThenNoteChange({
        kind: 'changedCellsPaneActedIn',
        act,
      });
    },
    [dispatchThenNoteChange],
  );
  let onVersionHistoryAct = React.useCallback(
    (act: VersionHistoryAct) =>
      store.dispatch({
        kind: 'versionHistoryActedIn',
        act,
      }),
    [store],
  );
  let lookAtVersionsAgain = React.useCallback(
    () =>
      store.dispatch({
        kind: 'versionsLookedAtAgain',
      }),
    [store],
  );
  let returnFocusFromSidePaneWhen = React.useCallback(
    (isStillOpen: (view: PageView) => boolean) => {
      if (!isPointerPressedLastRef.current || !likelyHasKeyboard()) return;
      store.lookOnceEventsAreFinished(() => {
        if (isStillOpen(store.getView())) return;
        let sidePane = sidePaneRef.current;
        let active = sidePane?.ownerDocument.activeElement ?? null;
        if (sidePane?.contains(active) === true && !isTextInputOrEntryEditor(active) && sidePane.ownerDocument.hasFocus()) giveCaretBackToTyping();
      });
    },
    [store, giveCaretBackToTyping],
  );
  let returnFocusFromConditionalFormats = React.useCallback(
    () =>
      returnFocusFromSidePaneWhen(({ conditionalFormats: latestConditionalFormats }) => latestConditionalFormats?.keepsKeys !== false),
    [returnFocusFromSidePaneWhen],
  );
  let returnFocusFromVersionHistory = React.useCallback(
    () => returnFocusFromSidePaneWhen(({ versionHistory }) => versionHistory === null),
    [returnFocusFromSidePaneWhen],
  );
  let returnFocusFromSourcePane = React.useCallback(
    () => returnFocusFromSidePaneWhen(({ sourcePane }) => sourcePane === null),
    [returnFocusFromSidePaneWhen],
  );
  let returnFocusFromNamedRanges = React.useCallback(
    () => returnFocusFromSidePaneWhen(({ namedRangesPane }) => namedRangesPane?.form !== null),
    [returnFocusFromSidePaneWhen],
  );
  let returnFocusFromChangedCells = React.useCallback(
    () => returnFocusFromSidePaneWhen(({ changedCellsPane }) => changedCellsPane === null),
    [returnFocusFromSidePaneWhen],
  );
  let askRulesFromCells = React.useCallback(() => {
    isPickerAskedByKeyRef.current = false;
    contextBarMenuOpenedByRef.current = null;
    let isContextBarShown = (formatToolsRef.current?.getClientRects().length ?? 0) > 0;
    makeContextBarMenuHandlers().onRulesAskedByRow('cells', !isContextBarShown);
  }, [makeContextBarMenuHandlers]);
  let askSortFromMenu = React.useCallback(() => {
    isPickerAskedByKeyRef.current = false;
    let { menu: latestMenu, grid: latestGrid } = store.getView();
    let filterButton = latestGrid.filterButtons.find(
      ({ isOfFoundTable, tableKey }) => isOfFoundTable && tableKey === latestMenu?.ofHandleOfTable,
    );
    if (filterButton !== undefined) {
      store.dispatch({
        kind: 'menuClosed',
      });
      return onMenuOpenChange('sort', true, null, {
        r: filterButton.r,
        c: filterButton.c,
      });
    }
    let isContextBarShown = (formatToolsRef.current?.getClientRects().length ?? 0) > 0;
    if (!isContextBarShown && store.getView().ownFilterOffers?.filter.kind !== 'turnOn') return;
    if (!isContextBarShown)
      return store.dispatch({
        kind: 'ownFilterAsked',
        chosenIn: 'menu',
      });
    onMenuOpenChange('sort', true, null, GUESS_TABLE_FOR_ROWS_ASK);
    return;
  }, [store, onMenuOpenChange]);
  let askChartFromMenu = React.useCallback(
    (isByKey: boolean) => {
      isPickerAskedByKeyRef.current = false;
      store.dispatch({
        kind: 'menuClosed',
      });
      onMenuOpenChange('chart', true, null);
      contextBarMenuOpenedByRef.current = isByKey ? 'key' : 'pointer';
    },
    [store, onMenuOpenChange],
  );
  let onTableMenuKeyDown = React.useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>, lit: ItemLitInMenu) => {
      if (isComposingKey(event.nativeEvent) || isAltShortcutKey(event)) return;
      let key = normalizedKeyEvent(event);
      let keyTarget = keyTargetAtTableMenu(key, lit);
      if (keyTarget === 'menu') return;
      event.preventDefault();
      event.stopPropagation();
      if (keyTarget === 'cells')
        store.dispatch({
          kind: 'keyPressed',
          ...key,
        });
    },
    [store],
  );
  let { dropdownList } = view;
  let isEntryHelperShown =
    view.peopleList !== null ||
    view.timeList !== null ||
    view.functionList !== null ||
    view.functionGuide !== null ||
    formulaFromWords.stage !== null;
  let peopleInField = view.peopleList?.inField ?? null;
  let optionsInField = dropdownList?.inField ?? null;
  let chipCountInField = (peopleInField ?? optionsInField)?.length ?? null;
  let peopleListCellBox = chipCountInField === null ? null : view.grid.activeCellBox;
  let editorVerticalAlign = view.grid.editorFormat.alignment.vertical;
  let { clearBodyHeight } = view.grid;
  let { over: editorClearOver, under: editorClearUnder, right: editorClearRight } = view.grid.editorKeepsClear;
  let activeCellDrawn =
    chipCountInField === null ? undefined : view.grid.rowsDrawn.flatMap(({ cells }) => cells).find(({ isActive }) => isActive);
  let doesPeopleListKeepToColumn =
    chipCountInField !== null &&
    peopleListCellBox !== null &&
    activeCellDrawn !== undefined &&
    peopleListKeepsToColumn(
      personChipLinesOfCell(activeCellDrawn, {
        over: editorClearOver,
        under: editorClearUnder,
      }),
      chipCountInField,
      personChipLinesInRowHeight(clearBodyHeight - peopleListCellBox.top, DEFAULT_CELL_FORMAT.font.size, {
        over: editorClearOver,
        under: editorClearUnder,
      }),
    );
  let { density } = view;
  let cellPaddingBeside = cellPaddingBesideBox(density);
  let peopleListPlacement = React.useMemo(() => {
    if (peopleListCellBox === null) return null;
    let keepsClear = {
      over: editorClearOver,
      under: editorClearUnder,
      left: cellPaddingBeside,
      right: editorClearRight,
    };
    let {
      left,
      top,
      height,
      minWidth,
      clipPath,
    } = cellEntryBoxStyle(peopleListCellBox, gridBody, DEFAULT_CELL_FORMAT, keepsClear);
    let scrollSlop = DROPDOWN_SCROLL_SLOP;
    let { showsIn } = peopleListCellBox;
    let showsInBottom = Math.min(showsIn.top + showsIn.height, clearBodyHeight);
    let isChipsAlignedFits = (
      {
        top: peopleListCellBox.top >= showsIn.top - scrollSlop,
        center: true,
        bottom: peopleListCellBox.top + peopleListCellBox.height <= showsInBottom + scrollSlop,
      }
    )[editorVerticalAlign];
    return {
      left,
      top,
      width: minWidth,
      height,
      linesBefore: entryGridlineOverlap(peopleListCellBox, 1),
      chipsAt: isChipsAlignedFits ? editorVerticalAlign : 'center',
      clearOfText: textClearanceStyle(keepsClear, density),
      ...(clipPath !== undefined && {
        clipPath,
      }),
    };
  }, [
    peopleListCellBox,
    gridBody,
    editorClearOver,
    editorClearUnder,
    density,
    cellPaddingBeside,
    editorClearRight,
    editorVerticalAlign,
    clearBodyHeight,
  ]);
  let popupRoomWidth = Math.max(gridBody.width, (peopleListCellBox?.showsIn.left ?? 0) + (peopleListCellBox?.showsIn.width ?? 0));
  let popupBounds = React.useMemo(
    () => ({
      left: gridBody.left,
      right: gridBody.left + popupRoomWidth - POPUP_EDGE_GAP,
    }),
    [gridBody.left, popupRoomWidth],
  );
  let [entryHelperRect, setEntryHelperRect] = React.useState<{ box: DOMRect; lines: DOMRect } | null>(null);
  let noteEntryHelperRect = React.useCallback(
    (box: FieldOfChipsBox | null) =>
      setEntryHelperRect((rectBefore) => {
        if (box === null) return null;
        let { left, top, width, height, lines } = box;
        if (
          rectBefore?.box.x === left &&
          rectBefore.box.y === top &&
          rectBefore.box.width === width &&
          rectBefore.box.height === height &&
          rectBefore.lines.y === lines.top &&
          rectBefore.lines.height === lines.height
        )
          return rectBefore;
        return {
          box: new DOMRect(left, top, width, height),
          lines: new DOMRect(left, lines.top, width, lines.height),
        };
      }),
    [],
  );
  let peopleListRect = peopleListPlacement === null ? null : entryHelperRect;
  let peopleListShownTop = peopleListCellBox?.showsIn.top ?? 0;
  let peopleListLinesRect = React.useMemo(() => {
    if (peopleListRect === null) return null;
    let topInView = gridBody.top + peopleListShownTop;
    return toDomRect(boxClampedBetween(peopleListRect.lines, topInView, gridBody.top + clearBodyHeight));
  }, [peopleListRect, gridBody.top, peopleListShownTop, clearBodyHeight]);
  let dropdownAnchor = useZoomedVirtualAnchor(
    cellsRef,
    zoom,
    React.useMemo(() => {
      if (dropdownAnchorBox === null) return null;
      return peopleListRect?.box ?? toDomRect(zoomedEntryBox(dropdownAnchorBox, gridBody, editorScale));
    }, [dropdownAnchorBox, peopleListRect, gridBody, editorScale]),
    React.useMemo(() => {
      if (dropdownAnchorBox === null) return null;
      if (peopleListLinesRect !== null) return peopleListLinesRect;
      return toDomRect(
        entryTextLinesBox(dropdownAnchorBox, gridBody, editorFormat, editorKeepsClear, {
          lineCount: editorLineCount,
          scale: editorScale,
          footOfView: bodyHeightClear,
        }),
      );
    }, [dropdownAnchorBox, peopleListLinesRect, gridBody, editorFormat, editorKeepsClear, editorLineCount, editorScale, bodyHeightClear]),
  );
  let entryHelperAnchor = useZoomedVirtualAnchor(
    cellsRef,
    zoom,
    React.useMemo(() => {
      if (!isEntryHelperShown) return null;
      if (peopleListRect !== null) return peopleListRect.box;
      return new DOMRect(entryBoxLeft, entryBoxTop, entryBoxWidth, entryBoxHeight);
    }, [isEntryHelperShown, peopleListRect, entryBoxLeft, entryBoxTop, entryBoxWidth, entryBoxHeight]),
    isEntryHelperShown ? (peopleListLinesRect ?? entryLinesBox) : null,
  );
  let removePersonFromField = React.useCallback(
    (chipId: string) => {
      giveCaretBackToTyping();
      store.dispatch({
        kind: 'chipRemovedFromField',
        id: chipId,
      });
    },
    [store, giveCaretBackToTyping],
  );
  let {
    left: explainedCellLeft = null,
    top: explainedCellTop = 0,
    width: explainedCellWidth = 0,
    height: explainedCellHeight = 0,
  } = view.grid.explainedCellBox ?? {};
  let explainedCellRect = React.useMemo(
    () =>
      explainedCellLeft === null
        ? null
        : {
            x: gridBody.left + explainedCellLeft,
            y: gridBody.top + explainedCellTop,
            width: explainedCellWidth,
            height: explainedCellHeight,
          },
    [explainedCellLeft, explainedCellTop, explainedCellWidth, explainedCellHeight, gridBody.left, gridBody.top],
  );
  let errorExplainedAnchor = useZoomedVirtualAnchor(cellsRef, zoom, view.errorExplained === null ? null : explainedCellRect);
  let { cornerOfErrorsOffered } = view.grid;
  let [errorCornerLeft, errorCornerTop] = [cornerOfErrorsOffered?.left, cornerOfErrorsOffered?.top];
  let errorCornerRect = React.useMemo(
    () =>
      errorCornerLeft === undefined || errorCornerTop === undefined
        ? null
        : {
            x: gridBody.left + errorCornerLeft,
            y: gridBody.top + errorCornerTop,
            width: 0,
            height: 0,
          },
    [errorCornerLeft, errorCornerTop, gridBody.left, gridBody.top],
  );
  let errorCornerAnchor = useZoomedVirtualAnchor(cellsRef, zoom, errorCornerRect);
  let { pillOfFix } = view.grid;
  let { left: fixPillLeft, top: fixPillTop, width: fixPillWidth, height: fixPillHeight } = pillOfFix?.box ?? {};
  let fixPillRect = React.useMemo(
    () =>
      fixPillLeft === undefined || fixPillTop === undefined
        ? null
        : {
            x: gridBody.left + fixPillLeft,
            y: gridBody.top + fixPillTop,
            width: fixPillWidth ?? 0,
            height: fixPillHeight ?? 0,
          },
    [fixPillLeft, fixPillTop, fixPillWidth, fixPillHeight, gridBody.left, gridBody.top],
  );
  let fixPillAnchor = useZoomedVirtualAnchor(cellsRef, zoom, fixPillRect);
  let fixPillKey = pillOfFix?.key ?? null;
  let actableFixPillKey = isAnyLayerHeldBack ? null : fixPillKey;
  let gridCorner = React.useMemo(
    () => ({
      x: gridBody.left,
      y: gridBody.top,
      width: 0,
      height: 0,
    }),
    [gridBody.left, gridBody.top],
  );
  let overlaysOverGrid = useOverlayMeasurements(useZoomedVirtualAnchor(cellsRef, zoom, gridCorner), cellsRef);
  let gridOutsideOverlays = React.useMemo(
    () => overlayCutouts(view.grid, overlaysOverGrid, zoom, BLANK_CELL_WORDS_BY_PLATFORM === 'allByName'),
    [view.grid, overlaysOverGrid, zoom],
  );
  let onFixActedOn = React.useCallback(
    (act: FixPillAct) => {
      if (actableFixPillKey !== null)
        store.dispatch({
          kind: 'fixActedOn',
          act,
          pillOf: actableFixPillKey,
        });
    },
    [store, actableFixPillKey],
  );
  let fixPointer = useFixPointer(store, fixPillKey);
  let linkExplainedRect = view.linkExplained?.wordsBox ?? explainedCellRect;
  let linkExplainedAnchor = useZoomedVirtualAnchor(cellsRef, zoom, view.linkExplained === null ? null : linkExplainedRect);
  let formulaBarTextStartAnchor = React.useMemo(
    () => ({
      getBoundingClientRect() {
        let formulaBar = formulaBarRef.current;
        let style = formulaBar?.ownerDocument.defaultView?.getComputedStyle(formulaBar);
        if (formulaBar === null || style === undefined) return new DOMRect();
        let { left: barLeft, top: barTop, height: barHeight } = formulaBar.getBoundingClientRect();
        let insetLeft = Number.parseFloat(style.borderLeftWidth) + Number.parseFloat(style.paddingLeft);
        return new DOMRect(barLeft + insetLeft, barTop, 0, barHeight);
      },
    }),
    [],
  );
  let closeCalendar = React.useCallback(
    (ifStill?: Parameters<CalendarUnderCellProps['onGivenUp']>[0]) =>
      store.dispatch({
        kind: 'calendarClosed',
        ...(ifStill !== undefined && {
          ifStill,
        }),
      }),
    [store],
  );
  let chooseDay = React.useCallback<CalendarUnderCellProps['onDayChosen']>(
    (day, time) => {
      store.dispatch({
        kind: 'dayChosen',
        day,
        ...(time !== null && {
          time,
        }),
      });
    },
    [store],
  );
  let chooseTime = React.useCallback<CalendarUnderCellProps['onTimeChosen']>(
    (time, today, thenCalendar) => {
      store.dispatch({
        kind: 'timeChosen',
        time,
        today: today,
        thenCalendar,
      });
    },
    [store],
  );
  let onCalendarKeyDown = React.useCallback<CalendarUnderCellProps['onKeyDown']>(
    (event) => {
      if (isComposingKey(event.nativeEvent) || isAltShortcutKey(event)) return;
      let key = normalizedKeyEvent(event);
      let { mode: latestMode, viewOnlyBecause } = store.getView();
      let actWhileNavigating = keyActOf(NAVIGATING_MODE, key, null, 'leaves');
      let isTypingStart = actWhileNavigating?.kind === 'startEditing' && actWhileNavigating.text !== null && actWhileNavigating.text !== ' ';
      let isKeyOfEntry = actWhileNavigating?.kind === 'clearCells' || actWhileNavigating?.kind === 'selectActiveCellAlone';
      if (latestMode.kind === 'editing' && (isTypingStart || isKeyOfEntry))
        return activeEditorRef.current?.focus({
          preventScroll: true,
        });
      let act = keyActOf(latestMode, key, null, 'leaves');
      if (
        !(
          (act?.kind === 'startEditing' && act.text !== ' ') ||
          act?.kind === 'clearCells' ||
          (act?.kind === 'fill' && viewOnlyBecause === null) ||
          act?.kind === 'undoOrRedo' ||
          act?.kind === 'formatCells' ||
          act?.kind === 'drawOuterBorders' ||
          act?.kind === 'askForMenu'
        )
      )
        return;
      event.preventDefault();
      store.dispatch({
        kind: 'keyPressed',
        ...key,
      });
    },
    [store],
  );
  let isColumnWidthFieldOpen = view.menu?.holds === 'columnWidthField';
  let chooseColumnWidth = React.useCallback<ColumnWidthDialogProps['onWidthChosen']>(
    (widthInPixels) => {
      store.dispatch({
        kind: 'columnWidthChosen',
        widthInPixels,
      });
    },
    [store],
  );
  let chooseCellsToSort = React.useCallback(
    (chosen: CellsToSortChosen['chosen']) => {
      store.dispatch({
        kind: 'cellsToSortChosen',
        chosen,
        ...(likelyHasKeyboard()
          ? {}
          : {
              isWithNoKeyboard: true,
            }),
      });
    },
    [store],
  );
  let isRowHeightFieldOpen = view.menu?.holds === 'rowHeightField';
  let chooseRowHeight = React.useCallback<RowHeightDialogProps['onHeightChosen']>(
    (chosen) => {
      store.dispatch({
        kind: 'rowHeightChosen',
        chosen,
      });
    },
    [store],
  );
  let chooseProtection = React.useCallback<ProtectionDialogProps['onChosen']>(
    (chosen) => {
      store.dispatch({
        kind: 'protectionChosen',
        chosen,
      });
    },
    [store],
  );
  let chooseDefaultAndLimits = React.useCallback<DefaultAndLimitsDialogProps['onChosen']>(
    (chosen) => {
      store.dispatch({
        kind: 'defaultAndLimitsChosen',
        chosen,
      });
    },
    [store],
  );
  let typeCustomNumberFormat = React.useCallback<CustomNumberFormatDialogProps['onTyped']>(
    (pattern, isOfUndoOrRedo) =>
      store.dispatch({
        kind: 'customNumberFormatTyped',
        pattern,
        ...(isOfUndoOrRedo && {
          isOfUndoOrRedo,
        }),
      }),
    [store],
  );
  let enterCustomNumberFormat = React.useCallback<CustomNumberFormatDialogProps['onEntered']>(
    () =>
      store.dispatch({
        kind: 'customNumberFormatEntered',
      }),
    [store],
  );
  let dropCustomNumberFormat = React.useCallback(
    () =>
      store.dispatch({
        kind: 'customNumberFormatDropped',
      }),
    [store],
  );
  let escapeCustomNumberFormat = React.useCallback(
    () =>
      store.dispatch({
        kind: 'customNumberFormatEscaped',
      }),
    [store],
  );
  let askAgentForNumberFormat = React.useCallback<CustomNumberFormatDialogProps['onAgentAsked']>(
    () =>
      store.dispatch({
        kind: 'agentAskedForNumberFormat',
      }),
    [store],
  );
  let answerPasteThatWaits = React.useCallback(
    (nth: number, isToBePasted: boolean) =>
      store.dispatch({
        kind: 'pasteThatWaitsAnswered',
        nth,
        isToBePasted,
      }),
    [store],
  );
  let { timeZone, locale, examplesOfNumberFormats } = view;
  let dateExample = React.useMemo(
    () => ({
      locale,
      march15: exampleOfChoice(examplesOfNumberFormats, 'date'),
    }),
    [locale, examplesOfNumberFormats],
  );
  let leaveEntryIfEditing = React.useCallback(() => {
    if (store.getView().mode.kind === 'editing')
      store.dispatch({
        kind: 'entryLeft',
      });
  }, [store]);
  let askNamedRanges = React.useCallback(
    (isToAdd: boolean) => {
      store.dispatch({
        kind: 'namedRangesAsked',
        isToAdd,
      });
    },
    [store],
  );
  let workbookSettings = React.useMemo(
    () => ({
      locale,
      examples: examplesOfNumberFormats,
      onLocaleAsked: () => {
        store.dispatch({
          kind: 'pickForWorkbookAsked',
          of: 'locale',
        });
      },
      timeZone,
      onTimeZoneAsked: () => {
        store.dispatch({
          kind: 'pickForWorkbookAsked',
          of: 'timeZone',
          nameInBrowser: browserTimeZone(),
        });
      },
    }),
    [store, locale, examplesOfNumberFormats, timeZone],
  );
  let pickForWorkbook = React.useCallback<LocaleTimeZoneDialogProps['onPicked']>(
    (of, value) =>
      store.dispatch({
        kind: 'pickedForWorkbook',
        of,
        value,
      }),
    [store],
  );
  let enterPickForWorkbook = React.useCallback(
    () =>
      store.dispatch({
        kind: 'pickForWorkbookEntered',
      }),
    [store],
  );
  let dropPickForWorkbook = React.useCallback(
    () =>
      store.dispatch({
        kind: 'pickForWorkbookDropped',
      }),
    [store],
  );
  let answerImportQuestion = React.useCallback<ImportDialogProps['onAnswered']>(
    (questionId, optionIndex) =>
      store.dispatch({
        kind: 'importQuestionAnswered',
        questionId,
        optionIndex,
      }),
    [store],
  );
  let changeImportByHand = React.useCallback<ImportDialogProps['onChangedByHand']>(
    (change) =>
      store.dispatch({
        kind: 'importChangedByHand',
        change: change,
      }),
    [store],
  );
  let askImportKinds = React.useCallback<ImportDialogProps['onKindsWanted']>(
    (columnIndex) =>
      store.dispatch({
        kind: 'importKindsAskedFor',
        columnIndex: columnIndex,
      }),
    [store],
  );
  let sendImportWish = React.useCallback<ImportDialogProps['onWished']>(
    (wish) =>
      store.dispatch({
        kind: 'importWishSent',
        wish: wish,
      }),
    [store],
  );
  let askImportPlanAgain = React.useCallback(
    () =>
      store.dispatch({
        kind: 'importPlanAskedAgain',
      }),
    [store],
  );
  let stopAwaitingImportPlan = React.useCallback(
    () =>
      store.dispatch({
        kind: 'importPlanAwaitedNoLonger',
      }),
    [store],
  );
  let confirmImport = React.useCallback(
    (plansHeardCount: number) =>
      store.dispatch({
        kind: 'importConfirmed',
        plansHeardCount,
      }),
    [store],
  );
  let noteDialogReturn = React.useCallback<ImportDialogProps['onCaretOwed']>((returnTo) => {
    focusLostToNothingRef.current = returnTo;
    isDialogOwedCaretRef.current = true;
    fieldLeftForMenuRef.current = null;
  }, []);
  let shutXlsxFileDialog = React.useCallback(() => {
    store.dispatch({
      kind: 'xlsxFileDialogShut',
    });
  }, [store]);
  let leaveGroupMargin = React.useCallback(() => {
    if (((cellsRef.current?.ownerDocument.activeElement ?? null)?.closest('.sheet-group-margin') ?? null) !== null) focusCaret();
  }, [focusCaret]);
  let onGroupMarkPressed = React.useCallback<GroupMarginProps['onMarkPressed']>(
    (of, { groupIds, isCollapsed }) => {
      store.dispatch({
        kind: 'groupMarkPressed',
        of,
        groupIds,
        isToCollapse: !isCollapsed,
      });
      leaveGroupMargin();
    },
    [store, leaveGroupMargin],
  );
  let chooseGroupLevel = React.useCallback(
    (of: GroupLevelChosen['of'], level: number, choice: ChoiceMadeIn = NO_CHOSEN_IN) => {
      store.dispatch({
        kind: 'groupLevelChosen',
        of,
        level,
        ...choice,
      });
      leaveGroupMargin();
    },
    [store, leaveGroupMargin],
  );
  let openLinkFromMenu = React.useCallback<CellContextMenuProps['onLinkOpened']>(
    (linkUrl) => {
      openLink(linkUrl, 'typed');
      focusCaret();
    },
    [openLink, focusCaret],
  );
  let chooseComment = React.useCallback(() => {
    store.dispatch({
      kind: 'commentChosen',
      chosenIn: 'menu',
    });
    noteCommentChosen();
  }, [store, noteCommentChosen]);
  let askWhetherAgentCanBeSent = React.useCallback(() => commentsOfHost.askWhetherAgentCanBeSent(), [commentsOfHost]);
  React.useEffect(() => commentsOfHost.askWhetherAgentCanBeSent(), [commentsOfHost]);
  let couldSendToAgent = React.useCallback(() => commentsOfHost.couldSendToAgentWhenLastAnswered(), [commentsOfHost]);
  let chooseCommentForAgent = React.useCallback(() => {
    store.dispatch({
      kind: 'commentChosen',
      isForAgent: true,
      chosenIn: 'menu',
    });
    noteCommentChosen();
  }, [store, noteCommentChosen]);
  let commentInsteadOfChat = (cells: Pick<SelectionForAgent, 'sheetNumber' | 'range'>, wereKeysKeptOff: boolean) => {
    let latestView = store.getView();
    if (latestView.mode.kind !== 'navigating') return false;
    let offers = {
      isOfRightClick: !isCoarsePointerNow() && latestView.viewOnlyBecause === null,
      isChatToBeHad: chatWithAgent.isToBeHad(),
      isCommentOffered: latestView.isCommentOffered,
      doCellsShowError: doesSelectionShowError(latestView),
      couldCommentGoToAgent: couldSendToAgent(),
    };
    let isCaretLeftOnBody = isCaretLeftToBox() && document.hasFocus() && getActiveElement() === document.body;
    let where = {
      selected: latestView.selectionByAddress,
      place: isCaretLeftOnBody ? 'inCells' : whereIsFocus(),
      isInMenuThatPressShut: latestView.menu === null && (getActiveElement()?.closest(`[${MENU_ON_CELLS_ATTRIBUTE}]`) ?? null) !== null,
      hasWaitLasted: wereKeysKeptOff,
      isEventUnfinished: !store.isNextEventHandledAtOnce(),
      areCellsInView: (latestView.grid.selectionBox ?? latestView.grid.activeCellBox) !== null,
    };
    if (!isCommentAskOfSelectionLit(offers, cells, where)) return false;
    store.dispatch({
      kind: 'commentChosen',
      isForAgent: true,
    });
    noteCommentChosen();
    return true;
  };
  let askCopyOrCutFromMenu = React.useCallback<CellContextMenuProps['onCopyOrCutChosen']>(
    (asked) => {
      store.dispatch({
        kind: 'menuClosed',
      });
      if (clipboard.askBrowserToCopyOrCutCells(asked)) return;
      lastFocusedByKeyRef.current = null;
      store.dispatch({
        kind: 'copyRefused',
        asked,
        keyInstead: likelyHasKeyboard() ? PRIMARY_MODIFIER_NAME : null,
      });
    },
    [store, clipboard],
  );
  let chooseChartCopy = React.useCallback(() => {
    store.dispatch({
      kind: 'menuClosed',
    });
    let doc = cellsRef.current?.ownerDocument;
    if (doc === undefined || !wasExecCommandHandled(doc, 'copy'))
      store.dispatch({
        kind: 'copyRefused',
        asked: 'copy',
        keyInstead: likelyHasKeyboard() ? PRIMARY_MODIFIER_NAME : null,
      });
  }, [store]);
  let pasteFromMenu = React.useCallback<CellContextMenuProps['onPasteChosen']>(
    (asked) => {
      let pasteEvent = pasteOfLastPutHere(clipboard, asked);
      if (pasteEvent === null) return;
      store.dispatch({
        kind: 'menuClosed',
      });
      store.dispatch(pasteEvent);
    },
    [store, clipboard],
  );
  let toggleFormulasShown = React.useCallback(
    () =>
      store.dispatch({
        kind: 'formulasShownToggled',
      }),
    [store],
  );
  let chooseDensity = React.useCallback<RowHeightDialogProps['onDensityChosen']>(
    (chosenDensity) => {
      store.dispatch({
        kind: 'densityChosen',
        density: chosenDensity,
      });
      store.onceEventsAreFinished(() => {
        if (store.getView().density === chosenDensity) storeDensity(chosenDensity);
      });
    },
    [store],
  );
  let chooseUndoOrRedo = React.useCallback<ViewMenuProps['onUndoOrRedoChosen']>(
    (direction) =>
      store.dispatch({
        kind: 'undoOrRedoChosen',
        direction,
      }),
    [store],
  );
  let askListOfKeys = React.useCallback(() => {
    focusBeforeKeysListRef.current = null;
    placementBeforeKeysListRef.current = null;
    store.dispatch({
      kind: 'listOfKeysAsked',
    });
  }, [store]);
  let shutListOfKeys = React.useCallback(
    () =>
      store.dispatch({
        kind: 'listOfKeysShut',
      }),
    [store],
  );
  let chooseCellHistoryScope = React.useCallback(
    (scope: CellHistoryScope) =>
      store.dispatch({
        kind: 'cellHistoryScopeChosen',
        scope,
      }),
    [store],
  );
  let askCellHistoryAgain = React.useCallback(
    () =>
      store.dispatch({
        kind: 'cellHistoryAskedAgain',
      }),
    [store],
  );
  let lookAtCellHistoryAgain = React.useCallback(
    () =>
      store.dispatch({
        kind: 'cellHistoryLookedAtAgain',
      }),
    [store],
  );
  let shutCellHistory = React.useCallback(
    () =>
      store.dispatch({
        kind: 'cellHistoryShut',
      }),
    [store],
  );
  let shutOwnFilterList = React.useCallback(
    () =>
      dispatchToOwnFilterList({
        kind: 'ownFilterListShut',
      }),
    [dispatchToOwnFilterList],
  );
  let removeOwnFilterLine = React.useCallback<OwnFilterBarViewProps['onLineRemoved']>(
    (tableKey, asks) =>
      dispatchToOwnFilterList({
        kind: 'ownFilterLineRemoved',
        tableKey,
        asks,
      }),
    [dispatchToOwnFilterList],
  );
  let removeOwnSort = React.useCallback<OwnFilterBarViewProps['onSortRemoved']>(
    (tableKey) =>
      dispatchToOwnFilterList({
        kind: 'ownSortRemoved',
        tableKey,
      }),
    [dispatchToOwnFilterList],
  );
  let setOwnSort = React.useCallback<OwnFilterBarViewProps['onSortSet']>(
    (tableKey, by, then) => {
      if (store.getView().mode.kind === 'editing')
        store.dispatch({
          kind: 'entryLeft',
        });
      dispatchToOwnFilterList({
        kind: 'ownSortSet',
        tableKey,
        by,
      });
      if (then !== undefined) store.lookOnceEventsAreFinished(then);
    },
    [store, dispatchToOwnFilterList],
  );
  let makeOwnSortForEveryone = React.useCallback(
    (tableKey: string) => {
      store.dispatch({
        kind: 'ownSortMadeForEveryone',
        tableKey,
        ...(likelyHasKeyboard()
          ? {}
          : {
              isWithNoKeyboard: true,
            }),
      });
      focusCaret();
    },
    [store, focusCaret],
  );
  let mayNamedViewsChange = view.viewOnlyBecause === null;
  let actsOnNamedViews = React.useMemo<Omit<NamedViewsMenuProps, 'views'>>(
    () => ({
      onPicked: (tableKey, namedViewId) => {
        store.dispatch({
          kind: 'namedViewPicked',
          tableKey,
          namedViewId,
        });
      },
      onChanged: mayNamedViewsChange
        ? (tableKey, change) =>
            store.dispatch({
              kind: 'namedViewsChanged',
              tableKey,
              change,
            })
        : null,
      onOpenChange: onNamedViewsLayerOpenChange,
    }),
    [store, mayNamedViewsChange, onNamedViewsLayerOpenChange],
  );
  let clearOwnFilters = React.useCallback(
    (of: OwnFiltersCleared['of'], choice: ChoiceMadeIn = NO_CHOSEN_IN) =>
      dispatchToOwnFilterList({
        kind: 'ownFiltersCleared',
        of,
        ...choice,
      }),
    [dispatchToOwnFilterList],
  );
  let clearOwnFiltersOfSheet = React.useCallback<OwnFilterBarViewProps['onCleared']>(
    (sheetId, tableKeyKept) => {
      if (tableKeyKept === null)
        return clearOwnFilters({
          sheetId,
        });
      for (let { key: tableKey, sort } of store.ownFilters().get(sheetId) ?? []) {
        if (tableKey === tableKeyKept) continue;
        if (sort !== null) removeOwnSort(tableKey);
        clearOwnFilters({
          tableKey,
        });
      }
      return;
    },
    [store, clearOwnFilters, removeOwnSort],
  );
  let isTableFormatKeptOffRef = React.useRef(false);
  let chooseFormatAsTable = React.useCallback<CellContextMenuProps['onFormatAsTableChosen']>(
    (isOn) => {
      let kept = isTableFormatKeptOffRef.current ? null : readTablesNotFormatted();
      store.dispatch({
        kind: 'formatAsTableChosen',
        chosenIn: 'menu',
        isOn,
        kept,
      });
    },
    [store],
  );
  let tablesNotFormattedSeenRef = React.useRef(view.tablesNotFormatted);
  React.useEffect(() => {
    if (view.tablesNotFormatted === tablesNotFormattedSeenRef.current) return;
    tablesNotFormattedSeenRef.current = view.tablesNotFormatted;
    isTableFormatKeptOffRef.current = !writeTablesNotFormatted(view.tablesNotFormatted);
  }, [view.tablesNotFormatted]);
  let refreshOwnFilters = React.useCallback<OwnFilterBarViewProps['onRefreshed']>(
    (sheetId) =>
      store.dispatch({
        kind: 'ownFiltersRefreshed',
        sheetId,
      }),
    [store],
  );
  let lookAtOwnFiltersAgain = React.useCallback<OwnFilterBarViewProps['onLookAgain']>(
    (sheetId) =>
      store.dispatch({
        kind: 'ownFiltersLookedAtAgain',
        sheetId,
      }),
    [store],
  );
  let askOwnFilterList = React.useCallback(
    (tableKey: string, c: ColumnId) =>
      store.dispatch({
        kind: 'ownFilterListAsked',
        tableKey,
        c,
        today: todayDate(),
      }),
    [store],
  );
  const [filterListOpener, setFilterListOpener] = React.useState<FilterListOpener | null>(null);
  let onFilterButtonPressed = React.useCallback(
    ({ tableKey, r, c, isOfFoundTable, isListOpen }: FilterButtonPressed) => {
      if (isListOpen && store.getView().ownFilterList !== null) return shutOwnFilterList();
      setFilterListOpener(null);
      if (!isOfFoundTable) return askOwnFilterList(tableKey, c);
      if (store.getView().rowsAskedFor !== null) onMenuOpenChange('sort', false, null);
      return isListOpen
        ? undefined
        : onMenuOpenChange('sort', true, null, {
            r,
            c,
          });
    },
    [store, askOwnFilterList, shutOwnFilterList, onMenuOpenChange],
  );
  let openFilterListAt = React.useCallback<OwnFilterBarViewProps['onColumnAsked']>(
    (tableKey, c, opener) => {
      let chip = opener?.closest('li') ?? null;
      let { ownFilterList } = store.getView();
      if (chip !== null && ownFilterList?.tableKey === tableKey && ownFilterList.c === c) return shutOwnFilterList();
      let rect = (chip ?? opener ?? cellsRef.current)?.getBoundingClientRect() ?? new DOMRect();
      setFilterListOpener({
        isChip: chip !== null,
        anchor: {
          getBoundingClientRect: () => rect,
        },
        tableKey,
        c,
      });
      askOwnFilterList(tableKey, c);
      store.lookOnceEventsAreFinished(() => {
        if (store.getView().ownFilterList === null) setFilterListOpener(null);
      });
    },
    [store, askOwnFilterList, shutOwnFilterList],
  );
  let onFilterListAct = React.useCallback<OwnFilterListActs>(
    (act) => {
      store.dispatch({
        kind: 'ownFilterListActedIn',
        act,
      });
    },
    [store],
  );
  let chooseFilterListSort = React.useCallback(
    (direction: SortDirection) => {
      store.dispatch({
        kind: 'ownFilterListSortChosen',
        direction,
        ...(likelyHasKeyboard()
          ? {}
          : {
              isWithNoKeyboard: true,
            }),
      });
    },
    [store],
  );
  let forgetClosedFilterListOpener = React.useCallback(() => {
    if (store.getView().ownFilterList === null) setFilterListOpener(null);
  }, [store]);
  let onPartKeyDown = React.useCallback(
    (event: React.KeyboardEvent<Element>, part: PagePart, layer: HeldBackLayer | null, cellsTarget: HTMLElement | null = null) => {
      let key = normalizedKeyEvent(event);
      let isInLayer = isKeyForLayer(event, layer);
      if (key.key === 'F6' && !key.isAltHeld && (key.isRepeat || isInLayer)) event.preventDefault();
      let focusMove = isInLayer ? null : focusMoveOfKey(key);
      if (focusMove === null) return;
      if (focusMove === 'cells')
        (cellsTarget ?? getTypingTargetElement())?.focus({
          preventScroll: true,
        });
      else if (!moveCaretTo(part, focusMove === 'nextPart' ? 1 : -1)) return;
      if (focusMove !== 'cells' || !store.getView().isCommentModeOn) event.preventDefault();
      if (part === 'formatTools' && focusMove === 'cells')
        store.dispatch({
          kind: 'contextBarLeftByKey',
        });
    },
    [store, moveCaretTo, isKeyForLayer, getTypingTargetElement],
  );
  let onToolsKeyDownForCells = React.useCallback(
    (event: React.KeyboardEvent<Element>, layer: HeldBackLayer | null, actKind: KeyAct['kind'] | null, isFromInputAllowed = false) => {
      let isInInput = event.target instanceof HTMLInputElement && !isFromInputAllowed;
      if (
        (event.defaultPrevented && !isAlignRightKey(event, IS_APPLE_PLATFORM)) ||
        isInInput ||
        isKeyForLayer(event, layer)
      )
        return;
      let key = normalizedKeyEvent(event);
      let placementId = keyActOf(store.getView().mode, key, null, 'leaves')?.kind;
      let keyActKind = placementId === 'drawOuterBorders' ? 'formatCells' : placementId;
      if (keyActKind === undefined || (keyActKind !== 'undoOrRedo' && keyActKind !== actKind)) return;
      event.preventDefault();
      store.dispatch({
        kind: 'keyPressed',
        ...key,
      });
    },
    [store, isKeyForLayer],
  );
  let returnFocusIfOnBody = React.useCallback(() => {
    let active = cellsRef.current?.ownerDocument.activeElement ?? null;
    if (active === active?.ownerDocument.body) focusCaret();
  }, [focusCaret]);
  let watchCaretLeaving = React.useCallback(() => {
    let timesBefore = focusTrackerRef.current?.timesCaretLeft();
    return () => focusTrackerRef.current?.timesCaretLeft() !== timesBefore;
  }, []);
  let openPersonActions = React.useCallback(() => {
    let hasCaretLeft = watchCaretLeaving();
    store.onceEventsAreFinished(() => {
      if (hasCaretLeft()) return;
      askPersonActions(store.getView().mode).forEach((event) => store.dispatch(event));
    });
  }, [store, watchCaretLeaving]);
  let returnFocusToEntry = React.useCallback(() => {
    let { mode: latestMode } = store.getView();
    if (latestMode.kind !== 'editing') return;
    let entryElement = (latestMode.typingIn === 'cell' ? activeEditorRef : formulaBarRef).current;
    let active = entryElement?.ownerDocument.activeElement ?? null;
    if (active === entryElement) return;
    if (isPageLeftWithoutPointer()) {
      isEditKeptOnBlurRef.current = true;
      if (functionsButtonRef.current?.contains(active) === true) blurQuietly(active);
      return;
    }
    isFocusingFieldRef.current = true;
    try {
      entryElement?.focus({
        preventScroll: true,
      });
    } finally {
      isFocusingFieldRef.current = false;
    }
  }, [store, isPageLeftWithoutPointer, blurQuietly]);
  let askAllFunctions = React.useCallback(() => {
    let hasCaretLeft = watchCaretLeaving();
    store.onceEventsAreFinished(() => {
      if (hasCaretLeft()) return;
      let { mode: latestMode } = store.getView();
      if (latestMode.kind === 'editing' && !isFormulaText(latestMode.text))
        store.dispatch({
          kind: 'entryLeft',
        });
      store.dispatch({
        kind: 'allFunctionsAskedFor',
      });
      store.lookOnceEventsAreFinished(() => {
        if (hasCaretLeft()) return;
        ReactDOM.flushSync(() => {
          return;
        });
        returnFocusToEntry();
      });
    });
  }, [store, returnFocusToEntry, watchCaretLeaving]);
  let onFunctionsButtonKeyDown = React.useCallback(
    (event: React.KeyboardEvent<HTMLSpanElement>) => {
      tabIntoFormulaBar(event, 'functionsButton');
      onPartKeyDown(event, 'functionsButton', null);
    },
    [onPartKeyDown, tabIntoFormulaBar],
  );
  let onAddressKeyDown = React.useCallback(
    (event: React.KeyboardEvent<HTMLSpanElement>) => {
      let isOnLastControl = event.target === [...event.currentTarget.querySelectorAll(':is(button,input)')].at(-1);
      if (functionsButtonRef.current === null && isOnLastControl) tabIntoFormulaBar(event, 'functionsButton');
      onPartKeyDown(event, 'address', 'ofNamedRanges');
    },
    [onPartKeyDown, tabIntoFormulaBar],
  );
  let onFunctionListKeyDown = React.useCallback(
    (event: React.KeyboardEvent<HTMLSpanElement>) => {
      if (event.key !== 'Escape' || store.getView().functionList === null) return;
      event.preventDefault();
      event.stopPropagation();
      store.dispatch({
        kind: 'functionListShut',
      });
      returnFocusToEntry();
    },
    [store, returnFocusToEntry],
  );
  let onFormatToolsKeyDown = React.useCallback((event: React.KeyboardEvent<HTMLDivElement>) => onPartKeyDown(event, 'formatTools', null), [onPartKeyDown]);
  let onUndoOfTurnKeyDown = React.useCallback((event: React.KeyboardEvent<HTMLDivElement>) => onPartKeyDown(event, 'undoOfTurn', null), [onPartKeyDown]);
  let onToolbarKeyDown = React.useCallback<FormattingToolbarProps['onKeyDown']>(
    (event) => {
      onPartKeyDown(event, 'formatTools', 'ofToolbar');
      let isFormatOfSelectionShown = store.getView().formatOfSelection !== null;
      onToolsKeyDownForCells(event, 'ofToolbar', isFormatOfSelectionShown ? 'formatCells' : null);
      if (!event.defaultPrevented && !isKeyForLayer(event, 'ofToolbar'))
        openLinkFromKey(event, normalizedKeyEvent(event), store.getView(), linkOpener, false);
    },
    [onPartKeyDown, onToolsKeyDownForCells, isKeyForLayer, store, linkOpener],
  );
  let onSheetsTabsKeyDown = React.useCallback<SheetPickerProps['onKeyDown']>(
    (event) => {
      onPartKeyDown(event, 'sheets', 'ofSheets');
      onToolsKeyDownForCells(event, 'ofSheets', null);
    },
    [onPartKeyDown, onToolsKeyDownForCells],
  );
  let onSheetsBarKeyDown = React.useCallback(
    (event: React.KeyboardEvent<HTMLElement>) => {
      onPartKeyDown(event, 'sheets', null);
      onToolsKeyDownForCells(event, null, null);
    },
    [onPartKeyDown, onToolsKeyDownForCells],
  );
  let onOwnFilterBarKeyDown = React.useCallback<OwnFilterBarViewProps['onKeyDown']>(
    (event) => {
      onPartKeyDown(event, 'ownFilterBar', 'ofNamedViews');
      onToolsKeyDownForCells(event, 'ofNamedViews', null);
    },
    [onPartKeyDown, onToolsKeyDownForCells],
  );
  let onPivotTableBarKeyDown = React.useCallback(
    (event: React.KeyboardEvent) => {
      onPartKeyDown(event, 'pivotTableBar', null);
      onToolsKeyDownForCells(event, null, null);
    },
    [onPartKeyDown, onToolsKeyDownForCells],
  );
  let onChangesBarKeyDown = React.useCallback(
    (event: React.KeyboardEvent) => {
      onPartKeyDown(event, 'changesBar', null);
      onToolsKeyDownForCells(event, null, null);
    },
    [onPartKeyDown, onToolsKeyDownForCells],
  );
  let changesBarActs = React.useMemo(
    () => ({
      onReset: ({ key }: ScenarioRowShared) =>
        store.dispatch({
          kind: 'changeInInteractiveResetChosen',
          keyOfChange: key,
          ...newInteractiveSitting(),
        }),
      onUndone: () =>
        store.dispatch({
          kind: 'reversalInInteractiveAsked',
          reversal: 'undoOfAll',
        }),
      onGoneTo: ({ cell: { sheetId, address } }: ScenarioRowShared) => {
        store.dispatch({
          kind: 'cellsLinkedTo',
          place: {
            sheetId,
            ranges: [address],
          },
        });
        focusCaret();
      },
      onSaved: () =>
        store.dispatch({
          kind: 'interactiveSaveAsDefaultChosen',
        }),
    }),
    [store, focusCaret],
  );
  let updatePivotTableOutOfDate = React.useCallback(() => {
    let { pivotTableOutOfDate: outOfDate } = store.getView();
    if (outOfDate === null) return;
    let { at: of, isTableClear } = outOfDate;
    store.dispatch(
      isTableClear
        ? {
            kind: 'pivotTableUpdateAsked',
            of,
          }
        : {
            kind: 'pivotTableAsked',
            nameOfNewSheet: pivotTableMessages.nameOfNewSheet(),
            of,
          },
    );
    focusCaret();
  }, [store, focusCaret]);
  let onConnectedTableBarKeyDown = React.useCallback(
    (event: React.KeyboardEvent) => {
      onPartKeyDown(event, 'connectedTableBar', null);
      onToolsKeyDownForCells(event, null, null);
    },
    [onPartKeyDown, onToolsKeyDownForCells],
  );
  let connectedTableActs = React.useMemo(() => {
    let act = (kind: 'refreshAsked' | 'refusalOfRefreshSentAway' | 'sourcePaneToggled') => {
      store.dispatch({
        kind,
      });
      if (kind !== 'sourcePaneToggled') focusCaret();
    };
    return {
      refresh: () => act('refreshAsked'),
      sendRefusalAway: () => act('refusalOfRefreshSentAway'),
      toggleSource: () => act('sourcePaneToggled'),
    };
  }, [store, focusCaret]);
  let answerCallToConfirm = React.useCallback(
    (nth: number, isToRun: boolean) =>
      store.dispatch({
        kind: 'callToConfirmAnswered',
        nth,
        isToRun,
      }),
    [store],
  );
  let { connectedTableBar } = view;
  let isRefreshOfferedNow =
    React.useSyncExternalStore(isRefreshOffered.onChanged, isRefreshOffered.now, isRefreshOffered.now) && view.viewOnlyBecause === null;
  let areTablesAwaited = (connectedTableBar?.tablesAwaited ?? null) !== null;
  let haveTablesBeenAwaitedLong = useIsTrueForVisibleMs(areTablesAwaited, VIEW_SETTLE_MS);
  let isConnectedTableStandSaid = !areTablesAwaited || connectedTableBar?.stands.kind !== 'loadingRows' || haveTablesBeenAwaitedLong;
  let connectedTableStandsWords = React.useMemo(
    () =>
      connectedTableBar === null
        ? []
        : connectedTableStandsWordParts(
            connectedTableBar.stands.kind === 'refreshing' && !connectedTableBar.hasBeenFetched
              ? {
                  kind: 'loadingRows',
                }
              :connectedTableBar.stands, connectedTableBar.connector ?? '', isRefreshOfferedNow),
    [connectedTableBar, isRefreshOfferedNow],
  );
  let onFiguresKeyDown = React.useCallback(
    (event: React.KeyboardEvent<HTMLElement>) => {
      onPartKeyDown(event, 'sheets', 'ofFigures');
      onToolsKeyDownForCells(event, 'ofFigures', null);
    },
    [onPartKeyDown, onToolsKeyDownForCells],
  );
  let onSidePaneKeyDown = React.useCallback<ConditionalFormattingPaneProps['onKeyDownInPane']>(
    (event) => {
      if (isAddressComposing(event.nativeEvent)) return;
      let isToCells = focusMoveOfKey(normalizedKeyEvent(event)) === 'cells' && !isKeyForLayer(event, null);
      let { conditionalFormats: latestConditionalFormats, isCommentModeOn } = store.getView();
      if (isToCells && latestConditionalFormats?.doesEscapeStepBack === true) {
        if (!isCommentModeOn) event.preventDefault();
        return store.dispatch({
          kind: 'conditionalFormatsActedIn',
          act: {
            kind: 'stepBack',
          },
        });
      }
      onPartKeyDown(event, 'sidePane', null, getLastFocusedByKey());
      let isNothingTyped = !store.getView().isSomethingTypedInSidePane;
      if (isToCells && isNothingTyped) return shutSidePane();
      if (isToCells)
        getTypingTargetElement()?.focus({
          preventScroll: true,
        });
      if (isNothingTyped) onToolsKeyDownForCells(event, null, null, true);
      return;
    },
    [store, onPartKeyDown, onToolsKeyDownForCells, isKeyForLayer, shutSidePane, getLastFocusedByKey, getTypingTargetElement],
  );
  let onViewToolsKeyDown = React.useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>, part: PagePart) => {
      tabIntoFormulaBar(event, 'viewTools');
      onPartKeyDown(event, part, 'ofZoom');
      if (!isAltShortcutKey(event)) onToolsKeyDownForCells(event, 'ofZoom', 'showOrHideFormulas');
    },
    [onPartKeyDown, onToolsKeyDownForCells, tabIntoFormulaBar],
  );
  let chooseCellFormat = React.useCallback(
    (choice: FormatCommand) => {
      if (isFormatChoiceKeepingEntrySelection(choice)) leaveEntryKeepingSelection();
      if ('toggle' in choice) giveEntryBoxToFormat(store, entryFieldRefs);
      if ('list' in choice) giveEntryBoxOfItsOwn(store, entryFieldRefs);
      store.dispatch({
        kind: 'cellFormatChosen',
        choice,
        chosenIn: 'toolbar',
        ...caretInEntryPatch(store.getView().mode, entryFieldRefs),
      });
      returnFocusIfOnBody();
    },
    [store, entryFieldRefs, leaveEntryKeepingSelection, returnFocusIfOnBody],
  );
  let chooseCellFormatAtFoot = React.useCallback<FormattingToolbarProps['onFormatChosen']>(
    (choice) => {
      chooseCellFormat(choice);
    },
    [chooseCellFormat],
  );
  let insertCellControlFromToolbar = React.useCallback<FormattingToolbarProps['onInsertChosen']>(
    (control) =>
      insertCellControl(control, {
        onToolUsed: () => {},
        onFormatChosen: chooseCellFormat,
        onPersonChosen: openPersonActions,
      }),
    [chooseCellFormat, openPersonActions],
  );
  let askConditionalFormats = React.useCallback<FormattingToolbarProps['onConditionalFormatsAsked']>(
    (by) => {
      if (by === 'menu') {
        contextBarMenuOpenedByRef.current = null;
        return makeContextBarMenuHandlers().onRulesAskedByRow('toolbar', false);
      }
      store.dispatch({
        kind: 'conditionalFormatsAsked',
        by,
      });
    },
    [store, makeContextBarMenuHandlers],
  );
  let { conditionalFormats } = view;
  let conditionalFormatsInMenu = conditionalFormats?.drawnAs === 'menu' ? conditionalFormats : null;
  let suggestRulesInMenu = React.useCallback(() => {
    if (menuAt !== null)
      store.dispatch({
        kind: 'rulesSuggestedInMenu',
        menuAt,
      });
  }, [store, menuAt]);
  let onConditionalFormatsActFromCard = React.useCallback(
    (act: RulesPaneAction) => {
      onConditionalFormatsAct(act);
    },
    [onConditionalFormatsAct],
  );
  let chooseBorders = React.useCallback(
    (choice: BorderChoice) =>
      store.dispatch({
        kind: 'bordersChosen',
        choice,
      }),
    [store],
  );
  let chooseMergeChange = React.useCallback<FormattingToolbarProps['onMergeChangeChosen']>(
    (change) => {
      store.dispatch({
        kind: 'mergeChangeChosenInToolbar',
        change,
      });
      returnFocusIfOnBody();
    },
    [store, returnFocusIfOnBody],
  );
  let setCheckboxesInToolbar = React.useCallback<FormattingToolbarProps['onCheckboxesSet']>(
    (isChecking) => {
      store.dispatch({
        kind: 'checkboxesSetInToolbar',
        isChecking,
      });
      returnFocusIfOnBody();
    },
    [store, returnFocusIfOnBody],
  );
  let setCheckboxesOfCellTypes = React.useCallback(
    (isChecking: boolean) => {
      store.dispatch({
        kind: 'checkboxesSetInToolbar',
        isChecking,
      });
      returnFocusIfOnBody();
    },
    [store, returnFocusIfOnBody],
  );
  let chooseSheetChangeInToolbar = React.useCallback<FormattingToolbarProps['onSheetChangeChosen']>(
    (change) => {
      store.dispatch({
        kind: 'sheetChangeChosen',
        change,
        chosenIn: 'toolbar',
        ...(likelyHasKeyboard()
          ? {}
          : {
              isWithNoKeyboard: true,
            }),
      });
      returnFocusIfOnBody();
    },
    [store, returnFocusIfOnBody],
  );
  let askSortOfSheet = React.useCallback(() => {
    store.dispatch({
      kind: 'sortPaneAsked',
      of: 'sheet',
    });
  }, [store]);
  let actOnRowsAskedFor = React.useCallback<SortFilterCardListProps['onAct']>(
    (act) => {
      if (act.kind !== 'take' && act.kind !== 'takeAnswer' && act.kind !== 'takeNamedView')
        return store.dispatch({
          kind: 'rowsAskedForActedOn',
          act,
        });
      store.dispatch({
        kind: 'rowsAskedForActedOn',
        act:
          likelyHasKeyboard() || act.kind === 'takeNamedView'
          ? act
          : {
              ...act,
              isWithNoKeyboard: true,
            },
      });
      return returnFocusIfOnBody();
    },
    [store, returnFocusIfOnBody],
  );
  let askCustomSort = React.useCallback(() => {
    const of = store.getView().areWholeColumnsSelected ? 'sheet' : 'range';
    store.dispatch({
      kind: 'rowsAskedForActedOn',
      act: {
        kind: 'customSort',
        of,
      },
    });
  }, [store]);
  let chooseFigureInToolbar = React.useCallback<FormattingToolbarProps['onFigureChosen']>(
    (figure) => {
      store.dispatch({
        kind: 'figureChosen',
        figure,
        chosenIn: 'toolbar',
      });
      returnFocusIfOnBody();
    },
    [store, returnFocusIfOnBody],
  );
  let toggleSidePane = React.useCallback(() => {
    store.dispatch({
      kind: 'sidePaneToggled',
    });
  }, [store]);
  let toggleSidePaneOfCellTypes = React.useCallback(
    () =>
      store.dispatch({
        kind: 'sidePaneToggled',
      }),
    [store],
  );
  let changeBorderPen = React.useCallback<FormattingToolbarProps['onBorderPenChanged']>(
    (change) =>
      store.dispatch({
        kind: 'borderPenChanged',
        change,
      }),
    [store],
  );
  let toggleGridlines = React.useCallback(
    () =>
      store.dispatch({
        kind: 'gridlinesToggled',
      }),
    [store],
  );
  let chooseCellFormatInMenu = React.useCallback<CellControlInsertCalls['onFormatChosen']>(
    (choice) =>
      store.dispatch({
        kind: 'cellFormatChosen',
        choice,
        chosenIn: 'menu',
      }),
    [store],
  );
  let insertCellControlFromMenu = React.useCallback<CellContextMenuProps['onInsertChosen']>(
    (control) =>
      insertCellControl(control, {
        onToolUsed: () => {},
        onFormatChosen: chooseCellFormatInMenu,
        onPersonChosen: openPersonActions,
      }),
    [chooseCellFormatInMenu, openPersonActions],
  );
  let choosePeopleListRow = React.useCallback<PeopleListProps['onRowChosen']>(
    (row) => {
      store.dispatch({
        kind: 'peopleListRowChosen',
        row,
      });
    },
    [store],
  );
  let pressWordsOffered = React.useCallback<WordsOfferedButtonProps['onPressed']>(
    ({ cellId, typed, offered }) => {
      store.dispatch({
        kind: 'wordsOfferedPressed',
        cellId,
        typed,
        offered,
      });
    },
    [store],
  );
  let askCardByRestingPointer = React.useCallback<DropdownListUnderCellProps['onCardAsked']>(
    (ofRow) =>
      store.dispatch({
        kind: 'cardAskedByRestingPointer',
        ofRow,
      }),
    [store],
  );
  let askCardOfOption = React.useCallback<DropdownListUnderCellProps['onCardOfOptionAsked']>(
    (optionId) => {
      store.dispatch({
        kind: 'cardOfOptionAsked',
        optionId,
      });
    },
    [store],
  );
  let nameOptionsInList = React.useCallback<DropdownListUnderCellProps['onOptionsNamed']>(
    (naming, onDone) =>
      dispatchThenNoteChange(
        {
          kind: 'optionsNamedInList',
          ...naming,
        },
        () => onDone(store.getView().dropdownList),
      ),
    [dispatchThenNoteChange, store],
  );
  let stopNamingNewOption = React.useCallback(
    () =>
      store.dispatch({
        kind: 'newOptionNoLongerNamed',
      }),
    [store],
  );
  let moveOptionInList = React.useCallback<DropdownListUnderCellProps['onOptionMoved']>(
    (move, onDone) =>
      dispatchThenNoteChange(
        {
          kind: 'optionMovedInList',
          ...move,
        },
        onDone,
      ),
    [dispatchThenNoteChange],
  );
  let focusKeptOnListRowRef = React.useRef<Element | null>(null);
  let isAnythingOpenUnderCell = view.openUnderCell !== null;
  React.useLayoutEffect(() => {
    let row = focusKeptOnListRowRef.current;
    if (row === null || (row.isConnected && isAnythingOpenUnderCell)) return;
    focusKeptOnListRowRef.current = null;
    let { activeElement, body } = row.ownerDocument;
    if (activeElement === row || activeElement === body) giveCaretAfterClose();
  });
  let chooseCardRow = React.useCallback<DropdownListUnderCellProps['onCardRowChosen']>(
    (row) => {
      store.dispatch({
        kind: 'cardRowChosen',
        row,
      });
    },
    [store],
  );
  let shutCard = React.useCallback(
    () =>
      store.dispatch({
        kind: 'cardShut',
      }),
    [store],
  );
  let onPeopleListBlur = React.useCallback<PeopleListProps['onShut']>(
    (event) => {
      if (event.target instanceof Node && cellsRef.current?.contains(event.target) === true) return;
      if (event.target === formulaBarRef.current) return;
      store.dispatch({
        kind: 'peopleListShut',
      });
    },
    [store],
  );
  let chooseTimeListRow = React.useCallback<TimeListPopupProps['onRowChosen']>(
    (row) => {
      store.dispatch({
        kind: 'timeListRowChosen',
        row,
      });
    },
    [store],
  );
  let pointAtTimeListRow = React.useCallback<TimeListPopupProps['onRowPointedAt']>(
    (row) =>
      store.dispatch({
        kind: 'timeListRowPointedAt',
        row,
      }),
    [store],
  );
  let onTimeListBlur = React.useCallback<TimeListPopupProps['onShut']>(
    (event) => {
      if (!(event.target instanceof Node && cellsRef.current?.contains(event.target) === true))
        store.dispatch({
          kind: 'timeListShut',
        });
    },
    [store],
  );
  let dispatchFromEntryHelper = React.useCallback(
    (event: PageEvent) => {
      if (!(event.kind === 'entryCaretMoved' && !isFormulaText(event.text) && store.getView().grid.editorLooks === undefined)) store.dispatch(event);
    },
    [store],
  );
  let caretInEntryNow = React.useCallback(() => caretInEntryPatch(store.getView().mode, entryFieldRefs), [store, entryFieldRefs]);
  let isSheetPointingBlockedRef = React.useRef(false);
  let canSwitchSheet = React.useCallback<SheetPickerProps['isChosenForFormula']>(
    (sheetId) => {
      let latestView = store.getView();
      let { mode: latestMode, listedSheets, sheetPointedIn, viewOnlyBecause } = latestView;
      let sheet = listedSheets.find((listed) => listed.sheetId === sheetId);
      if (sheetPointedIn === null && sheet?.isShown === true) return false;
      return canSwitchSheetWhileEditing(
        latestMode,
        caretInEntryNow().caretInEntry,
        sheet?.holdsOpenEntry === true,
        viewOnlyBecause === null && sheet?.isInteractive !== true && !isSheetPointingBlockedRef.current && !isFormulaAskedOrProposed(latestView),
      );
    },
    [store, caretInEntryNow],
  );
  let lookOnceEventsAreFinished = React.useCallback<ConditionalFormattingPaneProps['lookOnceEventsAreFinished']>((look) => store.lookOnceEventsAreFinished(look), [store]);
  let dispatchFromSheetTabs = React.useCallback<SheetPickerProps['dispatch']>(
    (event) => {
      let isNameLeftWhileUnderWay = event.kind === 'sheetNameLeft' && focusTrackerRef.current?.isUnderWay() === true;
      let pointingPatch = isSheetPointingBlockedRef.current
        ? {
            canPoint: false,
          }
        : {};
      let eventToSend =
        event.kind === 'sheetChosen'
          ? {
              ...event,
              ...caretInEntryNow(),
              ...pointingPatch,
            }
          : event;
      store.dispatch(
        isNameLeftWhileUnderWay
          ? {
              kind: 'sheetNameLeft',
            }
          : eventToSend,
      );
      if (event.kind === 'sheetListShut' || event.kind === 'sheetListOpened') return;
      if (event.kind === 'changedSheetSeen') return;
      store.onceEventsAreFinished(() => {
        let formulaBar = formulaBarRef.current;
        if (formulaBar !== null && formulaBar === formulaBar.ownerDocument.activeElement && store.getView().mode.kind === 'navigating') focusCaret();
      });
      if ((event.kind === 'sheetChosen' || event.kind === 'sheetAddChosen') && cellsRef.current?.ownerDocument.hasFocus() === false) {
        cellsRef.current.ownerDocument.defaultView?.focus();
        getTypingTargetElement()?.focus({
          preventScroll: true,
        });
      }
    },
    [store, getTypingTargetElement, caretInEntryNow, focusCaret],
  );
  let closeToastIfFocusLeft = () => {
    let active = cellsRef.current?.ownerDocument.activeElement;
    if (isFocusOutsideSearchOrErrors(active) && !isCaretLeftForComment()) refocusTypingTarget();
  };
  let closeToastIfInsideUnpinned = () => {
    let doc = cellsRef.current?.ownerDocument;
    if (doc?.hasFocus() !== true || !isInsideUnpinnedToast(doc.activeElement)) return;
    if (!isCaretLeftForComment()) refocusTypingTarget();
  };
  let importFilePicker = useImportFilePicker({
    mostBytes: view.mostBytesOfAFileToImport,
    locale,
    dispatch: store.dispatch,
  });
  let { choose: chooseFileToImport, takeDropped: takeDroppedFile, forget: forgetFileToImport } = importFilePicker;
  let dropImport = React.useCallback(() => {
    forgetFileToImport();
    store.dispatch({
      kind: 'importDropped',
    });
  }, [store, forgetFileToImport]);
  let escapeImport = React.useCallback(
    (isWishTyped: boolean) => {
      let isNoImport = store.getView().importOfAFile === null;
      store.dispatch({
        kind: 'importEscaped',
        ...(isWishTyped && {
          isWishTyped,
        }),
      });
      if (isNoImport) return forgetFileToImport();
      store.onceEventsAreFinished(() => {
        if (store.getView().importOfAFile === null) forgetFileToImport();
      });
    },
    [store, forgetFileToImport],
  );
  let keepImport = React.useCallback(
    () =>
      store.dispatch({
        kind: 'importKept',
      }),
    [store],
  );
  let canImportFile = view.viewOnlyBecause === null && importFileChoices.length > 0;
  React.useEffect(() => {
    if (!canImportFile) return;
    shell.offerImport((isByKey) => {
      if (isModalOpen(store.getView())) return;
      scrollGesture.begin();
      store.dispatch({
        kind: 'importAskedByHost',
        isByKey,
      });
    });
    return () => shell.offerImport(null);
  }, [shell, store, canImportFile, scrollGesture]);
  let askFilesForAgent = React.useCallback<SheetPickerProps['onFileForAgentChosen']>(
    (source) => {
      const doc = cellsRef.current?.ownerDocument;
      if (doc?.hasFocus() === false) doc.defaultView?.focus();
      filesForAgent.ask(source);
    },
    [filesForAgent],
  );
  let takeDroppedImport = React.useCallback(
    (file: FileOrWhyNotRead) => {
      if (file instanceof File && isUnimportableFile(file)) {
        forgetFileToImport();
        store.dispatch({
          kind: 'fileToImportNotRead',
          why: 'notText',
          isTableByName: false,
        });
        return;
      }
      if (!(file instanceof File && isExcelFileName(file) && filesForAgent.offered().includes('computer'))) return takeDroppedFile(file);
      forgetFileToImport();
      store.dispatch({
        kind: 'fileToImportNotRead',
        why: 'excelFileDropped',
      });
    },
    [store, filesForAgent, takeDroppedFile, forgetFileToImport],
  );
  let chooseImportFile = React.useCallback<SheetPickerProps['onImportChosen']>(
    (choices) => {
      if (store.getView().mode.kind !== 'editing') chooseFileToImport(choices);
    },
    [store, chooseFileToImport],
  );
  let chooseImportFileOfAnyKind = React.useCallback(() => chooseImportFile(importFileChoices), [chooseImportFile]);
  let isChatToBeHad = React.useSyncExternalStore(chatWithAgent.subscribe, chatWithAgent.isToBeHad, chatWithAgent.isToBeHad);
  let doesChatTakeWordsAtOnce = React.useSyncExternalStore(
    chatWithAgent.subscribe,
    chatWithAgent.takesWordsAtOnce,
    chatWithAgent.takesWordsAtOnce,
  );
  let cellsAddedToChat = React.useMemo(() => trackCellsAddedToChat(chatWithAgent), [chatWithAgent]);
  let askForRulesInChat = React.useCallback(
    (words: string) =>
      askAgentForRulesInChat(store, cellsAddedToChat, words).then((isAsked) => {
        let conditionalFormats = store.getView().conditionalFormats;
        if (isAsked && conditionalFormats?.drawnAs === 'card' && conditionalFormats.isAskBeyondRules)
          store.dispatch({
            kind: 'contextBarMenuChanged',
            menu: 'conditionalFormatting',
            isOpen: false,
          });
        return isAsked;
      }),
    [store, cellsAddedToChat],
  );
  let askForNumberFormatInChat = React.useCallback(
    (words: string) => {
      let cells = store.getView().selectionByAddress;
      askAgentInWords(store, cellsAddedToChat, {
        words,
        cells,
        pressed: CUSTOM_FORMAT_PRESS,
      }).then((isAsked) => {
        if (isAsked && isDialogAskBeyondFormats(store.getView().customNumberFormat, words))
          store.dispatch({
            kind: 'customNumberFormatDropped',
          });
        return;
      });
    },
    [store, cellsAddedToChat],
  );
  let newestChatPressCount = React.useSyncExternalStore(
    cellsAddedToChat.subscribe,
    cellsAddedToChat.newestThatTellsPress,
    cellsAddedToChat.newestThatTellsPress,
  );
  React.useEffect(() => {
    if (newestChatPressCount > 0) observeToasts();
  }, [newestChatPressCount]);
  let selectedPlacementId = view.grid.placedViews.find(({ isSelected }) => isSelected)?.placementId;
  let selectedPlacementIdOnPhone = isOnPhoneHere ? selectedPlacementId : undefined;
  let { areWaysInToComeSoon: areWaysInToComeSoon } = view;
  React.useEffect(() => {
    let win = cellsRef.current?.ownerDocument.defaultView ?? null;
    if (win === null || areWaysInToComeSoon) return;
    let lookAtChat = () => void chatWithAgent.look();
    lookAtChat();
    win.addEventListener('focus', lookAtChat);
    return () => win.removeEventListener('focus', lookAtChat);
  }, [chatWithAgent, areWaysInToComeSoon]);
  let { isAgentOfferedAmongWaysIn } = view;
  let isMenuOpen = view.menu !== null;
  let isRuleEditorOpen = view.conditionalFormats !== null && view.conditionalFormats.editor !== null;
  let isChartMenuOpen = view.contextBarMenu === 'chart';
  let isConnectedTableWayOutAsk = connectedTableBar?.wayOut === 'askAgent';
  let isSourcePaneOpen = view.sourcePane !== null;
  let isPeopleListOpen = view.peopleList !== null;
  React.useEffect(() => {
    if (
      (isAgentOfferedAmongWaysIn ||
        selectedPlacementId !== undefined ||
        isMenuOpen ||
        isChartMenuOpen ||
        isRuleEditorOpen ||
        isConnectedTableWayOutAsk ||
        isSourcePaneOpen ||
        (isPeopleListOpen && !chatWithAgent.isKeptFromLeaving())) &&
      !areWaysInToComeSoon
    )
      chatWithAgent.look();
  }, [
    chatWithAgent,
    isAgentOfferedAmongWaysIn,
    selectedPlacementId,
    isMenuOpen,
    isChartMenuOpen,
    isRuleEditorOpen,
    isConnectedTableWayOutAsk,
    isSourcePaneOpen,
    isPeopleListOpen,
    areWaysInToComeSoon,
  ]);
  let isEventUnfinishedNow = () => store.isEventUnfinished();
  let isRangeAskedOfAgent = rangeAskedOfAgent(view, React.useSyncExternalStore(store.subscribe, isEventUnfinishedNow, isEventUnfinishedNow));
  let askAgentToFixAfterEdit = React.useCallback(
    () => askAgentToFixOfferedErrors(store, cellsAddedToChat, 'afterEdit'),
    [store, cellsAddedToChat],
  );
  let areErrorsOffered = view.errorsOffered !== null || view.errorsAtOpening !== null;
  React.useEffect(() => {
    if (areErrorsOffered && !areWaysInToComeSoon) chatWithAgent.look();
  }, [chatWithAgent, areErrorsOffered, areWaysInToComeSoon]);
  let putAwayErrorsOffer = React.useCallback(
    () =>
      store.dispatch({
        kind: 'errorsOfferPutAway',
      }),
    [store],
  );
  let [pressForFixesTracker] = React.useState(createPressForFixesTracker);
  React.useEffect(() => pressForFixesTracker.forget, [pressForFixesTracker]);
  let onFixesAct = React.useCallback(
    (act: FixesAct) => {
      if (act !== 'asked')
        return store.dispatch({
          kind: act === 'kept' ? 'fixesKept' : 'fixesEnded',
        });
      pressForFixesTracker.note(cellsRef.current?.ownerDocument.defaultView ?? null);
      return store.dispatch({
        kind: 'fixesInPlaceAsked',
      });
    },
    [store, pressForFixesTracker],
  );
  let returnFocusAfterErrorsNotice = React.useCallback(() => {
    if (cellsRef.current?.ownerDocument.hasFocus() !== true) return;
    if (isCaretLeftForComment()) return;
    if (whatHasCaretAfter() === cellEditorRef.current) markZoomSettling();
    getTypingTargetElement()?.focus({
      preventScroll: true,
    });
  }, [whatHasCaretAfter, markZoomSettling, getTypingTargetElement, isCaretLeftForComment]);
  let onErrorsNoticeKeyDown = React.useCallback(
    (event: React.KeyboardEvent<Element>) => {
      if ((event.ctrlKey || event.metaKey || event.altKey) && event.key === 'Escape') return;
      if (event.key === 'Escape') {
        event.preventDefault();
        returnFocusAfterErrorsNotice();
        return putAwayErrorsOffer();
      }
      onPartKeyDown(event, 'errorsNotice', null);
      return onToolsKeyDownForCells(event, null, null);
    },
    [onPartKeyDown, onToolsKeyDownForCells, putAwayErrorsOffer, returnFocusAfterErrorsNotice],
  );
  let onGuideKeyDown = React.useCallback(
    (event: React.KeyboardEvent<Element>) => onPartKeyDown(event, 'guide', null),
    [onPartKeyDown],
  );
  let { shut: shutGuide, noteKeyboardInGuide } = walkthrough;
  let guideWayToCells = React.useMemo(
    () => ({
      shut: shutGuide,
      onKeyDown(event: React.KeyboardEvent<Element>) {
        if (event.key !== 'Tab' || event.ctrlKey || event.metaKey || event.altKey) onPartKeyDown(event, 'guideCard', null);
        else if (moveCaretFromCells('guideCard', event.shiftKey ? -1 : 1)) event.preventDefault();
      },
      giveCaretOn: () => void moveCaretTo('guideCard', 1),
      giveCaretBack: returnFocusAfterErrorsNotice,
      noteKeyboardInGuide,
    }),
    [shutGuide, onPartKeyDown, moveCaretTo, moveCaretFromCells, returnFocusAfterErrorsNotice, noteKeyboardInGuide],
  );
  let shownSheetNumber = React.useCallback(
    () => store.getView().listedSheets.findIndex(({ isShown }) => isShown) + 1,
    [store],
  );
  let openChatAboutBlankSheet = React.useCallback(
    () => void chatWithAgent.openAboutBlankSheet(sheetMessages.blankSheet(), shownSheetNumber()),
    [chatWithAgent, shownSheetNumber],
  );
  let openChatAboutRefresh = React.useCallback(() => {
    let { connectedTableBar: bar, hasUnsavedEdits, listedSheets } = store.getView();
    let stands = bar?.stands;
    if (stands?.kind !== 'refused' || hasUnsavedEdits || store.isEventUnfinished()) return;
    let label = connectedTableMessages.connectedTable();
    chatWithAgent.openAboutRefresh(label, stands.why, listedSheets.findIndex(({ sheetId }) => sheetId === bar?.sheetId) + 1);
  }, [store, chatWithAgent]);
  let openChatToChangeConnectedTable = React.useCallback(
    () => void chatWithAgent.openToChangeConnectedTable(connectedTableMessages.connectedTable(), shownSheetNumber()),
    [chatWithAgent, shownSheetNumber],
  );
  let [chartMaking, setChartMaking] = React.useState<ChartMaking | null>(null);
  let openChatAboutChart = React.useCallback(
    (chart: string) => {
      setChartMaking(dropAddedChartMaking);
      chatWithAgent.openAboutChart(chartMessages.chart(), chart, shownSheetNumber());
    },
    [chatWithAgent, shownSheetNumber],
  );
  let onChartMadeLastOvertaken = React.useCallback(() => {
    setChartMaking(dropAddedChartMaking);
    if (isTouchBelowSm() || store.getView().isAgentWorking) return;
  }, [store, shell]);
  let [chartChangeUndoNotice, setChartChangeUndoNotice] = React.useState<ChartChangeUndoNotice | null>(null);
  let stepOfChartChange = typeof chartChangeUndoNotice?.says === 'object' ? chartChangeUndoNotice.says.step : null;
  if (stepOfChartChange !== null && (stepOfChartChange !== view.latestStep || view.entryCellKey !== null)) setChartChangeUndoNotice(null);
  let undoChartChange = () => {
    if (stepOfChartChange !== null)
      store.dispatch({
        kind: 'undoOfStepAsked',
        step: stepOfChartChange,
      });
  };
  let renderSettledWordsAnnouncer = React.useCallback(
    (words: string | null, about: string) =>
      <SettledWordsAnnouncer words={words} about={about} store={store} inPageOf={cellsRef} />,
    [store],
  );
  let sendToChatAboutChart = React.useCallback(
    (
      method: 'sendAboutChart' | 'sendPressAboutChart',
      chart: string,
      askWords: string,
      what: string = chartMessages.chart(),
    ): Promise<AskSentToChat> =>
      store.isEventUnfinished() || store.getView().hasUnsavedEdits
        ? Promise.resolve('failed')
        : chatWithAgent[method](what, chart, shownSheetNumber(), askWords),
    [chatWithAgent, shownSheetNumber, store],
  );
  let sendAboutChart = React.useCallback<SendToAgentAboutView>(
    (viewId, words) => sendToChatAboutChart('sendAboutChart', viewId, words),
    [sendToChatAboutChart],
  );
  let sendPressAboutChart = React.useCallback<SendToAgentAboutView>(
    (viewId, words) => sendToChatAboutChart('sendPressAboutChart', viewId, words),
    [sendToChatAboutChart],
  );
  let lookAtChatUnlessComingSoon = React.useCallback(() => {
    if (!areWaysInToComeSoon && chatWithAgent.isToBeHad() !== true) chatWithAgent.look();
    return !areWaysInToComeSoon;
  }, [chatWithAgent, areWaysInToComeSoon]);
  let [wasChatToBeHad, setWasChatToBeHad] = React.useState(false);
  if (isChatToBeHad !== null && isChatToBeHad !== wasChatToBeHad) setWasChatToBeHad(isChatToBeHad);
  let askAgentAboutPaneRule = React.useCallback(
    (rule: RuleNumber) => askAgentAboutRule(store, chatWithAgent, rule),
    [chatWithAgent, store],
  );
  let isChatToBeHadOrWas = isChatToBeHad ?? wasChatToBeHad;
  let openChatToConnectData = React.useCallback(
    () => void chatWithAgent.openToConnectData(connectedTableMessages.connectData()),
    [chatWithAgent],
  );
  let askToConnectData = isRefreshOfferedNow && isChatToBeHadOrWas ? openChatToConnectData : null;
  let canAskInChatAboutRules = isChatToBeHadOrWas && view.selectionByAddress !== null;
  let conditionalFormatsCard = React.useMemo(
    () =>
      conditionalFormats?.drawnAs === 'card'
        ? <ConditionalAskCard pane={conditionalFormats} onAct={onConditionalFormatsActFromCard} onAskedInChat={canAskInChatAboutRules ? askForRulesInChat : null} />
        : null,
    [conditionalFormats, onConditionalFormatsActFromCard, canAskInChatAboutRules, askForRulesInChat],
  );
  let { errorsFoundAtOpening } = view;
  let hasMoreErrorsThanKnown = React.useMemo(
    () =>
      errorsFoundAtOpening !== null &&
      errorsFoundAtOpening !== 'toBeRead' &&
      areMoreErrorsThanKnown(errorsFoundAtOpening.sheetId, errorsFoundAtOpening.count),
    [errorsFoundAtOpening],
  );
  let fixesStage = view.fixesOnCells?.stage ?? null;
  let fixOfferOfMenu = fixOfferInMenu(view, {
    canPersonEdit,
    isChatToBeHad: isChatToBeHad ?? wasChatToBeHad,
  });
  let areFixesOffered = areFixesOnOffer(view.fixesOnCells);
  const isErrorsAtOpeningOffered =
    view.errorsAtOpening !== null && hasMoreErrorsThanKnown && canPersonEdit && (isChatToBeHad === true || areFixesOffered);
  let isAskingFixesAtOpeningRef = React.useRef(false);
  let askFixesOfErrorsAtOpening = async (isInPlace: boolean): Promise<void> => {
    let errorsAtOpening = store.getView().errorsAtOpening;
    if (errorsAtOpening === null || isAskingFixesAtOpeningRef.current) return;
    if (isInPlace) {
      pressForFixesTracker.note(cellsRef.current?.ownerDocument.defaultView ?? null);
      store.dispatch({
        kind: 'fixesOfErrorsAtOpeningAsked',
      });
      store.lookOnceEventsAreFinished(() => {
        if (store.getView().errorsAtOpening?.sheetId === errorsAtOpening.sheetId) return;
        noteErrorsKnownOf(errorsAtOpening.sheetId, errorsAtOpening.count);
        whenFocusStays(closeToastIfFocusLeft, 'dispatchesNothing');
      });
      return;
    }
    isAskingFixesAtOpeningRef.current = true;
    try {
      if (!(await askAgentToFixOfferedErrors(store, cellsAddedToChat, 'atOpening'))) return;
      noteErrorsKnownOf(errorsAtOpening.sheetId, errorsAtOpening.count);
      whenFocusStays(closeToastIfFocusLeft, 'dispatchesNothing');
    } finally {
      isAskingFixesAtOpeningRef.current = false;
    }
  };
  let isAskingChatAfterNoFixRef = React.useRef(false);
  let openChatAfterNoFix = async (): Promise<void> => {
    if (isAskingChatAfterNoFixRef.current) return;
    isAskingChatAfterNoFixRef.current = true;
    try {
      if (await askChatAfterNoFix(store, cellsAddedToChat)) whenFocusStays(closeToastIfFocusLeft, 'dispatchesNothing');
    } finally {
      isAskingChatAfterNoFixRef.current = false;
    }
  };
  let askAgentAboutSelectionFromMenu = React.useCallback<CellContextMenuProps['onAgentAsked']>(
    (mayAskToFix) => void askAgentAboutSelection(cellsAddedToChat, store, mayAskToFix),
    [cellsAddedToChat, store],
  );
  let askAgentOfTableSelection = (ask: AskOfSelectedRecords) =>
    void askAgentOfSelection(
      {
        ...chatWithAgent,
        ...cellsAddedToChat,
      },
      store,
      ask,
    );
  let askFixFromCellMenu = React.useCallback(() => askFixOfCellShut(store, closeMenu), [store, closeMenu]);
  let askFixesOfSelectedCells = React.useCallback(() => {
    let errorsAtOpening = store.getView().errorsAtOpening;
    pressForFixesTracker.note(cellsRef.current?.ownerDocument.defaultView ?? null);
    askFixesOfSelection(store, closeMenu);
    store.lookOnceEventsAreFinished(() => {
      if (errorsAtOpening !== null && store.getView().errorsAtOpening?.sheetId !== errorsAtOpening.sheetId)
        noteErrorsKnownOf(errorsAtOpening.sheetId, errorsAtOpening.count);
    });
  }, [store, closeMenu, pressForFixesTracker]);
  React.useEffect(
    () =>
      watchAgentAskedUnderAt(
        store,
        {
          isInStaffTrials,
          chatWithAgent,
          comments: commentsOfHost,
        },
        () => askAgentAboutSelectionFromMenu(false),
      ),
    [store, isInStaffTrials, chatWithAgent, commentsOfHost, askAgentAboutSelectionFromMenu],
  );
  let chartMakingNow = chartMakingForView(chartMaking, view);
  if (chartMakingNow !== chartMaking) setChartMaking(chartMakingNow);
  let addedChartView = placedViewOfAddedChart(chartMaking, view);
  React.useEffect(() => {
    if (chartMaking !== null) observeToasts();
  }, [chartMaking]);
  let addedChartOnCard = addedChartForCard(chartMaking, addedChartView !== undefined, view);
  let { undoOffer, undoOfTurnOffered } = view;
  let undoOfferShown = React.useMemo(
    () =>
      undoOfferToShow({
        undoOffer,
        undoOfTurnOffered,
      }),
    [undoOffer, undoOfTurnOffered],
  );
  let undoOfferOnCard = React.useMemo(
    () => (addedChartOnCard === null ? undoOfferShown : undoOfferOfChartAdded(addedChartOnCard)),
    [addedChartOnCard, undoOfferShown],
  );
  let isAnyUndoOfferUp = undoOfferOnCard !== null || view.doneByAgent?.isCardUp === true;
  let isUndoOfferLingering = useLingeringValue(isAnyUndoOfferUp || null) !== null;
  let pageOfBars = React.useCallback(() => overGridRef.current?.parentElement ?? null, []);
  let canBarsGoAway = () => {
    let latestView = store.getView();
    return (
      isPhoneWide() &&
      latestView.mode.kind !== 'editing' &&
      latestView.contextBarMenu === null &&
      !latestView.isAgentWorking &&
      !isAnyLayerHeldBack &&
      !isSidePaneDrawn &&
      !isWalkthroughOn &&
      !isUndoOfferLingering &&
      footNotice === null &&
      versionLook === null &&
      !areTabsAway &&
      getKeyboardInset() === 0 &&
      getBottomSafeAreaInset() === 0
    );
  };
  let barsPulledByFinger = useBarsPulledByFinger(pageOfBars, canBarsGoAway);
  let isPlainUndoOfferShown = addedChartOnCard === null && undoOfferShown?.taken === 'undoOfferTaken';
  let takeUndoOfferShown = () => {
    if (undoOfferShown !== null)
      store.dispatch({
        kind: undoOfferShown.taken,
      });
  };
  let undoAddedChart = () => {
    if (addedChartOnCard === null || addedChartOnCard.step === null) return;
    store.dispatch({
      kind: 'undoOfStepAsked',
      step: addedChartOnCard.step,
    });
    setChartMaking((making) => dropChartMakingOfNth(making, addedChartOnCard.nth));
  };
  let dropChartMaking = (nth: number, isToCloseToast: boolean) => {
    setChartMaking((making) => dropChartMakingOfNth(making, nth));
    if (isToCloseToast) whenFocusStays(closeToastIfFocusLeft, 'dispatchesNothing');
  };
  let isMakingChartRef = React.useRef(false);
  let mayTakeCaretFromBarRef = React.useRef(true);
  let chartMakingNthRef = React.useRef(0);
  let whyChartNotMadeByPageRef = React.useRef<ChartEndWord>('busy');
  let makeChartByPage = React.useMemo(
    () =>
      async (chartKind: ChartKindOrAny, words: string, lateAsk?: LateChartAsk): Promise<boolean | null> => {
        let latestView = store.getView();
        if (!chartsMadeByPage.isToBeHad || latestView.viewOnlyBecause !== null) return null;
        if (latestView.doesCommentModePickCells) return null;
        if (chartKind === 'any' || words !== '') return null;
        if (lateAsk !== undefined && !latestView.chartsOnOffer.some((offer) => offer.kind === chartKind)) return null;
        let cells =
          lateAsk !== undefined &&
          (latestView.selectionByAddress?.sheetNumber !== lateAsk.cells?.sheetNumber || latestView.selectionByAddress?.range !== lateAsk.cells?.range)
            ? null
            : store.cellsForChartByPage();
        if (cells === null) return null;
        whyChartNotMadeByPageRef.current = 'busy';
        if (isMakingChartRef.current) return false;
        isMakingChartRef.current = true;
        mayTakeCaretFromBarRef.current = lateAsk?.mayTakeCaretFromBar ?? true;
        chartMakingNthRef.current += 1;
        let awaited = awaitedChartMaking(chartMakingNthRef.current, chartKind, latestView);
        setChartMaking(awaited);
        let chartName = chartKindNameOrAny(chartKind);
        let outcome = await chartsMadeByPage
          .make(
            chartKind,
            (nodeId) =>
              store.askForEditOfChart({
                kind: 'add',
                nodeId,
                name: chartName,
                cells,
              }),
          )
          .finally(() => {
            isMakingChartRef.current = false;
          });
        setChartMaking((making) => settleChartMaking(making, awaited, outcome));
        if (typeof outcome === 'string') whyChartNotMadeByPageRef.current = CHART_END_WORDS[outcome];
        return typeof outcome !== 'string';
      },
    [chartsMadeByPage, store],
  );
  let noteChartNotForPage = React.useCallback(() => {
    chartMakingNthRef.current += 1;
    setChartMaking({
      nth: chartMakingNthRef.current,
      is: 'notAdded',
      why: 'notForPage',
    });
  }, []);
  let [chartsOfferedFor, setChartsOfferedFor] = React.useState<boolean | null>(null);
  let isChartsOfferAskedRef = React.useRef(false);
  let [hasEverSelected, setHasEverSelected] = React.useState(false);
  if (!hasEverSelected && view.selectionByAddress !== null) setHasEverSelected(true);
  React.useEffect(() => {
    if (!(hasEverSelected || isChartMenuOpen) || chartsWrittenByAgent === null) return;
    let isStillMounted = true;
    chartsWrittenByAgent
      .isToBeHad()
      .catch(() => false)
      .then((isToBeHad) => (isStillMounted ? setChartsOfferedFor(isToBeHad && !isChartsOfferAskedRef.current) : undefined));
    return () => {
      isStillMounted = false;
    };
  }, [hasEverSelected, isChartMenuOpen, chartsWrittenByAgent]);
  const canAgentWriteCharts =
    chartsWrittenByAgent !== null && chartsMadeByPage.isToBeHad && view.viewOnlyBecause === null && !view.doesCommentModePickCells;
  let isChartWritingOffered = canAgentWriteCharts ? chartsOfferedFor : false;
  let isChartWritingOn = isChartWritingOffered === true;
  let [chartBeingWritten, setChartBeingWritten] = React.useState<ChartBeingWritten | null>(null);
  let chartWritingGivenUpNthRef = React.useRef(0);
  let isChartWritingLeftSheetRef = React.useRef(false);
  let isChartBeingPlacedRef = React.useRef(false);
  let [chartAskFault, setChartAskFault] = React.useState<ChartAskFault | null>(null);
  let [chartAskTyped, setChartAskTyped] = React.useState('');
  let [isChartKindAsked, setIsChartKindAsked] = React.useState(false);
  let [wasChartMenuOpen, setWasChartMenuOpen] = React.useState(isChartMenuOpen);
  if (wasChartMenuOpen !== isChartMenuOpen) {
    setWasChartMenuOpen(isChartMenuOpen);
    setChartAskTyped('');
    setChartAskFault(null);
  }
  let writeChartByAgent = React.useCallback(
    async (chartKind: ChartKindOrAny, words: string): Promise<[ChartEndWord, ChartLane]> => {
      if (chartsWrittenByAgent === null || isMakingChartRef.current) return ['busy', 'agent'];
      let latestView = store.getView();
      let chartMenuOpensBefore = chartMenuOpenCountRef.current;
      let isByRow = words === '';
      let heldCells = isByRow ? store.cellsForChartByAgent() : null;
      let isSingleCell = heldCells !== null && isSingleCellSample(heldCells) && latestView.selectionSeen.cellsAre !== 'number';
      if (isByRow && (heldCells === null || isSingleCell)) {
        setChartAskFault({
          why: 'forChat',
          wasByRow: isByRow,
        });
        return ['for_chat', 'agent'];
      }
      isMakingChartRef.current = true;
      chartMakingNthRef.current += 1;
      let nth = chartMakingNthRef.current;
      let awaited = awaitedChartMaking(nth, 'byAgent', latestView);
      isChartWritingLeftSheetRef.current = false;
      setIsChartKindAsked(chartKind !== 'any');
      setChartMaking(awaited);
      setChartAskFault(null);
      setChartBeingWritten({
        asked: chartCaptionOrName(chartKind, words),
        sheetId: shownSheetIdOf(latestView),
      });
      let placeAtPerson = heldCells === null ? store.placeForChartWhereThePersonIs() : null;
      let [topLeft, sheetId] = [
        heldCells === null ? placeAtPerson?.written : store.newChartOfCellsHeld(heldCells.held)?.topLeft,
        shownSheetIdOf(latestView),
      ];
      if (topLeft !== undefined && sheetId !== null)
        store.dispatch({
          kind: 'chartBeingMadeTold',
          nth,
          chart: {
            sheetId,
            topLeft,
            kind: isByRow ? chartKind : 'any',
          },
        });
      let addChart = (nodeId: string, cells: CellsHeldForChart | null) => {
        if (cells === null) return Promise.resolve('notMade' as const);
        store.dispatch({
          kind: 'chartBeingMadeTold',
          nth,
          chart: {
            nodeSent: nodeId,
          },
        });
        isChartBeingPlacedRef.current = true;
        let chartName = chartKindNameOrAny(chartKind);
        return store
          .askForEditOfChart({
            kind: 'add',
            nodeId,
            name: chartName,
            cells,
            onSheet: sheetId,
            at: placeAtPerson?.cell ?? null,
          })
          .finally(() => {
            isChartBeingPlacedRef.current = false;
          });
      };
      let program = STOCK_CHART_PROGRAMS[chartKind === 'any' ? 'bar' : chartKind];
      let [agent, mostUnitsOfAsked] = [chartsWrittenByAgent, mostAskedUnitsWithKind()];
      let outcome = await (async () => {
        let asked = askWordsOfKind(chartKind, words);
        if (heldCells === null) {
          let tablesForChart = await store.tablesOfEverySheetForChartByAgent();
          if (chartWritingGivenUpNthRef.current >= nth) return 'stopped';
          if (tablesForChart === null) return 'forChat';
          return insertChartWrittenForTables(
            {
              agent,
              add: (nodeId: string, tableId: string) => addChart(nodeId, tablesForChart.heldOf(tableId)),
            },
            {
              program,
              sheets: tablesForChart.sheets,
            },
            {
              asked,
              mostUnitsOfAsked,
            },
          );
        }
        let { held, ...chartCells } = heldCells;
        return insertChartWrittenByAgent(
          {
            agent,
            add: (nodeId: string) => addChart(nodeId, held),
          },
          {
            program,
            ...chartCells,
          },
          {
            asked: chartKind === 'any' && words === '' ? null : asked,
            mostUnitsOfAsked,
          },
        );
      })().catch(() => (chartWritingGivenUpNthRef.current >= nth ? 'stopped' : 'notChanged'));
      if (chartMakingNthRef.current !== nth) return ['stopped', 'agent'];
      let isChartMenuOpenNow = store.getView().contextBarMenu === 'chart';
      isMakingChartRef.current = false;
      setChartBeingWritten(null);
      store.dispatch({
        kind: 'chartBeingMadeTold',
        nth,
        chart:
          typeof outcome === 'object'
            ? {
                nodeAdded: outcome.nodeId,
              }
            : null,
      });
      mayTakeCaretFromBarRef.current = isChartMenuOpenNow;
      let settled = chartMakingOutcome(outcome, isChartMenuOpenNow, isChartWritingLeftSheetRef.current);
      if (outcome === 'noAgent') {
        isChartsOfferAskedRef.current = true;
        setChartsOfferedFor(false);
      }
      let isToTryPage = outcome === 'noAgent' || outcome === 'tooLarge' || outcome === 'forChat' || outcome === 'notChanged';
      let lateAsk = {
        cells: latestView.selectionByAddress,
        mayTakeCaretFromBar: isChartMenuOpenNow,
      };
      let pageOutcome = isToTryPage ? await makeChartByPage(chartKind, words, lateAsk) : null;
      if (pageOutcome === true && isChartMenuOpenNow && chartMenuOpensBefore === chartMenuOpenCountRef.current)
        store.dispatch({
          kind: 'contextBarMenuChanged',
          menu: 'chart',
          isOpen: false,
        });
      if (pageOutcome !== null) return [pageOutcome ? 'by_page_late' : whyChartNotMadeByPageRef.current, 'page'];
      setChartMaking(
        (making) => ('made' in settled ? settleChartMaking(making, awaited, settled.made) : making?.nth === nth ? null : making),
      );
      if ('inCard' in settled && settled.inCard !== null) {
        setChartAskFault({
          why: settled.inCard,
          wasByRow: isByRow,
        });
        setChartAskTyped((typed) => (typed === '' ? words : typed));
      }
      if (typeof outcome === 'object' && isChartMenuOpenNow)
        store.dispatch({
          kind: 'contextBarMenuChanged',
          menu: 'chart',
          isOpen: false,
        });
      return [chartEndWordOfAgent(outcome), 'agent'];
    },
    [chartsWrittenByAgent, store, makeChartByPage],
  );
  let forgetChartBeingMade = React.useCallback(
    (nth: number) =>
      store.dispatch({
        kind: 'chartBeingMadeTold',
        nth,
        chart: null,
      }),
    [store],
  );
  let giveUpChartWriting = React.useCallback(() => {
    chartWritingGivenUpNthRef.current = chartMakingNthRef.current;
    chartsWrittenByAgent?.giveUp();
  }, [chartsWrittenByAgent]);
  let stepBackFromChartWriting = React.useCallback(() => {
    giveUpChartWriting();
    if (isChartBeingPlacedRef.current) return;
    if (isMakingChartRef.current)
      store.dispatch({
        kind: 'chartBeingMadeTold',
        nth: chartMakingNthRef.current,
        chart: null,
      });
    isMakingChartRef.current = false;
    setChartBeingWritten(null);
  }, [giveUpChartWriting, store]);
  React.useEffect(() => giveUpChartWriting, [giveUpChartWriting]);
  let hasChartWritingLeftSheet = chartBeingWritten !== null && chartBeingWritten.sheetId !== shownSheetIdOf(view);
  React.useEffect(() => {
    if (!hasChartWritingLeftSheet) return;
    isChartWritingLeftSheetRef.current = true;
    giveUpChartWriting();
  }, [hasChartWritingLeftSheet, giveUpChartWriting]);
  let askChart = React.useCallback(
    async (chartKind: ChartKindOrAny, words: string): Promise<[ChartEndWord, ChartLane]> => {
      let selection = store.getView().selectionByAddress;
      if (selection === null) return ['waiting', 'page'];
      let chartMenuOpensBefore = chartMenuOpenCountRef.current;
      let isChartMenuOpenNow = store.getView().contextBarMenu === 'chart';
      let askWords = cleanAskWords(words);
      let isByPageFirst = isChartMadeByPage(store.getView().chartsOnOffer[0], isChartWritingOn);
      let pageOutcome = isByPageFirst ? await makeChartByPage(chartKind, askWords) : null;
      if (pageOutcome === null && !isChartMenuOpenNow) {
        if (!isMakingChartRef.current) noteChartNotForPage();
        return ['refused', 'page'];
      }
      let whyNothing = pageOutcome === null ? store.whyNothingToChart() : null;
      let areTablesForAgent =
        whyNothing === 'noCells' && askWords !== '' && (store.getView().listedSheets.length > 1 || store.tablesForChartByAgent() !== null);
      let cellsForChart = pageOutcome === null && whyNothing === null ? store.cellsForChartByAgent() : null;
      let isSingleCell = cellsForChart !== null && isSingleCellSample(cellsForChart) && store.getView().selectionSeen.cellsAre !== 'number';
      if (whyNothing === 'tablesNotFoundYet') return ['waiting', 'page'];
      let showFault = (): [ChartEndWord, ChartLane] => (
        setChartAskFault({
          why: whyNothing ?? 'noCells',
          wasByRow: askWords === '',
          tableAtPress: store.getView().selectionSeen.shape === 'cell' ? store.startOfAreaToChart() : null,
        }),
        [whyNothing === 'filterCutsTable' ? 'filter' : 'no_cells', 'page']
      );
      if ((whyNothing !== null && !areTablesForAgent) || (isSingleCell && askWords === '')) return showFault();
      let isToAskInChat = shouldAskInChatInstead(chartAskFault?.why ?? null, chatWithAgent.isToBeHad() === true);
      let isToWriteByAgent =
        pageOutcome === null &&
        !isToAskInChat &&
        canAgentWriteCharts &&
        !isChartsOfferAskedRef.current &&
        (await chartsWrittenByAgent.isToBeHad().catch(() => false));
      if (store.isStopped()) return pageOutcome === null ? ['left', 'agent'] : [pageOutcome ? 'by_page' : whyChartNotMadeByPageRef.current, 'page'];
      if (isToWriteByAgent) return writeChartByAgent(chartKind, askWords);
      if (areTablesForAgent && !isToAskInChat) return showFault();
      let outcome = isByPageFirst
        ? pageOutcome
        : await makeChartByPage(chartKind, askWords, {
            cells: selection,
            mayTakeCaretFromBar: true,
          });
      let isOpenedInChat =
        outcome ??
        (await cellsAddedToChat.openWithWhatWasPressed(
          newChartTitle(chartKind, askWords),
          selection,
          INSERT_CHART_LABEL,
          chartAskPayload(chartKind, askWords),
        ));
      if (outcome === null && !isOpenedInChat && chatWithAgent.isToBeHad() !== true) {
        if (isMakingChartRef.current) return ['busy', 'agent'];noteChartNotForPage();
        return ['no_agent', 'agent'];
      }
      if (isOpenedInChat && isChartMenuOpenNow && chartMenuOpensBefore === chartMenuOpenCountRef.current)
        store.dispatch({
          kind: 'contextBarMenuChanged',
          menu: 'chart',
          isOpen: false,
        });
      if (outcome !== null) return [outcome ? 'by_page' : whyChartNotMadeByPageRef.current, 'page'];
      if (!isOpenedInChat) return ['not_to_chat', 'agent'];
      return [isToAskInChat ? 'to_chat' : 'chat_no_agent', 'agent'];
    },
    [
      cellsAddedToChat,
      chatWithAgent,
      makeChartByPage,
      isChartWritingOn,
      noteChartNotForPage,
      store,
      chartAskFault,
      canAgentWriteCharts,
      chartsWrittenByAgent,
      writeChartByAgent,
    ],
  );
  let areChartsKeptNow = React.useSyncExternalStore(areChartsKept.onChanged, areChartsKept.now, areChartsKept.now);
  let chartNotice = view.isOneRangeNeeded
    ? CHART_MESSAGES.oneRangeNeeded()
    : view.isSelectionCutByOwnFilters && (isChatToBeHad !== false || chartsMadeByPage.isToBeHad)
      ? CHART_MESSAGES.filterCutsCells()
      : null;
  let [areFormatToolsInView, setAreFormatToolsInView] = React.useState(true);
  React.useLayoutEffect(() => {
    if (!isMenuOpen) return;
    setAreFormatToolsInView(isTouchBelowSm() || (formatToolsRef.current?.getClientRects().length ?? 0) > 0);
  }, [isMenuOpen]);
  let canChartBeAsked =
    isChartWritingOffered === true || isChatToBeHad === true ? true : isChartWritingOffered === false && isChatToBeHad === false ? false : null;
  let areTablesAwaitedForChart = isChartMenuOpen && store.areTablesAwaitedForChart();
  const chartWhyNot =
    canChartBeAsked === false
      ? 'noChat'
      : canChartBeAsked === null || view.selectionByAddress === null || areTablesAwaitedForChart
        ? 'waiting'
        : null;
  let areaToChartStart = isChartMenuOpen && view.selectionSeen.shape === 'cell' ? store.startOfAreaToChart() : null;
  let hasTableMovedSinceFault = chartAskFault?.tableAtPress !== undefined && chartAskFault.tableAtPress !== areaToChartStart;
  let chartFaultShown =
    chartAskFault === null || hasTableMovedSinceFault
      ? null
      : chartAskFaultShown(chartAskFault.why, {
          ...chartAskFault,
          isChatToBeHad: isChatToBeHad === true,
        });
  let areChartKindsForPage =
    chartsMadeByPage.isToBeHad &&
    view.viewOnlyBecause === null &&
    !view.doesCommentModePickCells &&
    isChartMadeByPage(view.chartsOnOffer[0], isChartWritingOn);
  let canPageMakeChart = areChartKindsForPage && view.selectionByAddress !== null;
  let chartOffersNow = chartOffersForPage(view.chartsOnOffer, isChartWritingOn);
  let [chartOffers, setChartOffers] = React.useState(chartOffersNow);
  let [areChartOffersHeld, setAreChartOffersHeld] = React.useState(false);
  if (!areChartOffersHeld && chartOffers !== chartOffersNow) setChartOffers(chartOffersNow);
  let [areaToChartBefore, setAreaToChartBefore] = React.useState(areaToChartStart);
  if (areaToChartBefore !== areaToChartStart) {
    setAreaToChartBefore(areaToChartStart);
    setChartOffers(chartOffersNow);
  }
  let canChartNow = chartWhyNot === null || canPageMakeChart;
  if (areChartOffersHeld !== (isChartMenuOpen && chartOffers.length > 0 && canChartNow)) setAreChartOffersHeld(!areChartOffersHeld);
  let askChartCounted = React.useCallback(
    async (chartKind: ChartKindOrAny, words: string): Promise<void> => {
      let isInChartMenu = store.getView().contextBarMenu === 'chart';
      let countAsk = countChartAsk(
        chartCardCounted,
        chartAskKindWord(chartKind, cleanAskWords(words) !== '', !isInChartMenu || chartOffers.length > 0),
      );
      try {
        countAsk(...(await askChart(chartKind, words)));
      } catch (error) {
        throw (countAsk('failed', 'page'), error);
      }
    },
    [askChart, chartCardCounted, chartOffers, store],
  );
  React.useEffect(() => {
    if (isChartMenuOpen)
      chartCardCounted({
        step: 'open',
        what: store.whatChartCardOpensOn(),
      });
  }, [isChartMenuOpen, chartCardCounted, store]);
  let canChartBeScattered = view.chartsOnOffer.some(({ series }) => series.length > 1);
  let chartAskMenu = React.useMemo(
    () =>
      isChartMenuOpen
        ? <ChartAskMenu onOffer={chartOffers} whyNot={chartWhyNot} canPageMakeChart={canPageMakeChart} areKindsForPage={areChartKindsForPage} canBeScattered={canChartBeScattered} onAsked={askChartCounted} change={chartBeingWritten === null ? null : 'agentWrites'} askedOfAgent={chartBeingWritten?.asked ?? ''} isKindAsked={isChartKindAsked} onSteppedBackFromChange={stepBackFromChartWriting} noteOnLastAsk={chartFaultShown === null ? null : chartRefusalText(chartFaultShown)} isNoteOfFault={chartFaultShown !== 'forChat' &&
              chartFaultShown !== 'notHere' &&
              chartFaultShown !== 'noCells' &&
              chartFaultShown !== 'filterCutsTable'} typed={chartAskTyped} onTyped={(typed) => {
              setChartAskTyped(typed);
              setChartAskFault(null);
            }} />
        : null,
    [
      isChartMenuOpen,
      chartOffers,
      chartWhyNot,
      canPageMakeChart,
      areChartKindsForPage,
      canChartBeScattered,
      askChartCounted,
      chartBeingWritten,
      isChartKindAsked,
      stepBackFromChartWriting,
      chartFaultShown,
      chartAskTyped,
    ],
  );
  const { rowsAskedFor } = view;
  let askRowsInChat = React.useCallback(
    (words: string) => {
      let { selectionByAddress: selection, rowsAskedFor: asked } = store.getView();
      let cellsOfTable = asked?.cellsOfTable ?? null;
      let cells =
        selection === null || cellsOfTable === null
          ? null
          : {
              ...selection,
              range: cellsOfTable,
            };
      return askAgentInWords(store, cellsAddedToChat, {
        words,
        cells,
        pressed: ROWS_ASK_PRESSED_LABEL,
      }).then((isAsked) => {
        if (isAsked && store.getView().rowsAskedFor?.wordsThatAreNoFilterOrSort === words)
          store.dispatch({
            kind: 'contextBarMenuChanged',
            menu: 'sort',
            isOpen: false,
          });
        return isAsked;
      });
    },
    [store, cellsAddedToChat],
  );
  let onRowsAskedInChat =
    (isChatToBeHad ?? wasChatToBeHad) && view.selectionByAddress !== null && (rowsAskedFor?.cellsOfTable ?? null) !== null
      ? askRowsInChat
      : null;
  let [isRowsCardOpen, isRowsAgentAsked] = [rowsAskedFor !== null, rowsAskedFor?.isAgentAsked === true];
  React.useEffect(() => {
    if ((isRowsCardOpen || isRowsAgentAsked) && !areWaysInToComeSoon) chatWithAgent.look();
  }, [chatWithAgent, isRowsCardOpen, isRowsAgentAsked, areWaysInToComeSoon]);
  let sortFilterCards = React.useMemo(
    () =>
      rowsAskedFor === null
        ? null
        : <SortFilterCardList card={rowsAskedFor} onAct={actOnRowsAskedFor} onCustomSortAsked={askCustomSort} onAskedInChat={onRowsAskedInChat} />,
    [rowsAskedFor, actOnRowsAskedFor, askCustomSort, onRowsAskedInChat],
  );
  let { tableThatFilterBarAddsTo } = view;
  const isFilterNotDrawnYet = rowsAskedFor?.isFilterNotDrawnYet === true && rowsAskedFor.isOfFilterBar === true;
  let isFilterBarAskShown = isFilterBarAskOpen(view);
  let [filterListTableKey, filterListColumn] = [view.ownFilterList?.tableKey ?? null, view.ownFilterList?.c ?? null];
  const isFilterListOpenerShown =
    filterListOpener !== null &&
    (filterListTableKey === null || (filterListTableKey === filterListOpener.tableKey && filterListColumn === filterListOpener.c));
  let tableCardKey = isFilterNotDrawnYet
    ? rowsAskedFor.tableKey
    : isFilterBarAskShown
      ? tableThatFilterBarAddsTo
      : isFilterListOpenerShown
        ? filterListOpener.tableKey
        : null;
  let [rootFontScaleAtStart] = React.useState(rootFontScale);
  let tableCardSpot = tableCardPlacement(view.grid, tableCardKey, zoom, TABLE_CARD_WIDTH * rootFontScaleAtStart);
  let [tableCardHang, setTableCardHang] = React.useState<TableCardHang | null>(null);
  if ((tableCardHang?.tableKey ?? null) !== tableCardKey)
    setTableCardHang(
      tableCardKey === null
        ? null
        : {
            tableKey: tableCardKey,
            hangBeside: isFilterNotDrawnYet && tableCardSpot !== null,
          },
    );
  let hangsBesideTable = view.recordsOfTable === null && (tableCardHang?.hangBeside ?? (isFilterNotDrawnYet && tableCardSpot !== null));
  let [tableCardX, tableCardY] = tableCardSpot === null ? [null, 0] : [tableCardSpot.x, tableCardSpot.y];
  let tableCardAnchor = useZoomedVirtualAnchor(
    cellsRef,
    zoom,
    React.useMemo(() => (tableCardX === null ? null : new DOMRect(tableCardX, tableCardY, 0, 0)), [tableCardX, tableCardY]),
  );
  let {
    anchor: besideTableAnchor,
    clearAtFoot,
    noteFirstCardDrawn,
    noteColumnsCardDrawn,
  } = useHungTableCardPlace({
    placeOnScreen: tableCardAnchor,
    tableKey: tableCardKey,
    byButton: tableCardSpot?.byButton ?? null,
    zoom,
    grid: cellsRef,
  });
  let { ownFilterList } = view;
  let filterListHung =
    ownFilterList === null || ownFilterList.hangsFrom === null || isFilterListOpenerShown
      ? null
      : hungCardUnderFilterButton({
          ...ownFilterList,
          hangsFrom: ownFilterList.hangsFrom,
        });
  let [filterListHungX, filterListHungY] = filterListHung === null ? [null, 0] : [filterListHung.x, filterListHung.y];
  let {
    anchor: filterListAnchor,
    clearAtFoot: filterListClearAtFoot,
    noteFirstCardDrawn: noteFilterListDrawn,
  } = useHungTableCardPlace({
    placeOnScreen: useZoomedVirtualAnchor(
      cellsRef,
      zoom,
      React.useMemo(
        () => (filterListHungX === null ? null : new DOMRect(filterListHungX, filterListHungY, 0, 0)),
        [filterListHungX, filterListHungY],
      ),
    ),
    tableKey: filterListHung?.whose ?? null,
    byButton: filterListHung?.byButton ?? null,
    goesWithRow: true,
    zoom,
    grid: cellsRef,
  });
  let filterBarCard = React.useMemo(
    () =>
      tableThatFilterBarAddsTo === null
        ? null
        : {
            card: isFilterBarAskShown && !isFilterNotDrawnYet ? rowsAskedFor : null,
            besideTable: besideTableAnchor,
            hangsBesideTable,
            clearAtFoot,
            onDrawn: noteFirstCardDrawn,
            onOpenChange: (isOpen: boolean, event: Event | null) => onMenuOpenChange('sort', isOpen, event, tableThatFilterBarAddsTo),
            onAct: actOnRowsAskedFor,
            onCustomSortAsked: askCustomSort,
            onAskedInChat: onRowsAskedInChat,
          },
    [
      tableThatFilterBarAddsTo,
      isFilterBarAskShown,
      isFilterNotDrawnYet,
      rowsAskedFor,
      besideTableAnchor,
      hangsBesideTable,
      clearAtFoot,
      noteFirstCardDrawn,
      onMenuOpenChange,
      actOnRowsAskedFor,
      askCustomSort,
      onRowsAskedInChat,
    ],
  );
  let filterNotDrawnCard = React.useMemo(
    () => ({
      card: isFilterNotDrawnYet ? rowsAskedFor : null,
      besideTable: besideTableAnchor,
      hangsBesideTable: true,
      clearAtFoot,
      onDrawn: noteFirstCardDrawn,
      onOpenChange: (isOpen: boolean, event: Event | null) => onMenuOpenChange('sort', isOpen, event),
      onAct: actOnRowsAskedFor,
      onCustomSortAsked: askCustomSort,
      onAskedInChat: onRowsAskedInChat,
    }),
    [
      isFilterNotDrawnYet,
      rowsAskedFor,
      besideTableAnchor,
      clearAtFoot,
      noteFirstCardDrawn,
      onMenuOpenChange,
      actOnRowsAskedFor,
      askCustomSort,
      onRowsAskedInChat,
    ],
  );
  let isFilterListFromButton = filterListOpener?.isChip === false && view.recordsOfTable === null;
  let askSortCardFromFilterList = React.useCallback(() => {
    let tableKey = filterListOpener?.tableKey ?? null;
    if (tableKey !== null) onMenuOpenChange('sort', true, null, tableKey);
  }, [filterListOpener, onMenuOpenChange]);
  let filterListChip = React.useMemo(
    () =>
      filterListTableKey === null || filterListColumn === null || filterListOpener?.isChip !== true
        ? null
        : {
            tableKey: filterListTableKey,
            c: filterListColumn,
          },
    [filterListTableKey, filterListColumn, filterListOpener],
  );
  let isCoarsePointer = useCoarsePointer();
  let isWrapOffered =
    view.grid.offersAtSelection?.isTextCutOff === true && view.grid.offersAtSelection.beside !== null && !isCoarsePointer;
  let chartOnOffer = view.chartsOnOffer[0];
  let chartOfferedAtSelection =
    view.grid.offersAtSelection?.isOneCell === false &&
    view.grid.offersAtSelection.beside !== null &&
    !isCoarsePointer &&
    view.viewOnlyBecause === null &&
    !view.isSelectionCutByOwnFilters &&
    !view.isSelectionCutByOwnSort &&
    !view.isChartOfSelectionThere &&
    isChartMadeByPage(chartOnOffer, isChartWritingOn) &&
    chartsMadeByPage.isToBeHad &&
    areChartsKeptNow
      ? chartOnOffer
      : undefined;
  let ofFoundTablesShown = useOfFoundTablesShown(view.grid, filterButtonPointedAt, {
    zoom,
    isOfferDrawn: isWrapOffered || chartOfferedAtSelection !== undefined,
  });
  let offersAtSelection = React.useMemo(
    (): OfferAtSelection[] => [
      ...(isWrapOffered
        ? [
            {
              ...wrapTextTool(),
              onPress: () =>
                chooseCellFormat({
                  wrapText: true,
                }),
            },
          ]
        : []),
      ...(chartOfferedAtSelection === undefined
        ? []
        : [
            {
              id: 'chart',
              icon: chartThumbnailIcon(chartOfferedAtSelection, !canPageMakeChart),
              label: insertChartKindLabel(chartOfferedAtSelection.kind),
              canAct: canPageMakeChart,
              whyNot: null,
              onPress() {
                askChart(chartOfferedAtSelection.kind, '');
                if (cellsRef.current?.ownerDocument.hasFocus() === true) focusCaret();
              },
            },
          ]),
    ],
    [isWrapOffered, chooseCellFormat, chartOfferedAtSelection, canPageMakeChart, askChart, focusCaret],
  );
  let putAwayErrorCard = React.useCallback(
    (cardOf: string) =>
      store.dispatch({
        kind: 'errorCardPutAway',
        cardOf,
      }),
    [store],
  );
  let askFixFromErrorCard = React.useCallback(
    (cardOf: string, isFixedHere: boolean) =>
      store.getView().recordsOfTable === null
        ? askFixOfErrorCard(store, cellsAddedToChat, cardOf, isFixedHere)
        : askToFixConnectedColumn(store, chatWithAgent, cardOf),
    [store, cellsAddedToChat, chatWithAgent],
  );
  let refreshTableOfSheet = React.useCallback(
    (sheetId: SheetId) => {
      dispatchFromSheetTabs({
        kind: 'sheetChosen',
        sheetId,
      });
      store.dispatch({
        kind: 'refreshAsked',
      });
    },
    [store, dispatchFromSheetTabs],
  );
  let isErrorExplained = view.errorExplained !== null;
  React.useEffect(() => {
    if (isErrorExplained && !areWaysInToComeSoon) chatWithAgent.look();
  }, [chatWithAgent, isErrorExplained, areWaysInToComeSoon]);
  const { grid: gridNow, mode, notice, newsOfLoss } = view;
  let selectedPlacementBeforeRef = React.useRef(selectedPlacementId);
  let isPlacementStillThere = React.useEffectEvent(
    (placementId: string) => gridNow.placedViews.some((placed) => placed.placementId === placementId),
  );
  let isCaretFreeToGo = React.useEffectEvent(() => {
    let active = getActiveElement();
    let isInClosingPart = isInsideUnpinnedToast(active) || isInClosingContextBar(active);
    return active === active?.ownerDocument.body || isFocusInCells() || isInClosingPart;
  });
  let placementSelectedByPageRef = React.useRef<string | null>(null);
  let openPlacedViewMenuIfOwed = React.useEffectEvent((placementId: string) => {
    let isOwed = placementBeforeKeysListRef.current === placementId;
    placementBeforeKeysListRef.current = null;
    let doc = cellsRef.current?.ownerDocument;
    if (isOwed && doc?.hasFocus() === true) cardUnderChartRef.current?.open(placementId);
  });
  React.useLayoutEffect(() => {
    let placementBefore = selectedPlacementBeforeRef.current;
    selectedPlacementBeforeRef.current = selectedPlacementId;
    let wasMenuOwed = placementLeftRef.current === placementBefore;
    placementLeftRef.current = null;
    let wasSelectedByPage = placementSelectedByPageRef.current === selectedPlacementId;
    placementSelectedByPageRef.current = null;
    let doc = cellsRef.current?.ownerDocument;
    if (doc === undefined) return;
    if (selectedPlacementId !== undefined) {
      openPlacedViewMenuIfOwed(selectedPlacementId);
      if (placementIdOfElement(doc.activeElement) === selectedPlacementId) return;
      let caretComes = howCaretComesToPlacedView({
        isCaretOfPressOnItsWay: isRefocusingAfterPressRef.current,
        hasPageCaret: doc.hasFocus(),
        isCaretFreeToGo: isCaretFreeToGo() || wasSelectedByPage,
      });
      if (caretComes === 'comesByItself') return;
      if (caretComes === 'isBrought') return focusCaret();
      let act: PlacedViewAct = {
        kind: 'leave',
        isForCells: false,
      };
      return store.dispatch({
        kind: 'placedViewActedOn',
        placementId: selectedPlacementId,
        act,
      });
    }
    if (placementBefore === undefined) return;
    if (wasMenuOwed && isPlacementStillThere(placementBefore)) return;
    let isCaretNowhere = doc.activeElement === doc.body || placementIdOfElement(doc.activeElement) !== null;
    if (isCaretNowhere && doc.hasFocus()) return focusCaret();
    if (isCaretNowhere && doc.activeElement instanceof HTMLElement) doc.activeElement.blur();
    return;
  }, [selectedPlacementId, focusCaret, store]);
  let selectAddedChart = React.useEffectEvent((placementId: string) => {
    if (addedChartView?.placementId !== placementId) return;
    let isCaretInContextBar = mayTakeCaretFromBarRef.current && formatToolsRef.current?.contains(getActiveElement()) === true;
    if (isPageLeftUntouched() || !(isCaretFreeToGo() || isCaretInContextBar)) return;
    if (!isAddedChartStillAtPress(chartMaking, store.getView())) return;
    placementSelectedByPageRef.current = isCaretInContextBar ? placementId : null;
    store.dispatch({
      kind: 'placedViewActedOn',
      placementId,
      act: {
        kind: 'select',
        isByKey: true,
        hasJustArrived: true,
      },
    });
  });
  let addedChartPlacement = addedChartView?.placementId;
  let selectedAddedChartRef = React.useRef<string | null>(null);
  let isCaretStillSettling = React.useEffectEvent(() => {
    let active = getActiveElement();
    return active === active?.ownerDocument.body || (active?.closest(`[${CONTEXT_BAR_PART_ATTRIBUTE}]`) ?? null) !== null;
  });
  React.useEffect(() => {
    let doc = cellsRef.current?.ownerDocument;
    let win = doc?.defaultView ?? null;
    if (addedChartPlacement === undefined || isChartMenuOpen) return;
    if (doc === undefined || win === null) return;
    if (selectedAddedChartRef.current === addedChartPlacement) return;
    selectedAddedChartRef.current = addedChartPlacement;
    let tryAfterFrame = (triesLeft: number): void =>
      afterNextFrameOrTimeout(
        win,
        () => (triesLeft > 0 && isCaretStillSettling() ? tryAfterFrame(triesLeft - 1) : selectAddedChart(addedChartPlacement)),
      );
    return tryAfterFrame(ADDED_CHART_SELECT_TRIES);
  }, [addedChartPlacement, isChartMenuOpen]);
  let focusWrapperRef = React.useRef<Element | null>(null);
  React.useLayoutEffect(() => {
    let doc = cellsRef.current?.ownerDocument;
    if (doc?.hasFocus() === true && doc.activeElement === focusWrapperRef.current) focusControlInWrapper(doc.activeElement);
  });
  let [gridRight, gridBottom] = [gridNow.body.left + gridNow.body.width, gridNow.body.top + gridNow.body.height];
  let sizeOfGrid = React.useMemo(
    () => ({
      gridWidth: gridRight,
      gridHeight: gridBottom,
      density: gridNow.density,
    }),
    [gridRight, gridBottom, gridNow.density],
  );
  let importOnGrid = useImportOnGrid({
    open: view.importOfAFile,
    listedSheets: view.listedSheets,
    locale: view.locale,
    sizeOfGrid,
    isImportAsNewSheetUnanswered: view.isImportAsNewSheetUnanswered,
    zoom,
    onConfirmed: confirmImport,
    onDropped: dropImport,
    onEscaped: escapeImport,
  });
  let saveStatus =
    saveCard?.isAboutConnection === true ? null : saveStatusText(view.saving, view.hasUnsavedEdits, isRetryingLong, isEditingPaused);
  let saveLineWords =
    (isRetryingLong ? null : saveStatus) ??
    announcedConnectionWords ??
    (saveStatus === null && (view.fractionSavedToShow !== null || isLongSaveToldNow) ? savingChangesText() : null) ??
    (isAllSavedSaid ? allChangesSavedText() : null);
  let [connectionBackSay, setConnectionBackSay] = React.useState<ConnectionBackSay>('none');
  let nextConnectionBackSay = nextConnectionBackSayImported(connectionBackSay, {
    isReconnectingSaid: announcedConnectionWords !== null,
    isOpen: connection === null,
    isLineTaken: saveLineWords !== null,
  });
  if (nextConnectionBackSay !== connectionBackSay) setConnectionBackSay(nextConnectionBackSay);
  if (useIsTrueForVisibleMs(connectionBackSay === 'backSaid', SAID_NOTICE_SHOWN_MS) && connectionBackSay === 'backSaid') setConnectionBackSay('none');
  const isNoticeShown = notice !== null && !isNoticeApartFromSaveCard(notice, saveCard);
  const doesNoticeGiveWay = isNoticeShown && noticeGivesWay(notice) && mode.kind !== 'editing';
  React.useEffect(() => {
    if (!doesNoticeGiveWay) return;
    let timer = setTimeout(
      () =>
        store.dispatch({
          kind: 'noticeDismissed',
          notice,
        }),
      DEFAULT_TOAST_TIMEOUT_MS,
    );
    return () => clearTimeout(timer);
  }, [store, notice, doesNoticeGiveWay]);
  const isExcelDropNoticeUseless =
    notice?.kind === 'fileNotImported' && notice.why === 'excelFileDropped' && !filesOfferedToAgent.includes('computer');
  React.useEffect(() => {
    if (isExcelDropNoticeUseless)
      store.dispatch({
        kind: 'noticeDismissed',
        notice,
      });
  }, [store, notice, isExcelDropNoticeUseless]);
  let { peopleList } = view;
  let highlightedPerson = peopleList?.rows[peopleList.highlightedRow];
  let personChipGoneTo =
    peopleList?.inField?.find(({ userId }) => userId === peopleList.chipGoneTo)?.name ??
    optionsInField?.find(({ optionId }) => optionId === dropdownList?.chipGoneTo)?.label;
  let peopleListAnnouncement = highlightedOptionAnnouncement(peopleList?.card ?? null);
  let [isEntryLiveRegionOn, setIsEntryLiveRegionOn] = React.useState(true);
  let [isListLiveRegionOn, setIsListLiveRegionOn] = React.useState(true);
  let isEditorACombobox = gridNow.isEditorAComboBox || gridNow.isEditorOverCalendar || isInBoxOfOneLine;
  let isComboboxInCell = isEditorACombobox && peopleList?.under !== 'formulaBar';
  let activeDescendantId =
    dropdownList !== null
      ? dropdownListIds(dropdownList)
      : peopleList?.under === 'cell'
        ? peopleListCardIds(peopleList)
        : view.timeList !== null
          ? timeListActiveDescendant(view.timeList)
          : view.functionList !== null && typingTarget === 'cell'
            ? functionListActiveDescendant(view.functionList)
            : typingTarget === 'cell'
              ? formulaOfferActiveDescendant(formulaFromWords)
              : null;
  let peopleListAriaForVoiceOver =
    mode.kind === 'navigating' && dropdownList === null && peopleList !== null ? peopleListIdsForVoiceOver(peopleList) : null;
  let dropdownAriaOnIos =
    mode.kind === 'navigating' && dropdownList !== null ? dropdownListIdsForVoiceOver(dropdownList) : peopleListAriaForVoiceOver;
  let isListOfHiddenTextOpen = useInvisibleGridText && (dropdownList !== null || (peopleList?.rows.length ?? 0) > 0);
  let isAndroidPickUnanswered = IS_ANDROID_SHEET_BROWSER && view.isPickFromDropdownUnanswered;
  let isGridHiddenFromReaders = useGridHiddenFromReaders(cellsRef, isAndroidPickUnanswered);
  let isGridTabStop = isGridHiddenFromReaders && typingTarget === 'grid';
  let isListTiedOnMacSafari = dropdownAriaOnIos !== null && IS_APPLE_SYSTEM_FONT;
  let [wasListTiedOnMacSafari, setWasListTiedOnMacSafari] = React.useState(isListTiedOnMacSafari);
  if (wasListTiedOnMacSafari !== isListTiedOnMacSafari) {
    setWasListTiedOnMacSafari(isListTiedOnMacSafari);
    if (!isListTiedOnMacSafari) setIsZoomSettling(true);
  }
  React.useLayoutEffect(() => (isListTiedOnMacSafari ? markZoomSettling : undefined), [isListTiedOnMacSafari, markZoomSettling]);
  let entryOverlapOfGridlines = gridNow.editorBox === null ? NO_OFFSET : entryGridlineOverlap(gridNow.editorBox, gridNow.editorScale);
  let sheetBehindSidePaneClass = isSidePaneDrawn ? SHEET_BEHIND_SIDE_PANE_CLASS : '';
  let tabsAway = useTabsAway(mode.kind === 'editing');
  let areTabsAway = tabsAway.areTabsAway && !isSidePaneDrawn;
  let isFrameShortened = tabsAway.isFrameShortened && !isSidePaneDrawn;
  let areAllBarsTallerThanTabs = barsPulledByFinger.heightOfAll > barsPulledByFinger.heightOfTabs;
  if (barsPulledByFinger.bars === 'away' && (!canBarsGoAway() || areAllBarsTallerThanTabs !== (footBar !== null))) barsPulledByFinger.bringBack();
  let barsAtFoot = useIsPhoneWide() && mode.kind !== 'editing' && !areTabsAway ? barsPulledByFinger.bars : 'inPlace';
  React.useLayoutEffect(() => {
    if (barsAtFoot !== 'comingBack') measureGridRef.current?.();
  }, [barsAtFoot]);
  let isNarrowWithFormatBar = useNarrowByTouch() && view.formatOfSelection !== null;
  let narrowLayout = useNarrowLayout(overGridRef, zoom);
  let areToolsDocked = narrowLayout.mayToolsDock && view.formatOfSelection !== null && versionLook === null && !isSidePaneDrawn;
  let doTabsGiveWay = areToolsDocked && !narrowLayout.isRoomForTabs;
  let isFootCovered = areTabsAway || (mode.kind === 'editing' && !isSidePaneDrawn);
  useFootInsetOf(isNarrowWithFormatBar && isFootCovered ? footBar : null);
  let leaveMenuAndEntryOnPress = () => {
    let { contextBarMenu, mode: latestMode } = store.getView();
    if (contextBarMenu !== null) onMenuOpenChange(contextBarMenu, false, null);
    if (latestMode.kind === 'editing')
      store.dispatch({
        kind: 'entryLeft',
      });
  };
  let takeViewBack = () => {
    let { isFollowingAgent, isFollowingPerson, grid: latestGrid } = store.getView();
    if (isFollowingAgent || isFollowingPerson || latestGrid.yetToGlide !== null)
      store.dispatch({
        kind: 'viewTakenBack',
      });
  };
  let shownSheet = view.listedSheets.find(({ isShown }) => isShown);
  let shownSheetName = shownSheet?.name ?? sheetMessages.sheet();
  useSheetSwitchMotion(zoomedGridRef, {
    tabs: view.listedSheets,
    isAgentFollowed: view.isFollowingAgent,
    isEntryOpen: view.mode.kind === 'editing',
    zoom,
    grid: gridNow,
  });
  let cellEditorDescribedBy = describedByOfCellEditor(isKeyboardLikely || isKeyboardSeenInMoves, view.areFormulasShown);
  let activeCellElementId =
    view.isCaretWithCellsBeforeEntryEnds || isZoomSettling || (isEditorBlurredOnAndroid && !isGridFocusHeld)
      ? null
      : gridNow.activeCellElementId;
  let activeDescendantOfCells =
    IS_ANDROID_SHEET_BROWSER && !isGridFocusHeld && !view.isCaretWithCellsBeforeEntryEnds ? gridNow.activeCellElementId : activeCellElementId;
  let entryBoxStyle =
    gridNow.editorBox === null
      ? null
      : cellEntryBoxStyle(gridNow.editorBox, gridNow.body, gridNow.editorFormat, gridNow.editorKeepsClear, {
          lineCount: gridNow.editorLineCount,
          foldsAt: gridNow.editorFoldsAt,
          scale: gridNow.editorScale,
        });
  let areReferencesWritten =
    view.referencesInEntry.some(({ writtenAt }) => writtenAt !== undefined) &&
    formulaFromWords.stage?.kind !== 'asked' &&
    !(formulaFromWords.stage?.kind === 'proposed' && formulaFromWords.stage.isArriving);
  let areReferencesOfCellHued =
    mode.kind !== 'editing' &&
    view.formulaOfFixOnEntryCell === null &&
    !(formulaBarLines.areLinesFolded && formulaBarLines.opensAsCard) &&
    view.referencesOfEntryCell.length > 0;
  let areReferencesHued =
    areReferencesWritten &&
    !isInBoxOfOneLine &&
    !gridNow.isEntryAmongChips &&
    gridNow.editorPaints.fill === null &&
    gridNow.editorPaints.text === null;
  let isEditingFormula = mode.kind === 'editing' && !isInBoxOfOneLine && isFormulaText(mode.text);
  let renderCellEditor = (isWaitingBox: boolean) => {
    if (mode.kind !== 'editing' || view.entryCellText === null) return null;
    let editorProps = {
      className: 'sheet-cell-editor',
      lang: sheetLanguageMarker(),
      'aria-label':
        view.entrySheetName === null ? editingCellLabel(view.entryCellText) : editingCellOnSheetLabel(view.entryCellText, view.entrySheetName),
      'aria-busy': formulaFromWords.stage?.kind === 'asked' || undefined,
      'aria-hidden': (isGridHiddenFromReaders && typingTarget === 'formulaBar') || undefined,
      ...(gridNow.isEditorOverCalendar
        ? calendarCellComboboxProps(view.calendar !== null, activeDescendantId)
        : comboboxAriaProps(gridNow.isEditorAComboBox || isWaitingBox, activeDescendantId)),
      ...PLAIN_TEXT_FIELD_PROPS,
      ...cellFieldKeyProps,
      'data-starts-on-line-at-left': entryOverlapOfGridlines.x > 0 || undefined,
      'data-holds-one-line': isWaitingBox || mode.holdsOneLine || mode.isInBoxOfOneLine,
      'data-is-as-wide-as-may-be': (entryBoxStyle !== null && entryBoxStyle.minWidth === entryBoxStyle.maxWidth) || undefined,
      'data-floats-over-other-sheet': view.sheetPointedIn !== null || undefined,
      'data-is-expanded': gridNow.expandedEntryCard !== null || undefined,
      'data-flag-stands': gridNow.editorFlagStands ?? undefined,
      'data-is-under-hues': areReferencesHued || undefined,
      style:
        peopleListPlacement !== null
          ? entryEditorLineStyle(CHIP_FIELD_LINE_HEIGHT, DEFAULT_CELL_FORMAT.font)
          : {
              ...entryEditorStyle(entryBoxStyle ?? OFFSCREEN_SPOT, gridNow.editorFormat.font, isEditingFormula),
              ...fillPaintStyle(gridNow.editorPaints.fill),
              ...textPaintStyle(gridNow.editorPaints.text),
            },
      ...(peopleListPlacement === null && paintDataAttributes(gridNow.editorPaints)),
      value: mode.text,
      // The rich editor's div has been made an EntryEditorElement, so its target carries `value`.
      onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement> | EntryEditorChange) => onFieldInput('cell', event as FieldInput),
      onFocus: () => {
        if (!store.mayAnEntryOpenOrEnd()) moveEntryToUnlessThere('cell');
      },
    };
    let { autoComplete, ...editorPropsWithoutAutoComplete } = editorProps;
    return isWaitingBox
      ? <VersionNameField ref={setCellEditorElement} {...GRID_KEY_FIELD_PROPS} {...editorProps} aria-describedby={cellEditorDescribedBy} onBlur={({ relatedTarget, currentTarget }: React.FocusEvent<HTMLElement>) => noteEditorBlur(relatedTarget, currentTarget.ownerDocument)} onFocus={() => {
            editorProps.onFocus();
            noteEditorFocus();
          }} />
      : <LingeringEntryInput ofCell={entryCellOnPhone} drawn={!gridNow.isEntryAmongChips
            ? {
                as: 'editor',
                ref: setTypingFieldElement,
                ...editorPropsWithoutAutoComplete,
                references: areReferencesHued ? view.referencesInEntry : NO_REFERENCES,
                brackets: view.matchingBrackets,
                looks: gridNow.editorLooks,
                areLooksSeen: gridNow.areEditorLooksSeen,
                marksOfCell: gridNow.marksOfEntryCell,
                areSignsRead: gridNow.doesEntryReadSigns,
                textHeldAsEntryOpened: gridNow.textHeldAsEntryOpened,
                areSignsLeftAsTyped: gridNow.areSignsLeftAsTyped,
                numbersOfLines: gridNow.editorNumbersOfLines,
                caretToPut: gridNow.editorCaretToPut,
                onMarkAsked: (toggle: FontMark) =>
                  chooseCellFormat({
                    toggle,
                  }),
                selectionHeld: view.linkForm?.inEntry,
                onBoxPressed: (line: number) =>
                  store.dispatch({
                    kind: 'boxOfLinePressedInEntry',
                    line,
                  }),
              }
            : {
                as: 'textArea',
                ref: setTypingFieldElement,
                rows: 1,
                ...editorProps,
                placeholder:
                  chipCountInField === null
                    ? undefined
                    : addPeopleOrOptionsLabel({
                        people: peopleInField,
                        options: optionsInField,
                      }),
              }} />;
  };
  let cellEditor = <>{(isInBoxOfOneLine ? null : renderCellEditor(false)) ??
        <LingeringEntryInput drawn={null} />}{(isInBoxOfOneLine ? renderCellEditor(true) : null) ??
        (<VersionNameField ref={setCellEditorElement} {...GRID_KEY_FIELD_PROPS} className="sheet-cell-editor" lang={sheetLanguageMarker()} data-is-waiting data-frame-waiting-field onBlur={({ relatedTarget, currentTarget: { ownerDocument: doc } }: React.FocusEvent<HTMLElement>) => {
            isShiftHeldRef.current = false;
            noteEditorBlur(relatedTarget, doc);
            if (relatedTarget !== null || focusTrackerRef.current?.isUnderWay() === true) return;
            if (isModalOpen(store.getView())) return;
            setTimeout(() => {
              if (doc.hasFocus()) restoreFocus();
            });
          }} onFocus={({ relatedTarget }: React.FocusEvent<HTMLElement>) => {
            let latestView = store.getView();
            if (areCellsOffLimits(latestView) && latestView.mode.kind !== 'editing')
              gridFocusRef.current?.focus({
                preventScroll: true,
              });
            else if (IS_ANDROID_SHEET_BROWSER && !(wasEditorLeftForNothingRef.current && relatedTarget === null)) markZoomSettling();
            noteEditorFocus();
          }} hidden={isViewOnly} readOnly={isViewOnly} aria-hidden={typingTarget !== 'grid' || undefined} tabIndex={isGridTabStop ? 0 :-1} aria-label={shownSheetName} aria-describedby={cellEditorDescribedBy} {...(dropdownAriaOnIos === null ? cellEntryComboboxProps(isGridHiddenFromReaders || isListOfHiddenTextOpen ? null : activeCellElementId) : comboboxAriaProps(true, dropdownAriaOnIos))} {...PLAIN_TEXT_FIELD_PROPS} {...cellFieldKeyProps} style={peopleListPlacement !== null
              ? entryEditorLineStyle(CHIP_FIELD_LINE_HEIGHT, DEFAULT_CELL_FORMAT.font)
              : entryEditorStyle(
                  gridNow.boxUnderWaitingBox === null
                    ? {
                        left: gridNow.body.left,
                        top: gridNow.body.top,
                      }
                    : cellEntryBoxStyle(gridNow.boxUnderWaitingBox, gridNow.body, gridNow.editorFormat, gridNow.waitingBoxKeepsClear),
                  gridNow.editorFormat.font,
                  false,
                )} value={waitingBoxText} onChange={(event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => onFieldInput('cell', event)} onKeyDown={(event: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
            cellFieldKeyProps.onKeyDown(event);
            keepCaretAtEndOnTyping(event);
          }} />)}</>;
  let entryTextLooks =
    mode.kind !== 'editing' || view.entryCellText === null
      ? null
      : {
          text: mode.text,
          font: DEFAULT_CELL_FORMAT.font,
        };
  let { formatsThatFit, takesDropdownFromInsert } = view.formatOfSelection ?? {};
  let isSelectionOfDropdown = view.formatOfSelection?.numberFormat.choice === 'dropdown';
  let insertChoicesOfCellControls = React.useMemo(
    () =>
      formatsThatFit === undefined || takesDropdownFromInsert === undefined
        ? []
        : cellControlInsertChoices({
            formatsThatFit,
            takesDropdown: takesDropdownFromInsert,
            isOneRangeNeeded: view.isOneRangeNeeded,
            isDropdown: isSelectionOfDropdown,
          }),
    [formatsThatFit, takesDropdownFromInsert, view.isOneRangeNeeded, isSelectionOfDropdown],
  );
  let areContextToolsHeld = mode.kind === 'editing' || view.contextBarMenu !== null;
  let [areContextToolsRestedOn, setAreContextToolsRestedOn] = React.useState(false);
  let [contextTools, setContextTools] = React.useState<ContextToolsState>({
    shown: contextToolsShapeOf(view.selectionSeen),
    hasSortAndFilter: view.isSortAndFilterOnBar,
    actSeen: null,
  });
  let contextToolsNext = nextContextToolsState(contextTools, view, {
    isHeld: areContextToolsHeld,
    isRestedOn: areContextToolsRestedOn,
  });
  if (contextToolsNext !== contextTools) setContextTools(contextToolsNext);
  let numberFormatListTold = React.useMemo(
    () => ({
      onTyped: (text: string) =>
        store.dispatch({
          kind: 'typedInListOfNumberFormats',
          text,
        }),
      onAgentAsked: askAgentForNumberFormat,
      onEscaped: escapeCustomNumberFormat,
      onEntered: enterCustomNumberFormat,
      onTaken: () => {},
    }),
    [store, askAgentForNumberFormat, escapeCustomNumberFormat, enterCustomNumberFormat],
  );
  let customNumberFormatInList = view.customNumberFormat?.typedIn === 'list' ? view.customNumberFormat : null;
  let isAgentOfferedForPattern = view.isAgentOfferedForPattern && !isComposing;
  let numberFormatList = React.useMemo(
    () => ({
      entry: customNumberFormatInList,
      isAgentOffered: isAgentOfferedForPattern,
      told: numberFormatListTold,
    }),
    [customNumberFormatInList, isAgentOfferedForPattern, numberFormatListTold],
  );
  let contextBar =
    view.formatOfSelection !== null &&
    (<div className="sheet-context-bar" data-is-shown="true" data-stands="footBar"><FormattingToolbar ref={formatToolsRef} isSwipedRow={isNarrowWithFormatBar} isPolishOn placesInSharedBar={null} onSortOfSheetAsked={view.columnToSortBy === null ? null : askSortOfSheet} isEntryOpen={mode.kind === 'editing'} whyNoToolForCells={selectedPlacementId === undefined ? null : chartMessages.toolIsNotForCharts()} formatOfSelection={view.formatOfSelection} sectionShows={contextToolsNext.shown} onSectionRestedOn={setAreContextToolsRestedOn} arePeopleSelected={view.selectionSeen.cellsAre === 'person'} selectedRowCount={view.selectedRowCount} selectedColumnCount={view.selectedColumnCount} canMergeSelection={view.canMergeSelection && !view.isOneRangeNeeded} canUnmergeSelection={view.canUnmergeSelection && !view.isOneRangeNeeded} isOneRangeNeeded={view.isOneRangeNeeded} colorsThatWin={view.colorsThatWin} onMergeChangeChosen={chooseMergeChange} onCheckboxesSet={setCheckboxesInToolbar} onSheetChangeChosen={chooseSheetChangeInToolbar} canWriteFigures={view.hasFiguresToWrite} onFigureChosen={chooseFigureInToolbar} isPaneOfDropdownOpen={view.isSidePaneAboutDropdown} canDropdownBeRemoved={view.canDropdownBeRemoved} onPaneOfDropdownAsked={toggleSidePane} openMenu={isFilterBarAskShown ? null : view.contextBarMenu} isSheetMenuOpen={view.menu?.isOfContextBar === true && !isMenuHoldingField(view.menu)} onFormatChosen={chooseCellFormatAtFoot} onChosenByOwnTool={ownToolOfFormatCounted} workbookInFormatMenu={workbookSettings} formatInList={numberFormatList} borderPen={view.borderPen} onBordersChosen={chooseBorders} onBorderPenChanged={changeBorderPen} areGridlinesHidden={view.grid.areGridlinesHidden} onGridlinesToggled={toggleGridlines} whatColorPickerShows={store.whatColorPickerShows} onMenuOpenChange={onMenuOpenChange} howPickerWasAskedInCellsMenu={getContextBarMenuOpenedBy} onSheetMenuAsked={askContextBarMenu} areConditionalFormatsOpen={conditionalFormats?.drawnAs === 'pane'} onConditionalFormatsAsked={askConditionalFormats} isPickerAskedByKeyRef={isPickerAskedByKeyRef} cardOfConditionalFormats={conditionalFormatsCard} cardOfChart={chartAskMenu} cardOfSortAndFilter={isFilterBarAskShown ? null : sortFilterCards} isSortAndFilterOnBar={contextToolsNext.hasSortAndFilter} isChartOffered={areChartsKeptNow} whyNoChart={chartNotice} onKeyDown={onToolbarKeyDown} inserts={insertChoicesOfCellControls} onInsertChosen={insertCellControlFromToolbar} /></div>);
  let versionBar =
    versionLook !== null &&
    view.versionHistory !== null &&
    (<EarlierVersionBar history={view.versionHistory} look={versionLook} onAct={onVersionHistoryAct} barRef={versionBarRef} onRoomForRestore={setIsRestoreInBar} onKeyDown={onFormatToolsKeyDown} onGoneWithKeyboard={focusCaret} />);
  let children = <AddressField address={rangeOfLinesOf(view.allSelectedText, view.selectionIsOf)} nameOfSelection={view.nameOfSelection} namedRanges={view.namedRangesToGoTo} store={store} isUnfinishedFormulaOpen={view.isUnfinishedFormulaOpen} leaveEntry={leaveEntryIfEditing} onPaneAsked={view.viewOnlyBecause === null ? askNamedRanges : null} onMenuOpenChange={onNamedRangesLayerOpenChange} hasKeyBroughtKeyboard={hasKeyBroughtKeyboard} isPolishOn />;
  let interactiveViewId = view.interactive?.viewId ?? null;
  let isAboutSelectionOffered =
    versionLook === null && view.recordsOfTable === null && interactiveViewId === null && (selectedPlacementId !== undefined || view.selectedCellCount > 1);
  let [cellsOfferedFor, setCellsOfferedFor] = React.useState<string | null>(null);
  let [isInteractiveDrawn, setIsInteractiveDrawn] = React.useState(false);
  let canWriteInInteractive =
    view.interactive !== null &&
    view.viewOnlyBecause === null &&
    (view.interactive.countOfCellsToReset > 0 || view.interactive.hasDefaultsToSave || view.interactive.hasChangesToUndo);
  let isTablePointedIn = view.recordsOfTable !== null && view.sheetPointedIn !== null;
  let isOwnEntryOpen = view.recordsOfTable !== null && isEditingWithoutPointing(view);
  let isRecordsPointedIn = isTablePointedIn || isOwnEntryOpen;
  let { at: pointedAt, anchor: pointedAnchor } = view.pointedReference ?? {};
  let pointedColumnId = pointedAt?.sheetId === view.recordsOfTable?.sheetId ? (pointedAt?.columnId ?? null) : null;
  let sheetOfOwnBar = interactiveViewId ?? (isTablePointedIn ? null : view.recordsOfTable?.sheetId) ?? null;
  let isSidePaneCard = isSidePaneDrawn;
  let sidePaneCardOver: SidePaneCardOver | null = !isSidePaneCard ? null : sheetOfOwnBar !== null || view.recordsOfTable !== null ? 'whatStandsForCells' : 'cells';
  let sheetBesidePaneProps = besideSidePaneProps(sidePaneWidth, isSidePaneDrawn, isSidePaneCard);
  React.useLayoutEffect(() => {
    sidePaneCardOverRef.current = sidePaneCardOver;
    measureGridRef.current?.();
  }, [sidePaneCardOver]);
  let pickColumnOfTable = React.useCallback<RecordsTableProps['onNamePressed']>(
    (c, element, isExtending) => {
      let latestView = store.getView();
      let { recordsOfTable, sheetPointedIn, ownFilterList } = latestView;
      if (sheetPointedIn !== null || isEditingWithoutPointing(latestView))
        store.dispatch({
          kind: 'columnOfConnectedTablePicked',
          c,
          isExtending,
          ...caretInEntryNow(),
        });
      else if (ownFilterList?.c === c) shutOwnFilterList();
      else if (recordsOfTable !== null) openFilterListAt(recordsOfTable.sheetId, c, element);
    },
    [store, caretInEntryNow, shutOwnFilterList, openFilterListAt],
  );
  let pickCellOfTable = React.useCallback<RecordsTableProps['onCellPicked']>(
    (cellId, isExtending, pickedBy) => {
      store.dispatch({
        kind: 'cellOfConnectedTablePicked',
        cellId,
        isExtending,
        ...(typeof pickedBy === 'string' && {
          pressedBy: pickedBy,
        }),
        ...caretInEntryNow(),
      });
      if (typeof pickedBy !== 'string') store.lookOnceEventsAreFinished(pickedBy.key.oncePicked);
    },
    [store, caretInEntryNow],
  );
  let isTableOpen = view.recordsOfTable !== null;
  let askMenuInTable = React.useCallback<RecordsTableProps['onMenuAsked']>(
    ({ x, y }, on, pressedBy) => {
      let cells = cellsRef.current;
      if (cells === null) return;
      let opensAt = pointInZoomedElement(cells, zoom, {
        clientX: x,
        clientY: y,
      });
      store.dispatch({
        kind: 'menuAsked',
        at: null,
        inTable: {
          opensAt,
          on,
        },
        ...(pressedBy === 'mouse' && {
          isByMouse: true,
        }),
      });
      if (!(pressedBy instanceof Element)) return;
      store.onceEventsAreFinished(() => {
        if (store.getView().menu !== null) armCellMenuTouchGuard(pressedBy);
      });
    },
    [store, zoom],
  );
  let lastCellOfTableMeasuredRef = React.useRef('');
  let onCellMeasured = React.useCallback<RecordsTableProps['onCellMeasured']>(
    (cellId, box, showsIn, text) => {
      let cells = cellsRef.current;
      if (cells === null) return;
      let unzoomed = ({ x: clientX, y: clientY, width, height }: DOMRect) => {
        let { x: left, y: top } = pointInZoomedElement(cells, zoom, {
          clientX,
          clientY,
        });
        return {
          left,
          top,
          width: width / zoom,
          height: height / zoom,
        };
      };
      let measured = {
        cellId,
        box: box === null ? null : unzoomed(box),
        showsIn: unzoomed(showsIn),
        clearBeforeText: text.clearBeforeText / zoom,
        fontSizeInPixels: text.fontSizeInPixels / zoom,
      };
      let measuredText = JSON.stringify(measured);
      if (measuredText === lastCellOfTableMeasuredRef.current) return;
      lastCellOfTableMeasuredRef.current = measuredText;
      store.dispatch({
        kind: 'cellOfTableMeasured',
        measured,
      });
    },
    [store, zoom],
  );
  let onFormulaColumnAsked = React.useCallback(() => {
    let columns = store.getView().recordsOfTable?.columns ?? [];
    let namesTaken = new Set(columns.map(({ name }) => name.toLowerCase()));
    let number = columns.length + 1;
    while (namesTaken.has(unnamedConnectedColumnLabel(number).toLowerCase())) number += 1;
    store.dispatch({
      kind: 'formulaColumnAsked',
      name: unnamedConnectedColumnLabel(number),
      wordsOfName: aggregateColumnWordOrder(),
    });
  }, [store]);
  let isFormulaColumnRenameRef = React.useRef(false);
  let onFormulaColumnActedOn = React.useCallback<RecordsTableProps['onFormulaColumnActedOn']>(
    (c, act) => {
      isFormulaColumnRenameRef.current = act === 'rename';
      store.dispatch({
        kind: 'formulaColumnActedOn',
        c,
        act,
      });
      store.onceEventsAreFinished(() => {
        if (store.getView().mode.kind !== 'editing') isFormulaColumnRenameRef.current = false;
      });
    },
    [store],
  );
  React.useLayoutEffect(() => {
    if (!isFormulaColumnRenameRef.current || typingTarget !== 'cell') return;
    isFormulaColumnRenameRef.current = false;
    let formulaBar = activeEditorRef.current;
    if (view.selectedInTable?.active?.line === 0) formulaBar?.setSelectionRange(0, formulaBar.value.length);
  });
  let isTableEventUnfinished = React.useCallback(() => store.isEventUnfinished(), [store]);
  let onRecordsKeyDown: RecordsTableProps['onKeyForCells'] = (event, look) => {
    let key = normalizedKeyEvent(event);
    let { mode: latestMode, escapeInCells, notice: latestNotice, isFormulaBarReadOnly } = store.getView();
    let act = keyActOf(latestMode, key, null, escapeInCells === 'letsGo' ? escapeInCells : 'leaves');
    let keyOnRecords = act === null ? undefined : KEY_ACTS_ON_RECORDS.get(act.kind);
    if (act === null || keyOnRecords === undefined || isAddressComposing(event.nativeEvent) || event.key === 'Tab') return;
    if (!mayKeyActHere(event, act, latestMode) || isKeyOfMenu(event)) return;
    event.preventDefault();
    if (latestNotice !== null && doesStepOutLeaveNotice(act, latestNotice, saveCard)) {
      if (!event.repeat)
        store.dispatch({
          kind: 'noticeDismissed',
          notice: latestNotice,
        });
    } else if ((keyOnRecords === 'opens' || event.key === 'F2') && isFormulaBarReadOnly) {
      if (!event.repeat) focusTypingTarget('formulaBar');
    } else if (
      (store.dispatch({
        kind: 'keyPressed',
        ...key,
      }),
      keyOnRecords === 'moves')
    )
      store.lookOnceEventsAreFinished(look);
  };
  let sizeColumnOfTable = React.useCallback<RecordsTableProps['onColumnSized']>(
    (sheetId, c, widthInPixels, look) => {
      store.dispatch({
        kind: 'columnOfConnectedTableSized',
        sheetId,
        c,
        widthInPixels,
      });
      store.lookOnceEventsAreFinished(look);
    },
    [store],
  );
  let copyOtherText = React.useCallback(
    (text: string, name: string) => {
      let ownerDocument = cellsRef.current?.ownerDocument;
      let isCopied = ownerDocument !== undefined && copyTextWithExecCommand(ownerDocument, text);
      if (isCopied) clipboard.somethingElseCopiedHere();
      store.dispatch(
        isCopied
          ? {
              kind: 'otherThanCellsCopied',
              name,
            }
          : {
              kind: 'copyRefused',
              asked: 'copy',
              keyInstead: null,
            },
      );
      return isCopied;
    },
    [store, clipboard],
  );
  let copyFromTableColumn = React.useCallback<RecordsTableProps['onCopyChosen']>(
    ({ columnId, reference }, what) => {
      if (what === 'column') {
        store.dispatch({
          kind: 'columnOfConnectedTablePicked',
          c: columnId,
        });
        return askCopyOrCutFromMenu('copy');
      }
      return void copyOtherText(reference, reference);
    },
    [store, copyOtherText, askCopyOrCutFromMenu],
  );
  let onInteractiveChanged = React.useEffectEvent(() => {
    if (((sheetOfOwnBar !== null && isFocusInCells()) || isFocusNowhere()) && document.hasFocus()) focusCaret();
  });
  let isInteractiveAskOffered = !isViewOnly && (isChatToBeHad ?? wasChatToBeHad);
  let interactiveChartAsk = React.useMemo<PlacedViewFix>(
    () => ({
      noticeCame: (isQuiet) => void (isQuiet || isViewOnly || lookAtChatUnlessComingSoon()),
      ask:
        isInteractiveAskOffered && interactiveViewId !== null
          ? (press) =>
              sendToChatAboutChart('sendPressAboutChart', interactiveViewId, press, INTERACTIVE_SHEET_WORDS.interactive())
          : null,
      hasRoomForButton: true,
      giveChartCaret: focusCaret,
    }),
    [isInteractiveAskOffered, interactiveViewId, isViewOnly, lookAtChatUnlessComingSoon, sendToChatAboutChart, focusCaret],
  );
  let editInteractiveWithAgent = React.useCallback(
    (sheetId: SheetId) => openAboutInteractiveChart(store, chatWithAgent, sheetId),
    [chatWithAgent, store],
  );
  let isAnySheetInteractive = !isViewOnly && view.listedSheets.some(({ isInteractive }) => isInteractive);
  React.useEffect(() => {
    if (isAnySheetInteractive) lookAtChatUnlessComingSoon();
  }, [isAnySheetInteractive, lookAtChatUnlessComingSoon]);
  let isInteractiveCantWriteNotice =
    isInteractiveAskOffered && interactiveViewId !== null && notice?.kind === 'editRefused' && notice.why === 'interactiveCantWrite';
  let interactiveViewIdBeforeRef = React.useRef(sheetOfOwnBar);
  React.useLayoutEffect(() => {
    if (interactiveViewIdBeforeRef.current !== sheetOfOwnBar) onInteractiveChanged();
    interactiveViewIdBeforeRef.current = sheetOfOwnBar;
  }, [sheetOfOwnBar]);
  let onInteractiveKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === 'F6') {
      if (moveCaretTo('cells', event.shiftKey ? -1 : 1)) event.preventDefault();
      return;
    }
    if (isAltShortcutKey(event) && !isVerticalArrowKey(event)) return;
    onToolsKeyDownForCells(event, null, 'showSheetBeside');
  };
  let sectionShows = contextToolsNext.shown;
  let arePeopleSelected = view.selectionSeen.cellsAre === 'person';
  let areCellsBlank = view.selectionSeen.cellsAre === 'empty';
  let cellTypes = React.useMemo<CellTypesOfMenu>(
    () => ({
      arePeopleSelected,
      areCellsBlank,
      examples: workbookSettings.examples,
      areSeveralCheckboxes: sectionShows === 'checkboxes',
      isPaneOfDropdownOpen: view.isSidePaneAboutDropdown,
      canDropdownBeRemoved: view.canDropdownBeRemoved,
      onStepChosen: (step) =>
        chooseCellFormat({
          stepOfDecimalPlaces: step,
        }),
      onCheckboxesSet: setCheckboxesOfCellTypes,
      onPaneOfDropdownAsked: toggleSidePaneOfCellTypes,
    }),
    [
      arePeopleSelected,
      areCellsBlank,
      workbookSettings.examples,
      sectionShows,
      view.isSidePaneAboutDropdown,
      view.canDropdownBeRemoved,
      chooseCellFormat,
      setCheckboxesOfCellTypes,
      toggleSidePaneOfCellTypes,
    ],
  );
  let askVersionHistory = () => {
    store.dispatch({
      kind: 'versionHistoryAsked',
    });
  };
  let historyButtonDisabled = disabledByViewOnly(versionLook === null ? view.viewOnlyBecause : null);
  let pressHistoryInHeader = React.useEffectEvent((): void => {
    if (historyButtonDisabled.disabled || isModalOpen(view)) return;
    if (cellsRef.current !== null) closeOpenMenusAndPopovers(cellsRef.current.ownerDocument);
    isPointerPressedLastRef.current = true;
    isBeforeAnyInputRef.current = false;
    focusTrackerRef.current?.noteActInShell();
    askVersionHistory();
  });
  React.useEffect((): (() => void) | undefined => {
    if (!isHistoryControlInHeader) return;
    shell.offerHistory((): void => pressHistoryInHeader());
    return (): void => shell.offerHistory(null);
  }, [shell, isHistoryControlInHeader]);
  let fitCellsToWidth = () => {
    if (cellsRef.current === null) return;
    let { recordsOfTable, groupMargins } = store.getView();
    let cellsWidth =
      groupLevelCount(groupMargins.rows) + (recordsOfTable?.columns.reduce((sum, { widthInPixels }) => sum + widthInPixels, 0) ?? store.widthInUse());
    gridZoom.set(zoomToFitWidth(cellsWidth, cellsWidthWithMargins(cellsRef.current) - sideCardOverlapRef.current));
    recordsScrollerRef.current?.scrollTo({
      left: 0,
    });
    store.dispatch({
      kind: 'wheelTurned',
      deltaX: -store.getView().grid.scroll.columns.by,
      deltaY: 0,
    });
  };
  let askInNameMenu = (isByKey: boolean) => {
    if (cellsRef.current !== null) closeOpenMenusAndPopovers(cellsRef.current.ownerDocument);
    isPointerPressedLastRef.current = !isByKey;
    isBeforeAnyInputRef.current = false;
    if (isByKey) scrollGesture.begin();
  };
  let viewMenu = <ViewMenu gridZoom={gridZoom} side={areViewToolsAtFoot ? 'top' : 'bottom'} isDots={false} nameMenu={null} isOutOfUse={isModalOpen(view)} onAskedInNameMenu={askInNameMenu} onOpenChange={onZoomLayerOpenChange} onFitToWidthAsked={isPageZoomOffered ? fitCellsToWidth : null} hasZoomKeys={isPageZoomOffered && !isZoomLeftToPageNow} zoomLeftToPage={isPageZoomOffered
      ? {
          isOn: isZoomLeftToPage,
          onToggled: () => {
            writeZoomLeftToPage(!isZoomLeftToPage);
            setIsZoomLeftToPage(!isZoomLeftToPage);
          },
        }
      : null} onFitChartAsked={selectedPlacementIdOnPhone === undefined ? null : () => fitPlacedViewInSight(selectedPlacementIdOnPhone, false)} areFormulasShown={view.areFormulasShown} isEntryOpen={view.mode.kind !== 'navigating'} onFormulasShownToggled={toggleFormulasShown} density={view.density} onDensityChosen={chooseDensity} undoAndRedo={view.undoAndRedo} onUndoOrRedoChosen={chooseUndoOrRedo} onFindAsked={openFindEmpty} onFindAndReplaceAsked={view.viewOnlyBecause === null ? openReplace : null} onListOfKeysAsked={askListOfKeys} />;
  let {
    ownFilterBar,
    hasFilterNotDrawnYet,
    recordsUnderFilterNotDrawnYet,
  } = view;
  let shownSheetId = shownSheetIdOf(view);
  let filterBarAnnounced = React.useMemo(
    () =>
      filterBarToAnnounce(
        {
          ownFilterBar,
          hasFilterNotDrawnYet,
          recordsUnderFilterNotDrawnYet,
        },
        shownSheetId,
      ),
    [ownFilterBar, hasFilterNotDrawnYet, recordsUnderFilterNotDrawnYet, shownSheetId],
  );
  if ((view.ownFilterBar !== null || isFilterNotDrawnYet) && isFilterCleared) setIsFilterCleared(false);
  let askAgentFromWaysIn = (openChat: () => void) => {
    let wasInWaysIn = footNoticeRef.current?.contains(document.activeElement) === true;
    openChat();
    noteAgentAsked();
    if (wasInWaysIn)
      getTypingTargetElement()?.focus({
        preventScroll: true,
      });
  };
  let isWaysInCovered = isAgentAsked || isWaysInMenuOpen || isNonWaysInLayerHeldBack || view.contextBarMenu !== null || view.menu !== null;
  let { areSeen: areWaysInSeen, askAgent: askAgentFromWaysInOffer } = useWaysInShown({
    areDue: areWaysInUp,
    mayBeSeen: !isWaysInCovered,
    offered: !view.isAgentOfferedAmongWaysIn || isChatToBeHad === false ? null : isChatToBeHad === null ? 'awaited' : () => askAgentFromWaysIn(openChatAboutBlankSheet),
  });
  useWaysInOutOfSightReport(store, areWaysInUp && isWaysInCovered);
  useEscapeSendsWaysInAway(store, areWaysInUp && !isWaysInCovered);
  let waysInFocus = useWaysInFocusKeeping({
    findWaysIn: () => footNoticeRef.current,
    areWaysInDue: () => store.getView().waysIn === 'areUp',
    giveToCells: () =>
      getTypingTargetElement()?.focus({
        preventScroll: true,
      }),
  });
  let onWaysInKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    onPartKeyDown(event, 'waysIn', 'ofWaysIn');
    let wasPrevented = event.defaultPrevented;
    onToolsKeyDownForCells(event, 'ofWaysIn', null);
    if (!wasPrevented && event.defaultPrevented)
      getTypingTargetElement()?.focus({
        preventScroll: true,
      });
  };
  let gridTabIndex = typingTarget === 'grid' && !isGridHiddenFromReaders ? 0 : -1;
  let gridAriaAttributes = {
    lang: sheetLanguageMarker(),
    'aria-label': shownSheetName,
    'aria-describedby': cellEditorDescribedBy,
    'aria-readonly': IS_ANDROID_SHEET_BROWSER ? undefined : isViewOnly,
    'aria-multiselectable': true,
    'aria-rowcount': gridNow.rowCount + 1,
    'aria-colcount': gridNow.columnCount + 1,
    'aria-activedescendant': activeDescendantOfCells ?? undefined,
  };
  let onGridFocusFromOutside = (relatedTarget: EventTarget | null) => {
    if (didFocusLeaveByTabNow(relatedTarget) && !store.getView().isSteppedOutOfCells) markComeToByTab();
    if (whereTypingGoes(store.getView()) !== 'formulaBar') {
      getTypingTargetElement()?.focus({
        preventScroll: true,
      });
      return;
    }
    store.dispatch({
      kind: 'entryLeft',
    });
    whenFocusStays(refocusTypingTarget);
  };
  let lightOfAgent: LightOfAgent = 'off';
  let drawGrid = (freshGrid: FreshGridHost | null) =>
    <ColumnButtonsShownContext value={ofFoundTablesShown}><KeyboardLikelyContext value={isKeyboardLikely}><SheetGridDrawing grid={gridOutsideOverlays} linesOnShow={linesOnShow} cornerOnTop={nameFlagsAtPointer.cornerOnTop} cornersCalledUp={nameFlagsAtPointer.cornersCalledUp} flagsHidden={nameFlagsAtPointer.flagsHidden} rowNumberUnderHandle={rowNumberUnderTableHandle(gridNow, tableHandleCalledFor)} freshGrid={freshGrid} lightOfAgent={lightOfAgent} isAgentWorking={view.isAgentWorking && !isViewOnly} /></KeyboardLikelyContext></ColumnButtonsShownContext>;
  let sheetsPage = <div ref={listenForListUnderCellEvents} className={`relative flex h-full flex-col outline-none ${sheetBesidePaneProps.className}`} style={sheetBesidePaneProps.style} data-mc-card-room={true} data-is-side-card-over-grid={sidePaneCardOver ?? undefined} data-draws-entry-larger={gridNow.editorScale > 1 || undefined} onPointerDownCapture={(event) => {
      if (!isOnFaceElement(event)) takeViewBack();
      actsCountRef.current += 1;
      isEscapeHeldInEditRef.current = false;
      isPointerPressedLastRef.current = isPointerPressed(event);
      isBeforeAnyInputRef.current = false;
      wasFocusLostToNothingRef.current = false;
      let { target } = event;
      if (isPointerPressedLastRef.current) lastFocusedByKeyRef.current = null;
      else noteFocusByKey(event);
      if (!(target instanceof Node)) return;
      if ([cellsRef, formulaBarRef].some(({ current }) => current?.contains(target) === true)) forgetComeToByTab();
      let isPressAfterTimeOrKey = isPressOnActiveCellAfterLeave(event);
      settleFocusLeft(isPressAfterTimeOrKey ? 'timeOrKey' : 'pressOrFocus');
      if (!isPressAfterTimeOrKey || store.getView().mode.kind !== 'editing') return;
      event.stopPropagation();
      event.preventDefault();
    }} onKeyDownCapture={(event) => {
      let { key, nativeEvent, target } = event;
      lastKeyDownRef.current = nativeEvent;
      if (!nativeEvent.repeat) wasTabKeyDownRef.current = false;
      if (nativeEvent.getModifierState(key)) return;
      actsCountRef.current += 1;
      if (nativeEvent.isTrusted && !nativeEvent.repeat) isPointerHeldOutsideRef.current = true;
      isPointerPressedLastRef.current = false;
      isBeforeAnyInputRef.current = false;
      noteFocusByKey(event);
      let isEscapeHeld =
        isEscapeHeldInEditRef.current &&
        nativeEvent.repeat &&
        key === 'Escape' &&
        store.getView().mode.kind === 'editing' &&
        !isFieldInList(target);
      if (!isEscapeHeld) isEscapeHeldInEditRef.current = false;
      if (isEscapeHeld) {
        event.preventDefault();
        return event.stopPropagation();
      }
      if (
        [cellEditorRef, gridFocusRef, activeEditorRef, formulaBarRef].some(({ current }) => current === target) &&
        doesKeyStepBackIntoCellsButF6(key)
      )
        forgetComeToByTab();
      let isEscapeInTypingTarget =
        key === 'Escape' && target === getGridOrEditorElement() && !isAltShortcutKey(event) && !isCommandHeld(event);
      let { isFollowingPerson, escapeInCells } = store.getView();
      let isEscapeLettingGoOfPerson = isEscapeInTypingTarget && isFollowingPerson && escapeInCells === 'letsGo';
      if (!isEscapeLettingGoOfPerson) takeViewBack();
      if (isListUnderCellRow(target) && key !== 'Enter' && key !== ' ') {
        if (doesKeyStepBackIntoCellsButF6(key)) forgetComeToByTab();
        getTypingTargetElement()?.focus({
          preventScroll: true,
        });
        event.stopPropagation();
        return onCellsKeyDown(event);
      }
      let { mode: latestMode, functionList, isCommentModeOn } = store.getView();
      if (key !== 'Escape' || latestMode.kind !== 'editing' || functionList !== null || isCommentModeOn) return;
      let toolbarPart =
        target instanceof Node
          ? toolPartWithMenuHolding(target, {
              address: boxAtStartRef.current,
              functionsButton: functionsButtonRef.current,
              viewTools: {
                contains: isInViewTools,
              },
              formatTools: formatToolsRef.current,
              barOfReader: readerBarRef.current,
            })
          : undefined;
      if (toolbarPart === undefined || event.isDefaultPrevented()) return;
      onPartKeyDown(event, toolbarPart.part, toolbarPart.ownMenu);
      if (!event.isDefaultPrevented()) return;
      event.stopPropagation();
      isEscapeHeldInEditRef.current = true;
    }} onKeyUpCapture={({ target, nativeEvent }) => {
      if (!isTrustedPlainTab(nativeEvent, wasTabKeyDownRef.current)) return;
      wasTabKeyDownRef.current = false;
      if (target === getGridOrEditorElement() && store.getView().mode.kind === 'navigating') markComeToByTab();
    }} onClickCapture={(event) => {
      let { detail, target } = event;
      if (!isOnFaceElement(event)) takeViewBack();
      let isFileInput = target instanceof HTMLInputElement && target.type === 'file';
      if (detail === 0 && !isFileInput) {
        isPointerPressedLastRef.current = false;
        isBeforeAnyInputRef.current = false;
      }
      if (!isFileInput) noteFocusByKey(event);
      if (target instanceof Node && cellsRef.current?.contains(target) === true) forgetComeToByTab();
    }} onFocusCapture={() => setGuideLastUsedIn(null)} onBlurCapture={({ relatedTarget }) => {
      if (relatedTarget === null) setGuideLastUsedIn(null);
    }} onFocus={({ target, relatedTarget, currentTarget }: React.FocusEvent<Element>) => {
      let lastKey = lastKeyDownRef.current?.key;
      lastKeyDownRef.current = null;
      isEscapeHeldInEditRef.current = false;
      if (target !== cellEditorRef.current && target !== gridFocusRef.current) forgetComeToByTab();
      wasFocusLostToNothingRef.current = relatedTarget === null;
      focusBeforeMenuRef.current = null;
      let isInside = (ref: React.RefObject<Element | null>) => ref.current?.contains(target) === true;
      let isInPaneOrPlacement =
        isInside(sidePaneRef) || isInside(findBarRef) || isInside(replaceFieldRef) ||
        isAddressField(target) || placementIdOfElement(target) !== null;
      if (isEditKeptOnBlurRef.current && isInPaneOrPlacement) loseFocus(false);
      isEditKeptOnBlurRef.current = false;
      let isTabbedIn =
        (lastKey === 'Tab' || lastKey === 'F6') && currentTarget.contains(relatedTarget) && sidePaneRef.current?.contains(relatedTarget) !== true;
      if (relatedTarget !== null || !isInside(cellsRef))
        noteFocusByKey(
          {
            target,
            currentTarget,
          },
          isTabbedIn,
        );
      let blurredPart = getSelectedPlacementId();
      if (blurredPart !== null) onPlacedViewCaret(blurredPart, 'left', target);
      focusWrapperRef.current = isWrapperOfDisabledControl(target) ? target : null;
      if ((relatedTarget === null || placementIdOfElement(relatedTarget) !== null) && focusControlInWrapper(target) !== null) return;
      if (target === getGridOrEditorElement() && focusLeftRef.current?.left.place === 'grid') return;
      fieldLeftForMenuRef.current = null;
      let placeLeft = focusLeftRef.current?.left.place;
      if (!(store.isEventUnfinished() && (placeLeft === 'cell' || placeLeft === 'formulaBar') && placeOfField(target) === placeLeft))
        settleFocusLeft('pressOrFocus');
      let isFocusKeptOnRow = isRowFocusOnIos({
        isWebKitOfIos: IS_IOS_BROWSER,
        isRow: isListUnderCellRow(target),
        isPressUnderWay: focusTrackerRef.current?.isUnderWay() === true,
        isEntryOpen: store.getView().mode.kind !== 'navigating',
      });
      focusKeptOnListRowRef.current = isFocusKeptOnRow || target.matches('.sheet-chip-remove') ? target : null;
      if (isInListUnderCell(target) && !isFieldInList(target) && !isFocusKeptOnRow)
        getTypingTargetElement()?.focus({
          preventScroll: true,
        });
    }} onBlur={(event: React.FocusEvent<Element>) => {
      if (isBlurringByCodeRef.current) return;
      let isFromFormulaBar = event.target === formulaBarRef.current;
      if (event.relatedTarget === null) focusBeforeMenuRef.current = event.target;
      if (isInListUnderCell(event.relatedTarget)) return;
      if ((event.relatedTarget ?? event.target).closest(`[${LINK_FORM_ATTR}]`) !== null && store.getView().mode.kind === 'editing') return;
      let isToFunctionsButton = calendarPopupRef.current?.contains(event.relatedTarget) === true;
      let isInContextBarPart = (event.relatedTarget ?? event.target).closest(`[${CONTEXT_BAR_PART_ATTRIBUTE}]`) !== null;
      let isToSidePane = sidePaneRef.current?.contains(event.relatedTarget) === true;
      let isToFindFields =
        event.relatedTarget !== null && [findBarRef, replaceFieldRef].some((fieldRef) => fieldRef.current === event.relatedTarget);
      let isToAddressField = isAddressField(event.relatedTarget);
      let isToPlacement = placementIdOfElement(event.relatedTarget) !== null;
      let isOutOfPage = !event.currentTarget.contains(event.relatedTarget);
      let isFieldInListLeft =
        isFieldInList(event.target) && !isToSidePane && !isToFindFields && !isToAddressField && !isToPlacement;
      if (isInContextBarPart || isFieldInListLeft) return;
      if (isFocusWithinSameMenu(event.target, event.relatedTarget)) return;
      let isFromEntry = [activeEditorRef, formulaBarRef, cellEditorRef].some((fieldRef) => fieldRef.current === event.target);
      let isToOwnPart = isToSidePane || isToFindFields || isToAddressField || isToPlacement;
      let isToFocusGuard = event.relatedTarget?.hasAttribute('data-base-ui-focus-guard') === true;
      if (isFormulaAskedOrProposed(store.getView()) && (!isFromEntry || isToFocusGuard) && !isToOwnPart) return;
      let isLeftByPress = event.relatedTarget === null && noteFieldLeft(event.target);
      let wasPressedInFormulaBar = isFocusMoveExpectedRef.current;
      if (isFromFormulaBar && event.relatedTarget !== null) isFocusMoveExpectedRef.current = false;
      if (
        isFromFormulaBar &&
        !wasPressedInFormulaBar &&
        !isToFunctionsButton &&
        (!isToOwnPart || isToAddressField) &&
        !isOutOfPage &&
        !isFormulaAskedOrProposed(store.getView()) &&
        ![activeEditorRef, cellEditorRef, gridFocusRef].some((fieldRef) => fieldRef.current === event.relatedTarget) &&
        functionsButtonRef.current?.contains(event.relatedTarget) !== true &&
        isEntryUntouched(store.getView().mode) &&
        !store.isWorkYetToReachWorkbook()
      ) {
        store.dispatch({
          kind: 'entryLeft',
        });
        return store.lookOnceEventsAreFinished(() => {
          if (whereTypingGoes(store.getView()) === 'grid') lastTypingTargetRef.current = 'grid';
        });
      }
      if (isToFunctionsButton || !(isToOwnPart || isOutOfPage)) return;
      if (event.relatedTarget !== null) return loseFocus(isLeftByPress);
      let { target } = event;
      let isEntryBlurredOnAndroid =
        IS_ANDROID_SHEET_BROWSER &&
        [activeEditorRef, formulaBarRef].some((fieldRef) => fieldRef.current === target) &&
        store.getView().mode.kind === 'editing' &&
        focusTrackerRef.current?.isUnderWay() !== true &&
        target.ownerDocument.hasFocus();
      return (isEntryBlurredOnAndroid ? whenBlurredToNothingChecked : whenBlurredToNothing)(target, (isToNothing) => {
        let wasStillFocused = isToNothing && target.ownerDocument.activeElement === target;
        if (isEntryBlurredOnAndroid && wasStillFocused) return;
        loseFocus(isLeftByPress);
        if (wasStillFocused) restoreFocus();
      });
    }}><div ref={formulaRowRef} role="presentation" className="sheet-formula-row" onFocus={() => setGuideLastUsedIn(walkthrough.onShow)} onKeyDownCapture={() => setGuideLastUsedIn(walkthrough.onShow)} style={headerRoomStyle} data-is-over-interactive={interactiveViewId !== null || undefined} data-is-under-find-bar={(isFindBarShown && (view.find?.liftOfBar ?? 0) > 0) || undefined} data-starts-with-address={view.isAddressBoxDrawn || view.columnsInPlaceOfAddress !== null || undefined} data-fits-address={view.isAddressBoxDrawn || view.cellBehindInteractive !== null || undefined}><span id={CELL_ADDRESS_ID} hidden>{view.activeCellAmongSelected === null
                ? view.allSelectedText
                : cellWithSelectionLabel(view.activeCellAmongSelected, view.allSelectedText)}</span>{view.isAddressBoxDrawn &&
            <span ref={boxAtStartRef} role="presentation" className="sheet-address-before-formula" onMouseDown={preventMouseDownDefault} onKeyDown={onAddressKeyDown}><TooltipGroup>{children}</TooltipGroup></span>}{view.columnsInPlaceOfAddress !== null &&
            <span ref={boxAtStartRef} aria-hidden className="sheet-address-before-formula" onMouseDown={preventMouseDownDefault}><bdi className="sheet-columns-in-place-of-address">{view.columnsInPlaceOfAddress}</bdi></span>}{isViewOnly || sheetOfOwnBar !== null
            ? <span aria-hidden className="sheet-formula-sign"><Icon name={FUNCTION_ICON_PROPS.icon} size="auto" /></span>
            : (<span ref={functionsButtonRef} role="presentation" className="sheet-formula-sign" onMouseDown={preventMouseDownDefault} onKeyDown={onFunctionsButtonKeyDown} onKeyDownCapture={onFunctionListKeyDown}><Button variant="ghost" iconOnly icon={FUNCTION_ICON_PROPS.icon} className="text-muted" aria-label={functionListLabel()} aria-haspopup="listbox" aria-expanded={view.functionList !== null} tooltipSide="bottom" {...{
                    [OPENS_FUNCTION_LIST_ATTRIBUTE]: true,
                  }} onClick={askAllFunctions} /></span>)}{interactiveViewId !== null &&
                <CellBehindBar cell={view.cellBehindInteractive} areCellsOffered={cellsOfferedFor === interactiveViewId} canWrite={canWriteInInteractive} isDrawn={isInteractiveDrawn} onGoneTo={({ sheetId, address }) => {
                    store.dispatch({
                      kind: 'cellsLinkedTo',
                      place: {
                        sheetId,
                        ranges: [address],
                      },
                    });
                    focusCaret();
                  }} onKeyDown={(event: React.KeyboardEvent<HTMLElement>) => onPartKeyDown(event, 'formulaBar', null)} />}<WaitForFormula stage={formulaFromWords.stage} /><textarea key={formulaBarKey} ref={setFormulaBarElement} rows={Math.min(formulaBarLines.lineCountWithCaret, isNarrowPhone ? FORMULA_FIELD_MAX_ROWS_OPENED : FORMULA_FIELD_MAX_ROWS)} data-has-lines={formulaBarLines.opensAsCard || undefined} data-folds-lines={formulaBarLines.areLinesFolded || undefined} data-is-first-line-cut={formulaBarLines.isFirstLineCut || undefined} data-is-first-line-of-several={formulaBarLines.widthOfFirstLineOfSeveral !== null || undefined} style={formulaFirstLineStyle} id={FORMULA_FIELD_ID} lang={sheetLanguageMarker()} data-comment-target="" className="sheet-formula-field" data-is-under-hues={areReferencesWritten || areReferencesOfCellHued || undefined} aria-label={sheetMessages.formulaBar()} aria-describedby={CELL_ADDRESS_ID} aria-busy={formulaFromWords.stage?.kind === 'asked' || undefined} {...comboboxAriaProps(
                false,
                peopleList?.under === 'formulaBar'
                  ? peopleListCardIds(peopleList)
                  : view.functionList !== null && typingTarget === 'formulaBar'
                    ? functionListActiveDescendant(view.functionList)
                    : typingTarget === 'formulaBar'
                      ? formulaOfferActiveDescendant(formulaFromWords)
                      : null,
              )} {...PLAIN_TEXT_FIELD_PROPS} readOnly={view.isFormulaBarReadOnly || view.formulaOfFixOnEntryCell !== null} value={view.formulaOfFixOnEntryCell === null ? view.formulaBarText : ''} placeholder={view.formulaOfFixOnEntryCell ?? view.formulaSpilledOverEntryCell ?? formulaBarPlaceholder(view)} data-shows-formula={isFormulaText(
                  view.formulaOfFixOnEntryCell ?? (view.formulaBarText === '' ? (view.formulaSpilledOverEntryCell ?? '') : view.formulaBarText),
                ) || undefined} onChange={(event) => onFieldInput('formulaBar', event)} onFocus={({ relatedTarget, currentTarget: formulaBar }) => {
                let isToSelectAll = isFocusMovingByCodeRef.current || didFocusLeaveByTabNow(relatedTarget);
                let isTabbedIn = isFocusBackWithoutPress(relatedTarget);
                if (isToSelectAll && !isFocusMovingByCodeRef.current) formulaBar.select();
                let isCaretToEnd =
                  isEditKeptOnBlurRef.current &&
                  relatedTarget === null &&
                  focusTrackerRef.current?.isUnderWay() !== true &&
                  !isFocusingFieldRef.current;
                let putCaretAtEnd = () => formulaBar.setSelectionRange(formulaBar.value.length, formulaBar.value.length);
                if (isCaretToEnd) putCaretAtEnd();
                if (isTabbedIn || isCaretToEnd) isPointerPressedLastRef.current = false;
                if (isTabbedIn) isBeforeAnyInputRef.current = false;
                if (isToSelectAll || isTabbedIn) wasFormulaBarFocusedRef.current = true;
                formulaBar.toggleAttribute(HAS_FOCUS_BY_KEY_ATTRIBUTE, !isPointerPressedLastRef.current);
                if (isToSelectAll || isTabbedIn || isCaretToEnd)
                  setTimeout(() => {
                    let lastKeyDown = lastKeyDownRef.current;
                    let isHeld =
                      (lastKeyDown !== null && !lastKeyDown.getModifierState(lastKeyDown.key)) || isPointerPressedLastRef.current;
                    let isCaretAtStart = formulaBar === formulaBar.ownerDocument.activeElement && formulaBar.selectionEnd === 0;
                    if (isCaretAtStart && !isHeld && isCaretToEnd) putCaretAtEnd();
                    else if (isCaretAtStart && !isHeld) formulaBar.select();
                  });
                let scrollToCaretAtEnd = () => {
                  if (formulaBar === formulaBar.ownerDocument.activeElement && formulaBar.selectionStart === formulaBar.value.length)
                    formulaBar.scrollTop = formulaBar.scrollHeight;
                };
                if (!isPointerPressedLastRef.current) scrollToCaretAtEnd();
                if (!isPointerPressedLastRef.current) setTimeout(scrollToCaretAtEnd);
                moveEntryToUnlessThere('formulaBar');
              }} onBlur={({ currentTarget: formulaBar, relatedTarget }) => {
                formulaBar.scrollTo(0, 0);
                formulaBar.removeAttribute(HAS_FOCUS_BY_KEY_ATTRIBUTE);
                if (relatedTarget !== null) wasFormulaBarFocusedRef.current = false;
              }} onPointerDown={({ button, buttons, pointerType, currentTarget: formulaBar }) => {
                wasFormulaBarFocusedRef.current = false;
                if (buttons !== 0) {
                  formulaBar.removeAttribute(HAS_FOCUS_BY_KEY_ATTRIBUTE);
                  isFocusMoveExpectedRef.current = true;
                }
                if (button === 0 && pointerType !== 'touch') forgetCaretPlacement(formulaBar, store.getView().mode);
              }} onClick={moveEntryToFormulaBar} onKeyDown={onFieldKeyDown} />{(areReferencesOfCellHued ||
            ((areReferencesWritten || view.matchingBrackets !== null) &&
              !isComposing &&
              mode.kind === 'editing' &&
              mode.text === view.formulaBarText)) &&
            <FormulaBarReferenceHues key={`${formulaBarKey} ${typingTarget} ${JSON.stringify(formulaBarLines)} ${isNarrowPhone}`} text={view.formulaBarText} references={areReferencesOfCellHued ? view.referencesOfEntryCell : view.referencesInEntry} hasBadges={!areReferencesOfCellHued} brackets={view.matchingBrackets} box={formulaBarRef} />}{(!areViewToolsAtFoot || isHistoryInViewTools) &&
            (<div ref={rowViewToolsRef} role="presentation" className="sheet-view-tools" onMouseDown={preventMouseDownDefault} onKeyDown={(event) => onViewToolsKeyDown(event, 'viewTools')}><TooltipGroup>{!areViewToolsAtFoot && viewMenu}{isHistoryInViewTools &&
                    (<Button variant="ghost" iconOnly icon="History" aria-label={versionHistoryMessages.title()} pressed={view.versionHistory !== null} pressedVariant="selected" {...historyButtonDisabled} onClick={askVersionHistory} />)}</TooltipGroup></div>)}</div><ThemeChangeNotice zoomButton={getThemeNoticeAnchor} side={areViewToolsAtFoot ? 'top' : 'bottom'} isUnderView={false} isEntryOpen={view.mode.kind !== 'navigating'} /><SelectedRangeAnnouncer selectedRange={view.selectedRange} /><OpenedSheetAnnouncer isUnsaid={isFocusLostUntouched && isKeyboardLikely} areOtherWordsFirst={areWaysInSeen || isErrorsAtOpeningOffered} store={store} wordsOfLoad={wordsOfLoad} /><PointedCellsAnnouncer pointedCells={view.pointedCells} isEntryOpen={mode.kind === 'editing'} /><AgentSaidAnnouncer said={view.saidOfAgent} doneByAgent={view.doneByAgent} /><RuleEditorCursor isCursorShown={view.grid.roomOfAgentAtWork !== null} /><EarlierVersionAnnouncer look={versionLook} isEarlierVersionLeft={isEarlierVersionLeft} /><CellsAddedAnnouncer store={store} chat={cellsAddedToChat} placeOfKeyboard={whereIsFocus} /><WaysInHintAnnouncer areUp={areWaysInSeen} canAskAgent={typeof askAgentFromWaysInOffer === 'function'} wordsOfLoad={wordsOfLoad} /><span id={FORMULAS_SHOWN_ID} hidden>{describeLastDone({
          what: 'formulasShown',
        })}</span><span id={KEY_TO_LIST_OF_KEYS_ID} hidden>{shortcutListMessages.keyThatOpensIt(IS_APPLE_PLATFORM)}</span>{IS_IOS_BROWSER &&
        <ReaderPageAnnouncer grid={gridNow} store={store} />}<CellAddressAnnouncement cell={view.cellBehindToSay} /><LiveAnnouncer words={lastDoneWords !== null && lastDoneWords.what !== 'replaced' && describeLastDone(lastDoneWords, true)} timesSaid={view.lastDone === null ? 0 : objectKey(view.lastDone)} /><LiveAnnouncer words={saveLineWords ?? (connectionBackSay === 'backSaid' ? reconnectedText() : null)} />{isRetryingLong &&
        <div role="alert" className="sr-only">{saveStatus}</div>}<LiveAnnouncer words={view.calculating === 'wrong'
            ? formulasTookTooLongWords()
            : view.isLongCalculationTold
              ? calculatingWords(view.ownViewShownAsApplied)
              : longCalculationSay === 'endSaid' && view.ownViewShownAsApplied === null && formulasCalculatedText()} /><OpenedWordsAnnouncer words={dropdownList !== null &&
          dropdownListWordsToSay(dropdownList, {
            isEntryOpen: mode.kind !== 'navigating',
            doesGridHaveFocus: isGridFocusHeld,
          })} isEntryOpen={mode.kind !== 'navigating'} store={store} inPageOf={cellsRef} /><FilterBarAnnouncer bar={filterBarAnnounced} isCleared={isFilterCleared} /><WordsOfferedAnnouncer words={view.wordsOfferedSaid} hasGone={view.isOfferGoneToBeSaid} isKeyDrawn={isOfferKeyDrawn} /><PeopleListAnnouncer list={peopleList} /><LiveAnnouncer words={peopleList !== null && peopleList.inField !== null && peopleListLabel(peopleList)} /><LiveAnnouncer words={view.linkExplained !== null &&
          view.linkExplained.marked !== null &&
          linkPositionText(
            view.linkExplained.marked + 1,
            view.linkExplained.urls.length,
            view.linkExplained.urls[view.linkExplained.marked] ?? '',
            view.linkExplained.areKeysNewOnCard,
          )} /><LiveAnnouncer words={personChipGoneTo !== undefined && personChipRemoveHint(personChipGoneTo)} /><LiveAnnouncer words={peopleListAnnouncement !== null
            ? !isComboboxInCell && peopleListAnnouncement
            : highlightedPerson !== undefined &&
              peopleListAriaForVoiceOver === null &&
              (mode.kind === 'navigating' || !isComboboxInCell || highlightedPerson.kind === 'keepAsText') &&
              peopleListRowWords(highlightedPerson)} />{(saveCard !== null ||
        view.fractionSavedToShow !== null ||
        isLongSaveToldNow ||
        view.isLongCalculationTold ||
        allSavedSay === 'said') &&
        (<SaveStatusToast card={saveCard} fractionSaved={view.fractionSavedToShow} isLongSaveTold={isLongSaveToldNow} isLongCalculationTold={view.isLongCalculationTold} ownViewShownAsApplied={view.ownViewShownAsApplied} isAllSavedSaid={allSavedSay === 'said'} action={saveCard?.offersReload === true && reloadPage !== null
              ? <ReloadPageButton reload={reloadPage} />
              : undefined} onUp={() => {
            setAnnouncedConnectionWords(connectionWords);
            if (view.saving === 'retrying' && saveCard?.isAboutConnection === false) setAllSavedSay('owed');
          }} onBarUp={() => setAllSavedSay('owed')} />)}<ErrorsAtOpeningAnnouncer store={store} wordsOfLoad={wordsOfLoad} inPageOf={cellsRef} isToastUp={isErrorsAtOpeningOffered} />{isErrorsAtOpeningOffered &&
        (<ErrorsAtOpeningToast key={view.errorsAtOpening!.sheetId} count={view.errorsAtOpening!.count} onAgentAsked={(isInPlace) => void askFixesOfErrorsAtOpening(isInPlace)} onTakenDown={closeToastIfInsideUnpinned} cells={view.errorsAtOpening!.cells} canAttach={mode.kind !== 'editing' && (view.selectionByAddress !== null || view.isOneRangeNeeded)} isBusy={mode.kind !== 'editing' && isRangeAskedOfAgent} fixedHere={!areFixesOffered ? 'no' : view.errorsAtOpening!.areFixesHeldBack || fixesStage === 'undecided' ? 'notNow' : 'now'} onDismissed={() => {
              let errorsAtOpening = store.getView().errorsAtOpening;
              if (errorsAtOpening === null) return;
              noteErrorsKnownOf(errorsAtOpening.sheetId, errorsAtOpening.count);
              store.dispatch({
                kind: 'errorsAtOpeningPutAway',
                sheetId: errorsAtOpening.sheetId,
              });
              whenFocusStays(closeToastIfFocusLeft, 'dispatchesNothing');
            }} />)}{view.undoOffer !== null &&
        view.undoOffer.kind !== 'moveReplacedCells' &&
        (<UndoOfferToast offer={view.undoOffer} onTaken={() =>
            store.dispatch({
              kind: 'undoOfferTaken',
            })} onDismissed={() => {
            store.dispatch({
              kind: 'undoOfferDismissed',
            });
            whenFocusStays(closeToastIfFocusLeft, 'dispatchesNothing');
          }} />)}<SettledWordsAnnouncer words={labelForFixRejection(view.noticeOfNoFix?.why ?? null,canPersonEdit && isChatToBeHad === true)} about={view.noticeOfNoFix?.cells ?? null} store={store} inPageOf={cellsRef} />{view.noticeOfNoFix !== null &&
        (<NoFixToast key={`${view.noticeOfNoFix.cells} ${view.noticeOfNoFix.why}`} why={view.noticeOfNoFix.why} isChatOffered={canPersonEdit && isChatToBeHad === true} canAttach={mode.kind !== 'editing' && (view.selectionByAddress !== null || view.isOneRangeNeeded)} isBusy={mode.kind !== 'editing' && isRangeAskedOfAgent} onAgentAsked={() => void openChatAfterNoFix()} onOver={({ byUser }) => {
              store.dispatch({
                kind: 'noticeOfNoFixPutAway',
              });
              if (byUser) whenFocusStays(closeToastIfFocusLeft, 'dispatchesNothing');
            }} onTakenDown={closeToastIfInsideUnpinned} />)}{chartMaking?.is === 'notAdded' &&
        <ChartNotAddedToast key={chartMaking.nth} why={chartMaking.why} onGone={(isToCloseToast) => dropChartMaking(chartMaking.nth, isToCloseToast)} />}{chartChangeUndoNotice !== null &&
        (<MountedToast key={chartChangeUndoNotice.nodes.to} words={chartChangeOutcomeWords(chartChangeUndoNotice.says)} {...(stepOfChartChange !== null && {
              action: <Button variant="secondary" size="sm" aria-label={chartMessages.undoChangeOfChart()} onClick={undoChartChange}>{sheetMessages.undo()}</Button>,
            })} staysUntilClosed={false} onOver={({ byUser }) => {
              setChartChangeUndoNotice(null);
              if (byUser) whenFocusStays(closeToastIfFocusLeft, 'dispatchesNothing');
            }} onTakenDown={closeToastIfInsideUnpinned} />)}<UndoOfferAnnouncer store={store} inPageOf={cellsRef} /><SettledWordsAnnouncer words={chartAddedAnnouncement(chartMaking?.is === 'notAdded' ? chartMaking : addedChartOnCard, true)} about={chartMaking === null ? null : String(chartMaking.nth)} store={store} inPageOf={cellsRef} /><SettledWordsAnnouncer words={chartChangeAnnouncement(chartChangeUndoNotice?.says ?? null)} about={chartChangeUndoNotice?.nodes.to ?? null} store={store} inPageOf={cellsRef} />{notice !== null &&
        <div key={`said ${objectKey(notice)}`} role="alert" className="sr-only">{(isSavingStoppedRefusal(notice) ? saveStatus : null) ?? noticeText(notice)}</div>}{notice !== null &&
        !isNoticeShown &&
        (<MountedToast key={`toast ${objectKey(notice)}`} words={isInteractiveCantWriteNotice ? INTERACTIVE_SHEET_WORDS.controlCantWrite() : noticeText(notice)} {...(notice.kind === 'callsForFixesFailed' && WARNING_TOAST_ICON_PROPS)} {...(notice.kind === 'linkNotCopied' && LINK_NOT_COPIED_NOTICE)} action={notice.kind === 'fileNotImported' && notice.why === 'excelFileDropped'
                ? (<Button variant="secondary" size="sm" onClick={() => {
                      askFilesForAgent('computer');
                      store.dispatch({
                        kind: 'noticeDismissed',
                        notice,
                      });
                    }}>{sheetMessages.importFromExcel()}</Button>)
                : isInteractiveCantWriteNotice
                  ? (<PlacedViewFixAsk isInToast words={INTERACTIVE_SHEET_WORDS.askToFixControl()} ask={async (request) => {
                        let outcome = (await interactiveChartAsk.ask?.(request)) ?? 'failed';
                        if (outcome === 'taken')
                          store.dispatch({
                            kind: 'noticeDismissed',
                            notice,
                          });
                        return outcome;
                      }} />)
                  : undefined} staysUntilClosed={!noticeGivesWay(notice) || mode.kind === 'editing'} onOver={({ byUser }) => {
              store.dispatch({
                kind: 'noticeDismissed',
                notice,
              });
              if (byUser) whenFocusStays(closeToastIfFocusLeft, 'dispatchesNothing');
            }} onTakenDown={closeToastIfInsideUnpinned} />)}{isEditingBackNoticeShown &&
        (<MountedToast words={editingBackOnText()} staysUntilClosed={false} onOver={() => {
            setIsEditingBackNoticeShown(false);
            closeToastIfInsideUnpinned();
          }} onTakenDown={closeToastIfInsideUnpinned} />)}<AgentUnavailableToast store={store} chat={chatWithAgent} placeOfKeyboard={whereIsFocus} hasWindowFocus={hasPageFocus} isSaidElsewhere={({ pressed, range, chartId, request }) =>
          pressed === INSERT_CHART_LABEL && range !== undefined
            ? chatWithAgent.isToBeHad() !== true
            : chartId !== undefined && request !== undefined && chatWithAgent.isToBeHad() !== false} standInFor={commentInsteadOfChat} onToastUp={() => observeToasts()} onGone={closeToastIfInsideUnpinned} /><AddedToMessageToast store={store} chat={cellsAddedToChat} placeOfKeyboard={whereIsFocus} hasWindowFocus={hasPageFocus} isAgentWorking={view.isAgentWorking} isChatCovered={false} onGone={closeToastIfInsideUnpinned} />{commentsLayer}{doesCommentModePickCells &&
        !view.hasCommentModeRefused &&
        <MountedToast words={commentModeHint(isKeyboardLikely)} staysUntilClosed={false} onOver={closeToastIfInsideUnpinned} onTakenDown={closeToastIfInsideUnpinned} />}{newsOfLoss !== null &&
        <div key={`said ${objectKey(newsOfLoss)}`} role="alert" className="sr-only">{noticeText(newsOfLoss)}</div>}{newsOfLoss !== null &&
        (<MountedToast key={`toast ${objectKey(newsOfLoss)}`} words={noticeText(newsOfLoss)} staysUntilClosed onOver={() => {
              store.dispatch({
                kind: 'noticeDismissed',
                notice: newsOfLoss,
              });
              closeToastIfInsideUnpinned();
            }} onTakenDown={closeToastIfInsideUnpinned} />)}<SortFilterCardPopover cardToAdd={filterNotDrawnCard} onColumnAsked={openFilterListAt} isCardAlone />{view.ownFilterBar !== null &&
        (<TooltipGroup><OwnFilterBarView bar={view.ownFilterBar} cardToAdd={filterBarCard} onColumnAsked={openFilterListAt} columnOpen={filterListChip} onLineRemoved={removeOwnFilterLine} onSortRemoved={removeOwnSort} onSortSet={setOwnSort} onSortMadeForEveryone={view.viewOnlyBecause === null ? makeOwnSortForEveryone : null} actsOnNamedViews={actsOnNamedViews} onRefreshed={refreshOwnFilters} onCleared={clearOwnFiltersOfSheet} onLookAgain={lookAtOwnFiltersAgain} onGoingWithCaret={focusCaret} onKeyDown={onOwnFilterBarKeyDown} className={narrowLayout.isLow
              ? `${sheetBehindSidePaneClass} sheet-in-low-window`
              : sheetBehindSidePaneClass} style={headerRoomStyle} ref={ownFilterBarRef} /></TooltipGroup>)}{connectedTableBar !== null &&
        isConnectedTableStandSaid &&
        <ConnectedTableBar bar={connectedTableBar} isPaneHidden={false} howItStandsInWords={connectedTableStandsWords} onRefresh={isRefreshOfferedNow ? connectedTableActs.refresh : null} onRefusalSentAway={connectedTableActs.sendRefusalAway} onAgentAsked={isChatToBeHadOrWas ? openChatAboutRefresh : null} hasUnsavedEdits={view.hasUnsavedEdits} onSourceToggled={connectedTableActs.toggleSource} onKeyDown={onConnectedTableBarKeyDown} className={sheetBehindSidePaneClass} style={headerRoomStyle} ref={connectedTableBarRef} />}{view.pivotTableOutOfDate !== null &&
        <PivotTableOutOfDateBar isTableClear={view.pivotTableOutOfDate.isTableClear} onPress={view.viewOnlyBecause === null ? updatePivotTableOutOfDate : null} onKeyDown={onPivotTableBarKeyDown} className={sheetBehindSidePaneClass} style={headerRoomStyle} ref={pivotTableBarRef} />}{view.changesInInteractive !== null &&
        <SheetChangesBar key={interactiveViewId} changes={view.changesInInteractive.all} {...changesBarActs} onUndone={view.interactive?.hasChangesToUndo === true ? changesBarActs.onUndone : null} onSaved={view.interactive?.hasDefaultsToSave === true ? changesBarActs.onSaved : null} onGoingWithCaret={focusCaret} onKeyDown={onChangesBarKeyDown} className={sheetBehindSidePaneClass} ref={changesBarRef} />}<LiveAnnouncer words={view.pivotTableOutOfDate !== null && pivotOutOfDateWords(view.pivotTableOutOfDate.isTableClear)} /><LiveAnnouncer words={isConnectedTableBarShown(view) && isConnectedTableStandSaid && joinMessageParts(connectedTableStandsWords)} />{findBar}<div ref={watchKeyboardSlides} {...edgeStretchPressProps} className="sheet-with-group-margins" data-are-tabs-away={areTabsAway || undefined} data-are-tools-docked={areToolsDocked || undefined} data-do-tabs-give-way={doTabsGiveWay || undefined} data-is-frame-shortened={isFrameShortened || undefined} data-is-bar-of-phone={isNarrowWithFormatBar || undefined} data-bars-at-foot={barsAtFoot === 'inPlace' ? undefined : barsAtFoot} data-has-arrow-over-cells={true} style={{
          ...(barsAtFoot !== 'inPlace' && {
            '--sheet-height-of-tabs': `${barsPulledByFinger.heightOfTabs}px`,
            '--sheet-height-of-bars-at-foot': `${barsPulledByFinger.heightOfAll}px`,
          }),
          marginBlockStart: (view.find?.roomAboveGrid ?? 0) * zoom,
          ...groupMarginRoomStyle(view.groupMargins, zoom),
        }}>{view.groupMargins.columns !== null &&
            <GroupMargin ref={setFooterExtra} margin={view.groupMargins.columns} zoom={zoom} onMarkPressed={onGroupMarkPressed} onLevelChosen={chooseGroupLevel} />}{view.groupMargins.rows !== null &&
            <GroupMargin ref={setHeaderExtra} margin={view.groupMargins.rows} zoom={zoom} onMarkPressed={onGroupMarkPressed} onLevelChosen={chooseGroupLevel} />}<div className="sheet-under-find-bar relative flex min-h-0 flex-col overflow-clip"><LeaveCellsHint cells={cellsRef} doesEscapeStepOut={view.escapeInCells === 'stepsOut' && view.openUnderCell === null && !view.isEscapeForFix} isCardUnderCell={view.errorExplained !== null || view.linkExplained !== null} hasEscapeSteppedOut={view.lastDone?.what === 'steppedOutOfCells'} /><div ref={cellsRef} className="sheet-grid min-h-0 flex-1" inert={sheetOfOwnBar !== null && !isOwnEntryOpen} data-shows-entry-alone={isRecordsPointedIn || undefined} role="presentation" {...gridlinesDataAttribute(gridNow)} data-is-stepped-out-of={view.isSteppedOutOfCells} data-is-chart-asked-in-words={(isChartMenuOpen && chartAskTyped.trim() !== '') || undefined} data-is-come-to-by-tab={isComeToByTab || undefined} data-holds-edge-of={gridNow.edgeHeldOf ?? undefined} data-holds-fill-handle={gridNow.isFillHandleHeld} data-is-grabbed={isPointerHeldInCells ||
                  gridNow.areLinesDragged ||
                  gridNow.columnsRiding !== null ||
                  gridNow.areCellsHeld ||
                  gridNow.freezeBarHeld !== null ||
                  gridNow.placedViewHeldBy === 'all'} data-holds-side-of-chart={(gridNow.placedViewHeldBy !== null && gridNow.placedViewHeldBy !== 'all') || undefined} style={gridNow.placedViewHeldBy === null || gridNow.placedViewHeldBy === 'all'
                    ? undefined
                    : {
                        cursor: rotatedResizeCursor(gridNow.placedViewHeldBy, 0),
                      }} data-lines-to-take-hold-of={(view.isOneRangeNeeded ? null : gridNow.linesToTakeHoldOf) ?? undefined} data-are-columns-riding={gridNow.areColumnsDrawnAsLanded || undefined} onKeyDown={onCellsKeyDown} onKeyUp={noteModifierKeys} onPointerDown={onGridPointerDown} onMouseDown={onGridMouseDown} onPointerUpCapture={(event) => {
                  linkPress.letGo(event, hasPointerMovedRef.current);
                  lineBoxPresses.letGo(event, hasPointerMovedRef.current);
                }} onPointerMove={onGridPointerMove} onPointerEnter={(event) => {
                  let isCaptured = event.currentTarget.hasPointerCapture(event.pointerId);
                  if (event.pointerType === 'mouse' && !isCaptured) onGridPointerMove(event);
                }} onPointerLeave={(event) => {
                  let { pointerType, currentTarget: gridElement } = event;
                  if (pointerType === 'mouse') {
                    errorCardHover.tell(null);
                    linkCardHover.isOver(null);
                    fixPointer.isOver(null, null);
                  }
                  mousePointOverCellsRef.current = null;
                  markCommentLayersUnderMouse(
                    {
                      grid: view.grid,
                      gridElement,
                      zoom,
                    },
                    null,
                  );
                  if (pointerType === 'mouse') mouseAroundComments.hasLeftGrid(didMouseLeaveIntoOverlay(event, gridElement.getBoundingClientRect()));
                  nameFlagsAtPointer.pointerMovedTo(null);
                  filterButtonPointedAt.pointerMovedTo(null);
                  tableHandleCall.pointerMovedTo(null);
                  columnHeadingsCall.pointerMovedTo(null);
                }} onPointerUp={(event) => {
                  if (event.pointerType === 'mouse')
                    mouseAroundComments.isLetGo(
                      markCommentLayersUnderMouse(
                        {
                          grid: view.grid,
                          gridElement: event.currentTarget,
                          zoom,
                        },
                        event,
                      ),
                    );
                  if (
                    fingerTapCaret.fingerLifted(event.pointerId, {
                      x: event.clientX,
                      y: event.clientY,
                    })
                  )
                    isMouseDownHandledRef.current = true;
                  pinchZoom.fingerLifted(event.pointerId);
                  if (event.pointerId === secondFingerIdRef.current) secondFingerIdRef.current = null;
                  if (isSecondFinger(event)) return;
                  if (event.pointerId === firstFingerIdRef.current && secondFingerIdRef.current === null)
                    if (hasPointerMovedRef.current) fingerFling.fingerLifted(event.timeStamp, speedAtLetGoRef.current);
                    else fingerFling.stop();
                  if (!isOtherPointerWhileHeld(event)) isPointerKeptRef.current = true;
                  let { pointerId, timeStamp } = event;
                  let wasDragged = hasPointerMovedRef.current;
                  let placementToFocus = wasDragged ? null : placedViewPressedRef.current;
                  placedViewPressedRef.current = null;
                  let pressOnPlacement = placedViewPointerRef.current;
                  let isStill = !wasDragged && dragStartMsRef.current === null;
                  let isTap = isStill;
                  if (pressOnPlacement?.pointerId === pointerId) {
                    placedViewPointerRef.current = null;
                    let pressAt = pointInPlacedView(event, pressOnPlacement.placementId);
                    let { atMs: pressedAtMs } = lastPointerRef.current;
                    let isQuickTap = isStill && timeStamp - pressedAtMs <= TAP_HOLD_LIMIT_MS;
                    let lastTap = placedViewLiftRef.current;
                    let liftedAt = {
                      x: event.clientX,
                      y: event.clientY,
                    };
                    let isDoubleTap =
                      isQuickTap &&
                      lastTap?.placementId === pressOnPlacement.placementId &&
                      pressedAtMs - lastTap.liftedAtMs <= DOUBLE_TAP_GAP_MS &&
                      Math.hypot(liftedAt.x - lastTap.at.x, liftedAt.y - lastTap.at.y) <= TAP_SLOP_PX;
                    placedViewLiftRef.current =
                      isQuickTap && !isDoubleTap
                        ? {
                            placementId: pressOnPlacement.placementId,
                            at: liftedAt,
                            liftedAtMs: timeStamp,
                          }
                        : null;
                    let isFitOnPhone = isDoubleTap && isOnPhone();
                    if (isFitOnPhone) fitPlacedViewInSight(pressOnPlacement.placementId, true);
                    if (isStill && pressAt !== null)
                      setPlacedViewTap({
                        placementId: pressOnPlacement.placementId,
                        ...pressAt,
                      });
                    isTap = isQuickTap && !isFitOnPhone;
                  }
                  if (placementToFocus !== null)
                    findPlacedViewCaret(event.currentTarget.ownerDocument, placementToFocus)?.focus({
                      preventScroll: true,
                    });
                  let chartLetGo = chartTaps.letGo(event, {
                    isTap,
                    areEventsFinished: !store.isEventUnfinished(),
                    charts: store.getView().grid.placedViews,
                  });
                  if (chartLetGo !== null) chartTaps.tell(chartLetGo.placementId, chartLetGo.at);
                  updateTaps((taps) => {
                    let isTapToBeTold = !wasDragged && mayTapBeTold(store.getView().grid);
                    return tapsAfterLift(taps, pointerId, isTapToBeTold ? timeStamp : null);
                  });
                  if (pressPointerIdRef.current === pointerId && !event.currentTarget.hasPointerCapture(pointerId)) onGridPointerUp(event);
                  let link = linkAtPointerPoint(event);
                  if (event.pointerType === 'mouse') linkCardHover.isOver(link === null ? null : cellPointOf(link, event));
                }} onPointerDownCapture={() => {
                  isClickToSwallowRef.current = false;
                  isMouseDownHandledRef.current = false;
                }} onClickCapture={(event) => {
                  if (isClickToSwallowRef.current && event.detail > 0) event.stopPropagation();
                  isClickToSwallowRef.current = false;
                }} onClick={(event) => {
                  if (event.detail !== 2) shutDropdownLeftOpenByPress();
                  let commentHandle = commentCornerKeyAtTarget(event);
                  if (commentHandle !== null)
                    store.dispatch({
                      kind: 'commentMarkPressed',
                      handle: commentHandle,
                    });
                }} onContextMenu={onGridContextMenu} onPointerCancel={onGridPointerCancel} onLostPointerCapture={onGridPointerUp} onDoubleClick={(event) => {
                  if (
                    !(
                      isInAtEndOfSheet(event.target) ||
                      isInPlacedViewControls(event.target) ||
                      isInOffersAtSelection(event.target) ||
                      isInExpandedEntry(event.target) ||
                      wasPressOnOfferRef.current ||
                      commentCornerKeyAtTarget(event) !== null
                    ) &&
                    !isPressForMenuRef.current &&
                    !event.metaKey &&
                    !event.ctrlKey
                  ) {
                    placeCaretAtPressInLeftCell(event);
                    onPressedTwice(pointInGrid(event), false);
                  }
                  shutDropdownLeftOpenByPress();
                }}><span id={ERROR_DESCRIPTION_ID} hidden>{view.errorOfActiveCell !== null && errorExplanationWords(view.errorOfActiveCell, canPersonEdit)}</span><span id={LINK_ADDRESS_ID} hidden>{view.whereWordsOfActiveCellLink !== null && view.isAddressOfActiveCellBuilt
                        ? builtLinkAddressLabel(view.whereWordsOfActiveCellLink)
                        : view.whereWordsOfActiveCellLink}</span><div ref={zoomedGridRef} role="presentation" className="sheet-grid-zoomed" data-are-cells-lit={areCellsLit || undefined} style={zoomedStyle(zoom)}><TextWidthProvider within={cellsRef}><ReadersScroller store={store} grid={gridNow} form={GRID_READER_DOM_MODE} onFocusedItself={() =>
                              getTypingTargetElement()?.focus({
                                preventScroll: true,
                              })}>{IS_ANDROID_SHEET_BROWSER
                              ? drawGrid({
                                  gridRef: gridFocusRef,
                                  attributes: {
                                    id: SHEET_ROWS_ID,
                                    class: 'sheet-rows',
                                    role: 'grid',
                                    tabindex: gridTabIndex,
                                    ...gridAriaAttributes,
                                  },
                                  isHeld: view.isSteppedOutOfCells,
                                  onFocus: ({ target, relatedTarget }) => {
                                    if (target === gridFocusRef.current) onGridFocusFromOutside(relatedTarget);
                                  },
                                })
                              : (<div ref={gridFocusRef} id={SHEET_ROWS_ID} className="sheet-rows" role="grid" tabIndex={gridTabIndex} onFocus={({ target, currentTarget, relatedTarget }) => {
                                if (target === currentTarget) onGridFocusFromOutside(relatedTarget);
                              }} {...gridAriaAttributes}>{drawGrid(null)}</div>)}</ReadersScroller><AddAtEndOfSheet key={shownSheet?.sheetId} grid={gridNow} isColumnCountCardOpen={isColumnCountCardOpen} onAdd={askLinesAtEnd} onColumnCountAsked={askColumnCountCard} onCaretAtEnd={setCaretAtEnd} onCaretLost={() => {
                                setCaretAtEnd(null);
                                if (cellsRef.current?.ownerDocument.hasFocus() === true) focusCaret();
                              }} /><TableLookTransitions grid={gridNow} lines={linesOnShow} /><React.Fragment key={`filters-${shownSheet?.sheetId}`}><FilterTableOutlines outlines={gridNow.filteredTableOutlines} body={gridNow.body} filteredTablesDrawn={gridNow.filteredTablesDrawn} /><FilterButtonsLayer buttons={gridNow.filterButtons} filteredTablesDrawn={gridNow.filteredTablesDrawn} pointedAt={filterButtonPointedAt.pointedAt} ofFoundTablesShown={ofFoundTablesShown} body={gridNow.body} onListAsked={onFilterButtonPressed} onGoingWithCaret={focusCaret} /></React.Fragment><TableHandle grid={gridNow} calledFor={tableHandleCalledFor} isMenuOpen={view.menu?.ofHandleOfTable !== undefined} onWentFromSight={tableHandleCall.handleWentFromSight} /><ColumnGrips grid={gridNow} calledFor={columnHeadingsCall.calledFor} /><ColumnsRiding grid={gridNow} gridRef={cellsRef} zoom={zoom} /><CellsHeld held={gridNow.cellsHeld} body={gridNow.body} density={gridNow.density} /><OffersAtSelection grid={gridNow} zoom={zoom} offers={offersAtSelection} isHeldBack={isAnyLayerHeldBack} onCaretLost={focusCaret} /><PlacedViewsLayer placedViews={gridNow.placedViews} chartBeingMade={gridNow.chartBeingMade} sheetOnShow={shownSheetIdOf(view)} onChartBeingMadeGone={forgetChartBeingMade} body={gridNow.body} footOfSideCard={gridNow.footOfSideCard} zoom={zoom} runsOn={chartsRunOn} tap={placedViewTap} hearPresses={chartTaps.hear} onAct={actOnPlacedView} onAskAgent={isChatToBeHad === true ? openChatAboutChart : null} doesChatTakeWords={doesChatTakeWordsAtOnce} onSendToAgent={sendAboutChart} onFixAsked={(isChatToBeHad ?? wasChatToBeHad) ? sendPressAboutChart : null} onNoticeWithFixCame={lookAtChatUnlessComingSoon} changes={changesOfCharts} pointChart={store.askForEditOfChart} onKeepAnswered={(nodes, says) =>
                              setChartChangeUndoNotice({
                                says,
                                nodes,
                              })} isKeyOfMenu={isKeyOfMenu} onCardOpened={onChartMadeLastOvertaken} cardUnderChart={cardUnderChartRef} onCaret={onPlacedViewCaret} onSidesPressed={notePlacedViewPress} onCaretTaken={closeMenuAndRefocus} saidAtRest={renderSettledWordsAnnouncer} /><GridScrollbars grid={gridNow} store={store} zoom={zoom} /><ExpandedEntryFinishButton grid={gridNow} onFinished={() => dispatchThenFocusTyping('expandedEntryFinished')} /><ChipPickerList people={peopleInField} options={optionsInField} chipGoneTo={(view.peopleList ?? dropdownList)?.chipGoneTo ?? null} place={peopleListPlacement} corners={entryBox === null ? undefined : cornerStyleOnTables(entryBox, gridNow)} keepsToColumn={doesPeopleListKeepToColumn} within={popupBounds} onChipRemoved={removePersonFromField} onSized={noteEntryHelperRect} typed={entryTextLooks}><CellEntryHint grid={gridNow} /><WordsOffered grid={gridNow} offered={view.wordsOffered} isKeyDrawn={isOfferKeyDrawn} store={store} /><FormulaArriving grid={gridNow} stage={formulaFromWords.stage} text={mode.kind === 'editing' ? mode.text : ''} isInFontOfFormulas={isEditingFormula} dispatch={dispatchFromEntryHelper} />{cellEditor}</ChipPickerList><WordsOfferedButton grid={gridNow} offered={view.wordsOffered} isKeyDrawn={isOfferKeyDrawn} onPressed={pressWordsOffered} /><ExpandButtonAtSelection grid={gridNow} entryBoxRef={typingFieldRef} zoom={zoom} isHeldBack={isAnyLayerHeldBack || isWrapOffered} onPressed={() => dispatchThenFocusTyping('entryExpandedOrCollapsed')} /></TextWidthProvider>{gridNow.editorBox !== null &&
                        gridNow.editorFlagStands !== null &&
                        entryCellLabel !== null &&
                        (<div aria-hidden className="sheet-name-flags-of-others sheet-flag-on-editor" data-stands={gridNow.editorFlagStands} style={outlineBoxInBody(gridNow.editorBox, gridNow.body)}><div><span style={{
                                maxWidth: `min(240px, ${Math.max(gridNow.body.width, gridNow.editorBox.showsIn.left + gridNow.editorBox.showsIn.width) - gridNow.editorBox.left}px)`,
                              }}><bdi>{entryCellLabel.sheet}</bdi>{entryCellLabel.cell}</span></div></div>)}<div aria-hidden className={SHEET_COMES_GROUND_CLASS} /><div aria-hidden className={SHEET_COMES_VEIL_CLASS} /><div inert className={SHEET_COMES_STILL_CLASS} /></div></div>{importOnGrid.pictureOverGrid}<AddColumnsPopover isOpen={isColumnCountCardOpen} columnCount={gridNow.columnCount} opener={getAddColumnsButton} onShut={() => setIsColumnCountCardOpen(false)} onKeyPressed={noteCaretAtEndOnKey} onCountChosen={(count) => {
                  askLinesAtEnd('columns', count);
                  forgetComeToByTab();
                }} /><CalendarUnderCell popupRef={calendarPopupRef} calendar={view.calendar} anchor={calendarAnchor} isEntryOpen={mode.kind === 'editing'} timesAsked={view.timesCalendarAsked} isKeyboardLeftOutside={isPageLeftWithoutPointer} onGivenUp={closeCalendar} onShut={closeCalendar} onDayChosen={chooseDay} onTimeChosen={chooseTime} onKeyDown={onCalendarKeyDown} />{connectedTableBar?.hasNoRecords === true &&
                !connectedTableBar.isLoading &&
                view.sheetPointedIn === null &&
                (<ConnectedTableIssueMessage bar={connectedTableBar} whyInWords={emptyConnectedTableWords(
                    connectedTableBar.stands,
                    connectedTableBar.connector,
                    isRefreshOfferedNow,
                  )} onRefresh={isRefreshOfferedNow ? connectedTableActs.refresh : null} onAgentAsked={isChatToBeHadOrWas ? openChatAboutRefresh : null} hasUnsavedEdits={view.hasUnsavedEdits} onKeyDown={onConnectedTableBarKeyDown} zoom={zoom} reachOfFindBar={view.foundInTable?.reachOfBar ?? 0} ref={connectedTableMessageRef} />)}{view.recordsOfTable !== null &&
                view.markedInTable !== null &&
                (
                <RecordsTable key={view.recordsOfTable.sheetId} records={view.recordsOfTable} found={view.foundInTable} selected={view.selectedInTable} marked={view.markedInTable} onCellPicked={pickCellOfTable} onMenuAsked={askMenuInTable} onCellMeasured={onCellMeasured} textOfEntryOutOfView={isOwnEntryOpen && mode.kind === 'editing' && gridNow.editorBox === null ? mode.text : null} isTextOfEntryPointed={mode.kind === 'editing' && view.pointedReference?.text === mode.text} mouseAroundErrors={errorCardHover} errorOfActiveRecordInWords={view.errorOfActiveCell === null
                        ? null
                        : errorExplanationWords(view.errorOfActiveCell, canPersonEdit)} isEventUnfinished={isTableEventUnfinished} onKeyForCells={onRecordsKeyDown} isLoading={connectedTableBar?.isLoading === true} isFetching={connectedTableBar?.stands.kind === 'refreshing' || connectedTableBar?.stands.kind === 'loadingRows'} zoom={zoom} onKeyDown={onInteractiveKeyDown} wasKeyPressedLast={wasKeyPressedLast} hasTabOrF6BroughtFocusFrom={hasTabOrF6BroughtFocusFrom} scrollerRef={recordsScrollerRef} widthUnderSideCardRef={sideCardOverlapRef} isPointedIn={isRecordsPointedIn} columnInUse={isRecordsPointedIn ? pointedColumnId : filterListColumn} inUseFrom={isRecordsPointedIn ? (pointedAnchor?.columnId ?? null) : null} onNamePressed={pickColumnOfTable} onCopyChosen={copyFromTableColumn} isViewOnly={isViewOnly} onColumnSized={sizeColumnOfTable} isOwnEntryOpen={isOwnEntryOpen} onFormulaColumnAsked={onFormulaColumnAsked} onFormulaColumnActedOn={onFormulaColumnActedOn} />)}{view.interactive !== null &&
                <InteractiveSheetSection key={interactiveViewId} sectionRef={interactiveSectionRef} wasKeyPressedLast={wasKeyPressedLast} runsOn={interactivesRunOn} interactive={view.interactive} zoom={zoom} isViewOnly={isViewOnly} onWrite={(cells, press, whenWritten) => {
                    if (interactiveViewId !== null)
                      store.dispatch({
                        kind: 'interactiveWrote',
                        viewId: interactiveViewId,
                        cells,
                        press,
                        ...newInteractiveSitting(),
                      });
                    store.lookOnceEventsAreFinished(() => {
                      ReactDOM.flushSync(() => {
                        return;
                      });
                      whenWritten();
                    });
                  }} onCellsOffered={() => setCellsOfferedFor(interactiveViewId)} onDrawnOrNot={setIsInteractiveDrawn} onCellShown={(place) => {
                    if (interactiveViewId !== null)
                      store.dispatch({
                        kind: 'interactiveShowedCell',
                        place: {
                          ...place,
                          viewId: interactiveViewId,
                        },
                      });
                  }} onCellShownAtAct={() =>
                      store.dispatch({
                        kind: 'interactiveShowedCellAtAct',
                      })} onKeyForPage={(focusMove) =>
                    focusMove === 'undo' || focusMove === 'redo'
                      ? store.dispatch({
                          kind: 'reversalInInteractiveAsked',
                          reversal: focusMove === 'undo' ? 'undoOfAPress' : 'redo',
                        })
                      : void moveCaretTo('cells', focusMove === 'nextPart' ? 1 : -1)} onKeyDown={onInteractiveKeyDown} onGoneWithKeyboard={focusCaret} fix={interactiveChartAsk} />}</div><ErrorsNotice count={canPersonEdit && !isErrorsAtOpeningOffered && ((isChatToBeHad ?? wasChatToBeHad) || view.fixesOnCells !== null)
                ? (view.errorsOffered?.count ?? null)
                : null} countOffered={view.countOfErrorsOffered} isHeldBack={isAnyLayerHeldBack || isErrorsAtOpeningOffered || cornerOfErrorsOffered === null} areItsCellsInView={view.grid.areCellsOfErrorsOfferInView} canAttach={view.selectionByAddress !== null || view.isOneRangeNeeded} isBusy={isRangeAskedOfAgent} isChatToBeHad={isChatToBeHad ?? wasChatToBeHad} anchor={errorCornerAnchor} stageOfFixes={view.fixesOnCells?.stage ?? null} countOfFixes={view.fixesOnCells?.count ?? 0} pressForFixes={pressForFixesTracker} onFixesActedOn={onFixesAct} onFixAsked={askAgentToFixAfterEdit} onPutAway={putAwayErrorsOffer} onWheelTurned={forwardWheelToCells} onKeyPressed={onErrorsNoticeKeyDown} onGoneWithFocus={returnFocusAfterErrorsNotice} /><FixPill cellKey={actableFixPillKey} cell={pillOfFix?.cell ?? null} shown={pillOfFix?.shown ?? null} formulaIfCut={pillOfFix?.formulaIfCut ?? null} cellHeight={(fixPillHeight ?? 0) * zoom} anchor={fixPillAnchor} side={pillOfFix?.side ?? null} onActedOn={onFixActedOn} onPointed={fixPointer.isOnPill} isKeyboardLikely={isKeyboardLikely} onGoneWithFocus={returnFocusAfterErrorsNotice} /><div className={`sheet-bar ${sheetBehindSidePaneClass}`} style={headerRoomStyle} onPointerDownCapture={({ pointerType }) => {
              isSheetPointingBlockedRef.current = pointerType === 'touch';
            }} onKeyDownCapture={() => {
              isSheetPointingBlockedRef.current = false;
            }}><SheetPicker ref={sheetTabsRef} addSheetButton={addSheetButtonRef} listedSheets={importOnGrid.listedSheets} viewOnlyBecause={view.viewOnlyBecause} isUnfinishedFormulaOpen={view.isUnfinishedFormulaOpen} onListOpenChange={onSheetsLayerOpenChange} onKeyDown={onSheetsTabsKeyDown} isChosenForFormula={canSwitchSheet} onEditWithAgentChosen={isChatToBeHadOrWas ? editInteractiveWithAgent : null} onImportChosen={chooseImportFile} filesForAgent={filesOfferedToAgent} onFileForAgentChosen={askFilesForAgent} onConnectChosen={askToConnectData} lookOnceEventsAreFinished={lookOnceEventsAreFinished} dispatch={dispatchFromSheetTabs} />{view.viewOnlyBecause === null && importFilePicker.input}{view.calculating !== null &&
                <CalculatingSpinner isTurning={view.calculating === 'underWay'} />}{connectedTableBar?.stands.kind === 'current' &&
                  !connectedTableBar.hasNoRecords &&
                  view.ownFilterBar?.isNothingAsked !== false && (
                    <span className="sheet-count-of-records text-body">
                      {connectedTableRowCountWords(connectedTableBar.stands.rowCount)}
                    </span>
                  )}{view.ownFilterBar !== null &&
                <RowsInView records={view.ownFilterBar.records} cellsBesideOutOfView={view.ownFilterBar.cellsBesideOutOfView} />}<ContentsBox onMouseDown={preventMouseDownDefault} onKeyDown={onFiguresKeyDown}><SelectionFigures kept={view.figuresOfSelection} signsOfNumbers={view.signsOfNumbers} store={store} inPage={cellsRef} onMenuOpenChange={onFiguresLayerOpenChange} /></ContentsBox><ContentsBox onMouseDown={preventMouseDownDefault} onKeyDown={onSheetsBarKeyDown}>{atEndOfSheetBar}</ContentsBox>{areViewToolsAtFoot &&
                <div ref={footViewToolsRef} role="presentation" className="sheet-view-tools" onMouseDown={preventMouseDownDefault} onKeyDown={(event) => onViewToolsKeyDown(event, 'sheets')}><TooltipGroup>{viewMenu}</TooltipGroup></div>}</div><div ref={overGridRef} className="sheet-over-grid">{(areToolsAtFoot || isWalkthroughOn || isUndoOfferLingering) &&
              (<div ref={setFootBar} className={`sheet-foot ${sheetBehindSidePaneClass}`} data-has-format-tools={contextBar !== false || undefined} data-is-entry-open={mode.kind === 'editing' || undefined} role="presentation">{areWaysInSeen &&
                    versionLook === null &&
                    <ContentsBox {...waysInFocus}><WaysInToolbar ref={setFootNoticeElement} onAskAgent={askAgentFromWaysInOffer} onImportChosen={chooseImportFile} filesForAgent={filesOfferedToAgent} onFileForAgentChosen={askFilesForAgent} onConnectChosen={isRefreshOfferedNow && isChatToBeHad === true
                            ? () => askAgentFromWaysIn(openChatToConnectData)
                            : null} onMenuOpenChange={onWaysInLayerOpenChange} onKeyDown={onWaysInKeyDown} /></ContentsBox>}<UndoAgentTurnCard offer={undoOfferOnCard} isBeingTaken={addedChartOnCard === null && !isPlainUndoOfferShown && view.isUndoOfTurnAwaited} onTaken={addedChartOnCard === null ? takeUndoOfferShown : undoAddedChart} ref={setUndoOfTurnCard} onKeyDown={onUndoOfTurnKeyDown} onGoneWithKeyboard={focusCaret} onLeftAlone={liftUndoCardNextFrame} wait={addedChartOnCard === null ? (undoOfferShown?.wait ?? null) : null} onSeenLongEnough={(wait) =>
                      store.dispatch(
                        isPlainUndoOfferShown
                          ? {
                              kind: 'undoOfferDismissed',
                            }
                          : {
                              kind: 'workShownLongEnough',
                              wait,
                            },
                      )} />{walkthrough.onShow !== null &&
                    <WalkthroughNote noteElement={setGuideControls} onShow={walkthrough.onShow} idOfWords={walkthrough.idOfWords} areCellsLit={areCellsLit} standsInPlaceOfTools={!areToolsAtFoot} goTo={walkthrough.goTo} shut={walkthrough.shut} noteKeyboardInGuide={walkthrough.noteKeyboardInGuide} onKeyDown={onGuideKeyDown} onLeftAlone={remeasureGridNextFrame} giveCaretBack={returnFocusAfterErrorsNotice} />}{areToolsAtFoot &&
                    (<UiRoot render={<BarSurface isFlat={isNarrowWithFormatBar || areToolsDocked} elevation="panel" className="sheet-card-of-tools flex max-w-full items-center gap-1 p-1" data-stays-with-typing={(isNarrowWithFormatBar && areTabsAway && view.calendar === null) || undefined} onMouseDownCapture={leavePlacedViewOnPress} onClickCapture={leavePlacedViewOnPress} />}>{versionBar}{versionLook === null && contextBar}{versionLook === null &&
                        isNarrowWithFormatBar &&
                        areTabsAway &&
                        !isFormulaAskedOrProposed(view) &&
                        <HideKeyboardButton onPressed={leaveMenuAndEntryOnPress} />}</UiRoot>)}<DoneByAgentCard done={addedChartOnCard === null && view.doneByAgent?.isCardUp === true ? view.doneByAgent : null} /></div>)}</div></div><CellMenu askForCommands={canPersonEdit ? shell.askForCommands : null} isOpen={view.menu !== null && !isMenuHoldingField(view.menu)} view={view} besideView={{
          isCommentOffered: view.isCommentOffered && versionLook === null,
          heldToPaste: lastPutHereHolds,
          canPasteValuesOnly: valuesOfLastPutHere !== null,
          keyThatPastes: isKeyboardLikely ? PRIMARY_MODIFIER_NAME : null,
          canInsertChart: areChartsKeptNow && chartNotice === null && (isTableOpen || areFormatToolsInView),
          canCellsMakeChart:
            view.chartsOnOffer.length > 0 &&
            (isTableOpen
              ? view.selectionInTable !== null && (isChatToBeHad ?? wasChatToBeHad)
              : canChartBeAsked !== false || areChartKindsForPage),
          cellTypes,
          isChatToBeHad,
          doCellsShowError:
            canPersonEdit && (isTableOpen ? askFixErrorOfActiveCell(view) !== null : doesSelectionShowError(view)),
          canActiveCellBeFixedHere: fixOfferOfMenu === 'ofActiveCell' || fixOfferOfMenu === 'ofSelectedCells',
          isFixOfActiveCellYetToBeKnown: fixOfferOfMenu === 'yetToBeKnown',
          rulesSuggested: conditionalFormatsInMenu?.suggestions ?? null,
          isPolishOn: true,
        }} dispatch={store.dispatch} onLinkOpened={openLinkFromMenu} onLinkCopied={copyLinkAddress} onLinkFormAsked={askLinkForm} onCopyOrCutChosen={askCopyOrCutFromMenu} onPasteChosen={pasteFromMenu} onCommentChosen={chooseComment} onSortAndFilterAsked={askSortFromMenu} onChartCardAsked={isTableOpen ? () => askAgentOfTableSelection('chart') : askChartFromMenu} onOwnFilterRemoved={(tableKey) =>
          clearOwnFilters(
            {
              tableKey,
            },
            CHOSEN_IN_MENU,
          )} onFormatAsTableChosen={chooseFormatAsTable} onGroupLevelChosen={(lines, level) => chooseGroupLevel(lines, level, CHOSEN_IN_MENU)} onConditionalFormatsAsked={askRulesFromCells} onChartEditChosen={(placementId) => cardUnderChartRef.current?.edit(placementId)} onChartCopyChosen={chooseChartCopy} onChartDeleteChosen={chooseChartDelete} onWindowLeftWithMenuAskedAt={closeMenuIfAskedAt} anchor={menuAnchor} whatHasCaretAfter={whatHasCaretAfterContextBarMenu} wasChatToBeHad={wasChatToBeHad} onAgentAskedInComment={chooseCommentForAgent} onFixAsked={fixOfferOfMenu === 'ofSelectedCells' ? askFixesOfSelectedCells : askFixFromCellMenu} onClosed={closeMenu} onKeyDownInMenuOfHandle={onTableMenuKeyDown} onInsertChosen={insertCellControlFromMenu} onAgentAsked={isTableOpen
          ? (doCellsShowError) => askAgentOfTableSelection(doCellsShowError ? 'fix' : 'about')
          : askAgentAboutSelectionFromMenu} onOpened={askWhetherAgentCanBeSent} couldCommentGoToAgent={couldSendToAgent} onSuggestedRulesWanted={suggestRulesInMenu} /><DropdownListUnderCell list={dropdownList} anchor={dropdownAnchor} isCardBeside={isListLiveRegionOn} onRoomBesideMeasured={setIsListLiveRegionOn} onRowChosen={onDropdownRowChosen} onCardAsked={askCardByRestingPointer} onCardOfOptionAsked={askCardOfOption} onOptionsNamed={nameOptionsInList} onNewOptionNoLongerNamed={stopNamingNewOption} onOptionMoved={moveOptionInList} onCardRowChosen={chooseCardRow} onCardShut={shutCard} onShut={onDropdownBlur} /><ConditionalFormattingPane pane={view.conditionalFormats} timesAsked={view.timesSidePaneAsked} changesAskedFor={view.grid.changesAskedFor} paneRef={sidePaneRef} isChatCovered={false} paneWidth={sidePaneWidth} onPaneWidthChange={setSidePaneWidth} onKeyDownInPane={onSidePaneKeyDown} whatColorPickerShows={store.whatColorPickerShows} onAct={onConditionalFormatsAct} lookOnceEventsAreFinished={lookOnceEventsAreFinished} onPressed={returnFocusFromConditionalFormats} onShut={shutSidePane} onAskAgent={isChatToBeHadOrWas ? askAgentAboutPaneRule : null} onAskedInChat={canAskInChatAboutRules ? askForRulesInChat : null} /><DropdownPane isOpen={view.isSidePaneAboutDropdown} editor={view.dropdownEditor} timesAsked={view.timesSidePaneAsked} paneRef={sidePaneRef} paneWidth={sidePaneWidth} onPaneWidthChange={setSidePaneWidth} onKeyDownInPane={onSidePaneKeyDown} whatColorPickerShows={store.whatColorPickerShows} onAct={onDropdownEditorAct} onShut={shutSidePane} /><CustomSortPane pane={view.sortPane} timesAsked={view.timesSidePaneAsked} paneRef={sidePaneRef} paneWidth={sidePaneWidth} onPaneWidthChange={setSidePaneWidth} onKeyDownInPane={onSidePaneKeyDown} onAct={onSortPaneAct} onShut={shutSidePane} /><NamedRangesPane pane={view.namedRangesPane} timesAsked={view.timesSidePaneAsked} paneRef={sidePaneRef} paneWidth={sidePaneWidth} onPaneWidthChange={setSidePaneWidth} onKeyDownInPane={onSidePaneKeyDown} onAct={onNamedRangesPaneAct} onPressed={returnFocusFromNamedRanges} onShut={shutSidePane} /><ChangedCellsPane pane={view.changedCellsPane} timesAsked={view.timesSidePaneAsked} paneRef={sidePaneRef} paneWidth={sidePaneWidth} onPaneWidthChange={setSidePaneWidth} onKeyDownInPane={onSidePaneKeyDown} onAct={onChangedCellsPaneAct} onPressed={returnFocusFromChangedCells} onShut={shutSidePane} /><PivotTablePane pane={view.pivotTablePane} timesAsked={view.timesSidePaneAsked} paneRef={sidePaneRef} paneWidth={sidePaneWidth} onPaneWidthChange={setSidePaneWidth} onKeyDownInPane={onSidePaneKeyDown} onAct={onPivotTablePaneAct} onShut={shutSidePane} /><TableSourcePane call={view.sourcePane} isUnasked={view.isSourcePaneUnasked} timesAsked={view.timesSidePaneAsked} paneRef={sidePaneRef} paneWidth={sidePaneWidth} onPaneWidthChange={setSidePaneWidth} onKeyDownInPane={onSidePaneKeyDown} onPressed={returnFocusFromSourcePane} copy={copyOtherText} onEditAsked={isRefreshOfferedNow && isChatToBeHadOrWas ? openChatToChangeConnectedTable : null} onShut={shutSidePane} /><VersionHistoryPane history={view.versionHistory} summaries={versionSummaries} timesAsked={view.timesSidePaneAsked} paneRef={sidePaneRef} paneWidth={sidePaneWidth} onPaneWidthChange={setSidePaneWidth} onKeyDownInPane={onSidePaneKeyDown} onAct={onVersionHistoryAct} isRestoreInBar={isRestoreInBar} onPressed={returnFocusFromVersionHistory} onLookAgain={lookAtVersionsAgain} onShut={shutSidePane} /><ErrorCard error={gridNow.explainedCellBox === null ? null : (view.errorExplained?.error ?? null)} by={view.errorExplained?.by ?? null} cellKey={view.errorExplained?.cellKey ?? null} canPersonEdit={canPersonEdit} isHeldBack={isAnyLayerHeldBack} anchor={errorExplainedAnchor} side={view.errorExplained === null || gridNow.explainedCellBox === null ? null : gridNow.sideOfExplainedCell} placeOfCell={`${explainedCellLeft} ${explainedCellTop} ${gridBody.width} ${gridNow.clearBodyHeight}`} isFixOffered={canPersonEdit && isChatToBeHad === true &&
          (view.recordsOfTable === null || view.errorExplained?.formulaColumnNumber !== null)} isFixedHere={canPersonEdit && view.errorExplained?.canBeFixedHere === true} canAttach={view.recordsOfTable === null
            ? view.selectionByAddress !== null || view.isOneRangeNeeded
            : !view.hasUnsavedEdits} isBusy={view.recordsOfTable === null && isRangeAskedOfAgent} mouse={errorCardHover} onFixAsked={askFixFromErrorCard} onLoadAsked={isRefreshOfferedNow ? refreshTableOfSheet : null} onConnectAsked={askToConnectData} onPutAway={putAwayErrorCard} onWheelTurned={forwardWheelToCells} /><LinkCard urls={linkExplainedRect === null ? null : (view.linkExplained?.urls ?? null)} urlsOnWords={view.linkExplained?.urlsOnWords ?? NO_URLS_ON_WORDS} isInWords={view.linkExplained?.isInWords ?? null} isBuilt={view.linkExplained?.isBuilt ?? null} by={view.linkExplained?.by ?? null} cellKey={view.linkExplained?.cellKey ?? null} marked={view.linkExplained?.marked ?? null} isHeldBack={isAnyLayerHeldBack} isBroughtByFingerOrPen={(view.linkExplained?.by !== 'pointer' || view.linkExplained.isByPress) && !isLinkCardPressedAway} anchor={linkExplainedAnchor} roomAbove={gridNow.roomAboveExplainedCell} seen={linkCardSeen} mouse={linkCardHover} onLinkOpened={openLinkFromCard} onLinkCopied={copyLinkIfSeen} onEditChosen={view.viewOnlyBecause === null ? chooseLinkEdit : null} onRemoveChosen={view.viewOnlyBecause === null && (view.linkExplained?.canBeTakenOff === true || (view.linkExplained?.urlsOnWords.length ?? 0) > 0)
            ? chooseLinkRemove
            : null} onWheelTurned={forwardWheelToCells} onFingerCameDown={stopOnFingerDown} onSwipedByFinger={captureSwipe} /><LinkEditPopup form={isLinkFormShown ? view.linkForm : null} anchor={linkFormAnchor} onSaved={giveLink} onShut={shutLinkForm} /><PeopleList list={peopleList} cellAnchor={entryHelperAnchor} formulaBarAnchor={formulaBarTextStartAnchor} isCardBeside={isEntryLiveRegionOn} onRoomBesideMeasured={setIsEntryLiveRegionOn} onRowChosen={choosePeopleListRow} onCardAsked={askCardByRestingPointer} onCardRowChosen={chooseCardRow} onCardShut={shutCard} onShut={onPeopleListBlur} /><TimeListPopup list={view.timeList} anchor={entryHelperAnchor} onRowChosen={chooseTimeListRow} onRowPointedAt={pointAtTimeListRow} onShut={onTimeListBlur} /><FunctionHelp list={view.functionList} guide={view.functionGuide} caretAfterPick={view.caretAfterPick} writtenWhole={view.functionWrittenWhole} typingIn={mode.kind === 'editing' ? mode.typingIn : null} isBoxInSight={typingTarget === 'formulaBar' || gridNow.editorBox !== null} isCellBoxAComboBox={isEditorACombobox} isReferencePointedAt={view.pointedCells !== null} cellAnchor={entryHelperAnchor} decimalSign={view.decimalSign} boxes={entryFieldRefs} dispatch={dispatchFromEntryHelper} /><FormulaFromWordsHelp formulaFromWords={formulaFromWords} typingIn={mode.kind === 'editing' ? mode.typingIn : null} typed={mode.kind === 'editing' ? mode.text : null} isKeyboardLeftOutside={isPageLeftUntouched} cellAnchor={entryHelperAnchor} boxes={entryFieldRefs} dispatch={dispatchFromEntryHelper} /><KeyboardShortcutsDialog isOpen={view.isListOfKeysOpen} isViewOnly={isViewOnly} hasZoomKeys={isPageZoomOffered && !isZoomLeftToPageNow} hasComments={view.hasCommentsOnCells} hasAskAgent={false} whatHasCaretAfter={whatHasCaretAfterKeysList} onShut={shutListOfKeys} />{guide !== undefined &&
        (<WalkthroughCard onShow={walkthrough.onShow} said={walkthrough.said} idOfWords={walkthrough.idOfWords} goTo={walkthrough.goTo} areCellsLit={areCellsLit} wayToCells={guideWayToCells} anchor={guideAnchor} isAtEnd={isGuideAtEnd} isShortOfRoom={isGuideShortOfRoom && guideBottom === 0} isOutOfSight={isGuideOutOfSight({
            isShortOfRoom: isGuideShortOfRoom && guideBottom === 0,
            isEntryOpen: view.mode.kind === 'editing',
            onShow: walkthrough.onShow,
            asFormulaRowWasLastUsed: guideLastUsedIn,
          })} heightOfControlsOverBars={heightOfControlsOverBars} />)}<CellHistoryPopover history={view.cellHistory} anchor={cellHistoryAnchor} decimalSign={view.decimalSign} onScopeChosen={chooseCellHistoryScope} onTryAgain={askCellHistoryAgain} onLookAgain={lookAtCellHistoryAgain} onShut={shutCellHistory} /><OwnFilterListView list={view.ownFilterList} clearAtFoot={!isFilterListOpenerShown ? filterListClearAtFoot : hangsBesideTable ? clearAtFoot : 0} onDrawn={!isFilterListOpenerShown ? noteFilterListDrawn : hangsBesideTable ? noteColumnsCardDrawn : null} anchor={!isFilterListOpenerShown ? filterListAnchor : hangsBesideTable ? besideTableAnchor : filterListOpener.anchor} onGone={forgetClosedFilterListOpener} onBack={isFilterListFromButton ? askSortCardFromFilterList : null} onAct={onFilterListAct} onSort={view.viewOnlyBecause === null || view.ownFilterList?.sort?.isForOneself === true ? chooseFilterListSort : null} onShut={shutOwnFilterList} /><ColumnWidthDialog isOpen={isColumnWidthFieldOpen} columnCount={view.columnCountToSize} widthInPixels={view.selectedColumnWidth} onWidthChosen={chooseColumnWidth} /><RowHeightDialog isOpen={isRowHeightFieldOpen} rowCount={view.rowCountToSize} heightInPixels={view.selectedRowHeight} isHeightGiven={view.isSelectedRowHeightGiven} density={view.density} onDensityChosen={chooseDensity} onHeightChosen={chooseRowHeight} /><ProtectionDialog shown={view.protectionDialog} people={people} onChosen={chooseProtection} /><DefaultAndLimitsDialog shown={view.defaultAndLimitsDialog} onChosen={chooseDefaultAndLimits} /><SortScopeDialog asked={view.cellsToSortAsked} onChosen={chooseCellsToSort} /><CustomNumberFormatDialog entry={view.customNumberFormat?.typedIn === 'dialog' ? view.customNumberFormat : null} isAgentOffered={view.isAgentOfferedForPattern && !isComposing} onTyped={typeCustomNumberFormat} onEntered={enterCustomNumberFormat} onDropped={dropCustomNumberFormat} onEscaped={escapeCustomNumberFormat} onAgentAsked={askAgentForNumberFormat} onAskedInChat={canAskInChatAboutRules ? askForNumberFormatInChat : null} /><HiddenTextPasteDialog shown={view.pasteThatWaits} onAnswered={answerPasteThatWaits} /><HiddenTextPasteCard shown={view.callToConfirm} onAnswered={answerCallToConfirm} /><LocaleTimeZoneDialog pick={view.pickForWorkbook} onPicked={pickForWorkbook} onEntered={enterPickForWorkbook} onDropped={dropPickForWorkbook} /><ImportDialog importOfAFile={view.importOfAFile} fileAwaited={view.fileAwaited} onAnswered={answerImportQuestion} onChangedByHand={changeImportByHand} onKindsWanted={askImportKinds} onWished={sendImportWish} onAskedAgain={askImportPlanAgain} onAwaitedNoLonger={stopAwaitingImportPlan} {...importOnGrid.dialog} onKept={keepImport} onFileAsked={chooseImportFileOfAnyKind} onFileDropped={takeDroppedFile} chooseButtonRef={chooseFileButtonRef} isKeyboardLeftOutside={isPageLeftUnpressed} wasKeyPressedLast={wasKeyPressedLast} onCaretOwed={noteDialogReturn} /><ExportReadyDialog file={view.xlsxFileReady} onShut={shutXlsxFileDialog} /><PageFileDrop isTaken={canTakeDroppedFile(view) && !isAnyLayerHeldBack} wayInByKeyboard={addSheetButtonRef} onDropped={takeDroppedImport} isTablePreferred /></div>;
  return <LayerFocusContext value={layerFocus}><SidePaneShutContext value={giveUpSidePane}><InFormatMenuContext value={true}><WaitOnPersonContext value={waitOnPerson}><DateInputLocaleContext value={dateExample}>{sheetsPage}</DateInputLocaleContext></WaitOnPersonContext></InFormatMenuContext></SidePaneShutContext></LayerFocusContext>;
}
export function currentClockTime() {
  let date = new Date();
  return {
    hour: date.getHours(),
    minute: date.getMinutes(),
    second: 0,
  };
}

export function watchHistoryInputOfField(
  field: HTMLElement & Pick<HTMLInputElement, 'value'>,
  onHistoryInCells: (direction: 'undo' | 'redo') => void,
) {
  let undoneToEmpty = false;
  let onBeforeInput = (event: InputEvent) => {
    if (!event.inputType.startsWith('history')) return void (undoneToEmpty = false);
    let isUndo = event.inputType === 'historyUndo';
    let isBlocked = isUndo ? field.value === '' : undoneToEmpty;
    if (!field.hasAttribute('data-is-waiting') && !isBlocked) return;
    undoneToEmpty ||= isUndo;
    event.preventDefault();
    if (event.isTrusted && field.matches('[data-is-waiting]:focus')) onHistoryInCells(isUndo ? 'undo' : 'redo');
  };
  field.addEventListener('beforeinput', onBeforeInput);
  return () => field.removeEventListener('beforeinput', onBeforeInput);
}
export const DRAG_HELD_STILL_TICK_MS = 60;
export const HELD_STILL_SLOW_TICKS = 16;
export const isHeldStillTickToScroll = (times: number) =>
  times % (times <= HELD_STILL_SLOW_TICKS ? 4 : times <= 2 * HELD_STILL_SLOW_TICKS ? 2 : 1) === 0;
export const isWithinTapSlop = (point: GridPoint, startPoint: GridPoint) =>
  Math.hypot(point.x - startPoint.x, point.y - startPoint.y) < DRAG_SLOP;
export const NO_DRAG_WAY: GridPoint = {
  x: 0,
  y: 0,
};

export let isCommandPress = ({ metaKey }: Pick<KeyboardEvent, 'metaKey'>) => IS_APPLE_PLATFORM && metaKey;

export let textSelectionOfField = ({
  value,
  selectionStart,
  selectionEnd,
  selectionDirection,
}: Pick<HTMLInputElement, 'value' | 'selectionStart' | 'selectionEnd' | 'selectionDirection'>): TextSelection => ({
  text: value,
  start: selectionStart ?? value.length,
  end: selectionEnd ?? value.length,
  isBackward: selectionDirection === 'backward',
});

export let isArrowKeyPress = ({ key }: Pick<KeyboardEvent, 'key'>) => key in ARROW_KEY_STEPS;

export let isRadioInput = (element: unknown): element is HTMLInputElement => element instanceof HTMLInputElement && element.type === 'radio';

export let isRangeOrNumberInput = (element: unknown): element is HTMLInputElement =>
  element instanceof HTMLInputElement && ['range', 'number'].includes(element.type);

export let isUndoKeyForCells = (
  event: KeyWithModifiers,
  { find, viewOnlyBecause, isAddressBoxDrawn }: Pick<PageView, 'find' | 'viewOnlyBecause' | 'isAddressBoxDrawn'>,
) => isGoToCellKey(event, IS_APPLE_PLATFORM, find !== null) && viewOnlyBecause === null && isAddressBoxDrawn;
export const toDomRect = ({ left, top: rectTop, width, height }: PaneRect) =>
  new DOMRect(left, rectTop, width, height);
export const FILL_HANDLE_TOUCH_WINDOW_MS = 150;
export const FOCUS_COMING_BACK_WAIT_MS = 200;
export const INITIAL_FOCUS_SELECTOR = 'input[data-initial-focus],textarea[data-initial-focus],[data-initial-focus] [role=combobox]';
export const SHEET_FOOT_GAP = 8;
export const UNDO_OF_TURN_LIFT_PROPERTY = '--sheet-lift-of-undo-of-turn';
export const CELL_SCROLL_FOOT_ROOM = 88;
export const isPickerField = (target: EventTarget | null) => isAtEndOfSheetInput(target) || isPlacedViewAskInput(target);
export const CELL_ADDRESS_ID = 'cell-address';
export const FORMULA_FIELD_ID = 'formula-field';
export const FORMULAS_SHOWN_ID = 'formulas-shown';
export const KEY_TO_LIST_OF_KEYS_ID = 'key-to-list-of-keys';
export const HAS_FOCUS_BY_KEY_ATTRIBUTE = 'data-has-focus-by-key';
export const countsNothing = () => {};
export const noCommentButton = (): HTMLElement | null => null;
export const runAtOnce = (run: () => void) => (run(), () => {});
/** A part of the page that F6 and Shift+F6 step through. */
export type PagePart =
  | 'address'
  | 'functionsButton'
  | 'formulaBar'
  | 'viewTools'
  | 'connectedTableBar'
  | 'ownFilterBar'
  | 'pivotTableBar'
  | 'changesBar'
  | 'findBar'
  | 'cells'
  | 'guideCard'
  | 'guide'
  | 'offersAtSelection'
  | 'charts'
  | 'endOfSheet'
  | 'errorsNotice'
  | 'toasts'
  | 'undoOfTurn'
  | 'waysIn'
  | 'formatTools'
  | 'sheets'
  | 'sidePane';
/** The keys for cells that also act on the records of a connected table: those that move the selection, those that keep it where it is, and the one that opens the cell. */
export const KEY_ACTS_ON_RECORDS: ReadonlyMap<KeyAct['kind'], 'moves' | 'stays' | 'opens'> = new Map([
  ['move', 'moves'],
  ['extendSelection', 'moves'],
  ['jump', 'moves'],
  ['selectAll', 'stays'],
  ['selectTableOrAll', 'stays'],
  ['selectWhole', 'stays'],
  ['startEditing', 'stays'],
  ['clearCells', 'stays'],
  ['letGo', 'stays'],
  ['openCell', 'opens'],
]);
export const PAGE_PARTS_IN_F6_ORDER: readonly PagePart[] = [
  'address',
  'functionsButton',
  'formulaBar',
  'viewTools',
  'ownFilterBar',
  'connectedTableBar',
  'pivotTableBar',
  'changesBar',
  'findBar',
  'cells',
  'offersAtSelection',
  'charts',
  'endOfSheet',
  'errorsNotice',
  'toasts',
  'undoOfTurn',
  'waysIn',
  'guideCard',
  'guide',
  'formatTools',
  'sheets',
  'sidePane',
];
export const ARROW_KEY_STEPS: Readonly<Partial<Record<string, number>>> = {
  ArrowRight: 1,
  ArrowDown: 1,
  ArrowLeft: -1,
  ArrowUp: -1,
};
export const SHEET_SCROLLER_MARGIN = 28;
export const whereTypingGoes = ({ mode, isCaretWithCellsBeforeEntryEnds }: Pick<PageView, 'mode' | 'isCaretWithCellsBeforeEntryEnds'>): TypingTarget =>
  mode.kind === 'editing' && !isCaretWithCellsBeforeEntryEnds ? mode.typingIn : 'grid';
export const areCellsOffLimits = ({
  viewOnlyBecause,
  isSteppedOutOfCells,
  doesCommentModePickCells,
}: Pick<PageView, 'viewOnlyBecause' | 'isSteppedOutOfCells' | 'doesCommentModePickCells'>) =>
  viewOnlyBecause !== null || isSteppedOutOfCells || doesCommentModePickCells;
/** A layer of the page that holds keys back from the cells while it is open. */
export type HeldBackLayer = 'ofToolbar' | 'ofWaysIn' | 'ofZoom' | 'ofNamedViews' | 'ofFigures' | 'ofSheets' | 'ofNamedRanges';
/** A part of the tools that may open a menu of its own, and the layer that menu is. */
export interface ToolPartWithMenu {
  part: 'address' | 'functionsButton' | 'viewTools' | 'formatTools';
  ownMenu: HeldBackLayer | null;
}
export const TOOL_PARTS_WITH_MENUS: readonly ToolPartWithMenu[] = [
  {
    part: 'address',
    ownMenu: 'ofNamedRanges',
  },
  {
    part: 'functionsButton',
    ownMenu: null,
  },
  {
    part: 'viewTools',
    ownMenu: 'ofZoom',
  },
  {
    part: 'formatTools',
    ownMenu: 'ofToolbar',
  },
];
export const isEditingWithoutPointing = ({ mode, sheetPointedIn }: Pick<PageView, 'mode' | 'sheetPointedIn'>): boolean =>
  mode.kind === 'editing' && sheetPointedIn === null;
export const objectKeys = new WeakMap<object, number>();
lastObjectKey = 0;
export const FUNCTION_ICON_PROPS: { icon: IconName } = {
  icon: 'Function',
};
export const WARNING_TOAST_ICON_PROPS = {
  icon: <DangerWarningIcon size="md" />,
};
export const OFFSCREEN_SPOT = {
  left: -1e4,
  top: 0,
};
export const PLAIN_TEXT_FIELD_PROPS = {
  spellCheck: false,
  autoComplete: 'off',
  autoCapitalize: 'off',
  autoCorrect: 'off',
  enterKeyHint: 'done',
  'data-gramm': 'false',
  'data-gramm_editor': 'false',
  'data-enable-grammarly': 'false',
} satisfies FieldAttributes;
export const NO_OFFSET: GridPoint = {
  x: 0,
  y: 0,
};
export const NO_URLS_ON_WORDS: LinkExplainedView['urlsOnWords'] = [];
export const FORMULA_FIELD_MAX_ROWS = 6;
export const FORMULA_FIELD_MAX_ROWS_OPENED = 14;
export const OPEN_ENTRY_SELECTOR = '.sheet-expanded-entry, .sheet-cell-editor:not([data-is-waiting])';
export const PRIMARY_MODIFIER_NAME = IS_APPLE_PLATFORM ? 'command' : 'control';
export const SHEET_ROWS_ID = 'sheet-rows';
export const ACTIVE_DESCENDANT_PAUSE_MS = 1000;
export const cellEntryComboboxProps = (
  activeDescendantId: string | null,
): Pick<React.HTMLAttributes<HTMLElement>, 'role' | 'aria-expanded' | 'aria-haspopup' | 'aria-controls' | 'aria-activedescendant'> => ({
  role: 'combobox',
  'aria-expanded': true,
  'aria-haspopup': 'grid',
  'aria-controls': SHEET_ROWS_ID,
  'aria-activedescendant': activeDescendantId ?? undefined,
});
export const GRID_KEY_FIELD_PROPS = {
  inputMode: 'none',
  'data-holds-one-line': true,
  'data-1p-ignore': true,
  'data-lpignore': 'true',
  'data-bwignore': true,
  'data-form-type': 'other',
} satisfies FieldAttributes;

export let LINK_NOT_COPIED_NOTICE = {
  icon: <Icon name="WarningCircleFilled" size="md" className="text-fill-danger" />,
};
export const isAltShortcutKey = (keyEvent: KeyEventFields) =>
  (keyEvent.altKey && !keyEvent.ctrlKey && !IS_APPLE_PLATFORM && keyEvent.key !== '=' &&
    fontMarkOfShortcut(readKeyPress(keyEvent, IS_APPLE_PLATFORM)) === undefined) ||
  (keyEvent.metaKey && ['`', '~'].includes(latinKeyOf(keyEvent, true)));
export const normalizedKeyEvent = (keyEvent: KeyEventFields): KeyPress => readKeyPress(keyEvent, IS_APPLE_PLATFORM);
export const REDISPATCHED_KEYDOWNS = new WeakSet<KeyboardEvent>();
export const isVerticalArrowKey = ({ key }: Pick<KeyboardEvent, 'key'>): boolean => key === 'ArrowUp' || key === 'ArrowDown';
export const POINTER_TEXT_REACH_PX = 200;
export const SHIFT_SPACE_KEY: KeyPress = {
  key: ' ',
  isShiftHeld: true,
  isModifierHeld: false,
  isAltHeld: false,
  isRepeat: false,
};
export const isMacCtrlLetterWhileEditing = (keyEvent: KeyEventFields, mode: PageMode) =>
  IS_APPLE_PLATFORM && keyEvent.ctrlKey && !keyEvent.metaKey && mode.kind === 'editing' && /^[a-z]$/i.test(normalizedKeyEvent(keyEvent).key);
export const todayDate = () => isoDayOfDate(new Date());
export const RELOAD_BUTTON_BUSY_MS = 60000;
export const GRID_READER_DOM_MODE: ReaderScrollerForm = IS_IOS_BROWSER ? 'one' : IS_ANDROID_SHEET_BROWSER ? 'oneForEachWay' : 'off';
export const NO_REFRESH_OFFER: RefreshOffered = {
  now: () => false,
  onChanged: () => () => {},
};
export const isNeverInStaffTrials = () => false;
/** Where a choice was made, when it was not made on the cells. */
export interface ChoiceMadeIn {
  chosenIn?: ChosenIn;
}
export const CHOSEN_IN_MENU: ChoiceMadeIn = {
  chosenIn: 'menu',
};
export const NO_CHOSEN_IN: ChoiceMadeIn = {};
export const ADDED_CHART_SELECT_TRIES = 3;
export const isAgentNeverWorking = () => false;

export let drawingOfPlacedView = async (placementId: string): Promise<Blob | null> =>
  (await canDownloadFromHost(Reflect.get(window, 'agent')))
    ? readDateInputShown(document.getElementById(placedViewDrawingId(placementId)))
    : null;
export const GUIDE_EDGE_GAP = 20;
export const GUIDE_ROOM_ABOVE_OR_BELOW = 240;
export const GUIDE_CARD_HEIGHT = 286;
export const isSpaceText = (text: string) => text === ' ' || text === '　';
export const isKeptInWaitingBox = ({
  isInWaitingBox,
  isCaretWithCellsBeforeEntryEnds,
  isEntryOpen,
  text,
}: {
  isInWaitingBox: boolean;
  isCaretWithCellsBeforeEntryEnds: boolean;
  isEntryOpen: boolean;
  text: string;
}) => isInWaitingBox && (isCaretWithCellsBeforeEntryEnds || (!isEntryOpen && !isSpaceText(text)));
export { redispatchKeyToFocused } from './sheet-page-values.ts';
