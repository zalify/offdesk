import type { ImInboxRow } from "@/lib/imInboxModel";
import { hubPrefsStorage, setHubPrefLegacyMerger } from "@/lib/hubPrefs";

// Both are preferences in the Hub's settings (lib/hubPrefs.ts): the same groups, folded
// the same way, on every device. Read and change them through `useImInboxFolders`.
export const IM_INBOX_COLLAPSED_STORAGE_KEY = "odk:im-inbox-collapsed:v1";
export const IM_INBOX_CUSTOM_FOLDERS_STORAGE_KEY =
  "odk:im-inbox-custom-folders:v1";

export type ImInboxCollapsedMap = Record<string, boolean>;

export interface ImInboxCustomFolder {
  id: string;
  name: string;
}

export interface ImInboxCustomFoldersState {
  folders: ImInboxCustomFolder[];
  assignments: Record<string, string>;
}

/** Which conversations the list shows: all, those with something new, or one of the person's groups. */
export type InboxFilter = "all" | "unread" | `folder:${string}`;

/** The message list from the top down. Under `all`, pinned chats live in `pins` only (not duplicated in `rows`). */
export interface ImInboxView {
  /** In the person's own order. */
  pins: ImInboxRow[];
  /** What waits for the person, newest first. */
  waiting: ImInboxRow[];
  /** One list, newest first. Under `all`, excludes pinned rows (rendered in `pins`). */
  rows: ImInboxRow[];
  /** Side chats that are done, folded away at the end. */
  done: ImInboxRow[];
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export const EMPTY_CUSTOM_FOLDERS: ImInboxCustomFoldersState = {
  folders: [],
  assignments: {},
};

export function loadImInboxCollapsedMap(
  store: StorageLike = hubPrefsStorage,
): ImInboxCollapsedMap {
  try {
    const raw = store.getItem(IM_INBOX_COLLAPSED_STORAGE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {};
    }
    const result: ImInboxCollapsedMap = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === "boolean") {
        result[k] = v;
      }
    }
    return result;
  } catch {
    return {};
  }
}

export function saveImInboxCollapsedMap(
  map: ImInboxCollapsedMap,
  store: StorageLike = hubPrefsStorage,
): void {
  store.setItem(IM_INBOX_COLLAPSED_STORAGE_KEY, JSON.stringify(map));
}

export function toggleImInboxCollapsed(
  map: Readonly<ImInboxCollapsedMap>,
  sectionId: string,
  /** Whether it is folded now, for one that starts out folded. */
  collapsed = Boolean(map[sectionId]),
): ImInboxCollapsedMap {
  return { ...map, [sectionId]: !collapsed };
}

export function sanitizeCustomFoldersState(
  raw: unknown,
): ImInboxCustomFoldersState {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { folders: [], assignments: {} };
  }
  const obj = raw as Record<string, unknown>;
  const rawFolders = Array.isArray(obj.folders) ? obj.folders : [];
  const folders: ImInboxCustomFolder[] = [];
  const seenIds = new Set<string>();

  for (const item of rawFolders) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const rec = item as Record<string, unknown>;
    const id = typeof rec.id === "string" ? rec.id.trim() : "";
    const name = typeof rec.name === "string" ? rec.name.trim() : "";
    if (!id || !name || seenIds.has(id)) continue;
    seenIds.add(id);
    folders.push({ id, name });
  }

  const assignments: Record<string, string> = {};
  if (
    obj.assignments &&
    typeof obj.assignments === "object" &&
    !Array.isArray(obj.assignments)
  ) {
    for (const [rowId, folderId] of Object.entries(
      obj.assignments as Record<string, unknown>,
    )) {
      const cleanRowId = rowId.trim();
      const cleanFolderId = typeof folderId === "string" ? folderId.trim() : "";
      if (cleanRowId && cleanFolderId && seenIds.has(cleanFolderId)) {
        assignments[cleanRowId] = cleanFolderId;
      }
    }
  }

  return { folders, assignments };
}

export function loadImInboxCustomFolders(
  store: StorageLike = hubPrefsStorage,
): ImInboxCustomFoldersState {
  try {
    const raw = store.getItem(IM_INBOX_CUSTOM_FOLDERS_STORAGE_KEY);
    if (!raw) return { folders: [], assignments: {} };
    return sanitizeCustomFoldersState(JSON.parse(raw));
  } catch {
    return { folders: [], assignments: {} };
  }
}

export function saveImInboxCustomFolders(
  state: ImInboxCustomFoldersState,
  store: StorageLike = hubPrefsStorage,
): void {
  store.setItem(
    IM_INBOX_CUSTOM_FOLDERS_STORAGE_KEY,
    JSON.stringify(sanitizeCustomFoldersState(state)),
  );
}

/**
 * Put a device's own groups (kept in its browser by older versions) together with the
 * Hub's: groups of the same name become one, and the Hub wins where both placed a chat.
 */
export function mergeImInboxCustomFolders(
  hub: ImInboxCustomFoldersState,
  device: ImInboxCustomFoldersState,
): ImInboxCustomFoldersState {
  const folders = [...hub.folders];
  const idByName = new Map(folders.map((f) => [f.name, f.id]));
  const usedIds = new Set(folders.map((f) => f.id));
  const hubIdFor = new Map<string, string>();
  for (const folder of device.folders) {
    let id = idByName.get(folder.name);
    if (!id) {
      id = usedIds.has(folder.id) ? generateFolderId(usedIds) : folder.id;
      folders.push({ id, name: folder.name });
      idByName.set(folder.name, id);
      usedIds.add(id);
    }
    hubIdFor.set(folder.id, id);
  }
  const assignments: Record<string, string> = {};
  for (const [rowId, folderId] of Object.entries(device.assignments)) {
    const id = hubIdFor.get(folderId);
    if (id) assignments[rowId] = id;
  }
  return { folders, assignments: { ...assignments, ...hub.assignments } };
}

