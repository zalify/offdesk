/**
 * The pages bar at the top left: a button naming the open page (with the
 * page count), and the list of pages it opens. Editors add, rename, move and
 * delete pages from the list; viewers only switch, and see the bar only on a
 * board with more than one page.
 *
 * On a wide screen with a mouse, a board whose pages nest keeps the list
 * open beside the board (until the viewer closes it, which is remembered),
 * and the board's view leaves room for it. Elsewhere the list pops over the
 * board and closes once a page is picked.
 */

import { uiText } from '../i18n/locale.ts';
import { ConfirmDialog, cn, useRenameField } from '@openartifactsai/ui';
import { MAX_PAGES, cleanPageName, dropPlace, pageAncestors, type ListedPage, type PageId, type PagePlace } from '@openartifactsai/whiteboard-core';
import { ChevronDown, ChevronRight, Ellipsis, FileText, Plus } from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { useCollabPeers } from '../collab/peers.ts';
import { avatarInk, initialsOf } from '../lib/avatar.ts';
import { changedElsewhereName, changedName } from '../lib/changed-pages.ts';
import { faceTip, onThisPage, PAGE_FACES_SHOWN, pagePeople, type PagePeople } from '../lib/page-people.ts';
import { modKey } from '../lib/tools.ts';
import { canEditBoard } from '../services/actions.ts';
import { announce } from '../services/announce.ts';
import { copyPageLink } from '../services/link-card.ts';
import { addPageCard } from '../services/page-links.ts';
import {
  PAGE_MESSAGES,
  addPage,
  deletePage,
  duplicatePage,
  listedPages,
  movePageTo,
  openPage,
  pageItemCount,
  pageMoves,
  pageStays,
  renamePage,
} from '../services/pages.ts';
import { useChangedPages } from '../services/changed-pages.ts';
import { useBoard } from '../state/board.ts';
import { useCamera } from '../state/camera.ts';
import { usePreferences } from '../state/preferences.ts';
import { usePresence } from '../state/presence.ts';
import { Card, ChromeButton, ChromeMenu, ChromeMenuItem, ChromeMenuSeparator, ChromeSubmenu, Tip } from './chrome.tsx';
import { useMediaQuery } from './hooks.ts';

/** Where the list can stay open beside the board. */
const DOCKS_QUERY = '(min-width: 901px) and (pointer: fine)';
/** The list's width, and the room the board leaves for it while it stays open (its margins included). */
const LIST_WIDTH = 260;
const LIST_ROOM = LIST_WIDTH + 24;
/** How far a press moves before it drags a page. */
const DRAG_SLOP = 5;
/** The top and bottom share of a row that drops before or after it; the middle drops into it. */
const DROP_EDGE = 0.27;
/** Deepest indent the list draws. */
const MAX_INDENT = 6;

/** The row button of a page in the open list. */
function rowButton(list: HTMLElement | null, page: PageId): HTMLElement | null {
  return list?.querySelector<HTMLElement>(`[data-wb-page-row="${CSS.escape(page)}"] [data-wb-page-name]`) ?? null;
}

/** Where a dragged page would go: before, into or after a row, or onto the board as a card. */
type DropTarget = { id: PageId; zone: 'before' | 'into' | 'after' } | 'board';

interface PageDrag {
  id: PageId;
  x: number;
  y: number;
  over?: DropTarget;
}

