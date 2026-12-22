import { Popover } from '../kit/popover.tsx';
import { Layers } from '../ui/repeated-key-guards.tsx';
import { Button } from '../kit/button.tsx';
import { Icon } from '../kit/icon.tsx';
import { OverflowTooltip, Tooltip, TooltipGroup } from '../kit/tooltip.tsx';
import { INTERACTIVE_SHEET_WORDS } from '../messages/line-groups.ts';
import { MENU_CARETS } from '../ui/menu-trigger.tsx';
import { menuItemVariants } from '../kit/menu.tsx';
import * as ReactDOM from 'react-dom';
import { useTouchBelowSm } from '../app/media-queries.ts';
import {
  hasViewsOrAsked,
  useViewsNotice,
  isViewInHandEdited,
  ViewsCard,
  NewViewField,
} from '../import/import-picture.tsx';
import { namedViewChangedByOthers } from './named-view-model.ts';
import * as React from 'react';
import type { ColumnId, SheetId } from '@openartifactsai/sheets-core';
import type { PopoverPopupProps } from '../kit/popover.tsx';
import type { LayerCardProps } from '../ui/repeated-key-guards.tsx';
import type { SortKeyOfColumn } from '../state/event-reducer.ts';
import type { ScenarioRowShared } from '../words/table-holds.ts';
import type { MessagePart } from '../i18n/messages.ts';
import type { SortFilterCardListProps, SortFilterCard } from './sort-filter-card.tsx';
import type { OwnFilterBar, OwnFilterBarLine } from './own-filter-bar.ts';
import type { FilterButtonAt } from './table-drawing.ts';
import type { SortColumnSaid } from './filter-button.ts';
import type { PageView } from '../view/page-view.ts';
import type { StyleWithVariables } from '../grid/cell-drawing.tsx';
import { usePopupGivenUpOnBlur } from '../ui/popup-given-up-on-blur.ts';
import { usePopupFieldFocus } from '../ui/popup-field-focus.ts';
import { useBottomInsetWhileOpen, popupCollisionPadding } from '../shell/bottom-insets.ts';
import { filterMessages, editSortLabel, describeFilterLineAlternatives, editFilterLineLabel, sortMessages, removeFilterLineLabel } from './filter-messages.ts';
import { sortAndFilterMessages, sortedByWords } from './sort-filter-labels.ts';
import { preventMouseDownDefault } from '../ui/dom-events.ts';
import { ruleColumnName } from '../messages/conditional-format.ts';
import { CONTEXT_BAR_PART_ATTRIBUTE } from '../ui/toolbar-tooltip-values.ts';
import { SortFilterCardList } from './sort-filter-card.tsx';
import { lookAgainDelay, LOOK_AGAIN_MAX_DELAY_MS } from '../history/cell-history-popover.tsx';
import { goToAddressLabel } from '../messages/import.ts';
import { joinMessageParts } from '../i18n/messages.ts';
import { ContentsBox } from '../ui/contents-box.tsx';
import type { NamedViewsMenuProps } from './named-views-menu.tsx';
import { WordsWithColumnNames } from '../ui/card-rows.tsx';
import { namedViewMessages } from './named-view-messages.ts';
import { OwnSortPane } from '../import/settings-pane.tsx';
import { columnsToldForSort } from '../links/link-edit-popup.tsx';
import { offeredViewName } from '../import/preview-table.tsx';
import { sheetMessages } from '../i18n/sheet-messages.ts';
import { truncateGraphemes } from '../i18n/grid-action-labels.ts';
/** Where the caret goes once a card or list shuts: an element, or `false` to leave it where it is. */
export type CaretTarget = HTMLElement | false;
/** Asks for the list of a column's own filter, from the element it was opened from. */
export type ColumnListAsked = (tableKey: string, c: ColumnId, opener: HTMLElement | null) => void;
/** The card that sorts and filters a table, to open from the filter bar or beside the table. */
export interface SortFilterCardToAdd extends Omit<SortFilterCardListProps, 'card' | 'onColumnAsked' | 'areViewsInBar'> {
  card: SortFilterCard | null;
  besideTable: PopoverPopupProps['anchor'];
  hangsBesideTable: boolean;
  clearAtFoot: number;
  onDrawn: (popup: HTMLElement | null) => void;
  onOpenChange: (isOpen: boolean, event: Event | null) => void;
}
export interface SortFilterCardPopoverProps {
  cardToAdd: SortFilterCardToAdd;
  onColumnAsked: ColumnListAsked;
  /** The card opens with no filter bar to hold it, so there is no button to add from. */
  isCardAlone?: boolean;
}
/** Whether the refresh button of a sheet's filter bar is offered, and whether it has just come in view. */
export interface RefreshOfferSeen {
  sheetId: SheetId;
  isOffered: boolean;
  hasComeInView: boolean;
}
/** A chip of the filter bar: a line of the filter. */
export interface FilterBarChip {
  key: string;
  tableKey: string;
  c: ColumnId | null;
  words: MessagePart[];
  edit: string;
  onRemoved: () => void;
}
export interface OwnFilterBarViewProps {
  bar: OwnFilterBar;
  cardToAdd: SortFilterCardToAdd | null;
  onColumnAsked: ColumnListAsked;
  columnOpen: FilterButtonAt | null;
  onLineRemoved: (tableKey: string, asks: FilterLineAsked) => void;
  onSortRemoved: (tableKey: string) => void;
  /** Sets the sort of a table; `then` runs once the sort is in. */
  onSortSet: (tableKey: string, by: SortKeyOfColumn[], then?: () => void) => void;
  onSortMadeForEveryone: ((tableKey: string) => void) | null;
  actsOnNamedViews: Omit<NamedViewsMenuProps, 'views'>;
  onRefreshed: (sheetId: SheetId) => void;
  /** Clears the sheet's filters and sorts; those of `tableKeyKept` stay, to be reset to its view. */
  onCleared: (sheetId: SheetId, tableKeyKept: string | null) => void;
  onLookAgain: (sheetId: SheetId) => void;
  onGoingWithCaret: () => void;
  onKeyDown: (keyEvent: React.KeyboardEvent) => void;
  className: string;
  style: StyleWithVariables;
  ref: React.Ref<HTMLFieldSetElement>;
}
/** The line of a filter as asked, as the bar hands it back to be removed. */
export type FilterLineAsked = OwnFilterBarLine['asks'];
/** A change made in an interactive sheet, as its bar shows it. */
export type ChangeOfBar = ScenarioRowShared;
/** Remembers which cross a press began on, so the click removes that chip even when the chips moved under it. */
export interface ChipPressTracker {
  atPress: (onRemoved: () => void) => void;
  atPressGivenUp: () => void;
  atClick: (clicks: number, onRemoved: () => void) => void;
}
export interface ChangeChipMenuProps extends Omit<LayerCardProps, 'mode' | 'ref' | 'anchor' | 'children'> {
  isOpen: boolean;
  setIsOpen: (isOpen: boolean) => void;
  opener: React.ReactElement;
  opensOnHover?: boolean;
  onGoingWithCaret: () => void;
  children: React.ReactNode;
}
/** What the chips of changes do: tell when a control goes with the caret, put a cell back, go to it. */
export interface ChangeChipActs {
  /** Set as the ref of each control: when the control goes while it has the caret, the caret goes on. */
  tellWhenGoing: React.RefCallback<HTMLElement>;
  onReset: (change: ChangeOfBar) => void;
  onGoneTo: (change: ChangeOfBar) => void;
  onGoingWithCaret: () => void;
}
export interface ChangeChipProps extends ChangeChipActs {
  change: ChangeOfBar;
}
export interface MoreChangesChipProps extends ChangeChipActs {
  changes: ChangeOfBar[];
  countHidden: number;
  isOpen: boolean;
  setIsOpen: (isOpen: boolean) => void;
}
export interface ChangeChipsRowProps extends ChangeChipActs {
  changes: ChangeOfBar[];
}
/** The room chips have in a line, the gap between them, and the width of the chip that says how many more. */
export interface RoomForChips {
  room: number;
  gap: number;
  widthOfMore: number;
}
export interface SheetChangesBarProps extends Omit<ChangeChipActs, 'tellWhenGoing'> {
  changes: ChangeOfBar[];
  onUndone: (() => void) | null;
  onSaved: (() => void) | null;
  onKeyDown: (keyEvent: React.KeyboardEvent) => void;
  className: string;
  ref: React.Ref<HTMLFieldSetElement>;
}
export function SortFilterCardPopover({
  cardToAdd: { card, besideTable, hangsBesideTable, clearAtFoot, onDrawn, onOpenChange, ...listProps },
  onColumnAsked,
  isCardAlone = false,
}: SortFilterCardPopoverProps) {
  let addButtonRef = React.useRef<HTMLButtonElement | null>(null);
  let isOpen = card !== null;
  let [lastCard, setLastCard] = React.useState(card);
  if (card !== null && card !== lastCard) setLastCard(card);
  let [isBesideTable, setBesideTable] = React.useState(hangsBesideTable);
  if (isOpen && hangsBesideTable !== isBesideTable) setBesideTable(hangsBesideTable);
  let shut = React.useCallback(() => onOpenChange(false, null), [onOpenChange]);
  let { isGivenUp, holdPopup, noteFocus } = usePopupGivenUpOnBlur(isOpen, shut);
  let popupRef = React.useRef<HTMLElement | null>(null);
  let setPopup = React.useCallback(
    (popup: HTMLElement | null) => {
      popupRef.current = popup;
      holdPopup(popup);
      onDrawn(popup);
    },
    [holdPopup, onDrawn],
  );
  let initialFocus = usePopupFieldFocus(popupRef);
  let collisionPadding = useBottomInsetWhileOpen(isOpen, false, isCardAlone);
  React.useLayoutEffect(() => {
    if (isOpen && popupRef.current !== null) onDrawn(popupRef.current);
  }, [isOpen, onDrawn]);
  return <>{!isCardAlone &&
        <Button ref={addButtonRef} variant="ghost" size="xs" iconOnly flush icon={<Icon name="Add" size="sm" />} className="sheet-own-filter-add text-accent" aria-label={filterMessages.addFilterOrSort()} tooltip aria-haspopup="dialog" aria-expanded={isOpen} onClick={({ nativeEvent: event }) => onOpenChange(!isOpen, event)} />}<Popover.Root open={isOpen && !isGivenUp} onOpenChange={(willOpen, { event, reason }) => {
          let isInsideAddButton = event.target instanceof Node && addButtonRef.current?.contains(event.target);
          if (willOpen || isInsideAddButton === true) return;
          let isOnOwnFilterButton =
            event.target instanceof Element && event.target.closest(OWN_FILTER_BUTTON_SELECTOR) !== null;
          if (reason === 'outside-press' && isOnOwnFilterButton) return;
          onOpenChange(false, event);
        }}><Layers.Card mode="takes" ref={setPopup} anchor={isBesideTable ? besideTable : addButtonRef} side="bottom" align="start" collisionAvoidance={SORT_FILTER_COLLISION_AVOIDANCE} collisionPadding={popupCollisionPadding(Math.max(collisionPadding, clearAtFoot))} padding="none" aria-label={sortAndFilterMessages.sortAndFilter()} initialFocus={initialFocus} finalFocus={(giveBack) =>
            giveBack({
              isAfterChoiceToo: true,
            })} onFocus={noteFocus} {...{
            [CONTEXT_BAR_PART_ATTRIBUTE]: true,
          }}>{lastCard !== null &&
            (<SortFilterCardList card={lastCard} areViewsInBar={!isCardAlone} {...listProps} onColumnAsked={(tableKey: string, c: ColumnId) => {
                if (isCardAlone || addButtonRef.current !== null) onColumnAsked(tableKey, c, addButtonRef.current);
              }} />)}</Layers.Card></Popover.Root></>;
}
export function useOwnFilterLookAgain(
  { sheetId, behindAsOf, dayAwaitedSinceTry }: Pick<OwnFilterBar, 'sheetId' | 'behindAsOf' | 'dayAwaitedSinceTry'>,
  onLookAgain: (sheetId: SheetId) => void,
): void {
  let behindSinceRef = React.useRef<number | null>(null);
  React.useEffect(() => {
    if (behindAsOf === null) {
      behindSinceRef.current = null;
      return;
    }
    behindSinceRef.current ??= performance.now();
    let timer = setTimeout(
      () => {
        behindSinceRef.current = null;
        onLookAgain(sheetId);
      },
      lookAgainDelay(performance.now() - behindSinceRef.current),
    );
    return () => clearTimeout(timer);
  }, [sheetId, behindAsOf, onLookAgain]);
  React.useEffect(() => {
    if (dayAwaitedSinceTry === null) return;
    let timer = setTimeout(() => onLookAgain(sheetId), LOOK_AGAIN_MAX_DELAY_MS);
    return () => clearTimeout(timer);
  }, [sheetId, dayAwaitedSinceTry, onLookAgain]);
}


