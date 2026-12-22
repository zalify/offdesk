import { FieldError, FieldLabel, FieldRoot } from '../kit/field.tsx';
import { TextInput } from '../kit/text-input.tsx';
import { Popover } from '../kit/popover.tsx';
import { Layers } from '../ui/repeated-key-guards.tsx';
import type { PopoverPopupProps } from '../kit/popover.tsx';
import { Button } from '../kit/button.tsx';
import * as React from 'react';
import { InFormatMenuContext } from '../ui/toolbar-tooltip.tsx';
import { flattenEnteredText } from '../format/shown-text.ts';
import { canRemoveLink, linkAddressProblem } from './link-form.ts';
import type { LinkAddressProblem } from './link-form.ts';
import type { LinkForm } from '../state/initial-state.ts';
import { linkEditMessages } from './link-hover-card.tsx';
import { FoldedFormulaBarForm } from '../editor/formula-bar-folding.tsx';
import { sheetMessages } from '../i18n/sheet-messages.ts';
import { useBottomInsetWhileOpen, popupCollisionPadding } from '../shell/bottom-insets.ts';
import { usePopupGivenUpOnBlur } from '../ui/popup-given-up-on-blur.ts';
import { isAddressComposing } from '../ui/address-field.tsx';
import { IS_APPLE_PLATFORM } from '../ui/dom-events.ts';
import { isCommandHeld, latinKeyOf } from '../keys/key-press.ts';
import { readWordsAsFilter } from '../words/read-filter.ts';
import { MOST_CHARACTERS_OF_WORDS } from '../words/vocabulary.ts';
import type { KindOfAColumn } from '@openartifactsai/sheets-core';
import type { SortHoldsOfColumn, TableHolds } from '../state/initial-state.ts';
import type { SortColumnSaid } from '../tables/filter-button.ts';
interface LinkEditFormProps {
  form: LinkForm;
  addressField: React.RefObject<HTMLInputElement | null>;
  onSaved: (text: string, address: string) => void;
  onShut: () => void;
}
interface LinkEditPopupProps extends Pick<LinkEditFormProps, 'onSaved' | 'onShut'> {
  form: LinkForm | null;
  anchor: PopoverPopupProps['anchor'];
}

export function sortWordsOfColumns(words: string, columnNames: string[]): string {
  let wordsOfNames = columnNames.map((name) => name.toLowerCase().trim().split(/\s+/)),
    nameOfFirstWord = new Map(
      wordsOfNames
        .filter(([first = '', second]) => second !== void 0 && !SORT_STOP_WORDS.has(first) && wordsOfNames.filter(([otherFirst]) => otherFirst === first).length === 1)
        .map((wordsOfName): [string, string] => [wordsOfName[0] ?? '', wordsOfName.join(' ')]),
    );
  if (nameOfFirstWord.size === 0) return words;
  let namePatterns = wordsOfNames.map((wordsOfName) => wordsOfName.map(escapeRegexText).join('\\s+'));
  namePatterns.sort((longer, shorter) => shorter.length - longer.length);
  let pattern = new RegExp(`\\b(?:${namePatterns.join('|')}|(${[...nameOfFirstWord.keys()].map(escapeRegexText).join('|')}))\\b`, 'gi');
  return words.replace(pattern, (found: string, firstWord?: string) => (firstWord === void 0 ? found : (nameOfFirstWord.get(firstWord.toLowerCase()) ?? found)));
}

export function columnsToldForSort(words: string, columns: SortColumnSaid[]) {
  let tableTimedAs = (kindOfTimes: KindOfAColumn): TableHolds => ({
      records: 0,
      columns: columns.map(({ c, column, holds }) => ({
        c,
        name: column.kind === 'named' ? column.name : null,
        kind: holds === 'times' ? kindOfTimes : SORT_KIND_OF_HOLDS[holds ?? 'text'],
        values: [],
        areMoreValuesLeftOut: !1,
        optionsOfDropdown: null,
      })),
    }),
    wordsWithNames = sortWordsOfColumns(
      words,
      columns.flatMap(({ column }) => (column.kind === 'named' ? column.name : [])),
    ),
    tables = [tableTimedAs(SORT_KIND_OF_HOLDS.times), tableTimedAs(SORT_KIND_OF_HOLDS.dates)];
  for (let table of columns.some(({ holds }) => holds === 'times') ? tables : tables.slice(0, 1))
    for (let typed of new Set([`${SORT_BY_PREFIX}${words}`, words, `${SORT_BY_PREFIX}${wordsWithNames}`, wordsWithNames])) {
      let read = readWordsAsFilter(typed, table, null);
      if (read.kind !== 'read') continue;
      return read.asked.filter === null && read.asked.sortBy.length > 0 ? read.asked.sortBy : null;
    }
  return null;
}
export const editLinkLabel = sheetMessages.editLink;
export const LINK_FORM_ATTR = 'data-is-link-form';
export const LINK_POPUP_TAB_STOPS_SELECTOR = 'input,button:not(:disabled,[tabindex="-1"])';

