import { translateMessage, localeForSheetFormatting } from '../i18n/messages.ts';
import type { MessagePart } from '../i18n/messages.ts';
import type { ConnectedTableRefusalWhy } from './connected-table-host.ts';
import type { ConnectedTableStands } from './connected-table-view.ts';
import type { LinesOutOfSight } from '../state/initial-state.ts';
export const AGGREGATE_FUNCTION_PLACEHOLDER = '\u0000';
export const AGGREGATE_COLUMN_PLACEHOLDER = '\u0001';
export function connectedTableRefusalWords(why: ConnectedTableRefusalWhy, connector: string): string {
  switch (why) {
    case 'notJustNow':
      return translateMessage({
        defaultMessage: 'Couldn’t refresh right now. Try again in a moment.',
        id: 'XJHknCpksL',
      });
    case 'noRowInTime':
      return translateMessage(
        {
          defaultMessage: '{connector} didn’t return data in time. Try again.',
          id: 'Xsyi49u4a/',
        },
        { connector },
      );
    case 'callChanged':
      return translateMessage({
        defaultMessage:
          'Someone changed this request. Refresh again to review it.',
        id: 'Dd/BGEADTg',
      });
    case 'callNotWellFormed':
      return translateMessage({
        defaultMessage:
          'The request isn’t set up correctly. Ask the agent to fix it.',
        id: 'GgMivNkWZ9',
      });
    case 'answerNotRead':
      return translateMessage({
        defaultMessage:
          'The answer couldn’t be read. Ask the agent to fix the transform.',
        id: 'lsbhubylVu',
      });
    case 'answerTooLarge':
      return translateMessage(
        {
          defaultMessage:
            '{connector} returned too much data. Ask the agent to narrow the request.',
          id: '6CfW99PyVs',
        },
        { connector },
      );
    case 'toolError':
      return translateMessage(
        {
          defaultMessage: '{connector} returned an error. Try again.',
          id: 'vfDk/eoKH1',
        },
        { connector },
      );
    case 'callFailed':
      return translateMessage(
        {
          defaultMessage: '{connector} didn’t answer. The request may have run.',
          id: 'u4I8wyAhko',
        },
        { connector },
      );
    case 'connectorNotServed':
      return translateMessage(
        {
          defaultMessage: '{connector} can’t fill a table yet.',
          id: 'jfgO59fM+W',
        },
        { connector },
      );
    case 'notConnected':
      return translateMessage(
        {
          defaultMessage: 'Connect {connector}, then try again.',
          id: '1zL6XFUy3s',
        },
        { connector },
      );
    case 'reconnect':
      return translateMessage(
        {
          defaultMessage: 'Reconnect {connector}, then try again.',
          id: 'pjPWZeA3ds',
        },
        { connector },
      );
    case 'severalConnectorsHaveTheName':
      return translateMessage(
        {
          defaultMessage: 'You have more than one connector named {connector}.',
          id: 'GjaDNUraSN',
        },
        { connector },
      );
    case 'toolNotAllowedHere':
      return translateMessage(
        {
          defaultMessage: 'This Sheet isn’t allowed to use this {connector} tool.',
          id: 'QO6ITjgF+h',
        },
        { connector },
      );
    case 'toolAsksFirst':
      return translateMessage(
        {
          defaultMessage:
            'This {connector} tool needs approval each time, so it can’t refresh a table.',
          id: 'seVMPp3gGN',
        },
        { connector },
      );
    case 'toolNotAskedFor':
      return translateMessage(
        {
          defaultMessage: '{connector} wasn’t allowed for this Sheet. Try again.',
          id: '0I1quuCxBC',
        },
        { connector },
      );
    case 'notServed':
      return translateMessage({
        defaultMessage: 'Refreshing isn’t available here.',
        id: '6p6CLwD21m',
      });
    case 'signInLapsed':
      return translateMessage({
        defaultMessage: 'Your sign-in expired. Reload the page, then try again.',
        id: 'GhBfSm9CRY',
      });
    case 'noRoomInWorkbook':
      return translateMessage({
        defaultMessage: 'This Sheet has no room for more data.',
        id: 'FdgG+9eR7D',
      });
    case 'notAllowed':
      return translateMessage({
        defaultMessage: 'This Sheet isn’t allowed to refresh its tables.',
        id: 'N5LHyQUa37',
      });
    case 'unconfirmed':
      return translateMessage({
        defaultMessage:
          'No confirmation came back. The table may have been updated.',
        id: 'UIzc9ev/JH',
      });
    case 'failed':
      return translateMessage({
        defaultMessage: 'The refresh couldn’t finish.',
        id: 'pDGXj+UqJp',
      });
  }
}
export function connectedTableStandsWords(stands: ConnectedTableStands, connector: string, canRefresh: boolean): string {
  switch (stands.kind) {
    case 'refused':
      return connectedTableRefusalWords(stands.why, connector);
    case 'refreshing':
      return translateMessage({
        defaultMessage: 'Refreshing…',
        id: 'c3HcwiUelR',
      });
    case 'waiting':
      return translateMessage(
        {
          defaultMessage: 'Waiting for “{table}” to load…',
          id: 'PubEx6OzxK',
        },
        {
          table: stands.table,
        },
      );
    case 'loadingRows':
      return translateMessage({
        defaultMessage: 'Loading rows…',
        id: 'ckffZnENBo',
      });
    case 'notFetched':
      return canRefresh
        ? translateMessage({
            defaultMessage: 'No data loaded yet.',
            id: '3iTtk8xSUe',
          })
        : translateMessage({
            defaultMessage: 'No data loaded yet. Ask an editor to load it.',
            id: '63FCezFBtF',
          });
    case 'rowsNotKept':
      return canRefresh
        ? translateMessage({
            defaultMessage:
              'These rows are no longer available. Refresh to load them again.',
            id: 'PcZtSNR67U',
          })
        : translateMessage({
            defaultMessage:
              'These rows are no longer available. Ask an editor to refresh.',
            id: 'lZzESXJQIM',
          });
    case 'stale':
      return canRefresh
        ? translateMessage({
            defaultMessage:
              'The request changed. Refresh to update these rows.',
            id: 'kUnCCYmgLj',
          })
        : translateMessage({
            defaultMessage: 'The request changed. Ask an editor to refresh.',
            id: '45y68x22Pn',
          });
    case 'current': {
      let { rowCount, fetchedAtMs } = stands;
      let [date, time] = [
        shortConnectedTableDate(fetchedAtMs, 'dateStyle'),
        shortConnectedTableDate(fetchedAtMs, 'timeStyle'),
      ];
      return stands.isCutOff
        ? translateMessage(
            {
              defaultMessage:
                '{count, plural, one {Only the first row loaded} other {Only the first # rows loaded}} · Refreshed {date} at {time}',
              id: 'Ge92Lx0aoB',
            },
            {
              count: rowCount,
              date,
              time,
            },
          )
        : translateMessage(
            {
              defaultMessage:
                '{count, plural, one {# row} other {# rows}} · Refreshed {date} at {time}',
              id: 'dTQyV2ReKz',
            },
            {
              count: rowCount,
              date,
              time,
            },
          );
    }
  }
}
/** Where the function and the column go in a column named after an aggregate, like "Sum of Net". */
export interface AggregateColumnWordOrder {
  isFunctionFirst: boolean;
  before: string;
  between: string;
  after: string;
}
export function aggregateColumnWordOrder(): AggregateColumnWordOrder {
  let words = translateMessage(
    {
      defaultMessage: '{function} of {column}',
      id: 'dJg9ZXW+/6',
    },
    {
      function: AGGREGATE_FUNCTION_PLACEHOLDER,
      column: AGGREGATE_COLUMN_PLACEHOLDER,
    },
  );
  let [before = '', between = '', after = ''] = words
    .replace(AGGREGATE_COLUMN_PLACEHOLDER, AGGREGATE_FUNCTION_PLACEHOLDER)
    .split(AGGREGATE_FUNCTION_PLACEHOLDER);
  return {
    isFunctionFirst: words.indexOf(AGGREGATE_FUNCTION_PLACEHOLDER) < words.indexOf(AGGREGATE_COLUMN_PLACEHOLDER),
    before,
    between,
    after,
  };
}
/** Rows of a table's records, numbered from 1, first to last. */
export interface RecordRowSpan {
  first: number;
  last: number;
}
export function recordColumnSpanWords(columns: string, rows: RecordRowSpan | null | undefined): string {
  if (rows === null || rows === undefined) return columns;
  return rows.first === rows.last
    ? translateMessage(
        {
          defaultMessage: '{columns}, row {row, number}',
          id: 'wtPmhnVkdq',
        },
        {
          columns,
          row: rows.first,
        },
      )
    : translateMessage(
        {
          defaultMessage: '{columns}, rows {first, number} to {last, number}',
          id: 'yot1UNrycq',
        },
        {
          columns,
          first: rows.first,
          last: rows.last,
        },
      );
}
export function emptyConnectedTableWords(
  stands: ConnectedTableStands,
  connector: string | null,
  canRefresh: boolean,
): MessagePart[] {
  if (stands.kind === 'current')
    return [connector === null ? emptyConnectedTableMessages.none() : emptyConnectedTableMessages.noneFrom(connector)];
  return stands.kind === 'notFetched' && canRefresh && connector !== null
    ? [emptyConnectedTableMessages.notFetched(connector)]
    : connectedTableStandsWordParts(stands, connector ?? '', canRefresh);
}
export const connectedTableMessages = {
  connectedTable: () =>
    translateMessage({
      defaultMessage: 'Connected table',
      id: '9jDTU23P1Z',
    }),
  connectData: () =>
    translateMessage({
      defaultMessage: 'Connect data',
      id: '2tkikcIYaW',
    }),
  loadData: () =>
    translateMessage({
      defaultMessage: 'Load data',
      id: 'tEReMBZoZE',
    }),
  refresh: () =>
    translateMessage({
      defaultMessage: 'Refresh',
      id: 'NK/aHWqqhw',
    }),
  source: () =>
    translateMessage({
      defaultMessage: 'Source',
      id: 'krrP2h5F36',
    }),
  showMore: () =>
    translateMessage({
      defaultMessage: 'Show more',
      id: 'xkQEwJqJ6X',
    }),
  showLess: () =>
    translateMessage({
      defaultMessage: 'Show less',
      id: 'eCtNg0mkl+',
    }),
  copyCode: (name: string) =>
    translateMessage(
      {
        defaultMessage: 'Copy {name}',
        id: '8MW05OZRVo',
      },
      {
        name,
      },
    ),
  copied: () =>
    translateMessage({
      defaultMessage: 'Copied',
      id: '8+KUnzvqNU',
    }),
  hasNoAddresses: () =>
    translateMessage({
      defaultMessage:
        'Formulas can’t point to cells like A2 in a connected table. Use a column name instead, like Orders[Net].',
      id: '7uK8kwHMhI',
    }),
  copyColumn: () =>
    translateMessage({
      defaultMessage: 'Copy column',
      id: 'QOVtMcURkJ',
    }),
  copyNameForFormulas: () =>
    translateMessage({
      defaultMessage: 'Copy name for formulas',
      id: 'YCjN760YMU',
    }),
  addFormulaColumn: () =>
    translateMessage({
      defaultMessage: 'Add formula column',
      id: 'w3a2FTA4jD',
    }),
  formulaColumn: () =>
    translateMessage({
      defaultMessage: 'Formula column',
      id: 'LfwsS22CZJ',
    }),
  errorInFormulaColumn: () =>
    translateMessage({
      defaultMessage: 'Error in a formula column',
      id: 'cq4vdDIR4k',
    }),
  editFormula: () =>
    translateMessage({
      defaultMessage: 'Edit formula',
      id: 'xB9kachIao',
    }),
  renameColumn: () =>
    translateMessage({
      defaultMessage: 'Rename column',
      id: 'XR00O8dFmR',
    }),
  formulaOfColumnNamesCellsByAddress: () =>
    translateMessage({
      defaultMessage:
        'A formula column can’t point to cells like A2. You can use a column name, like [@Net], or a named range instead.',
      id: 'DyfXnrqAee',
    }),
  nameOfColumnTaken: () =>
    translateMessage({
      defaultMessage: 'Another column already has this name. Enter a different name.',
      id: '9SXU/E9z7O',
    }),
  nameOfColumnNotAllowed: () =>
    translateMessage({
      defaultMessage: 'A column name can have up to 200 characters.',
      id: 'UntIre4Bbs',
    }),
  tooManyColumnsInConnectedTable: () =>
    translateMessage({
      defaultMessage: 'This table already has 50 columns.',
      id: 'HRDXfBLWNI',
    }),
  noRowsMatch: () =>
    translateMessage({
      defaultMessage: 'No rows match your filter.',
      id: 'DXIgjhF7qb',
    }),
  dismiss: () =>
    translateMessage({
      defaultMessage: 'Dismiss',
      id: 'q3UHtcHPmW',
    }),
  connector: () =>
    translateMessage({
      defaultMessage: 'Connector',
      id: 'asEYlDM9vM',
    }),
  tool: () =>
    translateMessage({
      defaultMessage: 'Tool',
      id: 'IQAdQYL2dN',
    }),
  toolThatFollowsUp: () =>
    translateMessage({
      defaultMessage: 'Then',
      id: 'EGgnZRgcrR',
    }),
  query: () =>
    translateMessage({
      defaultMessage: 'Query',
      id: 'L+UCEKt38g',
    }),
  transform: () =>
    translateMessage({
      defaultMessage: 'Transform',
      id: '3N6gFWz+53',
    }),
  runWithYourAccess: () =>
    translateMessage({
      defaultMessage: 'Run with your access?',
      id: 'u1cI4e3oin',
    }),
  agentAsksToRefresh: () =>
    translateMessage({
      defaultMessage:
        'Agent asks to refresh a connected table with your access. Nothing runs until you answer in the Sheet.',
      id: 'BIS/Dmdohc',
    }),
  whoSees: () =>
    translateMessage({
      defaultMessage: 'This request uses your connector access. Everyone who can open this Sheet will see the results.',
      id: 'suppLd3fcP',
    }),
  mayChangeData: () =>
    translateMessage({
      defaultMessage: 'This tool isn’t marked read-only, so it may change data outside this Sheet.',
      id: 'LzRgrJ06J5',
    }),
  mayRunTwice: () =>
    translateMessage({
      defaultMessage: 'The first time you use a tool in this Sheet, it may run twice.',
      id: 'aHbEFuIzSU',
    }),
  mayRunManyTimes: () =>
    translateMessage({
      defaultMessage: 'This request may run a tool many times.',
      id: 'XzNCQZDGCa',
    }),
  run: () =>
    translateMessage({
      defaultMessage: 'Run',
      id: 'JUWHFwpQtk',
    }),
  takesNoEdit: () =>
    translateMessage({
      defaultMessage: 'This table’s data comes from a connector, so it can’t be edited here.',
      id: 'hneYPX+mt7',
    }),
};
export const connectedTableUpdatedWords = (when: string): string =>
  translateMessage(
    {
      defaultMessage: 'Updated {when}',
      id: 'FVyDV6KkAT',
    },
    { when },
  );
