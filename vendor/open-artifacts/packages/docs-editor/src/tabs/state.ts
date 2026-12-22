/** What the tab list is doing: which tab is being renamed or deleted, what is folded, and a write in flight. */
import { create } from 'zustand';

export interface Renaming {
  id: string;
  draft: string;
}

export interface TabsUiState {
  /** The tab picker's list is open. */
  pickerOpen: boolean;
  renaming: Renaming | null;
  /** The tab whose delete is being confirmed. */
  deleting: string | null;
  /** The list of deleted tabs (to restore one) is open. */
  deletedOpen: boolean;
  /** A second tab created here, pending the end of naming it and closing the picker. */
  secondTab: string | null;
  /** Which tab has its outline open in the pinned list. */
  outlineTab: string | null;
  /** Subtabs start expanded. The outline can be folded independently of them. */
  expanded: Record<string, boolean>;
  /** A tab write is on its way: the list's actions wait for it. */
  busy: boolean;
  /** The last write that failed, in words. */
  error: string | null;
}

export const useTabsUi = create<TabsUiState>(() => ({
  pickerOpen: false,
  renaming: null,
  deleting: null,
  deletedOpen: false,
  secondTab: null,
  outlineTab: null,
  expanded: {},
  busy: false,
  error: null,
}));

export const setTabsUi = useTabsUi.setState;
export const getTabsUi = useTabsUi.getState;

/** Opens a row so its subtabs show. */
export const expandRow = (id: string) => setTabsUi(state => (state.expanded[id] === false ? { expanded: { ...state.expanded, [id]: true } } : state));

/** Keep the pinned outline and folded branches per document in this browser. */
export function rememberTabFolds(doc: string): () => void {
  const key = 'docs.tabs.folds.' + doc;
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? '{}');
    const ids = Array.isArray(saved.closed) ? saved.closed.filter((id: unknown) => typeof id === 'string') : [];
    setTabsUi({
      expanded: Object.fromEntries(ids.map((id: string) => [id, false])),
      outlineTab: typeof saved.outline === 'string' ? saved.outline : null,
    });
  } catch {
    // A malformed or unavailable preference leaves the tree at its default.
  }
  return useTabsUi.subscribe(({ expanded, outlineTab }, previous) => {
    if (previous.expanded === expanded && previous.outlineTab === outlineTab) return;
    const closed = Object.keys(expanded).filter(id => !expanded[id]);
    try {
      if (!closed.length && !outlineTab) localStorage.removeItem(key);
      else localStorage.setItem(key, JSON.stringify({ closed, outline: outlineTab }));
    } catch {
      // The tree still works for the visit with browser storage disabled.
    }
  });
}
