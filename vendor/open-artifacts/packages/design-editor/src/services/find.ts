/**
 * Find in the design (⌘F; Enter or F3 next, ⇧Enter or ⇧F3 previous; ⌘G
 * stays Group): the pure matching is lib/find.ts, the store and the
 * highlighting are `@openartifactsai/editor-kit`. Each match shows its page,
 * selects its element or note and brings it into view; the matched words
 * are highlighted in live artboards and in note text with the CSS Custom
 * Highlight API where the browser has it. Replacements across files share one history step.
 */

import { uiFormat, uiText } from '../i18n/locale.ts';
import { create } from 'zustand';
import { clearFindHighlights, createFind } from '@openartifactsai/editor-kit';
import { parseDcDocument, type PropsSpec, type TemplateModel } from '@openartifactsai/dc';
import { useDocument, type HistoryEntry } from '../state/document.ts';
import { useView } from '../state/view.ts';
import { changeLabels, changeWords, FIND_LIMIT, findMatches, firstMatchFrom, type FindMatch } from '../lib/find.ts';
import type { BoardWords, DisplayRun } from '../lib/find-source.ts';
import { searchText, wordPositions } from '../lib/find-text.ts';
import { displayedWords, paintWords } from './find-paint.ts';
import { templateOf } from './agent.ts';
import { frameOf } from './frames.ts';
import { boardTitleRect, fitRect, revealRect, visibleRect, zoomToBoards } from './viewport.ts';
import { noteBounds } from '../lib/notes.ts';
import { intersects, isLockedObject } from '@openartifactsai/design-core';
import { announce } from './announce.ts';
import { openScreen } from './prototype.ts';

export type { FindMatch } from '../lib/find.ts';

interface FindOptions {
  expanded: boolean;
  capped: boolean;
  matchCase: boolean;
  here: boolean;
  replacement: string;
  feedback: string;
  lastEdit?: HistoryEntry;
}

const defaults: FindOptions = { expanded: false, capped: false, matchCase: false, here: false, replacement: '', feedback: '', lastEdit: undefined };
export const useFindOptions = create<FindOptions>(() => defaults);

const pageIds = (): (string | null)[] => {
  const pages = useDocument.getState().canvas.pages;
  return pages.length ? pages.map((p) => p.id) : [null];
};

const cachedFields = new WeakMap<TemplateModel, PropsSpec | null>();

// When a screen unmounts, remember only its text. Retaining DOM ranges
// would also keep every iframe and its application alive. Never re-use a
// snapshot with a different source or different tweak values.
const screens = new Map<string, { source: string; overrides: BoardWords['overrides']; lines: DisplayRun[][] }>();

function boardWords(path: string): BoardWords {
  const source = useDocument.getState().boards[path]?.source;
  if (!source) return {};
  const model = templateOf(source);
  if (!cachedFields.has(model)) cachedFields.set(model, parseDcDocument(source).props);
  const overrides = useView.getState().overrides[path];
  const live = displayedWords(frameOf(path));
  if (live) {
    screens.set(path, { source, overrides, lines: live });
  } else {
    const last = screens.get(path);
    if (last && (last.source !== source || last.overrides !== overrides)) screens.delete(path);
  }
  return { props: cachedFields.get(model), overrides, rendered: screens.get(path)?.lines };
}

// Keep the starting page while moving through results, including after the
// 1000th occurrence. Changing the query begins again on the page in view.
let anchor: { query: string; page: string | null } | null = null;

