import { Popover } from '../kit/popover.tsx';
import { Layers, KeyboardHideButton } from './repeated-key-guards.tsx';
import {
  cleanTypedLabel,
  foldLabelCase,
  isValidOptionLabel,
  MAX_DROPDOWN_OPTIONS,
  isSameOptionLabel,
} from '../chips/dropdown-options.ts';
import { OPTION_SEPARATOR } from '../format/conditional/descriptions.ts';
import { POPUP_EDGE_GAP } from './popup-placement.ts';
import { isPointerPressed } from '../editor/text-looks.ts';
import { TAP_SLOP_PX } from '../selection/finger-taps.ts';
import * as ReactDOM from 'react-dom';
import { sheetMessages } from '../i18n/sheet-messages.ts';
import { MENU_GROUP_LABEL_CLASSES, MENU_ITEM_FORCED_COLORS_HIGHLIGHT_CLASSES, Menu, menuItemVariants } from '../kit/menu.tsx';
import { OverflowTooltip } from '../kit/tooltip.tsx';
import type { TooltipSide } from '../kit/tooltip.tsx';
import { Icon, LeadingIcon } from '../kit/icon.tsx';
import * as React from 'react';
import type { Color, DropdownOption } from '@openartifactsai/sheets-core';
import type { AddMenuItem, DropdownMenuItem, OptionMenuItem } from '../chips/dropdown-options.ts';
import type { PopoverPopupProps } from '../kit/popover.tsx';
import type { PopupCollisionPadding } from '../shell/bottom-insets.ts';
import type { ListCardDrawn, ListCardRowLabel, ListCardSwatch } from '../chips/dropdowns.ts';
import type { AnchorOnPage, ListboxIds } from '../chips/people-list-view.tsx';
import type { PointerPoint } from '../formulas/from-words/offer-list.tsx';
import type { IconName, LeadingIconProps } from '../kit/icon.tsx';
import { pushTopLayerClose } from '../shell/top-layer-close.ts';
import { IS_ANDROID_SHEET_BROWSER } from '../agent/changes-by-agent-marks.tsx';
import { editCardHeadingLabel, deleteCardHeadingLabel, currentColorLabel } from '../i18n/menu-labels.ts';
import { useCoveredUnderCells, popupCollisionPadding } from '../shell/bottom-insets.ts';
import { cachedOptionChipColors, setSwatchColors } from '../format/cell-colors.ts';
import { fillPaintStyle, textPaintStyle } from '../grid/cell-drawing.tsx';
import type { StyleWithVariables } from '../grid/cell-drawing.tsx';
import { dropdownPaneMessages } from '../i18n/format-labels.ts';
import { optionColorName } from '../i18n/chip-labels.ts';
import { useCoarsePointer } from '../app/media-queries.ts';
/** A press outside a list under a cell, as the list weighs whether it shuts. */
export interface PressOutsideList {
  isClick: boolean;
  isInCard: boolean;
  didPressBeginInListOrCard: boolean;
}
/** What tells whether focus stays on a row of a list, as it does on iOS. */
export interface RowFocusOnIos {
  isWebKitOfIos: boolean;
  isRow: boolean;
  isPressUnderWay: boolean;
  isEntryOpen: boolean;
}
/** The aria attributes of a field that a list under a cell pops up from. */
export interface ComboboxAriaProps {
  role?: 'combobox';
  'aria-expanded'?: boolean;
  'aria-haspopup'?: 'listbox';
  'aria-autocomplete'?: 'list';
  'aria-controls'?: string;
  'aria-activedescendant'?: string;
}
/** What a hover on the rows of a list does to the card on them. */
export interface ListCardHoverWatch {
  rowsListed: string | null;
  isOpen: boolean;
  onAsked: (ofRow: string) => void;
  onShut: () => void;
  isKeptOpen?: () => boolean;
}
/** What the rows of a list tell the card on them as the pointer moves over them. */
export interface ListCardHover {
  overOpener: (row: string) => void;
  offOpener: () => void;
  overOtherRow: () => void;
  overCard: () => void;
  rowsScrolled: (row: Element | null) => void;
}
/** Where a list's card sits against the list: beside it or under it, and how far from the edges. */
export type ListCardSide = Pick<PopoverPopupProps, 'side' | 'align' | 'collisionAvoidance' | 'collisionPadding'>;
/** How big the rows of a list are drawn: large under a coarse pointer. */
export type ListRowSize = 'lg' | undefined;
export interface ListRowsBoxProps {
  ref: React.Ref<HTMLDivElement>;
  id: string;
  label: string;
  sizeOfRows: ListRowSize;
  doHeadingsStayInSight: boolean;
  leastHeightOfRows: string | undefined;
  mostHeightOfRows: string | undefined;
  foot: React.ReactNode;
  under: React.ReactNode;
  onScroll: React.UIEventHandler<HTMLDivElement> | undefined;
  onAllScrolled: React.UIEventHandler<HTMLDivElement> | undefined;
  /** The rows scroll in a box of their own around the listbox, as the Android browser needs to scroll them. */
  isScrollerApart?: boolean;
  children: React.ReactNode;
}
export interface ListUnderCellProps {
  id: string;
  isOpen: boolean;
  anchor: AnchorOnPage;
  label: string;
  className: string;
  /** The least width of the list; it moves toward the start of the page to have it. */
  leastWidth?: number;
  isMovedOnlyAsFarAsNeeded?: boolean;
  onShut: (event: Event) => void;
  canBeShut?: boolean;
  foot?: React.ReactNode;
  under?: React.ReactNode;
  leastHeightOfRows?: string;
  mostHeightOfRows?: string;
  doHeadingsStayInSight?: boolean;
  onRowsScrolled?: (rowsElement: Element) => void;
  onRoomBesideMeasured?: (hasRoomBeside: boolean) => void;
  onPointerInOrOut?: (isIn: boolean) => void;
  /** The list is a note standing beside the cell rather than a list that helps with typing. */
  isNoteAlone?: boolean;
  children: React.ReactNode;
}
export interface ListRowProps {
  id: string;
  name?: string;
  placeInList: number;
  rowsInList: number;
  isHighlighted: boolean;
  hasCardOpen?: boolean;
  /** The row was in the answer before this one, and is drawn so. */
  isFromEarlierAnswer?: boolean;
  /** Pointing at the row is told even while it is highlighted. */
  tellsOfEveryMove?: boolean;
  onChosen: (() => void) | null;
  onPointedAt?: () => void;
  isOnlyTintedByPointer?: boolean;
  onPointerLeave?: () => void;
  children: React.ReactNode;
}
export interface ListRowTooltipProps {
  className: string;
  dir?: string;
  children: React.ReactNode;
}
export interface ListCardProps {
  listId: string;
  label: string | undefined;
  rowId: string;
  cell: AnchorOnPage;
  isBeside: boolean;
  head?: React.ReactNode;
  onPointerInOrOut?: (isIn: boolean) => void;
  children: React.ReactNode;
}
export interface OptionsListCardProps extends Omit<ListCardProps, 'children'> {
  card: ListCardDrawn;
  lead?: React.ReactNode;
  onRowChosen: (rowKey: string) => void;
  onRowPointedAt: () => void;
}
export interface OptionColorSwatchProps {
  color: Color;
}
export interface PlainListBoxProps {
  id: string;
  label: string;
  children: React.ReactNode;
}
/** The lead of a row: an icon or an element, or an icon drawn quietly. */
export type ListRowLeadProps = Pick<LeadingIconProps, 'icon'> | { icon: IconName; isQuiet: boolean };
export interface ListRowLabelProps {
  children: React.ReactNode;
}
export interface ListRowQuietTextProps {
  isKey?: boolean;
  children: React.ReactNode;
}
export interface ListRowSwatchesProps {
  marks: readonly ListCardSwatch[];
}
export interface ListHeadingProps {
  children: React.ReactNode;
}
export interface ListGroupProps {
  headingId: string;
  heading: React.ReactNode;
  doesHeadingStayInSight?: boolean;
  children: React.ReactNode;
}
export interface ListRowCaretProps {
  isCardBeside: boolean;
}
export function useTopLayerClose(isOpen: boolean, close: () => void): void {
  let closeRef = React.useEffectEvent(close);
  React.useEffect(() => (isOpen ? pushTopLayerClose(() => closeRef()) : void 0), [isOpen]);
}
export function useLastNonNull<T>(value: T | null): T | null {
  let [lastNonNull, setLastNonNull] = React.useState(value);
  if (value !== null && value !== lastNonNull) setLastNonNull(value);
  return value ?? lastNonNull;
}
export function highlightedOptionAnnouncement(list: ListCardDrawn | null): string | null {
  let highlightedRow = list?.rows[list.highlightedRow ?? -1];
  if (list === null || highlightedRow === undefined) return null;
  return optionRowName(list, highlightedRow) ?? optionLabelText(highlightedRow.label);
}
export function roomForListRows(anchorRect: Pick<DOMRect, 'top' | 'bottom'>, windowHeight: number): number {
  let roomBelow = windowHeight - anchorRect.bottom - LIST_SIDE_OFFSET - LIST_EDGE_PADDING;
  let roomAbove = anchorRect.top - LIST_SIDE_OFFSET - LIST_EDGE_PADDING;
  return roomBelow >= LIST_MIN_ROOM_BELOW ? roomBelow : Math.max(roomBelow, roomAbove);
}
/** Of two places to open a list under, the other one when this one leaves too little room and the other gains enough. */
export function betterListAnchorRect<Rect extends Pick<DOMRect, 'top' | 'bottom'>>(anchorRect: Rect, otherAnchorRect: Rect, windowHeight: number): Rect {
  let room = roomForListRows(anchorRect, windowHeight);
  let roomGained = roomForListRows(otherAnchorRect, windowHeight) - room;
  return room < LIST_MIN_ROOM_BELOW && roomGained >= LIST_ROOM_GAIN_MIN_PX ? otherAnchorRect : anchorRect;
}
export function hasRoomForCardBesideList(listRect: Pick<DOMRect, 'left' | 'right'>, windowWidth: number, cardWidth: number = LIST_CARD_BESIDE_WIDTH): boolean {
  let roomNeeded = LIST_CARD_BESIDE_GAP + cardWidth + LIST_EDGE_PADDING;
  return listRect.right + roomNeeded <= windowWidth || listRect.left >= roomNeeded;
}
export function watchAncestorStyles(element: Element, onStyleChange: () => void): () => void {
  let ownerDocument = element.ownerDocument;
  let observer = ownerDocument.defaultView === null ? null : new ownerDocument.defaultView.MutationObserver(onStyleChange);
  for (let ancestor = element.parentElement; ancestor !== null && ancestor !== ownerDocument.body; ancestor = ancestor.parentElement)
    observer?.observe(ancestor, {
      attributes: true,
      attributeFilter: ['style'],
    });
  return () => observer?.disconnect();
}
export function ListRowsBox({
  ref,
  id,
  label,
  sizeOfRows,
  doHeadingsStayInSight,
  leastHeightOfRows,
  mostHeightOfRows,
  foot,
  under,
  onScroll,
  onAllScrolled,
  isScrollerApart = IS_ANDROID_SHEET_BROWSER,
  children,
}: ListRowsBoxProps) {
  let { className: rowsClassName } = doHeadingsStayInSight ? listRowsWithStickyHeadingsProps : listRowsScrollProps;
  let rowsThatScroll = (style: React.CSSProperties, size: ListRowSize) =>
    isScrollerApart
      ? <div data-holds-list-box data-size={size} className={rowsClassName} data-rows-that-scroll onScroll={onScroll} style={style}><ScrollbarWidthProbe /><div ref={ref} id={id} role="listbox" aria-label={label} tabIndex={-1}>{children}</div></div>
      : <div ref={ref} id={id} role="listbox" aria-label={label} data-size={size} className={rowsClassName} data-rows-that-scroll onScroll={onScroll} tabIndex={-1} style={style}>{children}</div>;
  if (under !== undefined)
    return <div data-holds-list-box data-size={sizeOfRows} className="flex min-h-0 flex-col overflow-y-auto" onScroll={onAllScrolled} style={{
        maxHeight: 'var(--sheet-room-for-rows)',
      }}>{rowsThatScroll(
          {
            minHeight: leastHeightOfRows,
            maxHeight: mostHeightOfRows,
          },
          undefined,
        )}{under}</div>;
  if (foot === undefined || foot === null || foot === false)
    return rowsThatScroll(
      {
        maxHeight:
          mostHeightOfRows === undefined ? 'var(--sheet-room-for-rows)' : `min(var(--sheet-room-for-rows, ${mostHeightOfRows}), ${mostHeightOfRows})`,
      },
      sizeOfRows,
    );
  return <div ref={ref} id={id} role="listbox" aria-label={label} data-size={sizeOfRows} className="flex min-h-0 flex-col" style={{
      maxHeight: 'var(--sheet-room-for-rows)',
    }}><div role="presentation" className={rowsClassName} data-rows-that-scroll onScroll={onScroll} style={{
          maxHeight: mostHeightOfRows,
        }}>{isScrollerApart && <ScrollbarWidthProbe />}{children}</div>{foot}</div>;
}
export function ListUnderCell({
  id,
  isOpen,
  anchor,
  label,
  className,
  leastWidth,
  isMovedOnlyAsFarAsNeeded = !1,
  onShut,
  canBeShut = !0,
  foot,
  under,
  leastHeightOfRows,
  mostHeightOfRows,
  doHeadingsStayInSight = !1,
  onRowsScrolled,
  onRoomBesideMeasured,
  onPointerInOrOut,
  isNoteAlone = !1,
  children,
}: ListUnderCellProps) {
  let [roomForRows, setRoomForRows] = React.useState<number | null>(null),
    [roomAcross, setRoomAcross] = React.useState<number | null>(null),
    coveredAtFoot = useCoveredUnderCells(),
    rowSize = listRowSize(),
    shutOnBack = React.useCallback(() => onShut(new Event('back')), [onShut]);
  useTopLayerClose(isOpen && canBeShut, shutOnBack);
  let measureRowsBox = React.useCallback(
      (element: HTMLDivElement | null) => {
        if (element === null) return;
        let ownerDocument = element.ownerDocument,
          pageWindow = ownerDocument.defaultView,
          measureRoomBeside = () => {
            let listRect = listBoxFrameOf(element)?.getBoundingClientRect();
            if (listRect !== void 0) onRoomBesideMeasured?.(hasRoomForCardBesideList(listRect, ownerDocument.documentElement.clientWidth));
          },
          tellsRoomBeside = onRoomBesideMeasured !== void 0,
          measureRoom = () => {
            let anchorRect = anchor.getBoundingClientRect();
            if ((setRoomForRows(roomForListRows(anchorRect, ownerDocument.documentElement.clientHeight - coveredAtFoot)), leastWidth !== void 0))
              setRoomAcross(listLeftEdgeFor(anchorRect, ownerDocument.documentElement.clientWidth, leastWidth));
            if (tellsRoomBeside) measureRoomBeside();
          };
        measureRoom();
        let stopWatchingStyles = tellsRoomBeside ? watchAncestorStyles(element, measureRoomBeside) : null,
          measureRoomNow = () => ReactDOM.flushSync(measureRoom);
        return (
          pageWindow?.addEventListener('resize', measureRoomNow),
          () => {
            (stopWatchingStyles?.(), pageWindow?.removeEventListener('resize', measureRoomNow));
          }
        );
      },
      [anchor, onRoomBesideMeasured, coveredAtFoot, leastWidth],
    ),
    roomStyle: StyleWithVariables = {
      ...(roomForRows !== null && {
        '--sheet-room-for-rows': `calc(${String(roomForRows)}px - 2 * var(--ui-pad-xs))`,
      }),
      ...(roomAcross !== null && {
        '--sheet-room-across-for-list': `${String(roomAcross)}px`,
      }),
    };
  return <Popover.Root open={isOpen} onOpenChange={(open, { event }) => {
      let target = 'relatedTarget' in event && event.relatedTarget !== null ? event.relatedTarget : event.target,
        targetNode = target instanceof Node ? target : null,
        card = listBoxFrameOf(targetNode?.ownerDocument?.getElementById(listCardIdOf(id)) ?? null),
        isInCard = targetNode !== null && card?.contains(targetNode) === !0,
        outsidePress = {
          isClick: event.type === 'click',
          isInCard,
          didPressBeginInListOrCard: didPressBeginInListUnderCell,
        };
      if (!open && shouldShutListOnOutside(outsidePress)) onShut(event);
    }}><Layers.Card mode={isNoteAlone ? 'beside' : 'assists'} anchor={anchor} side="bottom" align="start" {...(isMovedOnlyAsFarAsNeeded && {
        collisionAvoidance: SHIFT_ONLY_COLLISION,
      })} sideOffset={LIST_SIDE_OFFSET} collisionPadding={popupCollisionPadding(coveredAtFoot)} padding="xs" scrollFade={!1} role="presentation" data-list-under-cell={!0} className={`flex flex-col ${className}`} style={roomStyle} onPointerEnter={() => onPointerInOrOut?.(!0)} onPointerLeave={() => onPointerInOrOut?.(!1)}><ListRowsBox ref={measureRowsBox} id={id} label={label} sizeOfRows={rowSize} doHeadingsStayInSight={doHeadingsStayInSight} leastHeightOfRows={leastHeightOfRows} mostHeightOfRows={mostHeightOfRows} foot={foot} under={under} onScroll={onRowsScrolled === void 0
              ? void 0
              : ({ currentTarget }) => {
                  if (hasListScrolledSinceCard(currentTarget.scrollTop)) onRowsScrolled(currentTarget);
                }} onAllScrolled={onRowsScrolled === void 0 ? void 0 : ({ currentTarget }) => onRowsScrolled(currentTarget)}>{children}</ListRowsBox>{isOpen &&
          canBeShut &&
          <KeyboardHideButton name={sheetMessages.closeList()} onShut={shutOnBack} />}</Layers.Card></Popover.Root>;
}
export function notePointerMove({ clientX, clientY }: Pick<PointerEvent, 'clientX' | 'clientY'>): void {
  lastPointerPoint = {
    x: clientX,
    y: clientY,
    isWhereItWas: clientX === lastPointerPoint.x && clientY === lastPointerPoint.y,
  };
}
export function cancelListHoverTimers(): void {
  for (let cancelTimer of listHoverTimerCancelers) cancelTimer();
}
export function shutListCardsOnResize(): void {
  for (let shutCard of listCardShutters) shutCard();
}
export function listenForListUnderCellEvents(element: Element | null): (() => void) | undefined {
  let win = element?.ownerDocument.defaultView ?? null;
  if (win === null) return;
  win.addEventListener('pointermove', notePointerMove, true);
  win.addEventListener('pointerdown', notePressOnList, true);
  win.addEventListener('click', tapAfterPressOnList, true);
  win.addEventListener('keydown', cancelListHoverTimers, true);
  win.addEventListener('resize', shutListCardsOnResize);
  return () => {
    win.removeEventListener('pointermove', notePointerMove, true);
    win.removeEventListener('pointerdown', notePressOnList, true);
    win.removeEventListener('click', tapAfterPressOnList, true);
    win.removeEventListener('keydown', cancelListHoverTimers, true);
    win.removeEventListener('resize', shutListCardsOnResize);
  };
}
export function noteScrollTopUnderListCard(scrollTop: number | null): void {
  scrollTopUnderListCard = scrollTop;
}
export function keepRowFromScrollingIntoView(row: Element | null): void {
  rowNotToScrollIntoView = row;
}
export function scrollHighlightedRowIntoView(row: Element | null): void {
  if (row === null) return;
  let isSpared = row === rowNotToScrollIntoView;
  rowNotToScrollIntoView = null;
  if (!isSpared)
    row.scrollIntoView({
      block: 'nearest',
    });
}
export function ListRow({
  id,
  name,
  placeInList,
  rowsInList,
  isHighlighted,
  hasCardOpen = false,
  isFromEarlierAnswer = false,
  tellsOfEveryMove = false,
  onChosen,
  onPointedAt,
  isOnlyTintedByPointer = onPointedAt === undefined,
  onPointerLeave,
  children,
}: ListRowProps) {
  return <button ref={isHighlighted ? scrollHighlightedRowIntoView : undefined} type="button" role="option" id={id} aria-label={name} aria-posinset={placeInList} aria-setsize={rowsInList} aria-selected={isHighlighted} aria-disabled={onChosen === null || undefined} tabIndex={-1} className={isOnlyTintedByPointer && onChosen !== null ? `${LIST_ROW_CLASS} hover:bg-fill-ghost-hover` : LIST_ROW_CLASS} data-highlighted={isHighlighted || undefined} data-popup-open={hasCardOpen || undefined} data-from-earlier-answer={isFromEarlierAnswer || undefined} onPointerMove={(isHighlighted && !tellsOfEveryMove) || onPointedAt === undefined
        ? undefined
        : highlightRowOnPointerMove(onPointedAt, !isOnlyTintedByPointer)} onPointerLeave={onPointerLeave} onClick={() => onChosen?.()}>{children}</button>;
}
export function ListRowTooltip({ className, dir, children }: ListRowTooltipProps) {
  let anchorRef = React.useRef<HTMLSpanElement>(null);
  return <OverflowTooltip ref={anchorRef} side="right" sideOffset={({ side }: { side: TooltipSide }) => {
      let rowRect = anchorRef.current?.getBoundingClientRect();
      let listRect = anchorRef.current?.closest('[role="menu"], [role="listbox"]')?.getBoundingClientRect();
      if (rowRect === undefined || listRect === undefined) return 4;
      if (side === 'right') return 8 + listRect.right - rowRect.right;
      return side === 'left' ? 8 + rowRect.left - listRect.left : 4;
    }} dir={dir} className={className}>{children}</OverflowTooltip>;
}
export function useListCardHover({
  rowsListed,
  isOpen,
  onAsked,
  onShut,
  isKeptOpen,
}: ListCardHoverWatch): ListCardHover {
  let timerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  let setTimer = (delayMs: number | null, then: () => void) => {
    if (timerRef.current !== null) clearTimeout(timerRef.current);
    timerRef.current = delayMs === null ? null : setTimeout(then, delayMs);
  };
  let cancelTimer = React.useCallback(() => {
    if (timerRef.current !== null) clearTimeout(timerRef.current);
    timerRef.current = null;
  }, []);
  React.useEffect(() => (rowsListed === null ? undefined : cancelTimer), [rowsListed, cancelTimer]);
  React.useEffect(
    () => (listHoverTimerCancelers.add(cancelTimer), () => void listHoverTimerCancelers.delete(cancelTimer)),
    [cancelTimer],
  );
  let shutUnlessKept = React.useCallback(() => {
    if (isKeptOpen?.() !== true) onShut();
  }, [isKeptOpen, onShut]);
  React.useEffect(() => {
    if (!isOpen) return;
    listCardShutters.add(shutUnlessKept);
    return () => void listCardShutters.delete(shutUnlessKept);
  }, [isOpen, shutUnlessKept]);
  useTopLayerClose(isOpen, onShut);
  return {
    overOpener: (row: string) => setTimer(isOpen ? null : LIST_CARD_OPEN_DELAY_MS, () => onAsked(row)),
    offOpener: () => (isOpen ? undefined : setTimer(null, onShut)),
    overOtherRow: () => setTimer(isOpen ? LIST_CARD_SHUT_DELAY_MS : null, shutUnlessKept),
    overCard: () => setTimer(null, onShut),
    rowsScrolled(row: Element | null) {
      keepRowFromScrollingIntoView(row);
      setTimer(null, onShut);
      onShut();
    },
  };
}
export function listCardPadding(
  anchorRect: Pick<DOMRect, 'top'>,
  listRect: Pick<DOMRect, 'top' | 'bottom'>,
  windowHeight: number,
  coveredAtFoot: number,
): PopupCollisionPadding {
  let leastBottom = LIST_EDGE_PADDING + coveredAtFoot;
  return listRect.top >= anchorRect.top
    ? {
        ...LIST_CARD_PADDING,
        top: listRect.top,
        bottom: leastBottom,
      }
    : {
        ...LIST_CARD_PADDING,
        top: LIST_EDGE_PADDING,
        bottom: Math.max(windowHeight - listRect.bottom, leastBottom),
      };
}
export function OptionsListCard({
  listId,
  card,
  lead,
  onRowChosen,
  onRowPointedAt,
  ...cardProps
}: OptionsListCardProps) {
  return <ListCard listId={listId} {...cardProps}>{card.rows.flatMap(
      ({ key, label, marks, isChosen }, rowIndex) => [
        ...(isRemovingOption(label) ? [<ListSeparator key="rule" />] : []),
        (<ListRow key={key} id={listRowIdOf(listId, key)} name={optionRowName(card, { label, isChosen })} placeInList={rowIndex + 1} rowsInList={card.rows.length} isHighlighted={rowIndex === card.highlightedRow} tellsOfEveryMove isOnlyTintedByPointer onChosen={() => onRowChosen(key)} onPointedAt={onRowPointedAt}>{optionLead(label) ?? lead}<ListRowLabel>{optionLabelText(label)}</ListRowLabel><ListRowSwatches marks={marks} />{isChosen &&
                <Icon name="Check" size="sm" className="text-accent" />}</ListRow>),
      ],
    )}</ListCard>;
}
export function optionLead(label: ListCardRowLabel): React.ReactNode {
  let color = colorOfferedOf(label);
  if (color !== null)
    return <ListRowLead icon={<OptionColorSwatch color={color} />} />;
  return isRemovingOption(label)
    ? <ListRowLead icon="Trash" />
    : null;
}
export function OptionColorSwatch({ color }: OptionColorSwatchProps) {
  let chipColors = cachedOptionChipColors(color);
  return <span aria-hidden className="sheet-swatch sheet-swatch-of-option flex-none" data-has-fill={color.kind !== 'none' || undefined} style={{
      ...fillPaintStyle(chipColors.fill),
      ...textPaintStyle(chipColors.text),
    }} />;
}
export function ListCard({
  listId,
  label,
  rowId,
  cell,
  isBeside,
  head,
  onPointerInOrOut,
  children,
}: ListCardProps) {
  let coveredAtFoot = useCoveredUnderCells();
  let rowSize = listRowSize();
  let cardRef = React.useRef<HTMLDivElement | null>(null);
  let [padding, setPadding] = React.useState(LIST_CARD_PADDING);
  let attachCard = React.useCallback(
    (element: HTMLDivElement | null) => {
      cardRef.current = element;
      let ownerDocument = element?.ownerDocument;
      let row = ownerDocument?.getElementById(rowId) ?? null;
      if (element === null || ownerDocument === undefined || row === null) return;
      noteScrollTopUnderListCard(row.closest('[data-rows-that-scroll]')?.scrollTop ?? null);
      let fitPadding = () => {
        let listRect = listBoxFrameOf(row)?.getBoundingClientRect();
        if (listRect !== undefined)
          setPadding(listCardPadding(cell.getBoundingClientRect(), listRect, ownerDocument.documentElement.clientHeight, coveredAtFoot));
      };
      fitPadding();
      let stopWatchingRow = watchAncestorStyles(row, fitPadding);
      let stopWatchingCard = watchAncestorStyles(
        element,
        () =>
          element.querySelector('[aria-selected=true]')?.scrollIntoView({
            block: 'nearest',
          }),
      );
      return () => {
        stopWatchingRow();
        stopWatchingCard();
        noteScrollTopUnderListCard(null);
      };
    },
    [cell, rowId, coveredAtFoot],
  );
  let anchor: AnchorOnPage = {
    getBoundingClientRect() {
      let ownerDocument = cardRef.current?.ownerDocument;
      let row = ownerDocument?.getElementById(rowId) ?? null;
      let listBox = listBoxFrameOf(row);
      let win = ownerDocument?.defaultView ?? null;
      if (row === null || listBox === null || win === null) return new DOMRect();
      if (!isBeside) return row.getBoundingClientRect();
      let { left, width } = listBox.getBoundingClientRect();
      let { top, height } = row.getBoundingClientRect();
      let padTop = Number.parseFloat(win.getComputedStyle(listBox).paddingTop);
      return new DOMRect(left, top - padTop, width, height + 2 * padTop);
    },
  };
  return <Popover.Root open><Layers.Card mode="assists" anchor={anchor} {...listCardSide(isBeside, isBeside ? popupCollisionPadding(coveredAtFoot) : padding)} sideOffset={LIST_CARD_BESIDE_GAP} padding="xs" role="presentation" data-list-under-cell style={{
        width: LIST_CARD_BESIDE_WIDTH,
      }} onPointerEnter={() => onPointerInOrOut?.(true)} onPointerLeave={() => onPointerInOrOut?.(false)}>{head !== undefined &&
          <div data-size={rowSize}>{head}<ListSeparator /></div>}<div ref={attachCard} id={listCardIdOf(listId)} role="listbox" aria-label={label} data-size={rowSize}>{children}</div></Layers.Card></Popover.Root>;
}

