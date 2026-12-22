/**
 * The pages changed by others while this person looked at another one (see
 * `lib/changed-pages.ts`), for the dots in the pages list. Opening a page
 * clears its dot. People who cannot edit see none.
 *
 * The writes that come in say which items changed; the board's own change,
 * with the content before and after it, says which pages they were on.
 */

import { create } from 'zustand';
import { BOARD_PAGES_PATH, boardPages, elementIdOfPath, pageOf, type BoardContent, type PageId } from '@openartifactsai/whiteboard-core';
import { useCollabPeers } from '../collab/peers.ts';
import { createChangedPages } from '../lib/changed-pages.ts';
import { useBoard } from '../state/board.ts';
import { useAgent } from './agent.ts';
import { maybeSession } from './session.ts';

interface ChangedPagesState {
  pages: ReadonlySet<PageId>;
}

export const useChangedPages = create<ChangedPagesState>()(() => ({ pages: new Set() }));

const FILL_TICK_MS = 1000;
/** A write not seen in the board by then is dropped, ms. */
const WRITE_KEPT_MS = 5000;

/** The pages the items in `ids` are on, before or after a change; and pages that are new after it when `pagesWritten`. */
function touchedPages(before: BoardContent, after: BoardContent, ids: ReadonlySet<string>, pagesWritten: boolean): PageId[] {
  const pages = new Set<PageId>();
  const present = new Set(after.elements.map((element) => element.id));
  const was = new Set(before.elements.map((element) => element.id));
  for (const id of ids) {
    if (present.has(id)) pages.add(pageOf(after, id));
    else if (was.has(id)) pages.add(pageOf(before, id));
  }
  if (pagesWritten) {
    const known = new Set(boardPages(before).map((page) => page.id));
    for (const page of boardPages(after)) if (!known.has(page.id)) pages.add(page.id);
  }
  return [...pages];
}

/** Starts marking the pages the agent changes; returns a function that stops. */
export function startChangedPages(): () => void {
  const session = maybeSession();
  if (!session?.canEdit) return () => undefined;
  const marks = createChangedPages({
    now: () => Date.now(),
    working: () => useAgent.getState().busy && useAgent.getState().waitingForPerson !== true,
    hidden: () => document.visibilityState === 'hidden',
  });
  marks.look();
  let ticking: ReturnType<typeof setInterval> | undefined;
  const keepTicking = (): void => {
    if (!marks.filling() || ticking !== undefined) return;
    ticking = setInterval(() => {
      marks.tick();
      if (marks.filling()) return;
      clearInterval(ticking);
      ticking = undefined;
    }, FILL_TICK_MS);
  };
  const written = new Map<string, number>();
  let pagesWrittenAt = -Infinity;
  const offDb = session.db.onChange((event) => {
    const now = Date.now();
    for (const path of Object.keys(event.changes)) {
      if (path === BOARD_PAGES_PATH) pagesWrittenAt = now;
      const id = elementIdOfPath(path);
      if (id !== undefined) written.set(id, now);
    }
  });
  // Once every listener heard the store's change event, so the agent's writes are known.
  let batch: { before: BoardContent; after: BoardContent } | undefined;
  const flush = (): void => {
    if (batch === undefined) return;
    const { before, after } = batch;
    batch = undefined;
    const now = Date.now();
    for (const [id, at] of written) if (now - at > WRITE_KEPT_MS) written.delete(id);
    const pagesWritten = now - pagesWrittenAt <= WRITE_KEPT_MS && before.pages !== after.pages;
    if (written.size === 0 && !pagesWritten) return;
    const was = new Map(before.elements.map((element) => [element.id, element]));
    const is = new Map(after.elements.map((element) => [element.id, element]));
    const ids = new Set([...written.keys()].filter((id) => was.get(id) !== is.get(id) || pageOf(before, id) !== pageOf(after, id)));
    if (ids.size === 0 && !pagesWritten) return;
    for (const id of ids) written.delete(id);
    if (pagesWritten) pagesWrittenAt = -Infinity;
    const alone = session.room !== null && ![...useCollabPeers.getState().peers.values()].some((peer) => peer.kind === 'person');
    const marked = marks.changed(touchedPages(before, after, ids, pagesWritten), before.elements.length === 0, useBoard.getState().page, alone);
    keepTicking();
    const { pages } = useChangedPages.getState();
    if (marked.some((id) => !pages.has(id))) useChangedPages.setState({ pages: new Set([...pages, ...marked]) });
  };
  const offBoard = useBoard.subscribe((state, previous) => {
    if (state.page !== previous.page) {
      const { pages } = useChangedPages.getState();
      if (pages.has(state.page)) useChangedPages.setState({ pages: new Set([...pages].filter((id) => id !== state.page)) });
    }
    if (state.whole.content === previous.whole.content || previous.status !== 'ready') return;
    if (batch !== undefined) batch.after = state.whole.content;
    else {
      batch = { before: previous.whole.content, after: state.whole.content };
      queueMicrotask(flush);
    }
  });
  const offAgent = useAgent.subscribe((state, previous) => {
    if (state.busy !== previous.busy || state.waitingForPerson !== previous.waitingForPerson) marks.look();
  });
  document.addEventListener('visibilitychange', marks.look);
  return () => {
    offDb();
    offBoard();
    offAgent();
    document.removeEventListener('visibilitychange', marks.look);
    if (ticking !== undefined) clearInterval(ticking);
    written.clear();
    batch = undefined;
    useChangedPages.setState({ pages: new Set() });
  };
}
