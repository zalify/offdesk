import { Combobox } from '../../kit/combobox.tsx';
import { isAddressComposing } from '../address-field.tsx';
import { Icon } from '../../kit/icon.tsx';
import { Tooltip } from '../../kit/tooltip.tsx';
import { Button } from '../../kit/button.tsx';
import * as React from 'react';
import { askFieldKeyAction, useFocusAskField, agentRowHighlightProps, LineWhileAgentLooks, KeepOrDiscardBar, pxAtLeastRem } from '../../agent/agent-rows.tsx';
import type { AskFieldKeyAction, AskFieldStands, KeyInAskField } from '../../agent/agent-rows.tsx';
import { scrollItemAboveBottom } from '../menu-scroll.ts';
import { useCoarsePointer } from '../../app/media-queries.ts';
import { FieldShortcutButton } from './field-shortcut.tsx';
import { LiveAnnouncer } from '../live-announcer.tsx';
import type { LiveAnnouncerProps } from '../live-announcer.tsx';
import { TypedSearchAnnouncer } from '../search-announcer.tsx';
import type { FoundWords } from '../search-announcer.tsx';
import { joinWithDots } from '../../messages/conditional-format.ts';
import { ListRowsPopup, listRowsPopupKeyAction, useListRowsPopup, useRoomBesideMeasured } from './rows-popup.tsx';
/** A row of an ask-or-pick list. */
export interface AskListRow<RowId extends string = string> {
  id: RowId;
  drawn: React.ReactNode;
  /** The row lays out what it draws itself, wrapping, in place of one truncated line. */
  laysItselfOut?: boolean;
  /** A second, quieter line under the row. */
  second?: React.ReactNode;
  /** What is drawn before the row, such as an icon. */
  mark?: React.ReactNode;
  atEnd?: React.ReactNode;
  /** The row's text in full, for its tooltip when it is cut short. */
  inFull?: string;
  isChecked?: boolean;
  isTicked?: boolean | 'some';
  isOutOfUse?: boolean;
  easesIn?: boolean;
}
/** Rows a row of the list opens in a card beside it. */
export interface AskListRowsBeside<RowId extends string = string> {
  ofRow: RowId;
  name: string;
  rows: readonly AskListRow<RowId>[];
  marks: Record<`data-${string}`, string | boolean | undefined>;
}
/** A section of rows of an ask-or-pick list, with rows that come late and rows under them. */
export interface AskListSection<RowId extends string = string> {
  id: string;
  /** The section's heading; with none, the section is set off by a line only. */
  heading: React.ReactNode;
  rows: readonly AskListRow<RowId>[];
  lateRows?: readonly AskListRow<RowId>[];
  rowsUnderLateRows?: readonly AskListRow<RowId>[];
}
/** A section of controls shown over the rows of the list. */
export interface OverListSection {
  id: string;
  heading: React.ReactNode;
  controls: React.ReactNode;
}
/** What a search of the list found, to be said. */
export interface AskListFound {
  rowOfEnter: string | null;
  count: string | null;
  note: string | null;
}
/** The rows of an ask-or-pick list now, to tell which row is lit and which Enter takes. */
export interface AskListRowsNow<RowId extends string> {
  stands: AskFieldStands;
  highlighted: RowId | null;
  doesFirstRowAnswer: boolean;
  rows: readonly Pick<AskListRow<RowId>, 'id' | 'isOutOfUse'>[];
}
/** The field of an ask-or-pick list now, as a key pressed in it finds it. */
export interface AskListFieldNow {
  typed: string;
  stands: AskFieldStands;
  isRowPointedAt: boolean;
  doesFirstRowAnswer: boolean;
  isListShut: boolean;
}
/** What a key does in an ask-or-pick list: what it does in the field to ask the agent in, or steps of the list's own. */
export type AskListKeyAction = Exclude<AskFieldKeyAction, 'ask'> | 'stepBack' | 'takeRowOfEnter' | 'enter';
/** Where an arrow key moves the caret to: a stop by its index, the field, or the first row. */
export type ArrowStop = number | 'field' | 'firstRow';
/** What tells whether the words of what was found are to be said. */
export interface FoundSayingNow {
  highlighted: string | null;
  rowThatAnswers: string | null;
  isAnswerTaken: boolean;
}
/** The words of the buttons at the foot of the list. */
export interface AskListFootWords {
  keep: string;
  discard: string;
  stop: string;
}
export interface AskOrPickListProps<RowId extends string = string> {
  nameOfField: string;
  nameOfList: string;
  placeholder: string;
  text: string;
  idOfWhyFieldIsOutOfUse?: string;
  /** The list is shown without its field. */
  isFieldLeftOut?: boolean;
  mostCharacters?: number;
  stands: AskFieldStands;
  isAgentAtWork: boolean;
  said: LiveAnnouncerProps['words'];
  foundSaid?: (isNotComposing: boolean) => FoundWords;
  note: React.ReactNode;
  overList?: readonly OverListSection[];
  sections: readonly AskListSection<RowId>[];
  /** Rows one row opens in a card beside the list. */
  rowsBeside?: AskListRowsBeside<RowId>;
  /** Told whether there is room for a card beside the list. */
  onRoomBesideMeasured?: (hasRoom: boolean) => void;
  /** A row to point at now, as if the pointer moved onto it. */
  rowToPointAt?: RowId | null;
  /** What is shown in place of the rows. */
  inPlaceOfList?: React.ReactNode;
  doesFirstRowAnswer: boolean;
  rowPointedAtFirst?: RowId;
  foot: React.ReactNode;
  wordsOfFoot: AskListFootWords;
  isFootUnderRows?: boolean;
  height: string | { atMost: string };
  /** The height eases when it changes. */
  doesHeightEase?: boolean;
  width: number;
  isUnderTitle?: boolean;
  /** Whether a key is meant for something other than the list, which then leaves it alone. */
  isKeyOfAnother?: (event: React.KeyboardEvent<HTMLElement>) => boolean;
  onTextChange: (text: string) => void;
  onCompositionBegun?: () => void;
  onRowPointedAt: (rowId: RowId | null) => void;
  onRowTaken: (rowId: RowId) => void;
  onEntered: () => void;
  onKept: () => void;
  onSteppedBack: () => void;
}
export function askListRowState<RowId extends string>(list: AskListRowsNow<RowId>) {
  let areLive = list.stands === 'atRest';
  let highlighted = areLive ? list.highlighted : null;
  let usableRowIds = list.rows
    .filter(({ isOutOfUse }) => isOutOfUse !== true)
    .map(({ id }) => id);
  let filled = highlighted ?? (list.doesFirstRowAnswer ? (usableRowIds[0] ?? null) : null);
  let active = areLive ? filled : null;
  return {
    areLive,
    highlighted,
    filled,
    active,
    ofEnter: active !== null && usableRowIds.includes(active) ? active : null,
  };
}
export function askListKeyAction(event: KeyInAskField, field: AskListFieldNow): AskListKeyAction {
  let {
    typed,
    stands,
    isRowPointedAt,
    doesFirstRowAnswer,
    isListShut,
  } = field;
  if (stands !== 'atRest' && event.key === 'Escape') return 'stepBack';
  if (stands !== 'atRest' && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) return 'nothing';
  if ((event.key === 'Home' || event.key === 'End') && typed !== '') return 'isOfField';
  let fieldAction = askFieldKeyAction(event, {
    typed,
    stands,
    isRowHighlighted: isRowPointedAt,
  });
  if (fieldAction === 'ask') return doesFirstRowAnswer ? 'takeRowOfEnter' : 'enter';
  return fieldAction === null && event.key === 'Enter' && isListShut ? 'takeRowOfEnter' : fieldAction;
}
export function nextArrowStop(
  key: string,
  from: 'field' | number,
  fieldStop: 'none' | 'first' | 'other',
  rowCount: number,
): ArrowStop | null {
  if (rowCount === 0 || (key !== 'ArrowDown' && key !== 'ArrowUp')) return null;
  let isDown = key === 'ArrowDown';
  if (from === 'field') {
    if (fieldStop === 'none') return isDown ? 0 : 'field';
    return !isDown && fieldStop === 'first' ? rowCount - 1 : null;
  }
  if (isDown) return from === rowCount - 1 ? 'firstRow' : from + 1;
  return from === 0 ? 'field' : from - 1;
}
export function isRowTextClipped(box: HTMLElement | null, rowId: string) {
  let row = box?.ownerDocument.getElementById(rowId) ?? null;
  if (box === null || row === null) return false;
  let { left: boxLeft, right: boxRight } = box.getBoundingClientRect();
  let viewportWidth = box.ownerDocument.documentElement.clientWidth;
  return (
    Math.max(boxLeft, viewportWidth - boxRight) >= TOOLTIP_ROOM_PX &&
    [...row.querySelectorAll('*:not(.sr-only, [data-mark-of-row] *)')].some(
      (element) => element.scrollWidth > element.clientWidth || element.scrollHeight > element.clientHeight,
    )
  );
}
export function stopKeyEvent(event: React.SyntheticEvent) {
  event.preventDefault();
  event.stopPropagation();
}
export function usePointAtRowFirst(listRef: React.RefObject<HTMLElement | null>, rowId: string | null, onPointedAt: () => void) {
  let onPointedAtEvent = React.useEffectEvent(onPointedAt);
  React.useLayoutEffect(() => {
    let list = listRef.current;
    let row = rowId === null ? null : (list?.ownerDocument.getElementById(rowId) ?? null);
    let view = list?.ownerDocument.defaultView ?? null;
    if (list === null || row === null || view === null) return;
    row.dispatchEvent(
      new MouseEvent('mousemove', {
        bubbles: true,
        movementX: 1,
      }),
    );
    onPointedAtEvent();
    let followedScrollTop: number | null = null;
    let resizeObserver = new view.ResizeObserver(() => {
      let scroller: HTMLElement | null = row.parentElement;
      while (scroller !== null && scroller !== list && scroller.scrollHeight <= scroller.clientHeight) scroller = scroller.parentElement;
      if (scroller === null || scroller === list) return;
      if (followedScrollTop !== null && scroller.scrollTop !== followedScrollTop) return;
      scrollItemAboveBottom(row, scroller);
      followedScrollTop = scroller.scrollTop;
    });
    resizeObserver.observe(list);
    let stopFollowing = () => resizeObserver.disconnect();
    SCROLL_FOLLOW_STOP_EVENTS.forEach(
      (eventType) =>
        list.addEventListener(eventType, stopFollowing, {
          once: true,
          passive: true,
        }),
    );
    return () => {
      stopFollowing();
      SCROLL_FOLLOW_STOP_EVENTS.forEach((eventType) => list.removeEventListener(eventType, stopFollowing));
    };
  }, [listRef, rowId]);
}
export function AskOrPickList<RowId extends string = string>({
  nameOfField,
  nameOfList,
  placeholder,
  text,
  idOfWhyFieldIsOutOfUse,
  isFieldLeftOut = false,
  mostCharacters,
  stands,
  isAgentAtWork,
  said,
  foundSaid,
  note,
  overList = NO_OVER_LIST_SECTIONS,
  sections,
  rowsBeside,
  onRoomBesideMeasured,
  rowToPointAt = null,
  inPlaceOfList,
  doesFirstRowAnswer,
  rowPointedAtFirst,
  foot,
  wordsOfFoot,
  isFootUnderRows = false,
  height,
  doesHeightEase = false,
  width,
  isUnderTitle = false,
  isKeyOfAnother,
  onTextChange,
  onCompositionBegun,
  onRowPointedAt,
  onRowTaken,
  onEntered,
  onKept,
  onSteppedBack,
}: AskOrPickListProps<RowId>) {
  let boxRef = React.useRef<HTMLDivElement | null>(null);
  let searchFieldRef = React.useRef<HTMLInputElement | null>(null);
  let listRef = React.useRef<HTMLDivElement | null>(null);
  let fieldRef = isFieldLeftOut ? listRef : searchFieldRef;
  let focusField = useFocusAskField(fieldRef);
  let listId = React.useId();
  let [isInSheet, setIsInSheet] = React.useState(false);
  React.useLayoutEffect(() => {
    setIsInSheet((boxRef.current?.closest('[data-presentation="sheet"]') ?? null) !== null);
  }, []);
  let allRows =
    inPlaceOfList === undefined
      ? sections.flatMap((section) => [...section.rows, ...(section.lateRows ?? []), ...(section.rowsUnderLateRows ?? [])])
      : [];
  let [highlightedRow, setHighlightedRow] = React.useState<RowId | null>(null);
  let [isRowTooltipOpen, setIsRowTooltipOpen] = React.useState(false);
  let baseHighlightedRef = React.useRef<RowId | null>(null);
  let [lastStands, setLastStands] = React.useState(stands);
  let [lastIsFieldLeftOut, setLastIsFieldLeftOut] = React.useState(isFieldLeftOut);
  if (lastStands !== stands || lastIsFieldLeftOut !== isFieldLeftOut) {
    setLastStands(stands);
    setLastIsFieldLeftOut(isFieldLeftOut);
    setHighlightedRow(null);
  }
  let standsRef = React.useRef(stands);
  let isFieldLeftOutRef = React.useRef(isFieldLeftOut);
  React.useLayoutEffect(() => {
    if (standsRef.current === stands && isFieldLeftOutRef.current === isFieldLeftOut) return;
    standsRef.current = stands;
    isFieldLeftOutRef.current = isFieldLeftOut;
    let ownerDocument = boxRef.current?.ownerDocument;
    let activeElement = ownerDocument?.activeElement ?? null;
    let wasCaretInBox = activeElement === ownerDocument?.body || boxRef.current?.contains(activeElement) === true;
    if (ownerDocument?.hasFocus() !== true || !wasCaretInBox) return;
    if (isFieldLeftOut)
      listRef.current?.focus({
        preventScroll: true,
      });
    else focusField();
  });
  let {
    areLive,
    highlighted,
    filled,
    active,
    ofEnter: rowOfEnter,
  } = askListRowState({
    stands,
    highlighted: highlightedRow,
    doesFirstRowAnswer,
    rows: allRows,
  });
  let rowElementId = (rowId: RowId) => `${listId}-${String(allRows.findIndex((row) => row.id === rowId))}`;
  useRoomBesideMeasured(boxRef, onRoomBesideMeasured);
  const openerRow = allRows.find(({ id }) => id === rowsBeside?.ofRow);
  const opensRowsBeside = areLive && openerRow !== undefined && openerRow.isOutOfUse !== true;
  let rowsBesidePopup = useListRowsPopup(
    opensRowsBeside ? [...allRows, ...(rowsBeside?.rows ?? [])].map(({ id }) => id).join() : null,
  );
  let besideId = `${listId}-beside`;
  let besideRowElementId = (index: number) => `${besideId}-${String(index)}`;
  let besideHighlighted = rowsBesidePopup.stands?.highlighted ?? null;
  let activeDescendant =
    besideHighlighted !== null
      ? besideRowElementId(besideHighlighted)
      : active === null
        ? undefined
        : rowElementId(active);
  let rowIdOfTarget = (target: EventTarget | null) => {
    let option = target instanceof Element ? target.closest('[role="option"]') : null;
    return allRows.find(({ id }) => rowElementId(id) === option?.id)?.id ?? null;
  };
  let pointerAtRef = React.useRef<[number, number] | null>(null);
  let onPointerMoveCapture = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.pointerType !== 'mouse') return;
    let lastAt = pointerAtRef.current;
    let hasMoved = lastAt === null || lastAt[0] !== event.clientX || lastAt[1] !== event.clientY;
    pointerAtRef.current = [event.clientX, event.clientY];
    if (!hasMoved || !opensRowsBeside) return;
    let rowId = rowIdOfTarget(event.target);
    if (rowId === openerRow.id) rowsBesidePopup.pointer.overOpener(rowId);
    else rowsBesidePopup.pointer.overOtherRow();
  };
  let onMouseUpCapture = (event: React.MouseEvent<HTMLDivElement>) => {
    if (rowIdOfTarget(event.target) !== null) event.stopPropagation();
  };
  let ofEnter = askListRowState({
    stands,
    highlighted: null,
    doesFirstRowAnswer,
    rows: allRows,
  }).ofEnter;
  let [answerTakenWithText, setAnswerTakenWithText] = React.useState<string | null>(null);
  if (answerTakenWithText !== null && answerTakenWithText !== text) setAnswerTakenWithText(null);
  let takeRow = (rowId: RowId) => {
    if (opensRowsBeside && rowId === openerRow.id)
      return rowsBesidePopup.set({
        highlighted: null,
      });
    if (rowId === ofEnter) setAnswerTakenWithText(text);
    return onRowTaken(rowId);
  };
  let doesListGrow = doesAskListGrow({
    stands,
    isFootUnderRows,
  });
  let pointAtRow = (rowId: RowId | null) => {
    setHighlightedRow(rowId);
    setIsRowTooltipOpen(false);
    onRowPointedAt(
      rowId !== null && allRows.some((row) => row.id === rowId && row.isOutOfUse !== true) ? rowId : null,
    );
  };
  let isTouch = useCoarsePointer();
  let firstUsableRowId = allRows.find(({ isOutOfUse }) => isOutOfUse !== true)?.id;
  React.useLayoutEffect(() => {
    if (!isFieldLeftOut || isTouch || highlighted !== null || firstUsableRowId === undefined) return;
    boxRef.current?.ownerDocument.getElementById(rowElementId(firstUsableRowId))?.dispatchEvent(
      new MouseEvent('mousemove', {
        bubbles: true,
        movementX: 1,
      }),
    );
    if (baseHighlightedRef.current === firstUsableRowId) pointAtRow(firstUsableRowId);
  });
  usePointAtRowFirst(
    boxRef,
    rowPointedAtFirst === undefined || isTouch ? null : rowElementId(rowPointedAtFirst),
    () => {
      if (rowPointedAtFirst !== undefined && baseHighlightedRef.current === rowPointedAtFirst)
        pointAtRow(rowPointedAtFirst);
    },
  );
  let pointAtRowNow = (rowId: RowId) => {
    let rowElement = boxRef.current?.ownerDocument.getElementById(rowElementId(rowId));
    rowElement?.dispatchEvent(
      new MouseEvent('mousemove', {
        bubbles: true,
        movementX: 1,
      }),
    );
    if (baseHighlightedRef.current === rowId) pointAtRow(rowId);
    rowElement?.scrollIntoView({
      block: 'nearest',
    });
  };
  let pointAtRowNowEvent = React.useEffectEvent(pointAtRowNow);
  React.useLayoutEffect(() => {
    if (rowToPointAt !== null && !isTouch) pointAtRowNowEvent(rowToPointAt);
  }, [rowToPointAt, isTouch]);
  let onKeyDownBeside = (event: React.KeyboardEvent<HTMLDivElement>): boolean => {
    if (!opensRowsBeside || rowsBeside === undefined || event.target !== fieldRef.current) return false;
    let { key, repeat, altKey, ctrlKey, metaKey, shiftKey } = event;
    let besideAction = listRowsPopupKeyAction(
      {
        key,
        repeat,
        hasModifier: altKey || ctrlKey || metaKey || shiftKey,
      },
      {
        stands: rowsBesidePopup.stands,
        rowCount: rowsBeside.rows.length,
        isOpenerHighlighted: highlighted === openerRow.id,
      },
    );
    if (besideAction === null) return false;
    if (besideAction === 'shutAndPassOn') {
      rowsBesidePopup.set(null);
      return false;
    }
    stopKeyEvent(event);
    if (typeof besideAction === 'number')
      rowsBesidePopup.set({
        highlighted: besideAction,
      });
    if (besideAction === 'shut') {
      rowsBesidePopup.set(null);
      pointAtRowNow(openerRow.id);
    }
    let rowTaken = besideAction === 'take' ? rowsBeside.rows[besideHighlighted ?? -1] : undefined;
    if (rowTaken !== undefined) takeRowBeside(rowTaken.id);
    return true;
  };
  let takeRowBeside = (rowId: RowId) => {
    rowsBesidePopup.set(null);
    onRowTaken(rowId);
  };
  let moveBetweenArrowStops = (event: React.KeyboardEvent<HTMLDivElement>) => {
    let arrowStops = [...(boxRef.current?.querySelectorAll<HTMLElement>('[data-stop-of-arrows]:enabled') ?? [])];
    let stopIndex = arrowStops.findIndex((stop) => stop === event.target);
    if (
      event.target instanceof HTMLButtonElement &&
      event.target.closest('fieldset') !== null &&
      isPagingKey(event.key)
    ) {
      stopKeyEvent(event);
      return true;
    }
    if (stopIndex === -1 && event.target !== fieldRef.current) return false;
    let [firstRow] = allRows;
    let nextStop = nextArrowStop(
      event.key,
      stopIndex === -1 ? 'field' : stopIndex,
      highlighted === null ? 'none' : highlighted === firstRow?.id ? 'first' : 'other',
      stands === 'atRest' ? arrowStops.length : 0,
    );
    if (nextStop === null) return false;
    stopKeyEvent(event);
    if (typeof nextStop === 'number') {
      pointAtRow(null);
      arrowStops[nextStop]?.focus();
      arrowStops[nextStop]?.scrollIntoView({
        block: 'nearest',
      });
      return true;
    }
    fieldRef.current?.focus();
    if (nextStop === 'field' || firstRow === undefined) return true;
    let firstRowElement = boxRef.current?.ownerDocument.getElementById(rowElementId(firstRow.id));
    firstRowElement?.dispatchEvent(
      new MouseEvent('mousemove', {
        bubbles: true,
        movementX: 1,
      }),
    );
    if (baseHighlightedRef.current === firstRow.id) pointAtRow(firstRow.id);
    firstRowElement?.scrollIntoView({
      block: 'nearest',
    });
    return true;
  };
  let shownOverList = stands === 'atRest' ? overList : NO_OVER_LIST_SECTIONS;
  let withOverList = (list: React.ReactNode) =>
    shownOverList.length === 0
      ? list
      : <div className="scroll-fade-y flex min-h-0 flex-1 flex-col overflow-y-auto">{shownOverList.map(({ id, heading, controls }) =>
              <fieldset key={id} aria-labelledby={`${listId}-${id}`} className="m-0 flex min-w-0 shrink-0 flex-col border-0 p-0"><div id={`${listId}-${id}`} className="px-2.5 pt-2 pb-1 text-footnote font-medium text-secondary select-none">{heading}</div>{controls}<Combobox.Separator /></fieldset>,
            )}{list}</div>;
  let onKeyDownCapture = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (isAddressComposing(event.nativeEvent)) return event.stopPropagation();
    if (isKeyOfAnother?.(event) === true) return;
    if (onKeyDownBeside(event) || moveBetweenArrowStops(event)) return;
    if (event.target !== fieldRef.current && event.key !== 'Escape') return;
    let keyAction = askListKeyAction(event, {
      typed: text,
      stands,
      isRowPointedAt: highlighted !== null,
      doesFirstRowAnswer: rowOfEnter !== null,
      isListShut: isInSheet,
    });
    if (keyAction === null) return;
    if (keyAction === 'isOfField') return event.stopPropagation();
    switch ((stopKeyEvent(event), keyAction)) {
      case 'nothing':
        return;
      case 'empty':
        focusField();
        return onTextChange('');
      case 'stepBack':
        focusField();
        return onSteppedBack();
      case 'keep':
        return onKept();
      case 'enter':
        return onEntered();
      case 'takeRowOfEnter':
        return rowOfEnter === null ? undefined : takeRow(rowOfEnter);
    }
  };
  let rowHighlightClass = (rowId: RowId) => {
    if (rowsBesidePopup.stands !== null && rowId === openerRow?.id) return 'bg-fill-ghost-hover';
    if (besideHighlighted !== null) return 'data-[highlighted]:bg-transparent!';
    if (highlighted !== null) return 'sheet-row-lit-without-focus';
    return rowId === filled ? agentRowHighlightProps.className : 'data-[highlighted]:bg-transparent!';
  };
  let renderRow = (row: AskListRow<RowId>) => {
    let { id, drawn, second, inFull, isTicked } = row;
    let { isChecked = false, isOutOfUse = false, easesIn = false } = row;
    let children = <Combobox.Item key={id} render={<div id={rowElementId(id)} />} value={id} aria-selected={isChecked || undefined} aria-checked={isTicked === 'some' ? 'mixed' : isTicked} disabled={isOutOfUse || !areLive} description={second} className={`${!areLive && !isOutOfUse ? 'opacity-100!' : ''} ${easesIn ? 'sheet-row-eases-in' : ''} ${rowHighlightClass(id)}`}>{RowInside(row)}</Combobox.Item>;
    let tooltipText = inFull ?? (typeof drawn === 'string' ? drawn : undefined);
    return tooltipText === undefined
      ? children
      : <Tooltip key={id} content={tooltipText} side="inline-end" sideOffset={10} collisionAvoidance={{
              fallbackAxisSide: 'none',
            }} hoverable={false} open={id === highlighted && isRowTooltipOpen}>{children}</Tooltip>;
  };
  let stepBack = () => {
    focusField();
    onSteppedBack();
  };
  let widthPx = pxAtLeastRem(width);
  let box = <div ref={boxRef} role="presentation" className={`flex max-h-[var(--available-height)] max-w-[var(--available-width)] flex-col p-1.5 [[data-presentation=sheet]_&]:w-full! [[data-presentation=sheet]_&]:max-w-none ${isUnderTitle ? 'min-h-0' : ''}${doesHeightEase ? ' transition-[height] duration-base ease-out motion-reduce:duration-0 data-is-height-easing:**:[scrollbar-width:none]' : ''}`} style={typeof height === 'string'
        ? {
            height,
            width: widthPx,
          }
        : {
            maxHeight: `min(${height.atMost}, var(--available-height))`,
            width: widthPx,
          }} {...(doesHeightEase && {
      onTransitionRun: markHeightEasing,
      onTransitionEnd: markHeightEasing,
      onTransitionCancel: markHeightEasing,
    })} onKeyDownCapture={onKeyDownCapture} onCompositionStartCapture={onCompositionBegun} onPointerMoveCapture={onPointerMoveCapture} onPointerLeave={rowsBesidePopup.pointer.overOtherRow} onPointerDownCapture={(event) => {
      if (rowsBesidePopup.stands !== null && rowIdOfTarget(event.target) !== openerRow?.id) rowsBesidePopup.set(null);
    }} onMouseUpCapture={onMouseUpCapture}>{isInSheet &&
        !isFieldLeftOut &&
        <FieldShortcutButton name={nameOfField} field={searchFieldRef} />}<Combobox.Root inline open={!isInSheet} {...(isFieldLeftOut && {
          inputRef: makeInputReadOnly,
        })} filter={null} items={allRows.map(({ id }) => id)} value={null} inputValue={text} onInputValueChange={(typedText, { reason }) => {
          if (reason !== 'input-change' && typedText !== '') return;
          onTextChange(typedText);
        }} onItemHighlighted={(rowId, { reason }) => {
          baseHighlightedRef.current = rowId ?? null;
          if (reason === 'none' && rowId !== undefined && highlightedRow !== null && rowId !== highlightedRow) {
            boxRef.current?.ownerDocument.getElementById(rowElementId(highlightedRow))?.dispatchEvent(
              new MouseEvent('mousemove', {
                bubbles: true,
                movementX: 1,
              }),
            );
            if (baseHighlightedRef.current === highlightedRow) return;
          }
          let nowHighlighted = reason === 'none' ? null : (rowId ?? null);
          setHighlightedRow(nowHighlighted);
          setIsRowTooltipOpen(nowHighlighted !== null && isRowTextClipped(boxRef.current, rowElementId(nowHighlighted)));
          let isUsable = allRows.some((row) => row.id === nowHighlighted && row.isOutOfUse !== true);
          onRowPointedAt(isUsable ? nowHighlighted : null);
        }} onValueChange={(rowId, details) => {
          details.cancel();
          if (rowId !== null) takeRow(rowId);
        }}>{!isFieldLeftOut &&
            (<div className={`relative -mx-1.5 -mt-1.5 sheet-divider-under-field shrink-0 ${inPlaceOfList === undefined ? 'mb-1' : ''}`}><Combobox.PopupSearch ref={searchFieldRef} aria-label={nameOfField} aria-activedescendant={activeDescendant} {...(besideHighlighted !== null && {
                    'aria-controls': besideId,
                  })} {...(inPlaceOfList !== undefined && {
                    'aria-expanded': false,
                    'aria-controls': undefined,
                  })} aria-describedby={idOfWhyFieldIsOutOfUse} placeholder={placeholder} readOnly={!areLive || idOfWhyFieldIsOutOfUse !== undefined} maxLength={mostCharacters} spellCheck={false} onKeyDown={(event) => {
                    if (isKeyOfAnother?.(event) === true) event.preventBaseUIHandler();
                  }} className={`m-0 w-full border-b-0 ${areLive && idOfWhyFieldIsOutOfUse === undefined ? '' : 'text-muted'}`} />{isAgentAtWork && <LineWhileAgentLooks />}</div>)}<LiveAnnouncer words={said} />{foundSaid !== undefined &&
            (<TypedSearchAnnouncer typed={text} found={(isNotComposing) =>
                shouldAnnounceFound({
                  highlighted,
                  rowThatAnswers: ofEnter,
                  isAnswerTaken: answerTakenWithText !== null,
                }) && foundSaid(isNotComposing)} />)}{note}{inPlaceOfList === undefined
            ? withOverList(
                (<Combobox.List ref={listRef} aria-label={nameOfList} {...(isFieldLeftOut && {
                    tabIndex: 0,
                    'aria-activedescendant': activeDescendant,
                    ...(besideHighlighted !== null && {
                      'aria-controls': besideId,
                    }),
                  })} className={shownOverList.length > 0
                      ? 'max-h-none! flex-none! overflow-visible!'
                      : doesListGrow
                        ? undefined
                        : 'flex-initial'}>{sections.map((section, sectionIndex) => {
                    let { id: sectionId, heading, rows, lateRows = [] } = section;
                    let lateRowsGroup =
                      section.lateRows !== undefined &&
                      (<div role="presentation">{lateRows.map((row) =>
                          renderRow({
                            ...row,
                            easesIn: true,
                          }),
                        )}</div>);
                    return heading === null
                      ? <div key={sectionId} role="presentation">{sectionIndex > 0 && <Combobox.Separator />}{rows.map(renderRow)}{lateRowsGroup}{section.rowsUnderLateRows?.map(renderRow)}</div>
                      : (<Combobox.Group key={sectionId}>{sectionIndex > 0 &&
                                sections[sectionIndex - 1]?.heading !== null &&
                                <Combobox.Separator />}<Combobox.GroupLabel>{heading}</Combobox.GroupLabel>{rows.map(renderRow)}{lateRowsGroup}{section.rowsUnderLateRows?.map(renderRow)}</Combobox.Group>);
                  })}</Combobox.List>),
              )
            : <div className={`scroll-fade-y min-h-0 overflow-y-auto pt-1 ${doesListGrow ? 'flex-1' : ''}`}>{inPlaceOfList}</div>}{stands === 'atRest' &&
            foot !== null &&
            <Combobox.Footer>{foot}</Combobox.Footer>}{stands === 'whileAgentWrites' &&
            inPlaceOfList === undefined &&
            <Combobox.Footer className={`flex justify-end ${isFootUnderRows ? 'px-2.5 pt-2 pb-1' : 'p-1'}`}><Button variant="ghost" shortcut="esc" onClick={stepBack}>{wordsOfFoot.stop}</Button></Combobox.Footer>}{stands === 'withDraft' &&
            (<Combobox.Footer className={isFootUnderRows ? 'px-2.5 pt-2 pb-1' : 'p-1'}><KeepOrDiscardBar words={wordsOfFoot} onKept={() => {
                  focusField();
                  onKept();
                }} onDiscarded={stepBack} /></Combobox.Footer>)}</Combobox.Root></div>;
  return <>{box}{rowsBesidePopup.stands !== null &&
        rowsBeside !== undefined &&
        (<ListRowsPopup id={besideId} idOfRow={besideRowElementId} name={rowsBeside.name} rows={rowsBeside.rows.map((row) => ({
            id: row.id,
            inside: RowInside(row),
          }))} highlighted={besideHighlighted} card={boxRef} idOfOpener={rowElementId(rowsBeside.ofRow)} marks={rowsBeside.marks} onPointedAt={(index) =>
            rowsBesidePopup.set({
              highlighted: index,
            })} onPointerInOrOut={(isIn) =>
            isIn ? rowsBesidePopup.pointer.overCard() : rowsBesidePopup.pointer.overOtherRow()} onRowTaken={takeRowBeside} />)}</>;
}
export const doesAskListGrow = (list: { stands: AskFieldStands; isFootUnderRows: boolean }) =>
  list.stands === 'atRest' || !list.isFootUnderRows;
