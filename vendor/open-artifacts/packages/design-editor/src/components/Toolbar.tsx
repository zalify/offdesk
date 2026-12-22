/**
 * The chrome around the canvas:
 *
 * - top left: the page switcher or Back and the current screen;
 * - top right: the artboards' errors, Play, the properties toggle, the zoom
 *   readout and save status;
 * - bottom center: the tools and "Ask <agent>".
 *
 * Cards sit 12px from the window edges; top controls are 28px, foot
 * controls 32px.
 */

import { uiFormat, uiText } from '../i18n/locale.ts';
import { Popover } from '@base-ui/react/popover';
import {
  Check,
  ChevronDown,
  CloudOff,
  Ellipsis,
  Hand,
  PanelsTopLeft,
  ArrowLeft,
  Loader2,
  Lock,
  MessageCircle,
  Play,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  TriangleAlert,
  Undo2,
} from 'lucide-react';
import { Fragment, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { MAX_PAGES, boardsOnPage } from '@openartifactsai/design-core';
import { CommitInput, ConfirmDialog, cn, isComposingKey } from '@openartifactsai/ui';
import { duplicatePage, TOO_MANY_PAGES } from '../services/arrange.ts';
import { useDocument, type SaveState } from '../state/document.ts';
import { PEN_WEIGHTS, toggleCanvasFps, toggleGuides, useView, type PenStyle, type Tool } from '../state/view.ts';
import { useAgent } from '../services/agent.ts';
import { session } from '../services/session.ts';
import { addBoardFromKeyboard, addPage, deletePage, movePage, redo, renamePage, stepPage, undo } from '../services/commands.ts';
import { addFromKeyboard, placeWithEnter } from '../services/board-draw.ts';
import { leaveCommentMode, toggleCommentMode } from '../services/collab.ts';
import { canComment, useComments } from '../services/comments.ts';
import { announce } from '../services/announce.ts';
import { useCoarsePointer } from '../services/pointer.ts';
import { dragScrollStep, dropLine, PAGE_DRAG_THRESHOLD, pageAfterDrop, pageDropIndex } from '../lib/page-order.ts';
import { ZOOM_PRESETS, zoomStep, zoomTo, zoomToBoards, zoomToFit } from '../services/viewport.ts';
import { stepArtboard } from '../services/artboard-steps.ts';
import { steppableArtboards } from '../lib/artboard-steps.ts';
import { commentKeyLabel, KEYBOARD_SHORTCUTS } from '../lib/shortcut-sheet.ts';
import { setShortcutSheet, useSingleKeys } from '../services/single-keys.ts';
import { MAX_ZOOM, MIN_ZOOM } from '../state/view.ts';
import { openFind } from '../services/find.ts';
import { isApplePlatform } from '@openartifactsai/editor-kit';
import { Card, ChromeButton, ChromeDivider, ChromeMenu, ChromeMenuItem, ChromeMenuLabel, ChromeMenuSeparator, MOD, Tip, useShellDraw, useWheelZooms, WheelZoomMenuItem } from '@openartifactsai/editor-kit/react';
import { ErrorsList } from './BoardErrors.tsx';
import { ArrowIcon, CursorIcon, FrameIcon, LineIcon, NoteIcon, OvalIcon, PencilIcon, RectIcon, TableIcon, TextIcon } from './tool-icons.tsx';
import { boardsReached } from '../lib/selection.ts';
import { boardTitle } from './BoardErrors.tsx';
import { FillFit } from './FocusedView.tsx';
import { backToCanvas, canResetPrototype, enterPrototype, openScreen, resetPrototype, setScreenFit, useScreens } from '../services/prototype.ts';
import { copyPageLink } from '../services/page-link.ts';
import { PageFaces } from './FollowChip.tsx';
import { peersByPage } from '../services/peer-follow.ts';
import { usePresence } from '../services/presence.ts';
import { useChangedPages } from '../services/remote-changes.ts';

/* ================================ top left ================================ */

/** Top-left card: the page switcher or the screen picker. The title lives in the page switcher's menu. */
export function StartCard({ compact = false }: { compact?: boolean }) {
  const screen = useView((s) => s.screen?.file ?? null);
  return (
    <Card className="h-9 px-1 py-px">
      {screen === null ? <PagePill /> : (
        <>
          <Tip label={uiText("Back to canvas")} shortcut="Esc">
            <ChromeButton square aria-label={uiText("Back to canvas")} data-play-control="back" onClick={backToCanvas}>
              <ArrowLeft className="size-4" strokeWidth={1.8} />
            </ChromeButton>
          </Tip>
          <ScreenPill file={screen} />
        </>
      )}
      {compact && <><ChromeDivider /><FootToolbar compact /></>}
    </Card>
  );
}

/** In Prototype view, "<screen> ⌄": the screens to choose from, page by page. */
function ScreenPill({ file }: { file: string }) {
  const canvas = useDocument((s) => s.canvas);
  const groups = useScreens();
  const named = groups.length > 1 || canvas.pages.length > 1;
  const title = canvas.boards[file] ? boardTitle(canvas, file) : '';
  return (
    <ChromeMenu
      align="start"
      className="max-h-[min(30rem,60vh)] min-w-60 max-w-[28rem] overflow-y-auto"
      tip={{ label: uiText('Choose a screen') }}
      trigger={
        <ChromeButton data-focus-landing="" data-play-control="picker" className="pr-2" aria-label={uiFormat`Screens, ${title}`}>
          <span className="max-w-[min(20rem,clamp(10rem,50cqw-11rem,20rem))] truncate">{title}</span>
          <ChevronDown className="-mx-0.5 size-3 text-chrome-muted" strokeWidth={2} />
        </ChromeButton>
      }
    >
      {groups.map((group, index) => (
        <Fragment key={group.page ?? 'implicit'}>
          {index ? <ChromeMenuSeparator /> : null}
          {named ? <ChromeMenuLabel>{group.name}</ChromeMenuLabel> : null}
          {group.screens.map((path) => (
            <ChromeMenuItem key={path} checked={path === file} onSelect={() => openScreen(path)}>
              {boardTitle(canvas, path)}
            </ChromeMenuItem>
          ))}
        </Fragment>
      ))}
    </ChromeMenu>
  );
}

/** "Page 1 ⌄": opens the page list. */
function PagePill() {
  const shellActions = useShellDraw(session().shell, 'actions');
  const title = useDocument(s => s.title);
  const pages = useDocument((s) => s.canvas.pages);
  const readOnly = useDocument((s) => s.readOnly);
  const page = useView((s) => s.page);
  const setPage = useView((s) => s.setPage);
  const [open, setOpen] = useState(false);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [deleteName, setDeleteName] = useState('');
  const list = pages.length ? pages : [{ id: '', name: uiText('Page 1') }];
  const current = list.find((p) => p.id === page) ?? list[0]!;
  const canvas = useDocument((s) => s.canvas);
  const drag = usePageRowDrag(pages.map((p) => p.id), !readOnly && pages.length > 1, open);
  const peers = usePresence((s) => s.peers);
  const changedPages = useChangedPages((s) => s.pages);
  const changedElsewhere = list.some((p) => p.id !== current.id && changedPages.has(p.id));
  const hint = readOnly ? uiText('Pages: switch pages') : uiText('Pages: switch, add, rename or delete a page');
  const named = list.length > 1 ? uiFormat`${list.length} pages, ${current.name}` : uiFormat`Pages, ${current.name}`;
  // People by the page they are on (no page: the first one).
  const onPage = useMemo(() => {
    const byPage = peersByPage(peers);
    const first = pages[0]?.id ?? null;
    if (first !== null && byPage.has(null)) byPage.set(first, [...(byPage.get(first) ?? []), ...byPage.get(null)!]);
    return byPage;
  }, [peers, pages]);

  const remove = (id: string): void => {
    const first = canvas.pages[0]?.id;
    const hasContent =
      Object.values(canvas.boards).some((e) => (e.page ?? first) === id) || Object.values(canvas.notes).some((n) => (n.page ?? first) === id);
    if (hasContent) {
      // Kept apart from the id so the title holds while the dialog closes.
      setDeleteName(list.find((p) => p.id === id)?.name ?? '');
      setConfirmDelete(id);
    }
    else deletePage(id);
  };

  return (
    <>
      <Popover.Root open={open} onOpenChange={setOpen}>
        <Tip label={<span className="flex flex-col"><span>{current.name}</span><span className="opacity-70">{hint}</span></span>} shortcut={undefined}>
          <Popover.Trigger
            render={
              <ChromeButton data-focus-landing="" className="relative pr-2" aria-label={changedElsewhere ? uiFormat`${named}, changes elsewhere` : named} aria-description={hint}>
                {list.length > 1 ? (
                  <span className="min-w-[18px] rounded-full bg-chrome-hover px-1.5 text-[11px] leading-[18px] tabular-nums text-chrome-muted">{list.length}</span>
                ) : null}
                <span className="max-w-[min(20rem,clamp(10rem,50cqw-11rem,20rem))] truncate">{current.name}</span>
                <ChevronDown className="-mx-0.5 size-3 text-chrome-muted" strokeWidth={2} />
                {changedElsewhere ? <span aria-hidden="true" data-pages-changed="" className="absolute end-0.5 top-0.5 size-1.5 rounded-full bg-chrome-accent" /> : null}
              </ChromeButton>
            }
          />
        </Tip>
        <Popover.Portal>
          <Popover.Positioner side="bottom" align="start" sideOffset={6} className="z-[1000]">
            <Popover.Popup className="min-w-60 max-w-[28rem] rounded-[12px] bg-chrome p-1 text-[14px] font-control leading-5 text-chrome-fg shadow-chrome-popup outline-none transition-[opacity,transform] duration-100 data-[ending-style]:opacity-0 data-[starting-style]:scale-95 data-[starting-style]:opacity-0">
              {!shellActions && <CommitInput aria-label={uiText("Design title")} value={title} disabled={readOnly} className="mb-1 w-full px-2 py-1 text-[13px] font-medium" onCommit={value => {
                const clean = value.trim().slice(0, 200);
                useDocument.getState().setTitle(clean);
                useDocument.getState().updateCanvas(c => ({ ...c, title: clean || undefined }));
              }} />}
              <div ref={drag.listRef} className="relative max-h-[min(30rem,60vh)] overflow-y-auto">
              {list.map((p, i) => (
                <div key={p.id || 'implicit'} data-page-row="" className={cn('group relative flex items-center gap-0.5', drag.dragged === p.id && 'opacity-50')}>
                  <button
                    type="button"
                    // The name, and how many artboards the page holds, for screen readers.
                    aria-label={uiFormat`${p.name}, artboards: ${boardsOnPage(canvas, canvas.pages.length ? p.id : null).length}`}
                    className={cn('flex h-7 min-w-0 flex-1 items-center gap-2 rounded-[8px] px-2.5 text-left outline-none hover:bg-chrome-hover focus-visible:bg-chrome-hover', drag.dragged === p.id && 'cursor-grabbing')}
                    onPointerDown={p.id ? (event) => drag.down(event, p.id, i) : undefined}
                    onPointerMove={drag.move}
                    onPointerUp={drag.up}
                    onPointerCancel={drag.cancel}
                    onLostPointerCapture={drag.cancel}
                    onClick={() => {
                      if (drag.swallowClick()) return;
                      setPage(p.id || null);
                      setOpen(false);
                    }}
                  >
                    <span className="flex size-4 shrink-0 items-center justify-center">
                      {p.id === current.id ? <Check className="size-4 text-chrome-accent" strokeWidth={2.25} /> : null}
                    </span>
                    <span className="truncate">{p.name}</span>
                    {p.id !== current.id && changedPages.has(p.id) ? <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-chrome-accent" /> : null}
                  </button>
                  <PageFaces peers={onPage.get(p.id || null) ?? []} onFollow={() => setOpen(false)} />
                  {renaming === p.id ? <PageNameField id={p.id} name={p.name} onDone={() => setRenaming(null)} /> : null}
                  {readOnly || !p.id ? null : (
                    <ChromeMenu
                      align="end"
                      trigger={
                        <button
                          type="button"
                          aria-label={uiFormat`Actions for ${p.name}`}
                          className="flex size-7 shrink-0 items-center justify-center rounded-[8px] text-chrome-muted opacity-0 outline-none hover:bg-chrome-hover hover:text-chrome-fg focus-visible:opacity-100 group-hover:opacity-100 data-[popup-open]:opacity-100"
                        >
                          <Ellipsis className="size-4" />
                        </button>
                      }
                    >
                      <ChromeMenuItem
                        onSelect={() => {
                          setOpen(false);
                          void copyPageLink(p.id);
                        }}
                      >
                        {uiText("Copy link to page")}
                      </ChromeMenuItem>
                      <ChromeMenuItem onSelect={() => setRenaming(p.id)}>{uiText("Rename page")}</ChromeMenuItem>
                      <ChromeMenuItem
                        disabled={pages.length >= MAX_PAGES}
                        title={pages.length >= MAX_PAGES ? TOO_MANY_PAGES : undefined}
                        onSelect={() => {
                          setOpen(false);
                          duplicatePage(p.id);
                        }}
                      >
                        {uiText("Duplicate page")}
                      </ChromeMenuItem>
                      {pages.length > 1 ? (
                        <>
                          <ChromeMenuSeparator />
                          {i > 0 ? <ChromeMenuItem onSelect={() => stepPage(p.id, -1)}>{uiText("Move up")}</ChromeMenuItem> : null}
                          {i < pages.length - 1 ? <ChromeMenuItem onSelect={() => stepPage(p.id, 1)}>{uiText("Move down")}</ChromeMenuItem> : null}
                        </>
                      ) : null}
                      <ChromeMenuSeparator />
                      <ChromeMenuItem
                        danger
                        disabled={pages.length <= 1}
                        title={pages.length <= 1 ? uiText('A canvas needs at least one page.') : undefined}
                        onSelect={() => {
                          setOpen(false);
                          remove(p.id);
                        }}
                      >
                        {uiText("Delete page")}
                      </ChromeMenuItem>
                    </ChromeMenu>
                  )}
                </div>
              ))}
              {drag.line === null ? null : <div aria-hidden className="pointer-events-none absolute inset-x-1 h-0.5 -translate-y-1/2 rounded-full bg-chrome-accent" style={{ top: drag.line }} />}
              </div>
              <div className="mx-2 my-1 h-px bg-chrome-line" />
              {readOnly ? null : (
                <>
                  <button
                    type="button"
                    className="flex h-7 w-full items-center gap-2 rounded-[8px] px-2.5 text-left outline-none hover:bg-chrome-hover focus-visible:bg-chrome-hover"
                    onClick={() => {
                      addPage();
                      setOpen(false);
                    }}
                  >
                    <Plus className="size-4 text-chrome-muted" />
                    {uiText("New page")}
                  </button>
                </>
              )}
            </Popover.Popup>
          </Popover.Positioner>
        </Popover.Portal>
      </Popover.Root>

      <ConfirmDialog
        open={confirmDelete !== null}
        onOpenChange={(next) => !next && setConfirmDelete(null)}
        title={uiFormat`Delete page \u201c${deleteName}\u201d?`}
        description={uiText("Its artboards and notes are deleted too. You can undo this.")}
        confirmLabel={uiText("Delete")}
        danger
        guardEarlyPress
        onConfirm={() => {
          if (confirmDelete) deletePage(confirmDelete);
        }}
      />
    </>
  );
}

/**
 * Dragging page rows to reorder them: mouse or pen only, starting after a
 * few pixels, with an insertion line and auto-scroll near the list's edges.
 * The click that ends a drag doesn't switch pages; closing the list cancels.
 */
function usePageRowDrag(ids: string[], enabled: boolean, open: boolean) {
  const listRef = useRef<HTMLDivElement>(null);
  const state = useRef<{ id: string; from: number; x: number; y: number; pointer: number; active: boolean } | null>(null);
  const frame = useRef(0);
  const swallow = useRef(false);
  const [dragged, setDragged] = useState<string | null>(null);
  const [line, setLine] = useState<number | null>(null);
  const idsRef = useRef(ids);
  idsRef.current = ids;

  const spans = () => [...(listRef.current?.querySelectorAll<HTMLElement>('[data-page-row]') ?? [])].map((row) => {
    const rect = row.getBoundingClientRect();
    return { top: rect.top, bottom: rect.bottom };
  });
  const track = (y: number): void => {
    const drag = state.current;
    const list = listRef.current;
    if (!drag || !list) return;
    drag.y = y;
    const rows = spans();
    const at = dropLine(rows, drag.from, pageDropIndex(rows, y));
    setLine(at === null ? null : at - list.getBoundingClientRect().top + list.scrollTop);
  };
  const scroll = (): void => {
    const drag = state.current;
    const list = listRef.current;
    if (!drag?.active || !list) return;
    const rect = list.getBoundingClientRect();
    const step = dragScrollStep({ top: rect.top, bottom: rect.bottom }, drag.y);
    if (step) {
      list.scrollTop += step;
      track(drag.y);
    }
    frame.current = requestAnimationFrame(scroll);
  };
  const end = (): void => {
    cancelAnimationFrame(frame.current);
    state.current = null;
    setDragged(null);
    setLine(null);
  };
  useEffect(() => {
    if (!open) end();
  }, [open]);
  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  return {
    listRef,
    dragged,
    line,
    down(event: ReactPointerEvent<HTMLElement>, id: string, from: number): void {
      if (!enabled || event.button !== 0 || event.pointerType === 'touch') return;
      state.current = { id, from, x: event.clientX, y: event.clientY, pointer: event.pointerId, active: false };
    },
    move(event: ReactPointerEvent<HTMLElement>): void {
      const drag = state.current;
      if (!drag || event.pointerId !== drag.pointer) return;
      if (!drag.active) {
        if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < PAGE_DRAG_THRESHOLD) return;
        drag.active = true;
        event.currentTarget.setPointerCapture(event.pointerId);
        setDragged(drag.id);
        frame.current = requestAnimationFrame(scroll);
      }
      track(event.clientY);
    },
    up(event: ReactPointerEvent<HTMLElement>): void {
      const drag = state.current;
      if (!drag || event.pointerId !== drag.pointer) return;
      if (drag.active) {
        swallow.current = true;
        setTimeout(() => (swallow.current = false), 0);
        const after = pageAfterDrop(idsRef.current, drag.from, pageDropIndex(spans(), event.clientY));
        if (after !== undefined && movePage(drag.id, after)) announce(uiText('Page moved'));
      }
      end();
    },
    cancel(): void {
      if (state.current?.active) end();
    },
    swallowClick(): boolean {
      const swallowed = swallow.current;
      swallow.current = false;
      return swallowed;
    },
  };
}

/** A page's name, edited in its row: Enter or leaving the field saves, Escape keeps the old name. */
function PageNameField({ id, name, onDone }: { id: string; name: string; onDone: () => void }) {
  const done = useRef(false);
  const finish = (value: string | null): void => {
    if (done.current) return;
    done.current = true;
    if (value !== null && value.trim() && value.trim() !== name) renamePage(id, value);
    onDone();
  };
  return (
    <input
      autoFocus
      aria-label={uiText("Page name")}
      defaultValue={name}
      maxLength={80}
      className="absolute inset-y-0 left-8 right-8 rounded-[6px] border border-chrome-accent bg-chrome px-1.5 text-[14px] outline-none"
      onFocus={(event) => event.currentTarget.select()}
      onBlur={(event) => finish(event.currentTarget.value)}
      onKeyDown={(event) => {
        if (isComposingKey(event.nativeEvent)) return;
        if (event.key === 'Enter') finish(event.currentTarget.value);
        else if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          finish(null);
        }
      }}
    />
  );
}

