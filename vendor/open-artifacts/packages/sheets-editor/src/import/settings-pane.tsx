import { Skeleton, SkeletonGroup } from '../kit/skeleton.tsx';
import { Button } from '../kit/button.tsx';
import { PaneSection, PANE_GUTTER_CLASSES, PaneSelect } from '../ui/side-pane/side-pane.tsx';
import { importSettingsLabels, optionNthLabel, labelAndExample, labelAndChosen, importLineLabel } from './destination.tsx';
import {
  importReviewMessages,
  columnNameAndKindLabel,
  columnReadingWithNoteLabel,
  joinImportWordsWithSemicolons,
  importColumnMessages,
  columnReadingKindLabel,
  textBecomesWords,
} from './csv-file.tsx';
import { lastDataLineNumber } from './column-readings.ts';
import { truncateToCleanText } from './import-basics.ts';
import { translateMessage } from '../i18n/messages.ts';
import * as React from 'react';
import { useReorderRows, REORDER_LIFT_PROPS } from '../ui/reorder-rows.ts';
import { Popover } from '../kit/popover.tsx';
import { Layers } from '../ui/repeated-key-guards.tsx';
import { CONTEXT_BAR_PART_ATTRIBUTE } from '../ui/toolbar-tooltip-values.ts';
import {
  customSortMessages,
  reorderSortColumnLabel,
  labeledSortColumnWords,
  sortOrderOfColumnLabel,
  removeSortColumnLabel,
} from '../tables/sort-filter-labels.ts';
import { MAX_SORT_WORDS_LENGTH } from '../links/link-edit-popup.tsx';
import { isAddressComposing } from '../ui/address-field.tsx';
import { LiveAnnouncer } from '../ui/live-announcer.tsx';
import { ruleColumnName } from '../messages/conditional-format.ts';
import { Icon } from '../kit/icon.tsx';
import { Menu } from '../kit/menu.tsx';
import { MENU_CARETS } from '../ui/menu-trigger.tsx';
import { SegmentedControl } from '../kit/segmented-control.tsx';
import { sortMessages } from '../tables/filter-messages.ts';
import { OverflowTooltip } from '../kit/tooltip.tsx';
import type { ImportFile, ImportPreviewColumn, ImportQuestion, ImportQuestionExample } from '../state/initial-state.ts';
import type { ImportChangeByHand, ImportReading, SortKeyOfColumn } from '../state/event-reducer.ts';
import type { SortColumnSaid } from '../tables/filter-button.ts';
import type { ColumnId, SortDirection } from '@openartifactsai/sheets-core';
import { MENU_POPUP_RADIUS_CLASSES, ROW_BUTTON_HOVER_CLASSES } from '../kit/menu-row-styles.ts';
interface OwnSortPaneProps {
  isOpen: boolean;
  anchor: React.RefObject<HTMLElement | null>;
  by: readonly SortKeyOfColumn[];
  columns: readonly SortColumnSaid[];
  onSet: (by: SortKeyOfColumn[], then?: () => void) => void;
  /** The columns told by typed words, or null when the words can't be read as a sort. */
  onTyped: (words: string) => SortKeyOfColumn[] | null;
  onMadeForEveryone: (() => void) | null;
  onOpenChange: (isOpen: boolean) => void;
  onGoingWithCaret: () => void;
}
/** Where the caret goes once the sort's columns have changed: the column at `at`, when there are `keys` of them. */
interface SortKeyCaretAfter {
  at: number;
  keys: number;
}
interface AgentsReadSectionProps {
  summary: string | null;
  isSummaryWhole: boolean;
  isPlanIn: boolean;
  notes: string[];
  agentAtWorkInWords: string;
}
interface AgentsReadFailedProps {
  why: string;
  onAskedAgain: (() => void) | null;
}
interface HeadingsLineSelectProps {
  table: Pick<ImportFile, 'lines'>;
  headerLine: number | null;
  linesLeftOut: number[];
  isOff: boolean;
  onPicked: (headerLine: number | null) => void;
}
/** Columns whose readings were asked for again, and how many times columns were asked for, so that saying them again is heard. */
export interface ColumnsAskedAgain {
  columns: number[];
  times: number;
}
/** The label of an option of a question, and an example of what it makes of the file. */
export interface QuestionOptionLabel {
  label: string;
  example: string | null;
}
export function AgentsReadSection(props: AgentsReadSectionProps) {
  let { summary, isSummaryWhole, isPlanIn, notes, agentAtWorkInWords } = props;
  let isSummaryPartial = summary !== null && !isSummaryWhole;
  return <PaneSection title={<><span aria-hidden>{importSettingsLabels.summary()}</span><span className="sr-only">{importSettingsLabels.summaryByAgent()}</span></>} actions={<span aria-hidden className="text-footnote text-secondary">{importSettingsLabels.byAgent()}</span>} className="sheet-import-is-there-from-the-start" doesTitleStay><div className={`sheet-import-agents-read flex min-w-0 flex-col gap-1.5 py-px ${PANE_GUTTER_CLASSES}`} data-is-being-written={!isPlanIn || undefined}>{(summary === null ? !isPlanIn : isSummaryPartial) &&
          <span className="sr-only">{agentAtWorkInWords}</span>}{(summary === null ? !isPlanIn : isSummaryPartial) &&
          <SkeletonGroup decorative className={`sheet-import-agents-read-bars flex-col justify-around ${isSummaryPartial ? 'hidden motion-reduce:flex' : 'flex'}`}><Skeleton width="100%" className="text-footnote" /><Skeleton width="92%" className="text-footnote" /><Skeleton width="48%" className="text-footnote" /></SkeletonGroup>}{summary !== null &&
          <p dir="auto" aria-hidden={isSummaryPartial || undefined} className={`${AGENT_READ_TEXT_CLASS.className} text-primary ${isSummaryPartial ? 'motion-reduce:hidden' : ''}`}>{summary}</p>}{isPlanIn &&
          notes.length > 0 &&
          (<ul className="flex min-w-0 list-disc flex-col gap-1.5">{notes.map(
              (note) =>
                <li key={note} dir="auto" className={`ms-4 ${AGENT_READ_TEXT_CLASS.className} text-primary`}>{note}</li>,
            )}</ul>)}</div></PaneSection>;
}
export function AgentsReadFailed({ why, onAskedAgain }: AgentsReadFailedProps) {
  return <PaneSection title={importSettingsLabels.summary()} className="sheet-import-is-there-from-the-start"><div className={`flex min-w-0 flex-col items-start gap-2 py-px ${PANE_GUTTER_CLASSES}`}><p className={`${AGENT_READ_TEXT_CLASS.className} text-primary`}>{why}</p>{onAskedAgain !== null &&
          <Button variant="secondary" onClick={onAskedAgain}>{importReviewMessages.tryAgain()}</Button>}</div></PaneSection>;
}
/** The names and readings of the columns asked for again, in words; false when there are none. */
export function columnsNamedWords(askedAgain: ColumnsAskedAgain | null, columns: ImportPreviewColumn[]) {
  let columnWords = columns
    .filter(({ columnIndex }) => askedAgain?.columns.includes(columnIndex) === true)
    .map(
      ({ name, reading, optionCount, keptAsTextCount }) =>
        columnNameAndKindLabel(name, columnReadingWithNoteLabel(reading, optionCount, keptAsTextCount)),
    );
  return columnWords.length > 0 && joinImportWordsWithSemicolons(columnWords);
}
export function dateOrderLabel(reading: ImportReading) {
  if (reading.kind !== 'date' && reading.kind !== 'dateAndTime') return null;
  switch (reading.order) {
    case 'dayMonthYear':
      return importColumnMessages.dayFirst();
    case 'monthDayYear':
      return importColumnMessages.monthFirst();
    case 'yearMonthDay':
      return importColumnMessages.yearFirst();
  }
}
export function decimalSignLabel(reading: ImportReading) {
  if (!('decimalSign' in reading)) return null;
  return reading.decimalSign === 'comma' ? importSettingsLabels.commaDecimal() : importSettingsLabels.periodDecimal();
}
/** By option, the reading each gives the first column whose reading differs between the options. */
export function readingsThatDiffer(question: Pick<ImportQuestion, 'options'>) {
  let readingsAt = (readingIndex: number) =>
    question.options.map((option) => option.readings[readingIndex]?.reading);
  let differingIndex = question.options[0]?.readings.findIndex(
    (_, readingIndex) =>
      new Set(readingsAt(readingIndex).map((optionReading) => JSON.stringify(optionReading))).size > 1,
  );
  return readingsAt(Math.max(0, differingIndex ?? 0));
}
export function questionOptionLabels(question: Pick<ImportQuestion, 'options'>, examples: ImportQuestionExample[][]): QuestionOptionLabel[] {
  let readings = readingsThatDiffer(question);
  let isOnlyOfItsKind = (reading: ImportReading) =>
    readings.filter((other) => other?.kind === reading.kind).length === 1;
  let labelParts = readings.map((reading, optionIndex) => {
    let becomes = examples[optionIndex]?.[0]?.becomes ?? null;
    let kindLabel =
      reading === undefined
        ? null
        : isOnlyOfItsKind(reading)
          ? columnReadingKindLabel(reading.kind)
          : (dateOrderLabel(reading) ?? decimalSignLabel(reading));
    let exampleLabel = becomes === null ? null : withoutYear(becomes, reading);
    return [kindLabel, exampleLabel].filter((part) => part !== null);
  });
  let isUnique = (parts: string[]) =>
    labelParts.filter(
      (other) =>
        other.join(`
`) ===
        parts.join(`
`),
    ).length === 1;
  return labelParts.map((parts, optionIndex) => {
    let [label = '', ...rest] = parts.length > 0 && isUnique(parts) ? parts : [optionNthLabel(optionIndex + 1), ...parts];
    let [example = null, becomes] = rest;
    return {
      label,
      example: example !== null && becomes !== undefined ? labelAndExample(example, becomes) : example,
    };
  });
}
export function HeadingsLineSelect(props: HeadingsLineSelectProps) {
  let { table, headerLine, linesLeftOut, isOff, onPicked } = props;
  let lineText = (lineNumber: number) =>
    (table.lines[lineNumber - 1] ?? []).filter((text) => text.trim() !== '').join(', ');
  let firstTableLine = lastDataLineNumber(table, linesLeftOut) ?? 0;
  let lineChoices: number[] = [];
  for (let lineNumber = 1; lineNumber <= Math.min(table.lines.length, HEADING_SCAN_LINES); lineNumber++) {
    if (lineChoices.length === MAX_HEADING_CHOICES) break;
    if (lineNumber < firstTableLine && lineText(lineNumber) !== '') lineChoices.push(lineNumber);
  }
  if (headerLine !== null && !lineChoices.includes(headerLine)) lineChoices.push(headerLine);
  return <PaneSelect name={labelAndChosen(importSettingsLabels.headings(), headerLine === null ? importSettingsLabels.noHeadings() : importLineLabel(headerLine))} hasLongRows longestLabelInCharacters={Math.max(0, ...lineChoices.map((lineNumber) => importLineLabel(lineNumber).length))} isOff={isOff} value={headerLine === null ? 'none' : String(headerLine)} items={[
      ...lineChoices.map(
        (lineNumber) => ({
          value: String(lineNumber),
          label: importLineLabel(lineNumber),
          hint: truncateToCleanText(lineText(lineNumber), HEADING_HINT_CHARS),
        }),
      ),
      {
        value: 'none',
        label: importSettingsLabels.noHeadings(),
      },
    ]} onChange={(value: string) => onPicked(value === 'none' ? null : Number(value))} />;
}
export function sortEndWordsOf({ holds, ends }: Pick<SortColumnSaid, 'holds' | 'ends'>): [string, string] {
  switch (holds) {
    case 'numbers':
      return [
        translateMessage({
          defaultMessage: 'Smallest',
          id: 'nMfsE1LKp1',
        }),
        translateMessage({
          defaultMessage: 'Largest',
          id: 'h1KlkthLdn',
        }),
      ];
    case 'dates':
      return [
        translateMessage({
          defaultMessage: 'Oldest',
          id: '0rWp7TEzCt',
        }),
        translateMessage({
          defaultMessage: 'Newest',
          id: 'hMtjRin7/3',
        }),
      ];
    case 'times':
      return [
        translateMessage({
          defaultMessage: 'Earliest',
          id: 'D21jPUgOBb',
        }),
        translateMessage({
          defaultMessage: 'Latest',
          id: 'OTzhiHmHUZ',
        }),
      ];
    case 'text':
      return [
        translateMessage({
          defaultMessage: 'A to Z',
          id: 'my+uB8YszO',
        }),
        translateMessage({
          defaultMessage: 'Z to A',
          id: '/AIyEGidu1',
        }),
      ];
    case 'options':
      return ends === null
        ? [
            translateMessage({
              defaultMessage: 'List order',
              id: 'rf0yRF4Vef',
            }),
            translateMessage({
              defaultMessage: 'Reversed',
              id: 'gH+iEyhkn9',
            }),
          ]
        : [optionFirstLabel(ends[0]), optionFirstLabel(ends[1])];
    case null:
      return [
        translateMessage({
          defaultMessage: 'Ascending',
          id: 'eh+4JFDSQT',
        }),
        translateMessage({
          defaultMessage: 'Descending',
          id: 'afhiwT8EFx',
        }),
      ];
  }
}

