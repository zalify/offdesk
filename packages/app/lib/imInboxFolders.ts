import {
  formatBotDueCountdown,
  summarizeBotDueGroup,
} from "@/lib/botDueStatus";
import {
  humanizeImStatus,
  type ImInboxFilter,
  type ImInboxRow,
} from "@/lib/imInboxModel";
import { ORG_OVERVIEW_SCOPE_ID, type UnifiedSpace } from "@/lib/unifiedSpaces";
import type { PrecisionAgentMember } from "@/components/PrecisionDesktopShell.web";

export const IM_INBOX_VIEW_MODE_STORAGE_KEY = "odk:im-inbox-view-mode:v1";
export const IM_INBOX_COLLAPSED_STORAGE_KEY = "odk:im-inbox-collapsed:v1";
export const IM_INBOX_CUSTOM_FOLDERS_STORAGE_KEY =
  "odk:im-inbox-custom-folders:v1";
export const IM_INBOX_FOLDERS_SYNC_EVENT = "odk:im-inbox-folders-sync";

export type ImInboxViewMode = "stream" | "grouped";
export type ImInboxCollapsedMap = Record<string, boolean>;

export interface ImInboxCustomFolder {
  id: string;
  name: string;
}

export interface ImInboxCustomFoldersState {
  folders: ImInboxCustomFolder[];
  assignments: Record<string, string>;
}

export type ImInboxSectionKind =
  | "pinned"
  | "custom"
  | "space"
  | "botgroup"
  | "groups"
  | "recent"
  | "other";

export interface ImInboxSection {
  id: string;
  title: string;
  kind: ImInboxSectionKind;
  color?: string;
  folderId?: string;
  rows: ImInboxRow[];
  onlineCount: number;
  unreadCount: number;
  approvalCount: number;
  workingCount: number;
  dueUrgentCount: number;
  overdueCount: number;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export const EMPTY_CUSTOM_FOLDERS: ImInboxCustomFoldersState = {
  folders: [],
  assignments: {},
};

function resolveStorage(explicit?: StorageLike | null): StorageLike | null {
  if (explicit) return explicit;
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage ?? null;
  } catch {
    return null;
  }
}

function notifySync(key: string): void {
  if (typeof window === "undefined") return;
  try {
    window.dispatchEvent(
      new CustomEvent(IM_INBOX_FOLDERS_SYNC_EVENT, { detail: { key } }),
    );
  } catch {
    // Ignore event errors in restricted WebViews
  }
}

export function loadImInboxViewMode(
  storage?: StorageLike | null,
): ImInboxViewMode {
  const store = resolveStorage(storage);
  if (!store) return "stream";
  try {
    const raw = store.getItem(IM_INBOX_VIEW_MODE_STORAGE_KEY);
    return raw === "grouped" ? "grouped" : "stream";
  } catch {
    return "stream";
  }
}

export function saveImInboxViewMode(
  mode: ImInboxViewMode,
  storage?: StorageLike | null,
): void {
  const store = resolveStorage(storage);
  if (!store) return;
  try {
    store.setItem(IM_INBOX_VIEW_MODE_STORAGE_KEY, mode);
    if (!storage) notifySync(IM_INBOX_VIEW_MODE_STORAGE_KEY);
  } catch {
    // Ignore quota/sandboxed storage errors
  }
}

