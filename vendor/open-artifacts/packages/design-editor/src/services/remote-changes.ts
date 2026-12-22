/** Someone else's write to the project (the agent, another tab) reached this page: listeners hear of it. */

import { create } from 'zustand';
import { useDocument } from '../state/document.ts';
import { useView } from '../state/view.ts';

const listeners = new Set<() => void>();

export function subscribeRemoteChanges(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function noteRemoteChange(): void {
  for (const listener of listeners) listener();
}

/** Pages whose artboards changed elsewhere while another page was open, until someone opens them. */
export const useChangedPages = create<{ pages: ReadonlySet<string> }>(() => ({ pages: new Set() }));

/** The page an artboard sits on (the first page when it names none). */
function pageOfBoard(path: string): string | null {
  const { canvas } = useDocument.getState();
  if (!canvas.pages.length) return null;
  return canvas.boards[path]?.page ?? canvas.pages[0]!.id;
}

/** An artboard file changed elsewhere: its page is marked unless it is the one open. */
export function noteBoardChangedElsewhere(path: string): void {
  const page = pageOfBoard(path);
  const open = useView.getState().page ?? useDocument.getState().canvas.pages[0]?.id ?? null;
  if (page === null || page === open) return;
  const { pages } = useChangedPages.getState();
  if (!pages.has(page)) useChangedPages.setState({ pages: new Set([...pages, page]) });
}

/** Artboards that arrived with a canvas change made elsewhere mark their pages. */
export function noteCanvasChangedElsewhere(before: Iterable<string>): void {
  const had = new Set(before);
  for (const path of Object.keys(useDocument.getState().canvas.boards)) if (!had.has(path)) noteBoardChangedElsewhere(path);
}

useView.subscribe((state, previous) => {
  if (state.page === previous.page) return;
  const open = state.page ?? useDocument.getState().canvas.pages[0]?.id;
  const { pages } = useChangedPages.getState();
  if (open && pages.has(open)) useChangedPages.setState({ pages: new Set([...pages].filter((page) => page !== open)) });
});
