import { isSecureConnection, secureFetch } from "./secureTransport";
import type {
  User,
  AgentRunInfo,
  BrowserStateSnapshot,
  CreateSpaceRequest,
  MachineInfo,
  SpaceInfo,
  TerminalInfo,
  DirEntry,
  Bookmark,
  UpdateSpaceRequest,
  WorkspaceGroupInfo,
  WorkspaceLayoutInfo,
  WorkspaceLayoutNode,
  ResourceStats,
  AgentBrowserInfo,
  AgentBrowserControlRequest,
  TokenAccess,
} from "@offdesk/shared";
import type { ManagedHubInfo } from "@offdesk/shared";

import { generateDeviceId } from "./deviceIdShared";

let _baseUrl = "";
let _token: string | null = null;

export class ApiError extends Error {
  constructor(public readonly status: number, message: string) {
    super(`${status}: ${message}`);
  }
}

/** What went wrong, for a person to read: the Hub's own words, without the status and the JSON. */
export function errorDetail(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  const body = raw.replace(/^\d{3}: /, "").trim();
  try {
    const parsed = JSON.parse(body) as { error?: unknown; message?: unknown };
    const text = parsed.error ?? parsed.message;
    if (typeof text === "string" && text.trim()) return text.trim();
  } catch {
    // Plain text
  }
  return body || raw;
}

export function configure(baseUrl: string, token: string | null) {
  _baseUrl = baseUrl;
  _token = token;
}

async function request<T>(
  method: string,
  path: string,
  body?: unknown,
  signal?: AbortSignal,
  extraHeaders?: Record<string, string>,
): Promise<T> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...extraHeaders,
  };
  if (_token) headers["Authorization"] = `Bearer ${_token}`;

  const url = `${_baseUrl}${path}`;
  const res = isSecureConnection()
    ? await secureFetch(method, path, body ? JSON.stringify(body) : undefined, signal)
    : await fetch(url, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
    signal,
  });

  if (!res.ok) {
    const text = await res.text();
    throw new ApiError(res.status, text);
  }

  const text = await res.text();
  if (!text) return undefined as T;
  return JSON.parse(text) as T;
}

// Auth
export const getMe = (signal?: AbortSignal) => request<User>("GET", "/api/auth/me", undefined, signal);

// Agent Scratchpad Drafts
export interface DraftInfo {
  id: string;
  user_id: string;
  title: string;
  content: string;
  project_group: string;
  source_terminal_id: string | null;
  source_machine_id?: string | null;
  space_id?: string | null;
  pinned: boolean;
  archived: boolean;
  created_at: number;
  updated_at: number;
  /** Explicit + inline tag paths. Absent on hubs without tag support. */
  tags?: string[];
  /** Subset of `tags` that only comes from `#tag` in the body. */
  inline_tags?: string[];
  cloud_id?: string | null;
  cloud_ref?: string | null;
  cloud_synced_at?: number | null;
  /** True when fetched with `summary_only=1` (`content` is omitted until `getDraft(id)`). */
  summary_only?: boolean;
  /** Exact UTF-8 byte length of the full body when `summary_only` is true. */
  content_bytes?: number;
  /** Leading prefix preview (up to 240 chars) of the body when `summary_only` is true. */
  content_preview?: string;
}

export interface DraftStatsDaily {
  date: string;
  count: number;
}

export interface DraftStats {
  total: number;
  active: number;
  archived: number;
  pinned: number;
  untagged: number;
  tag_count: number;
  active_days: number;
  daily: DraftStatsDaily[];
}

export interface ListDraftsOptions {
  project?: string;
  spaceId?: string | null;
  includeUnscoped?: boolean;
  includeArchived?: boolean;
  archived?: "active" | "archived" | "all";
  q?: string;
  tag?: string | string[];
  untagged?: boolean;
  since?: number;
  until?: number;
  sort?: "updated" | "created";
  limit?: number;
  offset?: number;
  summaryOnly?: boolean;
}

export const listDrafts = (options?: ListDraftsOptions) => {
  const qs = new URLSearchParams();
  if (options?.project) qs.set("project", options.project);
  if (options?.spaceId) qs.set("space_id", options.spaceId);
  if (options?.includeUnscoped) qs.set("include_unscoped", "true");
  if (options?.archived) {
    qs.set("archived", options.archived);
  } else if (options?.includeArchived) {
    qs.set("include_archived", "true");
  }
  if (options?.q) qs.set("q", options.q);
  if (options?.tag) {
    const tagVal = Array.isArray(options.tag) ? options.tag.join(",") : options.tag;
    if (tagVal) qs.set("tag", tagVal);
  }
  if (options?.untagged !== undefined) qs.set("untagged", String(options.untagged));
  if (options?.since !== undefined) qs.set("since", String(options.since));
  if (options?.until !== undefined) qs.set("until", String(options.until));
  if (options?.sort) qs.set("sort", options.sort);
  if (options?.limit !== undefined) qs.set("limit", String(options.limit));
  if (options?.offset !== undefined) qs.set("offset", String(options.offset));
  if (options?.summaryOnly) qs.set("summary_only", "1");
  const suffix = qs.toString() ? `?${qs.toString()}` : "";
  return request<DraftInfo[]>("GET", `/api/drafts${suffix}`);
};

export const getDraft = (draftId: string) =>
  request<DraftInfo>("GET", `/api/drafts/${encodeURIComponent(draftId)}`);

export const upsertDraft = (payload: {
  title?: string;
  content: string;
  project_group?: string;
  source_terminal_id?: string | null;
  source_machine_id?: string | null;
  space_id?: string | null;
  force_new?: boolean;
  tags?: string[];
  /** When true, Hub broadcasts present: true so connected clients auto-open Artifact Stage. */
  present?: boolean;
}) =>
  request<DraftInfo>("POST", "/api/drafts", {
    ...payload,
    title: payload.title ?? "",
  });

export const updateDraft = (
  draftId: string,
  patch: {
    title?: string;
    content?: string;
    project_group?: string;
    space_id?: string | null;
    archived?: boolean;
    /** Replaces the EXPLICIT tag set; omit to leave tags unchanged. */
    tags?: string[];
    cloud_id?: string | null;
    cloud_ref?: string | null;
    cloud_synced_at?: number | null;
    /** When true, Hub broadcasts present: true so connected clients auto-open/focus Artifact Stage. */
    present?: boolean;
  },
) => request<DraftInfo>("PATCH", `/api/drafts/${encodeURIComponent(draftId)}`, patch);

export const appendDraft = (
  draftId: string,
  payload: {
    content: string;
    separator?: string;
  },
) =>
  request<DraftInfo>(
    "POST",
    `/api/drafts/${encodeURIComponent(draftId)}/append`,
    payload,
  );

export async function getDraftStats(options?: {
  days?: number;
  spaceId?: string | null;
  includeUnscoped?: boolean;
  project?: string;
}): Promise<DraftStats | null> {
  const qs = new URLSearchParams();
  if (options?.days !== undefined) qs.set("days", String(options.days));
  if (options?.spaceId) qs.set("space_id", options.spaceId);
  if (options?.includeUnscoped) qs.set("include_unscoped", "true");
  if (options?.project) qs.set("project", options.project);
  const suffix = qs.toString() ? `?${qs.toString()}` : "";
  try {
    return await request<DraftStats>("GET", `/api/drafts/stats${suffix}`);
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) return null;
    throw err;
  }
}

export const deleteDraft = (draftId: string) =>
  request<void>("DELETE", `/api/drafts/${encodeURIComponent(draftId)}`);

// Older versions kept comments in this browser's storage when the Hub had no
// comment routes. Taken once per item when the Hub answers, handed to it, and
// removed: comments now live only in the Hub.
const LOCAL_COMMENTS_STORAGE_KEY = "odk.localItemComments.v1";

