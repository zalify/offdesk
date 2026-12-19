import { DEFAULT_CLOUD_BASE_URL } from "./cloudClient";
import {
  getTodoAttachment,
  patchTodo,
  updateDraft,
  type DraftInfo,
  type TodoInfo,
} from "./api";
import {
  buildCloudDocCreatePayload,
  buildCloudTaskCreatePayload,
  listUnmigratedLocalItems,
  type CloudTaskRecord,
} from "./cloudDataSource";

/** The same Cloud the app signs in to by default. */
export const DEFAULT_OFFDESK_CLOUD_ORIGIN = DEFAULT_CLOUD_BASE_URL;

export interface CloudTeamSummary {
  id: string;
  name: string;
  slug: string;
  key: string;
  role?: string;
}

export interface CloudMeResponse {
  user: {
    id: string;
    name: string;
    email: string;
    image?: string | null;
    username?: string | null;
  };
}

export interface CloudAuthContext {
  baseUrl: string;
  token: string;
  /** `null` targets the user's Personal list; a team ID sets `X-Offdesk-Team`. */
  teamId?: string | null;
  fetchImpl?: typeof fetch;
}

export interface CloudMigrationProgress {
  phase: "drafts" | "todos" | "attachments" | "done";
  completed: number;
  total: number;
  migratedDrafts: number;
  migratedTodos: number;
  migratedAttachments: number;
  currentTitle?: string;
}

export interface CloudMigrationResult {
  migratedDrafts: number;
  migratedTodos: number;
  migratedAttachments: number;
  skippedDrafts: number;
  skippedTodos: number;
  errors: Array<{ kind: "draft" | "todo" | "attachment"; id: string; title: string; message: string }>;
}

function normalizeOrigin(baseUrl: string): string {
  const trimmed = baseUrl.trim();
  if (!trimmed) return DEFAULT_OFFDESK_CLOUD_ORIGIN;
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  return withScheme.replace(/\/+$/, "").replace(/\/api\/v1$/i, "");
}

function buildHeaders(
  ctx: CloudAuthContext,
  opts?: { json?: boolean },
): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: "application/json",
    Authorization: `Bearer ${ctx.token}`,
  };
  if (ctx.teamId) {
    headers["X-Offdesk-Team"] = ctx.teamId;
  }
  if (opts?.json) {
    headers["Content-Type"] = "application/json";
  }
  return headers;
}

