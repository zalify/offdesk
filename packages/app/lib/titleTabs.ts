// The desktop title bar is the app's page switcher: 助理 · 终端 · one tab per open Artifact.
// Pure helpers for the Artifact tab list; the base page (助理/终端) stays in assistantModel.

import type { DraftInfo } from "@/lib/api";
import type { AppPage } from "@/lib/assistantModel";

/** Page ids: a base page, or one Artifact's own page. */
export type PageId = AppPage | { artifact: string };

export const MAX_ARTIFACT_TABS = 6;

export function isArtifactPage(page: PageId): page is { artifact: string } {
  return typeof page === "object";
}

export interface ArtifactTabsState {
  /** Open tabs, oldest first. */
  tabs: DraftInfo[];
  /** The Artifact whose page is showing; null while a base page (助理/终端) is. */
  activeId: string | null;
  /** The most recently opened or activated Artifact (what the status line re-opens). */
  recentId: string | null;
}

export const EMPTY_ARTIFACT_TABS: ArtifactTabsState = { tabs: [], activeId: null, recentId: null };

/**
 * Open (or re-activate) an Artifact's tab. A draft already open keeps its slot and takes the new
 * content; a 7th tab evicts the oldest one that is not active and not the new one.
 */
export function openArtifactTab(
  state: ArtifactTabsState,
  draft: DraftInfo,
  cap = MAX_ARTIFACT_TABS,
  protectedIds: readonly string[] = [],
): ArtifactTabsState {
  const exists = state.tabs.some((t) => t.id === draft.id);
  let tabs = exists ? state.tabs.map((t) => (t.id === draft.id ? draft : t)) : [...state.tabs, draft];
  while (tabs.length > cap) {
    const victim = tabs.find((t) => t.id !== draft.id && t.id !== state.activeId && !protectedIds.includes(t.id));
    if (!victim) break;
    tabs = tabs.filter((t) => t.id !== victim.id);
  }
  return { tabs, activeId: draft.id, recentId: draft.id };
}

/** Close a tab. Closing the active one hands the page back to the base page (activeId null). */
export function closeArtifactTab(state: ArtifactTabsState, id: string): ArtifactTabsState {
  if (!state.tabs.some((t) => t.id === id)) return state;
  const tabs = state.tabs.filter((t) => t.id !== id);
  return {
    tabs,
    activeId: state.activeId === id ? null : state.activeId,
    recentId: state.recentId === id ? (tabs[tabs.length - 1]?.id ?? null) : state.recentId,
  };
}

/** Show a base page: no Artifact is active any more (open tabs stay). */
export function showBasePage(state: ArtifactTabsState): ArtifactTabsState {
  return state.activeId === null ? state : { ...state, activeId: null };
}

/** Activate an already-open tab; unknown ids are ignored. */
export function activateArtifactTab(state: ArtifactTabsState, id: string): ArtifactTabsState {
  if (!state.tabs.some((t) => t.id === id)) return state;
  return { ...state, activeId: id, recentId: id };
}

/** A live draft update (hot reload, restore): refresh the tab's draft in place. */
export function updateArtifactTabDraft(state: ArtifactTabsState, draft: DraftInfo): ArtifactTabsState {
  if (!state.tabs.some((t) => t.id === draft.id)) return state;
  return { ...state, tabs: state.tabs.map((t) => (t.id === draft.id ? draft : t)) };
}