/** Whether a dropdown's list puts the options that start with what is typed before the others that hold it. */
let areOptionsStartingWithTypedFirst = !1;
export function putOptionsStartingWithTypedFirst(isOn: boolean): void {
  areOptionsStartingWithTypedFirst = isOn;
}
/** The rows of a dropdown's list for what is typed: the options that hold it (those that start with it first, once that is turned on), then adding it, adding an option, editing the options and starting from a ready set. */
export function filteredListOptions(
  options: readonly DropdownOption[],
  typed: string | null,
  cellText: string,
  canStartFromSet: boolean = !1,
  allowsSeveral: boolean = !1,
): DropdownMenuItem[] {
  let filter = cleanTypedLabel(typed ?? ''),
    startsWithFilter = ({ label }: DropdownOption) => foldLabelCase(label).startsWith(foldLabelCase(filter)),
    matchingItems = (areOptionsStartingWithTypedFirst ? [...options.filter(startsWithFilter), ...options.filter((option) => !startsWithFilter(option))] : options).flatMap(
      (option): OptionMenuItem[] =>
        foldLabelCase(option.label).includes(foldLabelCase(filter))
          ? [
              {
                kind: 'option',
                optionId: option.optionId,
                label: option.label,
                color: option.color,
              },
            ]
          : [],
    ),
    labelToAdd = typed === null ? cleanTypedLabel(cellText) : filter,
    canAdd =
      isValidOptionLabel(labelToAdd) &&
      !(allowsSeveral && labelToAdd.includes(OPTION_SEPARATOR)) &&
      options.length < MAX_DROPDOWN_OPTIONS &&
      !options.some(({ label }) => isSameOptionLabel(label, labelToAdd));
  return [
    ...matchingItems,
    ...(canAdd
      ? [
          {
            kind: 'add',
            label: labelToAdd,
          } satisfies AddMenuItem,
        ]
      : []),
    ...(typed === null && !canAdd && options.length < MAX_DROPDOWN_OPTIONS
      ? [
          {
            kind: 'addOption',
          } satisfies DropdownMenuItem,
        ]
      : []),
    {
      kind: 'editOptions',
    },
    ...(canStartFromSet && typed === null
      ? [
          {
            kind: 'startFromSet',
          } satisfies DropdownMenuItem,
        ]
      : []),
  ];
}