export let SORT_BY_PREFIX = 'sort by ';

export let MAX_SORT_WORDS_LENGTH = MOST_CHARACTERS_OF_WORDS - SORT_BY_PREFIX.length;

export let SORT_KIND_OF_HOLDS: Record<SortHoldsOfColumn, KindOfAColumn> = {
  numbers: 'number',
  dates: 'date',
  times: 'number',
  text: 'text',
  options: 'fewWords',
};

export let escapeRegexText = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export let SORT_STOP_WORDS = new Set(
  'sort by then and first last top bottom newest oldest latest earliest biggest largest smallest highest lowest ascending descending a z to'.split(
    ' ',
  ),
);
export const LinkEditPopup = React.memo(function ({
  form,
  anchor,
  onSaved: onSaved,
  onShut,
}: LinkEditPopupProps) {
  let isOpen = form !== null;
  let isPolishOn = React.useContext(InFormatMenuContext);
  let [lastForm, setLastForm] = React.useState(form);
  if (form !== null && form !== lastForm) setLastForm(form);
  let bottomInset = useBottomInsetWhileOpen(isOpen, false);
  let addressFieldRef = React.useRef<HTMLInputElement | null>(null);
  let hasFieldBeenFocusedRef = React.useRef(false);
  let initialFocus = React.useCallback(() => ((hasFieldBeenFocusedRef.current = false), addressFieldRef.current), []);
  let { isGivenUp, holdPopup, noteFocus } = usePopupGivenUpOnBlur(isOpen, onShut);
  let onFieldFocus = ({ target }: React.FocusEvent<HTMLDivElement>) => {
    noteFocus();
    if (!hasFieldBeenFocusedRef.current && target === addressFieldRef.current) addressFieldRef.current.select();
    hasFieldBeenFocusedRef.current = true;
  };
  let onPopupKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (isAddressComposing(event.nativeEvent)) return;
    let isEnterTooSoon = event.key === 'Enter' &&event.repeat;
    if (event.key === 'Escape' || isEnterTooSoon) {
      event.preventDefault();
      event.stopPropagation();
      return isEnterTooSoon ? undefined : onShut();
    }
    if (
      (IS_APPLE_PLATFORM ? event.metaKey : isCommandHeld(event)) &&
      !event.shiftKey &&
      !event.altKey &&
      latinKeyOf(event, true).toLowerCase() === 'k'
    )
      event.preventDefault();
    if (event.key !== 'Tab' || event.ctrlKey || event.metaKey) return;
    let tabStops = Array.from(event.currentTarget.querySelectorAll<HTMLElement>(LINK_POPUP_TAB_STOPS_SELECTOR)).filter(
      (tabStop) => tabStop.offsetParent !== null,
    );
    let focusedIndex = tabStops.findIndex((element) => element === element.ownerDocument.activeElement);
    let nextIndex = event.shiftKey ? Math.max(focusedIndex, 0) - 1 : focusedIndex + 1;
    event.preventDefault();
    event.stopPropagation();
    tabStops[(nextIndex + tabStops.length) % tabStops.length]?.focus();
  };
  return <Popover.Root open={isOpen && !isGivenUp} onOpenChange={(willOpen) => {
      if (!willOpen) onShut();
    }}>
        <Layers.Card mode="takes" ref={holdPopup} {...{
          [LINK_FORM_ATTR]: true,
        }} anchor={anchor} side="top" align="start" sideOffset={8} collisionPadding={popupCollisionPadding(bottomInset)} aria-label={lastForm?.hasLink === true ? editLinkLabel() : linkEditMessages.insertLink()} initialFocus={initialFocus} onFocus={onFieldFocus} onKeyDownCapture={onPopupKeyDown} onBlur={({ currentTarget, relatedTarget }) => {
          if ( relatedTarget !== null && !currentTarget.contains(relatedTarget)) onShut();
        }}{...(isPolishOn && {
        padding: 'none',
        })} className={`${
          isPolishOn ? 'w-87 rounded-card' : 'w-90'} max-w-[var(--available-width)]`}>{lastForm !== null &&
        <FoldedFormulaBarForm key={`${lastForm.cellId.sheetId} ${lastForm.cellId.rowId} ${lastForm.cellId.columnId} ${lastForm.inEntry?.start} ${lastForm.inEntry?.end}`} form={lastForm} addressField={addressFieldRef} onSaved={onSaved} onShut={onShut} />}</Layers.Card></Popover.Root>;
});
