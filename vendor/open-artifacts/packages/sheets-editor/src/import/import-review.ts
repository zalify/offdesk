import { withNoEffects } from '../state/transitions.ts';
import { partialPlanFromAnswer, askForImportPlan, askWithWish, planForAgent } from './agent-plan.ts';
import { importPlanWithByHand, dropdownOptionsForImport, refreshImportPreview, importPlanAsShown, newSheetForImport, askAgentAboutImport } from './import-flow.ts';
import { previewImportColumns } from './preview.ts';
import { columnsLeftOutByHand, withoutReadingsByHand, questionOptionOfReading, applyByHandChange } from './by-hand.ts';
import { withStopImportAskEffect, importRecordCount } from './bring-in.ts';
import { questionColumnIndexes, planWithAnswers, isSameJson, chosenAnswersOf } from './column-readings.ts';
import { readingKindsOfColumn } from './reading-kinds.ts';
import { joinPrompts } from '../agent/prompt-text.ts';
import type { WorkbookReads } from '../model/workbook.ts';
import type { AgentOfImport, ImportChangeStood, ImportOfAFile, ImportPlanSoFar, ImportQuestion, ImportQuestionExample, ImportStood, PageState } from '../state/initial-state.ts';
import type { PageTransition } from '../state/transitions.ts';
import type { ImportChangeByHand } from '../state/event-reducer.ts';
/** The plan as far as it is known: the agent's so far while it writes, else the plan shown. */
export interface ImportPlanAsFarAsKnown extends ImportPlanSoFar {
  isAwaited: boolean;
}
/** A line of the file left out of the import, as the settings list it. */
export interface ImportLineLeftOut {
  line: number;
  isLeftOut: boolean;
  canComeBack: boolean;
}
export interface ImportLinesLeftOut {
  lines: ImportLineLeftOut[];
  /** Lines left out that are not listed. */
  moreCount: number;
}
export function receivePartialImportAnswer(state: PageState, reads: WorkbookReads, askId: number, partialAnswer: unknown): PageTransition {
  const importOfAFile = state.importOfAFile;
  if (importOfAFile === null || importOfAFile.agent.kind !== 'isAsked' || importOfAFile.agent.askId !== askId) return withNoEffects(state);
  let soFar = importOfAFile.soFar;
  if (soFar === null || importOfAFile.agent.attempt > 1) return withNoEffects(state);
  let partialPlan = partialPlanFromAnswer(partialAnswer, importOfAFile.table, importOfAFile.plan, importOfAFile.words.names);
  let shownPlan = importPlanWithByHand({
    ...importOfAFile,
    plan: {
      ...partialPlan.plan,
      summary: partialPlan.summary,
    },
  });
  let planRead = {
    ...partialPlan,
    plan: shownPlan,
    summary: shownPlan.summary ?? null,
  };
  if (!(planRead.columnsReadCount > soFar.columnsReadCount || (planRead.isTableFound && !soFar.isTableFound))) {
    let { summary, isSummaryWhole } = planRead;
    return summary === soFar.summary && isSummaryWhole === soFar.isSummaryWhole
      ? withNoEffects(state)
      : withNoEffects({
          ...state,
          importOfAFile: {
            ...importOfAFile,
            soFar: {
              ...soFar,
              summary,
              isSummaryWhole,
            },
          },
        });
  }
  let preview = previewImportColumns(importOfAFile.table, planRead.plan, reads, soFar, dropdownOptionsForImport);
  return withNoEffects({
    ...state,
    importOfAFile: {
      ...importOfAFile,
      soFar: {
        ...planRead,
        preview,
      },
    },
  });
}
export function importLinesLeftOut(importOfAFile: ImportOfAFile): ImportLinesLeftOut {
  let { plan, preview } = importPlanSoFar(importOfAFile);
  let isBelowHeadings = (line: number) => line > (plan.headerLine ?? 0);
  let linesByHand = Object.keys(importOfAFile.byHand.lines).map(Number).filter(isBelowHeadings);
  let linesLeftOut = [...new Set([...linesByHand, ...preview.linesLeftOut])]
    .toSorted((line, otherLine) => line - otherLine)
    .map(
      (line): ImportLineLeftOut => ({
        line,
        isLeftOut: !isBelowHeadings(line) || plan.linesLeftOut.includes(line),
        canComeBack: isBelowHeadings(line),
      }),
    );
  let listedCount = linesLeftOut.filter(({ isLeftOut }) => isLeftOut).length;
  return {
    lines: linesLeftOut,
    moreCount: preview.lineLeftOutCount - listedCount,
  };
}
/** The columns whose reading depends on the option chosen for a question. */
export function columnsQuestionDecides({ options }: Pick<ImportQuestion, 'options'>): number[] {
  return [
    ...new Set(
      options.flatMap(({ readings }) => readings.map(({ columnIndex }) => columnIndex)),
    ),
  ].filter((columnIndex) => {
    let readingsOfColumn = options.map(
      ({ readings }) =>
        JSON.stringify(readings.find((reading) => reading.columnIndex === columnIndex)?.reading),
    );
    return new Set(readingsOfColumn).size > 1;
  });
}
export function openImportQuestionIds(importOfAFile: ImportOfAFile): string[] {
  let leftOutByHand = new Set(columnsLeftOutByHand(importOfAFile.byHand));
  return importPlanWithByHand(importOfAFile)
    .questions.filter(
      (question) =>
        importOfAFile.answers[question.id] === void 0 &&
        columnsQuestionDecides(question).some((columnIndex) => !leftOutByHand.has(columnIndex)),
    )
    .map(({ id }) => id);
}
export function stopAwaitingImportPlan(state: PageState): PageTransition {
  let importOfAFile = state.importOfAFile;
  if (importOfAFile === null) return withNoEffects(state);
  if (isImportPlanComing(importOfAFile)) {
    let stopped: ImportOfAFile = {
      ...importOfAFile,
      agent: {
        kind: 'wasStopped',
      },
      soFar: null,
    };
    return withStopImportAskEffect(
      state,
      withNoEffects({
        ...state,
        importOfAFile: stopped,
      }),
    );
  }
  if (importOfAFile.agent.kind !== 'isAsked') return withNoEffects(state);
  let agentFailed: AgentOfImport = {
    kind: 'hasFailed',
    wish: importOfAFile.agent.wish,
  };
  return withStopImportAskEffect(
    state,
    withNoEffects({
      ...state,
      importOfAFile: {
        ...importOfAFile,
        agent: agentFailed,
      },
    }),
  );
}
export function answerImportQuestion(state: PageState, reads: WorkbookReads, questionId: string, optionIndex: number): PageTransition {
  const importOfAFile = state.importOfAFile;
  if (importOfAFile === null) return withNoEffects(state);
  let question = importOfAFile.plan.questions.find(({ id }) => id === questionId);
  if (question?.options[optionIndex] === undefined) return withNoEffects(state);
  let areReadingsByHand = questionColumnIndexes(question).every(
    (columnIndex) => importOfAFile.byHand.columns[columnIndex]?.reading !== undefined,
  );
  if (importOfAFile.answers[questionId] === optionIndex && !areReadingsByHand) return withNoEffects(state);
  let answers = {
    ...importOfAFile.answers,
    [questionId]: optionIndex,
  };
  let byHand = areReadingsByHand ? withoutReadingsByHand(importOfAFile.byHand, questionColumnIndexes(question)) : importOfAFile.byHand;
  let questionsAnswered ={...withStoodNotPointedAt(importOfAFile),
    answers,
    byHand,
    isAnAnswerInDoubt: false,
  };
  return withNoEffects({
    ...state,
    importOfAFile: refreshImportPreview(questionsAnswered, reads, importOfAFile),
  });
}
export function changeImportByHand(state: PageState, reads: WorkbookReads, change: ImportChangeByHand): PageTransition {
  let importOfAFile = state.importOfAFile;
  if (importOfAFile === null || isImportPlanComing(importOfAFile) || importOfAFile.agent.kind === 'isAsked') return withNoEffects(state);
  let optionOfReading =
    change.kind === 'column' && change.reading !== undefined
      ? questionOptionOfReading(importOfAFile.plan.questions, change.columnIndex, change.reading)
      : null;
  if (optionOfReading !== null) return answerImportQuestion(state, reads, optionOfReading.questionId, optionOfReading.optionIndex);
  let byHand = applyByHandChange(importOfAFile.byHand, change);
  if (
    (change.kind === 'line' || change.kind === 'headings') &&
    importRecordCount({
      ...importOfAFile,
      byHand,
    }) === 0 &&
    importRecordCount(importOfAFile) > 0
  )
    return withNoEffects(state);
  let isAnAnswerInDoubt = importOfAFile.isAnAnswerInDoubt && !('reading' in change);
  let nextImport = refreshImportPreview(
    {
      ...withStoodNotPointedAt(importOfAFile),
      byHand,
      isAnAnswerInDoubt,
    },
    reads,
    importOfAFile,
  );
  return withNoEffects({
    ...state,
    importOfAFile: nextImport,
  });
}
export function loadImportColumnKinds(state: PageState, reads: WorkbookReads, columnIndex: number): PageTransition {
  let importOfAFile = state.importOfAFile;
  if (importOfAFile === null || importOfAFile.kinds[columnIndex] !== undefined) return withNoEffects(state);
  let mostOptions = reads.limits.mostOptionsInADropdown;
  let plan = importPlanAsShown(importOfAFile);
  let readingsPlanned = [plan, planWithAnswers(importOfAFile.plan, importOfAFile.answers)].flatMap(
    ({ columns }) => columns[columnIndex]?.reading ?? [],
  );
  let fromAgent = importOfAFile.isPlanByAgent ? importOfAFile.readingsOfAgent[columnIndex] : undefined;
  let agentsPick = (readingsPlanned[1]?.kind === fromAgent?.kind ? readingsPlanned[1] : fromAgent) ?? null;
  let readingKinds = readingKindsOfColumn(importOfAFile.table, plan, columnIndex, readingsPlanned, agentsPick, reads, mostOptions);
  let kinds = {
    ...importOfAFile.kinds,
    [columnIndex]: readingKinds,
  };
  return withNoEffects({
    ...state,
    importOfAFile: {
      ...importOfAFile,
      kinds,
    },
  });
}
export function refreshImportNewSheet(state: PageState, reads: WorkbookReads): PageState {
  let importOfAFile = state.importOfAFile;
  if (importOfAFile === null) return state;
  let newSheet = newSheetForImport(importOfAFile, reads, importOfAFile.newSheet.filledCellCount);
  return isSameJson(newSheet, importOfAFile.newSheet)
    ? state
    : {
        ...state,
        importOfAFile: {
          ...importOfAFile,
          newSheet,
        },
      };
}
export function sendImportWish(state: PageState, wish: string): PageTransition {
  let importOfAFile = state.importOfAFile;
  if (importOfAFile === null || wish.trim() === '') return withNoEffects(state);
  let mayAskAgent = importOfAFile.agent.kind !== 'isAsked' && importOfAFile.agent.kind !== 'isNotToBeHad';
  if (!importOfAFile.isPlanByAgent || !mayAskAgent) return withNoEffects(state);
  return askAgentAboutImport(state, importOfAFile, {
    asked: joinPrompts(
      askForImportPlan(importOfAFile.dataForAgent),
      askWithWish(
        planForAgent(importPlanWithByHand(importOfAFile), importOfAFile.answers),
        wish.trim(),
        describeImportChoicesForAgent(importOfAFile),
      ),
    ),
    attempt: 1,
    wish: wish.trim(),
    isAskedAgain: false,
  });
}
export function askImportPlanAgain(state: PageState): PageTransition {
  let importOfAFile = state.importOfAFile;
  let isAskableAgain = importOfAFile?.agent.kind === 'hasFailed' || importOfAFile?.agent.kind === 'wasStopped';
  if (importOfAFile === null || !isAskableAgain || importOfAFile.isPlanByAgent) return withNoEffects(state);
  let asked = askForImportPlan(importOfAFile.dataForAgent);
  return askAgentAboutImport(state, importOfAFile, {
    asked,
    attempt: 1,
    wish: null,
    isAskedAgain: true,
  });
}
export function importNotesKept(importOfAFile: ImportOfAFile): string[] {
  if (!importOfAFile.isPlanByAgent) return [];
  let notesSoFar = new Set(importPlanSoFar(importOfAFile).plan.notes);
  return importOfAFile.plan.notes.filter((note) => notesSoFar.has(note));
}
export const importPlanSoFar = (importOfAFile: ImportOfAFile): ImportPlanAsFarAsKnown =>
  importOfAFile.soFar === null
    ? {
        plan: importPlanAsShown(importOfAFile),
        preview: importOfAFile.preview,
        isTableFound: true,
        columnsReadCount: importOfAFile.plan.columns.length,
        summary: importOfAFile.isPlanByAgent ? (importPlanAsShown(importOfAFile).summary ?? null) : null,
        isSummaryWhole: true,
        isAwaited: false,
      }
    : {
        ...importOfAFile.soFar,
        isAwaited: true,
      };