/** Navigation is bounded, while Replace all always searches the entire scope. */
function search(query: string, unbounded = false): FindMatch[] {
  const doc = useDocument.getState();
  const { matchCase, here, expanded } = useFindOptions.getState();
  const { screen, page, focused } = useView.getState();
  const visiblePage = (focused ? doc.canvas.boards[focused]?.page : page) ?? pageIds()[0] ?? null;
  if (anchor?.query !== query) anchor = { query, page: visiblePage };
  const matches = findMatches(doc.canvas, path => {
    const source = doc.boards[path]?.source;
    return source == null ? null : templateOf(source);
  }, query, matchCase, {
    boardWords, screens: !!screen || !!focused, page: here ? visiblePage : undefined, firstPage: anchor.page,
    relaxed: !expanded && !unbounded, limit: unbounded ? undefined : FIND_LIMIT + 1,
  });
  if (unbounded) return matches;
  const capped = matches.length > FIND_LIMIT;
  if (useFindOptions.getState().capped !== capped) useFindOptions.setState({ capped });
  return capped ? matches.slice(0, FIND_LIMIT) : matches;
}

let direction: 1 | -1 = 1;
let awaitingFrame: FindMatch | null = null;
let revealWords: FindMatch | null = null;

export function stepFind(delta: 1 | -1): void {
  direction = delta;
  useFind.getState().step(delta);
}

/** Shows a match: its page, its element or note selected and in view. */
function reveal(match: FindMatch, index: number, count: number): void {
  const view = useView.getState();
  awaitingFrame = match.kind === 'element' && !screens.has(match.board) ? match : null;
  revealWords = match.kind === 'element' ? match : null;
  const total = useFindOptions.getState().capped ? `${count}+` : count;
  announce(uiFormat`${index + 1} of ${total}: ${match.text}`);
  if (match.kind === 'element' && (view.screen || view.focused)) {
    if (view.focused) {
      if (match.page !== view.page) view.setPage(match.page);
      if (match.board !== view.focused) view.focus(match.board);
    } else if (match.board !== view.screen?.file) openScreen(match.board);
    return;
  }
  if (match.page !== null && view.page !== match.page) view.setPage(match.page);
  const canvas = useDocument.getState().canvas;
  const seen = visibleRect(useView.getState().camera);
  if (match.kind === 'name') {
    const board = canvas.boards[match.board];
    useView.getState().select({ kind: 'objects', boards: [match.board], notes: [] });
    if (board) revealRect(boardTitleRect(board, useView.getState().camera.zoom));
  } else if (match.kind === 'element') {
    useView.getState().select({ kind: 'elements', board: match.board, items: [{ tid: match.tid, path: match.path, instance: match.instance }] });
    const entry = canvas.boards[match.board];
    if (entry && !intersects(seen, entry)) zoomToBoards([match.board]);
  } else {
    useView.getState().select({ kind: 'objects', boards: [], notes: [match.note] });
    const note = canvas.notes[match.note];
    if (note) {
      const rect = noteBounds(note);
      if (!intersects(seen, rect)) useView.getState().setCamera(fitRect(rect, 160, useView.getState().camera.zoom));
    }
  }
}

/** The find bar's state (`createFind`, `@openartifactsai/editor-kit`). */
export const useFind = createFind<FindMatch>({
  search,
  start(matches) {
    direction = 1;
    const { page, focused, screen, camera } = useView.getState();
    return firstMatchFrom(matches, useDocument.getState().canvas, page, visibleRect(camera), focused ?? screen?.file);
  },
  reveal,
  noResults: () => announce(uiText('No results')),
  onClose() {
    anchor = null;
    screens.clear();
    awaitingFrame = revealWords = null;
    pendingMove = null;
    useView.getState().setFindOpen(false);
    clearHighlights();
    useFindOptions.setState(defaults);
    if (document.activeElement?.closest('[data-focus-region="find"]')) {
      document.querySelector<HTMLElement>('[data-canvas-surface]')?.focus({ preventScroll: true });
    }
  },
});

/* -------------------------------------------------------------------------- */
/* Highlights                                                                  */
/* -------------------------------------------------------------------------- */

/** Documents highlights are drawn in: this window (note text) and each live artboard. */
function documents(): { doc: Document; board: string | null }[] {
  const out: { doc: Document; board: string | null }[] = [{ doc: document, board: null }];
  for (const path of Object.keys(useDocument.getState().canvas.boards)) {
    try {
      const doc = frameOf(path)?.contentDocument;
      if (doc) out.push({ doc, board: path });
    } catch {
      // A frame of another origin cannot be read.
    }
  }
  return out;
}