/** Where a list of the least width starts, from the page's start edge: at the cell, or ending at the cell's end when that leaves more room. */
export function listLeftEdgeFor(anchorRect: Pick<DOMRect, 'left' | 'right'>, windowWidth: number, leastWidth: number): number {
  let roomFromCell = windowWidth - anchorRect.left - LIST_EDGE_PADDING,
    isCellEndInView = anchorRect.right + POPUP_EDGE_GAP <= windowWidth;
  return roomFromCell >= leastWidth || !isCellEndInView ? roomFromCell : anchorRect.right - LIST_EDGE_PADDING;
}

/** Notes where a press began, and keeps a touch press off lists and chips, to tell a tap after it from a drag. */
export function notePressOnList(event: PointerEvent) {
  let target = event.target instanceof Element ? event.target : null;
  if (((didPressBeginInListUnderCell = isInListUnderCell(target)), !event.isPrimary)) return;
  pressStartNow =
    !didPressBeginInListUnderCell &&
    (target?.closest(".sheet-field-of-chips, .sheet-placed-view:has([data-are-shown='true'])") ?? null) === null &&
    event.pointerType !== 'mouse'
      ? event
      : null;
}

/** Keeps a tap that lands on the tools of a placed view, or on a list once the press went down, from going on to them. */
export function tapAfterPressOnList(event: PointerEvent) {
  let press = pressStartNow;
  // The comma keeps TypeScript from narrowing, so what the test rules out is asserted below.
  if (((pressStartNow = null), press === null || event.pointerType === '' || !(event.target instanceof Element))) return;
  let distance = Math.hypot(event.clientX - press!.clientX, event.clientY - press!.clientY),
    alsoOnList = isPointerPressed(press!) ? ', [data-list-under-cell], .sheet-chip-remove' : '',
    tools = (event.target as Element).closest(`.sheet-tools-of-placed-view${alsoOnList}`);
  if (distance <= TAP_SLOP_PX && tools !== null) event.stopPropagation();
}
export const colorOfferedOf = (label: ListCardRowLabel): Color | null =>
  typeof label === 'object' && 'colorOffered' in label ? label.colorOffered : null;