/* ================================ top right =============================== */

/** Top-right card: the artboards' errors, Play, the properties toggle, zoom and save status. */
export function EndCard() {
  const panelOpen = useView((s) => s.panelOpen);
  const togglePanel = useView((s) => s.togglePanel);
  // Playing screens choose Fill or Fit. Editing uses the normal zoom controls.
  const screenFit = useView((s) => (s.screen && s.playing ? s.screen.fit : null));
  const onCanvas = useView((s) => !s.screen);
  return (
    <Card className="h-9 px-1 py-px">
      <ErrorsList />
      <ResetPrototype />
      {onCanvas && <PlayControl />}
      <Tip label={panelOpen ? uiText('Hide the properties panel') : uiText('Show the properties panel')} shortcut={`${MOD}\\`}>
        <ChromeButton square data-play-control="panel" className="mx-0.5" pressed={panelOpen} aria-label={panelOpen ? uiText('Hide the properties panel') : uiText('Show the properties panel')} onClick={togglePanel}>
          <SlidersHorizontal className="size-5" strokeWidth={1.5} />
        </ChromeButton>
      </Tip>
      {screenFit === null ? null : <FillFit fit={screenFit} onChange={setScreenFit} />}
      {screenFit === null && <ZoomMenu />}
      <SaveStatus />
    </Card>
  );
}

