import { Menu } from '../kit/menu.tsx';
import { Icon } from '../kit/icon.tsx';
import { Tooltip, TooltipGroup } from '../kit/tooltip.tsx';
import * as React from 'react';
import { Fragment } from 'react/jsx-runtime';
import {
  importLinesWithRowLabels,
  cellsStayTextWords,
  joinImportWordsWithCommas,
  columnReadingKindLabel,
  formatOfColumnLabel,
  columnReadingWithNoteLabel,
  kindWithNoteLabel,
  importColumnMessages,
  columnNameAndKindLabel,
  columnReadingLabel,
  rowAndLineOfFileLabel,
  lineOfFileLabel,
} from './csv-file.tsx';
import { translateMessage, joinMessageParts } from '../i18n/messages.ts';
import { MenuItemWithWhyOff } from '../ui/menu-item-why-off.tsx';
import { PANE_SELECT_TRIGGER_CLASSES, PANE_SELECT_HEIGHT_CLASSES, PaneSelectCaret } from '../ui/side-pane/side-pane.tsx';
import { notCheckedYetLabel } from './destination.tsx';
import { Layers } from '../ui/repeated-key-guards.tsx';
import { dateShownAsForOrder } from './column-readings.ts';
import { describeFilterLineAlternatives } from '../tables/filter-messages.ts';
import { namedViewMessages } from '../tables/named-view-messages.ts';
import { joinWithCommas, ruleColumnName } from '../messages/conditional-format.ts';
import { Button, type ButtonPressedVariant, type ButtonSize, type ButtonVariant } from '../kit/button.tsx';
import {
  BUTTON_CAP_CLASS,
  BUTTON_WRAP_OFF_CLASS,
  ButtonGroupContext,
  getSizeAttribute,
  GroupButton,
  ItemsMenu,
  menuCaretSize,
  overridesButtonHeight,
  overridesButtonPosition,
  type GroupButtonProps,
  type ItemsMenuItem,
  type ItemsMenuProps,
} from '../kit/button-group.tsx';
import { elementInnerWidth, flexRowWidth, getResizeObserver, isHtmlElement, isSingleRowFlex } from '../kit/flex-measure.ts';
import { useIsomorphicLayoutEffect } from '../kit/virtual-rows.ts';
import { useLabel } from '../kit/fallback-label.ts';
import { cn } from '../kit/cn.ts';
import type { TooltipSide } from '../kit/tooltip.tsx';
import type { SaidOfFilterItem, SaidOfSortColumn } from '../tables/own-filters.ts';
import { clsx } from 'clsx';
import { cleanNamedViewName } from '../tables/named-view-actions.ts';
import { graphemesOf } from '../chips/people-list.ts';
import { GRIP_DOTS_ICON } from '../editor/formula-bar-remount.ts';
import { DrawnAndSaid } from '../agent/agent-rows.tsx';
import type { DateOrder } from '@openartifactsai/sheets-core';
import type { IconName } from '../kit/icon.tsx';
import type { ImportTextOnRow } from './csv-file.tsx';
import type {
  ImportDigitsLost,
  ImportIntoSheetChanges,
  ImportIntoSheetRow,
  ImportPreviewCell,
  ImportPreviewColumn,
  ImportReadingKind,
} from '../state/initial-state.ts';
import type { ImportChangeByHand, ImportReading } from '../state/event-reducer.ts';
/** Where a cell's content sits across it. */
export type ImportCellPlace = 'start' | 'middle' | 'end';
/** A change to a column of the file, as a menu of the column asks for it. */
type ColumnChange = Omit<Extract<ImportChangeByHand, { kind: 'column' }>, 'kind' | 'columnIndex'>;
interface KeptAsTextCountInBoxProps {
  count: number;
  /** How many digits wide the box is kept, so counts of a list line up. */
  digits: number;
}
/** What a tooltip about cells that stay text says. */
export interface KeptAsTextTooltipWords {
  picked: string;
  count: number;
  note?: string | null;
  cells: ImportTextOnRow[];
}
interface ReadingKindLabelProps {
  kind: ImportReading['kind'];
  label: string;
  isInPaneSelect: boolean;
}
interface ReadingKindMenuItemsProps {
  name: string;
  reading: ImportReading;
  keptAsTextCount: number;
  offered: ImportReadingKind[];
  noteUnderText?: string | null;
  onPicked: (reading: ImportReading) => void;
}
interface ImportCellContentProps {
  cell: ImportPreviewCell;
}
interface ColumnKindMenuProps {
  column: ImportPreviewColumn;
  kinds: ImportReadingKind[] | undefined;
  isLeftOut: boolean;
  mustComeIn: boolean;
  /** Whether the menu's button is the heading row's tab stop; null for a select in a side pane. */
  isTabStop: boolean | null;
  onKindsWanted: (columnIndex: number) => void;
  onChanged: ((change: ImportChangeByHand) => void) | null;
  /** The field that renames the column, or null where it can't be renamed. */
  nameField: (() => HTMLInputElement | undefined) | null;
  showsIconAlone?: boolean;
  isLeftOpen?: boolean;
  noteUnderText?: string | null;
  digitsOfCountInBox?: number | null;
  firstTextCells?: ImportTextOnRow[];
}
interface LineNumberMenuProps {
  rowNumber: number;
  line: number;
  becomes: 'names' | 'row';
  isLastRow: boolean;
  isOnlyRow: boolean;
  isTabStop: boolean;
  onChanged: ((change: ImportChangeByHand) => void) | null;
}
interface ImportChangedCellProps {
  cell: ImportIntoSheetRow['cells'][number];
}
interface ImportChangesTableProps {
  changes: ImportIntoSheetChanges;
}
export function KeptAsTextCountInBox(countInBox: KeptAsTextCountInBoxProps) {
  return <span className="sheet-import-count-in-box text-caption text-muted" aria-hidden="true"><Icon name="TextT" size="xs" /><span style={{
          minInlineSize: `${countInBox.digits}ch`,
        }}>{countInBox.count}</span></span>;
}
export function keptAsTextTooltip({ picked, count, note = null, cells }: KeptAsTextTooltipWords) {
  let keptAsTextLines = importLinesWithRowLabels(cells, count);
  return {
    content: <span className="flex flex-wrap gap-x-1.5">{picked}{count > 0 &&
          <span className="text-secondary">{cellsStayTextWords(count)}</span>}{note !== null &&
          <span className="text-secondary">{note}</span>}</span>,
    ...(keptAsTextLines.lines.length > 0 && {
      detail: <span className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-1.5">{keptAsTextLines.lines.map(
            ({ row, text }) =>
              <React.Fragment key={row}><span className="text-primary">{row}</span><span dir="auto" className="truncate text-left">{text}</span></React.Fragment>,
          )}{keptAsTextLines.more !== null &&
            <span className="col-span-2">{keptAsTextLines.more}</span>}</span>,
    }),
  };
}
export function digitsNoteWords(digitsNote: ImportDigitsLost) {
  const { digits, count, filled } = digitsNote;
  if (digits === 'decimalPlaces') {
    const { shown } = digitsNote;
    if (shown === 0)
      return translateMessage(
        {
          defaultMessage:
            '{count, plural, one {# of {filled, number} has decimal places not shown} other {# of {filled, number} have decimal places not shown}}',
          id: 'AGz8pBADo2',
        },
        {
          count,
          filled,
        },
      );
    if (shown === 1)
      return translateMessage(
        {
          defaultMessage:
            '{count, plural, one {# of {filled, number} has more places than the 1 shown} other {# of {filled, number} have more places than the 1 shown}}',
          id: 'UAg6mobm5e',
        },
        {
          count,
          filled,
        },
      );
    return translateMessage(
      {
        defaultMessage:
          '{count, plural, one {# of {filled, number} has more places than the {shown} shown} other {# of {filled, number} have more places than the {shown} shown}}',
        id: 'hJE/B2aCGS',
      },
      {
        count,
        filled,
        shown,
      },
    );
  }
  const { isKept } = digitsNote;
  if (digits === 'leadingZeros')
    return isKept
      ? translateMessage(
          {
            defaultMessage:
              '{count, plural, one {# of {filled, number} keeps its leading 0} other {# of {filled, number} keep their leading 0}}',
            id: '3wDJl0iIXY',
          },
          {
            count,
            filled,
          },
        )
      : translateMessage(
          {
            defaultMessage:
              '{count, plural, one {# of {filled, number} loses its leading 0} other {# of {filled, number} lose their leading 0}}',
            id: '394Gs4bHIT',
          },
          {
            count,
            filled,
          },
        );
  return isKept
    ? translateMessage(
        {
          defaultMessage:
            '{count, plural, one {# of {filled, number} has over 15 digits, all kept} other {# of {filled, number} have over 15 digits, all kept}}',
          id: '6coH8zC1Vg',
        },
        {
          count,
          filled,
        },
      )
    : translateMessage(
        {
          defaultMessage:
            '{count, plural, one {# of {filled, number} loses digits after the 15th} other {# of {filled, number} lose digits after the 15th}}',
          id: 'R1QUwp7xvX',
        },
        {
          count,
          filled,
        },
      );
}
export function ReadingKindLabel({ kind, label, isInPaneSelect }: ReadingKindLabelProps) {
  return <span className={`flex min-w-0 items-center ${isInPaneSelect ? 'gap-1.5' : 'gap-xs'}`}><Icon name={READING_KIND_ICONS[kind].icon} size="sm" className="shrink-0 text-secondary" /><span className="min-w-0 truncate">{label}</span></span>;
}
export function ReadingKindMenuItems(props: ReadingKindMenuItemsProps) {
  let { name, reading, keptAsTextCount, offered, noteUnderText = null, onPicked } = props;
  let menuItemOf = (offer: ImportReadingKind) => {
    let { kind } = offer.reading;
    let isChecked = kind === reading.kind;
    let keptAsText = isChecked ? keptAsTextCount : offer.fitting > 0 ? offer.notFitting : 0;
    let notes = [
      ...offer.digits.map(digitsNoteWords),
      ...(keptAsText > 0 ? [cellsStayTextWords(keptAsText)] : []),
      ...(isChecked && kind === 'text' && noteUnderText !== null ? [noteUnderText] : []),
    ];
    return <MenuItemWithWhyOff key={kind} icon={READING_KIND_ICONS[kind].icon} checked={isChecked} checkedRole="radio" description={notes.length === 0 ? null : joinImportWordsWithCommas(notes)} disabled={offer.fitting === 0 && offer.notFitting > 0 && !isChecked && !offer.isAgentsPick} whyOff={formatSuggestionLabels.doesNotFit()} {...(offer.example !== null && {
          hint: offer.example,
          hintDir: 'auto',
        })} onClick={() => {
          if (!isChecked) onPicked(offer.reading);
        }}>{columnReadingKindLabel(kind)}{offer.isAgentsPick &&
            <span className="sr-only">{' '}{formatSuggestionLabels.suggestedByAgent()}</span>}</MenuItemWithWhyOff>;
  };
  let agentsPicks = offered.filter((offer) => offer.isAgentsPick);
  if (agentsPicks.length === 0)
    return <Menu.Group><Menu.GroupLabel>{formatOfColumnLabel(name)}</Menu.GroupLabel>{offered.map(menuItemOf)}</Menu.Group>;
  return <Menu.Group aria-label={formatOfColumnLabel(name)}><SuggestedByAgentHeader />{agentsPicks.map(menuItemOf)}<Menu.Separator /><Menu.Header>{formatSuggestionLabels.otherFormats()}</Menu.Header>{offered.filter((offer) => !offer.isAgentsPick).map(menuItemOf)}</Menu.Group>;
}
export function ColumnKindMenu({
  column: { columnIndex, name, reading, optionCount, keptAsTextCount },
  kinds,
  isLeftOut,
  mustComeIn,
  isTabStop,
  onKindsWanted,
  onChanged,
  nameField,
  showsIconAlone = false,
  isLeftOpen = false,
  noteUnderText = null,
  digitsOfCountInBox = null,
  firstTextCells = NO_FIRST_TEXT_CELLS,
}: ColumnKindMenuProps) {
  let wantsRenameRef = React.useRef(false);
  let changeColumn = (change: ColumnChange) =>
    onChanged?.({
      kind: 'column',
      columnIndex,
      ...change,
    });
  let readingLabel = readingLabelOfColumn({
    reading,
    optionCount,
  });
  let readingDescription = columnReadingWithNoteLabel(reading, optionCount, keptAsTextCount);
  let readingTitle = noteUnderText === null ? readingDescription : kindWithNoteLabel(readingDescription, noteUnderText);
  let shownLabel = isLeftOut ? importColumnMessages.leftOut() : readingLabel;
  let offered: ImportReadingKind[] =
    kinds?.some((kind) => kind.reading.kind === reading.kind) === true
      ? kinds
      : [
          {
            reading,
            fitting: 0,
            notFitting: 0,
            isAgentsPick: false,
            digits: [],
            example: null,
          },
          ...(kinds ?? []),
        ];
  let trigger = <Menu.Trigger render={<button type="button" className={isTabStop === null ? `${PANE_SELECT_TRIGGER_CLASSES.className} ${PANE_SELECT_HEIGHT_CLASSES.className}` : 'sheet-import-cap'} {...(isTabStop !== null && {
        tabIndex: isTabStop ? 0 : -1,
      })} disabled={onChanged === null} aria-label={isLeftOpen
        ? notCheckedYetLabel(columnNameAndKindLabel(name, readingTitle))
        : columnNameAndKindLabel(name, isLeftOut ? shownLabel : readingTitle)} {...(isTabStop !== null && {
        title: readingTitle,
      })}><span className={`min-w-0 truncate ${isTabStop === null ? 'flex-1' : ''}`}>{isLeftOut
            ? shownLabel
            : <ReadingKindLabel kind={reading.kind} label={showsIconAlone ? '' : shownLabel} isInPaneSelect={isTabStop === null} />}</span>{digitsOfCountInBox !== null &&
          keptAsTextCount > 0 &&
          <KeptAsTextCountInBox count={keptAsTextCount} digits={digitsOfCountInBox} />}{isTabStop === null
          ? <PaneSelectCaret />
          : <Icon name="CaretDownSmall" size="sm" className="shrink-0 text-muted" />}</button>} />;
  return <Menu.Root onOpenChange={(isOpen) => {
      if (isOpen) onKindsWanted(columnIndex);
    }}>{isTabStop === null
        ? (<Tooltip {...keptAsTextTooltip({
              picked: columnReadingLabel(reading, optionCount),
              count: keptAsTextCount,
              note: noteUnderText,
              cells: firstTextCells,
            })}>{trigger}</Tooltip>)
        : trigger}<Layers.Menu align="start" className="w-[21rem] max-w-[var(--available-width)]" finalFocus={() => {
          let nameInput = wantsRenameRef.current ? nameField?.() : undefined;
          wantsRenameRef.current = false;
          nameInput?.select();
          return nameInput ?? true;
        }}><ReadingKindMenuItems name={name} reading={reading} keptAsTextCount={keptAsTextCount} offered={offered} noteUnderText={noteUnderText} onPicked={(pickedReading) =>
              changeColumn({
                reading: pickedReading,
              })} />{(reading.kind === 'date' || reading.kind === 'dateAndTime') &&
            (<><Menu.Separator /><Menu.Group>{DATE_ORDER_CHOICES.map(
                    ([order, label, example]) =>
                      (<Menu.Item key={order} icon={null} checked={reading.order === order} checkedRole="radio" hint={example} onClick={() => {
                            if (order === reading.order) return;
                            changeColumn({
                              reading: {
                                ...reading,
                                order,
                                shownAs: dateShownAsForOrder(order),
                              },
                            });
                          }}>{label()}</Menu.Item>),
                  )}</Menu.Group></>)}<Menu.Separator />{nameField !== null &&
            <Menu.Item icon="Edit" onClick={() => void (wantsRenameRef.current = true)}>{importColumnMessages.rename()}</Menu.Item>}<Menu.Item icon={isLeftOut ? 'Eye' : 'EyeSlash'} disabled={mustComeIn && !isLeftOut} onClick={() =>
              changeColumn({
                isLeftOut: !isLeftOut,
              })}>{isLeftOut ? importColumnMessages.bringColumnBack() : importColumnMessages.leaveColumnOut()}</Menu.Item></Layers.Menu></Menu.Root>;
}
export function LineNumberMenu(props: LineNumberMenuProps) {
  let {
    rowNumber,
    line,
    becomes,
    isLastRow,
    isOnlyRow,
    isTabStop,
    onChanged,
  } = props;
  return <><Menu.Root><Menu.Trigger render={<button type="button" className="sheet-import-line-number" tabIndex={isTabStop ? 0 : -1} disabled={onChanged === null || (becomes === 'row' && isOnlyRow === true)} data-has-no-menu={(becomes === 'row' && isOnlyRow === true) || undefined} aria-label={rowAndLineOfFileLabel(rowNumber, line)}>{rowNumber}<Icon name="CaretRight" size="xs" className="sheet-import-line-caret" /></button>} /><Layers.Menu align="start" side="inline-end" className="min-w-[13rem]"><Menu.Group><Menu.GroupLabel>{lineOfFileLabel(line)}</Menu.GroupLabel>{becomes === 'names'
                ? (<Menu.Item onClick={() =>
                      onChanged?.({
                        kind: 'headings',
                        line: null,
                      })}>{importColumnMessages.notHeadings()}</Menu.Item>)
                : isLastRow !== true &&
                  (<Menu.Item icon="Heading1" onClick={() =>
                      onChanged?.({
                        kind: 'headings',
                        line,
                      })}>{importColumnMessages.asHeadings()}</Menu.Item>)}{becomes === 'row' &&
                isOnlyRow !== true &&
                (<Menu.Item icon="EyeSlash" onClick={() =>
                    onChanged?.({
                      kind: 'line',
                      line,
                      isLeftOut: true,
                    })}>{importColumnMessages.leaveRowOut()}</Menu.Item>)}</Menu.Group></Layers.Menu></Menu.Root></>;
}