export const isRemovingOption = (label: ListCardRowLabel): boolean => typeof label === 'object' && 'removes' in label;
export const optionLabelText = (label: ListCardRowLabel): string => {
  if (typeof label === 'string') return label;
  return 'removes' in label ? dropdownPaneMessages.deleteOption() : optionColorName(label.colorOffered);
};
/** What a row is called when its label alone does not say it: removing the option, or the color chosen now. */
export const optionRowName = ({ heading }: Pick<ListCardDrawn, 'heading'>, { label, isChosen }: { label: ListCardRowLabel; isChosen: boolean }): string | undefined => {
  if (isRemovingOption(label) && heading !== undefined) return deleteCardHeadingLabel(heading);
  return isChosen && colorOfferedOf(label) !== null ? currentColorLabel(optionLabelText(label)) : undefined;
};
export const editCardHeadingAnnouncement = (list: ListCardDrawn | null): string | null =>
  list?.heading !== undefined && list.isAsOpened === true ? editCardHeadingLabel(list.heading) : null;
export const listCardIdOf = (listId: string): string => `${listId}-card`;
export const listRowIdOf = (listId: string, rowKey: string): string => `${listCardIdOf(listId)}-${rowKey.replaceAll(' ', '-')}`;
export const withListCardIds = (listbox: ListboxIds, card: ListCardDrawn | null): ListboxIds => {
  let highlightedRow = card?.rows[card.highlightedRow ?? -1];
  if (card === null) return listbox;
  return {
    id: `${listbox.id} ${listCardIdOf(listbox.id)}`,
    highlightedRowId: highlightedRow === undefined ? listbox.highlightedRowId : listRowIdOf(listbox.id, highlightedRow.key),
  };
};
export const withHighlightedRowIdOr = (listbox: ListboxIds, highlightedRowId: string | null): ListboxIds => ({
  ...listbox,
  highlightedRowId: listbox.highlightedRowId ?? highlightedRowId,
});
export const comboboxAriaProps = (isCombobox: boolean, listbox: ListboxIds | null): ComboboxAriaProps => ({
  ...(isCombobox && {
    role: 'combobox',
    'aria-expanded': listbox !== null,
  }),
  ...((isCombobox || listbox !== null) && {
    'aria-haspopup': 'listbox',
    'aria-autocomplete': 'list',
  }),
  ...(listbox !== null && {
    'aria-controls': listbox.id,
    'aria-activedescendant': listbox.highlightedRowId ?? undefined,
  }),
});
export const SHIFT_ONLY_COLLISION: PopoverPopupProps['collisionAvoidance'] = {
  align: 'shift',
};
export const LIST_SIDE_OFFSET = 2;
export const LIST_EDGE_PADDING = 8;
export const LIST_MIN_ROOM_BELOW = 260;
export const LIST_ROOM_GAIN_MIN_PX = 28;
export const LIST_CARD_BESIDE_WIDTH = 200;
export const LIST_CARD_BESIDE_GAP = 2;
export const listRowSize = (): ListRowSize => (useCoarsePointer() ? 'lg' : undefined);
export const listBoxFrameOf = (element: Element | null): HTMLElement | null => {
  let listBox = element?.closest('[role=listbox]')?.parentElement ?? null;
  while (listBox?.hasAttribute('data-holds-list-box') === true) listBox = listBox.parentElement;
  return listBox;
};
export const listRowsScrollProps = {
  className: 'scroll-fade-y relative min-h-0 overflow-y-auto',
};
export const listRowsWithStickyHeadingsProps = {
  className: `${listRowsScrollProps.className} scroll-fade-hide-top scroll-pt-[calc(var(--ui-leading-footnote)+0.5rem)]`,
};

