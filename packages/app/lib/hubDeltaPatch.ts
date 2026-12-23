import type { DraftInfo, TodoInfo } from "./api";
import { unwrapHubWsFrame } from "./hubEventRouter";
import { isTaskEnded } from "./taskStatus";

export interface TodoWsDeltaEvent {
  type: string;
  todo_id?: string;
  todo?: TodoInfo | null;
}

export interface DraftWsDeltaEvent {
  type: string;
  draft_id?: string;
  draft?: DraftInfo | null;
  present?: boolean;
}

export interface WsDeltaPatchResult<T> {
  next: T[];
  handled: boolean;
}

/** Open first, then done, then canceled, as the Hub lists them. */
function todoStatusRank(status: string): number {
  if (!isTaskEnded(status)) return 0;
  return status === "done" ? 1 : 2;
}

function isValidTodoPayload(raw: unknown): raw is TodoInfo {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return false;
  const obj = raw as Record<string, unknown>;
  return (
    typeof obj.id === "string" &&
    obj.id.length > 0 &&
    typeof obj.title === "string" &&
    typeof obj.status === "string"
  );
}

function isValidDraftPayload(raw: unknown): raw is DraftInfo {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return false;
  const obj = raw as Record<string, unknown>;
  return (
    typeof obj.id === "string" &&
    obj.id.length > 0 &&
    typeof obj.updated_at === "number" &&
    Number.isFinite(obj.updated_at)
  );
}

function hasTodoSortKeyChanged(prev: TodoInfo, next: TodoInfo): boolean {
  return (
    todoStatusRank(prev.status) !== todoStatusRank(next.status) ||
    (prev.due_date ?? null) !== (next.due_date ?? null) ||
    prev.priority !== next.priority ||
    prev.created_at !== next.created_at
  );
}

/**
 * Default Todo ordering matching Hub `list_todos(TodoView::All)`:
 * open, then done, then canceled -> dated (earliest due_date first) before undated
 * -> priority DESC -> created_at DESC.
 */
export function compareTodosDefault(a: TodoInfo, b: TodoInfo): number {
  const aStatus = todoStatusRank(a.status);
  const bStatus = todoStatusRank(b.status);
  if (aStatus !== bStatus) return aStatus - bStatus;

  const aHasDue = typeof a.due_date === "string" && a.due_date.length > 0;
  const bHasDue = typeof b.due_date === "string" && b.due_date.length > 0;
  if (aHasDue !== bHasDue) return aHasDue ? -1 : 1;
  if (aHasDue && bHasDue && a.due_date !== b.due_date) {
    return a.due_date!.localeCompare(b.due_date!);
  }

  if (a.priority !== b.priority) return b.priority - a.priority;
  return b.created_at - a.created_at;
}

/**
 * Default Draft ordering matching Hub `list_drafts(DraftSort::Updated)`:
 * `updated_at` DESC, tie-breaking on `created_at` DESC.
 */
export function compareDraftsDefault(a: DraftInfo, b: DraftInfo): number {
  if (a.updated_at !== b.updated_at) return b.updated_at - a.updated_at;
  return b.created_at - a.created_at;
}

/**
 * Applies a WebSocket `todo_created` / `todo_updated` / `todo_deleted` delta
 * directly to the cached `TodoInfo[]` list in-place (0-RTT, 0 HTTP calls).
 *
 * Returns `{ handled: false }` if the event is not a recognized todo delta or
 * lacks the inline payload (e.g. legacy Hub), signaling callers to fall back to
 * a full `listTodos()` HTTP refetch.
 */
export function applyTodoWsDelta(
  existing: TodoInfo[],
  event: TodoWsDeltaEvent,
): WsDeltaPatchResult<TodoInfo> {
  if (!event || typeof event.type !== "string") {
    return { next: existing, handled: false };
  }

  if (event.type === "todo_deleted") {
    const todoId =
      typeof event.todo_id === "string" && event.todo_id.length > 0
        ? event.todo_id
        : typeof event.todo?.id === "string" && event.todo.id.length > 0
          ? event.todo.id
          : "";
    if (!todoId) {
      return { next: existing, handled: false };
    }
    const idx = existing.findIndex((t) => t.id === todoId);
    if (idx === -1) {
      return { next: existing, handled: true };
    }
    return {
      next: existing.filter((t) => t.id !== todoId),
      handled: true,
    };
  }

  if (event.type === "todo_created" || event.type === "todo_updated") {
    if (!isValidTodoPayload(event.todo)) {
      return { next: existing, handled: false };
    }
    const incoming = event.todo;
    const idx = existing.findIndex((t) => t.id === incoming.id);
    if (idx !== -1) {
      const prev = existing[idx];
      const next = [...existing];
      next[idx] = incoming;
      if (hasTodoSortKeyChanged(prev, incoming)) {
        next.sort(compareTodosDefault);
      }
      return { next, handled: true };
    }
    const next = [incoming, ...existing];
    next.sort(compareTodosDefault);
    return { next, handled: true };
  }

  return { next: existing, handled: false };
}

