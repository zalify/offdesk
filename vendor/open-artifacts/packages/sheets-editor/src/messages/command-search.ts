import { translateMessage } from '../i18n/messages.ts';
export const menuMatchCountChooseRowWords = (count: number, rowLabel: string): string =>
  translateMessage(
    {
      defaultMessage:
        '{count, plural, =0 {No matches. Press Enter to choose {row}.} one {# match. Press Enter to choose {row}.} other {# matches. Press Enter to choose {row}.}}',
      id: 'ifGhEIViDK',
    },
    {
      count,
      row: rowLabel,
    },
  );
/** The commands the menu search finds by other words too. */
export type CommandWithSynonyms =
  | 'comment'
  | 'sortAndFilter'
  | 'cellHistory'
  | 'pivotTable'
  | 'namedRanges'
  | 'changedCells'
  | 'copy'
  | 'cut'
  | 'paste'
  | 'mergeCells'
  | 'unmergeCells'
  | 'deleteRows'
  | 'deleteColumns'
  | 'insertRowAbove'
  | 'insertColumnLeft'
  | 'clearFormatting'
  | 'openLink'
  | 'copyLinkAddress'
  | 'linkByHand'
  | 'pasteValuesOnly'
  | 'insertRowBelow'
  | 'insertColumnRight'
  | 'moveRowsUp'
  | 'moveRowsDown'
  | 'moveColumnsLeft'
  | 'moveColumnsRight'
  | 'clearContents'
  | 'resizeRows'
  | 'resizeColumns'
  | 'groupLines'
  | 'ungroupLines'
  | 'collapseGroups'
  | 'expandGroups'
  | 'sortAscending'
  | 'sortDescending'
  | 'customSort'
  | 'freezeRows'
  | 'freezeColumns'
  | 'unfreezeRows'
  | 'unfreezeColumns'
  | 'convertTexts'
  | 'formatAsTable'
  | 'conditionalFormatting'
  | 'nameRange'
  | 'defaultAndLimits'
  | 'saveAsDefault'
  | 'resetToDefault'
  | 'protect';