/** A tiny box that scrolls, so the page can measure how wide a scrollbar is. */
export const ScrollbarWidthProbe = () =>
  <div aria-hidden={!0} className="pointer-events-none absolute top-0 left-0 size-px overflow-y-scroll [scrollbar-width:none]"><div className="h-[3px]" /></div>;
export const PlainListBox = ({ id, label, children }: PlainListBoxProps) =>
  <div id={id} role="listbox" aria-label={label}>{children}</div>;

export let pressStartNow: PointerEvent | null = null;

export interface ListRowSizerProps {
  children: React.ReactNode;
}
/** A row drawn with no height, so the list is as wide as the row would be. */
export const ListRowSizer = ({ children }: ListRowSizerProps) =>
  <div aria-hidden={!0} className={`${LIST_ROW_CLASS} invisible`} style={{
      height: 0,
      paddingBlock: 0,
      overflow: 'clip',
    }}>{children}</div>;
export const ListboxOfRows = ({ id, label, children }: PlainListBoxProps) =>
  <div id={id} role="listbox" aria-label={label} className="max-h-[var(--available-height)] overflow-y-auto p-1.5">{children}</div>;
export const isInListUnderCell = (element: Element | null): boolean => element !== null && element.closest('[data-list-under-cell]') !== null;
export const isListUnderCellRow = (element: EventTarget | null): boolean =>
  element instanceof HTMLElement && element.matches('[role="option"]') && isInListUnderCell(element);