/** The fill of a seam between joined buttons, and of the line drawn in it. */
interface SeamPaints {
  seam: string;
  line: string;
}
interface ButtonGroupSeamProps {
  variant: ButtonVariant;
  /** Whether a line is drawn in the seam. */
  line: boolean;
}
export interface SplitButtonGroupProps extends Omit<React.HTMLAttributes<HTMLDivElement>, 'children'> {
  'aria-label'?: string;
  /** `joined` draws the buttons as one, with seams between; `spaced` leaves a gap. */
  variant?: 'joined' | 'spaced';
  orientation?: 'horizontal' | 'vertical';
  size?: ButtonSize;
  buttonVariant?: ButtonVariant;
  /** Whether lines are drawn in the seams of joined buttons. */
  dividers?: boolean;
  'data-ui'?: string;
  'data-popup-open'?: string;
  'data-disabled'?: boolean;
  children?: React.ReactNode;
}
export interface BusyButtonGroupProps extends SplitButtonGroupProps {
  /** Announced while the button the group folds into is busy. */
  busyLabel?: string;
}
/** A component that may carry a name for the page to tell it by. */
type NamedComponent = { displayName?: string } | null | undefined;
/** What a button in a group says of itself, read to fold it into a menu row. */
interface SplitPartButtonProps extends GroupButtonProps {
  /** Set while a button waits for something before it can be pressed. */
  armed?: boolean;
}
/** What a dropdown button in a group says of itself, read to fold it into a submenu. */
interface DropdownButtonPartProps {
  items?: ItemsMenuItem[] | React.ReactElement;
  trigger?: 'label' | 'icon';
  label?: React.ReactNode;
  'aria-label'?: string;
  icon?: IconName;
  disabled?: boolean;
}
/** The first button of a group, kept as a button when the rest fold into a menu. */
interface SplitPrimary {
  label: string | undefined;
  icon: IconName | undefined;
  iconOnly: boolean;
  onClick: React.MouseEventHandler<HTMLButtonElement>;
  pressed: boolean | undefined;
  pressedVariant: ButtonPressedVariant | undefined;
  disabled: boolean | undefined;
  held: boolean;
  busy: boolean | undefined;
  variant: ButtonVariant | undefined;
}
interface SplitButtonParts {
  primary: SplitPrimary;
  overflow: ItemsMenuItem[];
}
export interface SplitButtonMainProps {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** The words on the main button; without them it shows only `icon`. */
  label?: React.ReactNode;
  icon?: IconName;
  shortcut?: string;
  hideShortcut?: boolean;
  tooltip?: boolean | string;
  tooltipSide?: TooltipSide;
  indicator?: React.ReactNode;
  'aria-label'?: string;
  'aria-expanded'?: boolean;
  'aria-haspopup'?: React.AriaAttributes['aria-haspopup'];
  'aria-controls'?: string;
  'aria-keyshortcuts'?: string;
  'aria-disabled'?: boolean;
  'aria-describedby'?: string;
  onPrimaryClick?: React.MouseEventHandler<HTMLButtonElement>;
  onPrimaryPointerDown?: React.PointerEventHandler<HTMLButtonElement>;
  onPrimaryMouseDown?: React.MouseEventHandler<HTMLButtonElement>;
  pressed?: boolean;
  pressedVariant?: ButtonPressedVariant;
  primaryRef?: React.Ref<HTMLElement>;
  groupLabel?: string;
  menuLabel?: string;
  menuTooltip?: boolean | string;
  items: readonly ItemsMenuItem[];
  disabled?: boolean;
  busy?: boolean;
  busyLabel?: string;
  /** Something shown at the end of the main button, such as a count. */
  status?: React.ReactNode;
  side?: ItemsMenuProps['side'];
  align?: ItemsMenuProps['align'];
  collisionPadding?: ItemsMenuProps['collisionPadding'];
  finalFocus?: ItemsMenuProps['finalFocus'];
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  className?: string;
}