export function makeChipPressTracker(): ChipPressTracker {
  let removeOfPress: (() => void) | null = null;
  return {
    atPress: (onRemoved) => void (removeOfPress = onRemoved),
    atPressGivenUp: () => void (removeOfPress = null),
    atClick: (clicks, onRemoved) => {
      let remove = clicks === 0 ? onRemoved : (removeOfPress ?? onRemoved);
      ((removeOfPress = null), remove());
    },
  };
}

export function ChangeChipMenu({
  isOpen,
  setIsOpen,
  opener,
  opensOnHover = !1,
  onGoingWithCaret,
  children,
  ...cardProps
}: ChangeChipMenuProps) {
  React.useEffect(() => {
    if (!isOpen) return;
    let shut = () => setIsOpen(!1);
    return (window.addEventListener('blur', shut), () => window.removeEventListener('blur', shut));
  }, [isOpen, setIsOpen]);
  let cardRef = React.useRef<HTMLDivElement | null>(null),
    giveCaretOnIfInside = React.useEffectEvent(() => {
      if (cardRef.current?.matches(':focus-within') === !0 && document.hasFocus()) onGoingWithCaret();
    });
  React.useLayoutEffect(() => () => giveCaretOnIfInside(), []);
  let [anchor, setAnchor] = React.useState<{ getBoundingClientRect: () => DOMRect }>(),
    isShutByKeyRef = React.useRef(!1);
  return <Popover.Root open={isOpen} onOpenChange={(willOpen, { trigger, event }) => {
      isShutByKeyRef.current = !willOpen && event instanceof KeyboardEvent;
      let triggerBox = trigger?.getBoundingClientRect();
      if (willOpen && triggerBox !== void 0)
        setAnchor({
          getBoundingClientRect: () => triggerBox,
        });
      setIsOpen(willOpen);
    }}><Popover.Trigger openOnHover={opensOnHover} delay={250} closeDelay={150} render={opener} onMouseDown={(mouseEvent) => mouseEvent.stopPropagation()} onClick={({ currentTarget }) =>
          currentTarget.focus({
            preventScroll: !0,
          })} /><Layers.Card mode="takes" {...cardProps} ref={cardRef} anchor={anchor} side="bottom" align="start" sideOffset={10} padding="xs" finalFocus={() => isShutByKeyRef.current}>{children}</Layers.Card></Popover.Root>;
}