export const isRowFocusOnIos = ({
  isWebKitOfIos,
  isRow,
  isPressUnderWay,
  isEntryOpen,
}: RowFocusOnIos): boolean => isWebKitOfIos && isRow && !isPressUnderWay && !isEntryOpen;
export const LIST_ROW_CLASS = menuItemVariants({
  className: `sheet-row-lit-without-focus overflow-clip text-start data-[popup-open]:bg-fill-ghost-hover data-[popup-open]:data-[highlighted]:bg-fill-ghost-selected data-[popup-open]:hover:bg-fill-ghost-selected ${MENU_ITEM_FORCED_COLORS_HIGHLIGHT_CLASSES}`,
});
export let lastPointerPoint: PointerPoint = {
  x: Number.NaN,
  y: Number.NaN,
  isWhereItWas: false,
};
export let didPressBeginInListUnderCell = false;
export const shouldShutListOnOutside = ({
  isClick,
  isInCard,
  didPressBeginInListOrCard,
}: PressOutsideList): boolean => !isInCard && !(isClick && didPressBeginInListOrCard);
export const listHoverTimerCancelers = new Set<() => void>();
export const listCardShutters = new Set<() => void>();
export let scrollTopUnderListCard: number | null = null;
export const hasListScrolledSinceCard = (scrollTop: number): boolean => scrollTop !== scrollTopUnderListCard;
export let rowNotToScrollIntoView: Element | null = null;
export const highlightRowOnPointerMove =
  (onPointedAt: () => void, sparesRow: boolean) =>
  ({ currentTarget }: React.PointerEvent<HTMLElement>): void => {
    if (lastPointerPoint.isWhereItWas) return;
    if (sparesRow) keepRowFromScrollingIntoView(currentTarget);
    onPointedAt();
  };
