import type { MenuCommand } from '../search-menu/matching.ts';
import type { PageView } from '../../view/page-view.ts';
import type { OwnFilterByCellChosen, SheetChange, SortPaneAsked } from '../../state/event-reducer.ts';
import type { FormatCommand } from '../../format/format-commands.ts';
import type { PasteAsked, WhatLastPutHereHolds } from '../../clipboard/page-clipboard.ts';
import type { KeyInstead } from '../../i18n/notice-labels.ts';
import type { LinesAxisName } from '../../grid/geometry.ts';
/** What the cell menu offers, as the page sees it, and what it does when a command is chosen. */
export interface CellMenuCommandsProps
  extends Pick<
    PageView,
    | 'selectionIsOf'
    | 'selectedRowCount'
    | 'selectedColumnCount'
    | 'selectedCellCount'
    | 'rowCountToSize'
    | 'columnCountToSize'
    | 'isOneRangeNeeded'
    | 'canMergeSelection'
    | 'canUnmergeSelection'
    | 'canMoveSelectionBack'
    | 'canMoveSelectionOn'
    | 'freezeChoices'
    | 'groupChoices'
    | 'canDeleteSelectedRows'
    | 'canDeleteSelectedColumns'
    | 'areWholeRowsSelected'
    | 'areWholeColumnsSelected'
    | 'columnToSortBy'
    | 'canSortSelectedRange'
    | 'canSortTableAtCell'
    | 'formatOfSelection'
    | 'ownFilterOffers'
    | 'formatAsTableOffer'
    | 'linkByHandOffered'
    | 'doesKeyOpenLinkForm'
    | 'isCommentOffered'
  > {
  linkUrl: PageView['linkOfActiveCell'];
  linkInWordsUrl: PageView['linkOfActiveCell'];
  heldToPaste: WhatLastPutHereHolds | null;
  keyThatPastes: KeyInstead;
  areDropdownsSelected: boolean;
  isCellHistoryOffered: boolean;
  iconOfChange(change: SheetChange): MenuCommand['icon'];
  onChangeChosen(change: SheetChange): void;
  onSortPaneAsked(of: SortScope): void;
  onFreezeChosen(lines: LinesAxisName, count: number): void;
  onLinkOpened(url: NonNullable<PageView['linkOfActiveCell']>): void;
  onLinkCopied(url: NonNullable<PageView['linkOfActiveCell']>): void;
  onLinkFormAsked(): void;
  onCopyOrCutChosen(asked: 'copy' | 'cut'): void;
  onPasteChosen(asked: PasteAsked): void;
  onCommentChosen(): void;
  onClearChosen(): void;
  onSortAndFilterAsked(): void;
  onOwnFilterByCellChosen(keeps: OwnFilterByCellChosen['keeps']): void;
  onOwnFilterRemoved(tableKey: string): void;
  onFormatAsTableChosen(isOn: boolean): void;
  onFormatChosen(choice: FormatCommand): void;
  onConditionalFormatsAsked(askedFrom: 'menu'): void;
  onCellHistoryAsked(): void;
  isActiveCellOfPivotTable: boolean;
  onPivotTableAsked(): void;
  onProtectionAsked(): void;
  onNamedRangesAsked(isNaming: boolean): void;
  /** The label of the reset of the selection to its defaults, or null when there is none to reset. */
  labelOfReset: string | null;
  onDefaultsAsked(kind: 'resetToDefaultChosen' | 'saveAsDefaultChosen' | 'defaultAndLimitsAsked' | 'changedCellsAsked'): void;
}
/** Where a sort goes: the whole sheet's table, or the selected range alone. */
export type SortScope = SortPaneAsked['of'];
/** What a sheet change's command may carry besides its id, label, icon and run. */
type ChangeCommandParts = Partial<Pick<MenuCommand, 'actsOn' | 'keys' | 'isWeighty' | 'whyNot'>>;
/** How merged commands run: as from the cell menu, or as from the bar. */
export interface MergedCommandsRun {
  runsAs: 'menu' | 'bar';
}
/** The sheet changes that group, ungroup, collapse and expand rows or columns. */
export interface GroupChanges {
  group: SheetChange;
  ungroup: SheetChange;
  collapse: SheetChange;
  expand: SheetChange;
  hide: SheetChange;
}
export const GROUP_CHANGES: Record<LinesAxisName, GroupChanges> = {
  rows: {
    group: 'groupRows',
    ungroup: 'ungroupRows',
    collapse: 'collapseRows',
    expand: 'expandRows',
    hide: 'hideRows',
  },
  columns: {
    group: 'groupColumns',
    ungroup: 'ungroupColumns',
    collapse: 'collapseColumns',
    expand: 'expandColumns',
    hide: 'hideColumns',
  },
};