export function ChangeChip({ change, tellWhenGoing, onReset, onGoneTo, onGoingWithCaret }: ChangeChipProps) {
  let [isOpen, setIsOpen] = React.useState(!1);
  return <ChangeChipItem><ChangeChipMenu isOpen={isOpen} setIsOpen={setIsOpen} opensOnHover={!0} className="sheet-change-card" aria-label={change.label} initialFocus={(openedBy: string) => openedBy === 'keyboard'} onGoingWithCaret={onGoingWithCaret} opener={<button ref={tellWhenGoing} type="button" className="sheet-own-filter-line-edit outline-none focus-visible:shadow-focus focus-visible:outline-hidden" aria-label={changeLabel(change)}><ChangeWords change={change} /></button>}><div className="sheet-change-card-parts"><span className="sheet-change-values"><bdi className="sheet-change-was">{blankOrValue(change.was)}</bdi><ChangeArrow /><bdi className="sheet-change-now">{blankOrValue(change.now)}</bdi></span><Button variant="ghost" size="sm" onClick={() => onGoneTo(change)}>{goToAddressLabel(cellPlaceLabel(change))}</Button></div></ChangeChipMenu><Tooltip content={resetChangeLabel(change)} side="bottom"><Button ref={tellWhenGoing} variant="ghost" size="xxs" iconOnly={!0} icon={<Icon name="X" size="xs" />} className="sheet-own-filter-line-remove" aria-label={INTERACTIVE_SHEET_WORDS.resetOne(change.label, blankOrValue(change.was))} tooltip={!1} onClick={() => onReset(change)} /></Tooltip></ChangeChipItem>;
}