export const connectedTableRowCountWords = (count: number): string =>
  translateMessage(
    {
      defaultMessage: '{count, plural, one {# row} other {# rows}}',
      id: 'rOI3I8PpZE',
    },
    { count },
  );
export const unnamedConnectedColumnLabel = (nth: number): string =>
  translateMessage(
    {
      defaultMessage: 'Column {nth}',
      id: 'PlJ+nCCtQk',
    },
    { nth },
  );
export const shortConnectedTableDate = (when: Date | number, style: 'dateStyle' | 'timeStyle'): string =>
  new Intl.DateTimeFormat(localeForSheetFormatting('DateTimeFormat'), { [style]: 'short' }).format(when);
export const connectedTableStandsWordParts = (
  stands: ConnectedTableStands,
  connector: string,
  canRefresh: boolean,
): MessagePart[] =>
  stands.kind === 'refused' && stands.toolSaid !== null
    ? translateMessage(
        {
          defaultMessage: '{connector} returned an error: “{words}”',
          id: 'mmKF+Lc0n3',
        },
        { connector, words: [{ setApart: stands.toolSaid }] },
      )
    : [connectedTableStandsWords(stands, connector, canRefresh)];
export const emptyConnectedTableMessages = {
  notFetched: (connector: string) =>
    translateMessage(
      {
        defaultMessage: 'Rows from {connector} will appear here.',
        id: 'nsfgQPt3Z0',
      },
      { connector },
    ),
  noneFrom: (connector: string) =>
    translateMessage(
      {
        defaultMessage: '{connector} returned no rows.',
        id: '/Qq1FpzGCC',
      },
      { connector },
    ),
  none: () =>
    translateMessage({
      defaultMessage: 'There are no rows.',
      id: 'p2KiYMa93v',
    }),
};

export let agentNamedColumnLabel = (name: string): string =>
  translateMessage(
    {
      defaultMessage: 'Agent named the column “{name}”',
      id: 'IcW+hEqwMU',
    },
    {
      name,
    },
  );

export let csvIncludesHiddenWords = (lines: LinesOutOfSight): string =>
  translateMessage(
    {
      defaultMessage:
        '{lines, select, rows {The CSV includes the rows that are hidden or filtered out.} columns {The CSV includes the hidden columns.} other {The CSV includes the rows and columns that are hidden or filtered out.}}',
      id: 'aA/u8TXT5s',
    },
    {
      lines,
    },
  );
