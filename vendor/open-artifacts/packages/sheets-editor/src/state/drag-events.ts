import type { PageEvent } from './event-reducer.ts';
import type { PageState } from './initial-state.ts';
import type { CellId, WorkbookReads } from '../model/workbook.ts';
import { isSameCell, activeAnchorCell } from '../selection/model.ts';
import { TEXT_PREFIX_QUOTE } from '../model/cell-text.ts';
/** What an event does to a drag under way: lets it go, is part of it, or is not heard while it lasts. */
export type EffectOnDrag = 'letsGo' | 'partOfIt' | 'notHeard';
/**
 * When an event takes its turn among the edits and answers still on their way: it waits for them, cannot wait,
 * overtakes them, comes as their answer, waits without turning the person away, or waits until all is known.
 */
export type TurnOfEvent = 'waits' | 'cannotWait' | 'overtakes' | 'asAnswer' | 'waitsAndStays' | 'onceAllIsKnown';
/** What an event leaves before it is reduced: nothing, the entry, the entry in the sheet on show, or the sheet's name being typed and the entry (finished or not). */
export type LeftFirst = 'nothing' | 'entry' | 'entryInSheetOnShow' | 'nameAndFinishedEntry' | 'nameAndEntry';
/** How an event takes its turn. */
export interface TurnRule {
  /** The person did it, rather than the page. */
  isPersonsAct: boolean;
  /** It turns the person away from what they had in hand, as the words left selected. */
  turnsAway: boolean;
  turn: TurnOfEvent;
  leavesFirst: LeftFirst;
  /** Should leaving first be refused, the event still goes on. */
  goesOnIfLeavingIsRefused?: boolean;
}
/** The turn rule of each kind of event, or how to find it from the event. */
type TurnRulesOfEvents = { [Kind in PageEvent['kind']]: TurnRule | ((event: Extract<PageEvent, { kind: Kind }>) => TurnRule) };
/** Words selected in a cell's entry as it was left, kept to be selected again. */
export interface WordsLeftSelected {
  cellId: CellId;
  text: string;
  start: number;
  end: number;
}

export function turnRuleOf<Kind extends PageEvent['kind']>(kind: Kind, event: Extract<PageEvent, { kind: Kind }>): TurnRule {
  let rule: TurnRule | ((event: Extract<PageEvent, { kind: Kind }>) => TurnRule) = TURN_RULES[kind];
  return typeof rule === 'function' ? rule(event) : rule;
}

export function isPersonsEventKind(kind: PageEvent['kind']): boolean {
  let rule = TURN_RULES_OF_EVENTS[kind];
  return typeof rule === 'function' || rule.isPersonsAct;
}

export function wordsSelectedOnFocusLost({ mode, activeCell }: Pick<PageState, 'mode' | 'activeCell'>, event: PageEvent): WordsLeftSelected | null {
  if (event.kind !== 'focusLost' || mode.kind !== 'editing') return null;
  let { start = 0, end = 0, text = '' } = event.caretInEntry ?? {};
  return start < end && end - start < text.length
    ? {
        cellId: activeCell,
        text,
        start,
        end,
      }
    : null;
}

export function withWordsLeftSelected(before: PageState, after: PageState, event: PageEvent, isPolishOn: boolean): PageState {
  let wordsSelected = (isPolishOn ? wordsSelectedOnFocusLost(before, event) : null) ?? after.wordsLeftSelected;
  if (wordsSelected === null) return after;
  let isEntryDone = after.mode.kind === 'navigating' && after.entriesUnanswered.length === 0,
    wordsKept =
      !turnRuleOfEvent(event).turnsAway &&
      isSameCell(after.activeCell, wordsSelected.cellId) &&
      !(before.mode.kind === 'navigating' && after.mode.kind === 'editing') &&
      (!isEntryDone || after.textToEditOfEntryCell === wordsSelected.text)
        ? wordsSelected
        : null;
  return wordsKept === after.wordsLeftSelected
    ? after
    : {
        ...after,
        wordsLeftSelected: wordsKept,
      };
}