export function loadImInboxCollapsedMap(
  storage?: StorageLike | null,
): ImInboxCollapsedMap {
  const store = resolveStorage(storage);
  if (!store) return {};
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
  storage?: StorageLike | null,
): void {
  const store = resolveStorage(storage);
  if (!store) return;
  try {
    store.setItem(IM_INBOX_COLLAPSED_STORAGE_KEY, JSON.stringify(map));
    if (!storage) notifySync(IM_INBOX_COLLAPSED_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

export function toggleImInboxCollapsed(
  map: Readonly<ImInboxCollapsedMap>,
  sectionId: string,
): ImInboxCollapsedMap {
  return {
    ...map,
    [sectionId]: !Boolean(map[sectionId]),
  };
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
  storage?: StorageLike | null,
): ImInboxCustomFoldersState {
  const store = resolveStorage(storage);
  if (!store) return { folders: [], assignments: {} };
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
  storage?: StorageLike | null,
): void {
  const store = resolveStorage(storage);
  if (!store) return;
  try {
    store.setItem(
      IM_INBOX_CUSTOM_FOLDERS_STORAGE_KEY,
      JSON.stringify(sanitizeCustomFoldersState(state)),
    );
    if (!storage) notifySync(IM_INBOX_CUSTOM_FOLDERS_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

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
 * Smart search override: while searching (`query.trim().length > 0`), every
 * section behaves as expanded so matching rows are immediately visible.
 */
export function isImInboxSectionCollapsed(params: {
  sectionId: string;
  collapsedMap: Readonly<ImInboxCollapsedMap>;
  query?: string;
}): boolean {
  if ((params.query ?? "").trim().length > 0) return false;
  return Boolean(params.collapsedMap[params.sectionId]);
}

function summarizeSectionRows(rows: readonly ImInboxRow[]): {
  onlineCount: number;
  unreadCount: number;
  approvalCount: number;
  workingCount: number;
  dueUrgentCount: number;
  overdueCount: number;
} {
  let onlineCount = 0;
  let unreadCount = 0;
  let approvalCount = 0;
  let workingCount = 0;
  let dueUrgentCount = 0;
  let overdueCount = 0;

  for (const row of rows) {
    if (row.statusTone !== "sleep" && row.statusTone !== "error") {
      onlineCount += 1;
    }
    if (row.unread || row.unreadCount > 0) {
      unreadCount += 1;
    }
    if (row.needsApproval) {
      approvalCount += 1;
    }
    if (
      row.working ||
      row.statusTone === "working" ||
      row.statusTone === "waking"
    ) {
      workingCount += 1;
    }
    if (row.dueBadge?.tone === "overdue") {
      overdueCount += 1;
      dueUrgentCount += 1;
    } else if (row.dueBadge?.tone === "soon") {
      dueUrgentCount += 1;
    }
  }

  return {
    onlineCount,
    unreadCount,
    approvalCount,
    workingCount,
    dueUrgentCount,
    overdueCount,
  };
}

function makeSection(input: {
  id: string;
  title: string;
  kind: ImInboxSectionKind;
  color?: string;
  folderId?: string;
  rows: ImInboxRow[];
}): ImInboxSection {
  return {
    id: input.id,
    title: input.title,
    kind: input.kind,
    ...(input.color ? { color: input.color } : {}),
    ...(input.folderId ? { folderId: input.folderId } : {}),
    rows: input.rows,
    ...summarizeSectionRows(input.rows),
  };
}

function resolveSpaceForRow(
  row: ImInboxRow,
  unifiedSpaces: readonly UnifiedSpace[],
): UnifiedSpace | null {
  const rowSpaceId = row.spaceId?.trim();
  if (!rowSpaceId) return null;
  for (const sp of unifiedSpaces) {
    if (
      sp.id === rowSpaceId ||
      (sp.localSpaceId && sp.localSpaceId === rowSpaceId) ||
      (sp.cloudListId && sp.cloudListId === rowSpaceId)
    ) {
      return sp;
    }
  }
  return null;
}

function findActiveSpace(
  activeSpaceId: string | null | undefined,
  unifiedSpaces: readonly UnifiedSpace[],
): UnifiedSpace | null {
  const id = activeSpaceId?.trim();
  if (!id || id === ORG_OVERVIEW_SCOPE_ID) return null;
  return (
    unifiedSpaces.find(
      (sp) => sp.id === id || sp.localSpaceId === id || sp.cloudListId === id,
    ) ?? null
  );
}

export function buildImInboxSections(params: {
  rows: readonly ImInboxRow[];
  viewMode: ImInboxViewMode;
  customFolders?: ImInboxCustomFoldersState | null;
  unifiedSpaces?: readonly UnifiedSpace[];
  activeSpaceId?: string | null;
  filter?: ImInboxFilter;
  query?: string;
  isZh: boolean;
}): ImInboxSection[] {
  const {
    rows,
    viewMode,
    customFolders,
    unifiedSpaces = [],
    activeSpaceId = null,
    filter = "all",
    query = "",
    isZh,
  } = params;

  const sections: ImInboxSection[] = [];
  const pinnedRows: ImInboxRow[] = [];
  const unpinnedRows: ImInboxRow[] = [];

  for (const row of rows) {
    if (row.pinned) {
      pinnedRows.push(row);
    } else {
      unpinnedRows.push(row);
    }
  }

  // 1. Pinned section always first when non-empty
  if (pinnedRows.length > 0) {
    sections.push(
      makeSection({
        id: "__pinned__",
        title: isZh ? "置顶主线" : "Pinned",
        kind: "pinned",
        rows: pinnedRows,
      }),
    );
  }

  // 2. Partition unpinned rows into user-created custom folders vs remaining
  const folders = customFolders?.folders ?? [];
  const assignments = customFolders?.assignments ?? {};
  const folderBuckets = new Map<string, ImInboxRow[]>();
  for (const folder of folders) {
    folderBuckets.set(folder.id, []);
  }

  const remainingUnpinned: ImInboxRow[] = [];
  for (const row of unpinnedRows) {
    const targetFolderId = assignments[row.id];
    const bucket = targetFolderId ? folderBuckets.get(targetFolderId) : undefined;
    if (bucket) {
      bucket.push(row);
    } else {
      remainingUnpinned.push(row);
    }
  }

  const showEmptyCustomFolders =
    filter === "all" && query.trim().length === 0;

  for (const folder of folders) {
    const bucket = folderBuckets.get(folder.id) ?? [];
    if (bucket.length > 0 || showEmptyCustomFolders) {
      sections.push(
        makeSection({
          id: `custom:${folder.id}`,
          title: folder.name,
          kind: "custom",
          folderId: folder.id,
          rows: bucket,
        }),
      );
    }
  }

  // 3. Remaining unpinned rows: flat "最近对话" in stream mode, auto-grouped in grouped mode
  if (remainingUnpinned.length === 0) {
    return sections;
  }

  if (viewMode === "stream") {
    sections.push(
      makeSection({
        id: "__recent__",
        title: isZh ? "最近对话" : "Recent",
        kind: "recent",
        rows: remainingUnpinned,
      }),
    );
    return sections;
  }

  const isAllSpaces =
    !activeSpaceId || activeSpaceId === ORG_OVERVIEW_SCOPE_ID;

  if (isAllSpaces && unifiedSpaces.length > 0) {
    const bySpaceId = new Map<string, ImInboxRow[]>();
    for (const sp of unifiedSpaces) {
      bySpaceId.set(sp.id, []);
    }
    const unassignedGroups: ImInboxRow[] = [];
    const otherRows: ImInboxRow[] = [];

    for (const row of remainingUnpinned) {
      const matchedSpace = resolveSpaceForRow(row, unifiedSpaces);
      if (matchedSpace) {
        bySpaceId.get(matchedSpace.id)!.push(row);
      } else if (row.kind === "group") {
        unassignedGroups.push(row);
      } else {
        otherRows.push(row);
      }
    }

    for (const sp of unifiedSpaces) {
      const bucket = bySpaceId.get(sp.id) ?? [];
      if (bucket.length > 0) {
        sections.push(
          makeSection({
            id: `space:${sp.id}`,
            title: sp.name,
            kind: "space",
            color: sp.color,
            rows: bucket,
          }),
        );
      }
    }

    if (unassignedGroups.length > 0) {
      sections.push(
        makeSection({
          id: "groups",
          title: isZh ? "群聊" : "Groups",
          kind: "groups",
          rows: unassignedGroups,
        }),
      );
    }

    if (otherRows.length > 0) {
      sections.push(
        makeSection({
          id: "other",
          title: isZh ? "其他对话" : "Other Chats",
          kind: "other",
          rows: otherRows,
        }),
      );
    }

    return sections;
  }

  // Specific Space (or no spaces): group by agent.group, then 群聊, then 其他对话
  const byBotGroup = new Map<string, ImInboxRow[]>();
  const groupRows: ImInboxRow[] = [];
  const otherRows: ImInboxRow[] = [];

  for (const row of remainingUnpinned) {
    if (row.kind === "group") {
      groupRows.push(row);
      continue;
    }
    const botGroup = row.agent?.group?.trim();
    if (botGroup) {
      const list = byBotGroup.get(botGroup) ?? [];
      list.push(row);
      byBotGroup.set(botGroup, list);
    } else {
      otherRows.push(row);
    }
  }

  const activeSpace = findActiveSpace(activeSpaceId, unifiedSpaces);
  const customOrder = activeSpace?.botGroupOrder ?? [];
  const orderIndex = new Map<string, number>();
  customOrder.forEach((name, idx) => {
    const trimmed = name.trim();
    if (trimmed && !orderIndex.has(trimmed)) {
      orderIndex.set(trimmed, idx);
    }
  });

  const sortedBotGroups = Array.from(byBotGroup.entries()).sort(([a], [b]) => {
    const idxA = orderIndex.get(a);
    const idxB = orderIndex.get(b);
    if (idxA !== undefined && idxB !== undefined) return idxA - idxB;
    if (idxA !== undefined) return -1;
    if (idxB !== undefined) return 1;
    return a.localeCompare(b, "zh-CN");
  });

  for (const [groupName, groupMembers] of sortedBotGroups) {
    sections.push(
      makeSection({
        id: `botgroup:${groupName}`,
        title: groupName,
        kind: "botgroup",
        rows: groupMembers,
      }),
    );
  }

  if (groupRows.length > 0) {
    sections.push(
      makeSection({
        id: "groups",
        title: isZh ? "群聊" : "Groups",
        kind: "groups",
        rows: groupRows,
      }),
    );
  }

  if (otherRows.length > 0) {
    sections.push(
      makeSection({
        id: "other",
        title: isZh ? "其他对话" : "Other Chats",
        kind: "other",
        rows: otherRows,
      }),
    );
  }

  return sections;
}

export interface TeamGroupSummary {
  totalCount: number;
  onlineCount: number;
  unreadCount: number;
  approvalCount: number;
  overdueCount: number;
  soonCount: number;
  urgentDueText: string | null;
  urgentDueSeverity: "overdue" | "soon" | null;
}

export function summarizeTeamGroup(
  members: readonly PrecisionAgentMember[],
  isZh: boolean,
  now?: Date,
): TeamGroupSummary {
  let onlineCount = 0;
  let unreadCount = 0;
  let approvalCount = 0;
  let bestCountdown: { daysRemaining: number; severity: "overdue" | "soon"; text: string } | null =
    null;

  for (const agent of members) {
    const needsApproval =
      agent.status === "waiting" || (agent.waitingCount ?? 0) > 0;
    const st = humanizeImStatus({
      sleepState:
        agent.sleepState ?? (agent.status === "offline" ? "hibernated" : null),
      working: agent.status === "working",
      needsApproval,
      isZh,
    });
    if (st.tone !== "sleep" && st.tone !== "error") {
      onlineCount += 1;
    }
    if (agent.unread) {
      unreadCount += 1;
    }
    if (needsApproval) {
      approvalCount += 1;
    }
    if (agent.dueAt) {
      const cd = formatBotDueCountdown(agent.dueAt, agent.dueLabel, isZh, now);
      if (cd && (cd.severity === "overdue" || cd.severity === "soon")) {
        if (!bestCountdown || cd.daysRemaining < bestCountdown.daysRemaining) {
          bestCountdown = {
            daysRemaining: cd.daysRemaining,
            severity: cd.severity,
            text: cd.pillText,
          };
        }
      }
    }
  }

  const { overdueCount, soonCount } = summarizeBotDueGroup(members, now);

  return {
    totalCount: members.length,
    onlineCount,
    unreadCount,
    approvalCount,
    overdueCount,
    soonCount,
    urgentDueText: bestCountdown?.text ?? null,
    urgentDueSeverity: bestCountdown?.severity ?? null,
  };
}
