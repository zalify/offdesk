import { describe, expect, it } from "vitest";
import { QueryClient } from "@tanstack/react-query";
import type { DraftInfo, TodoInfo } from "./api";
import {
  applyDraftWsDelta,
  applyTodoWsDelta,
  extractHubDeltaEvent,
} from "./hubDeltaPatch";
import { applyHubWsDeltaToQueryCache } from "./usePrecisionHubState";
import { odkQueryKeys } from "./queryClient";

function makeTodo(overrides: Partial<TodoInfo> = {}): TodoInfo {
  return {
    id: "t1",
    user_id: "u1",
    title: "Task 1",
    notes: "",
    status: "open",
    priority: 1,
    due_date: null,
    tags: [],
    inline_tags: [],
    project_group: "~",
    space_id: null,
    draft_id: null,
    source_terminal_id: null,
    completed_at: null,
    created_at: 1000,
    updated_at: 1000,
    ...overrides,
  };
}

function makeDraft(overrides: Partial<DraftInfo> = {}): DraftInfo {
  return {
    id: "d1",
    user_id: "u1",
    title: "Draft 1",
    content: "Full body content",
    project_group: "~",
    source_terminal_id: null,
    pinned: false,
    archived: false,
    created_at: 1000,
    updated_at: 1000,
    tags: [],
    inline_tags: [],
    space_id: null,
    ...overrides,
  };
}

describe("applyTodoWsDelta", () => {
  it("inserts created todos in Hub sort order (open -> due_date -> priority -> created_at)", () => {
    const tDone = makeTodo({ id: "t-done", status: "done", priority: 3, created_at: 5000 });
    const tUndatedLow = makeTodo({ id: "t-low", priority: 1, created_at: 1000 });
    const tDatedLater = makeTodo({ id: "t-due2", due_date: "2026-12-10", priority: 1, created_at: 1000 });

    const existing = [tDatedLater, tUndatedLow, tDone];

    const res1 = applyTodoWsDelta(existing, {
      type: "todo_created",
      todo: makeTodo({ id: "t-due1", due_date: "2026-12-01", priority: 1, created_at: 2000 }),
    });
    expect(res1.handled).toBe(true);
    expect(res1.next.map((t) => t.id)).toEqual([
      "t-due1",
      "t-due2",
      "t-low",
      "t-done",
    ]);

    const res2 = applyTodoWsDelta(res1.next, {
      type: "todo_created",
      todo: makeTodo({ id: "t-high", priority: 3, created_at: 1500 }),
    });
    expect(res2.handled).toBe(true);
    expect(res2.next.map((t) => t.id)).toEqual([
      "t-due1",
      "t-due2",
      "t-high",
      "t-low",
      "t-done",
    ]);
  });

  it("updates an existing todo in-place preserving sort order when sort keys do not change", () => {
    const a = makeTodo({ id: "a", title: "Alpha", priority: 1, created_at: 100 });
    const b = makeTodo({ id: "b", title: "Beta", priority: 1, created_at: 200 });
    const c = makeTodo({ id: "c", title: "Gamma", priority: 1, created_at: 300 });
    // Custom caller order intentionally preserved when only title/notes change.
    const existing = [a, b, c];

    const res = applyTodoWsDelta(existing, {
      type: "todo_updated",
      todo: { ...b, title: "Beta Edited", notes: "new notes", updated_at: 9999 },
    });
    expect(res.handled).toBe(true);
    expect(res.next.map((t) => t.id)).toEqual(["a", "b", "c"]);
    expect(res.next[1].title).toBe("Beta Edited");
    expect(res.next[1].notes).toBe("new notes");
  });

  it("re-sorts when status changes on complete/reopen or priority changes", () => {
    const t1 = makeTodo({ id: "t1", priority: 3, created_at: 2000 });
    const t2 = makeTodo({ id: "t2", priority: 2, created_at: 1000 });
    const existing = [t1, t2];

    const completed = applyTodoWsDelta(existing, {
      type: "todo_updated",
      todo: { ...t1, status: "done", completed_at: 3000, updated_at: 3000 },
    });
    expect(completed.handled).toBe(true);
    expect(completed.next.map((t) => t.id)).toEqual(["t2", "t1"]);

    const reopened = applyTodoWsDelta(completed.next, {
      type: "todo_updated",
      todo: { ...t1, status: "open", completed_at: null, updated_at: 4000 },
    });
    expect(reopened.handled).toBe(true);
    expect(reopened.next.map((t) => t.id)).toEqual(["t1", "t2"]);

    // Canceled goes after done, as the Hub lists them
    const t0 = makeTodo({ id: "t0", status: "done", created_at: 500 });
    const canceled = applyTodoWsDelta([t1, t2, t0], {
      type: "todo_updated",
      todo: { ...t1, status: "canceled", canceled_at: 5000, updated_at: 5000 },
    });
    expect(canceled.next.map((t) => t.id)).toEqual(["t2", "t0", "t1"]);
  });

  it("filters out todo on todo_deleted and is idempotent when already absent", () => {
    const existing = [makeTodo({ id: "t1" }), makeTodo({ id: "t2" })];

    const deleted = applyTodoWsDelta(existing, {
      type: "todo_deleted",
      todo_id: "t1",
    });
    expect(deleted.handled).toBe(true);
    expect(deleted.next.map((t) => t.id)).toEqual(["t2"]);

    const missing = applyTodoWsDelta(deleted.next, {
      type: "todo_deleted",
      todo_id: "does-not-exist",
    });
    expect(missing.handled).toBe(true);
    expect(missing.next).toBe(deleted.next);
  });

  it("falls back (handled: false) for legacy events lacking inline payload or unknown types", () => {
    const existing = [makeTodo({ id: "t1" })];

    expect(
      applyTodoWsDelta(existing, { type: "todo_updated", todo_id: "t1" }),
    ).toEqual({ next: existing, handled: false });

    expect(
      applyTodoWsDelta(existing, { type: "todo_created" }),
    ).toEqual({ next: existing, handled: false });

    expect(
      applyTodoWsDelta(existing, { type: "todo_deleted" }),
    ).toEqual({ next: existing, handled: false });

    expect(
      applyTodoWsDelta(existing, { type: "todo_bulk_imported" }),
    ).toEqual({ next: existing, handled: false });
  });
});

