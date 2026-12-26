import {
  createTodo,
  deleteDraft,
  deleteTodo,
  listDrafts,
  listTodos,
  patchTodo,
  updateDraft,
  upsertDraft,
  type DraftInfo,
  type TodoInfo,
  type TodoPriority,
  type TodoStatus,
} from "./api";

/**
 * Canonical task lifecycle shared with Offdesk Cloud (`tasks.status`).
 * Legacy local `"open"` todos normalize to `"not-started"`.
 */
export type UnifiedTaskStatus =
  | "not-started"
  | "in-progress"
  | "in-review"
  | "done"
  | "canceled";

export type DataSourceMode = "local" | "cloud";

/**
 * Wire shape returned by Offdesk Cloud `/api/tasks` (both `kind: "task"` and `kind: "doc"`).
 * Matches `Task` in `offdesk-cloud/src/tasks.ts`.
 */
export interface CloudTaskRecord {
  id: string;
  ref: string;
  kind: "task" | "doc";
  name: string;
  description: string | null;
  version: number;
  status: UnifiedTaskStatus;
  tags: string[];
  startDate: string | null;
  dueDate: string | null;
  dueHasTime: boolean;
  assignee: {
    id: string;
    name: string;
    username: string | null;
    image: string | null;
  } | null;
  /** The agent on it, last known. */
  agent?: { name: string } | null;
  team: { id: string; name: string } | null;
  path: string;
  commentCount: number;
  attachmentCount: number;
  publicToken: string | null;
  source: { id: string; ref: string; name: string; kind: "task" | "doc" } | null;
  doneAt: string | null;
  /** Absent from a Cloud that can't cancel tasks yet. */
  canceledAt?: string | null;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface UnifiedTask {
  id: string;
  source: DataSourceMode;
  ref: string | null;
  title: string;
  description: string;
  status: UnifiedTaskStatus;
  tags: string[];
  startDate: string | null;
  dueDate: string | null;
  dueHasTime: boolean;
  priority?: TodoPriority;
  archivedAt: string | null;
  doneAt: string | null;
  createdAt: string;
  updatedAt: string;
  team: { id: string; name: string } | null;
  assignee: CloudTaskRecord["assignee"];
  commentCount: number;
  attachmentCount: number;
  /** Non-null on local rows already migrated to Cloud. */
  cloudId: string | null;
  cloudRef: string | null;
  cloudSyncedAt: number | null;
}

export interface UnifiedOutput {
  id: string;
  source: DataSourceMode;
  ref: string | null;
  title: string;
  content: string;
  tags: string[];
  archived: boolean;
  publicToken: string | null;
  createdAt: string;
  updatedAt: string;
  team: { id: string; name: string } | null;
  sourceTerminalId: string | null;
  /** Non-null on local drafts already migrated to Cloud. */
  cloudId: string | null;
  cloudRef: string | null;
  cloudSyncedAt: number | null;
}

export interface CreateUnifiedTaskInput {
  title: string;
  description?: string;
  status?: UnifiedTaskStatus;
  tags?: string[];
  startDate?: string | null;
  dueDate?: string | null;
  priority?: TodoPriority;
  spaceId?: string | null;
}

export interface UpdateUnifiedTaskInput {
  title?: string;
  description?: string;
  status?: UnifiedTaskStatus;
  tags?: string[];
  startDate?: string | null;
  dueDate?: string | null;
  priority?: TodoPriority;
  archivedAt?: string | null;
}

export interface CreateUnifiedOutputInput {
  title: string;
  content: string;
  tags?: string[];
  spaceId?: string | null;
}

export interface UpdateUnifiedOutputInput {
  title?: string;
  content?: string;
  tags?: string[];
  archived?: boolean;
}

export interface TaskOutputDataSource {
  readonly mode: DataSourceMode;
  listTasks(): Promise<UnifiedTask[]>;
  createTask(input: CreateUnifiedTaskInput): Promise<UnifiedTask>;
  updateTask(id: string, patch: UpdateUnifiedTaskInput): Promise<UnifiedTask>;
  deleteTask(id: string): Promise<void>;
  listOutputs(): Promise<UnifiedOutput[]>;
  createOutput(input: CreateUnifiedOutputInput): Promise<UnifiedOutput>;
  updateOutput(id: string, patch: UpdateUnifiedOutputInput): Promise<UnifiedOutput>;
  deleteOutput(id: string): Promise<void>;
}

export function normalizeTaskStatus(
  status: TodoStatus | UnifiedTaskStatus | string | null | undefined,
): UnifiedTaskStatus {
  switch (status) {
    case "in-progress":
      return "in-progress";
    case "in-review":
      return "in-review";
    case "done":
      return "done";
    case "canceled":
      return "canceled";
    case "not-started":
    case "open":
    default:
      return "not-started";
  }
}

function msToIso(ms: number | null | undefined): string | null {
  if (typeof ms !== "number" || !Number.isFinite(ms)) return null;
  return new Date(ms).toISOString();
}

function isoToMs(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? parsed : null;
}

export function mapLocalTodoToUnifiedTask(todo: TodoInfo): UnifiedTask {
  return {
    id: todo.id,
    source: "local",
    ref: todo.cloud_ref ?? null,
    title: todo.title,
    description: todo.notes,
    status: normalizeTaskStatus(todo.status),
    tags: todo.tags ?? [],
    startDate: todo.start_date ?? null,
    dueDate: todo.due_date ?? null,
    dueHasTime: false,
    priority: todo.priority,
    archivedAt: msToIso(todo.archived_at),
    doneAt: msToIso(todo.completed_at),
    createdAt: msToIso(todo.created_at) ?? new Date(0).toISOString(),
    updatedAt: msToIso(todo.updated_at) ?? new Date(0).toISOString(),
    team: null,
    assignee: null,
    commentCount: 0,
    attachmentCount: todo.attachments?.length ?? 0,
    cloudId: todo.cloud_id ?? null,
    cloudRef: todo.cloud_ref ?? null,
    cloudSyncedAt: todo.cloud_synced_at ?? null,
  };
}

export function mapCloudTaskToUnifiedTask(task: CloudTaskRecord): UnifiedTask {
  return {
    id: task.id,
    source: "cloud",
    ref: task.ref,
    title: task.name,
    description: task.description ?? "",
    status: normalizeTaskStatus(task.status),
    tags: task.tags ?? [],
    startDate: task.startDate ?? null,
    dueDate: task.dueDate ?? null,
    dueHasTime: Boolean(task.dueHasTime),
    archivedAt: task.archivedAt ?? null,
    doneAt: task.doneAt ?? null,
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
    team: task.team ?? null,
    assignee: task.assignee ?? null,
    commentCount: task.commentCount ?? 0,
    attachmentCount: task.attachmentCount ?? 0,
    cloudId: task.id,
    cloudRef: task.ref,
    cloudSyncedAt: isoToMs(task.updatedAt),
  };
}

export function mapLocalDraftToUnifiedOutput(draft: DraftInfo): UnifiedOutput {
  return {
    id: draft.id,
    source: "local",
    ref: draft.cloud_ref ?? null,
    title: draft.title || draft.content.split(/\r?\n/, 1)[0]?.slice(0, 80) || "Untitled",
    content: draft.content,
    tags: draft.tags ?? [],
    archived: Boolean(draft.archived),
    publicToken: null,
    createdAt: msToIso(draft.created_at) ?? new Date(0).toISOString(),
    updatedAt: msToIso(draft.updated_at) ?? new Date(0).toISOString(),
    team: null,
    sourceTerminalId: draft.source_terminal_id ?? null,
    cloudId: draft.cloud_id ?? null,
    cloudRef: draft.cloud_ref ?? null,
    cloudSyncedAt: draft.cloud_synced_at ?? null,
  };
}

export function mapCloudDocToUnifiedOutput(doc: CloudTaskRecord): UnifiedOutput {
  return {
    id: doc.id,
    source: "cloud",
    ref: doc.ref,
    title: doc.name,
    content: doc.description ?? "",
    tags: doc.tags ?? [],
    archived: Boolean(doc.archivedAt),
    publicToken: doc.publicToken ?? null,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
    team: doc.team ?? null,
    sourceTerminalId: null,
    cloudId: doc.id,
    cloudRef: doc.ref,
    cloudSyncedAt: isoToMs(doc.updatedAt),
  };
}

/**
 * Builds the Cloud `POST /api/tasks` body for migrating a local ODK `TodoInfo`.
 * Only appends a `p1`/`p2`/`p3` tag when the user explicitly set priority >= 1.
 */
export function buildCloudTaskCreatePayload(
  todo: TodoInfo,
  opts?: { sourceDocCloudId?: string | null },
): {
  kind: "task";
  name: string;
  description: string | null;
  status: UnifiedTaskStatus;
  tags: string[];
  startDate: string | null;
  dueDate: string | null;
  sourceId?: string;
} {
  const tagSet = new Set(
    (todo.tags ?? []).map((t) => t.trim()).filter((t) => t.length > 0),
  );
  if (todo.priority >= 1 && todo.priority <= 3) {
    // The Hub's 3 is the highest, Cloud's p1 is
    tagSet.add(`p${4 - todo.priority}`);
  }
  const trimmedNotes = todo.notes.trim();
  return {
    kind: "task",
    name: todo.title.trim() || "Untitled task",
    description: trimmedNotes.length > 0 ? trimmedNotes : null,
    status: normalizeTaskStatus(todo.status),
    tags: Array.from(tagSet),
    startDate: todo.start_date ?? null,
    dueDate: todo.due_date ?? null,
    ...(opts?.sourceDocCloudId ? { sourceId: opts.sourceDocCloudId } : {}),
  };
}

/**
 * Builds the Cloud `POST /api/tasks` body (`kind: "doc"`) for migrating a local ODK `DraftInfo`.
 */
export function buildCloudDocCreatePayload(draft: DraftInfo): {
  kind: "doc";
  name: string;
  description: string | null;
  tags: string[];
} {
  const firstLine = draft.content
    .split(/\r?\n/)
    .map((line) => line.replace(/^#+\s*/, "").trim())
    .find((line) => line.length > 0);
  const name = draft.title.trim() || firstLine?.slice(0, 120) || "Untitled doc";
  const trimmedContent = draft.content.trim();
  return {
    kind: "doc",
    name,
    description: trimmedContent.length > 0 ? draft.content : null,
    tags: Array.from(
      new Set((draft.tags ?? []).map((t) => t.trim()).filter((t) => t.length > 0)),
    ),
  };
}

/** Offdesk Cloud rejects a task/doc body longer than this (`MAX_BODY` in offdesk-cloud). */
export const CLOUD_DOC_MAX_CHARS = 200_000;

/** A local doc whose body Cloud would refuse (usually inline base64 screenshots). */
export function isDraftTooLargeForCloud(
  draft: Pick<DraftInfo, "content" | "summary_only" | "content_bytes">,
): boolean {
  if (draft.summary_only && typeof draft.content_bytes === "number") {
    return draft.content_bytes > CLOUD_DOC_MAX_CHARS;
  }
  return (draft.content ?? "").length > CLOUD_DOC_MAX_CHARS;
}

/**
 * Returns local todos and drafts that have not yet been migrated to Offdesk Cloud.
 * Drafts Cloud would refuse as too large are listed apart in `tooLarge` and not
 * counted in `total`, so prompts and auto-sync don't retry them forever.
 */
export function listUnmigratedLocalItems(
  todos: readonly TodoInfo[],
  drafts: readonly DraftInfo[],
): { todos: TodoInfo[]; drafts: DraftInfo[]; tooLarge: DraftInfo[]; total: number } {
  const pendingTodos = todos.filter((t) => !t.cloud_id);
  const pendingDrafts: DraftInfo[] = [];
  const tooLarge: DraftInfo[] = [];
  for (const d of drafts) {
    if (d.cloud_id) continue;
    if (isDraftTooLargeForCloud(d)) tooLarge.push(d);
    else pendingDrafts.push(d);
  }
  return {
    todos: pendingTodos,
    drafts: pendingDrafts,
    tooLarge,
    total: pendingTodos.length + pendingDrafts.length,
  };
}

/**
 * Local Hub SQLite implementation of `TaskOutputDataSource` (used before Cloud sign-in).
 */
export function createLocalHubDataSource(): TaskOutputDataSource {
  return {
    mode: "local",
    async listTasks() {
      const rows = await listTodos({ view: "all" });
      return rows.map(mapLocalTodoToUnifiedTask);
    },
    async createTask(input) {
      const created = await createTodo({
        title: input.title,
        notes: input.description ?? "",
        priority: input.priority ?? 0,
        due_date: input.dueDate ?? null,
        tags: input.tags ?? [],
        space_id: input.spaceId ?? null,
      });
      if (
        (input.status && input.status !== "not-started") ||
        input.startDate
      ) {
        const patched = await patchTodo(created.id, {
          ...(input.status ? { status: input.status } : {}),
          ...(input.startDate ? { start_date: input.startDate } : {}),
        });
        return mapLocalTodoToUnifiedTask(patched);
      }
      return mapLocalTodoToUnifiedTask(created);
    },
    async updateTask(id, patch) {
      const updated = await patchTodo(id, {
        ...(patch.title !== undefined ? { title: patch.title } : {}),
        ...(patch.description !== undefined ? { notes: patch.description } : {}),
        ...(patch.status !== undefined ? { status: patch.status } : {}),
        ...(patch.priority !== undefined ? { priority: patch.priority } : {}),
        ...(patch.startDate !== undefined ? { start_date: patch.startDate } : {}),
        ...(patch.dueDate !== undefined ? { due_date: patch.dueDate } : {}),
        ...(patch.tags !== undefined ? { tags: patch.tags } : {}),
        ...(patch.archivedAt !== undefined
          ? { archived_at: isoToMs(patch.archivedAt) }
          : {}),
      });
      return mapLocalTodoToUnifiedTask(updated);
    },
    async deleteTask(id) {
      await deleteTodo(id);
    },
    async listOutputs() {
      const rows = await listDrafts({ summaryOnly: true });
      return rows.map(mapLocalDraftToUnifiedOutput);
    },
    async createOutput(input) {
      const created = await upsertDraft({
        title: input.title,
        content: input.content,
        tags: input.tags,
        space_id: input.spaceId ?? null,
        force_new: true,
      });
      return mapLocalDraftToUnifiedOutput(created);
    },
    async updateOutput(id, patch) {
      const updated = await updateDraft(id, {
        ...(patch.title !== undefined ? { title: patch.title } : {}),
        ...(patch.content !== undefined ? { content: patch.content } : {}),
        ...(patch.tags !== undefined ? { tags: patch.tags } : {}),
        ...(patch.archived !== undefined ? { archived: patch.archived } : {}),
      });
      return mapLocalDraftToUnifiedOutput(updated);
    },
    async deleteOutput(id) {
      await deleteDraft(id);
    },
  };
}

export interface CloudApiDataSourceConfig {
  baseUrl: string;
  getAccessToken: () => Promise<string | null> | string | null;
  fetchImpl?: typeof fetch;
}

/**
 * Offdesk Cloud REST API implementation of `TaskOutputDataSource` (Cloud-first single
 * source of truth once the user is signed into Offdesk Cloud).
 */
export function createCloudApiDataSource(
  config: CloudApiDataSourceConfig,
): TaskOutputDataSource {
  const baseUrl = config.baseUrl.replace(/\/+$/, "");
  const fetchFn = config.fetchImpl ?? fetch;

  async function cloudRequest<T>(
    method: string,
    path: string,
    body?: unknown,
  ): Promise<T> {
    const token = await config.getAccessToken();
    const headers: Record<string, string> = {
      Accept: "application/json",
    };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body !== undefined) headers["Content-Type"] = "application/json";
    const res = await fetchFn(`${baseUrl}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      credentials: "include",
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new Error(`Cloud API ${method} ${path} failed (${res.status}): ${text}`);
    }
    if (res.status === 204) return undefined as T;
    return (await res.json()) as T;
  }

  return {
    mode: "cloud",
    async listTasks() {
      const rows = await cloudRequest<CloudTaskRecord[]>("GET", "/api/tasks?kind=task");
      return rows.map(mapCloudTaskToUnifiedTask);
    },
    async createTask(input) {
      const created = await cloudRequest<CloudTaskRecord>("POST", "/api/tasks", {
        kind: "task",
        name: input.title,
        description: input.description ?? null,
        status: input.status ?? "not-started",
        tags: input.tags ?? [],
        startDate: input.startDate ?? null,
        dueDate: input.dueDate ?? null,
      });
      return mapCloudTaskToUnifiedTask(created);
    },
    async updateTask(id, patch) {
      const updated = await cloudRequest<CloudTaskRecord>(
        "PATCH",
        `/api/tasks/${encodeURIComponent(id)}`,
        {
          ...(patch.title !== undefined ? { name: patch.title } : {}),
          ...(patch.description !== undefined
            ? { description: patch.description }
            : {}),
          ...(patch.status !== undefined ? { status: patch.status } : {}),
          ...(patch.tags !== undefined ? { tags: patch.tags } : {}),
          ...(patch.startDate !== undefined ? { startDate: patch.startDate } : {}),
          ...(patch.dueDate !== undefined ? { dueDate: patch.dueDate } : {}),
        },
      );
      return mapCloudTaskToUnifiedTask(updated);
    },
    async deleteTask(id) {
      await cloudRequest<void>("DELETE", `/api/tasks/${encodeURIComponent(id)}`);
    },
    async listOutputs() {
      const rows = await cloudRequest<CloudTaskRecord[]>("GET", "/api/tasks?kind=doc");
      return rows.map(mapCloudDocToUnifiedOutput);
    },
    async createOutput(input) {
      const created = await cloudRequest<CloudTaskRecord>("POST", "/api/tasks", {
        kind: "doc",
        name: input.title,
        description: input.content,
        tags: input.tags ?? [],
      });
      return mapCloudDocToUnifiedOutput(created);
    },
    async updateOutput(id, patch) {
      const updated = await cloudRequest<CloudTaskRecord>(
        "PATCH",
        `/api/tasks/${encodeURIComponent(id)}`,
        {
          ...(patch.title !== undefined ? { name: patch.title } : {}),
          ...(patch.content !== undefined ? { description: patch.content } : {}),
          ...(patch.tags !== undefined ? { tags: patch.tags } : {}),
        },
      );
      return mapCloudDocToUnifiedOutput(updated);
    },
    async deleteOutput(id) {
      await cloudRequest<void>("DELETE", `/api/tasks/${encodeURIComponent(id)}`);
    },
  };
}