/** In Prototype view, ↺: the prototype starts over from its first screen. Narrow toolbars leave it out. */
function ResetPrototype() {
  const boards = useDocument((s) => s.canvas.boards);
  const shown = useView((s) => canResetPrototype(s, boards));
  if (!shown) return null;
  return (
    <span className="contents max-[559px]:hidden">
      <Tip label={uiText("Reset prototype")}>
        <ChromeButton square className="mx-0.5" aria-label={uiText("Reset prototype")} data-testid="reset-prototype" onClick={resetPrototype}>
          <RotateCcw className="size-5" strokeWidth={1.5} />
        </ChromeButton>
      </Tip>
    </span>
  );
}

/** Start at the selection or choose a board to open full-window. */
function PlayControl() {
  const empty = useScreens().length === 0;
  return (
    <>
      <Tip label={empty ? uiText('Add an artboard to play.') : uiText('Play')} shortcut={empty ? undefined : `${MOD}Enter`}>
        <span className="inline-flex">
          <ChromeButton square disabled={empty} aria-label={uiText("Play")} data-play-control="play" data-testid="dc-play-now" onClick={enterPrototype}>
            <Play className="size-4" strokeWidth={1.7} />
          </ChromeButton>
        </span>
      </Tip>
      <PlayMenu />
    </>
  );
}