export function viewNameOfFilters(line: readonly SaidOfFilterItem[]) {
  let [first, ...others] = line as readonly [SaidOfFilterItem, ...SaidOfFilterItem[]],
    condition = others.length === 0 && first.kind === 'test' ? first.test.condition : null;
  if (condition?.kind === 'textIs') return condition.text;
  if (condition?.kind !== 'textIsNot') return joinMessageParts(describeFilterLineAlternatives(line));
  return translateMessage(
    {
      defaultMessage: 'Not {value}',
      id: 'OWNBH1YQdX',
    },
    {
      value: condition.text,
    },
  );
}

export function offeredViewName(
  lines: readonly (readonly SaidOfFilterItem[])[],
  sortSaid: SaidOfSortColumn | null,
  namesTaken: readonly string[],
  longestName: number,
) {
  let [firstLine, lastLine] = [lines[0], lines.at(-1)],
    named = firstLine !== void 0 ? viewNameOfFilters(firstLine) : sortSaid === null ? '' : viewNameOfSort(sortSaid),
    mostGraphemes = Math.min(VIEW_NAME_MAX, longestName - 3),
    cut = cutViewName(named, mostGraphemes),
    offered = cut === '' ? namedViewMessages.newView() : cut,
    isFree = (name: string) => !namesTaken.some((taken) => taken.toLowerCase() === name.toLowerCase());
  if (isFree(offered)) return offered;
  let withLast = lastLine === void 0 || lastLine === firstLine ? offered : cutViewName(joinWithCommas([named, viewNameOfFilters(lastLine)]), mostGraphemes);
  if (isFree(withLast)) return withLast;
  let number = 2;
  while (!isFree(numberedViewName(offered, number))) number += 1;
  return numberedViewName(offered, number);
}

