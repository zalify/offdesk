import { withFormulaFromWordsStage, STOP_ASKING_AGENT_EFFECTS } from './offer.ts';
import { withEntryFormulaText, askAgentForFormula } from './ask-agent.ts';
import { withNoEffects } from '../../state/transitions.ts';
import type { PageTransition } from '../../state/transitions.ts';
import { commitEntryInPlaceIfEditing } from '../../editor/commit-entry.ts';
import type { WorkbookReads } from '../../model/workbook.ts';
import type { FormulaFromWords, FormulaOfferRow, FormulaProposed, FormulaWithResult, PageState } from '../../state/initial-state.ts';
import type { ReadsWithTextMeasurer } from '../../state/controller.ts';
import type { KeyStep } from '../../keys/key-acts.ts';
export function takeAgentAvailability(state: PageState, isAvailable: boolean): PageState {
  let { formulaFromWords } = state;
  if (formulaFromWords.agent !== 'checking') return state;
  const agentIfNot = state.mode.kind === 'editing' ? 'unavailable' : 'unchecked';
  return {
    ...state,
    formulaFromWords: {
      ...formulaFromWords,
      agent: isAvailable ? 'available' : agentIfNot,
      hasAgentBeenMissed: !isAvailable,
    },
  };
}
export function setOfferDrawn(state: PageState, isDrawn: boolean, hasRested = false): PageState {
  const { stage } = state.formulaFromWords;
  if (stage?.kind !== 'offered') return state;
  return stage.isDrawn === isDrawn && (!hasRested || stage.hasRested === true)
    ? state
    : withFormulaFromWordsStage(state, {
        ...stage,
        isDrawn,
        ...(hasRested && {
          hasRested,
        }),
      });
}
export function endProposalArrival(state: PageState): PageState {
  const { stage } = state.formulaFromWords;
  return stage?.kind === 'proposed' && stage.isArriving
    ? withFormulaFromWordsStage(state, {
        ...stage,
        isArriving: false,
      })
    : state;
}
export function pickProposedFix(state: PageState, workbook: ReadsWithTextMeasurer, formula: string): PageState | null {
  const { stage } = state.formulaFromWords;
  if (stage?.kind !== 'proposed') return null;
  let fix = stage.fixes?.find(({ formula: fixOffered }) => fixOffered === formula);
  if (fix === undefined) return null;
  let { formula: fixFormula, value } = fix;
  let picked: FormulaProposed = {
    ...stage,
    formula: fixFormula,
    value,
    isDiscardHighlighted: false,
    isArriving: false,
    lightsAtPart: {},
  };
  return fixFormula === stage.formula
    ? withFormulaFromWordsStage(state, picked)
    : withFormulaFromWordsStage(withEntryFormulaText(state, workbook, fixFormula, 'mayBeHeld'), picked);
}
export function moveOfferLight(state: PageState, workbook: ReadsWithTextMeasurer, step: KeyStep): PageState {
  let { stage } = state.formulaFromWords;
  if (stage?.kind === 'proposed' && stage.fixes !== undefined) {
    let rowCount = stage.fixes.length + 1;
    let lit = stage.isDiscardHighlighted
      ? stage.fixes.length
      : stage.fixes.findIndex(({ formula }) => formula === stage.formula);
    let next = stage.fixes[(lit + step + rowCount) % rowCount];
    return next === undefined
      ? withFormulaFromWordsStage(state, {
          ...stage,
          isDiscardHighlighted: true,
        })
      : (pickProposedFix(state, workbook, next.formula) ?? state);
  }
  if (stage?.kind === 'proposed')
    return withFormulaFromWordsStage(state, {
      ...stage,
      isDiscardHighlighted: !stage.isDiscardHighlighted,
    });
  if (stage?.kind !== 'offered') return state;
  return withFormulaFromWordsStage(state, {
    ...stage,
    highlighted: stage.highlighted === 'write' ? 'keepTyping' : 'write',
  });
}
export function chooseOfferRow(state: PageState, workbook: ReadsWithTextMeasurer, row: FormulaOfferRow | null): PageTransition {
  const { stage } = state.formulaFromWords;
  if (stage?.kind !== 'offered') return withNoEffects(state);
  switch (row ?? stage.highlighted) {
    case 'write':
      return askAgentForFormula(state, workbook);
    case 'keepTyping':
      return withNoEffects(waveFormulaOfferOff(state));
  }
}
export function goBackToWords(state: PageState, workbook: ReadsWithTextMeasurer): PageState {
  const { stage } = state.formulaFromWords;
  if (stage?.kind !== 'proposed') return state;
  return withFormulaFromWordsStage(withEntryFormulaText(state, workbook, stage.words, 'wasHeld'), null);
}
export function formulaFromWordsPopup({ formulaFromWords: { stage } }: Pick<PageState, 'formulaFromWords'>) {
  switch (stage?.kind) {
    case 'offered':
      return stage.isDrawn ? 'formulaOffer' : null;
    case 'asked':
      return 'formulaAsked';
    case 'proposed':
      if (stage.isDiscardHighlighted) return 'formulaToDiscard';
      return 'formulaProposed';
    case 'cameToNothing':
      return 'formulaNote';
    case void 0:
      return null;
  }
}
export const stopAskingForFormula = (state: PageState): PageTransition =>
  state.formulaFromWords.stage?.kind === 'asked'
    ? {
        state: withFormulaFromWordsStage(state, null),
        effects: STOP_ASKING_AGENT_EFFECTS,
      }
    : withNoEffects(state);
export const waveFormulaOfferOff = (state: PageState): PageState =>
  state.formulaFromWords.stage?.kind === 'offered' || state.formulaFromWords.stage?.kind === 'cameToNothing'
    ? withFormulaFromWordsStage(state, null, {
        isWavedOff: true,
      })
    : state;
export const proposedFixesOf = ({ stage }: Pick<FormulaFromWords, 'stage'>): FormulaWithResult[] => (stage?.kind === 'proposed' ? (stage.fixes ?? []) : []);
export const isFormulaAskedOrProposed = ({ formulaFromWords: { stage } }: Pick<PageState, 'formulaFromWords'>): boolean =>
  stage?.kind === 'asked' || stage?.kind === 'proposed';