/** Full-window preview for a particular artboard on the current page. */
function PlayMenu() {
  const canvas = useDocument((s) => s.canvas);
  const page = useView((s) => s.page);
  const focus = useView((s) => s.focus);
  const boards = boardsOnPage(canvas, page);
  const prototypes = boards.filter((path) => canvas.boards[path]?.is_interactive);
  const statics = boards.filter((path) => !canvas.boards[path]?.is_interactive);
  const name = (path: string) => canvas.boards[path]?.title || path.replace(/\.dc\.html$/, '');
  const empty = boards.length === 0;
  const button = (
    <ChromeButton className="px-1" disabled={empty} aria-label={uiText("Play an artboard")}>
      <ChevronDown className="size-3" strokeWidth={2} />
    </ChromeButton>
  );
  if (empty) {
    return (
      <Tip label={uiText("This page has no artboards to play yet.")}>
        <span className="inline-flex">{button}</span>
      </Tip>
    );
  }
  return (
    <ChromeMenu align="end" tip={{ label: uiText('Play an artboard') }} trigger={button}>
      {prototypes.length ? <ChromeMenuLabel>{uiText("Prototypes")}</ChromeMenuLabel> : null}
      {prototypes.map((path) => (
        <ChromeMenuItem key={path} onSelect={() => focus(path)}>
          {name(path)}
        </ChromeMenuItem>
      ))}
      {prototypes.length && statics.length ? <ChromeMenuSeparator /> : null}
      {statics.length && prototypes.length ? <ChromeMenuLabel>{uiText("Static artboards")}</ChromeMenuLabel> : null}
      {statics.map((path) => (
        <ChromeMenuItem key={path} onSelect={() => focus(path)}>
          {name(path)}
        </ChromeMenuItem>
      ))}
    </ChromeMenu>
  );
}