function takeLegacyLocalComments(
  kind: "todo" | "draft",
  targetId: string,
): ItemCommentInfo[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(LOCAL_COMMENTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as Record<string, ItemCommentInfo[]>;
    const key = `${kind}:${targetId}`;
    const list = Array.isArray(parsed[key]) ? parsed[key] : [];
    if (list.length === 0) return [];
    delete parsed[key];
    if (Object.keys(parsed).length === 0) {
      window.localStorage.removeItem(LOCAL_COMMENTS_STORAGE_KEY);
    } else {
      window.localStorage.setItem(LOCAL_COMMENTS_STORAGE_KEY, JSON.stringify(parsed));
    }
    return list;
  } catch {
    return [];
  }
}

export async function listItemComments(
  kind: "todo" | "draft",
  targetId: string,
): Promise<ItemCommentInfo[]> {
  const base = kind === "todo" ? "/api/todos" : "/api/drafts";
  const path = `${base}/${encodeURIComponent(targetId)}/comments`;
  const list = await request<ItemCommentInfo[]>("GET", path);
  const legacy = takeLegacyLocalComments(kind, targetId);
  if (legacy.length === 0) return list;
  const carried: ItemCommentInfo[] = [];
  for (const comment of legacy) {
    try {
      carried.push(
        await request<ItemCommentInfo>("POST", path, {
          body: comment.body,
          author_name: comment.author_name,
          via: comment.via,
        }),
      );
    } catch {
      // Not carried: the Hub refused it
    }
  }
  return [...list, ...carried];
}

export async function addItemComment(
  kind: "todo" | "draft",
  targetId: string,
  payload: { body: string; author_name?: string; via?: string },
): Promise<ItemCommentInfo> {
  const base = kind === "todo" ? "/api/todos" : "/api/drafts";
  return request<ItemCommentInfo>(
    "POST",
    `${base}/${encodeURIComponent(targetId)}/comments`,
    payload,
  );
}

export async function deleteItemComment(
  kind: "todo" | "draft",
  targetId: string,
  commentId: string,
): Promise<void> {
  const base = kind === "todo" ? "/api/todos" : "/api/drafts";
  await request<void>(
    "DELETE",
    `${base}/${encodeURIComponent(targetId)}/comments/${encodeURIComponent(commentId)}`,
  );
}

// Todos (Less Is More)
export type TodoStatus = "open" | "not-started" | "in-progress" | "in-review" | "done" | "canceled";
export type TodoPriority = 0 | 1 | 2 | 3;
export type TodoView = "inbox" | "today" | "upcoming" | "open" | "done" | "all";

export interface TodoAttachmentInfo {
  id: string;
  todo_id: string;
  filename: string;
  mime: string;
  size_bytes: number;
  created_at: number;
  cloud_attachment_id?: string | null;
}

export interface TodoAttachmentData extends TodoAttachmentInfo {
  data_base64: string;
}

export interface ItemCommentInfo {
  id: string;
  target_kind: "todo" | "draft";
  target_id: string;
  body: string;
  author_name: string;
  via: string;
  created_at: number;
}

export interface TodoInfo {
  id: string;
  /** `ODK-12`, its own for good. Absent from older Hubs. */
  ref?: string | null;
  /** What the Bot that took it on keeps about it. */
  item_id?: string | null;
  /** The Hub's own `ODK-12`, when its Cloud task has another number. */
  local_ref?: string | null;
  /** Its list on Offdesk Cloud; none is the person's own. */
  list_id?: string | null;
  user_id: string;
  title: string;
  notes: string;
  status: TodoStatus;
  priority: TodoPriority;
  version?: number;
  start_date?: string | null;
  due_date: string | null;
  due_has_time?: boolean;
  reminder_minutes?: number | null;
  recurrence?: string | null;
  agent_id?: string | null;
  comment_count?: number;
  tags: string[];
  inline_tags: string[];
  project_group: string;
  space_id: string | null;
  draft_id: string | null;
  source_terminal_id: string | null;
  attachments?: TodoAttachmentInfo[];
  completed_at: number | null;
  /** Absent from a Hub that can't cancel todos yet. */
  canceled_at?: number | null;
  archived_at?: number | null;
  cloud_id?: string | null;
  cloud_ref?: string | null;
  cloud_synced_at?: number | null;
  created_at: number;
  updated_at: number;
}

export interface TodoCounts {
  inbox: number;
  today: number;
  overdue: number;
  upcoming: number;
  open: number;
  done_today: number;
}

export interface ListTodosOptions {
  view?: TodoView;
  today?: string;
  spaceId?: string | null;
  includeUnscoped?: boolean;
  project?: string;
  draftId?: string;
  priority?: TodoPriority;
  minPriority?: TodoPriority;
  tag?: string | string[];
  untagged?: boolean;
  q?: string;
  limit?: number;
  offset?: number;
}

export const listTodos = (options?: ListTodosOptions) => {
  const qs = new URLSearchParams();
  if (options?.view) qs.set("view", options.view);
  if (options?.today) qs.set("today", options.today);
  if (options?.spaceId) qs.set("space_id", options.spaceId);
  if (options?.includeUnscoped) qs.set("include_unscoped", "true");
  if (options?.project) qs.set("project", options.project);
  if (options?.draftId) qs.set("draft_id", options.draftId);
  if (options?.priority !== undefined) qs.set("priority", String(options.priority));
  if (options?.minPriority !== undefined) qs.set("min_priority", String(options.minPriority));
  if (options?.tag) {
    const tagVal = Array.isArray(options.tag) ? options.tag.join(",") : options.tag;
    if (tagVal) qs.set("tag", tagVal);
  }
  if (options?.untagged !== undefined) qs.set("untagged", String(options.untagged));
  if (options?.q) qs.set("q", options.q);
  if (options?.limit !== undefined) qs.set("limit", String(options.limit));
  if (options?.offset !== undefined) qs.set("offset", String(options.offset));
  const suffix = qs.toString() ? `?${qs.toString()}` : "";
  return request<TodoInfo[]>("GET", `/api/todos${suffix}`);
};

export async function getTodoCounts(options?: {
  today?: string;
  spaceId?: string | null;
  includeUnscoped?: boolean;
  project?: string;
}): Promise<TodoCounts | null> {
  const qs = new URLSearchParams();
  if (options?.today) qs.set("today", options.today);
  if (options?.spaceId) qs.set("space_id", options.spaceId);
  if (options?.includeUnscoped) qs.set("include_unscoped", "true");
  if (options?.project) qs.set("project", options.project);
  const suffix = qs.toString() ? `?${qs.toString()}` : "";
  try {
    return await request<TodoCounts>("GET", `/api/todos/counts${suffix}`);
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) return null;
    throw err;
  }
}

export const createTodo = (payload: {
  title: string;
  notes?: string;
  priority?: TodoPriority;
  due_date?: string | null;
  tags?: string[];
  project_group?: string;
  space_id?: string | null;
  draft_id?: string | null;
  source_terminal_id?: string | null;
}) => request<TodoInfo>("POST", "/api/todos", payload);

/** Whether the Hub keeps the to-dos and Offdesk Cloud the same by itself. Older Hubs don't. */
export const hubSyncsTodos = async (): Promise<boolean> => {
  try {
    return (await request<{ syncing: boolean }>("GET", "/api/task-lists")).syncing === true;
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) return false;
    throw err;
  }
};
export const patchTodo = (
  todoId: string,
  patch: {
    title?: string;
    notes?: string;
    status?: TodoStatus;
    priority?: TodoPriority;
    start_date?: string | null;
    due_date?: string | null;
    due_has_time?: boolean;
    reminder_minutes?: number | null;
    recurrence?: string | null;
    agent_id?: string | null;
    tags?: string[];
    project_group?: string;
    space_id?: string | null;
    draft_id?: string | null;
    archived_at?: number | null;
    cloud_id?: string | null;
    cloud_ref?: string | null;
    cloud_synced_at?: number | null;
  },
) => request<TodoInfo>("PATCH", `/api/todos/${encodeURIComponent(todoId)}`, patch);