export function OwnSortPane({
  isOpen,
  anchor,
  by,
  columns,
  onSet,
  onTyped,
  onMadeForEveryone,
  onOpenChange,
  onGoingWithCaret,
}: OwnSortPaneProps) {
  let fieldRef = React.useRef<HTMLInputElement>(null),
    paneRef = React.useRef<HTMLDivElement>(null),
    caretAfterRef = React.useRef<SortKeyCaretAfter | null>(null);
  React.useLayoutEffect(() => {
    const caretAfter = caretAfterRef.current;
    if (((caretAfterRef.current = null), caretAfter === null || by.length !== caretAfter.keys)) return;
    let focused = paneRef.current?.ownerDocument.activeElement ?? null;
    if (focused !== null && (paneRef.current?.contains(focused) === !0 || focused.closest('[role="menu"]') !== null)) return;
    let columnButton = paneRef.current?.querySelectorAll<HTMLElement>('.sheet-own-sort-column')[(caretAfter as SortKeyCaretAfter).at],
      addButton = paneRef.current?.querySelector<HTMLElement>('.sheet-own-sort-add');
    (columnButton ?? addButton)?.focus({
      preventScroll: !0,
    });
  }, [by]);
  let goWithCaret = React.useEffectEvent(onGoingWithCaret);
  React.useLayoutEffect(
    () => () => {
      let doc = paneRef.current?.ownerDocument;
      if (doc?.hasFocus() === !0 && paneRef.current?.contains(doc.activeElement) === !0) goWithCaret();
    },
    [],
  );
  let [typed, setTyped] = React.useState(''),
    [isNotRead, setNotRead] = React.useState(!1),
    [timesNotRead, setTimesNotRead] = React.useState(0);
  if (!isOpen && typed !== '') setTyped('');
  if (!isOpen && isNotRead) setNotRead(!1);
  let keysRef = React.useRef<HTMLUListElement>(null),
    keysHintId = React.useId(),
    reorder = useReorderRows({
      listRef: keysRef,
      keys: by.map(({ c }) => c),
      onMoved: (movedKey: ColumnId, toIndex: number, onDone: (isMoved: boolean) => void) =>
        onSet(
          movedInList(
            by,
            by.findIndex((key) => key.c === movedKey),
            toIndex,
          ),
          () => onDone(!0),
        ),
    }),
    columnOf = (c: ColumnId) => columns.find((column) => column.c === c),
    columnsLeft = columns.filter(({ c }) => !by.some((key) => key.c === c));
  return <Popover.Root open={isOpen} onOpenChange={(open, { event }) => {
      if (event.target instanceof Node && anchor.current?.contains(event.target) === !0 && by.length > 0) return;
      onOpenChange(open);
    }}><Layers.Card mode="takes" anchor={anchor} side="bottom" align="start" collisionAvoidance={{
        side: 'none',
        align: 'shift',
        fallbackAxisSide: 'none',
      }} padding="none" className={`sheet-own-sort-popup ${MENU_POPUP_RADIUS_CLASSES}`} aria-label={OWN_SORT_WORDS.ownSort()} initialFocus={fieldRef} {...{
        [CONTEXT_BAR_PART_ATTRIBUTE]: !0,
      }}><div ref={paneRef} className="flex w-full flex-col p-1.5"><div className="relative -mx-1.5 -mt-1.5 sheet-divider-under-field shrink-0"><input ref={fieldRef} aria-label={customSortMessages.sortBy()} aria-invalid={isNotRead || void 0} placeholder={OWN_SORT_WORDS.sayWhatToSortBy()} autoComplete="off" spellCheck={!1} maxLength={MAX_SORT_WORDS_LENGTH} value={typed} className="sheet-own-sort-field ui-reset m-0 block w-full shrink-0 border-0 bg-transparent px-[calc(var(--ui-pad-md)+0.375rem)] py-2 text-body font-normal text-primary outline-none placeholder:text-muted focus-visible:outline-hidden" onChange={({ currentTarget }) => {
                  (setTyped(currentTarget.value), setNotRead(!1));
                }} onKeyDown={(event) => {
                  if (event.key !== 'Enter' || isAddressComposing(event.nativeEvent) || typed.trim() === '') return;
                  event.preventDefault();
                  let keysTold = onTyped(typed);
                  if (keysTold === null) return (setTimesNotRead(timesNotRead + 1), setNotRead(!0));
                  return (onSet(keysTold), setTyped(''));
                }} /><LiveAnnouncer words={isNotRead && OWN_SORT_WORDS.wordsNotRead()} timesSaid={timesNotRead} /></div><div className="sheet-own-sort-group"><ul ref={keysRef} className="sheet-own-sort-keys" hidden={by.length === 0}>{by.map((key, keyIndex) => {
                  let column = columnOf(key.c),
                    [firstEndWords, lastEndWords] = sortEndWordsOf(
                      column ?? {
                        holds: null,
                        ends: null,
                      },
                    ),
                    columnName = column === void 0 ? '' : ruleColumnName(column.column),
                    { className: rowClassName, ...rowProps } = reorder.ofRow(key.c, keyIndex),
                    { className: handleClassName, ...handleProps } = reorder.ofHandle(key.c, keyIndex);
                  return (<li key={key.c} {...rowProps} className={`sheet-own-sort-key ${rowClassName}`}><span {...REORDER_LIFT_PROPS} className={`${REORDER_LIFT_PROPS.className} sheet-own-sort-raised`} />{by.length > 1 &&
                          <button type="button" aria-label={reorderSortColumnLabel(columnName)} aria-describedby={keysHintId} {...handleProps} className={`sheet-own-sort-handle ui-reset outline-none focus-visible:shadow-focus focus-visible:outline-hidden ${handleClassName}`}><Icon name="Reorder" customSize={10} /></button>}<Menu.Root modal={!1}><Menu.Trigger render={<Button variant="ghost" className="sheet-own-sort-column min-w-0" aria-label={labeledSortColumnWords(
                                  keyIndex === 0 ? customSortMessages.sortBy() : customSortMessages.thenBy(),
                                  columnName,
                                )}><span className="min-w-0 truncate">{columnName}</span>{MENU_CARETS.toolbar}</Button>} /><Layers.Menu align="start" aria-label={OWN_SORT_WORDS.columns()}>{columns
                                .filter((other) => other.c === key.c || columnsLeft.includes(other))
                                .map((other) =>
                                  (<Menu.Item key={other.c} checked={other.c === key.c} checkedRole="radio" checkPosition="trailing" onClick={() => {
                                        if (other.c === key.c) return;
                                        ((caretAfterRef.current = {
                                          at: keyIndex,
                                          keys: by.length,
                                        }),
                                          onSet(
                                            replacedInList(by, keyIndex, {
                                              c: other.c,
                                              direction: 'ascending',
                                            }),
                                          ));
                                      }}>{ruleColumnName(other.column)}</Menu.Item>),
                                )}</Layers.Menu></Menu.Root><span /><SegmentedControl<SortDirection> fullWidth={!0} className="sheet-own-sort-ways" aria-label={sortOrderOfColumnLabel(columnName, key.direction === 'ascending' ? firstEndWords : lastEndWords)} value={key.direction} segments={[
                            {
                              value: 'ascending',
                              label: OverflowLabel(firstEndWords),
                            },
                            {
                              value: 'descending',
                              label: OverflowLabel(lastEndWords),
                            },
                          ]} onChange={(direction) =>
                            onSet(
                              replacedInList(by, keyIndex, {
                                ...key,
                                direction,
                              }),
                            )} /><Button variant="ghost" size="xxs" iconOnly={!0} icon={<Icon name="X" size="xs" />} className="flex-none text-secondary" aria-label={removeSortColumnLabel(columnName)} onClick={() => {
                            ((caretAfterRef.current = {
                              at: keyIndex,
                              keys: by.length - 1,
                            }),
                              onSet(by.filter((other) => other !== key)));
                          }} /></li>);
                })}</ul><span id={keysHintId} hidden={!0}>{customSortMessages.keysThatMove()}</span>{columnsLeft.length > 0 &&
                (<Menu.Root modal={!1}><Menu.Trigger render={<button type="button" className={`${OWN_SORT_ROW_PROPS.className} sheet-own-sort-add text-secondary hover:text-primary focus-visible:text-primary`}><Icon name="Add" size="md" className="flex-none" /><span className="min-w-0 flex-1 truncate text-start">{by.length === 0 ? OWN_SORT_WORDS.pickColumn() : customSortMessages.addColumn()}</span></button>} /><Layers.Menu align="start" aria-label={OWN_SORT_WORDS.columns()} className="sheet-own-sort-columns">{columnsLeft.map((column) =>
                        (<Menu.Item key={column.c} onClick={() => {
                              if (columnsLeft.length === 1)
                                caretAfterRef.current = {
                                  at: by.length,
                                  keys: by.length + 1,
                                };
                              onSet([
                                ...by,
                                {
                                  c: column.c,
                                  direction: 'ascending',
                                },
                              ]);
                            }}>{ruleColumnName(column.column)}</Menu.Item>),
                      )}</Layers.Menu></Menu.Root>)}</div>{onMadeForEveryone !== null &&
            (<><div role="presentation" className="sheet-divider-under-field -mx-1.5 my-1" /><button type="button" className={`${OWN_SORT_ROW_PROPS.className} text-primary`} onClick={() => {
                    (onOpenChange(!1), onMadeForEveryone());
                  }}><Icon name="Users" size="md" className="flex-none" /><span className="min-w-0 flex-1 truncate text-start">{sortMessages.sortForEveryone()}</span></button></>)}</div></Layers.Card></Popover.Root>;
}
export const OWN_SORT_WORDS = {
  ownSort: () =>
    translateMessage({
      defaultMessage: 'Sort',
      id: 'K1VfS6DolC',
    }),
  sayWhatToSortBy: () =>
    translateMessage({
      defaultMessage: 'Sort by',
      id: 'QrkXWUgUBf',
    }),
  pickColumn: () =>
    translateMessage({
      defaultMessage: 'Sort by a column',
      id: 'CVowD+jjir',
    }),
  wordsNotRead: () =>
    translateMessage({
      defaultMessage: 'Couldn’t read that as a sort. Nothing changed.',
      id: 'aVaOjLz9mA',
    }),
  columns: () =>
    translateMessage({
      defaultMessage: 'Columns',
      id: 'PUcS37mdFm',
    }),
};
export const optionFirstLabel = (option: string) =>
  translateMessage(
    {
      defaultMessage: '{option} first',
      id: '+hZCVuL7ju',
    },
    {
      option,
    },
  );