/** "54% ⌄": the zoom readout and its menu. */
function ZoomMenu() {
  const zoom = useView((s) => s.camera.zoom);
  const selection = useView((s) => s.selection);
  const readOnly = useDocument((s) => s.readOnly);
  const canUndo = useDocument((s) => s.undo.length > 0);
  const canRedo = useDocument((s) => s.redo.length > 0);
  const toolbarTop = useView((s) => s.toolbarTop);
  const guidesVisible = useView(s => s.guidesVisible);
  const canvasFps = useView(s => s.canvasFps);
  const singleKeys = useSingleKeys(s => s.on);
  const wheelZooms = useWheelZooms();
  const percent = Math.max(1, Math.round(zoom * 100));
  const preset = ZOOM_PRESETS.some((value) => Math.abs(value - zoom) < 1e-4);
  const canvas = useDocument((s) => s.canvas);
  const page = useView((s) => s.page);
  const steppable = useMemo(() => steppableArtboards(canvas, page).length > 1, [canvas, page]);
  return (
    <ChromeMenu
      align="end"
      tip={{ label: !singleKeys
        ? isApplePlatform() ? uiText('Zoom: \u23180 to 100%, \u2318+ / \u2318\u2212 step') : uiText('Zoom: Ctrl+0 to 100%, Ctrl and + / \u2212 step')
        : uiFormat`Zoom: ${MOD}0 to 100%, \u21e71 fit, \u21e72 zoom to selection, ${MOD}+ / ${MOD}\u2212 step, ${wheelZooms ? 'scroll' : `${MOD}scroll`} or pinch at the pointer` }}
      trigger={
        <ChromeButton className="pl-2 pr-2 tabular-nums" aria-label={uiFormat`Zoom ${percent}%`}>
            <span className="grid">
              <span className="invisible col-start-1 row-start-1" aria-hidden="true">
                100%
              </span>
              <span className="col-start-1 row-start-1 text-right">{percent}%</span>
            </span>
            <ChevronDown className="-mx-0.5 size-3 text-chrome-muted" strokeWidth={2} />
        </ChromeButton>
      }
    >
      <ChromeMenuItem shortcut={`${MOD}+`} disabled={zoom >= MAX_ZOOM - 1e-6} onSelect={() => zoomStep(1)}>
        {uiText("Zoom in")}
      </ChromeMenuItem>
      <ChromeMenuItem shortcut={`${MOD}−`} disabled={zoom <= MIN_ZOOM + 1e-6} onSelect={() => zoomStep(-1)}>
        {uiText("Zoom out")}
      </ChromeMenuItem>
      <ChromeMenuItem shortcut="⇧1" onSelect={zoomToFit}>
        {uiText("Fit artboards")}
      </ChromeMenuItem>
      <ChromeMenuItem
        shortcut="⇧2"
        disabled={selection.kind === 'none'}
        title={selection.kind === 'none' ? uiText('Select something to zoom to it.') : undefined}
        onSelect={() => {
          const boards = boardsReached(selection);
          if (boards.length) zoomToBoards(boards);
        }}
      >
        {uiText("Zoom to selection")}
      </ChromeMenuItem>
      {steppable ? (
        <>
          <ChromeMenuItem shortcut="N" onSelect={() => stepArtboard(1)}>
            {uiText("Next artboard")}
          </ChromeMenuItem>
          <ChromeMenuItem shortcut="⇧N" onSelect={() => stepArtboard(-1)}>
            {uiText("Previous artboard")}
          </ChromeMenuItem>
        </>
      ) : null}
      <ChromeMenuSeparator />
      {preset ? null : <ChromeMenuLabel>{uiText("Now")} {percent}%</ChromeMenuLabel>}
      {ZOOM_PRESETS.map((value) => (
        <ChromeMenuItem key={value} checked={Math.abs(value - zoom) < 1e-4} shortcut={value === 1 ? `${MOD}0` : undefined} onSelect={() => zoomTo(value)}>
          {value * 100}%
        </ChromeMenuItem>
      ))}
      {readOnly ? null : (
        <>
          <ChromeMenuSeparator />
          <ChromeMenuItem shortcut={`${MOD}Z`} disabled={!canUndo} onSelect={undo}>
            {uiText("Undo")}
          </ChromeMenuItem>
          <ChromeMenuItem shortcut={`⇧${MOD}Z`} disabled={!canRedo} onSelect={redo}>
            {uiText("Redo")}
          </ChromeMenuItem>
        </>
      )}
      <ChromeMenuSeparator />
      <ChromeMenuItem shortcut={`${MOD}F`} onSelect={() => openFind()}>
        {uiText("Find\u2026")}
      </ChromeMenuItem>
      {!readOnly && (
        <ChromeMenuItem shortcut={isApplePlatform() ? '\u21e7\u2318H' : 'Ctrl+H'} onSelect={() => openFind(true)}>
          {uiText("Find and replace")}
        </ChromeMenuItem>
      )}
      <ChromeMenuItem shortcut={`${MOD}/`} onSelect={() => setShortcutSheet(true)}>
        {KEYBOARD_SHORTCUTS}
      </ChromeMenuItem>
      <ChromeMenuItem checked={guidesVisible} shortcut={'\u21e7G'} onSelect={toggleGuides}>
        {uiText("Layout guides")}
      </ChromeMenuItem>
      <ChromeMenuItem checked={canvasFps} onSelect={toggleCanvasFps}>
        {uiText('Canvas FPS')}
      </ChromeMenuItem>
      <ChromeMenuItem checked={toolbarTop} onSelect={() => useView.getState().setToolbarTop(!toolbarTop)}>
        {uiText("Toolbar at top")}
      </ChromeMenuItem>
      <WheelZoomMenuItem />
    </ChromeMenu>
  );
}