export const completeTodo = (todoId: string) =>
  request<TodoInfo>("POST", `/api/todos/${encodeURIComponent(todoId)}/complete`);

/** Gives a to-do to a Bot; one that was on it is told to stop. */
export const handTodo = (todoId: string, botId: string) =>
  request<TodoInfo>("POST", `/api/todos/${encodeURIComponent(todoId)}/hand`, { bot_id: botId });

export const reopenTodo = (todoId: string) =>
  request<TodoInfo>("POST", `/api/todos/${encodeURIComponent(todoId)}/reopen`);

export const deleteTodo = (todoId: string) =>
  request<void>("DELETE", `/api/todos/${encodeURIComponent(todoId)}`);

export const uploadTodoAttachment = (
  todoId: string,
  payload: { filename: string; mime?: string; data_base64: string },
) =>
  request<TodoAttachmentInfo>(
    "POST",
    `/api/todos/${encodeURIComponent(todoId)}/attachments`,
    payload,
  );

export const getTodoAttachment = (todoId: string, attachmentId: string, signal?: AbortSignal) =>
  request<TodoAttachmentData>(
    "GET",
    `/api/todos/${encodeURIComponent(todoId)}/attachments/${encodeURIComponent(attachmentId)}`,
    undefined,
    signal,
  );

export const deleteTodoAttachment = (todoId: string, attachmentId: string) =>
  request<void>(
    "DELETE",
    `/api/todos/${encodeURIComponent(todoId)}/attachments/${encodeURIComponent(attachmentId)}`,
  );

// Draft public sharing + version history
export interface DraftShareAsset {
  source: string;
  ok: boolean;
  reason?: string;
}

export interface DraftShare {
  id: string;
  url: string;
  kind: "draft" | "database" | "open_artifact";
  target_id: string;
  target_title: string;
  mode: "snapshot" | "live";
  view_id: string | null;
  expires_at: number | null;
  created_at: number;
  assets: DraftShareAsset[];
}

export interface DraftVersionInfo {
  id: string;
  title: string;
  size: number;
  created_at: number;
}

export interface DraftVersion {
  id: string;
  draft_id: string;
  title: string;
  content: string;
  created_at: number;
}

/** Resolves to null when the hub predates sharing (404): hide all sharing UI. */
export async function listDraftShares(targetId?: string): Promise<DraftShare[] | null> {
  const suffix = targetId ? `?target_id=${encodeURIComponent(targetId)}` : "";
  try {
    return await request<DraftShare[]>("GET", `/api/draft-shares${suffix}`);
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) return null;
    throw err;
  }
}

export const createDraftShare = (payload: {
  kind: "draft" | "database" | "open_artifact";
  target_id: string;
  mode?: "snapshot" | "live";
  view_id?: string;
  expires_in_days?: number;
}) => request<DraftShare>("POST", "/api/draft-shares", payload);

export const revokeDraftShare = (shareId: string) =>
  request<void>("DELETE", `/api/draft-shares/${encodeURIComponent(shareId)}`);

const draftVersionsPath = (draftId: string) =>
  `/api/drafts/${encodeURIComponent(draftId)}/versions`;

/** Resolves to null on 404 (older hub): hide the history UI. */
export async function listDraftVersions(draftId: string): Promise<DraftVersionInfo[] | null> {
  try {
    return await request<DraftVersionInfo[]>("GET", draftVersionsPath(draftId));
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) return null;
    throw err;
  }
}

export const getDraftVersion = (draftId: string, versionId: string) =>
  request<DraftVersion>("GET", `${draftVersionsPath(draftId)}/${encodeURIComponent(versionId)}`);

export const restoreDraftVersion = (draftId: string, versionId: string) =>
  request<DraftInfo>("POST", `${draftVersionsPath(draftId)}/${encodeURIComponent(versionId)}/restore`);

// Draft databases (Notion-style tables whose rows are drafts)
export type DraftDbColumnType =
  | "text"
  | "number"
  | "select"
  | "multi_select"
  | "date"
  | "checkbox"
  | "url";

export interface DraftDbOption {
  name: string;
  color?: string;
}

export interface DraftDbColumn {
  id: string;
  name: string;
  type: DraftDbColumnType;
  options?: DraftDbOption[];
}

/** Column as sent in a PATCH: no id means a new column. */
export type DraftDbColumnInput = Omit<DraftDbColumn, "id"> & { id?: string };

export type DraftDbFilterOp =
  | "eq"
  | "neq"
  | "contains"
  | "not_contains"
  | "gt"
  | "gte"
  | "lt"
  | "lte"
  | "is_empty"
  | "is_not_empty";

export interface DraftDbFilter {
  column: string;
  op: DraftDbFilterOp;
  value?: unknown;
}

export interface DraftDbSort {
  column: string;
  dir: "asc" | "desc";
}

export interface DraftDbView {
  id: string;
  name: string;
  type: "table" | "board";
  filters: DraftDbFilter[];
  sorts: DraftDbSort[];
  group_by?: string;
  hidden_columns?: string[];
}

/** View as sent in a PATCH: no id means a new view. */
export type DraftDbViewInput = Omit<DraftDbView, "id"> & { id?: string };

export interface DraftDatabase {
  id: string;
  name: string;
  project_group: string;
  space_id?: string | null;
  columns: DraftDbColumn[];
  views: DraftDbView[];
  row_count: number;
  created_at: number;
  updated_at: number;
}

export type DraftDbValue = string | number | boolean | string[] | null;

export interface DraftDbRow {
  id: string;
  database_id: string;
  title: string;
  properties: Record<string, DraftDbValue>;
  has_content: boolean;
  created_at: number;
  updated_at: number;
}

export interface DraftDbRowFull extends DraftDbRow {
  content: string;
}

export interface DraftDbQueryBody {
  filters?: DraftDbFilter[];
  sorts?: DraftDbSort[];
  search?: string;
  limit?: number;
  offset?: number;
}

export interface DraftDbQueryResult {
  rows: DraftDbRow[];
  total: number;
  offset: number;
  limit: number;
}

export interface DraftDbRowPatch {
  title?: string;
  properties?: Record<string, DraftDbValue>;
  content?: string;
}

const dbPath = (id: string) => `/api/draft-databases/${encodeURIComponent(id)}`;

/** Resolves to null when the hub predates draft databases (404). */
export async function listDraftDatabases(
  project?: string,
  spaceId?: string | null,
): Promise<DraftDatabase[] | null> {
  const qs = new URLSearchParams();
  if (project) qs.set("project", project);
  if (spaceId) qs.set("space_id", spaceId);
  const suffix = qs.toString() ? `?${qs.toString()}` : "";
  try {
    return await request<DraftDatabase[]>("GET", `/api/draft-databases${suffix}`);
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) return null;
    throw err;
  }
}

export const createDraftDatabase = (payload: {
  name: string;
  project_group?: string;
  space_id?: string | null;
  columns?: DraftDbColumnInput[];
  if_not_exists?: boolean;
}) => request<DraftDatabase>("POST", "/api/draft-databases", payload);

export const getDraftDatabase = (id: string) =>
  request<DraftDatabase>("GET", dbPath(id));

export const updateDraftDatabase = (
  id: string,
  patch: {
    name?: string;
    space_id?: string | null;
    columns?: DraftDbColumnInput[];
    views?: DraftDbViewInput[];
  },
) => request<DraftDatabase>("PATCH", dbPath(id), patch);

export const deleteDraftDatabase = (id: string) =>
  request<void>("DELETE", dbPath(id));