export function ButtonGroupSeam({ variant, line }: ButtonGroupSeamProps) {
  let paints = BUTTON_GROUP_SEAM_PAINTS[variant];
  if (!paints)
    return <span aria-hidden={!0} className={`w-px shrink-0 self-stretch ${variant === 'ghost' ? '' : BUTTON_GROUP_FORCED_SEAM_CLASS}`} />;
  return <span aria-hidden={!0} className={`relative w-px shrink-0 self-stretch ${paints.seam} ${BUTTON_GROUP_HOVER_SEAM_CLASS} ${BUTTON_GROUP_DISABLED_SEAM_CLASS} ${BUTTON_GROUP_FORCED_DISABLED_SEAM_CLASS} ${line ? '' : BUTTON_GROUP_FORCED_SEAM_CLASS}`}>{line &&
      <span data-ui-seam-line="" className={`absolute inset-x-0 inset-y-1/4 ${paints.line} ${BUTTON_GROUP_FORCED_LINE_CLASS}`} />}</span>;
}

export function SplitButtonGroup({
  'aria-label': label,
  variant = 'spaced',
  orientation = 'horizontal',
  size,
  buttonVariant = 'secondary',
  dividers = !0,
  className,
  children,
  ...divProps
}: SplitButtonGroupProps) {
  let isJoined = variant === 'joined',
    parts = React.Children.toArray(children),
    lastIndex = parts.length - 1,
    hasSeams = isJoined && lastIndex > 0,
    sharedOfPlace = React.useMemo(() => {
      let shared = {
        size,
        buttonVariant,
        enforceVariant: isJoined,
      };
      return {
        start: {
          ...shared,
          joined: hasSeams ? ('start' as const) : void 0,
        },
        middle: {
          ...shared,
          joined: hasSeams ? ('middle' as const) : void 0,
        },
        end: {
          ...shared,
          joined: hasSeams ? ('end' as const) : void 0,
        },
      };
    }, [size, buttonVariant, isJoined, hasSeams]);
  return <div data-ui="ButtonGroup" {...divProps} role="group" aria-label={label} {...getSizeAttribute(size)} className={cn(
      'relative inline-flex w-fit shrink-0',
      orientation === 'vertical' ? 'flex-col items-stretch' : 'items-stretch',
      hasSeams ? 'h-fit' : '',
      (orientation === 'vertical' || lastIndex === 0) && !overridesButtonPosition(className, divProps.style) ? BUTTON_CAP_CLASS : '',
      hasSeams ? `rounded ${buttonVariant === 'secondary' ? BUTTON_GROUP_EDGE_CLASS : ''}` : isJoined ? '' : 'gap-xs',
      hasSeams && buttonVariant !== 'ghost' ? BUTTON_GROUP_FORCED_EDGE_CLASS : '',
      className,
    )}><TooltipGroup>{parts.map((part, index) => {
        const place = index === 0 ? 'start' : index === lastIndex ? 'end' : 'middle';
        return (<React.Fragment key={React.isValidElement(part) ? part.key : index}>{hasSeams &&
                index > 0 &&
                <ButtonGroupSeam variant={buttonVariant} line={dividers} />}<ButtonGroupContext.Provider value={sharedOfPlace[place]}><div data-ui-segment="" className="contents">{part}</div></ButtonGroupContext.Provider></React.Fragment>);
      })}</TooltipGroup></div>;
}