export function MoreChangesChip({
  changes,
  countHidden,
  isOpen,
  setIsOpen,
  tellWhenGoing,
  onReset,
  onGoneTo,
  onGoingWithCaret,
}: MoreChangesChipProps) {
  let changesWords = INTERACTIVE_SHEET_WORDS.changes(changes.length),
    placesId = React.useId(),
    areAllHidden = countHidden === changes.length;
  return <ChangeChipMenu isOpen={isOpen} setIsOpen={setIsOpen} className="sheet-changes-listed" aria-label={changesWords} onGoingWithCaret={onGoingWithCaret} opener={<Button ref={tellWhenGoing} variant="ghost" size="xs" className="sheet-changes-count" aria-label={areAllHidden ? changesWords : INTERACTIVE_SHEET_WORDS.moreOfAll(countHidden, changes.length)}>{areAllHidden ? changesWords : INTERACTIVE_SHEET_WORDS.moreChanges(countHidden)}{MENU_CARETS.toolbar}</Button>}><ul>{changes.map((change, index) =>
        (<li key={change.key} className={menuItemVariants({
              className: 'sheet-change-row',
            })}><button ref={tellWhenGoing} type="button" className="sheet-change-name outline-none" aria-label={changeLabel(change)} aria-describedby={`${placesId}-${index}`} onClick={() => onGoneTo(change)}><bdi>{change.label}</bdi></button><span id={`${placesId}-${index}`} hidden={!0}>{goToAddressLabel(cellPlaceLabel(change))}</span><span className="sheet-change-before"><Tooltip content={resetChangeLabel(change)} side="top"><Button ref={tellWhenGoing} variant="ghost" size="xs" iconOnly={!0} icon="ArrowCounterClockwise" className="sheet-change-reset" aria-label={INTERACTIVE_SHEET_WORDS.resetOne(change.label, blankOrValue(change.was))} tooltip={!1} onClick={() => onReset(change)} /></Tooltip><bdi aria-hidden={!0} className="sheet-change-was">{blankOrValue(change.was)}</bdi></span><ChangeArrow /><bdi aria-hidden={!0} className="sheet-change-now">{blankOrValue(change.now)}</bdi></li>),
      )}</ul></ChangeChipMenu>;
}

export function chipsThatFit(widths: number[], count: number, { room, gap, widthOfMore }: RoomForChips): number {
  let widthSoFar = 0;
  for (let [index, width] of widths.entries())
    if (((widthSoFar += width + gap), widthSoFar + (index + 1 < count ? widthOfMore : -gap) > room)) {
      let widthOfAll = widths.reduce((sum, chipWidth) => sum + chipWidth + gap, -gap);
      return widths.length === count && widthOfAll <= room ? count : index;
    }
  return widths.length;
}