export const queryDraftDbRows = (
  id: string,
  body: DraftDbQueryBody,
  signal?: AbortSignal,
) => request<DraftDbQueryResult>("POST", `${dbPath(id)}/rows/query`, body, signal);

export const groupDraftDbRows = (
  id: string,
  body: { group_by: string; filters?: DraftDbFilter[]; search?: string },
) =>
  request<{ groups: Array<{ value: string | boolean | null; count: number }> }>(
    "POST",
    `${dbPath(id)}/rows/groups`,
    body,
  );

export const createDraftDbRows = (
  id: string,
  rows: Array<{ title: string; properties?: Record<string, DraftDbValue>; content?: string }>,
  onConflict: "update" | "create" = "update",
) =>
  request<{ rows: DraftDbRow[]; created: number; updated: number }>(
    "POST",
    `${dbPath(id)}/rows`,
    { rows, on_conflict: onConflict },
  );

export const getDraftDbRow = (id: string, rowId: string) =>
  request<DraftDbRowFull>("GET", `${dbPath(id)}/rows/${encodeURIComponent(rowId)}`);

export const patchDraftDbRow = (id: string, rowId: string, patch: DraftDbRowPatch) =>
  request<DraftDbRowFull>(
    "PATCH",
    `${dbPath(id)}/rows/${encodeURIComponent(rowId)}`,
    patch,
  );

export const deleteDraftDbRow = (id: string, rowId: string) =>
  request<void>("DELETE", `${dbPath(id)}/rows/${encodeURIComponent(rowId)}`);

export const deleteDraftDbRows = (id: string, ids: string[]) =>
  request<{ deleted: number }>("POST", `${dbPath(id)}/rows/delete`, { ids });

export const devLogin = () =>
  request<{ token: string }>("GET", "/api/auth/dev");

/** Which ways into this hub exist. `link` means no OAuth app is configured:
 * the hub prints a sign-in link on start, and signed-in users can mint one. */
export interface AuthProviders {
  github: boolean;
  google: boolean;
  link: boolean;
}
export const getAuthProviders = () =>
  request<AuthProviders>("GET", "/api/auth/providers");

/** A fresh session for the current user, to carry to another device. */
export const mintSessionToken = () =>
  request<{ token: string }>("POST", "/api/auth/session-token");
// A short code for a QR: ten characters instead of a session token's three
// hundred, redeemed once, within fifteen minutes.
export const mintLoginCode = () =>
  request<{ code: string; expires_at: number }>("POST", "/api/auth/login-code");
// Public: no token yet, that is the point. Called on the raw base URL.
export async function redeemLoginCode(baseUrl: string, code: string): Promise<string> {
  const res = await fetch(`${baseUrl.replace(/\/+$/, "")}/api/auth/code`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code }),
  });
  if (!res.ok) throw new Error(`${res.status}: ${await res.text()}`);
  const data = (await res.json()) as { token: string };
  return data.token;
}

// API Tokens
export interface ApiToken {
  id: string;
  name: string;
  created_at: number;
  last_used_at: number | null;
  expires_at: number | null;
  /** Null: full access. */
  access?: TokenAccess | null;
}
export interface CreatedApiToken {
  id: string;
  name: string;
  token: string;
  created_at: number;
  access?: TokenAccess | null;
}
export const listApiTokens = () =>
  request<ApiToken[]>("GET", "/api/auth/api-tokens");
/** Without `access`, a full-access token (what the CLI uses). */
export const createApiToken = (name: string, access?: TokenAccess) =>
  request<CreatedApiToken>(
    "POST",
    "/api/auth/api-tokens",
    access ? { name, access } : { name },
  );
export const deleteApiToken = (id: string) =>
  request<void>("DELETE", `/api/auth/api-tokens/${id}`);

// Webhooks: agent run events sent to a URL
export interface Webhook {
  id: string;
  kind: string;
  name: string;
  url: string;
  /** Empty: every event. */
  events: string[];
  access: TokenAccess;
  enabled: boolean;
  created_at: number;
  last_delivery_at: number | null;
  last_error: string | null;
}
export interface NewWebhook {
  name: string;
  url: string;
  events: string[];
  content: "metadata" | "requests" | "notes" | "conversation";
  include_production: boolean;
}
export interface WebhookDelivery {
  id: number;
  event_id: string;
  event_type: string;
  attempts: number;
  created_at: number;
  delivered_at: number | null;
  failed_at: number | null;
  last_error: string | null;
}
export const listWebhooks = () => request<Webhook[]>("GET", "/api/integrations");
export const createWebhook = (webhook: NewWebhook) =>
  request<{ integration: Webhook; secret: string }>(
    "POST",
    "/api/integrations",
    webhook,
  );
export const setWebhookEnabled = (id: string, enabled: boolean) =>
  request<Webhook>("PATCH", `/api/integrations/${id}`, { enabled });
export const deleteWebhook = (id: string) =>
  request<void>("DELETE", `/api/integrations/${id}`);
export const testWebhook = (id: string) =>
  request<void>("POST", `/api/integrations/${id}/test`);
export const listWebhookDeliveries = (id: string) =>
  request<WebhookDelivery[]>("GET", `/api/integrations/${id}/deliveries`);

// Bridges: servers the hub keeps a connection to (docs/agent-bridge-protocol.md)
export interface Bridge extends Webhook {
  paired: boolean;
  connection: { connected: boolean; since_ms: number | null; last_error: string | null };
}
export interface NewBridge {
  name: string;
  url: string;
  pairing_code: string;
  scopes: TokenAccess["scopes"];
  content: "metadata" | "requests" | "notes" | "conversation";
  include_production: boolean;
  dirs?: string[];
}
export const listBridges = async () =>
  (await request<Bridge[]>("GET", "/api/integrations")).filter(
    (integration) => integration.kind === "bridge",
  );
export const createBridge = (bridge: NewBridge) =>
  request<{ integration: Bridge }>("POST", "/api/integrations", {
    kind: "bridge",
    ...bridge,
  });

// What tokens and bridges did, and were refused
export interface AuditEntry {
  token_id: string;
  token_name: string;
  action: string;
  target: string;
  result: string;
  at_ms: number;
}
export const listTokenAudit = () =>
  request<AuditEntry[]>("GET", "/api/auth/api-tokens/audit");

// Machines
export const listMachines = () =>
  request<MachineInfo[]>("GET", "/api/machines");
export const deleteMachine = (machineId: string) =>
  request<void>("DELETE", `/api/machines/${machineId}`);
export const getBootstrap = (deviceId?: string | null) => {
  if (deviceId && isSecureConnection()) {
    return request<BrowserStateSnapshot>(
      "GET",
      `/api/bootstrap?device_id=${encodeURIComponent(deviceId)}`,
    );
  }
  return request<BrowserStateSnapshot>(
    "GET",
    "/api/bootstrap",
    undefined,
    undefined,
    deviceId ? { "X-Offdesk-Device-Id": deviceId } : undefined,
  );
};

// Hub-persisted ODK-* Local Task Refs (consistent across desktop & mobile)
export interface HubLocalTaskRefRecord {
  local_ref: string;
  seq: number;
  session_id: string;
  title: string;
  promoted_cloud_ref?: string | null;
  promoted_list_id?: string | null;
  created_at: number;
  updated_at: number;
}
export const listLocalTaskRefs = () =>
  request<HubLocalTaskRefRecord[]>("GET", "/api/local-task-refs");
export const assignLocalTaskRef = (sessionId: string, title?: string) =>
  request<HubLocalTaskRefRecord>("POST", "/api/local-task-refs/assign", {
    session_id: sessionId,
    ...(title ? { title } : {}),
  });
export const promoteLocalTaskRefApi = (
  localRef: string,
  cloudRef: string,
  cloudListId: string,
) =>
  request<HubLocalTaskRefRecord>(
    "POST",
    `/api/local-task-refs/${encodeURIComponent(localRef)}/promote`,
    { cloud_ref: cloudRef, cloud_list_id: cloudListId },
  );