setHubPrefLegacyMerger(IM_INBOX_CUSTOM_FOLDERS_STORAGE_KEY, (hub, device) => {
  const parse = (raw: string) => {
    try {
      return sanitizeCustomFoldersState(JSON.parse(raw));
    } catch {
      return EMPTY_CUSTOM_FOLDERS;
    }
  };
  const deviceState = parse(device);
  if (deviceState.folders.length === 0) return hub;
  return JSON.stringify(mergeImInboxCustomFolders(parse(hub), deviceState));
});

function generateFolderId(existingIds: ReadonlySet<string>): string {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const candidate = `f-${Date.now().toString(36)}-${Math.random()
      .toString(36)
      .slice(2, 6)}`;
    if (!existingIds.has(candidate)) return candidate;
  }
  return `f-${existingIds.size + 1}`;
}

export function createImInboxCustomFolder(
  state: ImInboxCustomFoldersState,
  rawName: string,
  explicitId?: string,
): { state: ImInboxCustomFoldersState; folder: ImInboxCustomFolder | null } {
  const name = rawName.trim();
  if (!name) return { state, folder: null };
  const existingIds = new Set(state.folders.map((f) => f.id));
  const id =
    explicitId && explicitId.trim() && !existingIds.has(explicitId.trim())
      ? explicitId.trim()
      : generateFolderId(existingIds);
  const folder: ImInboxCustomFolder = { id, name };
  return {
    folder,
    state: {
      folders: [...state.folders, folder],
      assignments: { ...state.assignments },
    },
  };
}

export function renameImInboxCustomFolder(
  state: ImInboxCustomFoldersState,
  folderId: string,
  rawNextName: string,
): ImInboxCustomFoldersState {
  const name = rawNextName.trim();
  if (!name) return state;
  let changed = false;
  const folders = state.folders.map((folder) => {
    if (folder.id !== folderId) return folder;
    if (folder.name === name) return folder;
    changed = true;
    return { ...folder, name };
  });
  if (!changed) return state;
  return {
    folders,
    assignments: { ...state.assignments },
  };
}

export function deleteImInboxCustomFolder(
  state: ImInboxCustomFoldersState,
  folderId: string,
): ImInboxCustomFoldersState {
  const folders = state.folders.filter((f) => f.id !== folderId);
  if (folders.length === state.folders.length) return state;
  const assignments: Record<string, string> = {};
  for (const [rowId, assignedId] of Object.entries(state.assignments)) {
    if (assignedId !== folderId) {
      assignments[rowId] = assignedId;
    }
  }
  return { folders, assignments };
}

export function assignRowToImInboxFolder(
  state: ImInboxCustomFoldersState,
  rowId: string,
  folderId: string | null,
): ImInboxCustomFoldersState {
  const cleanRowId = rowId.trim();
  if (!cleanRowId) return state;
  const nextAssignments = { ...state.assignments };
  if (!folderId) {
    if (!(cleanRowId in nextAssignments)) return state;
    delete nextAssignments[cleanRowId];
    return {
      folders: state.folders,
      assignments: nextAssignments,
    };
  }
  const folderExists = state.folders.some((f) => f.id === folderId);
  if (!folderExists) return state;
  if (nextAssignments[cleanRowId] === folderId) return state;
  nextAssignments[cleanRowId] = folderId;
  return {
    folders: state.folders,
    assignments: nextAssignments,
  };
}

export const folderFilter = (folderId: string): InboxFilter => `folder:${folderId}`;

const byTime = (a: ImInboxRow, b: ImInboxRow) => b.lastActivityMs - a.lastActivityMs;

const isNew = (row: ImInboxRow) => row.unread || row.unreadCount > 0;

/** `rows` come with the pinned ones first, in their order (`buildImInboxRows`). */
export function buildImInboxView(params: {
  rows: readonly ImInboxRow[];
  customFolders?: ImInboxCustomFoldersState | null;
  filter?: InboxFilter;
  /** Looks through everything, whatever the filter. */
  searching?: boolean;
  /** Side chats and subtasks that are done (`doneThreadIds`). */
  doneIds?: ReadonlySet<string>;
}): ImInboxView {
  const { rows, customFolders, filter = "all", searching = false, doneIds } = params;
  const assignments = customFolders?.assignments ?? {};
  const sorted = [...rows].sort(byTime);
  const pins = rows.filter((row) => row.pinned);
  const waiting = sorted.filter((row) => row.needsApproval);
  if (searching) return { pins, waiting, rows: sorted, done: [] };
  if (filter === "unread") {
    return { pins, waiting, rows: sorted.filter((r) => isNew(r) || r.needsApproval), done: [] };
  }
  if (filter !== "all") {
    const folderId = filter.slice("folder:".length);
    return { pins, waiting, rows: sorted.filter((r) => assignments[r.id] === folderId), done: [] };
  }
  const folderIds = new Set(customFolders?.folders.map((f) => f.id));
  const isDone = (row: ImInboxRow) =>
    Boolean(doneIds?.has(row.id)) &&
    !isNew(row) &&
    !row.needsApproval &&
    !row.pinned &&
    !folderIds.has(assignments[row.id] ?? "");
  return {
    pins,
    waiting,
    rows: sorted.filter((row) => !row.pinned && !isDone(row)),
    done: sorted.filter(isDone),
  };
}