export function ChangeChipsRow({ changes, ...acts }: ChangeChipsRowProps) {
  let roomRef = React.useRef<HTMLDivElement | null>(null),
    measuredRef = React.useRef<HTMLUListElement | null>(null),
    [countThatFits, setCountThatFits] = React.useState(CHANGE_CHIPS_GAP),
    changeCount = changes.length;
  React.useLayoutEffect(() => {
    let [roomBox, measured] = [roomRef.current, measuredRef.current];
    if (roomBox === null || measured === null) return;
    let observer = new ResizeObserver(() => {
      let widths = [...measured.children].map((chip) => chip.getBoundingClientRect().width),
        gap = Number.parseFloat(getComputedStyle(measured).columnGap),
        fitting = chipsThatFit(widths, changeCount, {
          room: roomBox.clientWidth,
          gap,
          widthOfMore: MORE_CHIP_WIDTH,
        });
      ReactDOM.flushSync(() => setCountThatFits(fitting === changeCount ? CHANGE_CHIPS_GAP : fitting));
    });
    return (observer.observe(roomBox), observer.observe(measured), () => observer.disconnect());
  }, [changeCount]);
  let [isMoreOpen, setMoreOpen] = React.useState(!1),
    countShown = isMoreOpen ? Math.min(countThatFits, changeCount - 1) : countThatFits,
    shown = useTouchBelowSm() ? [] : changes.slice(0, countShown);
  return <div ref={roomRef} className="sheet-changes-room"><ul ref={measuredRef} aria-hidden={!0} className="sheet-changes-measured">{changes.slice(0, CHANGE_CHIPS_GAP).map((change) =>
          <ChangeChipItem key={change.key}><ChangeWords change={change} /><span className="sheet-room-of-cross" /></ChangeChipItem>,
        )}</ul>{shown.length > 0 &&
        (<ul>{shown.map((change) =>
            <ChangeChip key={change.key} change={change} {...acts} />,
          )}</ul>)}{shown.length < changeCount &&
        <MoreChangesChip changes={changes} countHidden={changeCount - shown.length} isOpen={isMoreOpen} setIsOpen={setMoreOpen} {...acts} />}</div>;
}

export function focusChipInNextLine(control: Element): boolean {
  let line = control.closest('li'),
    nextLine = line?.nextElementSibling ?? line?.previousElementSibling,
    indexInLine = [...(line?.querySelectorAll('button') ?? [])].indexOf(control as HTMLButtonElement),
    sameInNext = nextLine?.querySelectorAll('button')[indexInLine];
  return (
    sameInNext?.focus({
      preventScroll: !0,
    }),
    sameInNext !== void 0
  );
}
export const OWN_FILTER_BUTTON_SELECTOR = '.sheet-own-filter-button';
export const isEventInsideCurrentTarget = ({ currentTarget, target }: Pick<React.SyntheticEvent<Element>, 'currentTarget' | 'target'>): boolean =>
  target instanceof Node && currentTarget.contains(target);
export const SORT_FILTER_COLLISION_AVOIDANCE: PopoverPopupProps['collisionAvoidance'] = {
  side: 'none',
  align: 'shift',
  fallbackAxisSide: 'none',
};
export const isElementFocused = (element: Element): boolean =>
  element.ownerDocument.activeElement === element && element.ownerDocument.hasFocus();
export const isFilterBarAskOpen = (sheetView: Pick<PageView, 'rowsAskedFor' | 'tableThatFilterBarAddsTo'>): boolean =>
  sheetView.rowsAskedFor?.isOfFilterBar === true && (sheetView.tableThatFilterBarAddsTo !== null || sheetView.rowsAskedFor.isFilterNotDrawnYet);
export const nextRefreshOfferSeen = (seen: RefreshOfferSeen, sheetId: SheetId, isOffered: boolean): RefreshOfferSeen =>
  seen.sheetId === sheetId && seen.isOffered === isOffered
    ? seen
    : {
        sheetId,
        isOffered,
        hasComeInView: isOffered && seen.sheetId === sheetId,
      };


export let NO_CHIP_WIDTHS: SortKeyOfColumn[] = [];

export let NO_CHIPS_SHOWN: SortColumnSaid[] = [];