const SAVE_LABEL: Record<Exclude<SaveState, 'saved'>, { label: string; icon: ReactNode }> = {
  dirty: { label: uiText('Unsaved changes'), icon: <span className="size-1.5 rounded-full bg-chrome-muted" /> },
  saving: { label: uiText('Saving\u2026'), icon: <Loader2 className="size-3.5 animate-spin" /> },
  error: { label: uiText('Could not save'), icon: <TriangleAlert className="size-3.5 text-danger" /> },
  offline: { label: uiText('Offline, retrying'), icon: <CloudOff className="size-3.5" /> },
  readonly: { label: uiText('View only'), icon: <Lock className="size-3.5" /> },
};

/** Save status, only when there is something to say. */
function SaveStatus() {
  const save = useDocument((s) => s.save);
  // In a Shell its bar shows the save state.
  const shellSaved = useShellDraw(session().shell, 'saved');
  if (shellSaved || save === 'saved') return null;
  const status = SAVE_LABEL[save];
  return (
    <Tip label={status.label}>
      <span role="status" aria-label={status.label} className="flex h-7 items-center gap-1.5 px-2 text-[13px] text-chrome-muted">
        {status.icon}
        <span className="hidden xl:inline">{status.label}</span>
      </span>
    </Tip>
  );
}

/* ================================ foot bar ================================ */

interface ToolSpec {
  tool: Tool;
  label: string;
  /** The tooltip, when it says more than the label. */
  tip?: string;
  key: string;
  icon: ReactNode;
}

const ICON = { className: 'size-5', strokeWidth: 1.5 } as const;

// The pen and image tools are also available from the keyboard.
const SELECT: ToolSpec = { tool: 'select', label: uiText('Select'), key: 'V', icon: <CursorIcon /> };
const HAND: ToolSpec = { tool: 'hand', label: uiText('Hand, or hold Space'), tip: uiText('Hand, or hold Space. Dragging with the right or middle button pans too'), key: 'H', icon: <Hand {...ICON} /> };
const CREATE: ToolSpec[] = [
  { tool: 'title', label: uiText('Text'), key: 'T', icon: <TextIcon /> },
  { tool: 'board', label: uiText('Artboard'), key: 'A', icon: <FrameIcon /> },
  { tool: 'sticky', label: uiText('Note'), key: 'S', icon: <NoteIcon /> },
  { tool: 'pen', label: uiText('Pencil'), key: 'P', icon: <PencilIcon /> },
];
const SHAPES: ToolSpec[] = [
  { tool: 'rect', label: uiText('Rectangle'), key: 'R', icon: <RectIcon /> },
  { tool: 'oval', label: uiText('Ellipse'), key: 'O', icon: <OvalIcon /> },
  { tool: 'arrow', label: uiText('Arrow'), key: '\u21e7L', icon: <ArrowIcon /> },
  { tool: 'line', label: uiText('Line'), key: 'L', icon: <LineIcon /> },
  { tool: 'section', label: uiText('Section'), key: '\u21e7S', icon: <PanelsTopLeft {...ICON} /> },
  { tool: 'table', label: uiText('Table'), tip: uiText('Table. Click inside an artboard to add one'), key: '\u21e7T', icon: <TableIcon /> },
];

/** Foot-bar tooltips open away from the window edge the toolbar sits on. */
function useTipSide(): 'top' | 'bottom' {
  return useView((s) => (s.toolbarTop ? 'bottom' : 'top'));
}

