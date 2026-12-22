import type { GroupDone, GroupsDone, ShownToLevelDone } from '../state/initial-state.ts';
import type { LabelEnds } from '../model/a1-references.ts';
import type { LinesAxisName } from '../grid/geometry.ts';
import type { SelectedRangeView } from '../view/page-view.ts';
import type { InteractiveTroubleWhy } from './import.ts';
import { translateMessage } from '../i18n/messages.ts';

/** Rows or columns between two labels, such as a group of lines. */
export interface LabelledLineSpan extends LabelEnds {
  of: LinesAxisName;
}

/** Lines hidden apart from any group: how many, of rows or columns. */
export interface LinesHiddenApartDone {
  what: 'hiddenApart';
  of: LinesAxisName;
  lineCount: number;
}
export function lineGroupsDoneWords(done: GroupDone | GroupsDone | ShownToLevelDone | LinesHiddenApartDone): string {
  switch (done.what) {
    case 'grouped':
      return translateMessage(
        {
          defaultMessage:
            '{lines, select, row {Grouped row {first}} rows {Grouped rows {first} to {last}} column {Grouped column {first}} other {Grouped columns {first} to {last}}}',
          id: 'YHS9JEriFr',
        },
        {
          lines: lineSpanSelector(done),
          first: done.first,
          last: done.last,
        },
      );
    case 'ungrouped':
      return translateMessage(
        {
          defaultMessage:
            '{lines, select, row {Ungrouped row {first}} rows {Ungrouped rows {first} to {last}} column {Ungrouped column {first}} other {Ungrouped columns {first} to {last}}}',
          id: 'OuNRtYOTaC',
        },
        {
          lines: lineSpanSelector(done),
          first: done.first,
          last: done.last,
        },
      );
    case 'hidden':
      return translateMessage(
        {
          defaultMessage:
            '{lines, select, row {Hid row {first}} rows {Hid rows {first} to {last}} column {Hid column {first}} other {Hid columns {first} to {last}}}',
          id: 'Gazo/9I0Hg',
        },
        {
          lines: lineSpanSelector(done),
          first: done.first,
          last: done.last,
        },
      );
    case 'hiddenApart':
      return done.of === 'rows'
        ? translateMessage(
            {
              defaultMessage: '{count, plural, one {Hid # row} other {Hid # rows}}',
              id: 'kcOD/qMguO',
            },
            {
              count: done.lineCount,
            },
          )
        : translateMessage(
            {
              defaultMessage: '{count, plural, one {Hid # column} other {Hid # columns}}',
              id: '+cDRW7f2kd',
            },
            {
              count: done.lineCount,
            },
          );
    case 'collapsed':
      return translateMessage(
        {
          defaultMessage:
            '{lines, select, row {Collapsed row {first}} rows {Collapsed rows {first} to {last}} column {Collapsed column {first}} other {Collapsed columns {first} to {last}}}',
          id: 'Hpdz1fpdch',
        },
        {
          lines: lineSpanSelector(done),
          first: done.first,
          last: done.last,
        },
      );
    case 'expanded':
      return translateMessage(
        {
          defaultMessage:
            '{lines, select, row {Expanded row {first}} rows {Expanded rows {first} to {last}} column {Expanded column {first}} other {Expanded columns {first} to {last}}}',
          id: 'FekjZ5EuWc',
        },
        {
          lines: lineSpanSelector(done),
          first: done.first,
          last: done.last,
        },
      );
    case 'groupsCollapsed':
      return translateMessage(
        {
          defaultMessage: '{count, plural, one {Collapsed # group} other {Collapsed # groups}}',
          id: '8Om7/aVATP',
        },
        {
          count: done.groupCount,
        },
      );
    case 'groupsExpanded':
      return translateMessage(
        {
          defaultMessage: '{count, plural, one {Expanded # group} other {Expanded # groups}}',
          id: 'ZCMN3XxE5Z',
        },
        {
          count: done.groupCount,
        },
      );
    case 'shownToLevel':
      return done.of === 'rows'
        ? translateMessage(
            {
              defaultMessage: 'Showing rows to level {level}',
              id: 'JwkAEyC0RI',
            },
            {
              level: done.level,
            },
          )
        : translateMessage(
            {
              defaultMessage: 'Showing columns to level {level}',
              id: 'R9JR1M/13L',
            },
            {
              level: done.level,
            },
          );
  }
}
export function selectionWithHiddenLinesWords(cellsWords: string, { rowCount, columnCount }: SelectedRangeView['outOfSight']): string {
  if (columnCount === 0)
    return translateMessage(
      {
        defaultMessage: '{count, plural, one {{cells} selected, # row hidden} other {{cells} selected, # rows hidden}}',
        id: 'e/iW5i9ut+',
      },
      {
        cells: cellsWords,
        count: rowCount,
      },
    );
  if (rowCount === 0)
    return translateMessage(
      {
        defaultMessage: '{count, plural, one {{cells} selected, # column hidden} other {{cells} selected, # columns hidden}}',
        id: 'FfYOuYxg3Z',
      },
      {
        cells: cellsWords,
        count: columnCount,
      },
    );
  return translateMessage(
    {
      defaultMessage: '{cells} selected. {rows}. {columns}',
      id: 'IkC8TgrEdV',
    },
    {
      cells: cellsWords,
      rows: translateMessage(
        {
          defaultMessage: '{count, plural, one {# row hidden} other {# rows hidden}}',
          id: 'D4O8i3Trcj',
        },
        {
          count: rowCount,
        },
      ),
      columns: translateMessage(
        {
          defaultMessage: '{count, plural, one {# column hidden} other {# columns hidden}}',
          id: '/WPa7eQ48O',
        },
        {
          count: columnCount,
        },
      ),
    },
  );
}