export const putFocus = (terminalId: string, machineId: string) =>
  request<void>("PUT", "/api/focus", {
    terminal_id: terminalId,
    machine_id: machineId,
  });

// Terminals
export const listTerminals = () =>
  request<TerminalInfo[]>("GET", "/api/terminals");
export const createTerminal = (
  machineId: string,
  cwd: string,
  deviceId?: string,
  startupCommand?: string,
  cols?: number,
  rows?: number,
  workspaceGroupId?: string | null,
) =>
  request<TerminalInfo>("POST", `/api/machines/${machineId}/terminals`, {
    cwd,
    device_id: deviceId,
    ...(startupCommand ? { startup_command: startupCommand } : {}),
    ...(cols !== undefined ? { cols } : {}),
    ...(rows !== undefined ? { rows } : {}),
    ...(workspaceGroupId ? { workspace_group_id: workspaceGroupId } : {}),
  });
export const destroyTerminal = (
  machineId: string,
  terminalId: string,
  deviceId?: string,
) =>
  request<void>(
    "DELETE",
    `/api/machines/${machineId}/terminals/${terminalId}${deviceId ? `?device_id=${encodeURIComponent(deviceId)}` : ""}`,
  );
export const checkForegroundProcess = (
  machineId: string,
  terminalId: string,
) =>
  request<{ has_foreground_process: boolean; process_name: string | null }>(
    "GET",
    `/api/machines/${machineId}/terminals/${terminalId}/foreground-process`,
  );

// Directory
export const listDirectory = (
  machineId: string,
  path: string,
  opts?: { showHidden?: boolean },
) =>
  request<DirEntry[]>(
    "GET",
    `/api/machines/${machineId}/fs/list?path=${encodeURIComponent(path)}${
      opts?.showHidden ? "&show_hidden=true" : ""
    }`,
  );

// Remote file read (fetch a file from the machine to this device)
export interface RemoteFile {
  name: string;
  path: string;
  mime: string;
  size: number;
  data_base64: string;
  /** Content hash, from machines that can save files; editing needs it. */
  sha256?: string;
}

/** Error from `fs/read` or `fs/write`; `code` is the hub's error code (e.g. `too_large`). */
export class RemoteFileError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly size?: number,
    public readonly path?: string,
    /** For `conflict`: the hash of what the file holds now. */
    public readonly sha256?: string,
  ) {
    super(message);
    this.name = "RemoteFileError";
  }
}

function remoteFileError(err: unknown): unknown {
  if (!(err instanceof ApiError)) return err;
  // ApiError.message is "<status>: <body>"; the body is the hub's JSON.
  let body: { error?: string; message?: string; size?: number; path?: string; sha256?: string } = {};
  try {
    body = JSON.parse(err.message.slice(err.message.indexOf(":") + 1).trim());
  } catch {
    // Non-JSON body (proxy error page): fall through with a generic code.
  }
  // A hub that predates a route answers a bare 404: no JSON, so no `error`.
  // Real hub 404s always carry a code (`not_found`, `machine_not_found`, ...).
  const code =
    body.error ??
    (err.status === 504 ? "timeout" : err.status === 404 ? "hub_outdated" : `http_${err.status}`);
  return new RemoteFileError(
    err.status,
    code,
    body.message ?? err.message,
    body.size,
    body.path,
    body.sha256,
  );
}

export async function readFile(
  machineId: string,
  path: string,
  cwd?: string,
): Promise<RemoteFile> {
  const query =
    `path=${encodeURIComponent(path)}` +
    (cwd ? `&cwd=${encodeURIComponent(cwd)}` : "");
  try {
    return await request<RemoteFile>(
      "GET",
      `/api/machines/${machineId}/fs/read?${query}`,
    );
  } catch (err) {
    throw remoteFileError(err);
  }
}

/** Replace a text file on the machine, only while it still hashes to `baseSha256`. */
export async function writeFile(
  machineId: string,
  path: string,
  dataBase64: string,
  baseSha256: string,
): Promise<{ path: string; size: number; sha256: string }> {
  try {
    return await request("PUT", `/api/machines/${machineId}/fs/write`, {
      path,
      data_base64: dataBase64,
      base_sha256: baseSha256,
    });
  } catch (err) {
    throw remoteFileError(err);
  }
}

// File operations (`fs/op`), transfers and zip. Errors are RemoteFileError
// with `code` (`exists`, `invalid`, `machine_outdated`, ...), `status`, `path`.
export type FsConflictPolicy = "error" | "keep_both" | "replace";

export type FsOp =
  | { op: "mkdir"; path: string }
  | { op: "create_file"; path: string }
  | { op: "rename"; path: string; new_name: string }
  | { op: "trash"; paths: string[] }
  | { op: "copy"; sources: string[]; dest_dir: string; on_conflict?: FsConflictPolicy }
  | { op: "move"; sources: string[]; dest_dir: string; on_conflict?: FsConflictPolicy };

/** Runs one file operation; resolves to the resulting absolute paths. */
export async function fsOp(
  machineId: string,
  op: FsOp,
  signal?: AbortSignal,
): Promise<string[]> {
  try {
    const res = await request<{ paths: string[] }>(
      "POST",
      `/api/machines/${machineId}/fs/op`,
      op,
      signal,
    );
    return res.paths;
  } catch (err) {
    throw remoteFileError(err);
  }
}

async function fsPost<T>(
  machineId: string,
  route: string,
  body: unknown,
  signal?: AbortSignal,
): Promise<T> {
  try {
    return await request<T>("POST", `/api/machines/${machineId}/fs/${route}`, body, signal);
  } catch (err) {
    throw remoteFileError(err);
  }
}

export const uploadBegin = (
  machineId: string,
  body: {
    dest_dir: string;
    filename: string;
    size: number;
    on_conflict: FsConflictPolicy;
    /** Offer positional chunks of exactly this size; the reply says if the node accepts them in any order. */
    chunk_bytes?: number;
  },
  signal?: AbortSignal,
) => fsPost<{ upload_id: string; parallel?: boolean }>(machineId, "upload/begin", body, signal);

export const uploadChunk = (
  machineId: string,
  uploadId: string,
  index: number,
  dataBase64: string,
  signal?: AbortSignal,
) =>
  fsPost<{ received: number }>(
    machineId,
    "upload/chunk",
    { upload_id: uploadId, index, data: dataBase64 },
    signal,
  );

export const uploadEnd = (machineId: string, uploadId: string, signal?: AbortSignal) =>
  fsPost<{ path: string; size: number }>(machineId, "upload/end", { upload_id: uploadId }, signal);

export const uploadAbort = (machineId: string, uploadId: string) =>
  fsPost<void>(machineId, "upload/abort", { upload_id: uploadId });

export interface RemoteRange {
  size: number;
  data_base64: string;
  eof: boolean;
}

/** Reads up to 4 MiB of a regular file starting at `offset`. */
export async function readRange(
  machineId: string,
  path: string,
  offset: number,
  length: number,
  signal?: AbortSignal,
): Promise<RemoteRange> {
  const query = `path=${encodeURIComponent(path)}&offset=${offset}&length=${length}`;
  try {
    return await request<RemoteRange>(
      "GET",
      `/api/machines/${machineId}/fs/read_range?${query}`,
      undefined,
      signal,
    );
  } catch (err) {
    throw remoteFileError(err);
  }
}

/** Zips files/folders on the machine; `path` is the zip to pull with `readRange`. */
export const zipPaths = (machineId: string, paths: string[], signal?: AbortSignal) =>
  fsPost<{ path: string; size: number; name: string }>(machineId, "zip", { paths }, signal);

// Bookmarks
export const listBookmarks = (machineId: string) =>
  request<Bookmark[]>("GET", `/api/machines/${machineId}/bookmarks`);
