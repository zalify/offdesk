import type { FindView } from '../view/page-view.ts';
import { translateMessage } from './messages.ts';
import { recordColumnSpanWords } from '../tables/connected-table-messages.ts';
import { sheetMessages } from './sheet-messages.ts';
import { chartMessages } from '../messages/charts.ts';
export function findMatchCounterText({ count, isCapped, at }: Pick<FindView, 'count' | 'isCapped' | 'at'>): string {
  if (at === null && count > 0)
    return isCapped
      ? translateMessage(
          {
            defaultMessage: '{count}+',
            id: 'Rxin/NZUDF',
          },
          {
            count,
          },
        )
      : String(count);
  return isCapped
    ? translateMessage(
        {
          defaultMessage: '{at}/{count}+',
          id: 'JILpWSomXg',
        },
        {
          at: at ?? 0,
          count,
        },
      )
    : translateMessage(
        {
          defaultMessage: '{at}/{count}',
          id: 'qXhlpeqnk8',
        },
        {
          at: at ?? 0,
          count,
        },
      );
}
export function findMatchHeardAs({
  count,
  isCapped,
  at,
  cell: cellAddress,
  rowsOfTable,
  shown,
}: Pick<FindView, 'count' | 'isCapped' | 'at' | 'cell' | 'rowsOfTable' | 'shown'>): string {
  let cell = recordColumnSpanWords(cellAddress, rowsOfTable);
  if (count === 0) return findBarMessages.noMatches();
  if (at === null)
    return isCapped
      ? translateMessage(
          {
            defaultMessage: '{count, plural, one {# or more matches} other {# or more matches}}',
            id: 'YOSM40CxnE',
          },
          {
            count,
          },
        )
      : translateMessage(
          {
            defaultMessage: '{count, plural, one {# match} other {# matches}}',
            id: 'Q1nX2g7C+W',
          },
          {
            count,
          },
        );
  return isCapped
    ? translateMessage(
        {
          defaultMessage: '{at} of {count} or more, cell {cell}, {shown}',
          id: 'lja8oqQTRX',
        },
        {
          at,
          count,
          cell,
          shown,
        },
      )
    : translateMessage(
        {
          defaultMessage: '{at} of {count}, cell {cell}, {shown}',
          id: 'TCkgeNsG1X',
        },
        {
          at,
          count,
          cell,
          shown,
        },
      );
}
export const findBarMessages = {
  find: () =>
    translateMessage({
      defaultMessage: 'Find in sheet',
      id: 'ZQtn1aosGs',
    }),
  previous: () =>
    translateMessage({
      defaultMessage: 'Previous match',
      id: '9ajKg3qihT',
    }),
  next: () =>
    translateMessage({
      defaultMessage: 'Next match',
      id: 'VgEY4XvgJZ',
    }),
  close: () =>
    translateMessage({
      defaultMessage: 'Close find bar',
      id: 'vYu0l/x15+',
    }),
  findAndReplace: () =>
    translateMessage({
      defaultMessage: 'Find and replace',
      id: 'GGkRUQQ+ft',
    }),
  findWhat: () =>
    translateMessage({
      defaultMessage: 'Find',
      id: 'b8wdwj63ze',
    }),
  replaceWith: () =>
    translateMessage({
      defaultMessage: 'Replace with',
      id: 'yNFRVG7Hon',
    }),
  searchIn: () =>
    translateMessage({
      defaultMessage: 'Search in',
      id: 'OuWUTb2XuO',
    }),
  thisSheet: () =>
    translateMessage({
      defaultMessage: 'This sheet',
      id: '2a3YfbeIkL',
    }),
  allSheets: () =>
    translateMessage({
      defaultMessage: 'All sheets',
      id: 'RkfyweuDCN',
    }),
  allVisibleSheets: () =>
    translateMessage({
      defaultMessage: 'All visible sheets',
      id: 'vUDHbyQzbg',
    }),
  matchCase: () =>
    translateMessage({
      defaultMessage: 'Match case',
      id: 'SjVqylw3Oc',
    }),
  matchEntireCell: () =>
    translateMessage({
      defaultMessage: 'Match entire cell',
      id: 'ac0y/wXfss',
    }),
  alsoInFormulas: () =>
    translateMessage({
      defaultMessage: 'Also search in formulas',
      id: '510inlY1/c',
    }),
  whyAlsoInFormulas: () =>
    translateMessage({
      defaultMessage: 'Always on while formulas are shown',
      id: 'wyKvKbI5mc',
    }),
  toReplace: () =>
    translateMessage({
      defaultMessage: 'Replace',
      id: '/6KCZWg5ww',
    }),
  replace: () =>
    translateMessage({
      defaultMessage: 'Replace',
      id: '78fr0I0BBX',
    }),
  replaceAllInSheet: () =>
    translateMessage({
      defaultMessage: 'Replace all in sheet',
      id: '92Y+XBSl5t',
    }),
  replaceAll: () =>
    translateMessage({
      defaultMessage: 'Replace all',
      id: 'T1EmXtRT0s',
    }),
  moreOptions: () =>
    translateMessage({
      defaultMessage: 'More options',
      id: 'sc3Xc460eZ',
    }),
  noMatches: () =>
    translateMessage({
      defaultMessage: 'No matches',
      id: 'ZaXupTffZD',
    }),
};
/** The search scope of the selected cells, named by their range. */
export const searchInButtonLabel = (cells: string): string =>
  translateMessage(
    {
      defaultMessage: 'Selected cells ({cells})',
      id: 'i88OuJg/Bg',
    },
    {
      cells,
    },
  );

/** How many matches the other sheets hold, with a plus when the count stopped at its cap. */
export const otherSheetsMatchesLabel = ({ count, isCapped }: { count: number; isCapped: boolean }): string =>
  isCapped
    ? translateMessage(
        {
          defaultMessage: '{count}+ on other sheets',
          id: 'DZlMfb3yhc',
        },
        {
          count,
        },
      )
    : translateMessage(
        {
          defaultMessage: '{count, plural, one {# on other sheets} other {# on other sheets}}',
          id: '8W1ZHvFx79',
        },
        {
          count,
        },
      );

/** The name of the scope picker, with the scope chosen. */
export const searchInLabel = (chosen: string): string =>
  translateMessage(
    {
      defaultMessage: 'Search in: {chosen}',
      id: 'Vo0ZJf/tSw',
    },
    {
      chosen,
    },
  );

/** With the polish on, the item asks the agent about the cells; else it edits with the agent. */
export const askAgentOrEditLabel = (isPolishOn: boolean): string =>
  isPolishOn ? sheetMessages.askAgentAboutCells() : chartMessages.editWithAgent();