export function interactiveNotShownText(why: InteractiveTroubleWhy): string {
  switch (why) {
    case 'cantBeShown':
      return translateMessage({
        defaultMessage: 'This interactive sheet can’t be shown',
        id: 'mqMJr+hkkg',
      });
    case 'tooMuchData':
      return translateMessage({
        defaultMessage: 'Too much data for this interactive sheet',
        id: 'KPbENICifs',
      });
    case 'notLoaded':
      return translateMessage({
        defaultMessage: 'This interactive sheet didn’t load',
        id: 'NWNuodiymh',
      });
    case 'stopped':
      return translateMessage({
        defaultMessage: 'This interactive sheet was stopped',
        id: 'Ux/eTpHxIC',
      });
  }
}
export const groupLinesLabel = (lineKind: LinesAxisName, count: number): string =>
  lineKind === 'rows'
    ? translateMessage(
        {
          defaultMessage: '{count, plural, =1 {Group row} one {Group # row} other {Group # rows}}',
          id: 'd7O26L0HwN',
        },
        {
          count,
        },
      )
    : translateMessage(
        {
          defaultMessage: '{count, plural, =1 {Group column} one {Group # column} other {Group # columns}}',
          id: 'sCajjv26FJ',
        },
        {
          count,
        },
      );
export const ungroupLinesLabel = (lineKind: LinesAxisName): string =>
  lineKind === 'rows'
    ? translateMessage({
        defaultMessage: 'Ungroup rows',
        id: 'T2rVfr8nPx',
      })
    : translateMessage({
        defaultMessage: 'Ungroup columns',
        id: 'cKLFkMRM8y',
      });
export const lineSpanSelector = ({ of: lineKind, first, last }: LabelledLineSpan): 'row' | 'rows' | 'column' | 'columns' =>
  lineKind === 'rows' ? (first === last ? 'row' : 'rows') : first === last ? 'column' : 'columns';
export const toggleGroupLabel = (group: LabelledLineSpan, isCollapsed: boolean): string =>
  isCollapsed
    ? translateMessage(
        {
          defaultMessage:
            '{lines, select, row {Expand row {first}} rows {Expand rows {first} to {last}} column {Expand column {first}} other {Expand columns {first} to {last}}}',
          id: 'cDM0L5QUGC',
        },
        {
          lines: lineSpanSelector(group),
          first: group.first,
          last: group.last,
        },
      )
    : translateMessage(
        {
          defaultMessage:
            '{lines, select, row {Collapse row {first}} rows {Collapse rows {first} to {last}} column {Collapse column {first}} other {Collapse columns {first} to {last}}}',
          id: 'BUNmXbBuQs',
        },
        {
          lines: lineSpanSelector(group),
          first: group.first,
          last: group.last,
        },
      );