export function BusyButtonGroup(props: BusyButtonGroupProps) {
  const { busyLabel, ...groupProps } = props,
    { variant = 'spaced', orientation = 'horizontal', children, size, buttonVariant = 'secondary' } = props,
    canCollapse = variant === 'spaced' && orientation === 'horizontal',
    split = React.useMemo(() => (canCollapse ? splitButtonParts(children) : null), [canCollapse, children]),
    isCollapsing = split !== null && split !== 'unrecognised';
  if (split === 'unrecognised')
    noteButtonGroupMisuse(
      'ButtonGroup.introspect',
      "ButtonGroup: a child can't become a menu item (wrapped, link, non-string label, or DropdownButton with JSX items), so the group stays expanded.",
    );
  const wrapRef = React.useRef<HTMLSpanElement>(null),
    [isCollapsed, setCollapsed] = React.useState(!1),
    widthNeededRef = React.useRef(0);
  if (
    (useIsomorphicLayoutEffect(() => {
      if (!isCollapsing) return;
      let wrap = wrapRef.current,
        row = wrap?.parentElement ?? null;
      if (wrap === null || row === null) return;
      let Observer = getResizeObserver(row);
      if (Observer === void 0) return;
      let measure = () => {
        let roomWidth = elementInnerWidth(row);
        if (roomWidth <= 0) return;
        if (!isSingleRowFlex(row)) {
          if (isCollapsed) setCollapsed(!1);
          return;
        }
        if (isCollapsed) {
          if (roomWidth >= widthNeededRef.current + 64) setCollapsed(!1);
          return;
        }
        let group = wrap.firstElementChild;
        if (!isHtmlElement(group)) return;
        let widthNeeded = flexRowWidth(row, wrap, group.getBoundingClientRect().width);
        if (((widthNeededRef.current = widthNeeded), roomWidth < widthNeeded)) setCollapsed(!0);
      };
      measure();
      let observer = new Observer(measure);
      observer.observe(row);
      let group = wrap.firstElementChild;
      if (isHtmlElement(group)) observer.observe(group);
      return () => observer.disconnect();
    }, [isCollapsing, isCollapsed]),
    !canCollapse)
  )
    return <SplitButtonGroup {...groupProps} />;
  const isShownCollapsed = isCollapsing && isCollapsed;
  return <span ref={wrapRef} className="contents" data-ui-collapsing={isCollapsing ? '' : void 0} data-collapsed={isShownCollapsed ? '' : void 0}>{isShownCollapsed
      ? (<SplitButtonMain {...(split.primary.iconOnly && split.primary.icon !== void 0
            ? {
                icon: split.primary.icon,
                'aria-label': split.primary.label,
              }
            : {
                label: split.primary.label,
              })} variant={split.primary.variant ?? buttonVariant} size={size} pressed={split.primary.pressed} pressedVariant={split.primary.pressedVariant} disabled={split.primary.disabled || split.primary.held} busy={split.primary.busy} busyLabel={busyLabel} onPrimaryClick={split.primary.onClick} items={split.overflow} className={props.className} />)
      : <SplitButtonGroup {...groupProps} />}</span>;
}

export function isElementOfDisplayName<Props>(element: React.ReactElement, displayName: string): element is React.ReactElement<Props> {
  return (element.type as NamedComponent)?.displayName === displayName;
}

export function isElementOfComponent<Props>(element: React.ReactElement, component: React.ComponentType<Props> | React.ForwardRefExoticComponent<Props>): element is React.ReactElement<Props> {
  let displayName = (element.type as NamedComponent)?.displayName;
  return element.type === component || (!!displayName && displayName === component.displayName);
}

export function flattenFragments(children: React.ReactNode) {
  return React.Children.toArray(children).flatMap((child) =>
    React.isValidElement<{ children?: React.ReactNode }>(child) && child.type === React.Fragment ? React.Children.toArray(child.props.children) : [child],
  );
}