export let OWN_FILTER_LINE_PROPS = {
  className: 'sheet-own-filter-line rounded-chip bg-tint-blue text-caption font-medium text-accent',
};
export let OwnFilterBarView = React.memo(function ({
  bar,
  cardToAdd,
  onColumnAsked,
  columnOpen,
  onLineRemoved,
  onSortRemoved,
  onSortSet,
  onSortMadeForEveryone,
  actsOnNamedViews,
  onRefreshed,
  onCleared,
  onLookAgain,
  onGoingWithCaret,
  onKeyDown,
  className,
  style,
  ref,
}: OwnFilterBarViewProps) {
  let [chipPresses] = React.useState(makeChipPressTracker),
    caretGoesOnRef = React.useCallback<React.RefCallback<HTMLElement>>(
      (button: HTMLElement) => () => {
        if (isElementFocused(button)) onGoingWithCaret();
      },
      [onGoingWithCaret],
    );
  useOwnFilterLookAgain(bar, onLookAgain);
  let forYouOnlyId = React.useId(),
    { sheetId, isNothingAsked } = bar,
    isFilterTried = cardToAdd?.card?.isFilterTried === !0,
    [linesKept, setLinesKept] = React.useState(bar.lines);
  if (!isFilterTried && linesKept !== bar.lines) setLinesKept(bar.lines);
  let lines = isFilterTried ? linesKept : bar.lines,
    [namedViewsKept, setNamedViewsKept] = React.useState(bar.namedViews);
  if (!isFilterTried && namedViewsKept !== bar.namedViews) setNamedViewsKept(bar.namedViews);
  let namedViews = isFilterTried ? namedViewsKept : bar.namedViews,
    areViewsShown = namedViews !== null && hasViewsOrAsked(namedViews, actsOnNamedViews.onChanged !== null),
    viewInHand = namedViews?.inHand ?? null,
    viewsOpened = useViewsNotice(namedViews?.tableKey ?? null, actsOnNamedViews.onOpenChange),
    viewChangedByOthers = namedViewChangedByOthers(namedViews),
    isRefreshShown = bar.isRefreshOffered || viewChangedByOthers !== null,
    { sort } = bar,
    sortShown =
      sort === null
        ? null
        : {
            ...sort,
            words: sortedByWords(sort.said),
          },
    { toSort } = bar,
    sortChipRef = React.useRef<HTMLLIElement | null>(null),
    actsRef = React.useRef<HTMLDivElement | null>(null),
    [isSortPaneOpen, setSortPaneOpen] = React.useState(!1),
    tableToSort = toSort?.canBeChanged === !0 ? toSort.tableKey : null,
    [lastTableToSort, setLastTableToSort] = React.useState(tableToSort);
  if (tableToSort !== lastTableToSort) (setLastTableToSort(tableToSort), setSortPaneOpen(!1));
  let [sortColumns, setSortColumns] = React.useState(NO_CHIPS_SHOWN);
  if (isSortPaneOpen && toSort !== null && toSort.columns() !== sortColumns) setSortColumns(toSort.columns());
  let { onPicked, onChanged } = actsOnNamedViews,
    hasNamedViews = namedViews !== null && namedViews.all.length > 0,
    isAnyOfOtherTable = [...lines, ...(sort === null ? [] : [sort])].some(({ tableKey }) => tableKey !== namedViews?.tableKey),
    isResetShown = !hasNamedViews || isViewInHandEdited(namedViews!) || isAnyOfOtherTable,
    isClearShown = !hasNamedViews && lines.length === 0 && sort === null,
    isAtRest = (isClearShown || !isResetShown) && !isRefreshShown,
    reset = () => {
      if (!hasNamedViews) return onCleared(sheetId, null);
      if (isAnyOfOtherTable) onCleared(sheetId, namedViews!.tableKey);
      return onPicked(namedViews!.tableKey, viewInHand?.namedViewId ?? null);
    },
    chips: FilterBarChip[] = lines.map(({ tableKey, lineIndex, line, asks, c }) => {
      let lineWords = describeFilterLineAlternatives(line);
      return {
        key: `${tableKey} ${lineIndex}`,
        tableKey,
        c,
        words: lineWords,
        edit: editFilterLineLabel(joinMessageParts(lineWords)),
        onRemoved: () => onLineRemoved(tableKey, asks),
      };
    }),
    linesRef = React.useRef<HTMLUListElement | null>(null),
    chipCountRef = React.useRef(chips.length);
  React.useLayoutEffect(() => {
    let linesBox = linesRef.current;
    if (linesBox !== null && chips.length === chipCountRef.current + 1)
      linesBox.scrollTo({
        left: linesBox.scrollWidth,
      });
    chipCountRef.current = chips.length;
  }, [chips.length]);
  let [refreshSeen, setRefreshSeen] = React.useState<RefreshOfferSeen>({
      sheetId,
      isOffered: isRefreshShown,
      hasComeInView: !1,
    }),
    refreshNow = nextRefreshOfferSeen(refreshSeen, sheetId, isRefreshShown);
  if (refreshNow !== refreshSeen) setRefreshSeen(refreshNow);
  return <fieldset ref={ref} aria-label={sort === null ? filterMessages.filter() : sortMessages.bar(!isNothingAsked)} aria-describedby={sort === null && isNothingAsked ? void 0 : forYouOnlyId} className={`sheet-own-filter-bar ${className}`} data-is-at-rest={isAtRest || void 0} style={style}><ContentsBox onMouseDown={(mouseEvent: React.MouseEvent) => {
        if (isEventInsideCurrentTarget(mouseEvent)) preventMouseDownDefault(mouseEvent);
      }} onKeyDown={(keyEvent: React.KeyboardEvent) => {
        if (isEventInsideCurrentTarget(keyEvent)) onKeyDown(keyEvent);
      }}><div className="sheet-own-filter-parts"><div className="sheet-own-filter-asked"><div className="sheet-own-filter-first"><div className="sheet-view-first">{namedViews !== null && areViewsShown
                      ? <ViewsCard key={namedViews.tableKey} views={namedViews} opened={viewsOpened} {...actsOnNamedViews} />
                      : chips.length === 0 && sortShown === null && filterMessages.allRows()}</div>{(sortShown !== null || chips.length > 0) &&
                  (<ul ref={linesRef} className="sheet-own-filter-lines scroll-fade-x">{toSort !== null &&
                        sortShown !== null &&
                        (<li ref={sortChipRef} {...OWN_FILTER_LINE_PROPS}><button ref={caretGoesOnRef} type="button" className="sheet-own-filter-line-edit outline-none focus-visible:shadow-focus focus-visible:outline-hidden" aria-haspopup="dialog" aria-expanded={isSortPaneOpen} data-opens-sort-card={!0} disabled={!toSort.canBeChanged} aria-label={editSortLabel(sortShown.words)} onClick={() => setSortPaneOpen(!isSortPaneOpen)}><span className="sheet-own-filter-line-words sheet-own-sort-words min-w-0">{sortShown.said.map(({ column, direction }, index) =>
                                  <span key={sortShown.by[index]?.c ?? index} className="sheet-own-sort-word"><bdi>{ruleColumnName(column)}</bdi><Icon name={direction === 'ascending' ? 'ArrowUp' : 'ArrowDown'} customSize={11} /></span>,
                                )}</span></button><Button ref={caretGoesOnRef} variant="ghost" size="xxs" iconOnly={!0} icon={<Icon name="X" size="xs" />} className="sheet-own-filter-line-remove" aria-label={removeFilterLineLabel(sortShown.words)} onClick={() => onSortRemoved(sortShown.tableKey)} /></li>)}{chips.map(({ key, tableKey, words, c, edit, onRemoved }) =>
                        (<li key={key} {...OWN_FILTER_LINE_PROPS}>{c === null
                                ? <OverflowTooltip className="sheet-own-filter-line-words min-w-0"><WordsWithColumnNames words={words} /></OverflowTooltip>
                                : <button type="button" className="sheet-own-filter-line-edit outline-none focus-visible:shadow-focus focus-visible:outline-hidden" aria-haspopup="dialog" aria-expanded={columnOpen?.tableKey === tableKey && columnOpen.c === c} aria-label={edit} onClick={({ currentTarget }) => onColumnAsked(tableKey, c, currentTarget)}><OverflowTooltip className="sheet-own-filter-line-words min-w-0"><WordsWithColumnNames words={words} /></OverflowTooltip></button>}<Button ref={caretGoesOnRef} variant="ghost" size="xxs" iconOnly={!0} icon={<Icon name="X" size="xs" />} className="sheet-own-filter-line-remove" aria-label={removeFilterLineLabel(joinMessageParts(words))} onPointerDown={({ button, isPrimary }) => void (button === 0 && isPrimary && chipPresses.atPress(onRemoved))} onPointerLeave={({ buttons }) => void (buttons !== 0 && chipPresses.atPressGivenUp())} onPointerCancel={chipPresses.atPressGivenUp} onClick={({ detail }) => chipPresses.atClick(detail, onRemoved)} /></li>),
                      )}</ul>)}{cardToAdd !== null &&
                  (<div ref={actsRef} className="sheet-own-filter-acts"><SortFilterCardPopover cardToAdd={tableToSort === null
                          ? cardToAdd
                          : {
                              ...cardToAdd,
                              onCustomSortAsked: () => {
                                (cardToAdd.onOpenChange(!1, null), setSortPaneOpen(!0));
                              },
                            }} onColumnAsked={onColumnAsked} /></div>)}</div></div><span id={forYouOnlyId} hidden={!0}>{sort === null ? filterMessages.filteredForYouOnly() : sortMessages.forYouOnly(!isNothingAsked)}</span><div className="sheet-own-filter-end">{isRefreshShown &&
                (<Tooltip content={viewChangedByOthers !== null
                      ? namedViewMessages.changedByOthers(viewChangedByOthers.name)
                      : sort === null
                        ? filterMessages.refreshFilter()
                        : sortMessages.refresh(!isNothingAsked)}><Button ref={caretGoesOnRef} variant="primary" size="xs" className="sheet-own-filter-refresh" data-has-come-in-view={refreshNow.hasComeInView ? '' : void 0} onAnimationEnd={({ target, currentTarget }) => {
                      if (target === currentTarget)
                        setRefreshSeen({
                          ...refreshNow,
                          hasComeInView: !1,
                        });
                    }} onClick={() => {
                      if (bar.isRefreshOffered) onRefreshed(sheetId);
                      if (namedViews !== null && viewChangedByOthers !== null) onPicked(namedViews.tableKey, viewChangedByOthers.namedViewId);
                    }}>{filterMessages.refresh()}</Button></Tooltip>)}{toSort !== null &&
                <OwnSortPane isOpen={isSortPaneOpen} anchor={sortShown === null ? actsRef : sortChipRef} by={sort?.by ?? NO_CHIP_WIDTHS} columns={sortColumns} onSet={(by: SortKeyOfColumn[], then?: () => void) => onSortSet(toSort.tableKey, by, then)} onTyped={(words: string) => columnsToldForSort(words, toSort.columns())} onMadeForEveryone={sort?.canBeForEveryone === !0 && onSortMadeForEveryone !== null ? () => onSortMadeForEveryone(sort.tableKey) : null} onOpenChange={setSortPaneOpen} onGoingWithCaret={onGoingWithCaret} />}{isResetShown &&
                <Button ref={caretGoesOnRef} variant="ghost" size="xs" className="sheet-own-filter-reset text-accent" aria-label={isClearShown ? void 0 : namedViewMessages.resetTo(viewInHand?.name ?? filterMessages.allRows())} onClick={reset}>{isClearShown ? filterMessages.clearFilter() : namedViewMessages.reset()}</Button>}{namedViews !== null &&
                onChanged !== null &&
                (<NewViewField views={namedViews} opened={viewsOpened} nameOffered={offeredViewName(
                    lines.flatMap(({ tableKey, line }) => (tableKey === namedViews.tableKey ? [line] : [])),
                    sort?.tableKey === namedViews.tableKey ? sort.said[0] : null,
                    namedViews.allInSheet.map(({ name }) => name),
                    namedViews.limits.longestNameOfANamedViewInCharacters,
                  )} refOfButton={caretGoesOnRef} onChanged={onChanged} />)}</div></div></ContentsBox></fieldset>;
});