/**
 * A fixed-size frame may boot before its template mounts and never resize.
 * Wake the search once live text can replace the source matches. A layout
 * tick refreshes the highlights even if the matches themselves are unchanged.
 */
export function watchPendingBoards(): () => void {
  const pending: MutationObserver[] = [];
  for (const { doc, board } of documents()) {
    if (!board || doc.body?.querySelector('[data-dc-tpl]')) continue;
    const observer = new MutationObserver(() => {
      if (!doc.body?.querySelector('[data-dc-tpl]')) return;
      observer.disconnect();
      useView.getState().tick();
    });
    observer.observe(doc, { subtree: true, childList: true });
    pending.push(observer);
  }
  return () => pending.forEach(observer => observer.disconnect());
}

/** Removes the find highlights everywhere. */
export function clearHighlights(): void {
  for (const { doc } of documents()) clearFindHighlights(doc);
}

/** Highlights the query in live artboards and note text; the current match gets the stronger color. */
export function highlightMatches(query: string, current: FindMatch | undefined): void {
  const { matchCase, here, expanded } = useFindOptions.getState();
  const { screen, page, focused } = useView.getState();
  const { canvas } = useDocument.getState();
  for (const { doc, board } of documents()) {
    const excluded = screen || focused ? board !== (focused ?? screen?.file) :
      board && here && (canvas.boards[board]?.page ?? pageIds()[0]) !== (page ?? pageIds()[0]);
    if (excluded) clearFindHighlights(doc);
    else {
      const range = paintWords(doc, board, query, matchCase, !expanded, current);
      if (!board || !range || current?.kind !== 'element' || current.board !== board) continue;
      const rect = range.getBoundingClientRect();
      if (!rect.width || !rect.height || !revealWords || !sameLocation(revealWords, current)) continue;
      revealWords = null;
      if (focused || screen || useView.getState().playing === board) {
        if (rect.top < 0 || rect.bottom > doc.documentElement.clientHeight || rect.left < 0 || rect.right > doc.documentElement.clientWidth) {
          range.startContainer.parentElement?.scrollIntoView({ block: 'center', inline: 'nearest' });
        }
      } else {
        const box = canvas.boards[board];
        if (box) revealRect({ x: box.x + rect.x, y: box.y + rect.y, w: rect.width, h: rect.height });
      }
    }
  }
}

/** Opens the find bar, or focuses it again. */
export function openFind(replace = false): void {
  if (replace && !useDocument.getState().readOnly) useFindOptions.setState({ expanded: true });
  useView.getState().setFindOpen(true);
  window.dispatchEvent(new Event('open-artifacts-design:focus-find'));
}

// A frame can still display the old text after the transaction. Move once
// the results actually change. Stepping, editing the query or undoing in
// the meantime cancels the move, even if the new query has the same text.
let pendingMove: { matches: FindMatch[]; edit: HistoryEntry; to: number } | null = null;

function moveAfterEdit(result: FindMatch[], to: number): void {
  const index = result.length ? to % result.length : -1;
  useFind.setState({ matches: result, index });
  if (index !== -1) reveal(result[index]!, index, result.length);
}

