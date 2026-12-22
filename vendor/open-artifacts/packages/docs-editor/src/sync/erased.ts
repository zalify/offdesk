/**
 * Suggestions the person's own edit took out whole, by tab, with their records: an undo of that edit puts their words
 * back with their marks, and the write names the suggestion again (the server keeps the same records).
 */
import type { SuggestionInfo } from '@openartifactsai/docs-core';

const byTab = new Map<string, Map<string, SuggestionInfo>>();
const LIMIT = 64;

export function rememberErased(tab: string, id: string, info: SuggestionInfo): void {
  let records = byTab.get(tab);
  if (!records) byTab.set(tab, (records = new Map()));
  records.delete(id);
  records.set(id, info);
  if (records.size > LIMIT) records.delete(records.keys().next().value!);
}

export function forgetErased(tab: string, id: string): void {
  byTab.get(tab)?.delete(id);
}

/** The lookup a write of the tab reads. */
export const erasedIn =
  (tab: string) =>
  (id: string): SuggestionInfo | undefined =>
    byTab.get(tab)?.get(id);
