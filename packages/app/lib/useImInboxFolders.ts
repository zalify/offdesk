import { useCallback, useMemo } from "react";
import {
  EMPTY_CUSTOM_FOLDERS,
  IM_INBOX_COLLAPSED_STORAGE_KEY,
  IM_INBOX_CUSTOM_FOLDERS_STORAGE_KEY,
  assignRowToImInboxFolder,
  createImInboxCustomFolder,
  deleteImInboxCustomFolder,
  loadImInboxCollapsedMap,
  loadImInboxCustomFolders,
  renameImInboxCustomFolder,
  saveImInboxCollapsedMap,
  saveImInboxCustomFolders,
  toggleImInboxCollapsed,
  type ImInboxCollapsedMap,
  type ImInboxCustomFoldersState,
} from "./imInboxFolders";
import { hubPrefsHydrated } from "./hubPrefs";
import { useHubPref } from "./useHubPref";

/** Which groups are folded, in the message list and in the agent list (`team:<group>`). */
export function useImInboxCollapsed(initial?: ImInboxCollapsedMap): {
  collapsedMap: ImInboxCollapsedMap;
  /** `collapsed`: whether it is folded now, for one that starts out folded. */
  toggleCollapsed: (sectionId: string, collapsed?: boolean) => void;
} {
  const [raw] = useHubPref(IM_INBOX_COLLAPSED_STORAGE_KEY);
  const saved = useMemo(() => (raw === null ? {} : loadImInboxCollapsedMap()), [raw]);
  const toggleCollapsed = useCallback((sectionId: string, collapsed?: boolean) => {
    saveImInboxCollapsedMap(
      toggleImInboxCollapsed(loadImInboxCollapsedMap(), sectionId, collapsed),
    );
  }, []);
  return { collapsedMap: raw === null && initial ? initial : saved, toggleCollapsed };
}

export interface ImInboxFoldersApi {
  customFolders: ImInboxCustomFoldersState;
  /** Make a group; with `rowId`, the conversation goes into it. */
  createFolder: (name: string, rowId?: string | null) => void;
  renameFolder: (folderId: string, name: string) => void;
  /** Its conversations go back to the time-ordered list. */
  deleteFolder: (folderId: string) => void;
  assignRow: (rowId: string, folderId: string | null) => void;
}

/**
 * The user's own groups in the message list, kept in the Hub's settings. `initial` stands
 * in while nothing is saved (tests render without a Hub).
 */
export function useImInboxFolders(initial?: ImInboxCustomFoldersState): ImInboxFoldersApi {
  const [raw] = useHubPref(IM_INBOX_CUSTOM_FOLDERS_STORAGE_KEY);
  const saved = useMemo(
    () => (raw === null ? EMPTY_CUSTOM_FOLDERS : loadImInboxCustomFolders()),
    [raw],
  );
  const actions = useMemo(() => {
    const update = (
      change: (prev: ImInboxCustomFoldersState) => ImInboxCustomFoldersState,
    ) => {
      // Written before the Hub's own groups are here, this would replace them
      if (!hubPrefsHydrated()) return;
      const prev = loadImInboxCustomFolders();
      const next = change(prev);
      if (next !== prev) saveImInboxCustomFolders(next);
    };
    return {
      createFolder: (name: string, rowId?: string | null) =>
        update((prev) => {
          const { state, folder } = createImInboxCustomFolder(prev, name);
          return folder && rowId ? assignRowToImInboxFolder(state, rowId, folder.id) : state;
        }),
      renameFolder: (folderId: string, name: string) =>
        update((prev) => renameImInboxCustomFolder(prev, folderId, name)),
      deleteFolder: (folderId: string) =>
        update((prev) => deleteImInboxCustomFolder(prev, folderId)),
      assignRow: (rowId: string, folderId: string | null) =>
        update((prev) => assignRowToImInboxFolder(prev, rowId, folderId)),
    };
  }, []);
  return { customFolders: raw === null && initial ? initial : saved, ...actions };
}
