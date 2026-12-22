/**
 * Rows later parts of the page add to the toolbar's More menu. Rows of one `group` sit together, groups in order with
 * a rule between them, and each group's rows by `order`.
 */

import type { ReactNode } from 'react';
import { create } from 'zustand';

export interface MoreItem {
  id: string;
  group: number;
  order: number;
  render: () => ReactNode;
  /** Whether the row is in the menu, asked as the menu opens; no answer: always. */
  shown?: () => boolean;
  /** How many rows it draws; 1 when not said. */
  rows?: number;
  /** A row the Review tools take in when the menu runs long: lower goes in first. */
  fold?: number;
  /** The Review tools: drawn with the rows they took in. */
  renderFolded?: (folded: readonly MoreItem[]) => ReactNode;
}

export const useMoreItems = create<{ items: readonly MoreItem[] }>()(() => ({ items: [] }));

export function registerMoreItem(item: MoreItem): () => void {
  useMoreItems.setState((state) => ({ items: [...state.items.filter((known) => known.id !== item.id), item] }));
  return () => useMoreItems.setState((state) => ({ items: state.items.filter((known) => known !== item) }));
}

/** The rows in their groups, in order. */
export function moreGroups<T extends Pick<MoreItem, 'group' | 'order'>>(items: readonly T[]): T[][] {
  const groups = new Map<number, T[]>();
  for (const item of [...items].sort((a, b) => a.group - b.group || a.order - b.order)) {
    const rows = groups.get(item.group);
    if (rows === undefined) groups.set(item.group, [item]);
    else rows.push(item);
  }
  return [...groups.values()];
}

/** From this many rows on, the Review tools take in rows (Loop, Watch, Playback speed) to make room. */
export const MORE_FOLD_AT = 12;

/** How many of the foldable rows go into the Review tools when the rest of the menu has `rows` rows. */
export const rowsToFold = (rows: number, foldable: number): number => (rows < MORE_FOLD_AT ? 0 : Math.min(foldable, Math.max(1, rows + 1 - MORE_FOLD_AT)));

/** The rows shown, with those the Review tools take in left out and handed to them. */
export function foldRows<T extends Pick<MoreItem, 'id' | 'rows' | 'fold' | 'renderFolded'>>(shown: readonly T[]): { rows: T[]; folded: T[] } {
  const holder = shown.find((item) => item.renderFolded !== undefined);
  if (holder === undefined) return { rows: [...shown], folded: [] };
  const count = shown.reduce((sum, item) => (item === holder ? sum : sum + (item.rows ?? 1)), 0);
  const foldable = shown.filter((item) => item.fold !== undefined).sort((a, b) => a.fold! - b.fold!);
  const folded = foldable.slice(0, rowsToFold(count, foldable.length));
  return { rows: shown.filter((item) => !folded.includes(item)), folded };
}

/** Groups of the More menu. */
export const MORE_GROUP = { time: 0, playback: 5, board: 7, cover: 8, reading: 10, keys: 20, undo: 30, help: 40 } as const;
