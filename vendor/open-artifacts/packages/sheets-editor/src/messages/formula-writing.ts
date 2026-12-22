import { graphemesOf } from '../chips/people-list.ts';
import { translateMessage } from '../i18n/messages.ts';
import { likelyHasKeyboard } from '../kit/platform.ts';
import type { LinesAxisName } from '../grid/geometry.ts';

/** A formula and the value it comes to, as shown. */
export type FormulaAndValue = readonly [formula: string, shownValue: string];

/** Why the agent wrote no formula. */
export type FormulaNotWrittenWhy = 'noFormula' | 'makesAnAddress' | 'ranOutOfTime' | 'notAvailable' | 'sheetTooLarge';

export function truncateShownValue(text: string): string {
  let [shown, count] = ['', 0];
  for (let segment of graphemesOf(text)) {
    if (count === MAX_SHOWN_VALUE_GRAPHEMES) return `${shown}…`;
    shown += segment;
    count += 1;
  }
  return text;
}
export const formulaOptionsLabel = () =>
  translateMessage({
    defaultMessage: 'Formula options',
    id: '4AZxGSJGMS',
  });
export const writeThisFormulaLabel = () =>
  translateMessage({
    defaultMessage: 'Write this formula',
    id: 'iwEX6lped9',
  });
export const keepTypingLabel = () =>
  translateMessage({
    defaultMessage: 'Keep typing',
    id: 'dwWRQvktyy',
  });
export const escapeKeyHint = () =>
  translateMessage({
    defaultMessage: 'Esc',
    id: 'qf2cH+C0rv',
  });
export const writingFormulaWords = () =>
  translateMessage({
    defaultMessage: 'Writing a formula…',
    id: 'NaLy1Bxz9d',
  });
export const stopWritingFormulaLabel = () =>
  translateMessage({
    defaultMessage: 'Stop',
    id: 'EQV1kDGXjE',
  });
export const writingFormulaForWords = (words: string): string =>
  translateMessage(
    {
      defaultMessage: 'Writing a formula for “{words}”…',
      id: '0T3Og9F4nR',
    },
    {
      words,
    },
  );
export const keepFormulaLabel = () =>
  translateMessage({
    defaultMessage: 'Keep',
    id: 'XIImjuZhtC',
  });
export const discardFormulaLabel = () =>
  translateMessage({
    defaultMessage: 'Discard',
    id: '3qNOm7mVWg',
  });
export const MAX_SHOWN_VALUE_GRAPHEMES = 100;
export const formulaResultPreview = (value: string): string | null =>
  value === ''
    ? null
    : translateMessage(
        {
          defaultMessage: '= {shown}',
          id: 'kAAJ3Umys8',
        },
        {
          shown: truncateShownValue(value),
        },
      );
export const formulaNotWrittenWords = () =>
  translateMessage({
    defaultMessage: 'Couldn’t write a formula. Try again.',
    id: 'Kwp8TcMZyZ',
  });
export const formulaMakesAddressWords = () =>
  translateMessage({
    defaultMessage: 'Agent can’t write formulas that make web addresses. You can type the formula yourself.',
    id: 'vMv7I7F2kK',
  });
/** The agent is not to be had in this sheet. */
export const formulaRanOutOfTimeWords = () =>
  translateMessage({
    defaultMessage: 'Agent isn’t available in this Sheet. You can type the formula yourself.',
    id: 'tmy+W4NpPE',
  });
/** The sheet is too large for the agent to read. */
export const formulaNotReadWords = () =>
  translateMessage({
    defaultMessage: 'This sheet is too large for Agent to read. You can type the formula yourself.',
    id: 'A43oCof2fM',
  });
export const formulaNotWrittenReason = (failure: FormulaNotWrittenWhy): string =>
  ({
    noFormula: notTurnedIntoFormulaWords,
    makesAnAddress: formulaMakesAddressWords,
    ranOutOfTime: formulaReadingHint,
    notAvailable: formulaRanOutOfTimeWords,
    sheetTooLarge: formulaNotReadWords,
  })[failure]();
/** Without a keyboard, the hint names the rows of the list beside the field rather than keys. */
export const notAFormulaHint = function notAFormulaHint(hasKeyboard = likelyHasKeyboard()): string {
  if (!hasKeyboard)
    return translateMessage(
      {
        defaultMessage:
          'This isn’t a formula. In the list next to the text box, choose “{write}” to have Agent write one, or “{keepTyping}”.',
        id: 'SBvJgGitrb',
      },
      {
        write: writeThisFormulaLabel(),
        keepTyping: keepTypingLabel(),
      },
    );
  return translateMessage({
    defaultMessage: 'This isn’t a formula. Press Enter to have Agent write one, or Tab to keep typing.',
    id: '/GqwOJuhfW',
  });
};
/** The formulas took too long, so the agent's formula was not added. */
export const formulaReadingHint = () =>
  translateMessage({
    defaultMessage: 'Formulas took too long, so Agent’s formula wasn’t added. You can type the formula yourself.',
    id: 'i3BIwujuPX',
  });
export const notTurnedIntoFormulaWords = () =>
  translateMessage({
    defaultMessage: 'Couldn’t turn that into a formula. Try saying it another way.',
    id: 'slp+LQYT2d',
  });
