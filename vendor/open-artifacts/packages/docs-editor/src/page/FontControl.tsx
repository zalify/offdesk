/** "Font styles" in the More menu at the foot of the page: which part of the doc a font is for, system & web fonts by category, and search. */
import { ChromeMenuItem, ChromeMenuLabel, ChromeMenuSegments, ChromeMenuSeparator, ChromeSubmenu } from '@openartifactsai/editor-kit/react';
import type { DocFont } from '@openartifactsai/docs-core';
import { Search, Type } from 'lucide-react';
import { Fragment, type KeyboardEvent, type ReactNode, useState } from 'react';
import { type DocDisplay, useDisplay, useDocs } from '../app/store.ts';
import { writeDisplay } from './display.ts';
import {
  CATEGORY_LABELS,
  CATEGORY_SEARCH_PLACEHOLDER,
  type FontChoice,
  WEB_FONT_CATEGORIES,
  type WebFontCategory,
  fontLists,
  fontName,
  isSearchable,
  matchFonts,
  webFontChoices,
} from './font-lists.ts';
import { ensureWebFontLoaded } from './web-fonts.ts';

type FontKey = 'headingFont' | 'textFont';
type FontTab = 'all' | 'headings' | 'body';
type CategoryTab = 'all' | WebFontCategory;

/** Which fonts a tab sets: All sets both, so headings and body match. */
const TABS: ReadonlyArray<{ tab: FontTab; label: string; keys: readonly FontKey[] }> = [
  { tab: 'all', label: 'All', keys: ['headingFont', 'textFont'] },
  { tab: 'headings', label: 'Headings', keys: ['headingFont'] },
  { tab: 'body', label: 'Body', keys: ['textFont'] },
];

const KIND_CLASS: Partial<Record<string, string>> = {
  sans: 'font-[family-name:var(--doc-sans)]',
  serif: 'font-[family-name:var(--doc-serif)]',
  mono: 'font-[family-name:var(--doc-mono)]',
};

function FontLabel({ font }: { font: FontChoice }): ReactNode {
  return font.stack ? (
    <span className="leading-none" style={{ fontFamily: font.stack, fontSizeAdjust: 'cap-height 0.7' }}>
      {font.name}
    </span>
  ) : (
    <span className={KIND_CLASS[font.font]}>{font.name}</span>
  );
}

/** The fonts the row says it has: one name, or the headings' and the body's when they differ. */
export function fontSummary(display: Pick<DocDisplay, FontKey>): string {
  return display.headingFont === display.textFont ? fontName(display.textFont) : `${fontName(display.headingFont)}, ${fontName(display.textFont)}`;
}

/** "Font styles" in the More menu at the foot of the page: a font for all the text, for headings or for body text. */
export function FontStylesSubmenu(): ReactNode {
  const writable = useDocs(state => state.writable);
  const display = useDisplay();
  const [tab, setTab] = useState<FontTab>('all');
  // What the list offers, fixed while the menu is open so picking a font doesn't move the rows.
  const [listed] = useState<Pick<DocDisplay, FontKey>>(() => ({ headingFont: display.headingFont, textFont: display.textFont }));
  if (!writable) return null;
  const { keys, label } = TABS.find(each => each.tab === tab)!;
  const mixed = keys.some(key => display[key] !== display[keys[0]!]);
  const hint = (font: DocFont) => (!mixed ? undefined : font === display.headingFont ? 'Headings' : font === display.textFont ? 'Body' : undefined);
  const lists = mergeLists(fontLists(listed.textFont), fontLists(listed.headingFont));
  return (
    <FontSubmenu
      label="Font styles"
      says={fontSummary(display)}
      listName={label}
      header={<ChromeMenuSegments label="Font for" value={tab} options={TABS.map(each => ({ value: each.tab, label: each.label }))} onChange={setTab} />}
      lists={lists}
      chosen={mixed ? null : display[keys[0]!]}
      hint={hint}
      onPick={font => {
        ensureWebFontLoaded(font);
        for (const key of keys) void writeDisplay(key, font);
      }}
      testid="doc-font-row"
    />
  );
}

/** One list from two, keeping the first's order and adding what only the second has (Mono, when one of them uses it). */
function mergeLists(first: FontChoice[][], second: FontChoice[][]): FontChoice[][] {
  const seen = new Set(first.flat().map(each => each.font));
  return first.map((list, index) => [...list, ...(second[index] ?? []).filter(each => !seen.has(each.font))]);
}

