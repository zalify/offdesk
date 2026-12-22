/**
 * Buttons later parts of the page add to the actions bar. `start` items (the storyboard first) lead it; `end` items (Export) follow, ordered by
 * {@link TOOLBAR_ORDER}; full screen and More come next, and `last` items (the panel toggle, then Watch) close the
 * bar, beside the side panel. Comments live in the Shell's header, not here.
 */

import type { ReactNode } from 'react';
import { create } from 'zustand';

export const TOOLBAR_ORDER = { storyboard: 0, tweaks: 10, style: 20, layers: 30, export: 40, watch: 50 } as const;

export interface ToolbarItem {
  id: string;
  side: 'start' | 'end' | 'last';
  order: number;
  /** Its place among its side's items when the bar sits at the bottom, where that differs. */
  orderAtBottom?: number;
  render: () => ReactNode;
}

export const useToolbar = create<{ items: readonly ToolbarItem[] }>()(() => ({ items: [] }));

export function registerToolbarItem(item: ToolbarItem): () => void {
  useToolbar.setState((state) => ({ items: [...state.items.filter((known) => known.id !== item.id), item].sort((a, b) => a.order - b.order) }));
  return () => useToolbar.setState((state) => ({ items: state.items.filter((known) => known !== item) }));
}
