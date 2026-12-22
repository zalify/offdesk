import { uiText } from '../i18n/labels.ts';
import { useState, useRef, type ReactElement, type KeyboardEvent } from 'react';
import {
  ArrowDown,
  ArrowUp,
  BookOpen,
  Check,
  ChevronDown,
  Copy,
  Ellipsis,
  FilePlus2,
  FolderInput,
  GripVertical,
  Link,
  Pencil,
  Plus,
  Trash2,
} from 'lucide-react';
import { create } from 'zustand';
import { Button, Dialog, Menu, MenuItem, MenuSeparator, MenuSubmenu, Popover, cn, isComposingKey } from '@openartifactsai/ui';
import { filmPages, MAX_CHAPTER_LABEL_CHARS, cleanVersionName, type FilmPage } from '@openartifactsai/motion-core';
import { useExport, isRunning } from '../export/store.ts';
import { useVersions } from './store.ts';
import { moveBlocked } from './actions.ts';
import { addPage, copyPageLink, deletePage, movePage, moveToPage, renamePage, selectVersion } from './page-actions.ts';
import { useViewStill } from './stills.ts';
import * as words from './words.ts';

type Ask = { type: 'new' } | { type: 'rename' | 'delete'; page: FilmPage } | { type: 'send'; version: string };
const prompt = create<Ask | null>()(() => null);
const close = () => prompt.setState(null, true);
const ask = (value: Ask) => setTimeout(() => prompt.setState(value, true));

function labels(pages: FilmPage[]) {
  const used = new Set<string>();
  return pages.map((page, i) => {
    const base = page.name || uiText('Page {0}', i + 1);
    let label = base;
    for (let n = 2; used.has(label); n++) label = base + ' (' + n + ')';
    used.add(label);
    return { ...page, name: label };
  });
}

export function PageDestination({ version }: { version: string }) {
  const pages = labels(filmPages(useVersions((s) => s.versions)));
  return (
    <MenuSubmenu label={uiText('Move to page')} icon={<FolderInput className="size-4" />}>
      {pages.map((page) => (
        <MenuItem
          key={page.id ?? 'first'}
          current={page.versions.includes(version)}
          disabled={page.versions.includes(version) || !!moveBlocked()}
          onSelect={() => moveToPage(version, page.name, page)}
        >
          {page.name}
        </MenuItem>
      ))}
      <MenuSeparator />
      <MenuItem onSelect={() => ask({ type: 'send', version })} disabled={!!moveBlocked()} icon={<Plus className="size-4" />}>
        {uiText('To a new page')}
      </MenuItem>
    </MenuSubmenu>
  );
}
function PageForm({ action }: { action: Ask }) {
  const [name, setName] = useState(action.type === 'rename' ? action.page.name : '');
  const title =
    action.type === 'rename'
      ? uiText('Rename page')
      : action.type === 'delete'
        ? uiText('Delete page \u201c{0}\u201d?', action.page.name)
        : action.type === 'new'
          ? uiText('New page')
          : uiText('Move to a new page');
  const confirm = action.type === 'delete';
  const clean = cleanVersionName(name);
  const save = () => {
    if (confirm) deletePage(action.page);
    else if (!clean) return;
    else if (action.type === 'rename') renamePage(action.page, clean);
    else if (action.type === 'send') moveToPage(action.version, clean);
    else addPage(clean);
    close();
  };
  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v) close();
      }}
      title={title}
      footer={
        <>
          <Button variant="ghost" onClick={close}>
            {words.CANCEL}
          </Button>
          <Button variant={confirm ? 'danger' : 'primary'} disabled={!confirm && !clean} onClick={save}>
            {confirm ? words.DELETE : action.type === 'rename' ? words.SAVE : action.type === 'send' ? uiText('Move') : uiText('Add page')}
          </Button>
        </>
      }
    >
      {confirm ? (
        <p className="text-sm text-muted">
          {action.page.versions.length === 1
            ? uiText('This will also delete its version.')
            : uiText('This will also delete all {0} versions on this page.', action.page.versions.length)}
        </p>
      ) : (
        <input
          autoFocus
          aria-label={uiText('Page name')}
          maxLength={MAX_CHAPTER_LABEL_CHARS}
          value={name}
          onChange={(e) => setName(e.target.value)}
          onFocus={(e) => e.currentTarget.select()}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !isComposingKey(e.nativeEvent)) {
              e.preventDefault();
              save();
            }
          }}
          placeholder={uiText('Page name')}
          className="h-9 w-full rounded-md border border-line bg-surface px-2 text-sm outline-none focus-visible:border-accent"
        />
      )}
    </Dialog>
  );
}
export function PageDialog() {
  const value = prompt();
  return value ? <PageForm action={value} /> : null;
}
function Poster({ page }: { page: FilmPage }) {
  const image = useViewStill({ version: page.open, ratio: null });
  return (
    <span
      aria-hidden="true"
      className="flex h-7 w-10 shrink-0 items-center justify-center overflow-hidden rounded bg-chrome-hover bg-cover bg-center"
      style={image ? { backgroundImage: 'url("' + image + '")' } : {}}
    >
      {image ? null : <BookOpen size={15} />}
    </span>
  );
}