/** The pages bar and its list. */
export function PagesBar() {
  const readOnly = !canEditBoard();
  const content = useBoard((state) => state.whole.content);
  const open = useBoard((state) => state.page);
  const pages = listedPages(content);
  const docks = useMediaQuery(DOCKS_QUERY);
  const nested = pages.some((page) => page.under !== undefined);
  const stays = docks && nested;
  const keptOpen = usePreferences((state) => state.pagesOpen) ?? true;
  const [popped, setPopped] = useState(false);
  const [renaming, setRenaming] = useState<PageId | null>(null);
  const [asking, setAsking] = useState<{ id: PageId; name: string; items: number; subpages: boolean } | null>(null);
  const [folded, setFolded] = useState<ReadonlySet<PageId>>(new Set());
  const [drag, setDrag] = useState<PageDrag | null>(null);
  const peers = useCollabPeers((state) => state.peers);
  const onPages = useMemo(() => pagePeople(peers.values()), [peers]);
  const following = usePresence((state) => state.following);
  const leading = usePresence((state) => state.leading);
  const changed = useChangedPages((state) => state.pages);
  const dragged = useRef(false);
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const current = pages.find((page) => page.id === open) ?? pages[0];
  const barShown = current !== undefined && !(readOnly && pages.length < 2);
  const shown = barShown && (popped || (stays && keptOpen));
  const pops = shown && !stays;

  useEffect(() => {
    if (renaming !== null && !pages.some((page) => page.id === renaming)) setRenaming(null);
  }, [pages, renaming]);

  // The open page is never hidden in a folded page.
  const openPath = pageAncestors(pages, open).map((page) => page.id).join(' ');
  useEffect(() => {
    const above = openPath.split(' ');
    setFolded((before) => (above.some((id) => before.has(id)) ? new Set([...before].filter((id) => !above.includes(id))) : before));
  }, [openPath]);

  // While the list stays open beside the board, the board's view leaves room for it.
  const room = shown && !pops ? LIST_ROOM : 0;
  useLayoutEffect(() => {
    const camera = useCamera.getState();
    const left = Math.max(16, room);
    if (camera.insets.left !== left) camera.setInsets({ ...camera.insets, left });
  }, [room]);
  useEffect(
    () => () => {
      const camera = useCamera.getState();
      if (camera.insets.left !== 16) camera.setInsets({ ...camera.insets, left: 16 });
    },
    [],
  );

  // A list that pops over the board closes on a press or focus outside it, and on Escape anywhere.
  useEffect(() => {
    if (!pops) return;
    const outside = (event: Event): void => {
      const target = event.target as Node | null;
      if (target instanceof Element && target.closest('[role="menu"], [role="dialog"], [role="alertdialog"]')) return;
      if (list.current?.contains(target) || button.current?.contains(target)) return;
      setPopped(false);
      setRenaming(null);
    };
    const escape = (event: globalThis.KeyboardEvent): void => {
      if (event.key !== 'Escape' || list.current?.contains(event.target as Node | null)) return;
      if (document.querySelector('[role="menu"], [role="dialog"], [role="alertdialog"]')) return;
      event.preventDefault();
      event.stopPropagation();
      setPopped(false);
      setRenaming(null);
    };
    const stop = new AbortController();
    for (const type of ['pointerdown', 'focusin']) window.addEventListener(type, outside, { capture: true, signal: stop.signal });
    window.addEventListener('keydown', escape, { capture: true, signal: stop.signal });
    return () => stop.abort();
  }, [pops]);

  if (!barShown) return null;
  const full = pages.length >= MAX_PAGES;
  const visible = pages.filter((page) => !pageAncestors(pages, page.id).some((above) => folded.has(above.id)));

  const setShown = (next: boolean): void => {
    if (stays) {
      usePreferences.getState().setPagesOpen(next);
      setPopped(false);
    } else setPopped(next);
    if (!next) setRenaming(null);
  };
  const focusButton = (): void => button.current?.focus({ preventScroll: true });
  const close = (): void => {
    setShown(false);
    focusButton();
  };
  /** Runs a pick from the list: a list that pops over the board closes first. */
  const picked = (run: () => void) => (): void => {
    if (pops) {
      setPopped(false);
      setRenaming(null);
      focusButton();
    }
    run();
  };
  const focusRow = (page: PageId): void => void requestAnimationFrame(() => (rowButton(list.current, page) ?? button.current)?.focus({ preventScroll: true }));
  const fold = (page: PageId, shut: boolean): void => {
    if (folded.has(page) === shut || !pages.some((each) => each.under === page)) return;
    setFolded((before) => {
      const next = new Set(before);
      if (shut) next.add(page);
      else next.delete(page);
      return next;
    });
    announce(PAGE_MESSAGES.folded(shut));
  };
  const unfold = (page: PageId | undefined): void => {
    if (page === undefined || !folded.has(page)) return;
    setFolded((before) => new Set([...before].filter((id) => id !== page)));
  };
  const add = (under?: PageId): void => {
    const page = addPage(under);
    if (page === undefined) return;
    unfold(under);
    setRenaming(page);
  };
  const move = (page: ListedPage, place: PagePlace, says?: string): void => {
    if (!movePageTo(page.id, place, says)) return;
    unfold(place.under);
    focusRow(page.id);
  };
  const ask = (page: ListedPage, at = 0): void => {
    const items = pageItemCount(page.id);
    if (items > at) setAsking({ id: page.id, name: page.name, items, subpages: pages.some((each) => each.under === page.id) });
    else if (deletePage(page.id)) focusRow(useBoard.getState().page);
  };
  const drop = (id: PageId, over: DropTarget | undefined, at: { x: number; y: number }): void => {
    const page = pages.find((each) => each.id === id);
    if (page === undefined || over === undefined) return;
    if (over === 'board') {
      if (id !== open) addPageCard(id, at);
      return;
    }
    move(page, dropPlace(pages, over.id, over.zone, folded));
  };

  /** Starts dragging a page from its row once the press moves far enough. */
  const startDrag = (id: PageId, event: ReactPointerEvent<HTMLButtonElement>): void => {
    if (event.button !== 0 || event.pointerType === 'touch') return;
    const origin = { x: event.clientX, y: event.clientY };
    const listBox = list.current?.getBoundingClientRect();
    let moving = false;
    let latest: PageDrag | null = null;
    const stop = new AbortController();
    const targetAt = (x: number, y: number): DropTarget | undefined => {
      const hit = document.elementFromPoint(x, y);
      const row = hit?.closest<HTMLElement>('[data-wb-page-row]');
      const rowId = row?.dataset.wbPageRow;
      if (row && rowId !== undefined) {
        if (rowId === id || pageAncestors(pages, rowId).some((page) => page.id === id)) return undefined;
        const box = row.getBoundingClientRect();
        const share = (y - box.top) / box.height;
        return { id: rowId, zone: share < DROP_EDGE ? 'before' : share > 1 - DROP_EDGE ? 'after' : 'into' };
      }
      const nearList = listBox !== undefined && x > listBox.left - 16 && x < listBox.right + 16 && y > listBox.top - 16 && y < listBox.bottom + 16;
      return hit?.closest('.wb-surface') && !hit.closest('[data-wb-chrome]') && !nearList ? 'board' : undefined;
    };
    const finish = (): void => {
      stop.abort();
      setDrag(null);
    };
    window.addEventListener(
      'pointermove',
      (move) => {
        if (!moving && Math.hypot(move.clientX - origin.x, move.clientY - origin.y) < DRAG_SLOP) return;
        moving = true;
        dragged.current = true;
        const over = targetAt(move.clientX, move.clientY);
        latest = { id, x: move.clientX, y: move.clientY, ...(over === undefined ? {} : { over }) };
        setDrag(latest);
      },
      { capture: true, signal: stop.signal },
    );
    window.addEventListener(
      'pointerup',
      (up) => {
        finish();
        if (moving && latest !== null) {
          up.stopPropagation();
          drop(id, latest.over, { x: up.clientX, y: up.clientY });
        }
      },
      { capture: true, signal: stop.signal },
    );
    window.addEventListener('pointercancel', finish, { capture: true, signal: stop.signal });
    window.addEventListener(
      'keydown',
      (key) => {
        if (key.key !== 'Escape' || !moving) return;
        key.preventDefault();
        key.stopPropagation();
        dragged.current = true;
        finish();
      },
      { capture: true, signal: stop.signal },
    );
  };

  const onListKey = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.target instanceof HTMLInputElement) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      if (pops) close();
      else focusButton();
      return;
    }
    const target = event.target as HTMLElement;
    const row = target.closest<HTMLElement>('[data-wb-page-row]')?.dataset.wbPageRow;
    if (row !== undefined && (event.key === 'ArrowLeft' || event.key === 'ArrowRight') && target.matches('[data-wb-page-name]')) {
      event.preventDefault();
      event.stopPropagation();
      const rtl = getComputedStyle(event.currentTarget).direction === 'rtl';
      fold(row, (event.key === 'ArrowLeft') !== rtl);
      return;
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const rows = [...(list.current?.querySelectorAll<HTMLElement>('[data-wb-page-name]') ?? [])];
    const at = rows.indexOf(document.activeElement as HTMLElement);
    if (at < 0) return;
    event.preventDefault();
    rows[(at + (event.key === 'ArrowDown' ? 1 : rows.length - 1)) % rows.length]?.focus();
  };

  const draggedPage = drag === null ? undefined : pages.find((page) => page.id === drag.id);
  return (
    <>
      <Card data-wb-bar="pages" role="toolbar" aria-label={PAGE_MESSAGES.list} className="wb-pages h-9 px-1">
        <Tip label={readOnly ? PAGE_MESSAGES.tipView : PAGE_MESSAGES.tipEdit} disabled={shown}>
          <ChromeButton
            ref={button}
            data-wb-pages-button=""
            aria-expanded={shown}
            aria-keyshortcuts={shown ? 'ArrowDown' : undefined}
            aria-description={shown ? (pops ? uiText('Press Down Arrow to move into the list.') : uiText('The list of pages is open beside the board. Press Down Arrow to move into the list.')) : undefined}
            aria-label={changed.size > 0 ? changedElsewhereName(PAGE_MESSAGES.button(current.name, pages.length)) : PAGE_MESSAGES.button(current.name, pages.length)}
            className="relative min-w-0 gap-1.5 pl-2 pr-1.5"
            onClick={(event) => {
              if (shown) return setShown(false);
              setShown(true);
              // Opened from the keyboard: start on the open page's row.
              if (event.detail === 0) focusRow(open);
            }}
            onKeyDown={(event) => {
              if (event.key !== 'ArrowDown' || !shown || event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return;
              event.preventDefault();
              event.stopPropagation();
              rowButton(list.current, open)?.focus();
            }}
          >
            {pages.length > 1 ? (
              <span data-page-count="" className="min-w-4 rounded-full bg-chrome-hover px-1 text-center text-[11px] leading-4 tabular-nums text-chrome-muted">
                {pages.length}
              </span>
            ) : null}
            <bdi className="max-w-[clamp(6rem,100cqw-20rem,14rem)] truncate">{current.name}</bdi>
            {changed.size > 0 ? <ChangedDot className="absolute end-0.5 top-0.5" /> : null}
            <ChevronDown className="!size-3 text-chrome-muted" strokeWidth={2} aria-hidden="true" />
          </ChromeButton>
        </Tip>
      </Card>
      {shown ? (
        <Card
          ref={list}
          role="navigation"
          aria-label={PAGE_MESSAGES.list}
          data-wb-pages-list=""
          data-wb-pages-docked={pops ? undefined : ''}
          data-ui-keyboard-lift=""
          data-wb-dragging={drag === null ? undefined : ''}
          className="wb-pages-panel flex flex-col items-stretch gap-0.5 p-1.5"
          style={{ width: `min(${LIST_WIDTH}px, calc(100% - 24px))` }}
          onKeyDown={onListKey}
        >
          <div role="list" className="flex max-h-[min(60vh,420px)] flex-col gap-0.5 overflow-y-auto">
            {visible.map((page) => {
              const parent = page.under === undefined ? undefined : pages.find((each) => each.id === page.under);
              return (
                <PageRow
                  key={page.id}
                  page={page}
                  pages={pages}
                  parentName={parent?.name}
                  open={page.id === open}
                  readOnly={readOnly}
                  full={full}
                  nested={nested}
                  hasSubpages={pages.some((each) => each.under === page.id)}
                  folded={folded.has(page.id)}
                  changed={changed.has(page.id) || (folded.has(page.id) && pages.some((each) => changed.has(each.id) && pageAncestors(pages, each.id).some((above) => above.id === page.id)))}
                  people={onPages.get(page.id)}
                  following={following}
                  onFollow={
                    leading
                      ? undefined
                      : (peer) => {
                          usePresence.getState().follow(peer);
                          if (pops) {
                            setPopped(false);
                            setRenaming(null);
                          }
                        }
                  }
                  renaming={renaming === page.id}
                  held={drag !== null && drag.id === page.id}
                  drop={drag?.over !== undefined && drag.over !== 'board' && drag.over.id === page.id ? drag.over.zone : undefined}
                  onOpen={picked(() => {
                    if (dragged.current) return;
                    openPage(page.id);
                  })}
                  onPress={(event) => {
                    dragged.current = false;
                    if (!readOnly) startDrag(page.id, event);
                  }}
                  onFold={() => fold(page.id, !folded.has(page.id))}
                  onRename={() => setRenaming(page.id)}
                  onRenamed={(name) => {
                    if (name !== undefined && renamePage(page.id, name)) announce(PAGE_MESSAGES.shown(cleanPageName(name)));
                    setRenaming(null);
                    focusRow(page.id);
                  }}
                  onAddUnder={() => add(page.id)}
                  onDuplicate={picked(() => void duplicatePage(page.id))}
                  onCopyLink={picked(() => void copyPageLink(page.id))}
                  onCard={picked(() => addPageCard(page.id))}
                  onMove={(place, says) => move(page, place, says)}
                  onDelete={() => ask(page)}
                />
              );
            })}
          </div>
          {readOnly ? null : <div aria-hidden="true" className="mx-2 my-1 h-px bg-chrome-line" />}
          {readOnly ? null : (
            <button
              type="button"
              data-wb-page-add=""
              aria-disabled={full || undefined}
              title={full ? PAGE_MESSAGES.full : undefined}
              className="flex h-8 items-center gap-2 rounded-lg px-2 text-left text-[13px] font-medium text-chrome-fg outline-none hover:bg-chrome-hover focus-visible:ring-2 focus-visible:ring-accent aria-disabled:opacity-50"
              onClick={() => add()}
            >
              {PAGE_MESSAGES.add}
            </button>
          )}
        </Card>
      ) : null}
      {drag !== null && draggedPage !== undefined ? (
        <div
          aria-hidden="true"
          data-wb-page-ghost=""
          className="pointer-events-none fixed z-[60] flex max-w-[220px] translate-x-2.5 translate-y-2 items-center gap-1.5 whitespace-nowrap rounded-lg border border-chrome-border bg-chrome-bg py-1 pl-2 pr-2.5 text-[13px] text-chrome-fg shadow-md"
          style={{ left: drag.x, top: drag.y }}
        >
          <FileText className="size-3.5 shrink-0" aria-hidden="true" />
          <bdi className="truncate">{draggedPage.name}</bdi>
        </div>
      ) : null}
      <ConfirmDialog
        open={asking !== null}
        onOpenChange={(next) => {
          if (!next) setAsking(null);
        }}
        title={asking ? PAGE_MESSAGES.removeTitle(asking.name) : ''}
        description={asking ? PAGE_MESSAGES.removeMessage(asking.items, `${modKey()}Z`, asking.subpages) : ''}
        confirmLabel={PAGE_MESSAGES.confirmRemove}
        cancelLabel={uiText("Cancel")}
        danger
        guardEarlyPress
        onConfirm={() => {
          const was = asking;
          setAsking(null);
          if (was === null) return;
          const page = pages.find((each) => each.id === was.id);
          // Someone added to the page while the question was open: ask again with the new count.
          if (page !== undefined && pageItemCount(was.id) > was.items) return ask(page, was.items);
          if (deletePage(was.id)) focusRow(useBoard.getState().page);
        }}
      />
    </>
  );
}

