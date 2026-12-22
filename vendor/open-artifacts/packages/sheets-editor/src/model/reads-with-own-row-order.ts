import type { EngineAnswerOf, EngineQuestion, WorkbookServices } from './workbook.ts';
import { checkedEngineAnswer } from './workbook.ts';
import { conditionalFormatsAskInOrder, answerOfQuestionInOrder, type OwnRowOrderLookup } from '../tables/own-row-order.ts';

/** The reads with each answer about a sheet's tables put in the order its rows are stored in, and questions about rules asked in the order they are seen in. */
export function readsWithOwnRowOrder(services: WorkbookServices, ownRowOrderOf: OwnRowOrderLookup): WorkbookServices {
  return {
    ...services,
    ask<Question extends EngineQuestion>(question: Question): EngineAnswerOf<Question> | null {
      let answer = services.ask(conditionalFormatsAskInOrder(question, ownRowOrderOf));
      return answer === null ? null : checkedEngineAnswer(question, answerOfQuestionInOrder(question, answer, ownRowOrderOf));
    },
  };
}
