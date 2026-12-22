import type { AnswerHold, PageState } from '../state/initial-state.ts';
import type { HoldOfAgentsAnswer } from '../state/event-reducer.ts';
/** How an act at a held answer began: before the answer was seen, or not. */
export interface HowActBegan {
  hasBegunBeforeAnswerWasSeen?: true;
}
/** The answer that was seen, as the act count stood then. */
export interface AnswerSeen {
  answerId: number;
  actsHeld: number;
  sinceMs: number;
}
/** Where the page keeps one kind of hold. */
export interface AnswerHoldAccessor {
  get(state: PageState): AnswerHold | null;
  set(state: PageState, hold: AnswerHold): PageState;
}
/** The hold of each kind, or `null` where none is kept. */
export type HoldsOnAgentsAnswers = Record<HoldOfAgentsAnswer, AnswerHold | null>;
