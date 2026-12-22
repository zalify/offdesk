/**
 * The address bar of the Design editor shows what is in view: the page as
 * `#page=<id>`, or `#play-<name>` while an artboard is shown on its own (the
 * focused view, or the screen of Prototype view), so a reload or a copied
 * address opens it again. Switching pages adds a history entry that back and
 * forward return to; stepping to another artboard replaces the entry.
 * Readable links (`#artboard-<name>` and the like, lib/place-link.ts) are
 * opened here, and the address then names what they opened.
 */

import { uiText } from '../i18n/locale.ts';
import { pageOf } from '@openartifactsai/design-core';
import { useDocument } from '../state/document.ts';
import { useView } from '../state/view.ts';
import { pageFromHash, writeClipboardText } from '@openartifactsai/editor-kit';
import { toast } from '@openartifactsai/ui';
import { artboardFragment, namesMissingArtboard, placeFromHash, shownAddress } from '../lib/place-link.ts';
import { pendingFit, zoomToBoards } from './viewport.ts';
import { exitPrototype, openScreen } from './prototype.ts';
import { playsInPrototype } from '../lib/board-actions.ts';
import { maybeSession } from './session.ts';
import { elementGroupsOf, selectedBoardsOf, selectedNotesOf } from '../lib/selection.ts';

const exists = (page: string): boolean => useDocument.getState().canvas.pages.some((p) => p.id === page);

/** The page named in the address when it exists on the canvas. */
export function pageInAddress(): string | null {
  const page = pageFromHash(location.hash);
  return page && exists(page) ? page : null;
}

/**
 * Opens the readable place link in the address, if there is one: its page,
 * and the artboard selected and in view, or playing as its Play full screen
 * plays it (an interactive one in Prototype view for an editor, any other
 * full window). Returns whether it did. A link to an artboard that is not on
 * the canvas says so.
 */
export function openPlaceInAddress(): boolean {
  return openPlace(location.hash);
}

/**
 * Opens a readable place link (`#page-…`, `#artboard-…`, `#play-…`, `#preview-…`) as {@link openPlaceInAddress} does. A
 * preview opens as the canvas opens a playing screen: the preview itself is the part view, which only a canvas opened at
 * one shows (services/part-view.ts).
 */
export function openPlace(hash: string): boolean {
  const { canvas } = useDocument.getState();
  const place = placeFromHash(hash, canvas);
  if (!place) {
    if (namesMissingArtboard(hash, canvas)) toast.add({ title: uiText('Couldn\u2019t find that artboard. It may have been deleted.') });
    return false;
  }
  const view = useView.getState();
  const page = place.kind === 'page' ? place.page : pageOf(canvas, canvas.boards[place.path]!);
  const plays = place.kind === 'play' || place.kind === 'preview';
  if (plays && playsInPrototype(canvas.boards[place.path]!, !useDocument.getState().readOnly)) {
    openScreen(place.path);
    return true;
  }
  if (view.mode === 'focused') view.focus(null);
  view.setPage(page);
  if (place.kind === 'page') return true;
  if (place.kind === 'artboard') view.select({ kind: 'objects', boards: [place.path], notes: [] });
  // The canvas frames the artboard, also behind the full window it plays in.
  if (pendingFit.current) pendingFit.boards = [place.path];
  else zoomToBoards([place.path]);
  if (plays) useView.getState().focus(place.path);
  return true;
}

/** The artboard shown on its own: the focused one, or the screen of Prototype view. */
function shownArtboard(): string | null {
  const view = useView.getState();
  return view.mode === 'focused' ? view.focused : (view.screen?.file ?? null);
}

/** The address of what is shown now (see the top of this file). */
export function addressNow(): string {
  return shownAddress(location.hash, useView.getState().page, shownArtboard(), useDocument.getState().canvas);
}

/** What the address was last set to, and for which page (undefined: not set yet). */
let written: { hash: string; page: string | null } | undefined;
/** A change of view waits for the end of the task, so a step that sets several things writes once. */
let due = false;
const watchers = new Set<(page: string | null, hash: string) => void>();

/** Sets the address to what is shown: a new history entry when the page changed (`push`), else in place. */
function writeAddress(push: boolean): void {
  due = false;
  const page = useView.getState().page;
  const hash = addressNow();
  const newPage = written !== undefined && written.page !== page;
  written = { hash, page };
  if (hash !== location.hash && (hash || location.hash)) {
    const url = `${location.pathname}${location.search}${hash}`;
    try {
      if (push && newPage) history.pushState(history.state, '', url);
      else history.replaceState(history.state, '', url);
    } catch {
      // Sandboxed frames may refuse history changes.
    }
  }
  for (const watcher of watchers) watcher(page, hash);
}