interface PageRowProps {
  page: ListedPage;
  pages: readonly ListedPage[];
  parentName: string | undefined;
  open: boolean;
  readOnly: boolean;
  full: boolean;
  /** Some page of the board sits under another: rows leave room for the fold button. */
  nested: boolean;
  hasSubpages: boolean;
  folded: boolean;
  /** The page (or, folded, a page under it) changed while another was open. */
  changed: boolean;
  /** The people on the page. */
  people: PagePeople | undefined;
  /** The peer this page follows. */
  following: string | null;
  /** Follows a peer (`null`: stops); left out while this page asks everyone to follow it. */
  onFollow: ((peer: string | null) => void) | undefined;
  renaming: boolean;
  /** Being dragged. */
  held: boolean;
  /** Where a dragged page would drop on this row. */
  drop: 'before' | 'into' | 'after' | undefined;
  onOpen(): void;
  onPress(event: ReactPointerEvent<HTMLButtonElement>): void;
  onFold(): void;
  onRename(): void;
  /** The new name, or `undefined` when renaming was cancelled. */
  onRenamed(name: string | undefined): void;
  onAddUnder(): void;
  onDuplicate(): void;
  onCopyLink(): void;
  onCard(): void;
  onMove(place: PagePlace, says?: string): void;
  onDelete(): void;
}