export function wordsLeftSelectedInCell(state: PageState, reads: WorkbookReads): { start: number; end: number } | null {
  let words = state.wordsLeftSelected;
  if (words === null) return null;
  let cell = reads.cellOf(activeAnchorCell(state, reads));
  if (cell?.input.kind !== 'text' && cell?.input.kind !== 'richText') return null;
  let markLength = cell.textIsEditedAfterTheMark === !0 ? TEXT_PREFIX_QUOTE.length : 0;
  return words.end > markLength
    ? {
        start: Math.max(0, words.start - markLength),
        end: words.end - markLength,
      }
    : null;
}

export let PERSON_WAITS: TurnRule = {
  isPersonsAct: !0,
  turnsAway: !0,
  turn: 'waits',
  leavesFirst: 'nothing',
};

export let PERSON_WAITS_LEAVING_ENTRY: TurnRule = {
  ...PERSON_WAITS,
  leavesFirst: 'entry',
};

export let PERSON_WAITS_LEAVING_SHOWN_ENTRY: TurnRule = {
  ...PERSON_WAITS,
  leavesFirst: 'entryInSheetOnShow',
};

export let PERSON_WAITS_LEAVING_NAME: TurnRule = {
  ...PERSON_WAITS,
  leavesFirst: 'nameAndFinishedEntry',
};

export let PERSON_CANNOT_WAIT: TurnRule = {
  ...PERSON_WAITS,
  turn: 'cannotWait',
};

export let PERSON_STAYS: TurnRule = {
  ...PERSON_WAITS,
  turnsAway: !1,
};

export let PERSON_STAYS_LEAVING_ENTRY: TurnRule = {
  ...PERSON_STAYS,
  leavesFirst: 'entry',
};

export let PERSON_STAYS_LEAVING_NAME: TurnRule = {
  ...PERSON_STAYS,
  leavesFirst: 'nameAndEntry',
};

export let PERSON_STAYS_CANNOT_WAIT: TurnRule = {
  ...PERSON_STAYS,
  turn: 'cannotWait',
};

export let PERSON_OVERTAKES: TurnRule = {
  ...PERSON_STAYS,
  turn: 'overtakes',
};

export let PAGE_OVERTAKES: TurnRule = {
  ...PERSON_OVERTAKES,
  isPersonsAct: !1,
};

export let PAGE_WAITS: TurnRule = {
  ...PAGE_OVERTAKES,
  turn: 'waits',
};

export let PAGE_ANSWERS: TurnRule = {
  ...PAGE_OVERTAKES,
  turn: 'asAnswer',
};

