import type {
  Edit,
  EditOfAnother,
  EngineRecordedEdit,
  IdRun,
  ReadXlsxFileRequest,
  Refused,
  SheetId,
  StreamedEdit,
  TableOfASheet,
  XlsxFileAnswer,
} from '@openartifactsai/sheets-core';
import { rememberLatestCausesOfError } from './cause-of-error-cache.ts';
import { createLocaleReaders, applyCoreReadout } from './core-reads.ts';
import {
  checkedEngineAnswer,
  createWorkbookAccessor,
  isQuestionAskedInTurns,
  type CellId,
  type SheetRead,
  type WorkbookRead,
  type WorkbookReads,
  type WorkbookServices,
} from '../model/workbook.ts';
import {
  callSyncListeners,
  syncListenerAdder,
  type Availability,
  type CaughtUpByLoad,
  type EditOutcome,
  type EditsDropped,
  type OfSitting,
  type RefusalOfEveryEdit,
  type RestOfAct,
  type SyncedWorkbook,
  type SyncFault,
  type TakeBackOutcome,
  type UndoOrRedoOutcome,
} from '../store/workbook-sync.ts';
import { runEditOrRefuse, type WorkerLine } from './worker-line.ts';
import type { SheetsUtilities } from './wasm-bindings.ts';
import type { CopyAnswered, Happening, MessageToPage, QuestionAnswered, StoreQuestion } from './workbook-host.ts';
import type { CopyWritten } from './written-copy.ts';
import type { ErrorKind } from '../model/refusals.ts';
import type { SavingState, TableRead } from '../state/initial-state.ts';
import type { WorkbookStore } from '../store/workbook-node.ts';
import type { ClockReading, Person } from '../store/frames.ts';
import type { LoadOutcome, SaveOutcome, TableFileSlice } from '../store/requests.ts';

/** What changed the workbook: formulas worked out alone, an edit of the page's own, or something unasked. */
export type CauseOfWorkbookChange = 'formulasAlone' | 'ownEdit' | 'unasked';

/** The tables read of each sheet. */
export type TablesRead = Map<SheetId, TableRead>;

/** Where saving stands, as the page is told it. */
export interface WorkbookSavingState {
  saving: SavingState;
  hasUnsavedEdits: boolean;
  unsavedEditCount: number;
  refusalOfEveryEdit: RefusalOfEveryEdit | null;
}

/** The file asked for, as the workbook writes it. */
export type XlsxFileAsked = Omit<ReadXlsxFileRequest, 'kind'>;

/** A question to the engine that the workbook's reads pass on. */
export type EngineQuestion = Parameters<WorkbookServices['ask']>[0];

/** What a question of each kind carries, beside its kind; each kind is a service of the workbook's reads. */
export interface WorkbookQuestionFields {
  writtenCopy: { oneCorner: CellId; otherCorner: CellId; rowsOutOfView: IdRun[] };
  causeOfError: { cellId: CellId; cellNow: string };
}
export type QuestionKind = keyof WorkbookQuestionFields;
export type QuestionOf<K extends QuestionKind> = { kind: K } & WorkbookQuestionFields[K];
/** A question the page asks the workbook on the worker: a copy to write, the cause of an error, or one to the engine. */
export type WorkbookQuestion = { [K in QuestionKind]: QuestionOf<K> }[QuestionKind] | EngineQuestion;
/** A copy is written on the worker; the cause of an error is a service of the workbook's reads. */
export type AnswerOfQuestion<K extends QuestionKind> = K extends 'writtenCopy'
  ? CopyAnswered | null
  : K extends keyof WorkbookServices
    ? ReturnType<WorkbookServices[K]>
    : never;

/** What the store answered a question of the host. */
export type StoreAnswer =
  | { kind: 'save'; outcome: SaveOutcome }
  | { kind: 'loadOps'; loaded: LoadOutcome }
  | { kind: 'loadSliceOfTableFile'; slice: TableFileSlice }
  | { kind: 'askRevision'; revision: number | 'notSent' | null };

export interface OpenMessage {
  kind: 'open';
  revision: number;
  canWrite: boolean;
  timeZoneOfTheBrowser: string | null;
  timeTold: ClockReading | null;
  goesByTimeToldInAnyTimeZone: boolean;
}