export function splitButtonParts(children: React.ReactNode): SplitButtonParts | 'unrecognised' | null {
  let parts = flattenFragments(children);
  if (parts.length < 2) return null;
  let overflow: ItemsMenuItem[] = [],
    primary: SplitPrimary | null = null,
    isAnyOverflowOn = !1;
  for (let part of parts) {
    if (!React.isValidElement(part)) return 'unrecognised';
    if (isElementOfComponent<SplitPartButtonProps>(part, Button)) {
      let buttonProps = part.props;
      if ('href' in buttonProps && buttonProps.href !== void 0) return 'unrecognised';
      let icon = typeof buttonProps.icon === 'string' ? (buttonProps.icon as IconName) : void 0,
        label = buttonProps.iconOnly === !0 ? buttonProps['aria-label'] : typeof buttonProps.children === 'string' ? buttonProps.children : null;
      if (label === null) return 'unrecognised';
      let onClick = buttonProps.onClick;
      if (onClick === void 0 || buttonProps.type === 'submit' || buttonProps.type === 'reset' || 'render' in buttonProps) return null;
      let isHeld = buttonProps.armed !== void 0 && !buttonProps.armed;
      if (primary === null)
        primary = {
          label,
          icon,
          iconOnly: buttonProps.iconOnly === !0,
          onClick,
          pressed: buttonProps.pressed,
          pressedVariant: buttonProps.pressedVariant,
          disabled: buttonProps.disabled,
          held: isHeld,
          busy: buttonProps.busy,
          variant: buttonProps.variant,
        };
      else
        ((isAnyOverflowOn ||= buttonProps.disabled !== !0),
          overflow.push({
            icon,
            label,
            disabled: buttonProps.busy || isHeld ? !0 : buttonProps.disabled,
            onSelect:
              buttonProps.busy === void 0 &&
              buttonProps['aria-pressed'] === void 0 &&
              buttonProps['aria-checked'] === void 0 &&
              buttonProps['aria-expanded'] === void 0
                ? onClick
                : (...event: [React.MouseEvent<HTMLButtonElement>]) => void onClick(...event),
            shortcut: 'shortcut' in buttonProps && !buttonProps.hideShortcut ? buttonProps.shortcut : void 0,
            ...(buttonProps.pressed !== void 0 && {
              checked: buttonProps.pressed,
              checkedRole: 'checkbox',
              keepOpen: !0,
            }),
          }));
    } else if (isElementOfDisplayName<DropdownButtonPartProps>(part, 'DropdownButton')) {
      let dropdownProps = part.props;
      if (!Array.isArray(dropdownProps.items)) return 'unrecognised';
      let label =
        dropdownProps.trigger === 'label' || dropdownProps.trigger === void 0
          ? typeof dropdownProps.label === 'string'
            ? dropdownProps.label
            : null
          : dropdownProps['aria-label'];
      if (label === null) return 'unrecognised';
      ((isAnyOverflowOn ||= dropdownProps.disabled !== !0),
        overflow.push({
          icon: 'icon' in dropdownProps ? dropdownProps.icon : void 0,
          label,
          disabled: dropdownProps.disabled,
          items: dropdownProps.items,
        }));
    } else return 'unrecognised';
  }
  if (primary === null) return null;
  if (primary.disabled === !0 && isAnyOverflowOn) return null;
  return {
    primary,
    overflow,
  };
}

/** Where a button group's children cannot be read, the group says nothing and stays expanded. */
export function noteButtonGroupMisuse(_where: string, _what: string) {}

export function SplitButtonMain({
  variant = 'secondary',
  size,
  label,
  icon,
  shortcut,
  hideShortcut,
  tooltip = !1,
  tooltipSide,
  indicator,
  'aria-label': ariaLabel,
  'aria-expanded': ariaExpanded,
  'aria-haspopup': ariaHasPopup,
  'aria-controls': ariaControls,
  'aria-keyshortcuts': ariaKeyShortcuts,
  'aria-disabled': ariaDisabled,
  'aria-describedby': ariaDescribedBy,
  onPrimaryClick,
  onPrimaryPointerDown,
  onPrimaryMouseDown,
  pressed,
  pressedVariant,
  primaryRef,
  groupLabel,
  menuLabel,
  menuTooltip,
  items,
  disabled,
  busy,
  busyLabel,
  status,
  side,
  align = 'end',
  collisionPadding,
  finalFocus,
  open,
  onOpenChange,
  className,
}: SplitButtonMainProps) {
  let moreOptionsWords = useLabel('moreOptions', 'More options'),
    menuName = menuLabel ?? moreOptionsWords,
    isCaretQuiet = !disabled && (variant === 'secondary' || variant === 'ghost'),
    [isOpenOwn, setOpenOwn] = React.useState(!1),
    isOpen = open ?? isOpenOwn,
    changeOpen = (isOpenNow: boolean) => {
      (setOpenOwn(isOpenNow), onOpenChange?.(isOpenNow));
    },
    hasStatus = status !== void 0 && status !== null && status !== !1,
    isGhostWithStatus = variant === 'ghost' && hasStatus,
    isNarrowGhost = variant === 'ghost' && !hasStatus,
    triggerStyle = isNarrowGhost ? SPLIT_TRIGGER_NARROW_STYLE : variant !== 'ghost' ? SPLIT_TRIGGER_STYLE : SPLIT_TRIGGER_AUTO_STYLE,
    ariaProps = {
      ...(ariaKeyShortcuts !== void 0
        ? {
            'aria-keyshortcuts': ariaKeyShortcuts,
          }
        : void 0),
      ...(ariaDisabled !== void 0 && !busy
        ? {
            'aria-disabled': ariaDisabled,
          }
        : void 0),
      ...(ariaDescribedBy !== void 0
        ? {
            'aria-describedby': ariaDescribedBy,
          }
        : void 0),
    },
    primary = <div className="contents">{label === void 0
          ? (<GroupButton ref={primaryRef} busy={busy} busyLabel={busyLabel} disabled={disabled} pressed={pressed} pressedVariant={pressedVariant} onClick={onPrimaryClick} onPointerDown={onPrimaryPointerDown} onMouseDown={onPrimaryMouseDown} icon={icon} iconOnly={!0} aria-label={ariaLabel ?? ''} aria-expanded={ariaExpanded} aria-haspopup={ariaHasPopup} aria-controls={ariaControls} {...ariaProps} tooltip={tooltip} tooltipSide={tooltipSide} indicator={indicator} className={clsx(
                hasStatus && 'peer/slot',
                isGhostWithStatus && SPLIT_MAIN_ROUNDING_CLASS,
                isNarrowGhost && SPLIT_OPEN_NO_POINTER_CLASS,
                isNarrowGhost && SPLIT_GHOST_HOVER_CLASS,
                isNarrowGhost && SPLIT_MAIN_HIT_CLASS,
              )} />)
          : (<GroupButton ref={primaryRef} busy={busy} busyLabel={busyLabel} disabled={disabled} pressed={pressed} pressedVariant={pressedVariant} onClick={onPrimaryClick} onPointerDown={onPrimaryPointerDown} onMouseDown={onPrimaryMouseDown} aria-expanded={ariaExpanded} aria-haspopup={ariaHasPopup} aria-controls={ariaControls} {...ariaProps} icon={icon} shortcut={shortcut} hideShortcut={hideShortcut} className={clsx(
                SPLIT_MAIN_SHRINK_CLASS,
                isNarrowGhost && SPLIT_GHOST_HOVER_CLASS,
                isNarrowGhost && SPLIT_MAIN_HIT_CLASS,
                hasStatus && 'peer/slot',
                isGhostWithStatus && SPLIT_MAIN_ROUNDING_CLASS,
              )} style={hasStatus ? SPLIT_MAIN_END_STYLE : void 0}>{label}</GroupButton>)}{hasStatus &&
          (<span className={cn(
              'flex shrink-0 items-center self-stretch pe-[min(var(--ui-pad-md),var(--ui-button-pad-max,var(--ui-pad-md)))]',
              isGhostWithStatus && SPLIT_TRIGGER_ROUNDING_CLASS,
              BUTTON_GROUP_SEAM_PAINTS[variant]?.seam,
              SPLIT_SLOT_HOVER_PAINTS[variant],
              pressed !== !0 && SPLIT_SLOT_ACTIVE_PAINTS[variant],
              SPLIT_SLOT_HOVER_PAINTS[variant] === void 0 ? SPLIT_SLOT_DISABLED_CLASS : SPLIT_SLOT_DISABLED_TEXT_CLASS,
              BUTTON_GROUP_SEAM_PAINTS[variant] && SPLIT_SLOT_DISABLED_FILL_CLASS,
            )}>{status}</span>)}</div>;
  return <SplitButtonGroup data-ui="SplitDropdownButton" aria-label={groupLabel ?? (typeof label === 'string' ? label : (ariaLabel ?? menuName))} variant="joined" buttonVariant={variant} size={size} className={cn(
      'group/split',
      overridesButtonHeight(className, void 0)
        ? BUTTON_WRAP_OFF_CLASS
        : !overridesButtonPosition(className, void 0) && 'max-w-full',
      isNarrowGhost && SPLIT_PAINT_CLIP_CLASS,
      className,
    )} data-popup-open={isOpen ? '' : void 0} data-disabled={disabled || void 0}>{primary}<ItemsMenu iconOnly={!0} icon={<Icon name={isNarrowGhost ? 'CaretDownSmall' : 'CaretDown'} size={isNarrowGhost ? 'sm' : menuCaretSize(size)} style={isNarrowGhost ? SPLIT_PAINT_MARGIN_STYLE : void 0} className={isCaretQuiet ? 'text-secondary' : void 0} />} aria-label={menuName} busyLabel={busy ? void 0 : busyLabel} tooltip={menuTooltip ?? isNarrowGhost} disabled={disabled} className={cn(
          label !== void 0 && 'h-auto',
          variant === 'ghost' && [
            SPLIT_HIT_AREA_CLASS,
            isNarrowGhost && SPLIT_TRIGGER_HIT_CLASS,
            isNarrowGhost && SPLIT_EXPANDED_CLASS,
            isNarrowGhost && SPLIT_GHOST_HOVER_CLASS,
          ],
        )} items={items} side={side} align={align} collisionPadding={collisionPadding} finalFocus={finalFocus} open={open} onOpenChange={changeOpen} style={triggerStyle} /></SplitButtonGroup>;
}

