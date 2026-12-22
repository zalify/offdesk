/**
 * The left navigation and search. Search runs over tokens, text styles,
 * components, brand-book sections, assets and files; picking a result
 * opens its section and scrolls to it.
 */

import { sectionName } from '../i18n/items.ts';
import { uiFormat, uiText } from '../i18n/locale.ts';
import { Blocks, BookOpen, Circle, Files, Image, Layers, Palette, Ruler, Search, Square, Type, X } from 'lucide-react';
import { useMemo, useRef, useState, type ReactNode } from 'react';
import { findDestinations, passages, type Destination } from '../lib/search.ts';
import { cn, isComposingKey } from '@openartifactsai/ui';
import { useModel, type SystemModel } from '../state/model.ts';
import { anchorId, useView, type Focus, type SectionId } from '../state/view.ts';
import { MOD } from '@openartifactsai/editor-kit';

interface NavItem {
  id: SectionId;
  label: string;
  icon: ReactNode;
  count?: number;
}

/** The sections the system has (plus the ones always shown). */
function navItems(model: SystemModel): NavItem[] {
  const { tokens } = model;
  const items: NavItem[] = [
    { id: 'overview', label: sectionName('overview'), icon: <BookOpen className="size-4" /> },
    { id: 'colors', label: sectionName('colors'), icon: <Palette className="size-4" />, count: tokens.colors.length },
    { id: 'typography', label: sectionName('typography'), icon: <Type className="size-4" />, count: tokens.groups.reduce((n, g) => n + g.styles.length, 0) },
    { id: 'spacing', label: sectionName('spacing'), icon: <Ruler className="size-4" />, count: tokens.spacing.length },
    { id: 'radius', label: sectionName('radius'), icon: <Square className="size-4" />, count: tokens.radius.length },
    { id: 'shadow', label: sectionName('shadow'), icon: <Layers className="size-4" />, count: tokens.shadows.length },
  ];
  for (const family of tokens.extras) items.push({ id: `family:${family.key}`, label: family.title, icon: <Circle className="size-4" />, count: family.tokens.length });
  items.push(
    { id: 'components', label: sectionName('components'), icon: <Blocks className="size-4" />, count: model.components.length },
    { id: 'assets', label: sectionName('assets'), icon: <Image className="size-4" />, count: model.assets.reduce((n, g) => n + g.items.length, 0) },
    { id: 'files', label: sectionName('files'), icon: <Files className="size-4" />, count: model.files.size + model.uploads.size },
  );
  return items;
}

/** Index once per edit. Keystrokes only filter the index. */
function destinations(model: SystemModel, items: NavItem[]): Destination[] {
  const index: Destination[] = [];
  const { tokens } = model;
  for (const { id: section, label } of items) {
    index.push({ section, label, detail: '', anchor: `ds-page-${section}`, focus: null });
    const add = (focus: Focus, terms: (string | number | undefined | null)[] = []): Destination => {
      const entry: Destination = {
        section, label: focus.name, detail: label, anchor: anchorId(focus.kind, focus.name), focus,
        terms: terms.filter((term) => term != null).map(String),
      };
      index.push(entry);
      return entry;
    };
    if (section === 'overview') {
      for (const doc of [model.readme, ...model.sections]) {
        if (!doc) continue;
        const readme = doc === model.readme;
        const groups = passages(model.files.get(doc.path) ?? '', readme ? 'README' : doc.title, readme);
        if (!groups.length && !readme) groups.push({ label: doc.title, lines: [] });
        for (const group of groups) {
          const entry = add({ kind: 'section', name: doc.path }, readme ? [] : [doc.path]);
          Object.assign(entry, group, { detail: doc.path });
        }
      }
    } else if (section === 'colors' || section === 'shadow') {
      const colors = section === 'colors';
      for (const token of colors ? tokens.colors : tokens.shadows) {
        add({ kind: 'token', name: token.name, family: colors ? 'color' : 'shadow' },
          [token.usage, ...Object.values(token.declared), ...Object.values(token.resolved)]);
      }
    } else if (section === 'typography') {
      for (const group of tokens.groups) {
        for (const style of group.styles) {
          const entry = add({ kind: 'style', name: style.name }, [
            group.name, group.family, style.family, style.familyKey, style.fontSize, style.fontWeight,
            style.letterSpacing, style.lineHeight, style.sample, style.usage,
          ]);
          entry.detail = group.name;
        }
      }
    } else if (section === 'components') {
      for (const component of model.components) {
        const entry = add({ kind: 'component', name: component.name }, [component.group]);
        const source = model.files.get(`components/${component.name}/README.md`) ?? '';
        entry.lines = [component.marker?.subtitle ?? '', ...passages(source, '', false).flatMap((group) => group.lines)];
        entry.detail = component.group ?? label;
      }
    } else if (section === 'assets') {
      for (const group of model.assets) {
        add({ kind: 'section', name: `assets/${group.name}` }).label = group.name;
        for (const asset of group.items) {
          const entry = add({ kind: 'asset', name: `${asset.group}/${asset.name}` }, [group.name]);
          entry.label = asset.name;
          entry.detail = group.name;
        }
      }
    } else if (section === 'files') {
      for (const file of new Set([...model.files.keys(), ...model.uploads.keys()])) {
        const entry = add({ kind: 'file', name: file }, [file]);
        entry.label = file.split('/').pop()!;
        entry.detail = file;
      }
    } else {
      const family = section.replace(/^family:/, '');
      const plain = section === 'spacing' || section === 'radius' ? tokens[section] : tokens.extras.find((extra) => extra.key === family)?.tokens;
      for (const token of plain ?? []) add({ kind: 'token', family, name: token.name }, [token.usage, token.value]);
    }
  }
  return index;
}