export let CHANGE_CHIPS_GAP = 24;

export let blankOrValue = (value: string): string => (value === '' ? INTERACTIVE_SHEET_WORDS.blank() : value);

export let resetChangeLabel = ({ was, putBack }: Pick<ChangeOfBar, 'was' | 'putBack'>): string =>
  putBack.value === null ? sheetMessages.clearContents() : INTERACTIVE_SHEET_WORDS.resetTo(blankOrValue(was));

export let cellPlaceLabel = ({ cell }: Pick<ChangeOfBar, 'cell'>): string => `${truncateGraphemes(cell.sheetName, 24)}!${cell.address}`;

export let changeLabel = ({ label, was, now }: Pick<ChangeOfBar, 'label' | 'was' | 'now'>): string =>
  INTERACTIVE_SHEET_WORDS.change(label, blankOrValue(was), blankOrValue(now));

export let ChangeChipItem = ({ children }: { children: React.ReactNode }) =>
  <li className="sheet-own-filter-line sheet-change-chip rounded-chip bg-tint-blue text-caption font-medium text-accent">{children}</li>;

export let ChangeArrow = () =>
  <span aria-hidden={!0} className="sheet-change-arrow"><Icon name="ArrowRight" size="xs" /></span>;

export let ChangeWords = ({ change }: { change: ChangeOfBar }) =>
  <span className="sheet-own-filter-line-words sheet-change-words"><bdi data-names-column="">{change.label}</bdi><bdi>{blankOrValue(change.now)}</bdi></span>;

