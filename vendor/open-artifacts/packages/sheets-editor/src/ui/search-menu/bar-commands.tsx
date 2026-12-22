import { sheetMessages } from '../../i18n/sheet-messages.ts';
import { insertColumnsLeftLabel, insertColumnsRightLabel, insertRowsAboveLabel, insertRowsBelowLabel, columnsLeftLabel, columnsRightLabel, rowsAboveLabel, rowsBelowLabel } from '../../i18n/grid-action-labels.ts';
import type { ReactNode } from 'react';
import type { IconName } from '../../kit/icon.tsx';
import type { FormatOfSelection } from '../../state/selection-seen.ts';
import type { CheckboxesToSet, FontMark } from '../../state/initial-state.ts';
import type { SortPaneAsked } from '../../state/event-reducer.ts';
import type { FiguresOfNumbers } from '../../state/figures-of-selection.ts';
import type { FormatCommand } from '../../format/format-commands.ts';
import type { BorderChoice, BorderLine } from '../../format/borders.ts';
import type { MergeAct } from '../../format/merge-cells.ts';
import type { InsertLinesCommand } from '../../edits/insert-lines.ts';
import type { CellControlInPlaceOfFormat, CellControlInsertChoice } from '../../format/number-format-search.tsx';
import type { ColorProperty } from '../../i18n/format-labels.ts';
import type { ContextTool, ContextToolsShape } from '../toolbar/context-tools.ts';
/** A picker of the toolbar that a command of the search menu opens. */
export type BarPicker = 'textColor' | 'fillColor' | 'borders' | 'conditionalFormatting' | 'chart' | 'sort';
/** What the toolbar shows, which the search menu offers as commands. */
export interface SearchMenuBarState {
  whyNoToolForCells: string | null;
  formatOfSelection: FormatOfSelection;
  sectionShows: ContextToolsShape;
  isSortAndFilterOnBar: boolean;
  arePeopleSelected: boolean;
  selectedRowCount: number;
  selectedColumnCount: number;
  canMergeSelection: boolean;
  canUnmergeSelection: boolean;
  areGridlinesHidden: boolean;
  borderPen: BorderLine;
  isOneRangeNeeded: boolean;
  whyNoChart: string | null;
  canWriteFigures: boolean;
  isPaneOfDropdownOpen: boolean;
  inserts: readonly CellControlInsertChoice[];
}
/** What the commands of the toolbar do when they are taken in the search menu. */
export interface SearchMenuBarActions {
  onFormatChosen: (format: FormatCommand) => void;
  onBordersChosen: (choice: BorderChoice) => void;
  onMergeChangeChosen: (act: MergeAct) => void;
  onCheckboxesSet: (isChecking: boolean) => void;
  onSheetChangeChosen: (change: InsertLinesCommand) => void;
  onFigureChosen: (figure: keyof FiguresOfNumbers) => void;
  onSortPaneAsked: (of: SortPaneAsked['of']) => void;
  onPaneOfDropdownAsked: () => void;
  onInsertChosen: (what: CellControlInPlaceOfFormat) => void;
  onBorderPenChanged: (change: Partial<BorderLine>) => void;
  onGridlinesToggled: () => void;
  onLocaleAsked: () => void;
  onTimeZoneAsked: () => void;
  onPickerAsked: (picker: BarPicker) => void;
}
/** A picker of the toolbar, as the command that opens it shows it. */
interface PickerToOpen {
  tool: BarPicker;
  label: string;
  icon: IconName | ReactNode;
}
/** Whether the functions can be put in the active cell now. */
export interface FunctionCommandsState {
  canEdit: boolean;
  isEntryOpen: boolean;
}
/** What a function command does when it is taken. */
export interface FunctionCommandsActions {
  onFunctionChosen: (name: string) => void;
}
/** A tool that sets every checkbox of the selection, or clears them. */
export interface CheckboxSettingTool {
  isChecking: boolean;
  icon: IconName;
  inWords: () => string;
  whyNot: (checkboxes: CheckboxesToSet) => string | null;
}
/** A row or column insert of the toolbar. */
export interface InsertLinesTool {
  change: InsertLinesCommand;
  icon: IconName;
  inWords: (count: number) => string;
  /** The words of the insert as a row of a list that already says what is inserted. */
  inListInWords: (count: number) => string;
}
/** The two inserts of rows, or of columns, the toolbar offers. */
export interface InsertRowsOrColumnsTools {
  of: 'columns' | 'rows';
  insert: 'insertColumns' | 'insertRows';
  first: InsertLinesTool;
  second: InsertLinesTool;
}
export const TEXT_TOGGLE_ICONS: Record<FontMark, { icon: IconName }> = {
  bold: {
    icon: 'TextBold',
  },
  italic: {
    icon: 'TextItalics',
  },
  underline: {
    icon: 'TextUnderline',
  },
  strikethrough: {
    icon: 'Strikethrough',
  },
};
export const COLOR_TOOL_ICONS: Record<ColorProperty, IconName> = {
  textColor: 'TextT',
  fillColor: 'PaintBucket',
};
export const MERGE_TOOL_ICONS: Record<MergeAct, IconName> = {
  mergeCells: 'TableCellsMerge',
  unmergeCells: 'TableCellSplit',
};
export const CHECKBOX_SETTING_TOOLS: Record<'checkAll' | 'uncheckAll', CheckboxSettingTool> = {
  checkAll: {
    isChecking: true,
    icon: 'Check',
    inWords: sheetMessages.checkAll,
    whyNot({ isAnyToCheck, isAnyUncheckedByFormula }) {
      if (isAnyToCheck) return null;
      return isAnyUncheckedByFormula ? sheetMessages.formulasSetWhatIsLeft() : sheetMessages.nothingToCheck();
    },
  },
  uncheckAll: {
    isChecking: false,
    icon: 'X',
    inWords: sheetMessages.uncheckAll,
    whyNot({ isAnyToUncheck, isAnyCheckedByFormula }) {
      if (isAnyToUncheck) return null;
      return isAnyCheckedByFormula ? sheetMessages.formulasSetWhatIsLeft() : sheetMessages.nothingToUncheck();
    },
  },
};
export const INSERT_ROW_COLUMN_TOOLS: InsertRowsOrColumnsTools[] = [
  {
    of: 'columns',
    insert: 'insertColumns',
    first: {
      change: 'insertColumnLeft',
      icon: 'TableColumnInsertLeft',
      inWords: insertColumnsLeftLabel,
      inListInWords: columnsLeftLabel,
    },
    second: {
      change: 'insertColumnRight',
      icon: 'TableColumnInsertRight',
      inWords: insertColumnsRightLabel,
      inListInWords: columnsRightLabel,
    },
  },
  {
    of: 'rows',
    insert: 'insertRows',
    first: {
      change: 'insertRowAbove',
      icon: 'TableRowInsertAbove',
      inWords: insertRowsAboveLabel,
      inListInWords: rowsAboveLabel,
    },
    second: {
      change: 'insertRowBelow',
      icon: 'TableRowInsertBelow',
      inWords: insertRowsBelowLabel,
      inListInWords: rowsBelowLabel,
    },
  },
];

export let MOST_SUMMARY_ASKS_IN_VAIN = 2;
export const INSERT_TOOL_OF_CELL_CONTROL: Record<CellControlInPlaceOfFormat, ContextTool> = {
  dropdown: 'insertDropdown',
  person: 'insertPerson',
  date: 'insertDate',
  checkbox: 'insertCheckbox',
};