/** Back, forward, or a place typed into the address: the view goes there, and the address then names it. */
function followAddress(): void {
  if (location.hash === written?.hash) return;
  if (!openPlaceInAddress()) {
    const named = pageFromHash(location.hash);
    const page = named && exists(named) ? named : (useDocument.getState().canvas.pages[0]?.id ?? null);
    // The address names a page of the canvas: an artboard shown on its own gives way to it.
    if (useView.getState().mode === 'focused') useView.getState().focus(null);
    if (page !== useView.getState().page) useView.getState().setPage(page);
  }
  writeAddress(false);
}

/**
 * A host's `goto`: a page as `#page=<id>` (leaving Prototype view or the full window), or a readable place link, when
 * it is on the canvas; anything else leaves the view as it is. Either way the address is written again, so the Shell
 * and its host hear where the canvas is. Returns whether it moved.
 */
export function gotoAddress(hash: string): boolean {
  const place = placeFromHash(hash, useDocument.getState().canvas);
  const named = place ? (place.kind === 'page' ? place.page : null) : pageFromHash(hash);
  let went = false;
  if (named !== null) {
    if (exists(named)) {
      if (useView.getState().screen) exitPrototype();
      if (useView.getState().mode === 'focused') useView.getState().focus(null);
      if (named !== useView.getState().page) useView.getState().setPage(named);
      went = true;
    }
  } else {
    went = openPlace(hash);
  }
  writeAddress(false);
  return went;
}

let started = false;

/** Keeps the address in step with what is shown. Call after the launch view is set. */
export function startPageHistory(): void {
  if (started) return;
  started = true;
  writeAddress(false);
  useView.subscribe((state, prev) => {
    if (state.page === prev.page && state.mode === prev.mode && state.focused === prev.focused && state.screen?.file === prev.screen?.file) return;
    if (due) return;
    due = true;
    queueMicrotask(() => {
      if (due) writeAddress(true);
    });
  });
  window.addEventListener('popstate', followAddress);
  window.addEventListener('hashchange', followAddress);
}

/**
 * Calls `watch` with the page shown and the address now, and again whenever the address is set. Returns a
 * function that stops it.
 */
export function watchAddress(watch: (page: string | null, hash: string) => void): () => void {
  watchers.add(watch);
  watch(useView.getState().page, written?.hash ?? addressNow());
  return () => watchers.delete(watch);
}

/** The page a link can point at: the one in view, when the canvas has pages. */
export function linkablePage(): string | null {
  const page = useView.getState().page;
  return page && exists(page) ? page : null;
}

export const PAGE_LINK_COPIED = uiText('Link copied.');
export const PAGE_LINK_FAILED = uiText('The link couldn\u2019t be copied. Try again.');
export const ARTBOARD_LINK_ONE = uiText('Select just one artboard to copy a link to it.');

/**
 * Copies a link to a place on the canvas (`#page-…`, `#artboard-…`, `#play-…`): in the Shell, the Shell copies the
 * link it gives out for this canvas (and says so); elsewhere, this page's address with the place.
 */
async function copyPlaceLink(hash: string): Promise<void> {
  const shell = maybeSession()?.shell ?? null;
  if (shell?.artifactId) {
    shell.copyDesignPlaceLink(hash);
    return;
  }
  try {
    await writeClipboardText(`${location.origin}${location.pathname}${location.search}${hash}`, shell);
    toast.add({ title: PAGE_LINK_COPIED });
  } catch {
    toast.add({ title: PAGE_LINK_FAILED });
  }
}

/** Copies a link to a page (the one in view unless named). */
export async function copyPageLink(named?: string): Promise<void> {
  const page = named !== undefined && exists(named) ? named : linkablePage();
  if (page) await copyPlaceLink(`#page-${encodeURIComponent(page)}`);
}

/** Copies a link to an artboard: opening it shows the artboard selected, or playing when `play`. */
export async function copyArtboardLink(path: string, play = false): Promise<void> {
  const { canvas } = useDocument.getState();
  if (canvas.boards[path]) await copyPlaceLink(artboardFragment(path, canvas, play ? 'play' : 'artboard'));
}

/**
 * The artboard a link copied now points at: the focused one, else the one artboard the selection is in (selected
 * itself or by its elements, with no notes). `null` when none.
 */
export function currentArtboard(): { path: string; play: boolean } | null {
  const view = useView.getState();
  if (view.mode === 'focused' && view.focused) return { path: view.focused, play: view.playing === view.focused };
  const { selection } = view;
  if (selectedNotesOf(selection).length) return null;
  const files = new Set([...selectedBoardsOf(selection), ...elementGroupsOf(selection).map((group) => group.board)]);
  return files.size === 1 ? { path: [...files][0]!, play: false } : null;
}

/** ⌥⌘L: copies a link to where you are, the artboard you are on (see {@link currentArtboard}) or else the page. */
export async function copyCurrentPlaceLink(): Promise<void> {
  const board = currentArtboard();
  if (board && useDocument.getState().canvas.boards[board.path]) await copyArtboardLink(board.path, board.play);
  else await copyPageLink();
}