export let MORE_CHIP_WIDTH = 56;

export let isEventInsideTarget = ({ currentTarget, target }: Pick<React.SyntheticEvent<Element>, 'currentTarget' | 'target'>): boolean =>
  target instanceof Node && currentTarget.contains(target);

export let SheetChangesBar = React.memo(function ({
  changes,
  onUndone,
  onSaved,
  onKeyDown,
  className,
  ref,
  ...acts
}: SheetChangesBarProps) {
  let { onGoingWithCaret } = acts,
    tellWhenGoing = React.useCallback<React.RefCallback<HTMLElement>>(
      (control: HTMLElement) => () => {
        if (isElementFocused(control) && !focusChipInNextLine(control)) onGoingWithCaret();
      },
      [onGoingWithCaret],
    ),
    caretGoesOnFromParts = React.useCallback<React.RefCallback<HTMLElement>>(
      (parts: HTMLElement) => () => {
        if (parts.matches(':focus-within') && document.hasFocus()) onGoingWithCaret();
      },
      [onGoingWithCaret],
    );
  return <fieldset ref={ref} aria-label={INTERACTIVE_SHEET_WORDS.bar()} className={`sheet-own-filter-bar sheet-changes-bar ${className}`}><ContentsBox onMouseDown={(mouseEvent: React.MouseEvent) => {
        if (isEventInsideTarget(mouseEvent)) preventMouseDownDefault(mouseEvent);
      }} onKeyDown={(keyEvent: React.KeyboardEvent) => {
        if (isEventInsideTarget(keyEvent)) onKeyDown(keyEvent);
      }}><div ref={caretGoesOnFromParts} className="sheet-changes-parts"><TooltipGroup><ChangeChipsRow changes={changes} tellWhenGoing={tellWhenGoing} {...acts} />{onUndone !== null &&
              <Button ref={tellWhenGoing} variant="ghost" size="xs" onClick={onUndone}>{INTERACTIVE_SHEET_WORDS.undoYourChanges()}</Button>}{onSaved !== null &&
              <Tooltip content={INTERACTIVE_SHEET_WORDS.saveAsDefault()} side="bottom"><Button ref={tellWhenGoing} variant="secondary" size="xs" aria-label={INTERACTIVE_SHEET_WORDS.saveAsDefault()} onClick={onSaved}>{INTERACTIVE_SHEET_WORDS.save()}</Button></Tooltip>}</TooltipGroup></div></ContentsBox></fieldset>;
});