export const VIEW_NAME_MAX = 32;

export const viewNameOfSort = ({ column }: Pick<SaidOfSortColumn, 'column'>) =>
  translateMessage(
    {
      defaultMessage: 'By {column}',
      id: 'QA+mRjQh+e',
    },
    {
      column: ruleColumnName(column),
    },
  );

export const numberedViewName = (name: string, number: number) =>
  translateMessage(
    {
      defaultMessage: '{name} {number, number}',
      id: 'p0r/ToU8nd',
    },
    {
      name,
      number,
    },
  );

export const cutViewName = (name: string, mostGraphemes: number) => cleanNamedViewName(Array.from(graphemesOf(name)).slice(0, mostGraphemes).join(''));

export const BUTTON_GROUP_EDGE_CLASS =
  'after:pointer-events-none after:absolute after:inset-0 after:rounded-[inherit] after:shadow-field';

export const BUTTON_GROUP_FORCED_EDGE_CLASS =
  'forced-colors:after:pointer-events-none forced-colors:after:absolute forced-colors:after:inset-0 forced-colors:after:rounded-[inherit] forced-colors:after:border forced-colors:after:border-solid forced-colors:after:border-[color:CanvasText] forced-colors:[&:not(:has([data-ui-segment]_:is(button,a):not(:disabled:not([aria-busy]))))]:after:border-[color:GrayText]';

export const BUTTON_GROUP_FORCED_LINE_CLASS = 'forced-colors:!bg-[color:CanvasText] forced-colors:!opacity-100';

export const BUTTON_GROUP_FORCED_DISABLED_SEAM_CLASS =
  'forced-colors:[[data-ui-segment]:has(:disabled:not([aria-busy]))+&:has(+[data-ui-segment]_:disabled:not([aria-busy]))>[data-ui-seam-line]]:!bg-[color:GrayText]';

export const BUTTON_GROUP_FORCED_SEAM_CLASS =
  'forced-colors:!bg-[color:CanvasText] forced-colors:[[data-ui-segment]:has(:disabled:not([aria-busy]))+&:has(+[data-ui-segment]_:disabled:not([aria-busy]))]:!bg-[color:GrayText]';

export const BUTTON_GROUP_SEAM_PAINTS: Partial<Record<ButtonVariant, SeamPaints>> = {
  secondary: {
    seam: 'bg-fill-secondary',
    line: 'bg-border',
  },
  primary: {
    seam: 'bg-fill-primary',
    line: 'bg-[var(--ui-on-primary)] opacity-25',
  },
  danger: {
    seam: 'bg-fill-danger',
    line: 'bg-[var(--ui-on-danger)] opacity-25',
  },
  accent: {
    seam: 'bg-fill-secondary',
    line: 'bg-border',
  },
};

export const BUTTON_GROUP_HOVER_SEAM_CLASS =
  '[[data-ui-segment]:hover+&>[data-ui-seam-line]]:opacity-0 [&:has(+[data-ui-segment]:hover)>[data-ui-seam-line]]:opacity-0 [[data-ui-segment]:has([aria-haspopup][aria-expanded=true])+&>[data-ui-seam-line]]:opacity-0 [&:has(+[data-ui-segment]_[aria-haspopup][aria-expanded=true])>[data-ui-seam-line]]:opacity-0 [[data-ui-segment]:has([aria-pressed=true])+&>[data-ui-seam-line]]:opacity-0 [&:has(+[data-ui-segment]_[aria-pressed=true])>[data-ui-seam-line]]:opacity-0';