/** One page in the list: its name (open it), and its actions. */
function PageRow(props: PageRowProps) {
  const { page, pages, parentName, open, readOnly, full, nested, hasSubpages, folded, changed, people, following, renaming, held, drop } = props;
  const [menuOpen, setMenuOpen] = useState(false);
  /** What had the focus when the menu opened from the keyboard: it gets it back. */
  const focusedBefore = useRef<HTMLElement | null>(null);
  const openMenu = (from: HTMLElement | null): void => {
    focusedBefore.current = from;
    setMenuOpen(true);
  };
  const onContextMenu = (event: ReactMouseEvent<HTMLDivElement>): void => {
    if (event.shiftKey || renaming || event.target instanceof HTMLInputElement) return;
    event.preventDefault();
    openMenu(null);
  };
  const onRowKey = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (renaming || event.target instanceof HTMLInputElement) return;
    if (event.key !== 'ContextMenu' && !(event.key === 'F10' && event.shiftKey)) return;
    event.preventDefault();
    event.stopPropagation();
    openMenu(document.activeElement instanceof HTMLElement ? document.activeElement : null);
  };
  const facesId = `wb-page-faces-${page.id}`;
  const described = [parentName === undefined ? undefined : `wb-page-under-${page.id}`, people === undefined ? undefined : facesId].filter((id) => id !== undefined).join(' ');
  const siblings = pages.filter((each) => each.under === page.under);
  const moves = pageMoves(page.id, pages);
  const stays = readOnly ? undefined : pageStays(page.id);
  const depth = Math.min(page.depth, MAX_INDENT);
  const underId = `wb-page-under-${page.id}`;
  const showMenu = !renaming;
  const anyMove = moves.up !== undefined || moves.down !== undefined || moves.into !== undefined || moves.out !== undefined;
  return (
    <div
      role="listitem"
      aria-level={page.depth + 1}
      aria-posinset={siblings.indexOf(page) + 1}
      aria-setsize={siblings.length}
      data-wb-page-row={page.id}
      data-on={open ? '' : undefined}
      data-held={held ? '' : undefined}
      data-drop={drop}
      onContextMenu={onContextMenu}
      onKeyDown={onRowKey}
      className={cn(
        'wb-prow group relative flex items-center gap-0.5 rounded-lg',
        open ? 'bg-chrome-hover text-chrome-fg' : 'text-chrome-muted hover:bg-chrome-hover hover:text-chrome-fg',
        held && 'opacity-45',
        drop === 'into' && 'ring-2 ring-inset ring-chrome-accent',
      )}
      style={{ paddingInlineStart: depth * 14 }}
    >
      {drop === 'before' || drop === 'after' ? (
        <span aria-hidden="true" className={cn('absolute end-1 h-0.5 rounded-full bg-chrome-accent', drop === 'before' ? '-top-px' : '-bottom-px')} style={{ insetInlineStart: 24 + depth * 14 }} />
      ) : null}
      {hasSubpages ? (
        <button
          type="button"
          tabIndex={-1}
          data-wb-page-fold=""
          aria-label={PAGE_MESSAGES.fold(page.name, !folded)}
          className="grid h-[26px] w-[22px] shrink-0 place-items-center rounded-md text-chrome-muted hover:bg-chrome-hover"
          onMouseDown={(event) => event.preventDefault()}
          onClick={props.onFold}
        >
          {folded ? <ChevronRight className="size-3" aria-hidden="true" /> : <ChevronDown className="size-3" aria-hidden="true" />}
        </button>
      ) : nested ? (
        <span aria-hidden="true" className="w-[22px] shrink-0" />
      ) : null}
      {renaming ? (
        <RenameField name={page.name} onDone={props.onRenamed} />
      ) : (
        <>
          <button
            type="button"
            data-wb-page-name=""
            title={page.name}
            aria-current={open ? 'page' : undefined}
            aria-expanded={hasSubpages ? !folded : undefined}
            aria-keyshortcuts={hasSubpages ? 'ArrowLeft ArrowRight' : undefined}
            aria-label={changed ? changedName(page.name) : undefined}
            aria-describedby={described === '' ? undefined : described}
            className="flex h-8 min-w-0 flex-1 items-center gap-1.5 rounded-md px-2 text-left text-[13px] outline-none focus-visible:ring-2 focus-visible:ring-accent"
            onPointerDown={props.onPress}
            onClick={props.onOpen}
            onDoubleClick={readOnly ? undefined : props.onRename}
          >
            <bdi className="truncate">{page.name}</bdi>
            {changed ? <ChangedDot /> : null}
            {people === undefined ? null : <PageFaces id={facesId} people={people} following={following} onFollow={props.onFollow} />}
          </button>
          {parentName === undefined ? null : (
            <span id={underId} hidden>
              {PAGE_MESSAGES.under(parentName)}
            </span>
          )}
          {readOnly ? null : (
            <Tip label={full ? PAGE_MESSAGES.full : PAGE_MESSAGES.addUnder}>
              <ChromeButton
                tabIndex={-1}
                data-wb-page-add-under=""
                aria-label={PAGE_MESSAGES.addUnderNamed(page.name)}
                aria-disabled={full || undefined}
                className="wb-prow-act size-7 shrink-0 justify-center p-0"
                onClick={() => {
                  if (!full) props.onAddUnder();
                }}
              >
                <Plus aria-hidden="true" />
              </ChromeButton>
            </Tip>
          )}
        </>
      )}
      {showMenu ? (
        <ChromeMenu
          align="start"
          side="right"
          open={menuOpen}
          onOpenChange={(next) => {
            setMenuOpen(next);
            if (next) focusedBefore.current = null;
          }}
          finalFocus={() => focusedBefore.current ?? true}
          tip={{ label: PAGE_MESSAGES.actions(page.name) }}
          trigger={
            <ChromeButton aria-label={PAGE_MESSAGES.actions(page.name)} data-wb-page-menu="" className="wb-prow-act size-7 shrink-0 justify-center p-0">
              <Ellipsis aria-hidden="true" />
            </ChromeButton>
          }
        >
          {readOnly ? (
            <ChromeMenuItem onSelect={props.onCopyLink}>{PAGE_MESSAGES.copyLink}</ChromeMenuItem>
          ) : (
            <>
              <ChromeMenuItem onSelect={props.onRename}>{PAGE_MESSAGES.rename}</ChromeMenuItem>
              <ChromeMenuItem disabled={full} reason={full ? PAGE_MESSAGES.full : undefined} onSelect={props.onDuplicate}>
                {PAGE_MESSAGES.duplicate}
              </ChromeMenuItem>
              <ChromeMenuItem onSelect={props.onCopyLink}>{PAGE_MESSAGES.copyLink}</ChromeMenuItem>
              <ChromeMenuSeparator />
              <ChromeMenuItem disabled={full} reason={full ? PAGE_MESSAGES.full : undefined} onSelect={props.onAddUnder}>
                {PAGE_MESSAGES.addUnder}
              </ChromeMenuItem>
              {open ? null : <ChromeMenuItem onSelect={props.onCard}>{PAGE_MESSAGES.addCard}</ChromeMenuItem>}
              {anyMove ? (
                <>
                  <ChromeMenuSeparator />
                  <ChromeSubmenu label={PAGE_MESSAGES.move}>
                    {moves.up ? <ChromeMenuItem onSelect={() => props.onMove(moves.up!, PAGE_MESSAGES.movedUp)}>{PAGE_MESSAGES.moveUp}</ChromeMenuItem> : null}
                    {moves.down ? <ChromeMenuItem onSelect={() => props.onMove(moves.down!, PAGE_MESSAGES.movedDown)}>{PAGE_MESSAGES.moveDown}</ChromeMenuItem> : null}
                    {moves.into ? <ChromeMenuItem onSelect={() => props.onMove(moves.into!)}>{PAGE_MESSAGES.moveIn}</ChromeMenuItem> : null}
                    {moves.out ? <ChromeMenuItem onSelect={() => props.onMove(moves.out!)}>{PAGE_MESSAGES.moveOut}</ChromeMenuItem> : null}
                  </ChromeSubmenu>
                </>
              ) : null}
              <ChromeMenuSeparator />
              <ChromeMenuItem danger disabled={stays !== undefined} reason={stays === undefined ? undefined : PAGE_MESSAGES[stays]} onSelect={props.onDelete}>
                {PAGE_MESSAGES.remove}
              </ChromeMenuItem>
            </>
          )}
        </ChromeMenu>
      ) : null}
    </div>
  );
}