describe("applyDraftWsDelta", () => {
  it("upserts summary-only drafts in updated_at DESC order", () => {
    const older = makeDraft({
      id: "d1",
      title: "Older",
      content: "",
      summary_only: true,
      content_bytes: 50,
      content_preview: "older body",
      updated_at: 1000,
    });
    const newer = makeDraft({
      id: "d2",
      title: "Newer",
      content: "",
      summary_only: true,
      content_bytes: 20_000,
      content_preview: "newer preview",
      updated_at: 2000,
    });

    const res = applyDraftWsDelta([older], {
      type: "draft_created",
      draft: newer,
    });
    expect(res.handled).toBe(true);
    expect(res.next.map((d) => d.id)).toEqual(["d2", "d1"]);
    expect(res.next[0].summary_only).toBe(true);
    expect(res.next[0].content).toBe("");
    expect(res.next[0].content_bytes).toBe(20_000);
  });

  it("preserves already-hydrated full content ONLY when summary updated_at matches", () => {
    const hydrated = makeDraft({
      id: "d1",
      title: "Spec",
      content: "# Full hydrated markdown body",
      summary_only: false,
      updated_at: 5000,
      tags: ["perf"],
    });
    const other = makeDraft({
      id: "d2",
      title: "Other",
      updated_at: 3000,
    });

    // Same updated_at (e.g. present-only PATCH): keep hydrated full content!
    const sameTs = applyDraftWsDelta([hydrated, other], {
      type: "draft_updated",
      draft: makeDraft({
        id: "d1",
        title: "Spec",
        content: "",
        summary_only: true,
        content_bytes: 29,
        content_preview: "# Full hydrated",
        updated_at: 5000,
        pinned: true,
        tags: ["perf"],
      }),
    });
    expect(sameTs.handled).toBe(true);
    expect(sameTs.next.map((d) => d.id)).toEqual(["d1", "d2"]);
    expect(sameTs.next[0].summary_only).toBe(false);
    expect(sameTs.next[0].content).toBe("# Full hydrated markdown body");
    expect(sameTs.next[0].pinned).toBe(true);
  });

  it("invalidates stale hydrated content when updated_at bumps so opening re-fetches fresh body", () => {
    const hydrated = makeDraft({
      id: "d1",
      title: "Spec",
      content: "# Old hydrated body",
      summary_only: false,
      updated_at: 5000,
    });
    const top = makeDraft({
      id: "d2",
      title: "Top",
      updated_at: 6000,
    });

    const bumped = applyDraftWsDelta([top, hydrated], {
      type: "draft_updated",
      draft: makeDraft({
        id: "d1",
        title: "Spec v2",
        content: "",
        summary_only: true,
        content_bytes: 4096,
        content_preview: "# Fresh v2 preview",
        updated_at: 7000,
      }),
    });
    expect(bumped.handled).toBe(true);
    // Re-sorted to top because updated_at moved from 5000 -> 7000.
    expect(bumped.next.map((d) => d.id)).toEqual(["d1", "d2"]);
    expect(bumped.next[0].title).toBe("Spec v2");
    expect(bumped.next[0].summary_only).toBe(true);
    expect(bumped.next[0].content).toBe("");
    expect(bumped.next[0].content_bytes).toBe(4096);
    expect(bumped.next[0].content_preview).toBe("# Fresh v2 preview");
  });

  it("accepts full-body draft payloads from older Hubs and deletes on draft_deleted", () => {
    const existing = [makeDraft({ id: "d1", updated_at: 1000 })];

    const fullUpsert = applyDraftWsDelta(existing, {
      type: "draft_updated",
      draft: makeDraft({
        id: "d1",
        title: "From Legacy Hub",
        content: "Full body sent directly",
        updated_at: 2000,
      }),
    });
    expect(fullUpsert.handled).toBe(true);
    expect(fullUpsert.next[0].summary_only).toBe(false);
    expect(fullUpsert.next[0].content).toBe("Full body sent directly");

    const deleted = applyDraftWsDelta(fullUpsert.next, {
      type: "draft_deleted",
      draft_id: "d1",
    });
    expect(deleted.handled).toBe(true);
    expect(deleted.next).toEqual([]);
  });

  it("falls back (handled: false) when draft delta payload is missing or unknown", () => {
    const existing = [makeDraft({ id: "d1" })];

    expect(
      applyDraftWsDelta(existing, { type: "draft_updated", draft_id: "d1" }),
    ).toEqual({ next: existing, handled: false });

    expect(
      applyDraftWsDelta(existing, { type: "draft_deleted" }),
    ).toEqual({ next: existing, handled: false });

    expect(
      applyDraftWsDelta(existing, { type: "space_updated" }),
    ).toEqual({ next: existing, handled: false });
  });
});

