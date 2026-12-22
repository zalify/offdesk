/** Tabs the agent wrote to while the person was on another one: marked in the tab list until they are opened. */
import { create } from 'zustand';
import { getDocs, useDocs } from '../app/store.ts';

export const TAB_CHANGED_WORDS = {
  row: (name: string) => `${name}, changed`,
  some: 'A tab has changed',
  elsewhere: (name: string) => `${name}, changes elsewhere`,
} as const;

export const useChangedTabs = create<{ tabs: ReadonlySet<string> }>(() => ({ tabs: new Set<string>() }));

/** Marks `tab` changed by the agent, unless it is the one open. */
export function markTabChanged(tab: string): void {
  if (tab === getDocs().activeTab) return;
  const { tabs } = useChangedTabs.getState();
  if (tabs.has(tab)) return;
  useChangedTabs.setState({ tabs: new Set([...tabs, tab]) });
}

// Opening a tab sees its change.
useDocs.subscribe(state => {
  const { tabs } = useChangedTabs.getState();
  if (state.activeTab && tabs.has(state.activeTab)) useChangedTabs.setState({ tabs: new Set([...tabs].filter(tab => tab !== state.activeTab)) });
});

export const useTabChanged = (tab: string): boolean => useChangedTabs(state => state.tabs.has(tab));
export const useSomeTabChanged = (): boolean => useChangedTabs(state => state.tabs.size > 0);

/** The mark itself: a small dot in the accent colour. */
export const CHANGED_DOT = 'inline-block size-1.5 shrink-0 rounded-full bg-chrome-accent';