async function cloudJsonRequest<T>(
  ctx: CloudAuthContext,
  method: string,
  path: string,
  body?: unknown,
): Promise<T> {
  const fetchFn = ctx.fetchImpl ?? fetch;
  const origin = normalizeOrigin(ctx.baseUrl);
  const res = await fetchFn(`${origin}${path}`, {
    method,
    headers: buildHeaders(ctx, { json: body !== undefined }),
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(
      `Cloud ${method} ${path} failed (${res.status}): ${errText || res.statusText}`,
    );
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export async function fetchCloudMe(ctx: CloudAuthContext): Promise<CloudMeResponse> {
  return cloudJsonRequest<CloudMeResponse>(ctx, "GET", "/api/me");
}

export async function fetchCloudTeams(
  ctx: CloudAuthContext,
): Promise<CloudTeamSummary[]> {
  const data = await cloudJsonRequest<{ teams?: CloudTeamSummary[] }>(
    ctx,
    "GET",
    "/api/teams",
  );
  return Array.isArray(data?.teams) ? data.teams : [];
}

export async function fetchCloudTasks(
  ctx: CloudAuthContext,
  kind: "task" | "doc" = "task",
): Promise<CloudTaskRecord[]> {
  const data = await cloudJsonRequest<CloudTaskRecord[] | { tasks?: CloudTaskRecord[] }>(
    ctx,
    "GET",
    `/api/tasks?kind=${kind}`,
  );
  if (Array.isArray(data)) return data;
  return Array.isArray(data?.tasks) ? data.tasks : [];
}

export async function createCloudTaskRecord(
  ctx: CloudAuthContext,
  payload: Record<string, unknown>,
): Promise<CloudTaskRecord> {
  return cloudJsonRequest<CloudTaskRecord>(ctx, "POST", "/api/tasks", payload);
}

/** The ids Cloud accepts for a new task or doc (`createTask` in offdesk-cloud). */
const CLOUD_RECORD_ID = /^[A-Za-z0-9-]{8,64}$/;

/**
 * Creates the Cloud copy of a local doc or todo under the local row's own id, so
 * it can only ever exist once: when two devices (the desktop and phone apps both
 * sync) upload the same row at the same moment, Cloud lets one insert in and the
 * other adopts that copy instead of making a second one (OFF-182).
 */
export async function createOrAdoptCloudRecord(
  ctx: CloudAuthContext,
  localId: string,
  payload: Record<string, unknown>,
): Promise<CloudTaskRecord> {
  const id = CLOUD_RECORD_ID.test(localId) ? localId : null;
  try {
    return await createCloudTaskRecord(ctx, id ? { ...payload, id } : payload);
  } catch (err) {
    if (!id) throw err;
    const existing = await cloudJsonRequest<CloudTaskRecord>(
      ctx,
      "GET",
      `/api/tasks/${encodeURIComponent(id)}`,
    ).catch(() => null);
    if (existing?.id === id) return existing;
    throw err;
  }
}

export async function uploadCloudAttachment(
  ctx: CloudAuthContext,
  cloudTaskId: string,
  file: { filename: string; mime: string; bytes: Uint8Array },
): Promise<{ id: string }> {
  const fetchFn = ctx.fetchImpl ?? fetch;
  const origin = normalizeOrigin(ctx.baseUrl);
  const form = new FormData();
  const blob = new Blob([file.bytes.buffer as ArrayBuffer], {
    type: file.mime || "application/octet-stream",
  });
  form.append("file", blob, file.filename || "attachment.bin");
  const res = await fetchFn(
    `${origin}/api/tasks/${encodeURIComponent(cloudTaskId)}/attachments`,
    {
      method: "POST",
      headers: buildHeaders(ctx),
      body: form,
    },
  );
  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(
      `Cloud attachment upload failed (${res.status}): ${errText || res.statusText}`,
    );
  }
  return (await res.json()) as { id: string };
}

function decodeBase64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export interface ExistingCloudItemSummary {
  id: string;
  title: string;
  ref?: string | null;
}

export interface MigrateLocalDataOptions {
  cloud: CloudAuthContext;
  todos: readonly TodoInfo[];
  drafts: readonly DraftInfo[];
  /**
   * Already-fetched Cloud docs/tasks used to deduplicate by normalized title
   * (prevents multi-device or reload races from creating duplicate Cloud copies).
   */
  existingCloudDocs?: readonly ExistingCloudItemSummary[];
  existingCloudTasks?: readonly ExistingCloudItemSummary[];
  onProgress?: (progress: CloudMigrationProgress) => void;
  /** Optional overrides for testing without hitting live Hub endpoints. */
  hubAdapters?: {
    stampDraft: (
      draftId: string,
      anchor: { cloud_id: string; cloud_ref: string; cloud_synced_at: number },
    ) => Promise<unknown>;
    stampTodo: (
      todoId: string,
      anchor: { cloud_id: string; cloud_ref: string; cloud_synced_at: number },
    ) => Promise<unknown>;
    loadTodoAttachment?: (
      todoId: string,
      attachmentId: string,
    ) => Promise<{ filename: string; mime: string; data_base64: string }>;
  };
}

let activeMigrationLock = false;

function normalizeDedupTitle(raw: string | null | undefined): string {
  return (raw ?? "").trim().toLowerCase().replace(/\s+/g, " ");
}

/**
 * Idempotently migrates all un-migrated local Hub drafts (`kind='doc'`) and todos
 * (`kind='task'`, plus any attachments) into Offdesk Cloud, stamping `cloud_id`,
 * `cloud_ref`, and `cloud_synced_at` back onto each local row so retries never duplicate.
 * Enforces a module-level concurrency lock so concurrent calls never race and duplicate.
 */
export async function migrateLocalDataToCloud(
  options: MigrateLocalDataOptions,
): Promise<CloudMigrationResult> {
  if (activeMigrationLock) {
    return {
      migratedDrafts: 0,
      migratedTodos: 0,
      migratedAttachments: 0,
      skippedDrafts: options.drafts.length,
      skippedTodos: options.todos.length,
      errors: [],
    };
  }
  activeMigrationLock = true;
  try {
    return await runMigrateLocalDataToCloud(options);
  } finally {
    activeMigrationLock = false;
  }
}

async function runMigrateLocalDataToCloud(
  options: MigrateLocalDataOptions,
): Promise<CloudMigrationResult> {
  const { cloud, todos, drafts, onProgress } = options;
  const stampDraft =
    options.hubAdapters?.stampDraft ??
    ((draftId, anchor) => updateDraft(draftId, anchor));
  const stampTodo =
    options.hubAdapters?.stampTodo ??
    ((todoId, anchor) => patchTodo(todoId, anchor));
  const loadTodoAttachment =
    options.hubAdapters?.loadTodoAttachment ??
    ((todoId, attachmentId) => getTodoAttachment(todoId, attachmentId));

  const unmigrated = listUnmigratedLocalItems(todos, drafts);
  const total = unmigrated.total;
  let completed = 0;
  let migratedDrafts = 0;
  let migratedTodos = 0;
  let migratedAttachments = 0;
  const errors: CloudMigrationResult["errors"] = [];

  const existingDocByTitle = new Map<string, ExistingCloudItemSummary>();
  for (const doc of options.existingCloudDocs ?? []) {
    const key = normalizeDedupTitle(doc.title);
    if (key && !existingDocByTitle.has(key)) {
      existingDocByTitle.set(key, doc);
    }
  }
  const existingTaskByTitle = new Map<string, ExistingCloudItemSummary>();
  for (const task of options.existingCloudTasks ?? []) {
    const key = normalizeDedupTitle(task.title);
    if (key && !existingTaskByTitle.has(key)) {
      existingTaskByTitle.set(key, task);
    }
  }

  // Map local draft ID -> Cloud doc ID (including already-migrated drafts) so linked todos preserve sourceId
  const draftToCloudId = new Map<string, string>();
  for (const d of drafts) {
    if (d.cloud_id) draftToCloudId.set(d.id, d.cloud_id);
  }

  // 1. Migrate drafts -> Cloud docs (kind='doc')
  for (const draft of unmigrated.drafts) {
    const title = draft.title || "Untitled doc";
    onProgress?.({
      phase: "drafts",
      completed,
      total,
      migratedDrafts,
      migratedTodos,
      migratedAttachments,
      currentTitle: title,
    });
    try {
      const dedupKey = normalizeDedupTitle(draft.title);
      const existingMatch = dedupKey ? existingDocByTitle.get(dedupKey) : undefined;
      let targetCloudId: string;
      let targetCloudRef: string;
      if (existingMatch) {
        // Already exists in Cloud (e.g. uploaded by another device) — link instead of duplicating
        targetCloudId = existingMatch.id;
        targetCloudRef = existingMatch.ref || "";
      } else {
        const payload = buildCloudDocCreatePayload(draft);
        const created = await createOrAdoptCloudRecord(cloud, draft.id, payload);
        targetCloudId = created.id;
        targetCloudRef = created.ref;
        if (dedupKey) {
          existingDocByTitle.set(dedupKey, {
            id: targetCloudId,
            title: draft.title,
            ref: targetCloudRef,
          });
        }
      }
      const syncedAt = Date.now();
      await stampDraft(draft.id, {
        cloud_id: targetCloudId,
        cloud_ref: targetCloudRef,
        cloud_synced_at: syncedAt,
      });
      draftToCloudId.set(draft.id, targetCloudId);
      migratedDrafts += 1;
    } catch (err) {
      errors.push({
        kind: "draft",
        id: draft.id,
        title,
        message: err instanceof Error ? err.message : String(err),
      });
    }
    completed += 1;
  }

  // 2. Migrate todos -> Cloud tasks (kind='task') + attachments
  for (const todo of unmigrated.todos) {
    onProgress?.({
      phase: "todos",
      completed,
      total,
      migratedDrafts,
      migratedTodos,
      migratedAttachments,
      currentTitle: todo.title,
    });
    try {
      const dedupKey = normalizeDedupTitle(todo.title);
      const existingMatch = dedupKey ? existingTaskByTitle.get(dedupKey) : undefined;
      let targetCloudId: string;
      let targetCloudRef: string;
      if (existingMatch) {
        targetCloudId = existingMatch.id;
        targetCloudRef = existingMatch.ref || "";
      } else {
        const sourceDocCloudId = todo.draft_id
          ? (draftToCloudId.get(todo.draft_id) ?? null)
          : null;
        const payload = buildCloudTaskCreatePayload(todo, { sourceDocCloudId });
        const created = await createOrAdoptCloudRecord(cloud, todo.id, payload);
        targetCloudId = created.id;
        targetCloudRef = created.ref;
        if (dedupKey) {
          existingTaskByTitle.set(dedupKey, {
            id: targetCloudId,
            title: todo.title,
            ref: targetCloudRef,
          });
        }
      }
      const syncedAt = Date.now();
      await stampTodo(todo.id, {
        cloud_id: targetCloudId,
        cloud_ref: targetCloudRef,
        cloud_synced_at: syncedAt,
      });
      migratedTodos += 1;

      const attachments = todo.attachments ?? [];
      for (const att of attachments) {
        if (att.cloud_attachment_id) continue;
        onProgress?.({
          phase: "attachments",
          completed,
          total,
          migratedDrafts,
          migratedTodos,
          migratedAttachments,
          currentTitle: att.filename,
        });
        try {
          const data = await loadTodoAttachment(todo.id, att.id);
          await uploadCloudAttachment(cloud, targetCloudId, {
            filename: data.filename || att.filename,
            mime: data.mime || att.mime,
            bytes: decodeBase64ToBytes(data.data_base64),
          });
          migratedAttachments += 1;
        } catch (attErr) {
          errors.push({
            kind: "attachment",
            id: att.id,
            title: att.filename,
            message: attErr instanceof Error ? attErr.message : String(attErr),
          });
        }
      }
    } catch (err) {
      errors.push({
        kind: "todo",
        id: todo.id,
        title: todo.title,
        message: err instanceof Error ? err.message : String(err),
      });
    }
    completed += 1;
  }

  onProgress?.({
    phase: "done",
    completed: total,
    total,
    migratedDrafts,
    migratedTodos,
    migratedAttachments,
  });

  return {
    migratedDrafts,
    migratedTodos,
    migratedAttachments,
    skippedDrafts: drafts.length - unmigrated.drafts.length,
    skippedTodos: todos.length - unmigrated.todos.length,
    errors,
  };
}