export const INTERACTIVE_SHEET_WORDS = {
  interactive: () =>
    translateMessage({
      defaultMessage: 'Interactive sheet',
      id: 'cfhEhpJF/T',
    }),
  wayIn: () =>
    translateMessage({
      defaultMessage: 'Press Enter to use the interactive sheet, and Escape to leave it.',
      id: 'GrIJEcXdBC',
    }),
  bar: () =>
    translateMessage({
      defaultMessage: 'Changes in this interactive sheet',
      id: '6aJL8Ks2Ye',
    }),
  wayToCell: () =>
    translateMessage({
      defaultMessage: 'Select a number to see its cell',
      id: 'gNN2GpJ7KX',
    }),
  wayToWrittenCell: () =>
    translateMessage({
      defaultMessage: 'Use a control to see its cell',
      id: 'eHHwWwW2j1',
    }),
  undoYourChanges: () =>
    translateMessage({
      defaultMessage: 'Undo your changes',
      id: 'LHahXvU1wX',
    }),
  resetTo: (value: string) =>
    translateMessage(
      {
        defaultMessage: 'Reset to {value}',
        id: 'zXwbpiCEZo',
      },
      {
        value,
      },
    ),
  resetOne: (label: string, value: string) =>
    translateMessage(
      {
        defaultMessage: 'Reset {label} to {value}',
        id: 'FD66okkbcq',
      },
      {
        label,
        value,
      },
    ),
  save: () =>
    translateMessage({
      defaultMessage: 'Save',
      id: 'iDNYT4CkEu',
    }),
  saveAsDefault: () =>
    translateMessage({
      defaultMessage: 'Save as default',
      id: 'plCii0TgYA',
    }),
  moreChanges: (count: number) =>
    translateMessage(
      {
        defaultMessage: '+{count, number}',
        id: '2W90VKMLEs',
      },
      {
        count,
      },
    ),
  moreOfAll: (more: number, count: number) =>
    translateMessage(
      {
        defaultMessage: '+{more, number}, {count, plural, one {# change} other {# changes}} in all',
        id: '04qgYKeEf2',
      },
      {
        more,
        count,
      },
    ),
  change: (label: string, was: string, now: string) =>
    translateMessage(
      {
        defaultMessage: '{label}, {now}, was {was}',
        id: 'TQ7WF5jT3p',
      },
      {
        label,
        was,
        now,
      },
    ),
  blank: () =>
    translateMessage({
      defaultMessage: 'Blank',
      id: '8xkeCqj5Vc',
    }),
  changes: (count: number) =>
    translateMessage(
      {
        defaultMessage: '{count, plural, one {# change} other {# changes}}',
        id: 'ZJpeCQfI7o',
      },
      {
        count,
      },
    ),
  runAgain: () =>
    translateMessage({
      defaultMessage: 'Run again',
      id: '4J21ZOpvFM',
    }),
  reloadPage: () =>
    translateMessage({
      defaultMessage: 'Reload the page to try again.',
      id: '81HAebivqR',
    }),
  controlCantWrite: () =>
    translateMessage({
      defaultMessage: 'This control can’t change its cell',
      id: 'fYKl2p6MwL',
    }),
  askToFixControl: () =>
    translateMessage({
      defaultMessage: 'Fix this interactive sheet. One of its controls can’t change its cell.',
      id: 'Zz7Z7brAw/',
    }),
};
export const showToLevelLabel = (lineKind: LinesAxisName, level: number): string =>
  lineKind === 'rows'
    ? translateMessage(
        {
          defaultMessage: 'Show rows to level {level}',
          id: 'nroq0TuraU',
        },
        {
          level,
        },
      )
    : translateMessage(
        {
          defaultMessage: 'Show columns to level {level}',
          id: 'Spp8R16J6+',
        },
        {
          level,
        },
      );
export const lineGroupsLabel = (lineKind: LinesAxisName): string =>
  lineKind === 'rows'
    ? translateMessage({
        defaultMessage: 'Row groups',
        id: '6zau7ejw1I',
      })
    : translateMessage({
        defaultMessage: 'Column groups',
        id: 'aZfLZk8Loz',
      });
export const hideLinesLabel = (lineKind: LinesAxisName, count: number): string =>
  lineKind === 'rows'
    ? translateMessage(
        {
          defaultMessage: '{count, plural, =1 {Hide row} one {Hide # row} other {Hide # rows}}',
          id: 'u3tBhKMaXz',
        },
        {
          count,
        },
      )
    : translateMessage(
        {
          defaultMessage: '{count, plural, =1 {Hide column} one {Hide # column} other {Hide # columns}}',
          id: 'KWsMay/h1o',
        },
        {
          count,
        },
      );
export const toggleGroupAtLabel = (group: Omit<GroupDone, 'what'>, isCollapsed: boolean): string =>
  isCollapsed
    ? translateMessage(
        {
          defaultMessage:
            '{lines, select, row {Expand row {first}} rows {Expand rows {first} to {last}} column {Expand column {first}} other {Expand columns {first} to {last}}}',
          id: 'cDM0L5QUGC',
        },
        {
          lines: lineSpanSelector(group),
          first: group.first,
          last: group.last,
        },
      )
    : translateMessage(
        {
          defaultMessage:
            '{lines, select, row {Collapse row {first}} rows {Collapse rows {first} to {last}} column {Collapse column {first}} other {Collapse columns {first} to {last}}}',
          id: 'BUNmXbBuQs',
        },
        {
          lines: lineSpanSelector(group),
          first: group.first,
          last: group.last,
        },
      );