export function Nav() {
  const model = useModel();
  const section = useView((s) => s.section);
  const query = useView((s) => s.search);
  const { go, setSearch, setFocus, openFile } = useView.getState();
  const items = useMemo(() => navItems(model), [model]);
  const index = useMemo(() => destinations(model, items), [model, items]);
  const { rows, preferred, omitted } = useMemo(() => findDestinations(index, query), [index, query]);

  const [expanded, setExpanded] = useState(false);
  const results = useRef<HTMLDivElement>(null);
  const listId = 'ds-nav-items';
  const close = () => setExpanded(false);

  return (
    <nav aria-label={uiText('Sections')} className="relative z-20 flex shrink-0 flex-col border-b border-line bg-surface md:w-60 md:border-r md:border-b-0">
      <div className="flex items-center">
        <button className="ml-2 rounded border border-line px-2 py-1 text-sm md:hidden" aria-controls={listId} aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>{uiText('Sections')}</button>
        <div className="relative flex-1 p-2">
        <Search className="pointer-events-none absolute left-4 top-1/2 size-3.5 -translate-y-1/2 text-fg-subtle" />
        <input
          data-search
          value={query}
          onChange={(event) => { setSearch(event.target.value); setExpanded(true); }}
          onKeyDown={(event) => {
            if (isComposingKey(event.nativeEvent)) return;
            if (event.key === 'Escape') { setSearch(''); close(); }
            if (rows.length && ['ArrowDown', 'ArrowUp', 'Enter'].includes(event.key)) {
              event.preventDefault();
              const buttons = results.current?.querySelectorAll('button');
              if (event.key === 'Enter') buttons?.[preferred]?.click();
              else buttons?.[event.key === 'ArrowDown' ? 0 : buttons.length - 1]?.focus();
            }
          }}
          placeholder={uiFormat`Search  ${MOD}K`}
          aria-label={uiText('Search the design system')}
          className="h-8 w-full rounded-control border border-line bg-surface-2 pl-7 pr-7 text-[13px] text-fg outline-none placeholder:text-fg-subtle focus:border-accent"
        />
        {query ? (
          <button type="button" aria-label={uiText('Clear search')} onClick={() => setSearch('')} className="absolute right-4 top-1/2 -translate-y-1/2 text-fg-subtle hover:text-fg">
            <X className="size-3.5" />
          </button>
        ) : null}
      </div>
      </div>
      <div id={listId} ref={results}
        onKeyDown={(event) => {
          const buttons = Array.from(results.current?.querySelectorAll('button') ?? []);
          const i = buttons.indexOf(event.target as HTMLButtonElement);
          if (i < 0) return;
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            buttons[(i + (event.key === 'ArrowDown' ? 1 : buttons.length - 1)) % buttons.length]?.focus();
          } else if (event.key === 'Escape') {
            close();
            setSearch('');
            document.querySelector<HTMLInputElement>('[data-search]')?.focus();
          }
        }}
        className={cn('min-h-0 overflow-y-auto bg-surface px-2 pb-3 md:static md:block md:flex-1',
          expanded ? 'absolute inset-x-0 top-full max-h-[60vh] border-b border-line md:max-h-none md:border-0' : 'hidden')}>
        {query.trim() ? (
          rows.length ? (
            <ul className="flex flex-col gap-px">
              {rows.map(({ item: hit, location, excerpt }, i) => (
                <li key={`${hit.section}:${hit.anchor}:${i}`}>
                  {hit.focus && rows[i - 1]?.item.section !== hit.section ? (
                    <div className="px-2 pt-3 pb-1 text-[11px] font-semibold text-fg-muted">
                      {items.find((item) => item.id === hit.section)?.label}
                    </div>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => {
                      if (hit.focus?.kind === 'file') openFile(hit.focus.name);
                      else go(hit.section, hit.anchor, location);
                      setFocus(hit.focus);
                      close();
                    }}
                    className={cn('flex w-full min-w-0 flex-col rounded-md px-2 py-1.5 text-left hover:bg-hover', preferred === i && 'bg-hover')}
                  >
                    <span dir="auto" className="max-w-full truncate text-[13px] text-fg">{hit.label}</span>
                    {excerpt || hit.detail ? (
                      <span dir="auto" className="max-w-full truncate text-[11px] text-fg-subtle">{excerpt ?? hit.detail}</span>
                    ) : null}
                  </button>
                </li>
              ))}
              {omitted > 0 ? <li className="px-2 py-1 text-xs text-fg-muted">{uiFormat`${omitted} more results`}</li> : null}
            </ul>
          ) : (
            <p className="px-2 py-4 text-[12px] text-fg-subtle">{uiFormat`Nothing matches \u201c${query}\u201d.`}</p>
          )
        ) : (
          <ul className="flex flex-col gap-px">
            {items.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  onClick={() => { go(item.id); close(); }}
                  data-system-nav={item.id}
                  aria-current={section === item.id ? 'page' : undefined}
                  className={cn(
                    'flex h-8 w-full items-center gap-2 rounded-md px-2 text-[13px] text-fg-muted hover:bg-hover hover:text-fg',
                    section === item.id && 'bg-hover font-medium text-fg',
                  )}
                >
                  <span className="text-fg-subtle">{item.icon}</span>
                  <span className="flex-1 truncate text-left">{item.label}</span>
                  {item.id === 'files' && item.count ? <span className="text-[11px] tabular-nums text-fg-subtle">{item.count}</span> : null}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </nav>
  );
}
