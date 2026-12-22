import { planWithByHand, columnsLeftOutByHand, byHandAfterNewPlan, linesWithByHand, changesByHand } from './by-hand.ts';
import { countFilledCellsToImport, makeUniqueSheetName, hasRoomForFilledCells } from '../model/workbook-room.ts';
import { isWorkbookOneUntouchedSheet } from './bring-in.ts';
import { planWithAnswers, isSameJson, mergeImportQuestions, chosenAnswersOf } from './column-readings.ts';
import { previewImportColumns, examplesOfQuestion } from './preview.ts';
import { isPromptDataTooLong, joinPrompts } from '../agent/prompt-text.ts';
import { withNoEffects } from '../state/transitions.ts';
import type { PageTransition } from '../state/transitions.ts';
import type { ImportFileProfile } from './file-profile.ts';
import { askAfterRefusedPlan, shortenPlanNames, planFromAnswer } from './agent-plan.ts';
import { IMPORT_PLAN_VERSION } from './file-awaited.ts';
import { NOTHING_STOOD, importPlanSoFar } from './import-review.ts';
import { MOST_PASTED_CELLS } from '../clipboard/other-programs.ts';
import { readHtmlTags } from '../clipboard/html-reading.ts';
import { programOfHtmlTag } from '../clipboard/css-looks.ts';
import { colorOptionsAutomatically, withoutOptionColors } from '../chips/dropdown-colors.ts';
import type { AgentOfImport, ImportByHand, ImportChangeStood, ImportColumnByHand, ImportNewSheet, ImportOfAFile, ImportPlan, ImportPlanSoFar, ImportStood, PageState } from '../state/initial-state.ts';
import type { NumberFormatReply } from '../format/custom-number-format.ts';
import type { ImportLineChoice } from './column-readings.ts';
import type { ImportReading } from '../state/event-reducer.ts';
import type { WorkbookReads } from '../model/workbook.ts';
/** What of an import the plan as the person sees it is worked out from. */
export type ImportPlanParts = Pick<ImportOfAFile, 'plan' | 'byHand' | 'table' | 'words' | 'answers'>;
/** An import before its preview is worked out: what refreshing the preview adds is still to come. */
export type ImportBeforePreview = Omit<ImportOfAFile, 'preview' | 'newSheet' | 'examples' | 'kinds'>;
/** What the agent is asked about an import, and how many times it has been asked so. */
export type ImportAsk = Pick<Extract<AgentOfImport, { kind: 'isAsked' }>, 'asked' | 'attempt' | 'wish' | 'isAskedAgain'>;
/** The profile of a file, and the locale it was worked out in. */
export interface ImportProfileTried {
  locale: string;
  tried: ImportFileProfile;
}
export function importPlanWithByHand({ plan, byHand, table, words }: ImportPlanParts) {
  return planWithByHand(plan, byHand, table, words.names);
}
export function importPlanEssentials(importOfAFile: ImportPlanParts) {
  let { sheetName, headerLine, linesLeftOut, columns } = importPlanAsShown(importOfAFile);
  return {
    sheetName,
    headerLine,
    linesLeftOut,
    columns,
  };
}
export function newSheetForImport(importOfAFile: ImportPlanParts, reads: WorkbookReads, filledCellCountBefore: number | null): ImportNewSheet {
  let plan = importPlanAsShown(importOfAFile);
  let filledCellCount = filledCellCountBefore ?? countFilledCellsToImport(importOfAFile.table, plan, columnsLeftOutByHand(importOfAFile.byHand));
  return {
    name: makeUniqueSheetName(plan.sheetName, reads),
    comesFirst: isWorkbookOneUntouchedSheet(reads, importOfAFile.words.stemOfNewSheetNames),
    filledCellCount,
    hasRoom: hasRoomForFilledCells(filledCellCount, reads),
  };
}
export function refreshImportPreview(importNow: ImportBeforePreview, reads: WorkbookReads, importBefore: ImportOfAFile | null): ImportOfAFile {
  let { table } = importNow;
  let previous =
    importBefore === null
      ? null
      : {
          plan: importPlanAsShown(importBefore),
          preview: importBefore.preview,
        };
  let planShown = importPlanWithByHand(importNow);
  let planAnswered = planWithAnswers(planShown, importNow.answers);
  let isSameLines =
    previous !== null &&
    previous.plan.headerLine === planAnswered.headerLine &&
    isSameJson(previous.plan.linesLeftOut, planAnswered.linesLeftOut);
  let isSameByHand = importBefore?.byHand === importNow.byHand;
  return {
    ...importNow,
    preview: previewImportColumns(table, planAnswered, reads, previous, dropdownOptionsForImport),
    newSheet: newSheetForImport(importNow, reads, null),
    examples:
      importBefore !== null && isSameLines && importBefore.plan === importNow.plan && isSameByHand
        ? importBefore.examples
        : importNow.plan.questions.map((question) => {
            let questionAsShown = planShown.questions.find(({ id }) => id === question.id);
            return examplesOfQuestion(table, planShown, questionAsShown ?? question, reads);
          }),
    kinds:
      importBefore !== null &&
      isSameLines &&
      importBefore.plan === importNow.plan &&
      importBefore.answers === importNow.answers &&
      isSameByHand
        ? importBefore.kinds
        : {},
  };
}
export function askAgentAboutImport(state: PageState, nextImport: ImportOfAFile, ask: ImportAsk): PageTransition {
  if (isPromptDataTooLong(ask.asked)) {
    let asking: AgentOfImport = {
      kind: 'hasFailed',
      wish: ask.wish,
    };
    return withNoEffects({
      ...state,
      importOfAFile: {
        ...nextImport,
        agent: asking,
        soFar: null,
      },
    });
  }
  let askCount = state.importAskCount + 1;
  return {
    state: {
      ...state,
      importAskCount: askCount,
      importOfAFile: {
        ...nextImport,
        agent: {
          kind: 'isAsked',
          askId: askCount,
          ...ask,
        },
        soFar: ask.wish === null ? (nextImport.soFar ?? startingImportSoFar(nextImport)) : null,
      },
    },
    effects: [
      {
        kind: 'askAgentAboutImport',
        askId: askCount,
        asked: ask.asked,
      },
    ],
  };
}
export function receiveImportAnswer(state: PageState, reads: WorkbookReads, askId: number, reply: NumberFormatReply): PageTransition {
  let importOfAFile = state.importOfAFile;
  if (importOfAFile === null || importOfAFile.agent.kind !== 'isAsked' || importOfAFile.agent.askId !== askId)
    return withNoEffects(state);
  const { asked, attempt, wish, isAskedAgain } = importOfAFile.agent;
  let withAgent = (agent: AgentOfImport) =>
    withNoEffects({
      ...state,
      importOfAFile: {
        ...importOfAFile,
        agent: agent,
        soFar: null,
      },
    });
  if (reply.kind === 'notToBeHad')
    return withAgent({
      kind: 'isNotToBeHad',
      leftUndone: wish === null ? (isAskedAgain ? 'firstPlan' : null) : 'wish',
      why: 'noAgent',
    });
  let failed: AgentOfImport = {
    kind: 'hasFailed',
    wish,
  };
  if (reply.kind !== 'answered') return withAgent(failed);
  let shownBefore = importPlanAsShown(importOfAFile);
  let plansBefore = [...importOfAFile.plansOfAgent, shownBefore].flatMap((planBefore) => [
    planBefore,
    shortenPlanNames(planBefore),
  ]);
  let byHandUnder = (newPlan: ImportPlan) =>
    wish === null ? importOfAFile.byHand : byHandAfterNewPlan(importOfAFile.byHand, plansBefore, newPlan);
  let checked = planFromAnswer(reply.answer, importOfAFile.table, reads, {
    mostOptionsInADropdown: reads.limits.mostOptionsInADropdown,
    names: importOfAFile.words.names,
    followsAWish: wish !== null,
    linesLeftOutBefore: importPlanWithByHand(importOfAFile).linesLeftOut,
    shownBefore,
    linesToComeIn: (lines: ImportLineChoice) =>
      linesWithByHand(
        lines,
        byHandUnder({
          ...importOfAFile.plan,
          ...lines,
        }),
        importOfAFile.table,
      ),
  });
  if (checked.kind === 'refused') {
    if (attempt >= IMPORT_PLAN_VERSION) return withAgent(failed);
    return askAgentAboutImport(state, importOfAFile, {
      asked: joinPrompts(asked, askAfterRefusedPlan(reply.answer, checked.problems)),
      attempt: attempt + 1,
      wish,
      isAskedAgain,
    });
  }
  if (checked.kind === 'noChange')
    return withAgent(
      wish === null
        ? failed
        : {
            kind: 'hasChangedNothing',
            wish,
            why: checked.why,
            ...NOTHING_STOOD,
          },
    );
  let planShown = importPlanWithByHand(importOfAFile);
  let planAnswered = importPlanWithByHand({
    ...importOfAFile,
    plan: checked.plan,
    byHand: byHandUnder(checked.plan),
  });
  let isSameLines =
    planShown.headerLine === planAnswered.headerLine && isSameJson(planShown.linesLeftOut, planAnswered.linesLeftOut);
  let soFar = importPlanSoFar(importOfAFile);
  let keepsSummarySoFar =
    (wish === null || (checked.plan.summary ?? null) === null) &&
    soFar.summary !== null &&
    soFar.isSummaryWhole &&
    soFar.isTableFound &&
    soFar.plan.headerLine === planAnswered.headerLine &&
    isSameJson(soFar.plan.linesLeftOut, planAnswered.linesLeftOut);
  let answeredImport: ImportOfAFile = {
    ...importOfAFile,
    ...mergeImportQuestions(
      keepsSummarySoFar
        ? {
            ...checked.plan,
            summary: soFar.summary,
          }
        : checked.plan,
      chosenAnswersOf(planShown, importOfAFile.answers),
      wish !== null && isSameLines
        ? planShown.questions.filter(({ id: questionId }) => importOfAFile.answers[questionId] === undefined)
        : [],
    ),
    byHand: byHandUnder(checked.plan),
  };
  const readingsHeld =
    wish !== null &&
    !answeredImport.isAnAnswerInDoubt &&
    isSameJson(importPlanEssentials(answeredImport), importPlanEssentials(importOfAFile)) &&
    isSameJson(openQuestionsOfImport(answeredImport), openQuestionsOfImport(importOfAFile));
  let stood: ImportChangeStood[] =
    wish === null || answeredImport.isAnAnswerInDoubt
      ? []
      : changesByHand(checked.plan, answeredImport.byHand, shortenPlanNames(shownBefore)).filter(
          (change) =>
            change.kind !== 'line' ||
            answeredImport.byHand.lines[change.line] !== true ||
            planShown.linesLeftOut.includes(change.line),
        );
  let stoodByHand: ImportStood = {
    stood,
    namesOfStood: Object.fromEntries(
      stood.flatMap((change) =>
        change.kind === 'column' ? [[change.columnIndex, planAnswered.columns[change.columnIndex]?.name ?? '']] : [],
      ),
    ),
    isStoodPointedAt: stood.length > 0,
  };
  if (readingsHeld)
    return withNoEffects({
      ...state,
      importOfAFile: {
        ...importOfAFile,
        isAnAnswerInDoubt: false,
        agent: {
          kind: 'hasChangedNothing',
          wish,
          why: null,
          ...stoodByHand,
        },
      },
    });
  let withPlanByAgent: ImportOfAFile = {
    ...answeredImport,
    isAnAnswerInDoubt: answeredImport.isAnAnswerInDoubt && wish !== null,
    isPlanByAgent: true,
    plansOfAgent: [...importOfAFile.plansOfAgent, checked.plan],
    readingsOfAgent: checked.plan.columns.map(({ reading }, index) =>
      wish !== null && isSameJson(reading, shownBefore.columns[index]?.reading)
        ? (importOfAFile.readingsOfAgent[index] ?? reading)
        : reading,
    ),
    plansHeardCount: importOfAFile.plansHeardCount + 1,
    agent: {
      kind: 'hasPlanned',
      ...stoodByHand,
    },
    soFar: null,
  };
  return withNoEffects({
    ...state,
    importOfAFile: refreshImportPreview(withPlanByAgent, reads, importOfAFile),
  });
}
export function isPasteBetterImported(html: string, text: string): boolean {
  let cellBreaks = 0;
  for (let _ of text.matchAll(/[\t\n]/g)) if ((cellBreaks += 1) > MOST_PASTED_CELLS) break;
  if (cellBreaks <= MOST_PASTED_CELLS) return !1;
  for (let tag of readHtmlTags(html.slice(0, IMPORT_PROMPT_HEADROOM)))
    if ('name' in tag && programOfHtmlTag(tag.name, tag.attributes) !== null) return !0;
  return !1;
}
export const importPlanAsShown = (importOfAFile: ImportPlanParts) =>
  planWithAnswers(importPlanWithByHand(importOfAFile), importOfAFile.answers);