/** Picks a tool; picking the active one again puts it down. */
function pick(tool: Tool): void {
  const view = useView.getState();
  // Select ends comment mode, even when it is already the tool.
  if (tool === 'select') leaveCommentMode();
  view.setTool(view.tool === tool && tool !== 'select' ? 'select' : tool);
}

function ToolButton({ spec, children, optionsFor = [] }: { spec: ToolSpec; children?: ReactNode; optionsFor?: Tool[] }) {
  const tipSide = useTipSide();
  const active = useView((s) => s.tool === spec.tool);
  const options = useView((s) => s.tool === spec.tool || optionsFor.includes(s.tool));
  return (
    <span className="relative inline-flex">
      <Tip label={spec.tip ?? spec.label} shortcut={spec.key} side={tipSide}>
        <ChromeButton
          size="lg"
          square
          pressed={active}
          aria-label={spec.label}
          onClick={() => pick(spec.tool)}
          onKeyDown={spec.tool === 'board' || spec.tool === 'sticky' || spec.tool === 'title' ? (event) => {
            // Enter places an artboard, a note or a text right away; Space and clicks pick the tool to draw one.
            if (event.key !== 'Enter' || event.repeat || isComposingKey(event.nativeEvent)) return;
            event.preventDefault();
            event.stopPropagation(); // not also a canvas shortcut
            if (spec.tool === 'sticky' || spec.tool === 'title') addFromKeyboard(spec.tool);
            else addBoardFromKeyboard();
          } : undefined}
        >
          {spec.icon}
        </ChromeButton>
      </Tip>
      {options ? children : null}
    </span>
  );
}

/** A small floating bar above a tool, for its options. */
function SubBar({ label, children }: { label: string; children: ReactNode }) {
  const composer = useView((s) => s.composer);
  const top = useView((s) => s.toolbarTop);
  if (composer) return null;
  return (
    <div role="toolbar" aria-label={label} className={cn('absolute left-1/2 flex -translate-x-1/2 items-center gap-1 rounded-[12px] bg-chrome p-1 shadow-chrome', top ? 'top-full mt-3' : 'bottom-full mb-3')}>
      {children}
    </div>
  );
}

/** Option button of a {@link SubBar}. */
function SubButton({ label, pressed, onClick, place, children }: { label: string; pressed: boolean; onClick(): void; place?: Tool; children: ReactNode }) {
  const tipSide = useTipSide();
  return (
    <Tip label={label} side={tipSide}>
      <ChromeButton square pressed={pressed} aria-label={label} onClick={onClick} onKeyDown={event => {
        if (place && event.key === 'Enter' && !event.repeat && !isComposingKey(event.nativeEvent) && placeWithEnter(place)) {
          event.preventDefault();
          event.stopPropagation();
        }
      }}>
        {children}
      </ChromeButton>
    </Tip>
  );
}

/** A stroke sample for the pencil options. */
function StrokeSample({ width = 2, dash = 'solid', muted = false }: { width?: number; dash?: PenStyle['dash']; muted?: boolean }) {
  const pattern = dash === 'dashed' ? '5 4' : dash === 'dotted' ? '0 4' : undefined;
  return (
    <svg width="18" height="12" viewBox="0 0 18 12" aria-hidden="true" className={muted ? 'text-chrome-muted' : undefined}>
      <line x1="2" y1="6" x2="16" y2="6" stroke="currentColor" strokeWidth={width} strokeLinecap="round" strokeDasharray={pattern} />
    </svg>
  );
}

const DASHES: { value: PenStyle['dash']; label: string }[] = [
  { value: 'solid', label: uiText('Solid') },
  { value: 'dashed', label: uiText('Dashed') },
  { value: 'dotted', label: uiText('Dotted') },
];

/** How thick each of `PEN_WEIGHTS` is drawn in its button. */
const SAMPLE_WIDTHS = [1.25, 2, 4, 7];

/** Pencil options: stroke weight, then dash. */
function PenOptions({ label }: { label: string }) {
  const pen = useView((s) => s.pen);
  const setPen = useView((s) => s.setPen);
  return (
    <SubBar label={label}>
      {PEN_WEIGHTS.map((weight, i) => (
        <SubButton key={weight} label={uiText(['Thin', 'Regular', 'Bold', 'Heavy'][i] ?? `${weight}px`)} pressed={pen.stroke === weight} onClick={() => setPen({ stroke: weight })}>
          <StrokeSample width={SAMPLE_WIDTHS[i] ?? 2} muted={pen.stroke !== weight} />
        </SubButton>
      ))}
      <ChromeDivider className="mx-0" />
      {DASHES.map((dash) => (
        <SubButton key={dash.value} label={dash.label} pressed={pen.dash === dash.value} onClick={() => setPen({ dash: dash.value })}>
          <StrokeSample dash={dash.value} muted={pen.dash !== dash.value} />
        </SubButton>
      ))}
    </SubBar>
  );
}