export const createBookmark = (
  machineId: string,
  path: string,
  label: string,
) =>
  request<Bookmark>("POST", `/api/machines/${machineId}/bookmarks`, {
    path,
    label,
  });
export const deleteBookmark = (bookmarkId: string) =>
  request<void>("DELETE", `/api/bookmarks/${bookmarkId}`);

// Spaces
export const listSpaces = () => request<SpaceInfo[]>("GET", "/api/spaces");

export const createSpace = (payload: CreateSpaceRequest) =>
  request<SpaceInfo>("POST", "/api/spaces", payload);

export const updateSpace = (spaceId: string, patch: UpdateSpaceRequest) =>
  request<SpaceInfo>("PATCH", `/api/spaces/${encodeURIComponent(spaceId)}`, patch);

export const deleteSpace = (spaceId: string) =>
  request<void>("DELETE", `/api/spaces/${encodeURIComponent(spaceId)}`);

// Workspace tabs
export const listWorkspaceGroups = (machineId: string) =>
  request<WorkspaceGroupInfo[]>(
    "GET",
    `/api/machines/${machineId}/workspace-groups`,
  );
export const createWorkspaceGroup = (
  machineId: string,
  name: string,
  spaceId?: string | null,
) =>
  request<WorkspaceGroupInfo>(
    "POST",
    `/api/machines/${machineId}/workspace-groups`,
    spaceId !== undefined ? { name, space_id: spaceId } : { name },
  );
export const reorderWorkspaceGroups = (machineId: string, groupIds: string[]) =>
  request<WorkspaceGroupInfo[]>(
    "PUT",
    `/api/machines/${machineId}/workspace-groups/order`,
    { group_ids: groupIds },
  );
export const deleteWorkspaceGroup = (machineId: string, groupId: string) =>
  request<void>(
    "DELETE",
    `/api/machines/${machineId}/workspace-groups/${groupId}`,
  );
export const renameWorkspaceGroup = (
  machineId: string,
  groupId: string,
  name: string,
) =>
  request<WorkspaceGroupInfo>(
    "PATCH",
    `/api/machines/${machineId}/workspace-groups/${groupId}`,
    { name },
  );
export const updateWorkspaceGroup = (
  machineId: string,
  groupId: string,
  patch: { name?: string; space_id?: string | null },
) =>
  request<WorkspaceGroupInfo>(
    "PATCH",
    `/api/machines/${machineId}/workspace-groups/${groupId}`,
    patch,
  );
export const renameTerminal = (
  machineId: string,
  terminalId: string,
  title: string,
) =>
  request<TerminalInfo>(
    "PATCH",
    `/api/machines/${machineId}/terminals/${terminalId}`,
    { title },
  );
export const assignTerminalWorkspaceGroup = (
  machineId: string,
  terminalId: string,
  workspaceGroupId: string | null,
) =>
  request<TerminalInfo>(
    "PUT",
    `/api/machines/${machineId}/terminals/${terminalId}/workspace-group`,
    { workspace_group_id: workspaceGroupId },
  );
export const saveWorkspaceLayout = (
  machineId: string,
  groupKey: string,
  root: WorkspaceLayoutNode | null,
  baseUpdatedAt: number | null,
) =>
  request<WorkspaceLayoutInfo>(
    "PUT",
    `/api/machines/${machineId}/workspace-layouts`,
    {
      group_key: groupKey,
      root,
      base_updated_at: baseUpdatedAt ?? -1,
    },
  );

// Agent runs: answer the open request (typed into the terminal by its node)
export const answerAgentRun = (
  runId: string,
  answer: { request_id: string; approve?: boolean; option_id?: string; text?: string; device_id: string },
  signal?: AbortSignal,
) => request<AgentRunInfo>("POST", `/api/agent-runs/${encodeURIComponent(runId)}/answer`, answer, signal);

// Registration
export const createRegistrationToken = (name: string) =>
  request<{ token: string; expires_at: number }>("POST", "/api/machines/register-token", { name });

// Device ID
export function getDeviceId(): string {
  if (typeof window === 'undefined') return '';
  let id = sessionStorage.getItem('tc-device-id');
  if (!id) {
    id = generateDeviceId();
    sessionStorage.setItem('tc-device-id', id);
  }
  return id;
}

// Mode
export const getMode = (machineId: string) =>
  request<{ controller_device_id: string | null }>(
    "GET",
    `/api/mode?machine_id=${encodeURIComponent(machineId)}`,
  );
export const requestControl = (machineId: string, deviceId: string) =>
  request<{ controller_device_id: string | null }>("POST", "/api/mode/control", {
    machine_id: machineId,
    device_id: deviceId,
  });
export const releaseControl = (machineId: string, deviceId: string) =>
  request<{ controller_device_id: string | null }>("POST", "/api/mode/release", {
    machine_id: machineId,
    device_id: deviceId,
  });
export function releaseControlKeepalive(
  machineId: string,
  deviceId: string,
): void {
  if (!_token) {
    return;
  }
  if (isSecureConnection()) {
    void request("POST", "/api/mode/release", { machine_id: machineId, device_id: deviceId }).catch(() => {});
    return;
  }

  const body = JSON.stringify({
    machine_id: machineId,
    device_id: deviceId,
  });
  const url =
    `${_baseUrl}/api/mode/release-beacon?token=${encodeURIComponent(_token)}`;
  if (typeof navigator !== "undefined" && navigator.sendBeacon) {
    const queued = navigator.sendBeacon(
      url,
      new Blob([body], { type: "application/json" }),
    );
    if (queued) {
      return;
    }
  }

  void fetch(url, {
    method: "POST",
    keepalive: true,
    headers: {
      "Content-Type": "application/json",
    },
    body,
  }).catch(() => {
    /* ignore unload races */
  });
}

// Machine Stats
export const getMachineStats = (machineId: string) =>
  request<ResourceStats>("GET", `/api/machines/${machineId}/stats`);

// Versions (hub 0.23+; older hubs answer 404/405)
/** This hub's version — also its built-in interface's — and the newest release. */
export interface HubVersionInfo {
  hub: string;
  latest: string | null;
  update_available: boolean;
  /** Present when the desktop app manages the hub's binaries (hub 0.57+):
   *  they follow Hub releases on their own. */
  managed?: ManagedHubInfo;
  /** What this hub can do that older hubs can't (hub 0.57+), e.g.
   *  `task-ai-cloud-write-back`. Missing on older hubs. */
  capabilities?: string[];
}
export type { ManagedHubInfo, ManagedUpdateOutcome } from "@offdesk/shared";
/** An online node; `version` is null for a node from before 0.23. */
export interface MachineVersionInfo {
  id: string;
  name: string;
  version: string | null;
  update_available: boolean;
}
export const getHubVersion = () => request<HubVersionInfo>("GET", "/api/version");
export const getMachineVersions = () => request<MachineVersionInfo[]>("GET", "/api/machines/versions");

// Settings
export const getSettings = () =>
  request<{ settings: Record<string, string> }>("GET", "/api/settings");
export const updateSettings = (settings: Record<string, string>) =>
  request<{ settings: Record<string, string> }>("PUT", "/api/settings", { settings });

// What the app last read from Cloud, kept per person (lib/cloudListCache.ts)
export interface HubCloudCacheEntry {
  key: string;
  etag: string;
  body: string;
}
export const getCloudCache = () =>
  request<{ entries: HubCloudCacheEntry[] }>("GET", "/api/cloud-cache");
export const putCloudCache = (entries: HubCloudCacheEntry[], remove: string[] = []) =>
  request<void>("PUT", "/api/cloud-cache", { entries, remove });
export const clearCloudCache = () => request<void>("DELETE", "/api/cloud-cache");