export const openQuestionsOfImport = (importOfAFile: ImportPlanParts) =>
  importPlanWithByHand(importOfAFile).questions.flatMap(({ id, ask, options }) =>
    importOfAFile.answers[id] === void 0
      ? [
          {
            ask,
            options,
          },
        ]
      : [],
  );
export const byHandNamesOnly = (byHand: ImportByHand): ImportByHand => ({
  ...byHand,
  lines: {},
  columns: Object.fromEntries(
    Object.entries(byHand.columns).flatMap(
      ([columnIndex, { name }]): [string, ImportColumnByHand][] =>
        name === void 0
          ? []
          : [
              [
                columnIndex,
                {
                  name,
                },
              ],
            ],
    ),
  ),
});
export const withByHandNamesOnly = (importOfAFile: ImportOfAFile): ImportOfAFile => ({
  ...importOfAFile,
  byHand: byHandNamesOnly(importOfAFile.byHand),
});
export const importPlanOf = (importOfAFile: ImportPlanParts) => importPlanAsShown(importOfAFile);
export const dropdownOptionsForImport = ({ isColored }: Extract<ImportReading, { kind: 'dropdown' }>, labels: string[]) => {
  let options = labels.map(
    (label) => ({
      label,
    }),
  );
  return isColored ? colorOptionsAutomatically(options) : withoutOptionColors(options);
};
export const startingImportSoFar = (importOfAFile: ImportOfAFile): ImportPlanSoFar => ({
  plan: importPlanAsShown(importOfAFile),
  preview: importOfAFile.preview,
  isTableFound: false,
  columnsReadCount: 0,
  summary: null,
  isSummaryWhole: false,
});
/** The profile last worked out for a file, by the file's lines. */
export const importProfileCache = new WeakMap<string[][], ImportProfileTried>();
export const IMPORT_PROMPT_HEADROOM = 4096;