interface FontSubmenuProps {
  label: string;
  /** The fonts in use, shown at the end of the row. */
  says: string;
  /** What the list is for, read out with it. */
  listName: string;
  /** Rows above the search and the list. */
  header?: ReactNode;
  lists: FontChoice[][];
  /** The checked font; null when the fonts it would set differ. */
  chosen: DocFont | null;
  /** A note beside a font, saying where it is used. */
  hint?(font: DocFont): string | undefined;
  onPick(font: DocFont): void;
  testid: string;
}

function FontSubmenu({ label, says, listName, header, lists, chosen, hint, onPick, testid }: FontSubmenuProps): ReactNode {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<CategoryTab>('all');
  const webChoices = webFontChoices(category);
  const combinedLists = category === 'all' ? [...lists, webChoices] : [webChoices];
  const searchable = isSearchable(combinedLists);
  const item = (font: FontChoice) => (
    <ChromeMenuItem
      key={font.font}
      checked={font.font === chosen}
      closeOnClick={false}
      onHighlight={on => {
        if (on) ensureWebFontLoaded(font.font);
      }}
      onSelect={() => onPick(font.font)}
    >
      <span className="flex min-w-0 flex-1 items-center gap-3">
        <span className="min-w-0 flex-1 truncate">
          <FontLabel font={font} />
        </span>
        {hint?.(font.font) ? <span className="shrink-0 text-[12px] text-chrome-muted">{hint(font.font)}</span> : null}
      </span>
    </ChromeMenuItem>
  );
  const matched = query.trim() ? matchFonts(combinedLists, query) : null;
  const placeholder = CATEGORY_SEARCH_PLACEHOLDER[category];
  return (
    <ChromeSubmenu
      icon={<Type className="size-4" strokeWidth={1.75} />}
      label={
        <span className="flex min-w-0 items-center gap-3" data-testid={testid}>
          <span className="flex-1">{label}</span>
          <span className="max-w-30 truncate text-[12px] text-chrome-muted">{says}</span>
        </span>
      }
      className="max-h-[min(460px,var(--available-height))] min-w-[260px] overflow-y-auto"
    >
      {header}
      <div className="mb-1 flex flex-wrap gap-1 px-1" role="tablist" aria-label="Font categories">
        {(['all', ...WEB_FONT_CATEGORIES] as const).map(cat => (
          <button
            key={cat}
            type="button"
            role="tab"
            aria-selected={category === cat}
            onClick={() => setCategory(cat)}
            className={`rounded-md px-2 py-0.5 text-[11px] font-medium transition-colors ${category === cat ? 'bg-chrome-pressed text-chrome-pressed-fg' : 'text-chrome-muted hover:bg-chrome-hover hover:text-chrome-fg'}`}
          >
            {cat === 'all' ? 'All' : CATEGORY_LABELS[cat]}
          </button>
        ))}
      </div>
      {searchable ? <FontSearch query={query} onQuery={setQuery} placeholder={placeholder} /> : null}
      {matched ? (
        matched.length ? (
          <div role="group">{matched.map(item)}</div>
        ) : (
          <div role="status">
            <ChromeMenuLabel>No fonts match</ChromeMenuLabel>
          </div>
        )
      ) : (
        <div role="group" aria-label={listName}>
          {combinedLists
            .filter(list => list.length > 0)
            .map((list, index) => (
              <Fragment key={list[0]!.font}>
                {index > 0 ? <ChromeMenuSeparator /> : null}
                {category === 'all' && index === lists.length ? <ChromeMenuLabel>Web fonts</ChromeMenuLabel> : null}
                {list.map(item)}
              </Fragment>
            ))}
        </div>
      )}
    </ChromeSubmenu>
  );
}

/** Typing filters the list; the arrow keys, Tab and Escape still move through and close the menu. */
function FontSearch({ query, onQuery, placeholder }: { query: string; onQuery(query: string): void; placeholder: string }): ReactNode {
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (['ArrowDown', 'ArrowUp', 'Escape', 'Tab'].includes(event.key)) return;
    event.stopPropagation();
  };
  return (
    <div className="mb-1 flex h-8 items-center gap-2 rounded-[8px] bg-chrome-hover px-2.5">
      <Search className="size-4 shrink-0 text-chrome-muted" strokeWidth={1.75} aria-hidden />
      <input
        type="text"
        value={query}
        placeholder={placeholder}
        aria-label={placeholder}
        className="min-w-0 flex-1 bg-transparent text-[14px] text-chrome-fg outline-none placeholder:text-chrome-muted"
        onChange={event => onQuery(event.target.value)}
        onKeyDown={onKeyDown}
      />
    </div>
  );
}
