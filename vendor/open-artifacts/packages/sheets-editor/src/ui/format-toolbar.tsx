import { Menu } from '../kit/menu.tsx';
import { Popover } from '../kit/popover.tsx';
import { Toolbar } from '../kit/toolbar.tsx';
import { Button } from '../kit/button.tsx';
import { Icon } from '../kit/icon.tsx';
import * as React from 'react';
import type { Color, SharedCellFormat } from '@openartifactsai/sheets-core';
import type { IconName } from '../kit/icon.tsx';
import type { MenuOpenType, MenuPopupProps } from '../kit/menu.tsx';
import type { MenuToolIcon } from './toolbar/more-menu.tsx';
import type { PopupPadding } from '../kit/popup-frame.tsx';
import type { TooltipSide } from '../kit/tooltip.tsx';
import type { CaretTarget } from '../tables/own-filter-bar-view.tsx';
import type { MenuOpenChange } from './sheet-tabs/add-sheet.tsx';
import type { MenuField } from './menu-with-field.tsx';
import type { FoundWords } from './search-announcer.tsx';
import type { ToolTriggerHandlers } from './toolbar-tooltip.tsx';
import type { ActHoldHandlers, CustomFormatInList } from '../format/custom-format-row.tsx';
import type { ColorProperty, ColorSetBy } from '../i18n/format-labels.ts';
import type { ColorPickerChoices } from '../view/page-view.ts';
import type { FormatOfSelection } from '../state/selection-seen.ts';
import type { FontMark } from '../state/initial-state.ts';
import type { FiguresOfNumbers } from '../state/figures-of-selection.ts';
import type { FormatCommand } from '../format/format-commands.ts';
import type { BorderChoice, BorderLine } from '../format/borders.ts';
import type { MergeAct } from '../format/merge-cells.ts';
import type { InsertLinesCommand } from '../edits/insert-lines.ts';
import type { CellControlInPlaceOfFormat, CellControlInsertChoice, WorkbookInFormatMenu } from '../format/number-format-search.tsx';
import type { BarPicker, InsertRowsOrColumnsTools } from './search-menu/bar-commands.tsx';
import type { ContextTool, ContextToolsShape } from './toolbar/context-tools.ts';
import type { BesideTool, ToolOfBarLine } from './toolbar/fold.tsx';
import type { DockedBarChoice } from './docked-bar.tsx';
import type { ColorOfCells, ColorsOfCells } from '../grid/cells-behind-bars.ts';
import type { PaintPair, StyleWithVariables } from '../grid/cell-drawing.tsx';
import type { MenuTriggerButtonProps } from './menu-trigger.tsx';
import { usePopupRoomAtFoot, popupPropsUnderHeader, FUNCTION_LIST_POPUP_OFFSET } from '../shell/bottom-insets.ts';
import { menuTakesCaretOnSmallTouch, menuTakesInitialCaret } from './menu-initial-focus.ts';
import { useCoarsePointerMedia } from '../app/media-queries.ts';
import { isGridOrGridPopupTrigger } from '../dom/grid-role.ts';
import { MODIFIER_KEYS } from '../state/escape.ts';
import { useToolbarArrowKeysHint } from './toolbar/keys-hint.tsx';
import { ToolbarTooltip, InFormatMenuContext } from './toolbar-tooltip.tsx';
import { CONTEXT_BAR_PART_ATTRIBUTE } from './toolbar-tooltip-values.ts';
import { TypedSearchAnnouncer } from './search-announcer.tsx';
import { preventMouseDownDefault } from './dom-events.ts';
import { blockRepeatedEnterOrSpace, Layers, useLayerFocusContext } from './repeated-key-guards.tsx';
import type { LayerFocusGiveBack } from './repeated-key-guards.tsx';
import { alignPopupToBarTray, barTrayHeight } from '../kit/bar-tray.ts';
import { MenuWithField } from './menu-with-field.tsx';
import { isAddressComposing } from './address-field.tsx';
import { useBarIcon, BarIconButton, useCoarseBarIconSize, BarSeparator, barIconSizeOrMedium } from './bar-buttons.tsx';
import { SplitTool } from './split-tool.tsx';
import { disabledWithWhyNot } from './why-not.tsx';
import { MenuTriggerButton } from './menu-trigger.tsx';
import { usePopupGivenUpOnBlur } from './popup-given-up-on-blur.ts';
import { sheetMessages, textStyleLabel, customSortLabel } from '../i18n/sheet-messages.ts';
import { numberFormatChoiceLabel, bordersButtonLabel, textWrappingButtonLabel, fillOrCellColorLabel, colorToolLabel, toolSetByLabel, setByLabel, toolMixedLabel } from '../i18n/format-labels.ts';
import { COLOR_POPUP_PADDING, SheetColorPicker } from '../format/color-picker.tsx';
import { COLOR_TOOL_ICONS, MERGE_TOOL_ICONS, INSERT_ROW_COLUMN_TOOLS, CHECKBOX_SETTING_TOOLS, TEXT_TOGGLE_ICONS, INSERT_TOOL_OF_CELL_CONTROL } from './search-menu/bar-commands.tsx';
import { fillPaintStyle } from '../grid/cell-drawing.tsx';
import { NoFillSlash } from '../format/color-picker/swatches.tsx';
import { shownCellColor, PAGE_TEXT_COLORS } from '../format/cell-colors.ts';
import { NO_COLOR } from '../model/colors.ts';
import { useBarTooltipSide, DecimalPlacesButton } from './toolbar/decimal-places.tsx';
import { useFoldedTools, TOOLS_OF_BAR, TOOLBAR_LINES, toolNeighbours, BarTool, BAR_FORM_ATTRIBUTE, barForm, BarToolsProvider, foldedToolbarItems } from './toolbar/fold.tsx';
import { useSwipedToolRow } from './toolbar/swiped-row.ts';
import { contextToolSlotCount, contextToolsThatFit, CONTEXT_TOOLS_IN_ORDER, contextToolsWithRoom, useContextBarRows, contextToolsFolded, contextToolRoomOf } from './toolbar/context-tools.ts';
import { cellControlsInMenuOrder, numberFormatIconOf, NumberFormatMenuItems, SheetSettingsMenuItems, CONTEXT_TOOL_OF_CELL_CONTROL, CELL_CONTROL_ICONS } from './toolbar/number-format-menu.tsx';
import type { CellTypeOptions } from './toolbar/number-format-menu.tsx';
import { cellTypeOfChoice } from '../format/number-format-choices.ts';
import { CustomFormatListAnnouncer, customFormatListOf } from '../format/custom-format-row.tsx';
import { numberFormatSearchField } from '../format/number-format-search.tsx';
import { useFontSizeField } from './toolbar/font-size-field.tsx';
import { TOOLS_WITH_PICKERS, submenuOrWhyOff, MoreToolsMenu } from './toolbar/more-menu.tsx';
import { oneRangeActOfCommand } from '../selection/several-ranges.ts';
import { oneRangeNeededText } from '../i18n/notice-labels.ts';
import { SUM_BAR_AGGREGATES } from '../state/transitions.ts';
import { figureNameLabel, insertLinesLabel } from '../i18n/grid-action-labels.ts';
import { MenuItemWithWhyOff } from './menu-item-why-off.tsx';
import { isSameRoundedFormat } from '../format/toolbar-choices.ts';
import { sortAndFilterMessages } from '../tables/sort-filter-labels.ts';
import { CHART_MESSAGES } from '../charts/chart-words.ts';
import { toolUnavailableText } from '../i18n/chip-labels.ts';
import { DockedBarChoices } from './docked-bar.tsx';
import {
  formatToggleShortcut,
  TEXT_ALIGN_ICONS,
  AlignMenuItems,
  FontSizeItems,
  isWrapTextOn,
  wrapTextToggled,
  TextWrappingItems,
} from './toolbar/text-menus.tsx';
import { textWrappingOf } from '../grid/text-overflow.ts';
import { Separator } from '../kit/separator.tsx';
import { summarizeAreaBorders } from '../grid/borders.ts';
import { BordersOfBlockIcon, BordersPicker, BorderPenRow } from '../format/borders-picker.tsx';
import { CONDITIONAL_FORMATTING_WORDS } from '../messages/conditional-format.ts';
import { numberFormatButtonLabel, fontSizeButtonLabel, fontSizeText } from '../i18n/menu-labels.ts';
import { DECIMAL_PLACE_CHANGES } from '../format/decimal-places.ts';
/** How a toolbar menu or popover was opened, as its `initialFocus` is told. */
export type PopupOpenType = MenuOpenType | 'touch' | 'pen';
/** What the root of a menu or popover tells when it opens or shuts. */
export interface PopupOpenChangeDetails {
  reason: string;
  event: Event;
}
/** What a menu or popover of the toolbar needs to decide where the caret goes when it opens and shuts. */
export interface ToolbarPopupFocusAsked {
  isOpen: boolean;
  side: TooltipSide;
  onOpenChange: MenuOpenChange;
  /** Whether what was chosen opens a list under the cell, which then takes the caret. */
  opensListUnderCell?: () => boolean;
  /** Opening by a press lends the caret to the menu when it would go back to the cells, so keys go to the menu; Tab shuts it and the caret goes back to the button. */
  takesKeysAtPress?: boolean;
  toolbar: React.RefObject<HTMLElement | null>;
  anchor?: React.RefObject<HTMLElement | null>;
  isAskedByKey?: () => boolean;
  isAskedByKeyFromCells?: () => boolean;
  takesCaretAtOnce?: boolean;
  isMenu?: boolean;
}
/** What a popup is told of where it is placed when it works out how far it stands off its button. */
export interface PopupPlacedData {
  align: 'start' | 'center' | 'end';
  positioner: {
    width: number;
  };
}
/** The field of a toolbar menu, before the menu adds what only it knows. */
export interface ToolbarMenuField extends Omit<MenuField, 'takesCaretAtFirst' | 'onShutByEnter'> {
  /** What is said of the rows found for the typed text, with their count or without. */
  saidOf: (typed: string, isCounted: boolean) => FoundWords;
  handlers?: ActHoldHandlers;
  /** Takes a key before the menu does; true when it did. */
  takeKeyFirst?: (event: React.KeyboardEvent) => boolean;
}
export interface ToolbarMenuProps extends Omit<ToolbarPopupFocusAsked, 'takesCaretAtOnce' | 'isMenu'> {
  button: React.ReactElement<ToolTriggerHandlers>;
  /** The name the tooltip of the button shows, or null for no tooltip. */
  tooltip: string | null;
  isTooltipShut?: boolean;
  tooltipSide?: TooltipSide;
  /** Names the menu for readers, when its button does not. */
  name?: string;
  placedBy?: Pick<MenuPopupProps, 'align' | 'anchor'>;
  isOfContextBar?: boolean | 'more';
  field?: ToolbarMenuField;
  children: React.ReactNode;
}
export interface SplitToolButtonProps extends Omit<ToolbarMenuProps, 'button' | 'tooltip' | 'isTooltipShut' | 'placedBy' | 'isOfContextBar' | 'field'> {
  icon: IconName;
  label: string;
  shortcut?: string;
  pressed?: boolean;
  whyNot: string | null;
  /** The caret goes back to the sheet once a row of the list is chosen. */
  leavesFocusToSheet?: boolean;
  onPress: () => void;
  listLabel: string;
}
export interface ToolbarPopoverProps extends Omit<ToolbarPopupFocusAsked, 'isMenu'> {
  name: string;
  buttonLabel: string;
  icon: IconName | React.ReactElement;
  whyNot: string | null;
  isLit?: boolean;
  padding?: PopupPadding;
  tooltipSide?: TooltipSide;
  children: React.ReactNode;
}
export interface ColorToolPopoverProps extends Omit<ToolbarPopoverProps, 'name' | 'buttonLabel' | 'icon' | 'padding' | 'children'> {
  property: ColorProperty;
  /** The button shows a square of the color, not the tool's icon over a bar of it. */
  isSquare: boolean;
  shared: SharedCellFormat;
  /** The two fills of a selection that has two, shown as halves of the square. */
  twoFills: FormatOfSelection['twoFills'];
  colorsThatWin: ColorsOfCells | null;
  /** Opens what sets the color that wins: the rules of conditional formatting, or the options of the dropdown. */
  onWhatWinsAsked: (by: ColorOfCells['by']) => void;
  whatColorPickerShows: () => ColorPickerChoices;
  onChosen: (color: Color) => void;
}
export interface ToolsGroupProps {
  isInSharedBar: boolean;
  label: string;
  ref?: React.Ref<HTMLDivElement>;
  children: React.ReactNode;
}
export interface HideableBarToolProps {
  isShown: boolean;
  hasNoButtonWhileHidden?: boolean;
  children: React.ReactNode;
}
export interface MergeCellsButtonProps {
  change: MergeAct;
  whyNot: string | null;
  onChosen: (change: MergeAct) => void;
}
export interface MoreOfRowCaretProps {
  at: 'start' | 'end';
}
/** The line drawn with the text, which shares one tool on the bar. */
export type LineOfTextMark = Extract<FontMark, 'underline' | 'strikethrough'>;
/** How a picker of the toolbar was asked for from the cells' menu, if it was. */
export type PickerAskedInCellsMenuBy = 'key' | 'pointer' | null;
export interface FormattingToolbarProps {
  ref?: React.Ref<HTMLDivElement>;
  whyNoToolForCells: string | null;
  formatOfSelection: FormatOfSelection;
  sectionShows: ContextToolsShape;
  onSectionRestedOn: (isRestedOn: boolean) => void;
  arePeopleSelected: boolean;
  selectedRowCount: number;
  selectedColumnCount: number;
  canMergeSelection: boolean;
  canUnmergeSelection: boolean;
  isOneRangeNeeded: boolean;
  /** What colors cells of the selection in place of their own fill or text color, for the color tools to tell. */
  colorsThatWin: ColorsOfCells;
  onMergeChangeChosen: (change: MergeAct) => void;
  onCheckboxesSet: (isChecking: boolean) => void;
  onSheetChangeChosen: (change: InsertLinesCommand) => void;
  canWriteFigures: boolean;
  onFigureChosen: (figure: keyof FiguresOfNumbers) => void;
  isPaneOfDropdownOpen: boolean;
  canDropdownBeRemoved: boolean;
  onPaneOfDropdownAsked: () => void;
  /** The menu of the bar that is open, by its tool. */
  openMenu: string | null;
  isSwipedRow: boolean;
  isPolishOn?: boolean;
  /** Tells whether the words of the ask-the-agent button have room on the bar; not given when they cannot be dropped. */
  onRoomForWordsOfAskAgent?: (hasRoom: boolean) => void;
  /** How many places the bar shares with the page's own tools, or null when it has a bar of its own. */
  placesInSharedBar?: number | null;
  /** Sorts the sheet by the column chosen for it, or null when there is none. */
  onSortOfSheetAsked: (() => void) | null;
  isEntryOpen: boolean;
  isSheetMenuOpen: boolean;
  onFormatChosen: (command: FormatCommand) => void;
  onChosenByOwnTool: (format: 'currency' | 'percent') => void;
  workbookInFormatMenu: WorkbookInFormatMenu;
  formatInList: CustomFormatInList;
  borderPen: BorderLine;
  onBordersChosen: (choice: BorderChoice) => void;
  onBorderPenChanged: (change: Partial<BorderLine>) => void;
  areGridlinesHidden: boolean;
  onGridlinesToggled: () => void;
  whatColorPickerShows: () => ColorPickerChoices;
  onMenuOpenChange: (menu: string, isOpen: boolean, event: Event | null) => void;
  howPickerWasAskedInCellsMenu: () => PickerAskedInCellsMenuBy;
  onSheetMenuAsked: (button: HTMLElement, isByKey: boolean) => void;
  areConditionalFormatsOpen: boolean;
  onConditionalFormatsAsked: (by: 'button' | 'menu') => void;
  isPickerAskedByKeyRef: React.RefObject<boolean>;
  cardOfConditionalFormats: React.ReactNode;
  cardOfChart: React.ReactNode;
  cardOfSortAndFilter: React.ReactNode;
  isSortAndFilterOnBar: boolean;
  isChartOffered: boolean;
  whyNoChart: string | null;
  onKeyDown: React.KeyboardEventHandler<HTMLDivElement>;
  comment?: React.ReactNode;
  inserts: CellControlInsertChoice[];
  onInsertChosen: (what: CellControlInPlaceOfFormat) => void;
}
export let insertColumnsTool: InsertRowsOrColumnsTools;
export let insertRowsTool: InsertRowsOrColumnsTools;
export function ToolbarMenu({
  isOpen,
  button,
  tooltip,
  isTooltipShut = false,
  side,
  tooltipSide = side,
  placedBy,
  name,
  isOfContextBar,
  field,
  children,
  ...rest
}: ToolbarMenuProps) {
  let isPointerCoarse = useCoarsePointerMedia();
  let {
    timesLeftOpen,
    onRootOpenChange,
    wasOpenedByKey,
    isLentAtPress,
    aboveComposer,
    ...focusProps
  } =
    useFormatToolbarPopup({
    isOpen,
    side,
    ...rest,
    ...(field !== undefined && {
      takesCaretAtOnce: !isPointerCoarse,
      isMenu: true,
    }),
  });
  let popupProps = {
    side,
    ...aboveComposer,
    ...placedBy,
    ...(name !== undefined && {
      'aria-label': name,
    }),
    ...focusProps,
    [CONTEXT_BAR_PART_ATTRIBUTE]: isOfContextBar,
  };
  let typed = field?.typed ?? '';
  let [shownTyped, setShownTyped] = React.useState(typed);
  if (isOpen && shownTyped !== typed) setShownTyped(typed);
  return <Menu.Root key={timesLeftOpen} modal={false} open={isOpen} onOpenChange={
        onRootOpenChange
      } onOpenChangeComplete={(isNowOpen) => {
        if (!isNowOpen) setShownTyped('');
      }}>{field !== undefined &&
          <TypedSearchAnnouncer typed={field.typed} found={(isNotComposing) => isOpen && field.saidOf(field.typed, isNotComposing)} />}{tooltip === null
          ? button
          : <ToolbarTooltip name={tooltip} side={tooltipSide} isShut={isOpen || isTooltipShut}>{button}</ToolbarTooltip>}{field === undefined
          ? <Layers.Menu {...popupProps} onMouseDown={preventMouseDownDefault} onKeyDownCapture={(event) => {
                blockRepeatedEnterOrSpace(event);
                if (!isLentAtPress()) return;
                if (event.key !== 'Tab') return;
                event.preventDefault();
                event.stopPropagation();
                rest.onOpenChange(false, null);
              }}>{children}</Layers.Menu>
          : (<MenuWithField {...popupProps} field={{
                ...field,
                renderRowsFor: (typedNow: string, ...restArgs: []) =>
                  field.renderRowsFor(isOpen ? typedNow : shownTyped, ...restArgs),
                takesCaretAtFirst: isOpen,
                onShutByEnter: () => rest.onOpenChange(false, null),
              }} onMouseDownCapture={(event) => {
                if (event.target instanceof HTMLInputElement) event.stopPropagation();
              }} onKeyDownCapture={(event) => {
                if (field.takeKeyFirst?.(event) === true) {
                  event.preventDefault();
                  event.stopPropagation();
                  return;
                }
                blockRepeatedEnterOrSpace(event);
                if (isAddressComposing(event.nativeEvent)) return;
                let clearsTyped = event.key === 'Escape' && field.typed.trim() !== '';
                let leavesByTab = event.key === 'Tab' && !wasOpenedByKey();
                if (!clearsTyped && !leavesByTab) return;
                event.preventDefault();
                event.stopPropagation();
                if (leavesByTab) {
                  rest.onOpenChange(false, null);
                  return;
                }
                field.onTyped('');
                event.currentTarget.querySelector('input')?.focus({
                  preventScroll: true,
                });
              }}>{children}</MenuWithField>)}</Menu.Root>;
}
export function SplitToolButton({
  icon,
  label,
  shortcut,
  pressed,
  whyNot,
  leavesFocusToSheet,
  onPress,
  listLabel,
  side,
  tooltipSide = side,
  children,
  ...rest
}: SplitToolButtonProps) {
  let anchorRef = React.useRef<HTMLElement | null>(null);
  let setAnchor = React.useCallback((element: HTMLElement | null) => {
    anchorRef.current = element;
  }, []);
  let iconOf = useBarIcon();
  let hasFace = !useCoarsePointerMedia() || whyNot !== null;
  return <SplitTool ref={setAnchor} label={label} hasFace={hasFace}>{hasFace &&
        (<ToolbarTooltip name={label} shortcut={shortcut} side={tooltipSide} isShut={rest.isOpen || whyNot !== null}><Button variant="ghost" iconOnly icon={iconOf(icon, pressed)} aria-label={label} tooltip={false} {...(shortcut !== undefined && {
              shortcut,
            })} {...(pressed !== undefined && {
              pressed,
            })} {...disabledWithWhyNot(label, whyNot, tooltipSide)} onClick={onPress} /></ToolbarTooltip>)}<ToolbarMenu {...rest} isOfContextBar side={side} tooltipSide={tooltipSide} placedBy={{
          align: 'start',
          anchor: anchorRef,
        }} {...(leavesFocusToSheet === true && {
          opensListUnderCell: () => true,
        })} tooltip={listLabel} button={<MenuTriggerButton variant="ghost" aria-label={listLabel} chevron="barAtSelection" {...disabledWithWhyNot(listLabel, whyNot, tooltipSide)} {...(hasFace
            ? {
                className: 'w-4 px-0',
              }
            : {
                icon: iconOf(icon, pressed),
                ...(pressed !== undefined && {
                  pressed,
                }),
                className: 'ps-2.5 pe-1.5',
              })}>{null}</MenuTriggerButton>}>{children}</ToolbarMenu></SplitTool>;
}
export function ToolbarPopover({
  isOpen,
  name,
  buttonLabel,
  icon,
  whyNot,
  isLit,
  padding = 'sm',
  anchor,
  side,
  tooltipSide = side,
  children,
  ...rest
}: ToolbarPopoverProps) {
  let iconOf = useBarIcon();
  let isInFormatMenu = React.useContext(InFormatMenuContext);
  let {
    timesLeftOpen,
    onRootOpenChange,
    initialFocus,
    finalFocus,
    aboveComposer,
  } = useFormatToolbarPopup({
    isOpen,
    side,
    ...(anchor !== undefined && {
      anchor,
    }),
    ...rest,
  });
  let {
    isGivenUp,
    holdPopup,
    noteFocus,
  } = usePopupGivenUpOnBlur(isOpen && rest.takesCaretAtOnce === true, () => rest.onOpenChange(false, null));
  let setPopup = holdPopup;
  return <Popover.Root key={timesLeftOpen} open={isOpen && !isGivenUp} onOpenChange={onRootOpenChange}>{anchor === undefined &&
          (<ToolbarTooltip name={name} side={tooltipSide} isShut={isOpen || whyNot !== null}><Popover.Trigger disabled={whyNot !== null} render={<Button variant="ghost" iconOnly aria-label={buttonLabel} tooltip={false} icon={typeof icon === 'string' ? iconOf(icon, isLit) : icon} {...disabledWithWhyNot(buttonLabel, whyNot, tooltipSide)} {...(isLit !== undefined && {
                  pressed: isLit,
                })} />} /></ToolbarTooltip>)}<Layers.Card mode="takes" ref={setPopup} {...(anchor !== undefined && {
            anchor,
          })} side={side} {...aboveComposer} {...(isInFormatMenu && {
            align: anchor === undefined ? 'start' : 'end',
            'data-has-corner-of-menu': '',
          })} {...(rest.takesCaretAtOnce === true && {
            align: anchor === undefined ? 'start' : 'end',
            collisionAvoidance: {
              side: 'none',
              align: 'shift',
              fallbackAxisSide: 'none',
            },
          })} padding={padding} aria-label={name} initialFocus={initialFocus} finalFocus={finalFocus} keepFocus onFocus={noteFocus} {...{
            [CONTEXT_BAR_PART_ATTRIBUTE]: true,
          }} onMouseDown={(event) => event.stopPropagation()}>{children}</Layers.Card></Popover.Root>;
}
export function HideableBarTool({ isShown, hasNoButtonWhileHidden = false, children }: HideableBarToolProps) {
  let wrapperRef = React.useRef<HTMLSpanElement>(null);
  React.useLayoutEffect(() => {
    const wrapper = wrapperRef.current;
    if (isShown || wrapper === null || !wrapper.contains(wrapper.ownerDocument.activeElement)) return;
    let section = wrapper.closest('.sheet-section-of-bar');
    let enabledButtons = Array.from<HTMLButtonElement>(section?.querySelectorAll<HTMLButtonElement>('[data-tool]:not([hidden], [data-tool="sort"]) button:enabled') ?? [],);
    let isAfter = (button: HTMLButtonElement) => (wrapper.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
    (enabledButtons.find(isAfter) ?? enabledButtons.at(-1) ?? section?.previousElementSibling?.querySelector('button'))?.focus({
      preventScroll: true,
    });
  }, [isShown]);
  if (!isShown && !CAN_CHECK_VISIBILITY && !hasNoButtonWhileHidden) return null;
  return <span ref={wrapperRef} hidden={!isShown} className="contents">{children}</span>;
}

export function useFormatToolbarPopup({
  isOpen,
  side,
  onOpenChange,
  opensListUnderCell = () => !1,
  takesKeysAtPress,
  toolbar,
  isAskedByKey = () => !1,
  isAskedByKeyFromCells = () => !1,
  takesCaretAtOnce = !1,
  isMenu = !1,
}: ToolbarPopupFocusAsked) {
  let { afterClose, wasPointerPressedLast } = useLayerFocusContext(),
    takesCaretNow = takesCaretAtOnce && !isMenu,
    isInFormatMenu = React.useContext(InFormatMenuContext),
    aboveComposer = usePopupRoomAtFoot(isOpen && side === 'top', () => toolbar.current, takesCaretNow),
    wasOpenedByKeyRef = React.useRef(!1),
    isLentAtPressRef = React.useRef(!1),
    closeOnUnmount = React.useEffectEvent(() => {
      if (isOpen) onOpenChange(!1, null);
    });
  React.useEffect(() => () => closeOnUnmount(), []);
  let [timesLeftOpen, setTimesLeftOpen] = React.useState(0),
    leaveOnBlur = React.useEffectEvent((event: FocusEvent) => {
      if (!isOpen || takesCaretNow) return;
      (setTimesLeftOpen((times) => times + 1), onOpenChange(!1, event));
    });
  React.useEffect(() => {
    let view = toolbar.current?.ownerDocument.defaultView ?? null;
    if (view === null) return;
    let onBlur = (event: FocusEvent) => leaveOnBlur(event);
    return (view.addEventListener('blur', onBlur), () => view.removeEventListener('blur', onBlur));
  }, [toolbar]);
  let closeOnKeyForGrid = React.useEffectEvent(({ key, target }: KeyboardEvent) => {
    let element = target instanceof Element ? target : null;
    if (isLentAtPressRef.current && doesKeyOpenGridPopup(key, element)) onOpenChange(!1, null);
  });
  React.useEffect(() => {
    let doc = toolbar.current?.ownerDocument;
    if (!isOpen || doc === void 0) return;
    let onKeyDown = (event: KeyboardEvent) => closeOnKeyForGrid(event);
    return (doc.addEventListener('keydown', onKeyDown, !0), () => doc.removeEventListener('keydown', onKeyDown, !0));
  }, [isOpen, toolbar]);
  let isInSharedBar = React.use(InSharedBarContext),
    sideOffsetOf = (placed: PopupPlacedData) => {
      if (!isInSharedBar) return FUNCTION_LIST_POPUP_OFFSET.sideOffset;
      let openButton = toolbar.current?.querySelector('[aria-expanded=true]') ?? null;
      return (
        FUNCTION_LIST_POPUP_OFFSET.sideOffset +
        4 +
        barTrayHeight(alignPopupToBarTray(openButton, placed.align, placed.positioner.width))
      );
    };
  return {
    timesLeftOpen,
    wasOpenedByKey: () => wasOpenedByKeyRef.current,
    isLentAtPress: () => isLentAtPressRef.current,
    aboveComposer: aboveComposer ?? {
      ...popupPropsUnderHeader(),
      ...((isInFormatMenu || isInSharedBar) && {
        sideOffset: sideOffsetOf,
      }),
    },
    onRootOpenChange: (open: boolean, { event }: PopupOpenChangeDetails) => onOpenChange(open, event),
    initialFocus: (openedBy: PopupOpenType) => {
      if (
        ((wasOpenedByKeyRef.current = openedBy === 'keyboard' || isAskedByKey() || isAskedByKeyFromCells()),
        (isLentAtPressRef.current = !1),
        wasOpenedByKeyRef.current || takesCaretAtOnce || menuTakesCaretOnSmallTouch(toolbar.current))
      )
        return !0;
      return (
        (isLentAtPressRef.current = (takesKeysAtPress === !0 || !wasPointerPressedLast()) && menuTakesInitialCaret(toolbar.current, afterClose())),
        isLentAtPressRef.current
      );
    },
    finalFocus: (giveBack: LayerFocusGiveBack) => (
      (isLentAtPressRef.current = !1),
      giveBack({
        isAfterChoiceToo: !opensListUnderCell(),
      })
    ),
  };
}

export function ColorToolButton({
  property,
  isSquare,
  shared,
  twoFills,
  colorsThatWin,
  onWhatWinsAsked,
  whatColorPickerShows,
  onChosen,
  ...rest
}: ColorToolPopoverProps) {
  let iconSize = barIconSizeOrMedium(),
    fillShown = colorsThatWin?.isGroundOfHeaderShown === !0 && shared.fillColor !== null ? NO_COLOR : shared.fillColor,
    [color, otherColor] = property === 'fillColor' ? [fillShown, shared.font.color] : [shared.font.color, shared.fillColor],
    paint = color === null ? null : shownCellColor(property, color, otherColor ?? NO_COLOR),
    isOfText = property === 'textColor',
    colorThatWins = colorsThatWin?.[property] ?? null,
    isMixed = colorThatWins === null ? color === null : colorThatWins.paints.length > 1,
    paintShown = colorThatWins === null || isMixed ? paint : (colorThatWins.paints[0] ?? null),
    squarePaint = isMixed ? null : isOfText ? (paintShown ?? PAGE_TEXT_COLORS) : paintShown,
    halves = colorThatWins?.paints ?? twoFills?.map((fill: Color) => shownCellColor('fillColor', fill)),
    halvesShown = isOfText || !isMixed ? void 0 : halves,
    groundOfHeader = isOfText ? null : (colorsThatWin?.groundOfHeader ?? null),
    hasNoFill = !isOfText && colorThatWins === null && color?.kind === 'none',
    groundShown = hasNoFill ? groundOfHeader : null,
    name = isOfText ? sheetMessages.textColor() : fillOrCellColorLabel(isSquare),
    setBy: ColorSetBy | null = colorThatWins?.isInEveryCell === !0 ? colorThatWins.by : groundShown !== null ? 'header' : null;
  return <ToolbarPopover {...rest} name={name} buttonLabel={setBy === null ? colorToolLabel(property, isMixed ? null : color, isSquare) : toolSetByLabel(name, setBy)} padding={COLOR_POPUP_PADDING} icon={isSquare
      ? (<span className="sheet-swatch sheet-square-of-color-button" data-has-fill={squarePaint !== null || void 0} data-is-mixed={isMixed || void 0} data-ground-of-header={groundShown ?? void 0} data-is-of-text={isOfText || void 0} data-has-halves={halvesShown !== void 0 || void 0} style={halvesShown === void 0 ? fillPaintStyle(squarePaint) : splitColorVars(halvesShown)}>{isOfText &&
              <svg aria-hidden={!0} viewBox="3 3 14 14"><path d="M7 13.5L10 6.5L13 13.5M7.911 11.38L12.089 11.38" vectorEffect="non-scaling-stroke" /></svg>}{hasNoFill && groundOfHeader === null && <NoFillSlash />}</span>)
      : <span className="sheet-color-glyph"><Icon name={COLOR_TOOL_ICONS[property]} size={iconSize} /><span className="sheet-color-bar" data-has-fill={(color !== null && color.kind !== 'none') || void 0} data-is-mixed={color === null || void 0} style={fillPaintStyle(paint)} /></span>}>{colorThatWins !== null &&
        (colorThatWins.by === 'rule' || colorThatWins.isInEveryCell) &&
        <div className="sheet-color-that-wins"><BorderPenRow icon={colorThatWins.by === 'rule' ? 'ConditionalFormat' : CELL_CONTROL_ICONS.dropdown.icon} label={setByLabel(colorThatWins.by)} opensList={!1} onClick={() => onWhatWinsAsked(colorThatWins.by)} /></div>}<SheetColorPicker property={property} color={color} groundOfHeader={groundOfHeader} whatIsColored={{
          kind: 'cells',
          otherColor,
        }} whatItShows={whatColorPickerShows} onChosen={onChosen} onDone={() => rest.onOpenChange(!1, null)} /></ToolbarPopover>;
}
/** The tools of the format bar, as a toolbar of their own or among the page's tools in a bar they share. */
export function ToolsGroup({ isInSharedBar, label, ref, children }: ToolsGroupProps) {
  if (isInSharedBar)
    return <div ref={ref} className="sheet-tools-in-shared-bar"><InSharedBarContext value={!0}>{children}</InSharedBarContext></div>;
  return <Toolbar ref={ref} flush={!0} className="py-0" label={label} divider={!1}>{children}</Toolbar>;
}
export const CHEVRON_BUTTON_PADDING = {
  className: 'not-pointer-coarse:ps-2 not-pointer-coarse:pe-1 not-pointer-coarse:[@media(hover:hover)]:pe-0',
};
export const FONT_SIZE_BUTTON_PADDING = {
  className: `${CHEVRON_BUTTON_PADDING.className} not-pointer-coarse:[@media(hover:hover)]:ps-1`,
};
export const TOOLBAR_POPUP_SIDE: TooltipSide = 'top';

export const FORMAT_TOOL_PADDING_PROPS: Pick<MenuTriggerButtonProps, 'className' | 'chevron'> = {
  className:
    'not-pointer-coarse:ps-2 not-pointer-coarse:pe-1 not-pointer-coarse:[@media(hover:hover)]:ps-2.25 not-pointer-coarse:[@media(hover:hover)]:pe-0.5',
  chevron: 'closeToIcon',
};

/** Whether a key pressed on an element of the grid opens one of its popups, which a menu lent the caret then gives way to. */
export const doesKeyOpenGridPopup = (key: string, target: Element | null): boolean =>
  target !== null && isGridOrGridPopupTrigger(target) && key !== 'Escape' && !MODIFIER_KEYS.has(key);

/** The colors of a swatch split in two halves, as the style variables that paint them. */
export const splitColorVars = ([left, right]: readonly (PaintPair | null | undefined)[]): StyleWithVariables => ({
  '--sheet-left-on-light': left?.onLight ?? 'transparent',
  '--sheet-left-on-dark': left?.onDark ?? 'transparent',
  '--sheet-right-on-light': right?.onLight ?? 'transparent',
  '--sheet-right-on-dark': right?.onDark ?? 'transparent',
});
export const CAN_CHECK_VISIBILITY = typeof Element === 'undefined' || 'checkVisibility' in Element.prototype;
export const MergeCellsButton = React.memo(function ({ change, whyNot, onChosen }: MergeCellsButtonProps) {
  let tooltipSide = useBarTooltipSide();
  let choose = React.useCallback(() => onChosen(change), [change, onChosen]);
  return <BarIconButton icon={MERGE_TOOL_ICONS[change]} label={sheetMessages[change]()} tooltipSide={tooltipSide} whyNot={whyNot} onClick={choose} />;
});
export const LINE_OF_TEXT_TOGGLES: LineOfTextMark[] = ['underline', 'strikethrough'];
export const MoreOfRowCaret = ({ at }: MoreOfRowCaretProps) =>
  <span aria-hidden className="sheet-more-of-row" data-at={at}><Icon name={at === 'start' ? 'CaretLeft' : 'CaretRight'} size="sm" /></span>;
export const FOLDED_CHOICE_LABELS: Record<DockedBarChoice, (isPolishOn: boolean) => string> = {
  align: sheetMessages.align,
  fontSize: sheetMessages.fontSize,
  numberFormat: sheetMessages.cellType,
  textColor: sheetMessages.textColor,
  fillColor: fillOrCellColorLabel,
};
[insertColumnsTool, insertRowsTool] = INSERT_ROW_COLUMN_TOOLS;

export const InSharedBarContext = React.createContext(!1);
/** Whether the pointer or the caret rests on the part of the bar that changes with the selection. */
interface SectionRestedOn {
  pointer: boolean;
  focus: boolean;
}
export const FormattingToolbar = React.memo(function ({
  ref,
  whyNoToolForCells,
  formatOfSelection,
  formatOfSelection: {
    shared,
    togglesOn,
    numberFormat,
    decimalPlaces,
    formatsThatFit,
    alignmentOfActiveCellAsDrawn,
    bordersOfBlock,
    areBordersOfBlockFromSample,
    checkboxesToSet,
    twoFills,
  },
  sectionShows,
  onSectionRestedOn,
  arePeopleSelected,
  selectedRowCount,
  selectedColumnCount,
  canMergeSelection,
  canUnmergeSelection,
  isOneRangeNeeded,
  colorsThatWin,
  onMergeChangeChosen,
  onCheckboxesSet,
  onSheetChangeChosen,
  canWriteFigures,
  onFigureChosen,
  isPaneOfDropdownOpen,
  canDropdownBeRemoved,
  onPaneOfDropdownAsked,
  openMenu,
  isSwipedRow,
  isPolishOn = false,
  onRoomForWordsOfAskAgent,
  placesInSharedBar = null,
  onSortOfSheetAsked,
  isEntryOpen,
  isSheetMenuOpen,
  onFormatChosen,
  onChosenByOwnTool,
  workbookInFormatMenu,
  formatInList,
  borderPen,
  onBordersChosen,
  onBorderPenChanged,
  areGridlinesHidden,
  onGridlinesToggled,
  whatColorPickerShows,
  onMenuOpenChange,
  howPickerWasAskedInCellsMenu,
  onSheetMenuAsked,
  areConditionalFormatsOpen,
  onConditionalFormatsAsked,
  isPickerAskedByKeyRef,
  cardOfConditionalFormats,
  cardOfChart,
  cardOfSortAndFilter,
  isSortAndFilterOnBar,
  isChartOffered,
  whyNoChart,
  onKeyDown,
  comment = null,
  inserts,
  onInsertChosen,
}: FormattingToolbarProps) {
  let { giveAfterClose: returnCaret } = useLayerFocusContext();
  let tooltipSide = useBarTooltipSide();
  let barSize = useCoarseBarIconSize();
  let isPointerCoarse = useCoarsePointerMedia();
  let barIcon = useBarIcon();
  let scrollerRef = React.useRef<HTMLDivElement>(null);
  let isInSharedBar = placesInSharedBar !== null;
  let fitOptions = React.useMemo(
    () => ({
      isByFinger: isPointerCoarse,
      hasSortAndFilter: isSortAndFilterOnBar,
      formatsThatFit,
    }),
    [isPointerCoarse, isSortAndFilterOnBar, formatsThatFit],
  );
  let moreButtonRef = React.useRef<HTMLElement>(null);
  let sectionElementRef = React.useRef<HTMLSpanElement>(null);
  let canSortSheet = onSortOfSheetAsked !== null;
  let toolsWithRoomInSharedBar = React.useMemo(
    () =>
      placesInSharedBar === null
        ? null
        : whyNoToolForCells !== null
          ? []
          : contextToolsWithRoom(sectionShows, placesInSharedBar, fitOptions).filter((tool) => tool !== 'sortSheet' || canSortSheet),
    [placesInSharedBar, whyNoToolForCells, sectionShows, fitOptions, canSortSheet],
  );
  let toolsInSharedBar = useContextBarRows(toolsWithRoomInSharedBar, openMenu !== null || isSheetMenuOpen || isEntryOpen, sectionElementRef, moreButtonRef);
  let toolsLeftOutOfSharedBar = React.useMemo(() => (placesInSharedBar === null ? null : foldedToolbarItems(placesInSharedBar, toolsInSharedBar ?? [])), [placesInSharedBar, toolsInSharedBar]);
  let toolsFoldedAway = useFoldedTools({
    scroller: scrollerRef,
    isBusy: openMenu !== null || isSheetMenuOpen,
    isSwipedRow,
    isPolishOn,
    mayDropAskAgentWords: onRoomForWordsOfAskAgent !== undefined,
    leftOut: toolsLeftOutOfSharedBar,
  });
  let toolsOffBar = React.useMemo(() => (isChartOffered ? toolsFoldedAway : [...toolsFoldedAway, 'chart']), [isChartOffered, toolsFoldedAway]);
  let areAskAgentWordsOff = toolsOffBar.includes('wordsOfAskAgent');
  React.useLayoutEffect(() => {
    if (!areAskAgentWordsOff || onRoomForWordsOfAskAgent === undefined) return;
    onRoomForWordsOfAskAgent(false);
    return () => onRoomForWordsOfAskAgent(true);
  }, [areAskAgentWordsOff, onRoomForWordsOfAskAgent]);
  let closeMenu = React.useCallback((menu: string) => onMenuOpenChange(menu, false, null), [onMenuOpenChange]);
  let { choicesInPlace, goBackToTools, showAllChoices, noteFocusAsChoicesGo, ofScroller } = useSwipedToolRow({
    isSwipedRow,
    isEntryOpen,
    openMenu,
    scrollerRef,
    closeMenu,
  });
  let menuOpenOnBar = choicesInPlace === null ? openMenu : null;
  let sectionRoom = isInSharedBar ? 'all' : contextToolSlotCount(toolsOffBar, isSwipedRow);
  let sectionTools = React.useMemo(
    () =>
      toolsInSharedBar === null
        ? contextToolsThatFit(sectionShows, sectionRoom, fitOptions)
        : CONTEXT_TOOLS_IN_ORDER.filter((tool) => toolsInSharedBar.includes(tool)),
    [toolsInSharedBar, sectionShows, sectionRoom, fitOptions],
  );
  let foldedTools = React.useMemo(
    () =>
      contextToolsFolded(sectionShows, isInSharedBar ? 0 : sectionRoom, fitOptions).filter(
        (tool) => !(tool === 'wrapText' && sectionShows === 'mergedOnly') && !sectionTools.includes(tool),
      ),
    [isInSharedBar, sectionShows, sectionRoom, fitOptions, sectionTools],
  );
  let barTools = React.useMemo(() => TOOLS_OF_BAR.filter((tool) => !toolsOffBar.includes(tool)), [toolsOffBar]);
  let toolsWithButton = React.useMemo(() => [...barTools, ...sectionTools], [barTools, sectionTools]);
  let barToolsWithEnd = React.useMemo(() => [...barTools, ...(toolsInSharedBar ?? CONTEXT_TOOLS_IN_ORDER)], [barTools, toolsInSharedBar]);
  let sectionRef = React.useCallback(
    (section: HTMLSpanElement) => {
      let restState: SectionRestedOn = {
        pointer: false,
        focus: false,
      };
      let noteRest = (change: Partial<SectionRestedOn>) => {
        Object.assign(restState, change);
        onSectionRestedOn(restState.pointer || restState.focus);
      };
      let controller = new AbortController();
      let listen = (eventType: 'pointerenter' | 'pointerleave' | 'focusin' | 'focusout', restOf: (event: Event) => Partial<SectionRestedOn>) =>
        section.addEventListener(eventType, (event) => noteRest(restOf(event)), {
          signal: controller.signal,
        });
      listen('pointerenter', () => ({
        pointer: true,
      }));
      listen('pointerleave', () => ({
        pointer: false,
      }));
      listen('focusin', () => ({
        focus: true,
      }));
      listen('focusout', (event) => ({
        focus: section.contains(
          event instanceof FocusEvent && event.relatedTarget instanceof Node
            ? event.relatedTarget
            : section.ownerDocument.activeElement,
        ),
      }));
      return () => {
        controller.abort();
        noteRest({
          pointer: false,
          focus: false,
        });
      };
    },
    [onSectionRestedOn],
  );
  let setSectionElement = React.useCallback((section: HTMLSpanElement) => ((sectionElementRef.current = section), sectionRef(section)), [sectionRef]);
  let opensListUnderCellRef = React.useRef(false);
  let onInsertChosenNoting = React.useCallback(
    (chip: CellControlInPlaceOfFormat) => {
      opensListUnderCellRef.current = chip === 'dropdown';
      onInsertChosen(chip);
    },
    [onInsertChosen],
  );
  let inPlaceOfFormat = React.useMemo(() => cellControlsInMenuOrder(inserts), [inserts]);
  let numberFormatOptions = React.useMemo(
    (): CellTypeOptions => ({
      decimalPlaces,
      checkboxesToSet,
      areSeveralCheckboxes: sectionShows === 'checkboxes',
      isPaneOfDropdownOpen,
      canDropdownBeRemoved,
      onStepChosen: (step) =>
        onFormatChosen({
          stepOfDecimalPlaces: step,
        }),
      onCheckboxesSet,
      onPaneOfDropdownAsked,
    }),
    [
      decimalPlaces,
      checkboxesToSet,
      sectionShows,
      isPaneOfDropdownOpen,
      canDropdownBeRemoved,
      onFormatChosen,
      onCheckboxesSet,
      onPaneOfDropdownAsked,
    ],
  );
  const numberFormatChoice = arePeopleSelected ? 'person' : numberFormat.choice;
  const numberFormatName = arePeopleSelected ? 'person' : numberFormat.name;
  let hasCellControl = shared.cellControl?.kind !== 'none';
  let formatList = customFormatListOf(formatInList, !hasCellControl);
  let formatField = numberFormatSearchField({
    written: formatList,
    choiceOfSelection: numberFormatChoice,
    inPlaceOfFormat,
    onInsertChosen: onInsertChosenNoting,
    areFormatsOnOffer: formatsThatFit.includes('general'),
    formatsThatFit,
    doesFormatTakeControlOff: hasCellControl,
    onChosen: onFormatChosen,
    workbookInFormatMenu,
    patternOfSelection: shared.numberFormat?.pattern ?? null,
    isPointerCoarse,
  });
  let fontSizeField = useFontSizeField({
    shared,
    onChosen: onFormatChosen,
  });
  let pickerAnchorOf = (tool: BarPicker) =>
    !toolsWithButton.includes(tool)
      ? {
          anchor: moreButtonRef,
          isAskedByKey: () => howPickerWasAskedInCellsMenu() === null && isPickerAskedByKeyRef.current,
          isAskedByKeyFromCells: () => howPickerWasAskedInCellsMenu() === 'key',
        }
      : {
          isAskedByKeyFromCells: () => howPickerWasAskedInCellsMenu() === 'key',
        };
  let isPickerOfMoreOpen = ([...TOOLS_WITH_PICKERS, 'sort'] satisfies BarPicker[]).some(
    (tool) => tool === openMenu && !toolsWithButton.includes(tool),
  );
  let hasComment = comment !== null;
  let barRows = React.useMemo(
    () =>
      TOOLBAR_LINES.map((row) =>
        row.flatMap((tool) => {
          if (tool === 'section') return sectionTools;
          return toolsOffBar.includes(tool) ? [] : [tool];
        }),
      ),
    [toolsOffBar, sectionTools],
  );
  let hasLineBeforeComment = hasComment && !toolsOffBar.includes('lineBeforeComment');
  let beforeComment: BesideTool = hasLineBeforeComment ? 'line' : 'tool';
  let besides = React.useMemo(
    () =>
      toolNeighbours(
        toolsInSharedBar === null ? barRows : [toolsInSharedBar, barRows.flat().filter((tool) => !toolsInSharedBar.some((shared) => shared === tool))],
        hasComment ? beforeComment : 'end',
      ),
    [toolsInSharedBar, barRows, hasComment, beforeComment],
  );
  let separatorBefore = (tool: ToolOfBarLine) => {
    let rowIndex = TOOLBAR_LINES.findIndex((row) => row.includes(tool));
    let rowsShown = barRows.map(({ length: rowLength }) => rowLength > 0);
    let isAfterShownRow = rowsShown[rowIndex] === true && rowsShown.slice(0, rowIndex).includes(true);
    return <BarSeparator isHidden={isInSharedBar || !isAfterShownRow} />;
  };
  let whyNoFigure = canWriteFigures
    ? null
    : selectedColumnCount > 1
      ? sheetMessages.oneColumnNeededForFigure()
      : sheetMessages.noRoomForFigure();
  let whyNoSheetChange = (change: InsertLinesCommand) => {
    let range = isOneRangeNeeded ? oneRangeActOfCommand(change) : null;
    return range === null ? null : oneRangeNeededText(range);
  };
  let notingListUnderCell = (act: () => void) => () => {
    opensListUnderCellRef.current = true;
    act();
  };
  let figureItems = SUM_BAR_AGGREGATES.map((figure) =>
    <Menu.Item key={figure} onClick={notingListUnderCell(() => onFigureChosen(figure))}>{figureNameLabel(figure)}</Menu.Item>,
  );
  let countOf = (of: InsertRowsOrColumnsTools['of']) => (of === 'columns' ? selectedColumnCount : selectedRowCount);
  let sheetChangeItems = ({ of, first, second }: InsertRowsOrColumnsTools) =>
    [first, second].map(({ change, icon, inWords }) =>
      <MenuItemWithWhyOff key={change} icon={icon} disabled={whyNoSheetChange(change) !== null} whyOff={whyNoSheetChange(change)} onClick={() => onSheetChangeChosen(change)}>{inWords(countOf(of))}</MenuItemWithWhyOff>,
    );
  let iconInSharedBar = (iconProps: Partial<MenuToolIcon>) => (isInSharedBar ? iconProps : {});
  let sheetChangeSubmenu = ({ of, first, second }: InsertRowsOrColumnsTools) =>
    submenuOrWhyOff(
      of === 'rows' ? sheetMessages.insertRows() : sheetMessages.insertColumns(),
      whyNoToolForCells ?? whyNoSheetChange(first.change),
      <>{[first, second].map(({ change, icon, inListInWords }) =>
          <Menu.Item key={change} icon={icon} onClick={() => onSheetChangeChosen(change)}>{inListInWords(countOf(of))}</Menu.Item>,
        )}</>,
      iconInSharedBar({
        icon: second.icon,
      }),
    );
  let insertToolOfSection =
    sectionShows === 'rows' ? insertRowsTool : sectionShows === 'columns' ? insertColumnsTool : null;
  let isForOneRangeLeftOut = isPolishOn && isOneRangeNeeded;
  let rowsThatInsertLines = isForOneRangeLeftOut
    ? null
    : insertToolOfSection === null
      ? <>{sheetChangeSubmenu(insertRowsTool)}{sheetChangeSubmenu(insertColumnsTool)}</>
      : toolsWithButton.includes(insertToolOfSection.insert)
        ? null
        : sheetChangeSubmenu(insertToolOfSection);
  let whyNoWrap = sectionShows === 'mergedOnly' ? sheetMessages.mergedCellsDoNotWrap() : null;
  let onNumberFormatTool = (format: 'currency' | 'percent') => {
    onFormatChosen({
      numberFormatToggle: format,
    });
    onChosenByOwnTool(format);
  };
  let rowWhileFolded = (format: ContextTool) => {
    switch (format) {
      case 'currency':
      case 'percent':
        return <Menu.Item checked={isSameRoundedFormat(format, numberFormat.choice)} onClick={() => onNumberFormatTool(format)}>{numberFormatChoiceLabel(format)}</Menu.Item>;
      case 'sum':
        return submenuOrWhyOff(
          sheetMessages.calculations(),
          whyNoFigure,
          <>{figureItems}</>,
          iconInSharedBar({
            icon: 'Sigma',
          }),
        );
      case 'sort':
        return <Menu.Item {...iconInSharedBar({
            icon: 'FilterLines',
          })} onClick={(event) => {
            isPickerAskedByKeyRef.current = event.detail === 0;
            onMenuOpenChange('sort', true, null);
          }}>{sortAndFilterMessages.sortAndFilter()}</Menu.Item>;
      case 'optionsOfDropdown':
        return <Menu.Item {...iconInSharedBar({
            icon: 'Sliders',
          })} checked={isPaneOfDropdownOpen} onClick={onPaneOfDropdownAsked}>{sheetMessages.optionsOfDropdownInFull()}</Menu.Item>;
      case 'checkAll':
      case 'uncheckAll': {
        let { icon, isChecking, inWords, whyNot } = CHECKBOX_SETTING_TOOLS[format];
        return <MenuItemWithWhyOff {...iconInSharedBar({
            icon,
          })} disabled={whyNot(checkboxesToSet) !== null} whyOff={whyNot(checkboxesToSet)} onClick={() => onCheckboxesSet(isChecking)}>{inWords()}</MenuItemWithWhyOff>;
      }
    }
  };
  let whyNoChartNow = whyNoToolForCells ?? whyNoChart;
  let chartTool = <BarTool tool="chart" isDrawnWithNoButton><ToolbarPopover {...pickerAnchorOf('chart')} isOpen={openMenu === 'chart'} whyNot={whyNoChartNow} name={CHART_MESSAGES.insertChart()} buttonLabel={CHART_MESSAGES.insertChart()} icon="Chart" padding="none" takesCaretAtOnce side={TOOLBAR_POPUP_SIDE} tooltipSide={tooltipSide} onOpenChange={(isOpen, event) => onMenuOpenChange('chart', isOpen, event)} toolbar={scrollerRef}>{cardOfChart}</ToolbarPopover></BarTool>;
  let sortTool = <ToolbarPopover {...pickerAnchorOf('sort')} isOpen={openMenu === 'sort'} whyNot={whyNoToolForCells} name={sortAndFilterMessages.sortAndFilter()} buttonLabel={sortAndFilterMessages.sortAndFilter()} icon="FilterLines" padding="none" takesCaretAtOnce side={TOOLBAR_POPUP_SIDE} tooltipSide={tooltipSide} onOpenChange={(isOpen, event) => onMenuOpenChange('sort', isOpen, event)} toolbar={scrollerRef}>{cardOfSortAndFilter}</ToolbarPopover>;
  let sectionTool = (tool: ContextTool, children: React.ReactNode) =>
    <BarTool key={tool} tool={tool} isDrawn={sectionTools.includes(tool)}><HideableBarTool isShown={sectionTools.includes(tool)}>{children}</HideableBarTool></BarTool>;
  let insertTool = ({ what, icon, label, fits, whyNotNow }: CellControlInsertChoice, toolLabel: string) =>
    <BarIconButton icon={icon} label={toolLabel} tooltipSide={tooltipSide} whyNot={whyNoToolForCells ?? (fits ? (whyNotNow ?? null) : toolUnavailableText(label))} onClick={() => {
        onInsertChosen(what);
        returnCaret();
      }} />;
  let menuPropsOf = (menu: string) => ({
    isOpen: openMenu === menu,
    onOpenChange: (isOpen: boolean, event: Event | null) => onMenuOpenChange(menu, isOpen, event),
    toolbar: scrollerRef,
    side: TOOLBAR_POPUP_SIDE,
    tooltipSide,
  });
  let [lineOfText, setLineOfText] = React.useState<LineOfTextMark>('underline');
  let labelOrMixed = (label: string, isMixed: boolean) =>
    isPolishOn && isMixed ? toolMixedLabel(label) : label;
  let moreButtonLook: Pick<MenuTriggerButtonProps, 'className' | 'chevron'> = isInSharedBar
    ? {
        chevron: null,
      }
    : isPolishOn
      ? FORMAT_TOOL_PADDING_PROPS
      : {
          ...CHEVRON_BUTTON_PADDING,
          chevron: 'barAtSelection',
        };
  let isAlignMixed = isPolishOn && shared.alignment.horizontal === null;
  let whyNoMergeOfRange = isOneRangeNeeded
    ? oneRangeNeededText('mergeCells')
    : sheetMessages.moreCellsNeededToMerge();
  let moreMenuState = {
    folded: foldedTools,
    withButton: toolsWithButton,
    isFontSizeUnderAlign: toolsWithButton.includes('align') && !isSwipedRow,
    format: formatOfSelection,
    canUnmergeSelection,
    whyNoMerge: canMergeSelection ? null : whyNoMergeOfRange,
  };
  let tooltipPropsOf = (label: string) => disabledWithWhyNot(label, whyNoToolForCells, tooltipSide);
  let toggleTool = (tool: 'bold' | 'italic') =>
    <BarTool tool={tool}><BarIconButton icon={TEXT_TOGGLE_ICONS[tool].icon} label={textStyleLabel(tool)} shortcut={formatToggleShortcut(tool)} tooltipSide={tooltipSide} {...{
          [isInSharedBar ? 'aria-pressed' : 'pressed']: togglesOn[tool],
        }} whyNot={whyNoToolForCells} onClick={() =>
          onFormatChosen({
            toggle: tool,
          })} /></BarTool>;
  let lineOfTextTool = <BarTool tool="underline"><SplitToolButton icon={TEXT_TOGGLE_ICONS[lineOfText].icon} label={textStyleLabel(lineOfText)} shortcut={formatToggleShortcut(lineOfText)} pressed={togglesOn[lineOfText]} whyNot={whyNoToolForCells} onPress={() =>
        onFormatChosen({
          toggle: lineOfText,
        })} listLabel={sheetMessages.underlineOrStrikethrough()} isOpen={openMenu === 'lineOfText'} onOpenChange={(isOpen, event) => onMenuOpenChange('lineOfText', isOpen, event)} toolbar={scrollerRef} side={TOOLBAR_POPUP_SIDE} tooltipSide={tooltipSide}>{LINE_OF_TEXT_TOGGLES.map((toggle) =>
        (<Menu.Item key={toggle} icon={TEXT_TOGGLE_ICONS[toggle].icon} checked={togglesOn[toggle]} shortcut={formatToggleShortcut(toggle)} onClick={() => {
              setLineOfText(toggle);
              onFormatChosen({
                toggle,
              });
            }}>{textStyleLabel(toggle)}</Menu.Item>),
      )}</SplitToolButton></BarTool>;
  let pickerTools = <><BarTool tool="borders" isDrawnWithNoButton><ToolbarPopover {...pickerAnchorOf('borders')} isOpen={openMenu === 'borders'} whyNot={whyNoToolForCells} name={sheetMessages.borders()} buttonLabel={bordersButtonLabel(summarizeAreaBorders(bordersOfBlock, areBordersOfBlockFromSample))} icon={<BordersOfBlockIcon lines={bordersOfBlock} />} padding={isPolishOn ? 'xs' : 'sm'} side={TOOLBAR_POPUP_SIDE} tooltipSide={tooltipSide} onOpenChange={(isOpen, event) => onMenuOpenChange('borders', isOpen, event)} toolbar={scrollerRef}><BordersPicker pen={borderPen} whatColorPickerShows={whatColorPickerShows} onChosen={onBordersChosen} onPenChanged={onBorderPenChanged} areGridlinesHidden={areGridlinesHidden} onGridlinesToggled={onGridlinesToggled} /></ToolbarPopover></BarTool><BarTool tool="conditionalFormatting" isDrawnWithNoButton><ToolbarPopover {...pickerAnchorOf('conditionalFormatting')} isOpen={openMenu === 'conditionalFormatting'} whyNot={null} name={CONDITIONAL_FORMATTING_WORDS.conditionalFormatting()} buttonLabel={CONDITIONAL_FORMATTING_WORDS.conditionalFormatting()} icon="ConditionalFormat" isLit={areConditionalFormatsOpen} padding="none" takesCaretAtOnce side={TOOLBAR_POPUP_SIDE} tooltipSide={tooltipSide} onOpenChange={(isOpen, event) => {
            if (isOpen && areConditionalFormatsOpen) onConditionalFormatsAsked('button');
            else onMenuOpenChange('conditionalFormatting', isOpen, event);
          }} toolbar={scrollerRef}>{cardOfConditionalFormats}</ToolbarPopover></BarTool></>;
  let sectionOfBar =
    sectionRoom !== 0 &&
    (<span ref={isInSharedBar ? undefined : sectionRef} className="sheet-section-of-bar">{inserts.map((chip) => sectionTool(INSERT_TOOL_OF_CELL_CONTROL[chip.what], insertTool(chip, chip.label)))}{sectionTool(
          'fontSize',
          (<ToolbarMenu isOpen={menuOpenOnBar === 'fontSize'} isOfContextBar button={<MenuTriggerButton variant="ghost" aria-label={fontSizeButtonLabel(shared.font.size)} {...FONT_SIZE_BUTTON_PADDING} {...tooltipPropsOf(fontSizeButtonLabel(shared.font.size))} chevron="barAtSelection"><span className="sheet-font-size-of-selection" data-widest="00" data-is-mixed={shared.font.size === null || undefined}>{fontSizeText(shared.font.size)}</span></MenuTriggerButton>} tooltip={labelOrMixed(sheetMessages.fontSize(), shared.font.size === null)} onOpenChange={(isOpen, event) => onMenuOpenChange('fontSize', isOpen, event)} toolbar={scrollerRef} side={TOOLBAR_POPUP_SIDE} tooltipSide={tooltipSide} {...(!isPointerCoarse && {
              field: fontSizeField,
            })}><FontSizeItems shared={shared} onChosen={onFormatChosen} /></ToolbarMenu>),
        )}{sectionTool(
          'optionsOfDropdown',
          <ToolbarTooltip name={sheetMessages.optionsOfDropdownInFull()} side={tooltipSide}><Button variant="ghost" aria-label={sheetMessages.optionsOfDropdownInFull()} pressed={isPaneOfDropdownOpen} onClick={onPaneOfDropdownAsked}>{sheetMessages.optionsOfDropdown()}</Button></ToolbarTooltip>,
        )}{(['checkAll', 'uncheckAll'] satisfies ContextTool[]).map((tool) => {
          let { isChecking, icon, inWords, whyNot } = CHECKBOX_SETTING_TOOLS[tool];
          return sectionTool(
            tool,
            <BarIconButton icon={icon} label={inWords()} tooltipSide={tooltipSide} whyNot={whyNoToolForCells ?? whyNot(checkboxesToSet)} onClick={() => onCheckboxesSet(isChecking)} />,
          );
        })}{DECIMAL_PLACE_CHANGES.map((step) =>
          sectionTool(
            `${step}DecimalPlaces`,
            <DecimalPlacesButton step={step} decimalPlaces={decimalPlaces} whyNoToolForCells={whyNoToolForCells} onChosen={onFormatChosen} />,
          ),
        )}{(['currency', 'percent'] satisfies ContextTool[]).map((format) =>
          sectionTool(
            format,
            <BarIconButton icon={format === 'currency' ? 'DollarSign' : 'PercentSign'} label={numberFormatChoiceLabel(format)} tooltipSide={tooltipSide} pressed={isSameRoundedFormat(format, numberFormat.choice)} whyNot={whyNoToolForCells} onClick={() => onNumberFormatTool(format)} />,
          ),
        )}{sectionTool(
          'sum',
          (<SplitToolButton {...menuPropsOf('sum')} icon="Sigma" label={figureNameLabel('sum')} whyNot={whyNoToolForCells ?? whyNoFigure} onPress={() => {
              onFigureChosen('sum');
              returnCaret();
            }} leavesFocusToSheet listLabel={sheetMessages.moreCalculations()}>{figureItems}</SplitToolButton>),
        )}{INSERT_ROW_COLUMN_TOOLS.map((rowOrColumnInserts) => {
          let { of, insert, first } = rowOrColumnInserts;
          let count = countOf(of);
          return sectionTool(
            insert,
            <SplitToolButton {...menuPropsOf('insert')} isOpen={openMenu === 'insert' && sectionTools.includes(insert)} icon={first.icon} label={first.inWords(count)} whyNot={whyNoToolForCells ?? whyNoSheetChange(first.change)} onPress={() => onSheetChangeChosen(first.change)} listLabel={insertLinesLabel(of, count)}>{sheetChangeItems(rowOrColumnInserts)}</SplitToolButton>,
          );
        })}{sectionTool(
          'wrapText',
          isPointerCoarse
            ? <BarIconButton icon="TextWrap" label={sheetMessages.wrapText()} tooltipSide={tooltipSide} pressed={isWrapTextOn(shared)} whyNot={whyNoToolForCells ?? whyNoWrap} onClick={() => onFormatChosen(wrapTextToggled(shared))} />
            : (<ToolbarMenu isOpen={menuOpenOnBar === 'textWrapping'} isOfContextBar button={<MenuTriggerButton variant="ghost" icon={barIcon('TextWrap')} aria-label={textWrappingButtonLabel(textWrappingOf(shared))} {...moreButtonLook} {...disabledWithWhyNot(
                    textWrappingButtonLabel(textWrappingOf(shared)),
                    whyNoToolForCells ?? whyNoWrap,
                    tooltipSide,
                  )}>{null}</MenuTriggerButton>} tooltip={sheetMessages.textWrapping()} onOpenChange={(isOpen, event) => onMenuOpenChange('textWrapping', isOpen, event)} toolbar={scrollerRef} side={TOOLBAR_POPUP_SIDE} tooltipSide={tooltipSide}><TextWrappingItems shared={shared} onChosen={onFormatChosen} hasHeading={false} /></ToolbarMenu>),
        )}{inserts.map((tool) => {
          let toolInfo = CONTEXT_TOOL_OF_CELL_CONTROL[tool.what];
          return toolInfo !== undefined && sectionTool(toolInfo, insertTool(tool, tool.label));
        })}{sectionTool(
          'mergeCells',
          <MergeCellsButton change="mergeCells" whyNot={whyNoToolForCells ?? (canMergeSelection ? null : whyNoMergeOfRange)} onChosen={onMergeChangeChosen} />,
        )}{sectionTool(
          'unmergeCells',
          <MergeCellsButton change="unmergeCells" whyNot={whyNoToolForCells} onChosen={onMergeChangeChosen} />,
        )}<BarTool tool="sort" isDrawn={sectionTools.includes('sort')} isDrawnWithNoButton><HideableBarTool isShown={sectionTools.includes('sort')} hasNoButtonWhileHidden>{sortTool}</HideableBarTool></BarTool></span>);
  let placesForSelection = contextToolRoomOf(placesInSharedBar ?? 0);
  let toolsForSelection =
    toolsInSharedBar !== null &&
    (<span ref={setSectionElement} className="sheet-tools-for-selection" data-has-no-place={placesForSelection === 0 || undefined} style={{
        '--sheet-places-for-selection': placesForSelection,
      } as React.CSSProperties}><BarTool tool="sortSheet"><BarIconButton icon="Sort" label={customSortLabel()} tooltipSide={tooltipSide} whyNot={whyNoToolForCells} onClick={() => onSortOfSheetAsked?.()} /></BarTool>{sectionOfBar}{pickerTools}{toggleTool('italic')}{lineOfTextTool}{toolsInSharedBar.length > 0 &&
          <Separator orientation="vertical" aria-hidden className="mx-0.5 my-auto h-3.5" />}</span>);
  let toolbarSentence = useToolbarArrowKeysHint();
  return <div ref={scrollerRef} className={isInSharedBar ? undefined : 'sheet-scroller scroll-fade-x'} data-size={barSize} {...{
      [BAR_FORM_ATTRIBUTE]: barForm(toolsFoldedAway, isSwipedRow, isPolishOn),
    }} {...ofScroller}><div ref={ref} role="presentation" className="sheet-row-of-tools w-max min-w-full" onKeyDown={onKeyDown}>{toolbarSentence.sentence}{isSwipedRow &&
          <MoreOfRowCaret at="start" />}<ToolsGroup {...toolbarSentence.ofToolbar} isInSharedBar={isInSharedBar} label={choicesInPlace === null
              ? sheetMessages.formatting()
              : FOLDED_CHOICE_LABELS[choicesInPlace](isPolishOn)}>{choicesInPlace !== null &&
              <DockedBarChoices isPolishOn={isPolishOn} of={choicesInPlace} shared={shared} numberFormatOfSelection={numberFormat.choice} examplesOfNumberFormats={workbookInFormatMenu.examples} onChosen={onFormatChosen} onBack={goBackToTools} onAllAsked={showAllChoices} onGoing={noteFocusAsChoicesGo} />}<BarToolsProvider ofBar={barToolsWithEnd} besides={besides} isHidden={choicesInPlace !== null}>{toolsForSelection}{toggleTool('bold')}{!isInSharedBar && toggleTool('italic')}{isSwipedRow &&
                  LINE_OF_TEXT_TOGGLES.map((toggle) =>
                    (<BarIconButton key={toggle} icon={TEXT_TOGGLE_ICONS[toggle].icon} label={textStyleLabel(toggle)} tooltipSide={tooltipSide} pressed={togglesOn[toggle]} whyNot={whyNoToolForCells} onClick={() =>
                          onFormatChosen({
                            toggle,
                          })} />),
                  )}{!isInSharedBar && lineOfTextTool}<BarTool tool="align"><ToolbarMenu isOpen={menuOpenOnBar === 'align'} isOfContextBar button={<MenuTriggerButton variant="ghost" icon={barIcon(TEXT_ALIGN_ICONS[isAlignMixed ? 'left' : alignmentOfActiveCellAsDrawn])} aria-label={labelOrMixed(sheetMessages.align(), isAlignMixed)} {...moreButtonLook} {...tooltipPropsOf(sheetMessages.align())}>{null}</MenuTriggerButton>} tooltip={labelOrMixed(sheetMessages.align(), isAlignMixed)} onOpenChange={(isOpen, event) => onMenuOpenChange('align', isOpen, event)} toolbar={scrollerRef} side={TOOLBAR_POPUP_SIDE} tooltipSide={tooltipSide}><AlignMenuItems shared={shared} onChosen={onFormatChosen} hasRowsWithLists /></ToolbarMenu></BarTool>{separatorBefore('textColor')}{(['textColor', 'fillColor'] satisfies ColorProperty[]).map((property) =>
                  (<BarTool key={property} tool={property} isDrawnWithNoButton><ColorToolButton {...pickerAnchorOf(property)} property={property} isSquare={isPolishOn} whyNot={whyNoToolForCells} isOpen={menuOpenOnBar === property} shared={shared} twoFills={twoFills} colorsThatWin={isPolishOn ? colorsThatWin : null} onWhatWinsAsked={(winner) => {
                          if (winner === 'rule') return onConditionalFormatsAsked('menu');
                          onMenuOpenChange(property, false, null);
                          if (!isPaneOfDropdownOpen) onPaneOfDropdownAsked();
                          return;
                        }} whatColorPickerShows={whatColorPickerShows} onChosen={(color) =>
                          onFormatChosen(
                            property === 'fillColor'
                              ? {
                                  fillColor: color,
                                }
                              : {
                                  textColor: color,
                                },
                          )} onOpenChange={(isOpen, event) => onMenuOpenChange(property, isOpen, event)} toolbar={scrollerRef} side={TOOLBAR_POPUP_SIDE} tooltipSide={tooltipSide} /></BarTool>),
                )}{!isInSharedBar && pickerTools}{chartTool}{separatorBefore('numberFormat')}<BarTool tool="numberFormat"><ToolbarMenu isOpen={menuOpenOnBar === 'numberFormat'} isOfContextBar button={<MenuTriggerButton variant="ghost" icon={barIcon(numberFormatIconOf(numberFormatName).icon)} aria-label={numberFormatButtonLabel(numberFormatName)} {...moreButtonLook} {...tooltipPropsOf(numberFormatButtonLabel(numberFormatName))}>{null}</MenuTriggerButton>} tooltip={labelOrMixed(sheetMessages.cellType(), numberFormatName === 'mixed')} onOpenChange={(isOpen, event) => {
                        if (isOpen) opensListUnderCellRef.current = false;
                        onMenuOpenChange('numberFormat', isOpen, event);
                      }} opensListUnderCell={() => opensListUnderCellRef.current} toolbar={scrollerRef} side={TOOLBAR_POPUP_SIDE} tooltipSide={tooltipSide} field={formatField}><NumberFormatMenuItems choiceOfSelection={numberFormatChoice} typeOfCells={cellTypeOfChoice(numberFormatName)} inPlaceOfFormat={inPlaceOfFormat} inserts={inserts} onInsertChosen={onInsertChosenNoting} formatsThatFit={formatsThatFit} onChosen={onFormatChosen} examples={workbookInFormatMenu.examples} options={numberFormatOptions} />{(formatsThatFit.includes('general') || inPlaceOfFormat.length > 0) && <Menu.Separator />}<SheetSettingsMenuItems workbookInFormatMenu={workbookInFormatMenu} /></ToolbarMenu><CustomFormatListAnnouncer list={formatList} /></BarTool>{sectionRoom === 0 && sortTool}{!isInSharedBar && sectionOfBar}<BarTool tool="more"><ToolbarMenu isOpen={openMenu === 'more'} isOfContextBar="more" button={<Menu.Trigger render={<Button ref={moreButtonRef} variant="ghost" iconOnly icon={barIcon('DotsHorizontal')} tooltip={false} aria-label={sheetMessages.more()} className={isPickerOfMoreOpen || isSheetMenuOpen ? 'bg-fill-ghost-hover' : undefined} />} />} tooltip={sheetMessages.more()} {...(isInSharedBar && {
                      placedBy: {
                        align: 'end',
                      },
                    })} isTooltipShut={isPickerOfMoreOpen || isSheetMenuOpen} onOpenChange={(isOpen, event) => {
                      if (isOpen) opensListUnderCellRef.current = false;
                      onMenuOpenChange('more', isOpen, event);
                    }} opensListUnderCell={() => opensListUnderCellRef.current} toolbar={scrollerRef} side={TOOLBAR_POPUP_SIDE} tooltipSide={tooltipSide}><MoreToolsMenu {...moreMenuState} rowWhileFolded={rowWhileFolded} onFormatChosen={onFormatChosen} onMergeChangeChosen={onMergeChangeChosen} onPickerAsked={(picker, isByKey) => {
                        isPickerAskedByKeyRef.current = isByKey;
                        if (picker === 'conditionalFormatting') onConditionalFormatsAsked('menu');
                        else onMenuOpenChange(picker, true, null);
                      }} rowsThatInsertLines={rowsThatInsertLines} isForOneRangeLeftOut={isForOneRangeLeftOut} isOfSharedBar={isInSharedBar} isChartOffered={isChartOffered} whyNoChart={whyNoChartNow} onSheetMenuAsked={(tool) => {
                        if (moreButtonRef.current !== null) onSheetMenuAsked(moreButtonRef.current, tool);
                      }} /></ToolbarMenu></BarTool>{comment !== null &&
                  <><BarSeparator isHidden={!hasLineBeforeComment} /><span data-before={beforeComment} data-after="end" className="flex flex-none">{comment}</span></>}</BarToolsProvider></ToolsGroup>{isSwipedRow &&
          <MoreOfRowCaret at="end" />}</div></div>;
});