export const ListRowLead = (lead: ListRowLeadProps) =>
  <LeadingIcon icon={'isQuiet' in lead && lead.isQuiet
        ? <Icon name={lead.icon} size="auto" className="text-secondary" />
        : lead.icon} />;
export const ListRowLabel = ({ children }: ListRowLabelProps) =>
  <ListRowTooltip className="min-w-0 flex-1">{children}</ListRowTooltip>;
export const ListRowQuietText = ({ isKey = false, children }: ListRowQuietTextProps) =>
  <span className={`sheet-quiet-text-in-row shrink-0 text-footnote text-muted ${isKey ? 'pointer-coarse:hidden' : ''}`}>{children}</span>;
export const ListRowSwatches = ({ marks }: ListRowSwatchesProps) =>
  <span aria-hidden className="flex gap-[3px]">{marks.map(
      (mark) =>
        <span key={mark.key} className="sheet-swatch sheet-swatch-of-set" data-has-fill style={fillPaintStyle(setSwatchColors(mark.color))} />,
    )}</span>;
export const ListHeading = ({ children }: ListHeadingProps) =>
  <div aria-hidden className={MENU_GROUP_LABEL_CLASSES}>{children}</div>;
export const ListGroup = ({
  headingId,
  heading,
  doesHeadingStayInSight = false,
  children,
}: ListGroupProps) =>
  <div {...(heading !== null && {
      role: 'group',
      'aria-labelledby': headingId,
    })}>{heading !== null &&
        (<div id={headingId} className={doesHeadingStayInSight
            ? `${MENU_GROUP_LABEL_CLASSES} sticky top-0 z-1 bg-surface-popover`
            : MENU_GROUP_LABEL_CLASSES}>{heading}</div>)}{children}</div>;
export const ListSeparator = () =>
  <div aria-hidden><Menu.Separator /></div>;
export const LIST_CARD_OPEN_DELAY_MS = 100;
export const LIST_CARD_SHUT_DELAY_MS = 300;
export const ListRowCaret = ({ isCardBeside }: ListRowCaretProps) =>
  <span className="ms-md -me-1 flex shrink-0 text-muted"><Icon name={isCardBeside ? 'CaretRight' : 'CaretDown'} size="sm" /></span>;
export const LIST_CARD_PADDING: PopupCollisionPadding = {
  top: LIST_EDGE_PADDING,
  right: LIST_EDGE_PADDING,
  bottom: LIST_EDGE_PADDING,
  left: LIST_EDGE_PADDING,
};
export const NO_FALLBACK_AXIS: PopoverPopupProps['collisionAvoidance'] = {
  fallbackAxisSide: 'none',
};
export const listCardSide = (isBeside: boolean, collisionPadding: PopoverPopupProps['collisionPadding']): ListCardSide =>
  isBeside
    ? {
        side: 'inline-end',
        align: 'start',
        collisionPadding,
      }
    : {
        side: 'bottom',
        align: 'end',
        collisionAvoidance: NO_FALLBACK_AXIS,
        collisionPadding,
      };
