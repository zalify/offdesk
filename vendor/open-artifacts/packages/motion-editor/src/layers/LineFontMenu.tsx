import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactElement } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import { ChromeButton, ChromePopover } from '@openartifactsai/editor-kit/react';
import { cn, isComposingKey } from '@openartifactsai/ui';
import { LINE_FONT_WORDS, lineFontMenu, type LineFontMenuItem } from '@openartifactsai/motion-core';
import { loadBuiltinPreview, loadGooglePreviews, previewFontFamily, useFontPreviews } from '../style/font-previews.ts';
import { NO_FONTS_MATCH, SEARCH_FONTS } from '../style/words.ts';
import type { LineFontControl } from './text-style-model.ts';

const fold = (text: string): string => text.toLowerCase().replace(/\s+/g, ' ').trim();

/** A choice's name in its own typeface, with its hint beside it unless `bare`. */
function ItemName({ item, bare = false }: { item: LineFontMenuItem; bare?: boolean }): ReactElement {
  const loaded = useFontPreviews((state) => state.loaded);
  const family = previewFontFamily(loaded, item);
  return (
    <span className="flex min-w-0 flex-1 items-baseline gap-2">
      <span className="min-w-0 truncate text-left" style={family === undefined ? undefined : { fontFamily: family, fontWeight: 400 }}>
        {item.label}
      </span>
      {bare || item.hint === undefined || item.hint === '' ? null : <span className="ml-auto shrink-0 truncate text-[12px] text-chrome-muted">{item.hint}</span>}
    </span>
  );
}

/** A line's typeface: a button that opens a searchable list, the film's own typefaces first, then every font by name. */
export function LineFontMenu({ font }: { font: LineFontControl }): ReactElement {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const listId = useId();
  const listRef = useRef<HTMLDivElement>(null);
  const items = useMemo(() => lineFontMenu(font.options, font.value), [font.options, font.value]);
  const current = font.value === null ? undefined : items.find((item) => item.value === font.value);
  const placeholder = font.says ?? (font.options[0]?.name || LINE_FONT_WORDS.original);

  const matches = useMemo(() => {
    const wanted = fold(query);
    return wanted === '' ? items : items.filter((item) => fold(item.label).includes(wanted) || fold(item.hint ?? '').includes(wanted));
  }, [items, query]);
  const groups = useMemo(() => {
    const named = [...new Set(matches.map((item) => item.group))];
    return named.map((group) => ({ group, items: matches.filter((item) => item.group === group) }));
  }, [matches]);
  const flat = useMemo(() => groups.flatMap((group) => group.items), [groups]);

  useEffect(() => {
    if (current?.face != null) loadBuiltinPreview(current.face);
    else if (current?.google === true) loadGooglePreviews([current.name]);
  }, [current]);

  useEffect(() => {
    if (!open) return;
    for (const item of flat) if (item.face !== null) loadBuiltinPreview(item.face);
    loadGooglePreviews(flat.filter((item) => item.google).map((item) => item.name));
  }, [open, flat]);

  useEffect(() => {
    if (!open) return;
    setActive(Math.max(0, flat.findIndex((item) => item.value === font.value)));
  }, [open, flat, font.value]);

  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const choose = (item: LineFontMenuItem | undefined): void => {
    if (item === undefined || item.off !== undefined) return;
    setOpen(false);
    setQuery('');
    if (item.value !== font.value) font.set(item.value);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (isComposingKey(event.nativeEvent)) return;
    switch (event.key) {
      case 'ArrowDown':
      case 'ArrowUp': {
        event.preventDefault();
        if (flat.length === 0) return;
        const step = event.key === 'ArrowDown' ? 1 : -1;
        setActive((at) => (at + step + flat.length) % flat.length);
        return;
      }
      case 'Home':
      case 'End':
        if (query !== '') return;
        event.preventDefault();
        setActive(event.key === 'Home' ? 0 : Math.max(0, flat.length - 1));
        return;
      case 'Enter':
        event.preventDefault();
        choose(flat[active]);
        return;
      default:
        return;
    }
  };

  let index = 0;
  return (
    <ChromePopover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setQuery('');
      }}
      side="left"
      align="start"
      label={LINE_FONT_WORDS.label}
      className="flex w-[260px] flex-col gap-1.5 p-1.5"
      trigger={
        <ChromeButton
          aria-label={`${LINE_FONT_WORDS.label}: ${current?.label ?? placeholder}`}
          className="h-7 w-full min-w-0 flex-1 justify-between bg-chrome-field px-2 text-[13px]"
          data-line-font=""
        >
          {current === undefined ? <span className="min-w-0 flex-1 truncate text-left text-chrome-muted">{placeholder}</span> : <ItemName item={current} bare />}
          <ChevronDown aria-hidden="true" className="size-3.5 shrink-0 text-chrome-muted" />
        </ChromeButton>
      }
    >
      <input
        type="search"
        role="combobox"
        aria-expanded="true"
        aria-controls={listId}
        aria-activedescendant={flat.length === 0 ? undefined : `${listId}-${active}`}
        aria-label={SEARCH_FONTS}
        placeholder={SEARCH_FONTS}
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          setActive(0);
        }}
        onKeyDown={onKeyDown}
        className="h-7 w-full min-w-0 rounded-[8px] border border-chrome-line bg-chrome-field px-2 text-[13px] text-chrome-fg outline-none placeholder:text-chrome-muted focus:border-chrome-accent"
      />
      <div ref={listRef} id={listId} role="listbox" aria-label={LINE_FONT_WORDS.label} className="max-h-[320px] overflow-y-auto">
        {flat.length === 0 ? <p className="px-2 py-1.5 text-[13px] text-chrome-muted">{NO_FONTS_MATCH}</p> : null}
        {groups.map(({ group, items: shown }) => (
          <div key={group} role="group" aria-label={group}>
            <div className="px-2 pb-0.5 pt-1.5 text-[11px] font-medium uppercase tracking-wide text-chrome-muted">{group}</div>
            {shown.map((item) => {
              const at = index++;
              const selected = item.value === font.value;
              return (
                <div
                  key={`${group} ${item.value}`}
                  id={`${listId}-${at}`}
                  data-index={at}
                  role="option"
                  aria-selected={selected}
                  aria-disabled={item.off !== undefined}
                  title={item.off}
                  onPointerMove={() => setActive(at)}
                  onClick={() => choose(item)}
                  className={cn(
                    'flex h-7 cursor-default select-none items-center gap-2 rounded-[8px] px-2 text-[13px]',
                    at === active && 'bg-chrome-hover',
                    item.off !== undefined && 'opacity-40',
                  )}
                >
                  <ItemName item={item} />
                  {selected ? <Check aria-hidden="true" className="size-3.5 shrink-0" /> : null}
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </ChromePopover>
  );
}