/** What the page posts to the workbook's host. */
export type MessageToHost =
  | OpenMessage
  | { kind: 'queueEdit'; edit: Edit; restOfAct: RestOfAct }
  | { kind: 'undoOrRedo'; direction: 'undo' | 'redo'; ofSitting?: OfSitting }
  | { kind: 'queueEditsThatTakeBack'; builtOnRevision: number; edits: EngineRecordedEdit[] }
  | { kind: 'seeRowsInOwnOrder'; sheetId: SheetId; rows: readonly IdRun[] | null }
  | { kind: 'writeXlsxFile'; asked: XlsxFileAsked }
  | { kind: 'followTablesOf'; sheetIds: readonly SheetId[] }
  | { kind: 'readTablesOfEverySheet'; sheetIds: SheetId[] }
  | { kind: 'ask'; question: WorkbookQuestion }
  | { kind: 'storeAnswered'; questionNumber: number; answer: StoreAnswer }
  | { kind: 'editStreamed'; revision: number; applied: StreamedEdit }
  | { kind: 'storeRevisionReported'; revision: number }
  | { kind: 'timeTold'; time: ClockReading }
  | { kind: 'personTold'; person: Person }
  | { kind: 'availabilityStated'; availability: Availability }
  | { kind: 'workOutFormulasLeft' }
  | { kind: 'storeReconnected' }
  | { kind: 'storeClosed' }
  | { kind: 'tabVisibilityChanged'; isHidden: boolean };

/** What the workbook on the worker is given by the page. */
export interface WorkerWorkbookOptions {
  line: WorkerLine<MessageToHost, MessageToPage>;
  utilities: SheetsUtilities;
  store: WorkbookStore;
  revision: number;
  canWrite: boolean;
  timeZoneOfTheBrowser: string | null;
  timeTold: ClockReading | null;
  goesByTimeToldInAnyTimeZone?: boolean;
  reportFault(fault: SyncFault): void;
  noteCoreThrew?(what: ErrorKind): void;
  noteCalculationTookTooLong(): void;
  reportThrown(error: unknown): void;
  onWorkerEnded(onEnded: () => void): void;
}

/** The workbook the page works with, on the worker or on the page's own thread: its answers come to callbacks. */
export interface OpenedWorkbook {
  isOnAnotherThread: boolean;
  reads(): WorkbookReads;
  queueEdit(edit: Edit, answer: (outcome: EditOutcome) => void, restOfAct?: RestOfAct): void;
  undoOrRedo(direction: 'undo' | 'redo', answer: (outcome: UndoOrRedoOutcome) => void, ofSitting?: OfSitting): void;
  queueEditsThatTakeBack(builtOnRevision: number, edits: EngineRecordedEdit[], answer: (outcome: TakeBackOutcome) => void): void;
  seeRowsInOwnOrder(sheetId: SheetId, rows: readonly IdRun[] | null, answer: () => void): void;
  xlsxFile(asked: XlsxFileAsked, answer: (file: XlsxFileAnswer | 'threw' | null) => void): void;
  /** Keeps the tables of these sheets read as they change: the sheet in view, or the sheets an interactive reads. */
  followTablesOf(sheetIds: readonly SheetId[]): void;
  /** Reads the tables of every sheet once, then calls `then`. */
  readTablesOfEverySheet(then: () => void): void;
  tablesRead(): TablesRead;
  onTablesRead(listener: () => void): () => void;
  refusalOfEveryEdit(): RefusalOfEveryEdit | 'earlierVersionShown' | null;
  questionsMissedCount(): number;
  isAnswerAwaited(): boolean;
  onAnswersCame(listener: () => void): () => void;
  onCauseOfErrorCame(listener: (cellId: CellId | null) => void): () => void;
  /** Asks the worker to write a copy of the cells between two corners; `true` while it is yet to come. */
  askForCopy(oneCorner: CellId, otherCorner: CellId, rowsOutOfView: IdRun[]): boolean;
  /** The copy the worker wrote of the cells between two corners, once it came; `null` before, or when none was written. */
  copyWritten(oneCorner: CellId, otherCorner: CellId, rowsOutOfView: IdRun[]): CopyWritten | null;
  onCopyWritten(listener: () => void): () => void;
  onChanged(listener: (cause: CauseOfWorkbookChange) => void): () => void;
  saving(): SavingState;
  revisionHeld(): number | null;
  hasUnsavedEdits(): boolean;
  unsavedEditCount(): number;
  onSavingChanged(listener: () => void): () => void;
  areFormulasLeft(): boolean;
  onFormulasLeftChanged(listener: () => void): () => void;
  workOutFormulasLeft(): void;
  onEditsDropped(listener: (dropped: EditsDropped) => void): () => void;
  onEditsOfOthersMade(listener: (edits: EditOfAnother[], before: WorkbookReads | null, after: WorkbookReads) => void): () => void;
  onLoaded(listener: (caughtUp: CaughtUpByLoad | null) => void): () => void;
  editStreamed(revision: number, applied: StreamedEdit): void;
  storeRevisionReported(revision: number): void;
  timeTold(time: ClockReading): void;
  personTold(person: Person): void;
  availabilityStated(availability: Availability): void;
  storeReconnected(): void;
  storeClosed(): void;
  tabVisibilityChanged(isHidden: boolean): void;
}