export let TURN_RULES_OF_EVENTS: TurnRulesOfEvents = {
  keyPressed: PERSON_WAITS,
  pointerPressed: ({ onHandleOfTable }) => (onHandleOfTable === void 0 ? PERSON_WAITS : PERSON_WAITS_LEAVING_ENTRY),
  pointerDragged: PERSON_STAYS,
  pointerReleased: {
    ...PERSON_STAYS,
    turn: 'waitsAndStays',
  },
  pointerCanceled: {
    ...PERSON_WAITS,
    turn: 'waitsAndStays',
  },
  pointerPressedTwice: PERSON_WAITS,
  menuAsked: ({ at, inContextBar }) => (at !== null && inContextBar !== void 0 ? PERSON_WAITS_LEAVING_ENTRY : PERSON_WAITS),
  menuClosed: PERSON_STAYS,
  tableToSortAsked: {
    ...PERSON_STAYS,
    turn: 'onceAllIsKnown',
  },
  whomSortsAreForAsked: {
    ...PERSON_STAYS,
    turn: 'onceAllIsKnown',
  },
  figuresOfSelectionDue: PAGE_OVERTAKES,
  calendarClosed: PERSON_STAYS,
  dayChosen: PERSON_WAITS,
  timeChosen: PERSON_WAITS,
  dropdownListRowChosen: PERSON_WAITS,
  dropdownEditorActedIn: ({ act }) =>
    act.kind === 'type' || act.kind === 'typeCells' ? PERSON_STAYS_CANNOT_WAIT : PERSON_STAYS,
  placedViewActedOn: ({ act }) =>
    act.kind === 'select' || act.kind === 'leave'
      ? {
          ...PERSON_STAYS,
          turn: 'waitsAndStays',
        }
      : PERSON_WAITS,
  editOfChartAsked: {
    ...PERSON_STAYS,
    turn: 'waitsAndStays',
  },
  chartBeingMadeTold: {
    ...PERSON_STAYS,
    turn: 'waitsAndStays',
  },
  undoOfStepAsked: PERSON_WAITS_LEAVING_SHOWN_ENTRY,
  dropdownShut: PERSON_STAYS,
  sidePaneShut: ({ isGivenUp }) =>
    isGivenUp === !0
      ? {
          ...PERSON_STAYS,
          turn: 'cannotWait',
        }
      : PERSON_STAYS,
  waysInWaitedFor: PAGE_WAITS,
  waysInSentAway: PERSON_STAYS,
  waysInOutOfSightChanged: PERSON_OVERTAKES,
  sidePaneToggled: PERSON_STAYS,
  conditionalFormatsAsked: PERSON_STAYS,
  rulesSuggestedInMenu: {
    ...PERSON_STAYS,
    turn: 'onceAllIsKnown',
  },
  conditionalFormatsActedIn: ({ act }) =>
    act.kind === 'previewRested'
      ? {
          ...PERSON_STAYS,
          turn: 'asAnswer',
        }
      : act.kind === 'type'
        ? PERSON_STAYS_CANNOT_WAIT
        : PERSON_STAYS,
  sortPaneAsked: PERSON_STAYS_LEAVING_NAME,
  sortPaneActedIn: ({ act }) =>
    act.kind === 'typeCells' ? PERSON_STAYS_CANNOT_WAIT : act.kind === 'sort' ? PERSON_STAYS_LEAVING_ENTRY : PERSON_STAYS,
  namedRangesAsked: PERSON_STAYS_LEAVING_NAME,
  namedRangesPaneActedIn: ({ act }) =>
    act.kind === 'type' ? PERSON_STAYS_CANNOT_WAIT : act.kind === 'goTo' ? PERSON_STAYS_LEAVING_ENTRY : PERSON_STAYS,
  selectionNamed: PERSON_WAITS,
  defaultAndLimitsAsked: PERSON_STAYS_LEAVING_NAME,
  saveAsDefaultChosen: PERSON_STAYS_LEAVING_ENTRY,
  resetToDefaultChosen: PERSON_STAYS_LEAVING_ENTRY,
  changedCellsAsked: PERSON_STAYS_LEAVING_NAME,
  defaultAndLimitsChosen: PERSON_STAYS,
  changedCellsPaneActedIn: PERSON_STAYS_LEAVING_ENTRY,
  pivotTableAsked: PERSON_STAYS_LEAVING_NAME,
  pivotTableUpdateAsked: PERSON_STAYS_LEAVING_ENTRY,
  refreshAsked: {
    ...PERSON_STAYS,
    leavesFirst: 'entryInSheetOnShow',
  },
  refreshAskedByAgent: PAGE_OVERTAKES,
  refreshAskedByAgentIsDue: PAGE_OVERTAKES,
  callToConfirmAnswered: PERSON_STAYS,
  refreshAnswered: PERSON_OVERTAKES,
  refusalOfRefreshSentAway: {
    ...PERSON_STAYS_LEAVING_ENTRY,
    goesOnIfLeavingIsRefused: !0,
  },
  sourcePaneToggled: PERSON_STAYS_LEAVING_NAME,
  pivotTablePaneActedIn: ({ act }) =>
    act.kind === 'type' || act.kind === 'dropTyped' ? PERSON_STAYS_CANNOT_WAIT : PERSON_STAYS_LEAVING_ENTRY,
  agentRepliedAboutConditionalFormats: PAGE_ANSWERS,
  agentForConditionalFormatsChecked: PERSON_OVERTAKES,
  versionHistoryAsked: PERSON_STAYS_LEAVING_NAME,
  versionHistoryActedIn: PERSON_WAITS,
  versionsLookedAtAgain: PAGE_OVERTAKES,
  versionsRead: PERSON_OVERTAKES,
  versionHistoryCarriedOn: PERSON_STAYS,
  versionLookedAt: PERSON_OVERTAKES,
  nameOfVersionSet: PERSON_OVERTAKES,
  editsThatTakeBackRead: {
    ...PERSON_STAYS,
    turn: 'asAnswer',
  },
  cellHistoryAsked: PERSON_STAYS,
  cellHistoryScopeChosen: PERSON_OVERTAKES,
  cellHistoryAskedAgain: PERSON_OVERTAKES,
  cellHistoryLookedAtAgain: PAGE_OVERTAKES,
  cellHistoryShut: PERSON_OVERTAKES,
  cellHistoryRead: PERSON_OVERTAKES,
  formulasShownToggled: PERSON_STAYS,
  densityChosen: PERSON_STAYS,
  findOpened: PERSON_OVERTAKES,
  findBarLifted: PAGE_OVERTAKES,
  findTextChanged: PERSON_STAYS,
  findStepped: PERSON_WAITS_LEAVING_ENTRY,
  findLookedAgain: PAGE_OVERTAKES,
  findCountedOtherSheets: PAGE_OVERTAKES,
  findWentToOtherSheets: PERSON_WAITS_LEAVING_ENTRY,
  findClosed: PERSON_OVERTAKES,
  replaceShownChanged: PERSON_OVERTAKES,
  findOptionsChanged: PERSON_STAYS,
  replaceChosen: PERSON_WAITS_LEAVING_ENTRY,
  wheelTurned: PERSON_OVERTAKES,
  gridResized: PERSON_OVERTAKES,
  cellOfTableMeasured: PERSON_OVERTAKES,
  editTextChanged: PERSON_WAITS,
  addressPastedOverWords: PERSON_STAYS,
  entryLooksChanged: PERSON_OVERTAKES,
  boxOfLinePressedInEntry: PERSON_STAYS,
  boxOfLinePressedInCell: PERSON_STAYS,
  cellEntryTyped: PERSON_OVERTAKES,
  wordsOfferedShown: PERSON_OVERTAKES,
  wordsOfferedWithdrawn: PERSON_OVERTAKES,
  wordsOfferedPressed: PERSON_WAITS,
  focusLost: PERSON_STAYS,
  pageMayBeEnded: PERSON_STAYS,
  focusCameBack: PERSON_STAYS,
  entryOfPageBeforeFound: PERSON_STAYS,
  noticeDismissed: PERSON_STAYS,
  errorsAtOpeningPutAway: PERSON_STAYS,
  fixOfErrorsAtOpeningAsked: PERSON_STAYS,
  fixesOfErrorsAtOpeningAsked: PERSON_STAYS,
  fixesOfSelectedCellsAsked: PERSON_STAYS,
  undoOfferTaken: PERSON_WAITS_LEAVING_SHOWN_ENTRY,
  undoOrRedoChosen: PERSON_WAITS,
  undoOfferDismissed: PERSON_STAYS,
  undoOfTurnTaken: PERSON_WAITS,
  sheetChangeChosen: ({ chosenIn }) => (chosenIn === 'toolbar' ? PERSON_WAITS_LEAVING_ENTRY : PERSON_WAITS),
  freezeChosen: PERSON_WAITS,
  groupMarkPressed: PERSON_WAITS_LEAVING_SHOWN_ENTRY,
  groupLevelChosen: PERSON_WAITS_LEAVING_SHOWN_ENTRY,
  rowsPutOutOfViewByOwnFilters: PERSON_WAITS,
  ownFilterAsked: PERSON_WAITS_LEAVING_SHOWN_ENTRY,
  ownFilterByCellChosen: PERSON_WAITS_LEAVING_SHOWN_ENTRY,
  ownFilterLineRemoved: PERSON_WAITS,
  ownFiltersCleared: PERSON_WAITS,
  ownFiltersRefreshed: PERSON_WAITS,
  ownFiltersLookedAtAgain: PAGE_ANSWERS,
  ownFilterListAsked: PERSON_WAITS_LEAVING_SHOWN_ENTRY,
  columnOfConnectedTablePicked: PERSON_WAITS,
  cellOfConnectedTablePicked: PERSON_WAITS,
  formulaColumnAsked: PERSON_WAITS_LEAVING_SHOWN_ENTRY,
  columnToAddCame: PERSON_STAYS,
  columnToAddGivenUp: PERSON_STAYS,
  agentRepliedWithNameOfColumn: PAGE_ANSWERS,
  formulaColumnActedOn: PERSON_WAITS_LEAVING_SHOWN_ENTRY,
  columnOfConnectedTableSized: PERSON_WAITS,
  ownSortRemoved: PERSON_WAITS,
  ownSortSet: ({ by }) => (by.length > 0 ? PERSON_WAITS_LEAVING_SHOWN_ENTRY : PERSON_WAITS),
  ownSortMadeForEveryone: PERSON_WAITS_LEAVING_SHOWN_ENTRY,
  namedViewPicked: PERSON_WAITS_LEAVING_ENTRY,
  namedViewsChanged: PERSON_WAITS,
  ownRowOrderSeen: PERSON_STAYS,
  ownFilterListShut: PERSON_OVERTAKES,
  ownFilterListActedIn: ({ act }) => (act.kind === 'giveUp' ? PERSON_STAYS : PERSON_WAITS),
  ownFilterListSortChosen: PERSON_WAITS,
  ownFiltersBroughtBack: PERSON_STAYS,
  rowsAskedForActedOn: ({ act }) => (act.kind === 'giveUp' || act.kind === 'rest' ? PERSON_STAYS : PERSON_WAITS),
  agentRepliedWhichRowsAreAskedFor: PAGE_ANSWERS,
  viewerFound: PERSON_OVERTAKES,
  personTold: PERSON_OVERTAKES,
  protectionAsked: PERSON_WAITS_LEAVING_NAME,
  protectionChosen: PERSON_WAITS,
  mergeChangeChosenInToolbar: PERSON_WAITS_LEAVING_ENTRY,
  checkboxesSetInToolbar: PERSON_WAITS_LEAVING_ENTRY,
  cellFormatChosen: ({ choice }) => ('patternToType' in choice ? PERSON_WAITS_LEAVING_ENTRY : PERSON_WAITS),
  bordersChosen: PERSON_WAITS,
  borderPenChanged: PERSON_STAYS,
  gridlinesToggled: PERSON_WAITS,
  interactiveWrote: PERSON_WAITS,
  reversalInInteractiveAsked: PERSON_WAITS,
  interactiveShowedCell: PERSON_WAITS,
  interactiveShowedCellAtAct: PERSON_WAITS,
  changeInInteractiveResetChosen: PERSON_WAITS,
  interactiveSaveAsDefaultChosen: PERSON_WAITS,
  typedInListOfNumberFormats: PERSON_CANNOT_WAIT,
  customNumberFormatTyped: PERSON_CANNOT_WAIT,
  customNumberFormatEntered: PERSON_WAITS,
  customNumberFormatDropped: PERSON_WAITS,
  customNumberFormatEscaped: PERSON_WAITS,
  agentAskedForNumberFormat: PERSON_WAITS,
  agentRepliedWithANumberFormat: PAGE_ANSWERS,
  pickForWorkbookAsked: PERSON_WAITS_LEAVING_ENTRY,
  pickedForWorkbook: PERSON_WAITS,
  pickForWorkbookEntered: PERSON_WAITS,
  pickForWorkbookDropped: PERSON_WAITS,
  listOfKeysAsked: PERSON_OVERTAKES,
  listOfKeysShut: PERSON_OVERTAKES,
  agentRepliedAboutImport: PAGE_OVERTAKES,
  agentWroteOnAboutImport: PAGE_OVERTAKES,
  importQuestionAnswered: PERSON_WAITS,
  importChangedByHand: PERSON_WAITS,
  importKindsAskedFor: PERSON_WAITS,
  importWishSent: PERSON_WAITS,
  importPlanAskedAgain: PERSON_WAITS,
  importPlanAwaitedNoLonger: PERSON_WAITS,
  importAskedByHost: {
    ...PERSON_WAITS_LEAVING_NAME,
    isPersonsAct: !1,
  },
  importConfirmed: PERSON_WAITS,
  importDropped: PERSON_WAITS,
  importEscaped: PERSON_WAITS,
  importKept: PERSON_WAITS,
  peopleListRowChosen: PERSON_WAITS,
  personAsked: PERSON_WAITS,
  chipRemovedFromField: PERSON_WAITS,
  peopleListShut: PERSON_STAYS,
  cardAskedByRestingPointer: PERSON_OVERTAKES,
  cardOfOptionAsked: PERSON_OVERTAKES,
  cardRowChosen: PERSON_WAITS,
  newOptionNoLongerNamed: PERSON_WAITS,
  optionMovedInList: PERSON_WAITS,
  optionsNamedInList: PERSON_WAITS,
  cardShut: PERSON_OVERTAKES,
  timeListRowChosen: PERSON_WAITS,
  timeListRowPointedAt: PERSON_OVERTAKES,
  timeListShut: PERSON_STAYS,
  entryCaretMoved: PERSON_OVERTAKES,
  functionListRowChosen: PERSON_WAITS,
  functionListShut: PERSON_STAYS,
  formulaOfferRowChosen: PERSON_WAITS,
  formulaOfferShut: PERSON_STAYS,
  wordsOfFormulaAskedBack: PERSON_WAITS,
  formulaOfferDrawn: PERSON_OVERTAKES,
  formulaOfAgentArrived: PAGE_OVERTAKES,
  formulaOfAgentKept: PERSON_WAITS,
  formulaAskStopped: PERSON_WAITS,
  agentForFormulasChecked: PAGE_OVERTAKES,
  agentRepliedWithAFormula: PAGE_ANSWERS,
  agentRepliedWithAFix: PAGE_ANSWERS,
  allFunctionsAskedFor: PERSON_WAITS,
  peopleFound: PERSON_OVERTAKES,
  peopleFoundAhead: PERSON_OVERTAKES,
  offersUnderAtRead: PERSON_STAYS,
  peopleLookedUp: PERSON_OVERTAKES,
  tablesRead: PAGE_WAITS,
  formatAsTableChosen: PERSON_WAITS,
  selectionsOfOthersChanged: PAGE_OVERTAKES,
  columnWidthChosen: PERSON_WAITS,
  rowHeightChosen: PERSON_WAITS,
  cellsToSortChosen: PERSON_WAITS,
  figureChosen: ({ chosenIn }) => (chosenIn === 'toolbar' ? PERSON_WAITS_LEAVING_ENTRY : PERSON_WAITS),
  sheetChosen: ({ isByLink }) =>
    isByLink === !0
      ? {
          ...PERSON_WAITS,
          leavesFirst: 'nameAndEntry',
        }
      : PERSON_WAITS_LEAVING_NAME,
  cellsGoneTo: PERSON_WAITS,
  cellsLinkedTo: {
    ...PERSON_WAITS,
    isPersonsAct: !1,
  },
  sheetAddChosen: PERSON_WAITS_LEAVING_NAME,
  fileToImportRead: PERSON_WAITS_LEAVING_NAME,
  fileToImportNotRead: {
    ...PERSON_WAITS_LEAVING_NAME,
    goesOnIfLeavingIsRefused: !0,
  },
  sheetDuplicateChosen: PERSON_WAITS_LEAVING_NAME,
  chartNodesCopied: PERSON_STAYS,
  chartNodesLongInBeingCopied: PERSON_STAYS,
  xlsxFileSaved: PERSON_OVERTAKES,
  csvFileSaved: PERSON_OVERTAKES,
  xlsxFileDialogShut: {
    ...PERSON_WAITS,
    turn: 'overtakes',
  },
  sheetDeleteChosen: PERSON_WAITS_LEAVING_NAME,
  sheetHideChosen: PERSON_WAITS_LEAVING_NAME,
  sheetUnhideChosen: PERSON_WAITS_LEAVING_NAME,
  sheetRenameChosen: PERSON_WAITS_LEAVING_NAME,
  sheetMoveChosen: PERSON_WAITS_LEAVING_NAME,
  sheetLinkCopyChosen: PERSON_STAYS,
  sheetLinkCopyAnswered: PERSON_OVERTAKES,
  sheetNameTyped: PERSON_CANNOT_WAIT,
  sheetNameEntered: PERSON_WAITS,
  sheetNameLeft: PERSON_WAITS,
  sheetListOpened: PERSON_WAITS,
  caretPlacedInEntry: {
    ...PERSON_WAITS,
    turn: 'overtakes',
  },
  entryExpandedOrCollapsed: PERSON_WAITS,
  expandedEntryFinished: PERSON_WAITS,
  entryGivenBoxOfItsOwn: {
    ...PERSON_WAITS,
    turn: 'overtakes',
  },
  entryLeft: PERSON_WAITS,
  sheetListShut: PERSON_WAITS,
  sheetRenameDropped: PERSON_WAITS,
  copyChosen: PERSON_WAITS,
  cutChosen: PERSON_WAITS,
  copyRefused: {
    ...PERSON_WAITS,
    turn: 'waitsAndStays',
  },
  pasteChosen: PERSON_WAITS,
  chartPasteChosen: PERSON_WAITS,
  pasteThatWaitsAnswered: PERSON_WAITS,
  workbookChanged: PAGE_WAITS,
  formulasWorkedOut: PAGE_WAITS,
  textMeasuredAnew: PAGE_WAITS,
  askOwedToAgentGivenUp: PERSON_OVERTAKES,
  savingChanged: PAGE_WAITS,
  fixOfErrorsAsked: PERSON_STAYS,
  errorsOfferPutAway: PERSON_STAYS,
  fixesInPlaceAsked: PERSON_STAYS,
  fixesKept: PERSON_STAYS,
  fixesKeptAnswered: PERSON_STAYS,
  fixActedOn: PERSON_STAYS,
  fixKeptAnswered: PERSON_STAYS,
  fixPointedAt: PERSON_OVERTAKES,
  fixesEnded: PERSON_STAYS,
  calculationBegan: PERSON_STAYS,
  calculationEnded: PERSON_STAYS,
  formulasLeftChanged: PAGE_WAITS,
  causeOfErrorRead: PAGE_WAITS,
  workShownLongEnough: PAGE_OVERTAKES,
  agentActivityChanged: PAGE_OVERTAKES,
  changesByAgentChanged: PAGE_OVERTAKES,
  connectedTableAddedByAgent: PAGE_WAITS,
  viewTakenBack: PERSON_OVERTAKES,
  followAsked: PAGE_OVERTAKES,
  viewShownByAgentChanged: PAGE_OVERTAKES,
  contextBarMenuChanged: PERSON_OVERTAKES,
  contextBarLeftByKey: PERSON_STAYS,
  pointerRested: PERSON_OVERTAKES,
  linkCardLeftByPointer: PERSON_OVERTAKES,
  linkAddressCopied: PERSON_WAITS,
  otherThanCellsCopied: PERSON_WAITS,
  linkEditChosen: PERSON_WAITS,
  linkFormAsked: PERSON_WAITS,
  linkFormShut: PERSON_STAYS,
  linkGiven: PERSON_WAITS,
  linkRemoveChosen: PERSON_WAITS,
  fixOfErrorAsked: PERSON_WAITS,
  fixInPlaceAsked: PERSON_WAITS,
  chatAskedAfterNoFix: PERSON_WAITS,
  noticeOfNoFixPutAway: PERSON_WAITS,
  errorCardPutAway: {
    ...PERSON_WAITS,
    turn: 'overtakes',
  },
  linkCardAsked: PERSON_WAITS,
  caretAtEndChanged: PERSON_OVERTAKES,
  endOfSheetLeftByKey: PERSON_STAYS,
  linesAtEndAsked: PERSON_WAITS,
  fillKeyPressedOutsideCells: PERSON_OVERTAKES,
  steppedBackIntoCells: PERSON_OVERTAKES,
  tabGoesOnFromCells: PERSON_OVERTAKES,
  linkHeldByCommentMode: PERSON_STAYS,
  commentModeChanged: PAGE_OVERTAKES,
  commentsTold: PAGE_OVERTAKES,
  commentsPointedAt: PAGE_OVERTAKES,
  sheetsChangedByAgent: PAGE_OVERTAKES,
  changedSheetSeen: PAGE_OVERTAKES,
  commentChosen: PERSON_WAITS,
  commentMarkPressed: PERSON_WAITS,
  commentPicked: {
    ...PERSON_WAITS,
    isPersonsAct: !1,
  },
  commentModeLeftByPress: PERSON_WAITS,
  editAnswered: PERSON_STAYS,
  undoOrRedoAnswered: PERSON_STAYS,
  takeBackAnswered: PERSON_STAYS,
  editsDropped: PAGE_WAITS,
};

export let TURN_RULES = TURN_RULES_OF_EVENTS;

export let turnRuleOfEvent = (event: PageEvent): TurnRule => turnRuleOf(event.kind, event);
