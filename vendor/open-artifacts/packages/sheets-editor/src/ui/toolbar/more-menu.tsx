import { Menu } from '../../kit/menu.tsx';
import { TEXT_TOGGLE_ICONS, MERGE_TOOL_ICONS, COLOR_TOOL_ICONS } from '../search-menu/bar-commands.tsx';
import type { ReactNode } from 'react';
import type { FontMark } from '../../state/initial-state.ts';
import type { FormatOfSelection } from '../../state/selection-seen.ts';
import type { FormatCommand } from '../../format/format-commands.ts';
import type { DecimalPlaceChange, DecimalPlaceChanges } from '../../format/decimal-places.ts';
import type { MergeAct } from '../../format/merge-cells.ts';
import type { ContextTool } from './context-tools.ts';
import type { ToolInBar } from './fold.tsx';
import type { IconName } from '../../kit/icon.tsx';
import * as React from 'react';
import { InFormatMenuContext } from '../toolbar-tooltip.tsx';
import { formatToggleShortcut, barSubmenu, AlignMenuItems, TextWrappingSubmenu, FontSizeMenu, HORIZONTAL_ALIGN_ICONS } from './text-menus.tsx';
import { textStyleLabel, sheetMessages } from '../../i18n/sheet-messages.ts';
import { MenuItemWithWhyOff } from '../menu-item-why-off.tsx';
import { whyNoDecimalStep, DECIMAL_STEP_ICONS } from './decimal-places.tsx';
import { fillOrCellColorLabel } from '../../i18n/format-labels.ts';
import { CONDITIONAL_FORMATTING_WORDS } from '../../messages/conditional-format.ts';
import { CHART_MESSAGES } from '../../charts/chart-words.ts';
/** A tool that, left off the bar, gets a row of its own in the more menu. */
export type FoldableTool =
  | 'fontSize'
  | 'bold'
  | 'italic'
  | 'underline'
  | 'strikethrough'
  | 'align'
  | 'textColor'
  | 'fillColor'
  | 'borders'
  | 'conditionalFormatting'
  | 'chart'
  | 'fewerDecimalPlaces'
  | 'moreDecimalPlaces'
  | 'mergeCells'
  | 'unmergeCells';