describe("extractHubDeltaEvent & applyHubWsDeltaToQueryCache", () => {
  it("patches TanStack Query caches in-place for enveloped and direct WS frames", () => {
    const qc = new QueryClient();
    qc.setQueryData(odkQueryKeys.hubTodos(), [makeTodo({ id: "t1", title: "Old" })]);
    qc.setQueryData(odkQueryKeys.hubDrafts(), [
      makeDraft({ id: "d1", content: "Cached body", summary_only: false, updated_at: 100 }),
    ]);

    // Enveloped todo_updated -> patches cache directly, returns handled: true.
    const todoRes = applyHubWsDeltaToQueryCache(
      {
        seq: 42,
        event: {
          type: "todo_updated",
          todo: makeTodo({ id: "t1", title: "Patched 0-RTT", updated_at: 200 }),
        },
      },
      qc,
    );
    expect(todoRes).toEqual({ domain: "todos", handled: true });
    expect(qc.getQueryData<TodoInfo[]>(odkQueryKeys.hubTodos())?.[0].title).toBe(
      "Patched 0-RTT",
    );

    // Direct draft_updated with bumped updated_at -> invalidates hydrated content in-place.
    const draftRes = applyHubWsDeltaToQueryCache(
      {
        type: "draft_updated",
        draft: makeDraft({
          id: "d1",
          title: "Updated Doc",
          content: "",
          summary_only: true,
          content_bytes: 512,
          content_preview: "Updated preview",
          updated_at: 250,
        }),
      },
      qc,
    );
    expect(draftRes).toEqual({ domain: "drafts", handled: true });
    const cachedDraft = qc.getQueryData<DraftInfo[]>(odkQueryKeys.hubDrafts())?.[0];
    expect(cachedDraft?.title).toBe("Updated Doc");
    expect(cachedDraft?.summary_only).toBe(true);
    expect(cachedDraft?.content).toBe("");

    // Legacy event missing inline payload -> returns handled: false so HTTP fallback runs.
    const legacyRes = applyHubWsDeltaToQueryCache(
      { seq: 43, event: { type: "todo_updated", todo_id: "t1" } },
      qc,
    );
    expect(legacyRes).toEqual({ domain: "todos", handled: false });

    // Unrelated event -> returns domain: null, handled: false.
    expect(extractHubDeltaEvent({ seq: 44, event: { type: "terminal_updated" } })).toBeNull();
    expect(
      applyHubWsDeltaToQueryCache({ seq: 44, event: { type: "terminal_updated" } }, qc),
    ).toEqual({ domain: null, handled: false });
  });
});
