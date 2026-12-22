import { isFormulaWrittenInWords } from '../fix-prompt.ts';
import { cellKeyOf } from '../error-tells.ts';
import { isFormulaText } from '../../chips/dropdown-pane-edits.ts';
import { MAX_FORMULA_FROM_WORDS_TEXT_LENGTH } from '../agent-prompt.ts';
import { activeAnchorCell } from '../../selection/model.ts';
import { formulaReadsAsWords, namesOfSheetsAndRanges } from '../word-tokens.ts';
import { keepsAgentsFormula, RESTED_FORMULA_OFFER } from '../../editor/commit-entry.ts';
import { refreshProposedFormula, cellOfFixNotice, withFixNoticeDown } from '../fix/ask.ts';
import { headedColumnsMatchingWord } from '../column-headings.ts';
import { highlightedReferences } from '../reference-pointing.ts';
import { findFormulaReferences } from '../references.ts';
import type { EditingMode, PageEffect, PageTransition } from '../../state/transitions.ts';
import type {
  AgentOfFormulaFromWords,
  FormulaFromWords,
  FormulaFromWordsStage,
  FormulaOffered,
  PageState,
  ReferenceInEntry,
} from '../../state/initial-state.ts';
import type { CellId, WorkbookReads } from '../../model/workbook.ts';
import type { CellArea } from '../../selection/model.ts';
import type { ReadsWithTextMeasurer } from '../../state/controller.ts';
export function rememberOwnWords({ mode }: PageState, { state, effects }: PageTransition, workbook: WorkbookReads): PageState {
  if (mode.kind !== 'editing' || !isEntryFreshForWords(mode) || mode.holdsWhatWasNotTyped === true) return state;
  for (const effect of effects) {
    if (effect.kind !== 'queueEdit' || effect.edit.kind !== 'enter') continue;
    let { sheetId, cell, entry } = effect.edit;
    if (entry.kind !== 'text' || !entry.text.startsWith(mode.text)) continue;
    if (!isFormulaWrittenInWords(workbook, entry.text)) continue;
    let ownWords = new Map<string, string>(state.formulaFromWords.ownWords);
    ownWords.set(
      cellKeyOf({
        sheetId,
        rowId: cell.r,
        columnId: cell.c,
      }),
      entry.text,
    );
    return {
      ...state,
      formulaFromWords: {
        ...state.formulaFromWords,
        ownWords,
      },
    };
  }
  return state;
}
export function checkAgentWhenEntryStarts(step: PageTransition): PageTransition {
  const { mode, formulaFromWords } = step.state;
  let withAgent = (agent: AgentOfFormulaFromWords): PageState => ({
    ...step.state,
    formulaFromWords: {
      ...formulaFromWords,
      agent,
    },
  });
  if (mode.kind !== 'editing')
    return formulaFromWords.agent === 'unavailable'
      ? {
          ...step,
          state: withAgent('unchecked'),
        }
      : step;
  if (formulaFromWords.agent !== 'unchecked' || !isFormulaText(mode.text)) return step;
  return {
    state: withAgent('checking'),
    effects: [
      ...step.effects,
      {
        kind: 'checkAgentForFormulas',
      },
    ],
  };
}
export function checkAgentForFormulas(step: PageTransition): PageTransition {
  let { formulaFromWords } = step.state;
  if (formulaFromWords.agent !== 'unchecked') return step;
  return {
    state: {
      ...step.state,
      formulaFromWords: {
        ...formulaFromWords,
        agent: 'checking',
      },
    },
    effects: [
      ...step.effects,
      {
        kind: 'checkAgentForFormulas',
      },
    ],
  };
}
export function shouldOfferFormula(state: PageState, workbook: WorkbookReads): boolean {
  const { mode, formulaFromWords } = state;
  if (mode.kind !== 'editing' || formulaFromWords.isWavedOff || !canAskAgentForFormula(state)) return false;
  if (workbook.calculationTookTooLong) return false;
  if (mode.text.length > MAX_FORMULA_FROM_WORDS_TEXT_LENGTH) return false;
  if (isListOpenBelowEntry(state)) return false;
  if (workbook.dropdownOf(activeAnchorCell(state, workbook)) !== null) return false;
  if (workbook.connectedTableIn(state.sheetId) !== null) return false;
  return formulaReadsAsWords(mode.text, namesOfSheetsAndRanges(workbook), workbook.decimalSign);
}
export function updateFormulaOffer(
  before: PageState,
  step: PageTransition,
  workbook: ReadsWithTextMeasurer,
  isOfferShut: boolean,
): PageTransition {
  const { state, effects } = step,
    { mode, formulaFromWords } = state,
    { stage, isWavedOff } = formulaFromWords,
    effectsStoppingAsk = stage?.kind === 'asked' ? [...effects, ...STOP_ASKING_AGENT_EFFECTS] : effects;
  if (mode.kind !== 'editing' || isOfferShut)
    return stage === null && !isWavedOff
      ? step
      : {
          state: withFormulaFromWordsStage(state, null, {
            isWavedOff: !1,
          }),
          effects: effectsStoppingAsk,
        };
  if (stage?.kind === 'proposed' && keepsAgentsFormula(step))
    return {
      ...step,
      state: withFormulaFromWordsStage(state, null),
    };
  let isWorkbookUnchanged = state.workbookChangeCount === before.workbookChangeCount;
  if (
    mode === before.mode &&
    formulaFromWords === before.formulaFromWords &&
    isWorkbookUnchanged &&
    isListOpenBelowEntry(state) === isListOpenBelowEntry(before)
  )
    return step;
  const isStageForThisText =
    stage !== null &&
    stage.kind !== 'offered' &&
    mode.text === (stage.kind === 'proposed' ? stage.formula : stage.words);
  if (isStageForThisText && stage.kind === 'proposed' && !isWorkbookUnchanged)
    return {
      ...step,
      state: refreshProposedFormula(state, workbook, stage),
    };
  if (isStageForThisText) return step;
  if (stage?.kind === 'proposed')
    return {
      ...step,
      state: withFormulaFromWordsStage(state, null),
    };
  if (isWavedOff && mode.text.length <= 1)
    return {
      ...step,
      state: withFormulaFromWordsStage(state, null, {
        isWavedOff: !1,
      }),
    };
  let shouldOffer = shouldOfferFormula(state, workbook),
    isOfferStanding = stage?.kind === 'offered' && !(stage.hasCallFailed && mode !== before.mode);
  if (shouldOffer ? isOfferStanding : stage === null) return step;
  let offer = before.formulaFromWords.stage === null ? FRESH_FORMULA_OFFER : RESTED_FORMULA_OFFER;
  return {
    state: withFormulaFromWordsStage(state, shouldOffer ? offer : null),
    effects: effectsStoppingAsk,
  };
}
export function columnsNamedInWords(state: PageState, workbook: WorkbookReads, words: string): string[] {
  let activeCell = activeAnchorCell(state, workbook);
  let cellsNamed = [...words.matchAll(HEADING_WORD_PATTERN)].flatMap(({ 0: word, index }) => {
    let isWordFinished = index + word.length < words.length;
    return headedColumnsMatchingWord(word, activeCell, workbook)
      .filter(
        ({ heading }) =>
          (isWordFinished && word.length >= MIN_HEADING_WORD_LENGTH) ||
          heading.toLowerCase().match(HEADING_WORD_PATTERN)?.includes(word.toLowerCase()) === true,
      )
      .map(({ cells }) => cells);
  });
  return [...new Set(cellsNamed)];
}
export function withReferencesNamedInWords(before: PageState, state: PageState, workbook: WorkbookReads): PageState {
  let { mode, formulaFromWords, activeCell } = state;
  let stageKind = formulaFromWords.stage?.kind;
  if (mode.kind !== 'editing' || (stageKind !== 'offered' && stageKind !== 'asked')) {
    let typedReferences = state.referencesInEntry.filter(({ isNamedInWords }) => isNamedInWords !== true);
    return typedReferences.length === state.referencesInEntry.length
      ? state
      : {
          ...state,
          referencesInEntry: typedReferences,
        };
  }
  if (
    mode === before.mode &&
    stageKind === before.formulaFromWords.stage?.kind &&
    state.workbookChangeCount === before.workbookChangeCount
  )
    return state;
  let cellsNamed = columnsNamedInWords(state, workbook, mode.text.slice(1));
  if (cellsNamed.length === 0) return state;
  let typedReferenceCount = highlightedReferences(mode.text, activeCell.sheetId, workbook).length;
  let isQuoteOpen = findFormulaReferences(mode.text, workbook.decimalSign).quoted.some(({ isClosed }) => !isClosed);
  let textWithNames = `${mode.text}${isQuoteOpen ? '"' : ''} ${cellsNamed.join(' ')}`;
  let references = highlightedReferences(textWithNames, activeCell.sheetId, workbook);
  return {
    ...state,
    referencesInEntry: [
      ...references.slice(0, typedReferenceCount),
      ...references.slice(typedReferenceCount).map(({ sheetId, area, pieces, hue }): ReferenceInEntry =>
        pieces === undefined
          ? {
              sheetId,
              area,
              hue,
              isNamedInWords: true,
            }
          : {
              sheetId,
              area,
              pieces,
              hue,
              isNamedInWords: true,
            },
      ),
    ],
  };
}
export function stepFormulaFromWords(
  before: PageState,
  step: PageTransition,
  workbook: ReadsWithTextMeasurer,
  isOfferShut: boolean,
): PageTransition {
  let withOwnWords = {
    ...step,
    state: rememberOwnWords(before, step, workbook),
  };
  let checked = isOfferShut ? withOwnWords : checkAgentWhenEntryStarts(withOwnWords);
  let offerUpdated = updateFormulaOffer(before, checked, workbook, isOfferShut);
  let noticed = cellOfFixNotice(offerUpdated.state) === null ? withFixNoticeDown(offerUpdated.state) : offerUpdated.state;
  return {
    state: withReferencesNamedInWords(before, noticed, workbook),
    effects: offerUpdated.effects,
  };
}
export const withFormulaFromWordsStage = (
  state: PageState,
  stage: FormulaFromWordsStage | null,
  fields: Partial<FormulaFromWords> = {},
): PageState => ({
  ...state,
  formulaFromWords: {
    ...state.formulaFromWords,
    ...fields,
    stage,
  },
});
export const FRESH_FORMULA_OFFER: FormulaOffered = {
  kind: 'offered',
  highlighted: 'write',
  hasCallFailed: !1,
  isDrawn: !0,
};
export const STOP_ASKING_AGENT_EFFECTS: PageEffect[] = [
  {
    kind: 'stopAskingAgentForAFormula',
  },
];
export const isEntryFreshForWords = (mode: EditingMode): boolean =>
  mode.mayHoldTextOfOthers !== true &&
  mode.formulaOfAgent !== 'mayBeHeld' &&
  (mode.isTypedOverCell === true || mode.wasEmptied === true || mode.textAtStart === '') &&
  !mode.text.includes('!');
export const areOwnWordsOfCell = ({ formulaFromWords: { ownWords } }: PageState, cellId: CellId, text: string): boolean =>
  ownWords.get(cellKeyOf(cellId))?.toUpperCase() === text.toUpperCase();
export const isListOpenBelowEntry = (state: PageState): boolean =>
  state.menu !== null ||
  state.peopleList !== null ||
  state.timeList !== null ||
  state.dropdown !== null ||
  state.calendar !== null ||
  state.formulaHelp.list !== null;
export const canAskAgentForFormula = ({ mode, formulaFromWords }: PageState): boolean =>
  mode.kind === 'editing' && formulaFromWords.agent === 'available' && isEntryFreshForWords(mode);
export const HEADING_WORD_PATTERN = /\p{L}[\p{L}\p{N}]*/gu;
export const MIN_HEADING_WORD_LENGTH = 3;