/** A tool whose row in the more menu opens its picker. */
export type ToolWithPicker = 'textColor' | 'fillColor' | 'borders' | 'conditionalFormatting' | 'chart';
/** A tool the more menu can show: a context tool left off the bar, or a foldable tool. */
export type MoreMenuTool = ContextTool | FoldableTool;
/** The tools of the more menu: those of the selection first, then the others. */
export interface MoreMenuTools {
  ofSelection: MoreMenuTool[];
  others: MoreMenuTool[];
}
/** What the more menu is worked out from. */
export interface MoreMenuState {
  folded: ContextTool[];
  withButton: ToolInBar[];
  isFontSizeUnderAlign: boolean;
  format: Pick<FormatOfSelection, 'shared' | 'togglesOn' | 'decimalPlaces'>;
  canUnmergeSelection: boolean;
  whyNoMerge: string | null;
}
export interface MoreToolsMenuProps extends MoreMenuState {
  rowWhileFolded: (tool: ContextTool) => ReactNode;
  onFormatChosen: (command: FormatCommand) => void;
  onMergeChangeChosen: (change: MergeAct) => void;
  onPickerAsked: (tool: ToolWithPicker, isByKey: boolean) => void;
  /** The rows that insert rows or columns, put first; `null` when the bar has them. */
  rowsThatInsertLines: ReactNode;
  whyNoChart: string | null;
  onSheetMenuAsked: (isByKey: boolean) => void;
  /** The tools that need one range are left out, as the selection has several. */
  isForOneRangeLeftOut?: boolean;
  /** The menu is of the bar shared by the cells and the sheet, whose rows show icons. */
  isOfSharedBar?: boolean;
  isChartOffered?: boolean;
}
/** The icon a row of the more menu shows. */
export interface MenuToolIcon {
  icon: IconName;
}
export function splitMoreMenuTools(
  folded: readonly ContextTool[],
  menuTools: readonly MoreMenuTool[],
  isFontSizeUnderAlign: boolean,
  leftOut: readonly MoreMenuTool[] = [],
): MoreMenuTools {
  return {
    ofSelection: folded.flatMap((tool) => {
      if (isInsertOrChipTool(tool)) return [];
      return !isFoldableTool(tool) || menuTools.includes(tool) ? [tool] : [];
    }),
    others: menuTools.filter(
      (tool) =>
        !folded.some((foldedTool) => foldedTool === tool) &&
        !(tool === 'fontSize' && isFontSizeUnderAlign) &&
        !leftOut.includes(tool),
    ),
  };
}
export function renderMoreMenu(
  {
    folded,
    rowWhileFolded,
    withButton,
    isFontSizeUnderAlign,
    format: { shared, togglesOn, decimalPlaces },
    canUnmergeSelection,
    whyNoMerge,
    onFormatChosen,
    onMergeChangeChosen,
    onPickerAsked,
    rowsThatInsertLines,
    isForOneRangeLeftOut = false,
    isOfSharedBar = false,
    whyNoChart,
    onSheetMenuAsked,
  }: MoreToolsMenuProps,
  leftOut: readonly MoreMenuTool[],
  isPolishOn = false,
) {
  let iconOf = (icon: IconName): Partial<MenuToolIcon> =>
    isOfSharedBar
      ? {
          icon,
        }
      : {};
  let toggleItem = (toggle: FontMark) =>
    <Menu.Item {...iconOf(TEXT_TOGGLE_ICONS[toggle].icon)} checked={togglesOn[toggle]} shortcut={formatToggleShortcut(toggle)} onClick={() =>
        onFormatChosen({
          toggle,
        })}>{textStyleLabel(toggle)}</Menu.Item>;
  let mergeItem = (change: MergeAct, whyOff: string | null) =>
    <MenuItemWithWhyOff {...iconOf(MERGE_TOOL_ICONS[change])} disabled={whyOff !== null} whyOff={whyOff} onClick={() => onMergeChangeChosen(change)}>{sheetMessages[change]()}</MenuItemWithWhyOff>;
  let decimalPlacesItem = (step: DecimalPlaceChange) =>
    <MenuItemWithWhyOff {...iconOf(DECIMAL_STEP_ICONS[step])} keepOpen disabled={decimalPlaces[step] === null} whyOff={whyNoDecimalStep(step, decimalPlaces)} onClick={() =>
        onFormatChosen({
          stepOfDecimalPlaces: step,
        })}>{step === 'more' ? sheetMessages.increaseDecimalPlaces() : sheetMessages.decreaseDecimalPlaces()}</MenuItemWithWhyOff>;
  let pickerItem = (tool: ToolWithPicker, label: string, whyOff: string | null = null) =>
    <MenuItemWithWhyOff {...iconOf(MORE_MENU_TOOL_ICONS[tool].icon)} disabled={whyOff !== null} whyOff={whyOff} onClick={(event) => {
        onPickerAsked(tool, event.detail === 0);
      }}>{label}</MenuItemWithWhyOff>;
  let itemOfTool = (tool: FoldableTool) => {
    switch (tool) {
      case 'fontSize':
        return <FontSizeMenu shared={shared} onChosen={onFormatChosen} hasIcon={isOfSharedBar} />;
      case 'bold':
      case 'italic':
      case 'underline':
      case 'strikethrough':
        return toggleItem(tool);
      case 'align':
        return <>{barSubmenu(
              sheetMessages.align(),
              null,
              <AlignMenuItems shared={shared} onChosen={onFormatChosen} hasRowsWithLists={false} />,
              iconOf(HORIZONTAL_ALIGN_ICONS.left),
            )}{isWrapTextNowhere(folded, withButton) &&
              <TextWrappingSubmenu shared={shared} onChosen={onFormatChosen} hasIcon={isOfSharedBar} />}</>;
      case 'textColor':
        return pickerItem(tool, sheetMessages.textColor());
      case 'fillColor':
        return pickerItem(tool, fillOrCellColorLabel(isPolishOn));
      case 'borders':
        return pickerItem(tool, sheetMessages.borders());
      case 'mergeCells':
        return mergeItem(tool, whyNoMerge);
      case 'unmergeCells':
        return mergeItem(tool, null);
      case 'conditionalFormatting':
        return pickerItem(tool, CONDITIONAL_FORMATTING_WORDS.conditionalFormatting());
      case 'chart':
        return pickerItem(tool, CHART_MESSAGES.insertChart(), whyNoChart);
      case 'fewerDecimalPlaces':
        return decimalPlacesItem('fewer');
      case 'moreDecimalPlaces':
        return decimalPlacesItem('more');
    }
  };
  let { ofSelection, others } = splitMoreMenuTools(
    folded,
    foldedToolsOf(withButton, {
      canMerge: whyNoMerge === null,
      canUnmerge: canUnmergeSelection,
    }),
    isFontSizeUnderAlign,
    leftOut,
  );
  let withoutOneRangeTools = (tools: MoreMenuTool[]) =>
    isForOneRangeLeftOut ? tools.filter((tool) => tool !== 'sum' && tool !== 'chart' && tool !== 'mergeCells') : tools;
  let withoutNumberFormats = (tools: MoreMenuTool[]) =>
    isOfSharedBar ? tools.filter((tool) => tool !== 'currency' && tool !== 'percent') : tools;
  return <>{rowsThatInsertLines}{rowsThatInsertLines !== null && <Menu.Separator />}{[ofSelection, others]
        .map(withoutOneRangeTools)
        .map(withoutNumberFormats)
        .map(
          (tools, index) =>
            tools.length > 0 &&
          (<React.Fragment key={index === 0 ? 'ofSelection' : 'others'}>{tools.map(
                  (tool) =>
                    (<React.Fragment key={tool}>{isFoldableTool(tool)
                          ? itemOfTool(tool)
                          : tool === 'wrapText'
                            ? <TextWrappingSubmenu shared={shared} onChosen={onFormatChosen} hasIcon={isOfSharedBar} />
                            : rowWhileFolded(tool)}</React.Fragment>),
                )}<Menu.Separator /></React.Fragment>),
      )}<Menu.Item {...iconOf(MORE_MENU_ITEM.icon)} onClick={(event) => {
          onSheetMenuAsked(event.detail === 0);
        }}>{sheetMessages.moreActions()}</Menu.Item></>;
}
export function MoreToolsMenu(props: MoreToolsMenuProps) {
  let [leftOut] = React.useState(() => toolsLeftOutOfMoreMenu(props.format.decimalPlaces, props.whyNoMerge));
  let leftOutNow: readonly MoreMenuTool[] = props.isChartOffered === false ? [...leftOut, 'chart'] : leftOut;
  return renderMoreMenu(props, leftOutNow, React.useContext(InFormatMenuContext));
}
export const TOOLS_WITH_PICKERS: ToolWithPicker[] = ['textColor', 'fillColor', 'borders', 'conditionalFormatting', 'chart'];