/** Refresh in place when another edit changes the results, without stealing the selection. */
export function refreshMatches(): void {
  const { query, index, matches } = useFind.getState();
  if (!query.trim()) return;
  const next = search(query);
  if (pendingMove && (matches !== pendingMove.matches || useFindOptions.getState().lastEdit !== pendingMove.edit ||
      useDocument.getState().undo.at(-1) !== pendingMove.edit)) pendingMove = null;
  const active = matches[index];
  const arrived = active?.kind === 'element' && active === awaitingFrame && screens.has(active.board);
  if (arrived) awaitingFrame = null;
  if (matches.length === next.length && matches.every((match, i) => sameMatch(match, next[i]))) return;
  if (pendingMove) {
    const { to } = pendingMove;
    pendingMove = null;
    moveAfterEdit(next, to);
    return;
  }
  const keep = active && next.findIndex(m => sameLocation(active, m));
  if (arrived && keep === -1 && next.length) {
    // A previously unmounted board may have hidden the matching branch.
    // Continue in the requested direction and keep the live result in the
    // index, so stepping back won't rediscover the same hidden words.
    const at = (index + (direction < 0 ? -1 : 0) + next.length) % next.length;
    useFind.setState({ matches: next, index: at });
    reveal(next[at]!, at, next.length);
    return;
  }
  const position = keep !== undefined && keep >= 0 ? keep : next.length ? Math.max(0, Math.min(index, next.length - 1)) : -1;
  useFind.setState({ matches: next, index: position });
}

function sameMatch(a: FindMatch, b?: FindMatch): boolean {
  return !!b && a.text === b.text && a.occurrence === b.occurrence && a.line === b.line && sameLocation(a, b);
}

function sameLocation(a: FindMatch, b: FindMatch): boolean {
  if (a.page !== b.page || a.at !== b.at) return false;
  if (a.kind === 'note') return b.kind === 'note' && a.note === b.note && a.line === b.line;
  if (a.kind === 'name') return b.kind === 'name' && a.board === b.board;
  return b.kind === 'element' && a.board === b.board && a.tid === b.tid && a.instance === b.instance && a.path.join('.') === b.path.join('.');
}

export function replaceMatches(all: boolean): void {
  const doc = useDocument.getState();
  const { replacement, matchCase } = useFindOptions.getState();
  const { matches, index, query } = useFind.getState();
  const word = searchText(query);
  if (!word || doc.readOnly || !matches.length) return;
  const fresh = search(query, true);
  const current = matches[index];
  const one = current && fresh.find(match => sameMatch(current, match));
  const targets = all ? fresh : one ? [one] : [];
  const files = new Map<string, FindMatch[]>();
  for (const match of targets) {
    if (match.kind !== 'element') continue;
    if (!files.has(match.board)) files.set(match.board, []);
    files.get(match.board)!.push(match);
  }
  let changed = 0;
  doc.transact(() => {
    for (const [path, hits] of files) {
      const source = doc.boards[path]?.source;
      const entry = doc.canvas.boards[path];
      if (!source || !entry || (entry.frameless && isLockedObject(entry))) continue;
      const { edits, defaults, count } = changeWords(templateOf(source), hits, query, matchCase, replacement, boardWords(path));
      if (!count || !doc.editBoard(path, { kind: 'words', edits, defaults })) continue;
      changed += count;
      const { overrides } = useView.getState();
      if (defaults.length && overrides[path]) {
        const remaining = { ...overrides[path] };
        for (const { field } of defaults) delete remaining[field];
        useView.setState({ overrides: { ...overrides, [path]: remaining } });
      }
    }
    doc.updateCanvas(canvas => {
      const update = changeLabels(canvas, targets, word, matchCase, replacement);
      changed += update.count;
      return update.canvas;
    });
  }, { label: uiText('Replace') });
  const left = Math.max(1, targets.length) - changed;
  const feedback = [
    !changed ? '' : changed === 1 ? uiFormat`Replaced ${changed} match.` : uiFormat`Replaced ${changed} matches.`,
    !left ? '' : left === 1 ? uiFormat`${left} match can\u2019t be changed here.` : uiFormat`${left} matches can\u2019t be changed here.`,
  ].filter(Boolean).join(' ');
  const lastEdit = changed ? useDocument.getState().undo.at(-1) : undefined;
  useFindOptions.setState({ feedback, lastEdit });
  const advance = !changed ? 1 : wordPositions(searchText(replacement), word, matchCase).length;
  const to = all ? 0 : Math.max(0, index) + advance;
  pendingMove = files.size && lastEdit ? { matches, edit: lastEdit, to } : null;
  if (pendingMove) refreshMatches();
  else moveAfterEdit(search(query), to);
  announce(feedback);
}