export function Pages({ editable }: { editable: boolean }): ReactElement | null {
  const [open, setOpen] = useState(false);
  const [over, setOver] = useState<number | null>(null);
  const drag = useRef<FilmPage | null>(null);
  const items = useRef(new Map<string | null, HTMLButtonElement>());
  const pages = labels(filmPages(useVersions((s) => s.versions)));
  const version = useVersions((s) => s.view.version);
  const held = useExport(isRunning);
  const active = pages.find((p) => p.versions.includes(version)) ?? pages[0]!;
  const block = moveBlocked();
  const move = (page: FilmPage, at: number) => {
    if (!editable || block || held || at < 0 || at >= pages.length) return;
    movePage(page, at);
    requestAnimationFrame(() => items.current.get(page.id)?.focus());
  };
  const key = (e: KeyboardEvent<HTMLButtonElement>, page: FilmPage, index: number) => {
    const step = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0;
    if (editable && e.key === 'F2') {
      e.preventDefault();
      setOpen(false);
      ask({ type: 'rename', page });
      return;
    }
    if (!step && e.key !== 'Home' && e.key !== 'End') return;
    e.preventDefault();
    if (e.altKey && step) return move(page, index + step);
    const at = e.key === 'Home' ? 0 : e.key === 'End' ? pages.length - 1 : (index + step + pages.length) % pages.length;
    items.current.get(pages[at]!.id)?.focus();
  };
  if (!editable && pages.length < 2) return null;
  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      align="start"
      className="w-[min(318px,calc(100vw-20px))] p-1.5"
      initialFocus={() => items.current.get(active.id) ?? null}
      trigger={
        <button
          type="button"
          data-motion-pages=""
          aria-label={uiText('Pages, {0}', active.name)}
          title={uiText('Pages')}
          className="flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-line px-2 text-xs font-medium hover:bg-chrome-hover aria-expanded:bg-chrome-hover"
        >
          <BookOpen size={15} />
          <span className="hidden max-w-28 truncate sm:inline">
            {pages.length > 1 || active.name !== 'Page 1' ? active.name : uiText('Pages')}
          </span>
          <ChevronDown size={12} />
        </button>
      }
    >
      <div data-page-menu="" role="group" aria-label={uiText('Pages')}>
        <div className="flex h-7 items-center justify-between px-2 text-xs font-medium text-muted">
          <span>{uiText('Pages')}</span>
          <span>{pages.length}</span>
        </div>
        <div className="max-h-[min(56dvh,430px)] overflow-y-auto">
          {pages.map((page, i) => (
            <div
              key={page.id ?? 'first'}
              data-page-row={page.id ?? 'first'}
              className={cn(
                'group flex items-center gap-0.5 rounded-lg px-1 py-1 hover:bg-chrome-hover',
                active.id === page.id && 'bg-chrome-hover',
                over === i && 'ring-accent ring-1 ring-inset',
              )}
              onDragOver={(e) => {
                if (!drag.current) return;
                e.preventDefault();
                setOver(i);
              }}
              onDrop={(e) => {
                if (!drag.current) return;
                e.preventDefault();
                move(drag.current, i);
                setOver(null);
                drag.current = null;
              }}
            >
              {editable ? (
                <span
                  aria-hidden="true"
                  draggable={!block && !held}
                  onDragStart={(e) => {
                    drag.current = page;
                    e.dataTransfer.setData('text/plain', page.name);
                    e.dataTransfer.effectAllowed = 'move';
                  }}
                  onDragEnd={() => {
                    drag.current = null;
                    setOver(null);
                  }}
                  className="cursor-grab py-2 text-muted opacity-50 hover:opacity-100"
                >
                  <GripVertical size={14} />
                </span>
              ) : null}
              <button
                type="button"
                aria-current={active.id === page.id ? 'page' : undefined}
                ref={(el) => {
                  if (el) items.current.set(page.id, el);
                  else items.current.delete(page.id);
                }}
                onKeyDown={(e) => key(e, page, i)}
                disabled={held}
                aria-label={page.name}
                onClick={() => {
                  setOpen(false);
                  if (active.id !== page.id) selectVersion(page.open);
                }}
                className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-1 py-0.5 text-left focus-visible:outline-2 focus-visible:outline-accent"
              >
                <Poster page={page} />
                <span className="min-w-0 flex-1 truncate text-sm">{page.name}</span>
                {page.versions.length > 1 ? <span className="text-xs text-muted">{page.versions.length}</span> : null}
                {active.id === page.id ? <Check size={14} /> : null}
              </button>
              <Menu
                side="right"
                align="start"
                trigger={
                  <button
                    type="button"
                    aria-label={uiText('Page options for {0}', page.name)}
                    className="flex size-7 items-center justify-center rounded-md hover:bg-surface"
                  >
                    <Ellipsis size={16} />
                  </button>
                }
              >
                <MenuItem
                  icon={<Link size={15} />}
                  onSelect={() => {
                    setOpen(false);
                    void copyPageLink(page);
                  }}
                >
                  {uiText('Copy link to page')}
                </MenuItem>
                {editable ? (
                  <>
                    <MenuSeparator />
                    <MenuItem
                      icon={<Pencil size={15} />}
                      disabled={!!block}
                      onSelect={() => {
                        setOpen(false);
                        ask({ type: 'rename', page });
                      }}
                    >
                      {uiText('Rename page')}
                    </MenuItem>
                    <MenuItem
                      icon={<Copy size={15} />}
                      disabled={!!block}
                      onSelect={() => {
                        setOpen(false);
                        addPage(words.copyOf(page.name), page);
                      }}
                    >
                      {uiText('Duplicate page')}
                    </MenuItem>
                    {i > 0 ? (
                      <MenuItem icon={<ArrowUp size={15} />} disabled={!!block} onSelect={() => move(page, i - 1)}>
                        {uiText('Move up')}
                      </MenuItem>
                    ) : null}
                    {i < pages.length - 1 ? (
                      <MenuItem icon={<ArrowDown size={15} />} disabled={!!block} onSelect={() => move(page, i + 1)}>
                        {uiText('Move down')}
                      </MenuItem>
                    ) : null}
                    <MenuSeparator />
                    <MenuItem
                      icon={<Trash2 size={15} />}
                      danger
                      disabled={!page.id || !!block}
                      title={!page.id ? uiText('The opening page always stays in the film.') : (block ?? undefined)}
                      onSelect={() => {
                        setOpen(false);
                        ask({ type: 'delete', page });
                      }}
                    >
                      {uiText('Delete page')}
                    </MenuItem>
                  </>
                ) : null}
              </Menu>
            </div>
          ))}
        </div>
        {editable ? (
          <div className="mt-1 border-t border-line pt-1">
            <button
              type="button"
              className="flex h-9 w-full items-center gap-2 rounded-md px-2 text-sm hover:bg-chrome-hover disabled:opacity-60"
              disabled={held || !!block}
              title={block ?? undefined}
              onClick={() => {
                setOpen(false);
                ask({ type: 'new' });
              }}
            >
              <FilePlus2 size={16} />
              {uiText('New page')}
            </button>
          </div>
        ) : null}
      </div>
    </Popover>
  );
}