export const MORE_MENU_TOOL_ICONS: Record<ToolWithPicker, MenuToolIcon> = {
  textColor: {
    icon: COLOR_TOOL_ICONS.textColor,
  },
  fillColor: {
    icon: COLOR_TOOL_ICONS.fillColor,
  },
  borders: {
    icon: 'BorderAll',
  },
  conditionalFormatting: {
    icon: 'ConditionalFormat',
  },
  chart: {
    icon: 'Chart',
  },
};
export const submenuOrWhyOff = (label: string, whyOff: string | null, content: ReactNode, iconProps: Partial<MenuToolIcon> = {}) =>
  whyOff === null
    ? barSubmenu(label, null, content, iconProps)
    : <MenuItemWithWhyOff {...iconProps} disabled whyOff={whyOff}>{label}</MenuItemWithWhyOff>;
export const INSERT_OR_CHIP_TOOLS = {
  insertDropdown: true,
  insertPerson: true,
  insertDate: true,
  insertCheckbox: true,
  asDropdown: true,
  asCheckbox: true,
  insertRows: true,
  insertColumns: true,
};
export const FOLDABLE_TOOLS: FoldableTool[] = [
  'fontSize',
  'bold',
  'italic',
  'underline',
  'strikethrough',
  'align',
  'textColor',
  'fillColor',
  'borders',
  'conditionalFormatting',
  'chart',
  'fewerDecimalPlaces',
  'moreDecimalPlaces',
  'mergeCells',
  'unmergeCells',
];
export const foldedToolsOf = (withButton: readonly ToolInBar[], { canMerge, canUnmerge }: { canMerge: boolean; canUnmerge: boolean }) =>
  FOLDABLE_TOOLS.filter((tool) => {
    if (tool === 'mergeCells' && canUnmerge) return canMerge;
    if (tool === 'unmergeCells' && !canUnmerge) return false;
    return !withButton.includes(tool === 'strikethrough' ? 'underline' : tool);
  });
export const isFoldableTool = (tool: MoreMenuTool): tool is FoldableTool => FOLDABLE_TOOLS.some((foldable) => foldable === tool);
export const isInsertOrChipTool = (tool: MoreMenuTool) => tool in INSERT_OR_CHIP_TOOLS;

export const MORE_MENU_ITEM: MenuToolIcon = {
  icon: 'DotsHorizontal',
};
export const toolsLeftOutOfMoreMenu = ({ whyNeither }: DecimalPlaceChanges, whyNoMerge: string | null): FoldableTool[] => [
  ...(whyNeither === 'noNumbers' || whyNeither === 'dropdownOrCheckbox' ? (['fewerDecimalPlaces', 'moreDecimalPlaces'] as const) : []),
  ...(whyNoMerge === null ? [] : (['mergeCells'] as const)),
];
export const isWrapTextNowhere = (folded: readonly ContextTool[], withButton: readonly ToolInBar[]) =>
  !folded.includes('wrapText') && !withButton.includes('wrapText');

export const HAS_GIVEN_UP_WORDS_ATTRIBUTE = 'data-has-given-up-words';

export const FOOT_ROOM_OF_SIDE_CARD_PROPERTY = '--sheet-foot-room-of-side-card';

export const SIDE_CARD_ROOM_CHANGED_EVENT = 'sheetroomofsidecardchanged';
