/**
 * The Custom row at the foot of the text size panel. On a desktop it is a
 * row that opens "Type a size" beside the panel (a click, or the arrow key
 * toward it): a search box over a list of sizes, the common ones and those
 * in use until a whole number is typed, then every size starting with it.
 * The arrow key back, Tab, or a second click closes it. With touch, or on a
 * narrow screen, the row holds a number field instead (the panel's own).
 */
import { uiFormat, uiText } from '../i18n/locale.ts';
import { Check, ChevronRight, Search, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { cn, isComposingKey } from '@openartifactsai/ui';
import { COMMITTED_FIELD_ATTRIBUTE } from '@openartifactsai/ui/number-entry';
import { textSizeChoices, wholeSizeMessage } from '../lib/text-size-choices.ts';
import { announce } from '../services/announce.ts';
import { ChromePopover } from './chrome.tsx';
import { useMediaQuery } from './hooks.ts';

/** Where the Custom row holds its own number field rather than opening "Type a size". */
const INLINE_QUERY = '(pointer: coarse), (max-width: 579px)';
/** A size in the "Type a size" list. */
const CHOICE = 'button[data-size-choice]';
const TYPE_A_SIZE = uiText('Type a size');
/** Rows the list shows at most: the half row says there are more below. */
const LIST_ROWS = 8.5;
/** A size row's height (`h-7`), rem. */
const ROW_REM = 1.75;
/** What sits above the list in the popup: the search box (`h-8`, `mb-2`) and the popup's padding, rem. */
const ABOVE_LIST_REM = 3;
/** The list's height: {@link LIST_ROWS} rows, less when the window leaves less room. */
const LIST_HEIGHT = `min(${LIST_ROWS * ROW_REM}rem, calc(var(--available-height, 100vh) - ${ABOVE_LIST_REM}rem))`;

/** True where the Custom row holds a number field (touch, narrow screens). */
export function useInlineCustomSize(): boolean {
  return useMediaQuery(INLINE_QUERY);
}

/** The size the row works on: now, its range, and what picking one does. */
export interface CustomSizeChoice {
  px: number | undefined;
  min: number;
  max: number;
  onPick(px: number): void;
}

/** Props of {@link CustomSizeRow}. */
export interface CustomSizeRowProps {
  /** The size, when it is a custom one (no named size): the row shows it and a check. */
  shown: number | undefined;
  choice: CustomSizeChoice;
  /** Marks the row as one of the panel's sizes (for its arrow keys). */
  itemAttribute: string;
}

/** The Custom row on a desktop: its name, the custom size, a check, and a caret toward "Type a size". */
export function CustomSizeRow({ shown, choice, itemAttribute }: CustomSizeRowProps) {
  const [open, setOpen] = useState(false);
  const row = useRef<HTMLButtonElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const rtl = typeof document !== 'undefined' && document.dir === 'rtl';
  const [toward, back] = rtl ? ['ArrowLeft', 'ArrowRight'] : ['ArrowRight', 'ArrowLeft'];
  const close = () => {
    setOpen(false);
    row.current?.focus({ preventScroll: true });
  };
  const says = shown === undefined ? undefined : shown.toLocaleString('en-US');
  return (
    <div
      className="relative"
      onKeyDown={(event) => {
        if (event.target instanceof HTMLInputElement || event.key !== (open ? back : toward)) return;
        event.preventDefault();
        if (open) close();
        else setOpen(true);
      }}
    >
      <ChromePopover
        open={open}
        onOpenChange={setOpen}
        side={rtl ? 'left' : 'right'}
        align="end"
        gap={4}
        anchor={() => row.current?.closest('[data-wb-chrome][role="dialog"]') ?? null}
        label={uiText("Custom")}
        className="w-40 p-1.5"
        initialFocus={() => search.current}
        trigger={
          <button
            ref={row}
            type="button"
            {...{ [itemAttribute]: '' }}
            data-custom-size=""
            aria-label={says === undefined ? undefined : uiFormat`Custom: ${says}`}
            className="flex h-7 w-full cursor-default select-none items-center gap-2 rounded-[8px] ps-2.5 pe-1 text-left outline-none hover:bg-chrome-hover focus-visible:bg-chrome-hover aria-expanded:bg-chrome-hover"
          >
            <span className="flex min-w-0 flex-1 items-baseline gap-1.5">
              <span className="truncate">{uiText("Custom")}</span>
              {says === undefined ? null : <span className="shrink-0 text-[12px] text-chrome-muted">{says}</span>}
            </span>
            {says === undefined ? null : <Check aria-hidden="true" className="size-4 shrink-0 text-chrome-accent" strokeWidth={2.25} />}
            <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-chrome-muted rtl:-scale-x-100" />
          </button>
        }
      >
        <div
          onKeyDownCapture={(event) => {
            if (event.key !== 'Tab') return;
            event.preventDefault();
            event.stopPropagation();
            close();
          }}
        >
          <TypeASize choice={choice} search={search} />
        </div>
      </ChromePopover>
    </div>
  );
}

/** "Type a size": a search box over the sizes to pick from. */
function TypeASize({ choice, search }: { choice: CustomSizeChoice; search: RefObject<HTMLInputElement | null> }): ReactNode {
  const [typed, setTyped] = useState('');
  const [opened] = useState(choice.px);
  const [inList, setInList] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const sizes = textSizeChoices(typed, [opened, choice.px], choice.min, choice.max);
  const searching = typed.trim() !== '';
  const nothing = wholeSizeMessage(choice.min, choice.max);
  const says = !searching ? undefined : sizes[0] === undefined ? nothing : sizes[0].toLocaleString('en-US');
  useEffect(() => {
    if (says !== undefined) announce(says);
  }, [says]);
  useLayoutEffect(() => {
    const box = list.current;
    const on = box?.querySelector<HTMLElement>(`${CHOICE}[aria-pressed="true"]`);
    if (searching || !box) return;
    box.scrollTop = !on || on.offsetTop + on.offsetHeight <= box.clientHeight ? 0 : on.offsetTop - 3 * on.offsetHeight;
  }, [searching]);
  // An empty search hands undo and redo to the board, as a committed field does.
  useLayoutEffect(() => {
    search.current?.toggleAttribute(COMMITTED_FIELD_ATTRIBUTE, typed === '');
  }, [search, typed]);
  const rows = () => [...(list.current?.querySelectorAll<HTMLButtonElement>(CHOICE) ?? [])];

  /** What a key in the search box does: the panel's own keys (Escape with nothing typed, Tab) go on to it. */
  const searchKeyAction = (key: string): (() => void) | undefined => {
    const all = rows();
    switch (key) {
      case 'ArrowDown':
        return () => ((searching ? undefined : all.find((row) => row.getAttribute('aria-pressed') === 'true')) ?? all[0])?.focus();
      case 'ArrowUp':
        return () => all.at(-1)?.focus();
      case 'Enter':
        return searching && all.length > 0 ? () => all[0]?.click() : undefined;
      case 'Escape':
        return typed === '' ? undefined : () => setTyped('');
      default:
        return undefined;
    }
  };
  const onSearchKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (isComposingKey(event.nativeEvent) || (typed === '' && (event.metaKey || event.ctrlKey))) return;
    const action = searchKeyAction(event.key);
    const passes = action === undefined && (event.key === 'Escape' || event.key === 'Tab');
    if (!passes) event.stopPropagation();
    if (action === undefined) return;
    event.preventDefault();
    action();
  };

  // In the list: digits and Backspace go back to the search box, the arrows move through the sizes.
  const onListKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.target === search.current) return;
    const all = rows();
    const at = all.indexOf(event.target as HTMLButtonElement);
    const upToSearch = event.key === 'ArrowUp' && at === 0;
    const typesInSearch = (event.key === 'Backspace' || /^\p{Nd}$/u.test(event.key)) && !event.ctrlKey && !event.metaKey;
    if (upToSearch || typesInSearch) {
      if (upToSearch) event.preventDefault();
      event.stopPropagation();
      search.current?.focus();
      return;
    }
    if (at < 0 || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? all.length - 1 : (at + (event.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length;
    event.preventDefault();
    event.stopPropagation();
    all[next]?.focus();
  };

  return (
    <div onKeyDown={onListKey}>
      <label className="mb-2 flex h-8 items-center gap-1.5 rounded-[8px] bg-chrome-hover ps-2 pe-1 text-chrome-muted focus-within:ring-2 focus-within:ring-chrome-accent">
        <Search className="size-3.5 shrink-0" aria-hidden="true" />
        <input
          ref={search}
          type="text"
          role="searchbox"
          value={typed}
          placeholder={TYPE_A_SIZE}
          aria-label={TYPE_A_SIZE}
          autoComplete="off"
          spellCheck={false}
          className="min-w-0 flex-1 bg-transparent text-[14px] text-chrome-fg outline-none placeholder:text-chrome-muted"
          onChange={(event) => setTyped(event.target.value)}
          onKeyDown={onSearchKey}
        />
        {typed === '' ? null : (
          <button
            type="button"
            tabIndex={-1}
            aria-label={uiText("Clear")}
            className="flex size-6 shrink-0 items-center justify-center rounded-[6px] hover:bg-chrome hover:text-chrome-fg"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              setTyped('');
              search.current?.focus();
            }}
          >
            <X className="size-3.5" aria-hidden="true" />
          </button>
        )}
      </label>
      <div
        ref={list}
        role="group"
        aria-label={TYPE_A_SIZE}
        className="relative -mb-1.5 overflow-y-auto overscroll-contain pb-1.5"
        style={{ height: LIST_HEIGHT }}
        onFocus={() => setInList(true)}
        onBlur={() => setInList(false)}
      >
        {sizes.length === 0 ? <p className="px-2.5 py-1 text-[12px] text-chrome-muted">{nothing}</p> : null}
        {sizes.map((size, index) => {
          const on = size === choice.px;
          return (
            <button
              key={size}
              type="button"
              data-size-choice=""
              aria-pressed={on}
              className={cn(
                'flex h-7 w-full cursor-default select-none items-center gap-2 rounded-[8px] px-2.5 text-left outline-none hover:bg-chrome-hover focus-visible:bg-chrome-hover',
                searching && index === 0 && !inList && 'bg-chrome-hover',
              )}
              onClick={() => choice.onPick(size)}
            >
              <span className="flex size-4 shrink-0 items-center justify-center">{on ? <Check className="size-4 text-chrome-accent" strokeWidth={2.25} /> : null}</span>
              <span className="tabular-nums">{size.toLocaleString('en-US')}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