export function createTablesReadKeeper() {
  let tablesRead: TablesRead = NO_TABLES_READ;
  let readFor = new Map<SheetId, { sheet: WeakRef<object>; json: string }>();
  return {
    afterReading(sheetAsItStands: (sheetId: SheetId) => SheetRead | null): TablesRead {
      let gone = [...tablesRead].filter(
        ([sheetId, { isLatest }]) => isLatest && readFor.get(sheetId)?.sheet.deref() !== sheetAsItStands(sheetId),
      );
      if (gone.length === 0) return tablesRead;
      let next = new Map(tablesRead);
      for (let [sheetId, { tables }] of gone)
        next.set(sheetId, {
          tables,
          isLatest: false,
        });
      tablesRead = next;
      return tablesRead;
    },
    afterTablesRead(sheetId: SheetId, tables: TableOfASheet[], sheetAsItStands: (sheetId: SheetId) => SheetRead | null): TablesRead {
      let [json, before] = [JSON.stringify(tables), tablesRead.get(sheetId)];
      let sameTables = readFor.get(sheetId)?.json === json ? before?.tables : undefined;
      readFor.set(sheetId, {
        sheet: new WeakRef<object>(sheetAsItStands(sheetId) ?? {}),
        json,
      });
      tablesRead = new Map(tablesRead).set(sheetId, {
        tables: sameTables ?? tables,
        isLatest: true,
      });
      return tablesRead;
    },
  };
}
export { runEditOrRefuse } from './worker-line.ts';
export function asSameThreadWorkbook(workbook: SyncedWorkbook): OpenedWorkbook {
  let isOwnEditRunning = false;
  let runOnThisThread = <Outcome>(run: () => Outcome, answer: (outcome: NoInfer<Outcome> | Refused<RefusalOfEveryEdit | 'savingStopped'>) => void) => {
    let thrown: unknown[] = [];
    isOwnEditRunning = true;
    let outcome = runEditOrRefuse(workbook, run, (error) => void thrown.push(error));
    isOwnEditRunning = false;
    answer(outcome);
    if (thrown.length > 0) throw thrown[0];
  };
  return {
    ...workbook,
    isOnAnotherThread: false,
    onChanged: (listener) =>
      workbook.onChanged(
        (isFormulasAlone) => listener(isFormulasAlone ? 'formulasAlone' : isOwnEditRunning ? 'ownEdit' : 'unasked'),
      ),
    queueEdit: (edit, answer, restOfAct) =>
      runOnThisThread(() => workbook.queueEdit(edit, restOfAct), answer),
    undoOrRedo: (direction, answer, ofSitting) => runOnThisThread(() => workbook.undoOrRedo(direction, ofSitting), answer),
    queueEditsThatTakeBack: (builtOnRevision, edits, answer) =>
      runOnThisThread(() => workbook.queueEditsThatTakeBack(builtOnRevision, edits), answer),
    seeRowsInOwnOrder: (sheetId, rows, answer) =>
      runOnThisThread(() => workbook.seeRowsInOwnOrder(sheetId, rows), answer),
    xlsxFile(asked, answer) {
      let file: XlsxFileAnswer | 'threw' | null = 'threw';
      try {
        file = workbook.xlsxFile(asked);
      } finally {
        answer(file);
      }
    },
    followTablesOf() {},
    readTablesOfEverySheet: (then) => then(),
    tablesRead: () => NO_TABLES_READ,
    onTablesRead: () => () => {},
    questionsMissedCount: () => 0,
    isAnswerAwaited: () => false,
    onAnswersCame: () => () => {},
    onCauseOfErrorCame: () => () => {},
    askForCopy: () => false,
    copyWritten: () => null,
    onCopyWritten: () => () => {},
  };
}
export function openWorkbookOnWorker(options: WorkerWorkbookOptions): Promise<OpenedWorkbook | null> {
  let { line, utilities } = options;
  let reading: WorkbookRead | null = null;
  let reads: WorkbookReads | null = null;
  let readsBefore: WorkbookReads | null = null;
  let savingState: WorkbookSavingState = {
    ...SAVING_STOPPED_STATE,
    saving: 'allSaved',
    refusalOfEveryEdit: null,
  };
  let revisionHeld: number | null = null;
  let hasEnded = false;
  let editAnswers: ((outcome: EditOutcome) => void)[] = [];
  let undoAnswers: ((outcome: UndoOrRedoOutcome) => void)[] = [];
  let takeBackAnswers: ((outcome: TakeBackOutcome) => void)[] = [];
  let hasEditsInFlight = () => editAnswers.length > 0 || undoAnswers.length > 0 || takeBackAnswers.length > 0;
  let ownRowOrderAnswers: (() => void)[] = [];
  let xlsxAnswers: ((file: XlsxFileAnswer | 'threw' | null) => void)[] = [];
  let tableAnswers: (() => void)[] = [];
  let answers = new Map<string, QuestionAnswered | undefined>();
  let keepAnswers = (isKept: (answer: QuestionAnswered) => boolean) => {
    let kept = [...answers].filter(([, answer]) => answer === undefined || isKept(answer));
    answers = new Map(kept);
  };
  let questionsAwaited = 0;
  let questionsMissed = 0;
  let cellsToCopyKey: string | null = null;
  let changeListeners = new Set<(cause: CauseOfWorkbookChange) => void>();
  let savingListeners = new Set<() => void>();
  let formulasLeftListeners = new Set<() => void>();
  let areFormulasLeft = false;
  let droppedListeners = new Set<(dropped: EditsDropped) => void>();
  let othersEditsListeners = new Set<(edits: EditOfAnother[], before: WorkbookReads | null, after: WorkbookReads) => void>();
  let loadedListeners = new Set<(caughtUp: CaughtUpByLoad | null) => void>();
  let tablesReadKeeper = createTablesReadKeeper();
  let tablesRead: TablesRead = NO_TABLES_READ;
  let sheetIdsFollowed: string | null = null;
  let areTablesReadChanged = false;
  let tablesReadListeners = new Set<() => void>();
  let answersListeners = new Set<() => void>();
  let cellsToCopyListeners = new Set<() => void>();
  let causeOfErrorListeners = new Set<(cellId: CellId | null) => void>();
  let send = (message: MessageToHost) => {
    if (!hasEnded) line.send(message);
  };
  let answerTo = (question: WorkbookQuestion): QuestionAnswered | null => {
    let key = questionKey(question);
    let answer = answers.get(key);
    if (answer !== undefined) return answer;
    if (hasEnded) return null;
    if (((questionsMissed += 1), !answers.has(key))) {
      answers.set(key, undefined);
      questionsAwaited += 1;
      send({
        kind: 'ask',
        question,
      });
    }
    return null;
  };
  let causeOfError = rememberLatestCausesOfError((cellId, cellNow) => {
    if (hasEnded) return 'neverToCome';
    let question: QuestionOf<'causeOfError'> = {
      kind: 'causeOfError',
      cellId,
      cellNow,
    };
    let key = questionKey(question);
    if (!answers.has(key)) {
      answers.set(key, undefined);
      send({
        kind: 'ask',
        question,
      });
    }
    let answer = answers.get(key);
    return answer?.about === 'causeOfError' && answer.answer?.isLatest === true ? answer.answer.said : 'yetToCome';
  });
  let localeUtilities = createLocaleReaders(utilities);
  let isStoreClosed = false;
  let guardStore = <T>(run: () => T): T => {
    try {
      return run();
    } catch (error: unknown) {
      throw (
        (isStoreClosed = true),
        send({
          kind: 'storeClosed',
        }),
        error
      );
    }
  };
  let guarded =
    <A extends unknown[], R>(read: (...args: A) => R) =>
    (...args: A): R | null =>
      isStoreClosed ? null : guardStore(() => read(...args));
  let readsFrom = (workbookRead: WorkbookRead) =>
    createWorkbookAccessor(workbookRead, {
      dayTypedInLocaleAs: guarded(localeUtilities.dayTypedInLocaleAs),
      shownInLocaleWithRoomForAll: guarded(localeUtilities.shownInLocaleWithRoomForAll),
      patternReadInLocale: guarded(localeUtilities.patternReadInLocale),
      formulaInLocale: guarded(localeUtilities.formulaInLocale),
      patternsOfLocale: guarded(localeUtilities.patternsOfLocale),
      fitOfColumnReadingsInLocale: guarded(localeUtilities.fitOfColumnReadingsInLocale),
      textsUnderAColumnReadingInLocale: guarded(localeUtilities.textsUnderAColumnReadingInLocale),
      labelsOfADropdownColumn: guarded(localeUtilities.labelsOfADropdownColumn),
      listLinesAsKept: guarded(localeUtilities.listLinesAsKept),
      timeZones: guarded(localeUtilities.timeZones),
      timeZoneNamed: guarded(localeUtilities.timeZoneNamed),
      locales: guarded(localeUtilities.locales),
      cellsToCopy: () => null,
      ask(question) {
        let answer = answerTo(question);
        return answer?.about === 'question' && answer.answer !== null ? checkedEngineAnswer(question, answer.answer) : null;
      },
      causeOfError,
    });
  async function answerStore(questionNumber: number, question: StoreQuestion): Promise<void> {
    let answer = await askStore(question);
    send({
      kind: 'storeAnswered',
      questionNumber,
      answer,
    });
  }
  async function askStore(question: StoreQuestion): Promise<StoreAnswer> {
    switch (question.kind) {
      case 'save':
        return {
          kind: 'save',
          outcome: await options.store.save(question.edit),
        };
      case 'loadOps':
        return {
          kind: 'loadOps',
          loaded: await options.store.loadOps(),
        };
      case 'loadSliceOfTableFile':
        return {
          kind: 'loadSliceOfTableFile',
          slice: await options.store.loadSliceOfTableFile(question.snapshotId, question.after),
        };
      case 'askRevision':
        return {
          kind: 'askRevision',
          revision: await options.store.askRevision(),
        };
    }
  }
  let resolveOpened: ((isOpen: boolean) => void) | null = null;
  let opened = new Promise<boolean>((resolve) => void (resolveOpened = resolve));
  function takeAnswer(answered: QuestionAnswered) {
    let key = questionKey(answered.question);
    let wasAwaited = answers.has(key) && answers.get(key) === undefined;
    if (answered.about === 'writtenCopy' && key !== cellsToCopyKey) return;
    if ((answers.set(key, answered), answered.about === 'causeOfError'))
      return callSyncListeners(causeOfErrorListeners, answered.question.cellId);
    if (answered.about === 'writtenCopy') return callSyncListeners(cellsToCopyListeners);
    if (!wasAwaited) return;
    if (((questionsAwaited -= 1), questionsAwaited > 0)) return;
    try {
      callSyncListeners(answersListeners);
    } finally {
      if (questionsAwaited === 0) keepAnswers((answer) => !isQuestionToKeep(answer));
    }
  }
  function answerEdit<Outcome>(answersAwaited: ((outcome: Outcome) => void)[], outcome: Outcome) {
    try {
      answersAwaited.shift()?.(outcome);
    } finally {
      if (!hasEnded && !hasEditsInFlight()) callSyncListeners(savingListeners);
    }
  }
  function takeHappening(happening: Happening) {
    switch (happening.kind) {
      case 'read': {
        let before = reading;
        reading = guardStore(() => applyCoreReadout(before, happening.reading, utilities));
        readsBefore = reads;
        reads = readsFrom(reading);
        tablesRead = tablesReadKeeper.afterReading(reads.sheetAsItStands);
        keepAnswers((answer) => questionsAwaited > 0 && isQuestionToKeep(answer));
        return;
      }
      case 'revisionHeldChanged':
        revisionHeld = happening.revision;
        return;
      case 'opened':
        savingState = happening;
        return resolveOpened?.(happening.isOpen);
      case 'changed':
        areTablesReadChanged = false;
        return callSyncListeners(changeListeners, happening.cause);
      case 'formulasLeftChanged':
        areFormulasLeft = happening.areLeft;
        keepAnswers((answer) => answer.about !== 'causeOfError');
        return callSyncListeners(formulasLeftListeners);
      case 'savingChanged':
        savingState = happening;
        return callSyncListeners(savingListeners);
      case 'editsDropped':
        return callSyncListeners(droppedListeners, happening.dropped);
      case 'editsOfOthersMade': {
        if (reads === null) return;
        let before = happening.before === null ? null : happening.before === 'asAfter' ? reads : readsBefore;
        return callSyncListeners(othersEditsListeners, happening.edits, before, reads);
      }
      case 'loaded': {
        let before = happening.caughtUp?.before === 'asAfter' ? reads : readsBefore;
        if (happening.caughtUp === null || before === null || reads === null) return callSyncListeners(loadedListeners, null);
        return callSyncListeners(loadedListeners, {
          ...happening.caughtUp,
          before,
          after: reads,
        });
      }
      case 'faultReported':
        return options.reportFault(happening.fault);
      case 'coreThrew':
        return options.noteCoreThrew?.(happening.what);
      case 'calculationTookTooLong':
        return options.noteCalculationTookTooLong();
      case 'editAnswered':
        return answerEdit(editAnswers, happening.outcome);
      case 'undoOrRedoAnswered':
        return answerEdit(undoAnswers, happening.outcome);
      case 'takeBackAnswered':
        return answerEdit(takeBackAnswers, happening.outcome);
      case 'ownRowOrderSeen':
        keepAnswers((answer) => !isQuestionToKeep(answer));
        return ownRowOrderAnswers.shift()?.();
      case 'xlsxFileWritten':
        return xlsxAnswers.shift()?.(happening.file);
      case 'tablesOfSheetRead': {
        if (reads === null) return;
        tablesRead = tablesReadKeeper.afterTablesRead(happening.sheetId, happening.tables, reads.sheetAsItStands);
        areTablesReadChanged = true;
        return;
      }
      case 'tablesOfEverySheetRead':
        return tableAnswers.shift()?.();
      case 'answered':
        return takeAnswer(happening);
      case 'storeAsked':
        return void answerStore(happening.questionNumber, happening.question);
      case 'coreAnswered':
        return;
      case 'threw':
        return options.reportThrown(Error(`in the workbook’s worker: ${happening.inWords}`));
    }
  }
  let takeHappenings = (happenings: Happening[]) => {
    for (let happening of happenings)
      try {
        takeHappening(happening);
      } catch (error: unknown) {
        options.reportThrown(error);
      }
    if (((readsBefore = null), !areTablesReadChanged)) return;
    areTablesReadChanged = false;
    try {
      callSyncListeners(tablesReadListeners);
    } catch (error: unknown) {
      options.reportThrown(error);
    }
  };
  line.onMessage(({ happened }) => takeHappenings(happened));
  options.onWorkerEnded(() => {
    if (hasEnded) return;
    hasEnded = true;
    let refused: Refused<'savingStopped'> = {
      kind: 'refused',
      refusal: 'savingStopped',
    };
    let wereAnswersAwaited = questionsAwaited > 0;
    answers = new Map<string, QuestionAnswered | undefined>();
    questionsAwaited = 0;
    let hasUnsavedEdits = savingState.hasUnsavedEdits || hasEditsInFlight();
    let stoppedState: WorkbookSavingState = options.canWrite
      ? SAVING_STOPPED_STATE
      : {
          ...SAVING_STOPPED_STATE,
          refusalOfEveryEdit: 'readOnly',
        };
    takeHappenings([
      {
        kind: 'revisionHeldChanged',
        revision: null,
      },
      {
        kind: 'opened',
        isOpen: false,
        ...stoppedState,
      },
      {
        kind: 'savingChanged',
        ...stoppedState,
        hasUnsavedEdits,
      },
      {
        kind: 'formulasLeftChanged',
        areLeft: false,
      },
      ...editAnswers.map(
        (): Happening => ({
          kind: 'editAnswered',
          outcome: refused,
        }),
      ),
      ...undoAnswers.map(
        (): Happening => ({
          kind: 'undoOrRedoAnswered',
          outcome: refused,
        }),
      ),
      ...takeBackAnswers.map(
        (): Happening => ({
          kind: 'takeBackAnswered',
          outcome: refused,
        }),
      ),
      ...ownRowOrderAnswers.map(
        (): Happening => ({
          kind: 'ownRowOrderSeen',
        }),
      ),
      ...xlsxAnswers.map(
        (): Happening => ({
          kind: 'xlsxFileWritten',
          file: 'threw',
        }),
      ),
      ...tableAnswers.map(
        (): Happening => ({
          kind: 'tablesOfEverySheetRead',
        }),
      ),
    ]);
    if (wereAnswersAwaited) callSyncListeners(answersListeners);
    callSyncListeners(cellsToCopyListeners);
    callSyncListeners(causeOfErrorListeners, null);
  });
  send({
    kind: 'open',
    revision: options.revision,
    canWrite: options.canWrite,
    timeZoneOfTheBrowser: options.timeZoneOfTheBrowser,
    timeTold: options.timeTold,
    goesByTimeToldInAnyTimeZone: options.goesByTimeToldInAnyTimeZone === true,
  });
  let readsNow = () => {
    if (reads === null) throw Error('the workbook’s worker said that it is open and read nothing');
    return reads;
  };
  return opened.then(
    (isOpen): OpenedWorkbook | null =>
      !isOpen
        ? null
        : {
            isOnAnotherThread: true,
            reads: readsNow,
            queueEdit(edit, answer, restOfAct = {}) {
              if (hasEnded)
                return answer({
                  kind: 'refused',
                  refusal: 'savingStopped',
                });
              editAnswers.push(answer);
              return send({
                kind: 'queueEdit',
                edit,
                restOfAct,
              });
            },
            undoOrRedo(direction, answer, ofSitting) {
              if (hasEnded)
                return answer({
                  kind: 'refused',
                  refusal: 'savingStopped',
                });
              undoAnswers.push(answer);
              return send({
                kind: 'undoOrRedo',
                direction,
                ...(ofSitting !== undefined && {
                  ofSitting,
                }),
              });
            },
            queueEditsThatTakeBack(builtOnRevision, edits, answer) {
              if (hasEnded)
                return answer({
                  kind: 'refused',
                  refusal: 'savingStopped',
                });
              takeBackAnswers.push(answer);
              return send({
                kind: 'queueEditsThatTakeBack',
                builtOnRevision,
                edits,
              });
            },
            seeRowsInOwnOrder(sheetId, rows, answer) {
              if (hasEnded) return answer();
              ownRowOrderAnswers.push(answer);
              return send({
                kind: 'seeRowsInOwnOrder',
                sheetId,
                rows,
              });
            },
            xlsxFile(asked, answer) {
              if (hasEnded) return answer(null);
              xlsxAnswers.push(answer);
              return send({
                kind: 'writeXlsxFile',
                asked,
              });
            },
            followTablesOf(sheetIds) {
              if (sheetIds.join() === sheetIdsFollowed) return;
              sheetIdsFollowed = sheetIds.join();
              send({ kind: 'followTablesOf', sheetIds });
            },
            readTablesOfEverySheet(then) {
              if (hasEnded) return then();
              tableAnswers.push(then);
              let sheetIds = readsNow()
                .listSheets()
                .map(({ sheetId }) => sheetId);
              return send({
                kind: 'readTablesOfEverySheet',
                sheetIds,
              });
            },
            tablesRead: () => tablesRead,
            onTablesRead: syncListenerAdder(tablesReadListeners),
            refusalOfEveryEdit: () => savingState.refusalOfEveryEdit,
            questionsMissedCount: () => questionsMissed,
            isAnswerAwaited: () => questionsAwaited > 0,
            onAnswersCame: syncListenerAdder(answersListeners),
            onCauseOfErrorCame: syncListenerAdder(causeOfErrorListeners),
            askForCopy(oneCorner, otherCorner, rowsOutOfView) {
              let question: QuestionOf<'writtenCopy'> = {
                kind: 'writtenCopy',
                oneCorner,
                otherCorner,
                rowsOutOfView,
              };
              let key = questionKey(question);
              if (hasEnded) return false;
              if (answers.has(key)) return answers.get(key) === undefined;
              if (cellsToCopyKey !== null) answers.delete(cellsToCopyKey);
              cellsToCopyKey = key;
              answers.set(key, undefined);
              send({
                kind: 'ask',
                question,
              });
              return true;
            },
            copyWritten(oneCorner, otherCorner, rowsOutOfView) {
              let answer = answers.get(
                questionKey({
                  kind: 'writtenCopy',
                  oneCorner,
                  otherCorner,
                  rowsOutOfView,
                }),
              );
              return answer?.about === 'writtenCopy' && answer.answer !== null ? copyAsAnswered(answer.answer) : null;
            },
            onCopyWritten: syncListenerAdder(cellsToCopyListeners),
            onChanged: syncListenerAdder(changeListeners),
            saving: () => savingState.saving,
            revisionHeld: () => revisionHeld,
            hasUnsavedEdits: () => savingState.hasUnsavedEdits || hasEditsInFlight(),
            unsavedEditCount: () => savingState.unsavedEditCount,
            onSavingChanged: syncListenerAdder(savingListeners),
            areFormulasLeft: () => areFormulasLeft,
            onFormulasLeftChanged: syncListenerAdder(formulasLeftListeners),
            workOutFormulasLeft: () =>
              send({
                kind: 'workOutFormulasLeft',
              }),
            onEditsDropped: syncListenerAdder(droppedListeners),
            onEditsOfOthersMade: syncListenerAdder(othersEditsListeners),
            onLoaded: syncListenerAdder(loadedListeners),
            editStreamed: (revision, applied) =>
              send({
                kind: 'editStreamed',
                revision,
                applied,
              }),
            storeRevisionReported: (revision) =>
              send({
                kind: 'storeRevisionReported',
                revision,
              }),
            timeTold: (time) =>
              void (
                time !== options.timeTold &&
                send({
                  kind: 'timeTold',
                  time,
                })
              ),
            personTold: (person) =>
              send({
                kind: 'personTold',
                person,
              }),
            availabilityStated: (availability) =>
              send({
                kind: 'availabilityStated',
                availability,
              }),
            storeReconnected: () =>
              send({
                kind: 'storeReconnected',
              }),
            storeClosed: () =>
              send({
                kind: 'storeClosed',
              }),
            tabVisibilityChanged: (isHidden) =>
              send({
                kind: 'tabVisibilityChanged',
                isHidden,
              }),
          },
  );
}
export const NO_TABLES_READ: TablesRead = new Map<SheetId, TableRead>();
export const SAVING_STOPPED_STATE: WorkbookSavingState = {
  saving: 'stopped',
  hasUnsavedEdits: false,
  unsavedEditCount: 0,
  refusalOfEveryEdit: 'savingStopped',
};
export const copyAsAnswered = ({ contents, values, textWithNumbersWhole, whatTheLookThrew }: CopyAnswered): CopyWritten => ({
  contents: {
    ...contents,
    valuesOfCopiedCells:
      values === null
        ? null
        : {
            copiedCellsAsAnswered: contents.copiedCellsAsText,
            values,
          },
    textWithNumbersWhole: textWithNumbersWhole ?? contents.text,
  },
  whatTheLookThrew,
});
export const questionKey = (question: WorkbookQuestion) => JSON.stringify(question);

/** An answer to an engine question asked in turns (of tables, filters and sorts), which a reading keeps. */
export const isQuestionToKeep = (answered: QuestionAnswered): boolean =>
  answered.about === 'question' && isQuestionAskedInTurns(answered.question);
