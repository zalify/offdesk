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

/** In the order they show; a conversation is in exactly one. */
export type ImInboxSectionKind = "approval" | "pinned" | "custom" | "recent" | "done";

export interface ImInboxSection {
  id: string;
  title: string;
  kind: ImInboxSectionKind;
  folderId?: string;
  rows: ImInboxRow[];
  unreadCount: number;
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

/**
 * Whether a section's rows are folded away. Only the user's own groups fold, and 已完成, which
 * starts out folded; while searching they all open, so every match shows.
 */
export function isImInboxSectionCollapsed(params: {
  section: Pick<ImInboxSection, "id" | "kind">;
  collapsedMap: Readonly<ImInboxCollapsedMap>;
  query?: string;
}): boolean {
  if (params.section.kind !== "custom" && params.section.kind !== "done") return false;
  if ((params.query ?? "").trim().length > 0) return false;
  return params.collapsedMap[params.section.id] ?? params.section.kind === "done";
}

function makeSection(input: {
  id: string;
  title: string;
  kind: ImInboxSectionKind;
  folderId?: string;
  rows: ImInboxRow[];
}): ImInboxSection {
  let unreadCount = 0;
  for (const row of input.rows) {
    if (row.unread || row.unreadCount > 0) unreadCount += 1;
  }
  return { ...input, unreadCount };
}

/**
 * The message list: what waits for the user, then pinned, then the user's own groups,
 * then everything else by time, and last the side chats that are done. A pinned or grouped
 * conversation that needs the user moves to the top, and goes back to its place once handled.
 */
export function buildImInboxSections(params: {
  rows: readonly ImInboxRow[];
  customFolders?: ImInboxCustomFoldersState | null;
  /** Searching or showing unread only: groups with nothing to show stay out. */
  narrowed?: boolean;
  /** Side chats and subtasks that are done (`doneThreadIds`). */
  doneIds?: ReadonlySet<string>;
  isZh: boolean;
}): ImInboxSection[] {
  const { rows, customFolders, narrowed = false, doneIds, isZh } = params;
  const folders = customFolders?.folders ?? [];
  const assignments = customFolders?.assignments ?? {};

  const approval: ImInboxRow[] = [];
  const pinned: ImInboxRow[] = [];
  const recent: ImInboxRow[] = [];
  const done: ImInboxRow[] = [];
  const byFolder = new Map<string, ImInboxRow[]>(folders.map((f) => [f.id, []]));

  for (const row of rows) {
    if (row.needsApproval) approval.push(row);
    else if (row.pinned) pinned.push(row);
    else if (byFolder.has(assignments[row.id] ?? "")) byFolder.get(assignments[row.id]!)!.push(row);
    else if (doneIds?.has(row.id) && !row.unread) done.push(row);
    else recent.push(row);
  }
  approval.sort((a, b) => b.lastActivityMs - a.lastActivityMs);

  const sections: ImInboxSection[] = [];
  if (approval.length > 0) {
    sections.push(
      makeSection({
        id: "__approval__",
        title: isZh ? "等你拍板" : "Needs you",
        kind: "approval",
        rows: approval,
      }),
    );
  }
  if (pinned.length > 0) {
    sections.push(
      makeSection({
        id: "__pinned__",
        title: isZh ? "置顶" : "Pinned",
        kind: "pinned",
        rows: pinned,
      }),
    );
  }
  for (const folder of folders) {
    const folderRows = byFolder.get(folder.id) ?? [];
    if (folderRows.length === 0 && narrowed) continue;
    sections.push(
      makeSection({
        id: `custom:${folder.id}`,
        title: folder.name,
        kind: "custom",
        folderId: folder.id,
        rows: folderRows,
      }),
    );
  }
  if (recent.length > 0) {
    sections.push(
      makeSection({
        id: "__recent__",
        title: isZh ? "最近" : "Recent",
        kind: "recent",
        rows: recent,
      }),
    );
  }
  if (done.length > 0) {
    sections.push(
      makeSection({
        id: "__done__",
        title: isZh ? "已完成的支线" : "Finished side chats",
        kind: "done",
        rows: done,
      }),
    );
  }
  return sections;
}