/**
 * Applies a WebSocket `draft_created` / `draft_updated` / `draft_deleted` delta
 * directly to the cached `DraftInfo[]` list in-place (0-RTT, 0 HTTP calls).
 *
 * Preserves any already-hydrated full `content` ONLY when an incoming
 * `summary_only` delta has the exact same `updated_at`; when `updated_at`
 * changes, marks the cached row `summary_only: true` with cleared `content`
 * so opening it transparently re-hydrates the fresh body via `GET /api/drafts/:id`.
 *
 * Returns `{ handled: false }` if the event lacks inline payload (legacy Hub),
 * signaling callers to fall back to a full `listDrafts()` HTTP refetch.
 */
export function applyDraftWsDelta(
  existing: DraftInfo[],
  event: DraftWsDeltaEvent,
): WsDeltaPatchResult<DraftInfo> {
  if (!event || typeof event.type !== "string") {
    return { next: existing, handled: false };
  }

  if (event.type === "draft_deleted") {
    const draftId =
      typeof event.draft_id === "string" && event.draft_id.length > 0
        ? event.draft_id
        : typeof event.draft?.id === "string" && event.draft.id.length > 0
          ? event.draft.id
          : "";
    if (!draftId) {
      return { next: existing, handled: false };
    }
    const idx = existing.findIndex((d) => d.id === draftId);
    if (idx === -1) {
      return { next: existing, handled: true };
    }
    return {
      next: existing.filter((d) => d.id !== draftId),
      handled: true,
    };
  }

  if (event.type === "draft_created" || event.type === "draft_updated") {
    if (!isValidDraftPayload(event.draft)) {
      return { next: existing, handled: false };
    }
    const incoming = event.draft;
    const idx = existing.findIndex((d) => d.id === incoming.id);
    const prev = idx !== -1 ? existing[idx] : undefined;

    let merged: DraftInfo;
    if (incoming.summary_only) {
      if (prev && !prev.summary_only && prev.updated_at === incoming.updated_at) {
        merged = {
          ...incoming,
          content: prev.content,
          summary_only: false,
          content_bytes: undefined,
          content_preview: undefined,
        };
      } else {
        merged = {
          ...incoming,
          content: "",
          summary_only: true,
        };
      }
    } else {
      merged = {
        ...incoming,
        summary_only: false,
        content_bytes: undefined,
        content_preview: undefined,
      };
    }

    if (idx !== -1) {
      const next = [...existing];
      next[idx] = merged;
      if (prev && prev.updated_at !== merged.updated_at) {
        next.sort(compareDraftsDefault);
      }
      return { next, handled: true };
    }

    const next = [merged, ...existing];
    next.sort(compareDraftsDefault);
    return { next, handled: true };
  }

  return { next: existing, handled: false };
}

/**
 * Unwraps a raw `/ws/events` frame (either direct `{ type, ... }` or sequenced
 * envelope `{ seq, event: { type, ... } }`) and identifies whether it targets
 * the `todos` or `drafts` delta domain.
 */
export function extractHubDeltaEvent(raw: Record<string, unknown>):
  | { domain: "todos"; event: TodoWsDeltaEvent }
  | { domain: "drafts"; event: DraftWsDeltaEvent }
  | null {
  const { eventType, payload } = unwrapHubWsFrame(raw);
  if (!eventType) return null;

  if (
    eventType === "todo_created" ||
    eventType === "todo_updated" ||
    eventType === "todo_deleted"
  ) {
    return {
      domain: "todos",
      event: {
        type: eventType,
        todo_id:
          typeof payload.todo_id === "string" ? payload.todo_id : undefined,
        todo:
          payload.todo && typeof payload.todo === "object"
            ? (payload.todo as TodoInfo)
            : undefined,
      },
    };
  }

  if (
    eventType === "draft_created" ||
    eventType === "draft_updated" ||
    eventType === "draft_deleted"
  ) {
    return {
      domain: "drafts",
      event: {
        type: eventType,
        draft_id:
          typeof payload.draft_id === "string" ? payload.draft_id : undefined,
        draft:
          payload.draft && typeof payload.draft === "object"
            ? (payload.draft as DraftInfo)
            : undefined,
        present:
          typeof payload.present === "boolean" ? payload.present : undefined,
      },
    };
  }

  return null;
}