/** The dot of a page that changed while another was open (what it sits in says so to screen readers). */
function ChangedDot({ className }: { className?: string }) {
  return <span data-wb-changed-dot="" aria-hidden="true" className={cn('pointer-events-none size-1.5 shrink-0 rounded-full bg-[var(--wb-agent)]', className)} />;
}

/**
 * The faces of the people on a page (the first few, then how many more).
 * Clicking one with the mouse follows that person, or stops following them;
 * screen readers hear who is there through the row's description.
 */
function PageFaces({ id, people, following, onFollow }: { id: string; people: PagePeople; following: string | null; onFollow: ((peer: string | null) => void) | undefined }) {
  const shown = people.people.slice(0, PAGE_FACES_SHOWN);
  const more = people.total - shown.length;
  /** The press on a face was a plain mouse press (touch and modified clicks do not follow). */
  const plainMouse = useRef(false);
  return (
    <span className="relative flex shrink-0 items-center">
      <span id={id} aria-hidden="true" className="sr-only">
        {onThisPage(people)}
      </span>
      <span aria-hidden="true" data-wb-page-faces="" className="flex items-center">
        {shown.map((person) => {
          const followed = following === person.peer;
          const face = (
            <span
              data-wb-face={person.key}
              data-followed={followed ? '' : undefined}
              className={cn(
                '-ms-1 grid size-5 place-items-center rounded-full text-[9px] font-semibold ring-2 ring-chrome-bg first:ms-0',
                followed && 'ring-chrome-accent',
                onFollow !== undefined && 'cursor-pointer',
              )}
              style={{ background: person.color, color: avatarInk(person.color) }}
              onPointerDown={(event) => {
                plainMouse.current = event.pointerType === 'mouse' && !(event.shiftKey || event.metaKey || event.ctrlKey || event.altKey);
              }}
              onClick={(event) => {
                if (onFollow === undefined || !plainMouse.current) return;
                event.stopPropagation();
                onFollow(followed ? null : person.peer);
              }}
              onDoubleClick={(event) => {
                if (onFollow !== undefined && plainMouse.current) event.stopPropagation();
              }}
            >
              {initialsOf(person.name)}
            </span>
          );
          return (
            <Tip key={person.key} label={onFollow === undefined ? person.name : faceTip(person.name, followed)}>
              {face}
            </Tip>
          );
        })}
        {more > 0 ? <span className="ms-1 text-[11px] tabular-nums text-chrome-muted">+{more}</span> : null}
      </span>
    </span>
  );
}

/** The inline name field: Enter keeps the name, Escape cancels, leaving keeps it too (see `useRenameField`). */
function RenameField({ name, onDone }: { name: string; onDone(name: string | undefined): void }) {
  const field = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  useEffect(() => {
    field.current?.focus();
    field.current?.select();
  }, []);
  const finish = (value: string | undefined): void => {
    if (done.current) return;
    done.current = true;
    onDone(value);
  };
  const typed = useRef(name);
  const ends = useRenameField(field, name, (keep) => finish(keep ? typed.current : undefined));
  return (
    <input
      ref={field}
      aria-label={PAGE_MESSAGES.name}
      data-wb-page-rename=""
      defaultValue={name}
      maxLength={120}
      className="h-8 min-w-0 flex-1 rounded-lg border border-chrome-border bg-transparent px-2 text-[13px] outline-none focus-visible:ring-2 focus-visible:ring-accent"
      onKeyDown={(event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          finish(event.currentTarget.value);
        } else if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          finish(undefined);
        }
      }}
      onChange={(event) => {
        typed.current = event.currentTarget.value;
      }}
      onFocus={ends.onFocus}
      onBlur={ends.onBlur}
    />
  );
}