export const movedInList = <Item,>(list: readonly Item[], from: number, to: number): Item[] => {
  let moved = [...list];
  return (moved.splice(to, 0, ...moved.splice(from, 1)), moved);
};
export const replacedInList = <Item,>(list: readonly Item[], at: number, item: Item): Item[] =>
  list.map((other, index) => (index === at ? item : other));
export const OWN_SORT_ROW_PROPS = {
  className: `sheet-own-sort-row ui-reset flex h-8 items-center gap-2 text-body font-normal font-control select-none outline-none focus-visible:outline-hidden focus-visible:shadow-focus ${ROW_BUTTON_HOVER_CLASSES}`,
};
export const OverflowLabel = (label: string) => <OverflowTooltip className="block min-w-0 truncate">{label}</OverflowTooltip>;
export const AGENT_READ_TEXT_CLASS = {
  className: 'text-footnote leading-snug [overflow-wrap:anywhere]',
};
export const askedAgainColumns = (previous: ColumnsAskedAgain | null, columns: number[]): ColumnsAskedAgain => ({
  columns,
  times: (previous?.times ?? 0) + 1,
});
export const columnsAskedAgainAfterChange = (previous: ColumnsAskedAgain | null, change: ImportChangeByHand) =>
  change.kind === 'column' && change.reading !== undefined ? askedAgainColumns(previous, [change.columnIndex]) : null;
export const withoutYear = (text: string, reading: ImportReading | undefined) => (reading?.kind === 'date' ? text.replace(/,? \d{4}$/, '') : text);
export const heardBecomesWords = (examples: ImportQuestionExample[][]) =>
  examples.map(
    ([example]) =>
      example === undefined || example.becomes === null ? undefined : textBecomesWords(example.text, example.becomes),
  );
export const MAX_HEADING_CHOICES = 12;
export const HEADING_SCAN_LINES = 200;
export const HEADING_HINT_CHARS = 70;