export const NO_OVER_LIST_SECTIONS: readonly OverListSection[] = [];
export const askListFoundSaid =
  (found: AskListFound | null) =>
  (withRowOfEnter: boolean): FoundWords => {
    if (found === null) return false;
    let parts = [withRowOfEnter ? found.rowOfEnter : null, found.count, found.note].filter((part) => part !== null);
    return parts.length > 0 && joinWithDots(parts);
  };
export const shouldAnnounceFound = (saying: FoundSayingNow) =>
  (saying.highlighted === null || saying.highlighted === saying.rowThatAnswers) && !saying.isAnswerTaken;
export const labelWithCount = (label: React.ReactNode, count: React.ReactNode, isCountRead: boolean = true) =>
  <span className="flex items-baseline justify-between gap-2"><span>{label}</span>{count !== null &&
        <span aria-hidden={!isCountRead} className="font-normal tabular-nums">{count}</span>}</span>;
export const isPagingKey = (key: string) => key === 'Home' || key === 'End' || key === 'PageUp' || key === 'PageDown';
export const ARROW_STOP_ATTRIBUTES = {
  'data-stop-of-arrows': '',
};
export const TOOLTIP_ROOM_PX = 256;
export const markHeightEasing = (event: React.TransitionEvent<HTMLDivElement>) => {
  if (event.target === event.currentTarget && event.nativeEvent.propertyName === 'height')
    event.currentTarget.toggleAttribute('data-is-height-easing', event.type === 'transitionrun');
};
export const makeInputReadOnly = (field: HTMLInputElement | null) => field?.setAttribute('readonly', '');
export const SCROLL_FOLLOW_STOP_EVENTS = ['wheel', 'pointerdown', 'keydown', 'touchstart'];
/** What a row draws inside it: its mark, what it shows, what is at its end, and its check. */
export const RowInside = ({ drawn, laysItselfOut = false, mark, atEnd, isChecked = false }: Pick<AskListRow, 'drawn' | 'laysItselfOut' | 'mark' | 'atEnd' | 'isChecked'>) =>
  <span className={`flex w-full items-center gap-2 ${laysItselfOut ? 'whitespace-normal' : ''}`}>{mark !== undefined &&
      <span data-mark-of-row="" className="contents">{mark}</span>}{laysItselfOut
      ? drawn
      : <span className="sheet-label-of-row min-w-0 flex-1 truncate">{drawn}</span>}{atEnd !== undefined &&
      <span className="max-w-[60%] shrink-0 truncate text-footnote text-muted">{atEnd}</span>}{isChecked &&
      <span className="flex shrink-0 text-accent"><Icon name="Check" size="md" /></span>}</span>;

