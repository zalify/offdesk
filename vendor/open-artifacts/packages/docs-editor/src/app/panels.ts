/** The panels beside the page: one at a time, so the version list and the comments list take each other's place. */
import type { CommentsView, DocsState } from './store.ts';

type Panels = Pick<DocsState, 'history' | 'comments'>;

/** What else changes when `state` follows `before`: the panel that was open closes when the other one opens. */
export function onePanel(state: Panels, before: Panels): Partial<Panels> | null {
  if (state.history && !before.history && state.comments === 'all') return { comments: 'margin' };
  if (state.comments === 'all' && before.comments !== 'all' && state.history) return { history: false };
  return null;
}

/** What else changes when the comments list opens: whether comments were hidden, to hide them again when it closes. */
export function listOpening(state: Pick<DocsState, 'comments'>, before: Pick<DocsState, 'comments'>): Pick<DocsState, 'listOverHidden'> | null {
  return state.comments === 'all' && before.comments !== 'all' ? { listOverHidden: before.comments === 'hidden' } : null;
}

/** The comments once their list closes: hidden again if the list opened over hidden comments, else beside their words. */
export function afterList(state: Pick<DocsState, 'listOverHidden'>): CommentsView {
  return state.listOverHidden ? 'hidden' : 'margin';
}
