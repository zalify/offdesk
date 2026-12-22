import type { PageState } from '../state/initial-state.ts';
export function carryFormulaOfAgentDiscarded(previousState: Pick<PageState, 'lastDone'>, state: PageState): PageState {
  let { lastDone } = state;
  return previousState.lastDone?.what === 'formulaOfAgentDiscarded' && lastDone?.what === 'sheetShown'
    ? {
        ...state,
        lastDone: {
          ...lastDone,
          isFormulaOfAgentDiscarded: true,
        },
      }
    : state;
}

/** When the agent's formula was kept and the page then showed another sheet, the sheet shown tells of the formula too. */
export function carryFormulaEnteredIntoSheetShown(previousState: Pick<PageState, 'lastDone'>, state: PageState): PageState {
  let { lastDone: doneBefore } = previousState,
    { lastDone } = state;
  return doneBefore?.what === 'formulaOfAgentEntered' && lastDone?.what === 'sheetShown'
    ? {
        ...state,
        lastDone: {
          ...lastDone,
          formulaEntered: doneBefore,
        },
      }
    : carryFormulaOfAgentDiscarded(previousState, state);
}
export const dropFormulaOfAgentDiscarded = (state: PageState): PageState =>
  state.lastDone?.what === 'formulaOfAgentDiscarded'
    ? {
        ...state,
        lastDone: null,
      }
    : state;