export const NO_STOOD_CHANGES: ImportChangeStood[] = [];
export const NOTHING_STOOD: ImportStood = {
  stood: [],
  namesOfStood: {},
  isStoodPointedAt: false,
};
export const stoodByHandChanges = ({ agent }: Pick<ImportOfAFile, 'agent'>): ImportChangeStood[] =>
  (agent.kind === 'hasChangedNothing' || agent.kind === 'hasPlanned') && agent.isStoodPointedAt ? agent.stood : NO_STOOD_CHANGES;
export const withStoodNotPointedAt = (importOfAFile: ImportOfAFile): ImportOfAFile =>
  importOfAFile.agent.kind === 'hasChangedNothing' || importOfAFile.agent.kind === 'hasPlanned'
    ? {
        ...importOfAFile,
        agent: {
          ...importOfAFile.agent,
          isStoodPointedAt: false,
        },
      }
    : importOfAFile;
export const whyNoAgentForImport = ({ agent, isPlanByAgent }: Pick<ImportOfAFile, 'agent' | 'isPlanByAgent'>) =>
  !isPlanByAgent && agent.kind === 'isNotToBeHad' && agent.leftUndone === null ? agent.why : null;
export const wasQuestionAskedBefore = ({ plansOfAgent }: Pick<ImportOfAFile, 'plansOfAgent'>, { ask }: Pick<ImportQuestion, 'ask'>) =>
  plansOfAgent.some(({ questions }) => questions.some((question) => question.ask === ask));
export const openImportQuestionCount = (importOfAFile: ImportOfAFile) =>
  openImportQuestionIds(importOfAFile).length;
export const isImportPlanComing = ({ soFar }: Pick<ImportOfAFile, 'soFar'>) => soFar !== null;
export const describeImportChoicesForAgent = (importOfAFile: ImportOfAFile) =>chosenAnswersOf(importPlanWithByHand(importOfAFile), importOfAFile.answers).map(
      ({ question: { ask, options }, chosenIndex }) =>
        `To "${ask}" they answered "${options[chosenIndex]?.label ?? ''}".`,
    ).join(' ');
export const importQuestionExamples = (importOfAFile: ImportOfAFile, questionId: string): ImportQuestionExample[][] =>
  importOfAFile.examples[importOfAFile.plan.questions.findIndex(({ id }) => id === questionId)] ?? [];