// Getting started: what was done and dismissed, per person, on every device.
export interface HubOnboarding {
  done: { phone: boolean; session: boolean; machine: boolean; remote: boolean };
  hidden: boolean;
  tips_seen: string[];
}
export const getOnboarding = () => request<HubOnboarding>("GET", "/api/onboarding");
export const markOnboardingTipSeen = (tip: string) =>
  request<HubOnboarding>("PATCH", "/api/onboarding", { tip_seen: tip });

export interface TaskAiDraftBotHint {
  id: string;
  name: string;
  role?: string;
}

export interface TaskAiDraftRequest {
  machine_id?: string;
  cwd?: string;
  prompt: string;
  image_paths?: string[];
  context_mode?: "light" | "codebase";
  pm_bot_id?: string | null;
  space_name?: string;
  recent_task_titles?: string[];
  available_bots?: TaskAiDraftBotHint[];
  locale?: string;
  /** Hubs with `task-ai-cloud-write-back`: save the draft to this Cloud task from the Hub. */
  cloud_write_back?: TaskAiCloudWriteBackRequest;
}

/** What the Hub needs to save an AI draft to a Cloud task as the person (OFF-191). */
export interface TaskAiCloudWriteBackRequest {
  task_id: string;
  /** The description version the draft replaces; a newer one is left alone. */
  base_version?: number | null;
  /** Must be the Hub's own Cloud, or the Hub declines. */
  base_url: string;
  /** This person's Cloud access token, for this one write; the Hub keeps it in memory only. */
  token: string;
  base_tags?: string[];
  base_start_date?: string | null;
  base_due_date?: string | null;
  /** The person's own words (title and notes), kept under the draft if it left them out. */
  original_note?: string;
  locale?: string;
}

/** How the Hub's save of the draft to Cloud stands. */
export interface TaskAiCloudWriteBackState {
  status: "pending" | "saving" | "saved" | "conflict" | "failed" | "skipped";
  attempts: number;
  error?: string | null;
  http_status?: number | null;
  version?: number | null;
}

export interface TaskAiDraftOutput {
  title: string;
  description: string;
  tags: string[];
  start_date?: string | null;
  due_date?: string | null;
  recurrence?: string | null;
  suggested_bot_id?: string | null;
  suggested_bot_reason?: string | null;
  related_files?: string[];
}

export interface TaskAiDraftResponse {
  ok: boolean;
  result?: TaskAiDraftOutput | null;
  error?: string | null;
  engine?: string | null;
  duration_ms?: number;
  machine_id?: string;
  pm_bot_id?: string | null;
}

export interface TaskAiDraftJobStartResponse {
  job_id: string;
  status: "running";
  machine_id?: string;
  pm_bot_id?: string | null;
  /** Whether the Hub took on saving the draft to Cloud; missing on older hubs. */
  cloud_write_back?: { accepted: boolean; reason?: string | null } | null;
}

export interface TaskAiDraftJobPollResponse extends TaskAiDraftResponse {
  job_id: string;
  status: "running" | "done" | "error";
  cloud_write_back?: TaskAiCloudWriteBackState | null;
}

export const draftTaskWithLocalAi = (body: TaskAiDraftRequest) =>
  request<TaskAiDraftResponse>("POST", "/api/tasks/ai-draft", body);

export const startTaskAiDraftJob = (body: TaskAiDraftRequest) =>
  request<TaskAiDraftJobStartResponse>("POST", "/api/tasks/ai-draft/jobs", body);

export const getTaskAiDraftJob = (jobId: string) =>
  request<TaskAiDraftJobPollResponse>(
    "GET",
    `/api/tasks/ai-draft/jobs/${encodeURIComponent(jobId)}`,
  );

// WebSocket URLs
export function terminalWsUrl(
  machineId: string,
  terminalId: string,
  deviceId?: string,
): string {
  const base = _baseUrl.replace(/^http/, "ws");
  const params = new URLSearchParams();
  if (_token) params.set("token", _token);
  if (deviceId) params.set("device_id", deviceId);
  // deflate-raw-v1 request: the hub acks only if the machine also supports
  // it; old hubs ignore the param and the stream stays uncompressed.
  // Escape hatch: localStorage "offdesk:compress" === "off".
  if (
    typeof localStorage !== "undefined" &&
    localStorage.getItem("offdesk:compress") !== "off"
  ) {
    params.set("compress", "deflate-raw-v1");
  }
  const qs = params.toString();
  return `${base}/ws/terminal/${machineId}/${terminalId}${qs ? '?' + qs : ''}`;
}

export function terminalPreviewsWsUrl(deviceId?: string): string {
  const base = _baseUrl.replace(/^http/, "ws");
  const params = new URLSearchParams();
  if (_token) params.set("token", _token);
  if (deviceId) params.set("device_id", deviceId);
  const qs = params.toString();
  return `${base}/ws/terminal-previews${qs ? '?' + qs : ''}`;
}

export function agentBrowserWsUrl(
  machineId: string,
  browserId: string,
  deviceId?: string,
): string {
  const base = _baseUrl.replace(/^http/, "ws");
  const params = new URLSearchParams();
  if (_token) params.set("token", _token);
  if (deviceId) params.set("device_id", deviceId);
  const qs = params.toString();
  return `${base}/ws/agent-browser/${encodeURIComponent(machineId)}/${encodeURIComponent(browserId)}${qs ? "?" + qs : ""}`;
}

/** A person takes control of an agent browser (last writer wins) or hands it back. */
export const controlAgentBrowser = (
  machineId: string,
  browserId: string,
  body: AgentBrowserControlRequest,
) =>
  request<AgentBrowserInfo>(
    "POST",
    `/api/machines/${encodeURIComponent(machineId)}/agent-browser/${encodeURIComponent(browserId)}/control`,
    body,
  );

/** Opens a new agent browser tab on the machine; resolves to its record (with `id`). */
export const openAgentBrowser = (machineId: string, url: string) =>
  request<AgentBrowserInfo>(
    "POST",
    `/api/machines/${encodeURIComponent(machineId)}/agent-browser`,
    { type: "open", url, opener_terminal_id: null },
  );

export const closeAgentBrowser = (machineId: string, browserId: string) =>
  request<unknown>(
    "POST",
    `/api/machines/${encodeURIComponent(machineId)}/agent-browser`,
    { type: "close", browser_id: browserId },
  );

export function eventsWsUrl(deviceId?: string, afterSeq?: number): string {
  const base = _baseUrl.replace(/^http/, "ws");
  const params = new URLSearchParams();
  if (_token) params.set("token", _token);
  if (deviceId) params.set("device_id", deviceId);
  if (afterSeq && afterSeq > 0) params.set("after_seq", String(afterSeq));
  const qs = params.toString();
  return `${base}/ws/events${qs ? '?' + qs : ''}`;
}


export function getBaseUrl(): string { return _baseUrl; }
export function getAuthToken(): string | null { return _token; }

// E2EE device management; requests follow the current encrypted/direct transport.
export interface SecureDevice {
  id: string; name: string; created_at: number; last_seen_at: number | null; revoked_at: number | null;
}
export interface SecurePairingRoute {
  kind: "local" | "remote";
  hub_url: string;
}
export interface SecurePairingCodeResponse {
  pairing_uri: string;
  hub_url: string;
  public_key: string;
  expires_at: number;
  routes: SecurePairingRoute[];
}
export const listSecureDevices = () => request<SecureDevice[]>("GET", "/api/security/devices");
export const createSecurePairingCode = (hubUrl?: string) =>
  request<SecurePairingCodeResponse>(
    "POST",
    "/api/security/pairing-codes",
    hubUrl ? { hub_url: hubUrl } : {},
  );