/** Shapes and lines: one button for the last used; picking it opens the set above. */
function ShapesButton() {
  const tipSide = useTipSide();
  const tool = useView((s) => s.tool);
  const [last, setLast] = useState<ToolSpec>(SHAPES[0]!);
  const inGroup = SHAPES.find((spec) => spec.tool === tool);
  useEffect(() => {
    if (inGroup) setLast(inGroup);
  }, [inGroup]);
  const shown = inGroup ?? last;
  return (
    <span className="relative inline-flex">
      <Tip label={uiFormat`More tools: ${shown.label}`} shortcut={shown.key} side={tipSide}>
        <ChromeButton size="lg" square pressed={Boolean(inGroup)} aria-label={uiText("Shapes and lines")} aria-description={uiText("Turns the last shape on or off")} onClick={() => pick(shown.tool)}
          onKeyDown={event => {
            if (event.key === 'Enter' && !event.repeat && !isComposingKey(event.nativeEvent) && placeWithEnter(shown.tool)) {
              event.preventDefault();
              event.stopPropagation();
            }
          }}>
          {shown.icon}
        </ChromeButton>
      </Tip>
      {inGroup ? (
        <SubBar label={uiText("Shapes and lines")}>
          {SHAPES.map((spec, i) => (
            <span key={spec.tool} className="inline-flex items-center gap-1">
              {i === 2 ? <ChromeDivider className="mx-0" /> : null}
              <SubButton place={spec.tool} label={`${spec.label} (${spec.key})`} pressed={tool === spec.tool} onClick={() => useView.getState().setTool(spec.tool)}>
                {spec.icon}
              </SubButton>
            </span>
          ))}
        </SubBar>
      ) : null}
    </span>
  );
}

/** "Ask <agent>": opens the composer. */
function AskButton() {
  const tipSide = useTipSide();
  const status = useAgent((s) => s.status);
  const composer = useView((s) => s.composer);
  const setComposer = useView((s) => s.setComposer);
  const compact = useView(s => s.toolbarTop);
  const name = status.available ? status.name : 'agent';
  return (
    <Tip
      label={status.available ? (status.busy ? uiFormat`${status.name} is working` : uiFormat`Send a request to ${status.name}`) : uiText('No agent is connected; requests wait until one checks this design')}
      shortcut={`\u21e7${MOD}\u21b5`}
      side={tipSide}
    >
      <ChromeButton
        size="lg"
        pressed={composer}
        className={cn(compact ? 'px-1.5' : 'ml-1 min-w-[100px] gap-1.5 bg-chrome-hover px-3 hover:bg-chrome-line', !status.available && !composer && 'text-chrome-muted')}
        onClick={() => setComposer(!composer)}
      >
        {status.busy ? <span className="size-1.5 shrink-0 animate-pulse rounded-full bg-warning" /> : null}
        <span className={compact && !status.available ? 'sr-only' : undefined}>{status.available ? uiFormat`Ask ${name}` : uiText('Ask agent')}</span>
        {compact && !status.available ? <Ellipsis className="size-4" /> : null}
      </ChromeButton>
    </Tip>
  );
}

/** Comment, in the toolbar at the bottom (at the top the Shell's Comments button is close by): comment mode, as C or ⌥⌘M. */
function CommentButton() {
  const on = useComments((s) => s.on);
  const singleKeys = useSingleKeys((s) => s.on);
  return (
    <Tip label={on ? uiText('Done commenting') : uiText('Comment')} shortcut={commentKeyLabel(singleKeys, isApplePlatform())} side="top">
      <ChromeButton size="lg" square pressed={on} aria-label={uiText("Comment")} aria-description={on ? uiText('Click or drag to comment') : undefined} onClick={toggleCommentMode}>
        <MessageCircle {...ICON} fill={on ? 'currentColor' : 'none'} />
      </ChromeButton>
    </Tip>
  );
}

/** On touch screens, which have no ⌘Z: a button with Undo and Redo. */
function UndoRedoButton() {
  const coarse = useCoarsePointer();
  const canUndo = useDocument((s) => s.undo.length > 0);
  const canRedo = useDocument((s) => s.redo.length > 0);
  const tipSide = useTipSide();
  if (!coarse) return null;
  return (
    <ChromeMenu
      side={tipSide}
      tip={{ label: uiText('Undo or redo'), side: tipSide }}
      trigger={
        <ChromeButton size="lg" square aria-label={uiText("Undo or redo")}>
          <Undo2 className="size-5" strokeWidth={1.75} />
        </ChromeButton>
      }
    >
      <ChromeMenuItem shortcut={`${MOD}Z`} disabled={!canUndo} onSelect={undo}>
        {uiText("Undo")}
      </ChromeMenuItem>
      <ChromeMenuItem shortcut={`⇧${MOD}Z`} disabled={!canRedo} onSelect={redo}>
        {uiText("Redo")}
      </ChromeMenuItem>
    </ChromeMenu>
  );
}

export function FootToolbar({ compact = false }: { compact?: boolean }) {
  const readOnly = useDocument((s) => s.readOnly);
  const tool = useView((s) => s.tool);
  const comment = useComments((s) => s.available) && canComment() && !compact;
  return (
    <div role="toolbar" aria-label={uiText("Canvas tools")} data-focus-region="tools" className={cn("pointer-events-auto flex items-center text-chrome-fg", compact ? "dc-compact-tools gap-0.5" : "gap-1 rounded-[12px] bg-chrome p-1 shadow-chrome")}>
      <ToolButton spec={SELECT} />
      <ToolButton spec={HAND} />
      {readOnly ? null : (
        <>
          <ChromeDivider className="mx-0" />
          {CREATE.map((spec) => (
            <ToolButton key={spec.tool} spec={spec} optionsFor={spec.tool === 'pen' ? ['path'] : []}>
              {spec.tool === 'pen' ? <PenOptions label={tool === 'path' ? uiText('Pen options') : uiText('Pencil options')} /> : null}
            </ToolButton>
          ))}
          <ShapesButton />
          <UndoRedoButton />
        </>
      )}
      {comment ? (
        <>
          <ChromeDivider className="mx-0" />
          <CommentButton />
        </>
      ) : null}
      {readOnly ? null : <AskButton />}
    </div>
  );
}