export const formulaOfferGoneWords = () =>
  translateMessage({
    defaultMessage: 'The offer to write a formula is gone.',
    id: 'azRxl7z6fF',
  });
export const agentWritingFormulaWords = function agentWritingFormulaWords(hasKeyboard = likelyHasKeyboard()): string {
  if (!hasKeyboard)
    return translateMessage(
      {
        defaultMessage: 'Agent is writing a formula. To stop, choose “{stop}” in the list next to the text box.',
        id: 'gd7pW33G4h',
      },
      {
        stop: stopWritingFormulaLabel(),
      },
    );
  return translateMessage({
    defaultMessage: 'Agent is writing a formula. Press Escape to stop.',
    id: 'J4yZ1kZIYm',
  });
};
/** The fixes the agent wrote, told with the rows of the list beside the field to choose them by. */
export const fixesWrittenWords = (count: number, formula: string, value: string): string =>
  value === ''
    ? translateMessage(
        {
          defaultMessage:
            '{count, plural, one {Agent wrote # fix to choose from.} other {Agent wrote # fixes to choose from.}} The first is {formula}. In the list next to the text box, choose one to keep it, or choose “{discard}” to drop them all.',
          id: 'bSFmjE9xw0',
        },
        {
          count,
          formula,
          discard: discardFormulaLabel(),
        },
      )
    : translateMessage(
        {
          defaultMessage:
            '{count, plural, one {Agent wrote # fix to choose from.} other {Agent wrote # fixes to choose from.}} The first is {formula}. It comes to {value}. In the list next to the text box, choose one to keep it, or choose “{discard}” to drop them all.',
          id: 'fcBqhJbx45',
        },
        {
          count,
          formula,
          value: truncateShownValue(value),
          discard: discardFormulaLabel(),
        },
      );
export const agentWroteFormulaWords = function agentWroteFormulaWords(count: number, formula: string, value: string, hasKeyboard = likelyHasKeyboard()): string {
  if (!hasKeyboard) return fixesWrittenWords(count, formula, value);
  return value === ''
    ? translateMessage(
        {
          defaultMessage:
            '{count, plural, one {Agent wrote # fix to choose from.} other {Agent wrote # fixes to choose from.}} The first is {formula}. Press the down arrow for the next, Enter to keep the one you’re on, or Escape to discard them all.',
          id: 'nnTWnPd3Qs',
        },
        {
          count,
          formula,
        },
      )
    : translateMessage(
        {
          defaultMessage:
            '{count, plural, one {Agent wrote # fix to choose from.} other {Agent wrote # fixes to choose from.}} The first is {formula}. It comes to {value}. Press the down arrow for the next, Enter to keep the one you’re on, or Escape to discard them all.',
          id: 'dkB3y5nP3q',
        },
        {
          count,
          formula,
          value: truncateShownValue(value),
        },
      );
};
/** The formula the agent wrote, told with the rows of the list beside the field to keep or discard it by. */
export const formulaWrittenWords = (formula: string, value: string): string =>
  value === ''
    ? translateMessage(
        {
          defaultMessage: 'Agent wrote {formula}. In the list next to the text box, choose “{keep}” or “{discard}”.',
          id: 'gIcRVuTDhY',
        },
        {
          formula,
          keep: keepFormulaLabel(),
          discard: discardFormulaLabel(),
        },
      )
    : translateMessage(
        {
          defaultMessage:
            'Agent wrote {formula}. It comes to {value}. In the list next to the text box, choose “{keep}” or “{discard}”.',
          id: 'Xdi/o/Np8E',
        },
        {
          formula,
          value: truncateShownValue(value),
          keep: keepFormulaLabel(),
          discard: discardFormulaLabel(),
        },
      );
export const agentWroteOneFormulaWords = function agentWroteOneFormulaWords(formula: string, value: string, hasKeyboard = likelyHasKeyboard()): string {
  if (!hasKeyboard) return formulaWrittenWords(formula, value);
  return value === ''
    ? translateMessage(
        {
          defaultMessage: 'Agent wrote {formula}. Press Enter to keep it, or Escape to discard it.',
          id: 'jXbHJC875P',
        },
        {
          formula,
        },
      )
    : translateMessage(
        {
          defaultMessage: 'Agent wrote {formula}. It comes to {value}. Press Enter to keep it, or Escape to discard it.',
          id: 'YIuX8lEiPB',
        },
        {
          formula,
          value: truncateShownValue(value),
        },
      );
};
export const collapseGroupsLabel = (count: number): string =>
  translateMessage(
    {
      defaultMessage: '{count, plural, =1 {Collapse group} one {Collapse # group} other {Collapse # groups}}',
      id: 'Fqk4mNwL9M',
    },
    {
      count,
    },
  );
export const expandGroupsLabel = (count: number): string =>
  translateMessage(
    {
      defaultMessage: '{count, plural, =1 {Expand group} one {Expand # group} other {Expand # groups}}',
      id: 'mDBXyMgEgn',
    },
    {
      count,
    },
  );
export const unhideLinesLabel = (lines: LinesAxisName): string =>
  lines === 'rows'
    ? translateMessage({
        defaultMessage: 'Unhide rows',
        id: '8tTnNzRbPn',
      })
    : translateMessage({
        defaultMessage: 'Unhide columns',
        id: '5tpHMGzoxk',
      });