/** For a screen that has the hub's link but hasn't signed in with it yet. */
export async function listSecureDevicesAt(baseUrl: string, token: string): Promise<SecureDevice[]> {
  const res = await fetch(`${baseUrl}/api/security/devices`, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) throw new ApiError(res.status, await res.text());
  return await res.json() as SecureDevice[];
}
export const revokeSecureDevice = (id: string) => request<void>("DELETE", `/api/security/devices/${encodeURIComponent(id)}`);

// ── Headless Bots (Agent Sessions), Group Chat Channels, and Encrypted Vault ──

export type BotAgentKind = "claude" | "codex" | "antigravity" | "grok" | "kimi";
export type BotSessionStatus =
  | "starting"
  | "working"
  | "asked"
  | "idle"
  | "error"
  | "disconnected";

export interface BotSessionInfo {
  id: string;
  machine_id: string;
  agent_kind: BotAgentKind;
  cwd: string;
  title: string;
  status: BotSessionStatus;
  auto_run: boolean;
  acp_session_id?: string | null;
  workspace_group_id?: string | null;
  available_models?: Array<{
    model_id: string;
    name: string;
    description?: string | null;
  }>;
  current_model_id?: string | null;
  last_event_seq: number;
  created_at_ms: number;
}

export interface OpenAgentSessionTerminalResponse {
  terminal_id: string;
  machine_id: string;
  agent_kind: BotAgentKind;
  terminal?: TerminalInfo;
}

export interface BotEventEntry {
  seq: number;
  event: Record<string, unknown>;
}

export interface BotEventsPage {
  events: BotEventEntry[];
  last_seq: number;
}

export const listBotSessions = () =>
  request<BotSessionInfo[]>("GET", "/api/agent-sessions");

export const createBotSession = (
  machineId: string,
  body: {
    agent_kind: BotAgentKind;
    cwd: string;
    title?: string;
    auto_run?: boolean;
    model_id?: string;
    device_id?: string;
    space_id?: string;
    handle?: string;
    persistent?: boolean;
    bot?: boolean;
    external_ref?: string;
  },
) =>
  request<BotSessionInfo>(
    "POST",
    `/api/machines/${encodeURIComponent(machineId)}/agent-sessions`,
    body,
  );

export const promptBotSession = (
  machineId: string,
  sessionId: string,
  body: { text: string; device_id?: string },
) =>
  request<void>(
    "POST",
    `/api/machines/${encodeURIComponent(machineId)}/agent-sessions/${encodeURIComponent(sessionId)}/prompt`,
    body,
  );

export const setAgentSessionModel = (
  sessionId: string,
  modelId: string,
  effort?: string,
  deviceId?: string,
) => {
  const effectiveDeviceId = deviceId ?? (getDeviceId() || undefined);
  return request<void>(
    "POST",
    `/api/agent-sessions/${encodeURIComponent(sessionId)}/model`,
    {
      model_id: modelId,
      ...(effort?.trim() ? { effort: effort.trim() } : {}),
      ...(effectiveDeviceId ? { device_id: effectiveDeviceId } : {}),
    },
  );
};

export const openAgentSessionTerminal = (
  sessionId: string,
  options?: { deviceId?: string; cols?: number; rows?: number },
) => {
  const effectiveDeviceId = options?.deviceId ?? (getDeviceId() || undefined);
  return request<OpenAgentSessionTerminalResponse>(
    "POST",
    `/api/agent-sessions/${encodeURIComponent(sessionId)}/open-terminal`,
    {
      ...(effectiveDeviceId ? { device_id: effectiveDeviceId } : {}),
      ...(options?.cols ? { cols: options.cols } : {}),
      ...(options?.rows ? { rows: options.rows } : {}),
    },
  );
};

export const cancelBotSession = (
  machineId: string,
  sessionId: string,
  deviceId?: string,
) =>
  request<void>(
    "POST",
    `/api/machines/${encodeURIComponent(machineId)}/agent-sessions/${encodeURIComponent(sessionId)}/cancel${deviceId ? `?device_id=${encodeURIComponent(deviceId)}` : ""}`,
  );

export const resumeBotSession = (
  machineId: string,
  sessionId: string,
  deviceId?: string,
) =>
  request<BotSessionInfo>(
    "POST",
    `/api/machines/${encodeURIComponent(machineId)}/agent-sessions/${encodeURIComponent(sessionId)}/resume${deviceId ? `?device_id=${encodeURIComponent(deviceId)}` : ""}`,
  );

export const deleteBotSession = (
  machineId: string,
  sessionId: string,
  deviceId?: string,
) =>
  request<void>(
    "DELETE",
    `/api/machines/${encodeURIComponent(machineId)}/agent-sessions/${encodeURIComponent(sessionId)}${deviceId ? `?device_id=${encodeURIComponent(deviceId)}` : ""}`,
  );

export const renameBotSession = (
  machineId: string,
  sessionId: string,
  title: string,
  deviceId?: string,
) =>
  request<BotSessionInfo>(
    "PATCH",
    `/api/machines/${encodeURIComponent(machineId)}/agent-sessions/${encodeURIComponent(sessionId)}`,
    {
      title,
      ...(deviceId ? { device_id: deviceId } : {}),
    },
  );

export const getBotSessionEvents = (
  machineId: string,
  sessionId: string,
  fromSeq = 0,
  limit = 500,
) =>
  request<BotEventsPage>(
    "GET",
    `/api/machines/${encodeURIComponent(machineId)}/agent-sessions/${encodeURIComponent(sessionId)}/events?from_seq=${fromSeq}&limit=${limit}`,
  );

export interface AgentMessageInfo {
  id: string;
  thread_id: string;
  channel: string | null;
  from_terminal_id: string | null;
  from_label: string;
  to_terminal_id: string | null;
  to_label: string | null;
  body: string;
  draft_id: string | null;
  read_at: number | null;
  created_at: number;
}

export const listChatChannels = () =>
  request<string[]>("GET", "/api/chat/channels");

export const listChannelMessages = (channel: string, limit = 100) =>
  request<AgentMessageInfo[]>(
    "GET",
    `/api/messages?channel=${encodeURIComponent(channel)}&limit=${limit}`,
  );

export const sendChannelMessage = (
  channel: string,
  body: { body: string; from_label?: string; thread_id?: string },
) =>
  request<{ message: AgentMessageInfo; routed_bots: string[] }>(
    "POST",
    `/api/chat/channels/${encodeURIComponent(channel)}/send`,
    body,
  );

export type VaultCategory =
  | "api_key"
  | "token"
  | "password"
  | "ssh_key"
  | "account"
  | "ssh"
  | "other"
  | (string & {});

export interface VaultSecretSummary {
  id: string;
  name: string;
  category: VaultCategory;
  project_group: string;
  env_var: string | null;
  username: string | null;
  masked_preview: string;
  notes: string | null;
  created_at: number;
  updated_at: number;
}

export const listVaultSecrets = (project?: string) =>
  request<VaultSecretSummary[]>(
    "GET",
    project ? `/api/vault?project=${encodeURIComponent(project)}` : "/api/vault",
  );

export const createVaultSecret = (body: {
  name: string;
  category?: VaultCategory;
  project_group?: string;
  env_var?: string;
  username?: string;
  secret_value: string;
  notes?: string;
}) => request<VaultSecretSummary>("POST", "/api/vault", body);

export const updateVaultSecret = (
  id: string,
  body: {
    name?: string;
    category?: VaultCategory;
    project_group?: string;
    env_var?: string | null;
    username?: string | null;
    secret_value?: string;
    notes?: string | null;
  },
) =>
  request<VaultSecretSummary>(
    "PATCH",
    `/api/vault/${encodeURIComponent(id)}`,
    body,
  );

export const deleteVaultSecret = (id: string) =>
  request<void>("DELETE", `/api/vault/${encodeURIComponent(id)}`);

export const revealVaultSecret = (id: string) =>
  request<{ value: string }>("POST", `/api/vault/${encodeURIComponent(id)}/reveal`);