export const BUTTON_GROUP_DISABLED_SEAM_CLASS =
  '[[data-ui-segment]:has(:disabled:not([aria-busy]))+&:has(+[data-ui-segment]_:disabled:not([aria-busy]))]:opacity-disabled';

export const SPLIT_TRIGGER_STYLE: React.CSSProperties = {
  aspectRatio: 'auto',
  paddingInline: 4,
  minWidth: 0,
};

export const SPLIT_TRIGGER_AUTO_STYLE: React.CSSProperties = {
  ...SPLIT_TRIGGER_STYLE,
  width: 'auto',
};

export const SPLIT_MAIN_SHRINK_CLASS = 'min-w-0 shrink';

export const SPLIT_MAIN_END_STYLE: React.CSSProperties = {
  paddingInlineEnd: 4,
};

export const SPLIT_SLOT_HOVER_PAINTS: Partial<Record<ButtonVariant, string>> = {
  primary: 'peer-hover/slot:bg-fill-primary-hover',
  secondary: 'peer-hover/slot:bg-fill-secondary-hover',
  ghost: 'peer-hover/slot:bg-fill-ghost-hover',
  danger: 'peer-hover/slot:bg-fill-danger-hover',
  accent: 'peer-hover/slot:bg-fill-secondary-hover',
};

export const SPLIT_SLOT_DISABLED_CLASS = 'peer-[:disabled:not([aria-busy])]/slot:opacity-disabled';

export const SPLIT_SLOT_ACTIVE_PAINTS: Partial<Record<ButtonVariant, string>> = {
  primary: 'peer-active/slot:bg-fill-primary-hover',
  secondary: 'peer-active/slot:bg-fill-secondary-hover',
  ghost: 'peer-active/slot:bg-fill-ghost-hover',
  danger: 'peer-active/slot:bg-fill-danger-hover',
};

export const SPLIT_SLOT_DISABLED_TEXT_CLASS = 'peer-[:disabled:not([aria-busy])]/slot:text-muted';

export const SPLIT_SLOT_DISABLED_FILL_CLASS = 'peer-[:disabled:not([aria-busy])]/slot:opacity-disabled';

export const SPLIT_HIT_AREA_CLASS = "after:absolute after:inset-y-0 after:start-0 after:-end-2 after:content-['']";

export const SPLIT_OPEN_NO_POINTER_CLASS = 'group-data-[popup-open]/split:pointer-events-none';

export const SPLIT_MAIN_ROUNDING_CLASS = 'rounded-e-none';

export const SPLIT_TRIGGER_ROUNDING_CLASS = 'rounded-e';

export const SPLIT_GHOST_HOVER_CLASS =
  'group-[:not([data-disabled])]/split:group-hover/split:not-aria-pressed:[&_[data-ui-part=paint]]:bg-fill-ghost-hover group-data-[popup-open]/split:not-aria-pressed:[&_[data-ui-part=paint]]:bg-fill-ghost-hover hover:not-aria-pressed:[&_[data-ui-part=paint]]:bg-fill-ghost-hover';

export const SPLIT_EXPANDED_CLASS = 'aria-expanded:[&_[data-ui-part=paint]]:bg-fill-ghost-hover';

export const SPLIT_TRIGGER_NARROW_STYLE: React.CSSProperties = {
  ...SPLIT_TRIGGER_AUTO_STYLE,
  paddingInline: 1,
  marginInlineStart: 1,
};

export const SPLIT_TRIGGER_HIT_CLASS = 'after:-start-[2px] after:-end-[9px]';

export const SPLIT_MAIN_HIT_CLASS = "after:absolute after:inset-0 after:rounded-s-[inherit] after:content-['']";

export const SPLIT_PAINT_MARGIN_STYLE: React.CSSProperties = {
  margin: -2,
};

export const SPLIT_PAINT_CLIP_CLASS = '[&_[data-ui-part=paint]]:bg-clip-content';


export const GRIP_DOTS_ICON_ELEMENT = <Icon customIcon={GRIP_DOTS_ICON} size="sm" style={{
    fontSize: 16,
  }} />;
export const formatSuggestionLabels = {
  suggested: () =>
    translateMessage({
      defaultMessage: 'Suggested',
      id: 'K8UcT1+bHw',
    }),
  suggestedByAgent: () =>
    translateMessage({
      defaultMessage: 'Suggested by Agent',
      id: 'u19kydsgzq',
    }),
  otherFormats: () =>
    translateMessage({
      defaultMessage: 'Other formats',
      id: 'alGRTYEWzZ',
    }),
  doesNotFit: () =>
    translateMessage({
      defaultMessage: 'This format doesn’t fit this column',
      id: 'vYHd9sQ30d',
    }),
};
export const READING_KIND_ICONS: Record<ImportReading['kind'], { icon: IconName }> = {
  text: {
    icon: 'TextT',
  },
  number: {
    icon: 'Numbers',
  },
  currency: {
    icon: 'DollarSign',
  },
  percent: {
    icon: 'PercentSign',
  },
  date: {
    icon: 'Calendar',
  },
  dateAndTime: {
    icon: 'CalendarClock',
  },
  timeOfDay: {
    icon: 'Clock',
  },
  trueOrFalse: {
    icon: 'CheckSquare',
  },
  dropdown: {
    icon: 'Dropdown',
  },
};
export const SuggestedByAgentHeader = () =>
  <Menu.Header><DrawnAndSaid drawn={formatSuggestionLabels.suggested()} said={formatSuggestionLabels.suggestedByAgent()} /></Menu.Header>;
export const DATE_ORDER_CHOICES: [order: DateOrder, label: () => string, example: string][] = [
  ['dayMonthYear', importColumnMessages.dayFirst, '31/12/2026'],
  ['monthDayYear', importColumnMessages.monthFirst, '12/31/2026'],
  ['yearMonthDay', importColumnMessages.yearFirst, '2026-12-31'],
];
export const NO_FIRST_TEXT_CELLS: ImportTextOnRow[] = [];
export const readingLabelOfColumn = ({ reading, optionCount }: Pick<ImportPreviewColumn, 'reading' | 'optionCount'>) =>
  reading.kind === 'dropdown' ? columnReadingKindLabel('dropdown') : columnReadingWithNoteLabel(reading, optionCount, 0);
export const IMPORT_LINE_NUMBER_SELECTOR = '.sheet-import-line-number';
