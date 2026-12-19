import { describe, expect, it, vi } from "vitest";
import type { DraftInfo, TodoInfo } from "./api";
import { migrateLocalDataToCloud } from "./cloudMigration";

function makeDraft(overrides: Partial<DraftInfo> = {}): DraftInfo {
  return {
    id: "d1",
    user_id: "u1",
    title: "Design Doc",
    content: "# Design Doc\n\nBody",
    project_group: "~",
    source_terminal_id: null,
    pinned: false,
    archived: false,
    created_at: 1000,
    updated_at: 2000,
    tags: ["spec"],
    inline_tags: [],
    cloud_id: null,
    cloud_ref: null,
    cloud_synced_at: null,
    ...overrides,
  };
}

function makeTodo(overrides: Partial<TodoInfo> = {}): TodoInfo {
  return {
    id: "t1",
    user_id: "u1",
    title: "Implement feature",
    notes: "Follow spec",
    status: "in-progress",
    priority: 2,
    start_date: "2026-12-14",
    due_date: "2026-12-20",
    tags: ["eng"],
    inline_tags: [],
    project_group: "~",
    space_id: null,
    draft_id: "d1",
    source_terminal_id: null,
    attachments: [],
    completed_at: null,
    archived_at: null,
    cloud_id: null,
    cloud_ref: null,
    cloud_synced_at: null,
    created_at: 1000,
    updated_at: 2000,
    ...overrides,
  };
}

describe("migrateLocalDataToCloud", () => {
  it("migrates un-migrated drafts first, links todo sourceId, stamps cloud anchors, and skips already-migrated items", async () => {
    const requests: Array<{ url: string; method: string; team: string | null; body: Record<string, unknown> }> = [];
    let seq = 100;
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const headers = (init?.headers ?? {}) as Record<string, string>;
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
      requests.push({
        url,
        method: init?.method ?? "GET",
        team: headers["X-Offdesk-Team"] ?? null,
        body,
      });
      seq += 1;
      return new Response(
        JSON.stringify({
          id: `cloud-${seq}`,
          ref: `OFF-${seq}`,
          kind: body.kind ?? "task",
          name: body.name ?? "",
          description: body.description ?? null,
          version: 1,
          status: body.status ?? "not-started",
          tags: body.tags ?? [],
          startDate: body.startDate ?? null,
          dueDate: body.dueDate ?? null,
          dueHasTime: false,
          assignee: null,
          team: null,
          path: `/OFF-${seq}`,
          commentCount: 0,
          attachmentCount: 0,
          publicToken: null,
          source: null,
          doneAt: null,
          archivedAt: null,
          createdAt: "2026-12-14T00:00:00.000Z",
          updatedAt: "2026-12-14T00:00:00.000Z",
        }),
        { status: 201, headers: { "Content-Type": "application/json" } },
      );
    }) as unknown as typeof fetch;

    const stampedDrafts: Array<{ id: string; cloud_id: string; cloud_ref: string }> = [];
    const stampedTodos: Array<{ id: string; cloud_id: string; cloud_ref: string }> = [];

    const result = await migrateLocalDataToCloud({
      cloud: {
        baseUrl: "https://cloud.offdesk.dev",
        token: "tok-123",
        teamId: "team-offdesk",
        fetchImpl,
      },
      drafts: [
        makeDraft({ id: "d1" }),
        makeDraft({ id: "d2", cloud_id: "cloud-existing", cloud_ref: "OFF-9" }),
      ],
      todos: [
        makeTodo({ id: "t1", draft_id: "d1" }),
        makeTodo({ id: "t2", cloud_id: "cloud-t-existing", cloud_ref: "OFF-10" }),
      ],
      hubAdapters: {
        stampDraft: async (id, anchor) => {
          stampedDrafts.push({ id, cloud_id: anchor.cloud_id, cloud_ref: anchor.cloud_ref });
        },
        stampTodo: async (id, anchor) => {
          stampedTodos.push({ id, cloud_id: anchor.cloud_id, cloud_ref: anchor.cloud_ref });
        },
      },
    });

    expect(result.migratedDrafts).toBe(1);
    expect(result.migratedTodos).toBe(1);
    expect(result.skippedDrafts).toBe(1);
    expect(result.skippedTodos).toBe(1);
    expect(result.errors).toEqual([]);

    expect(requests).toHaveLength(2);
    expect(requests[0].team).toBe("team-offdesk");
    expect(requests[0].body.kind).toBe("doc");
    expect(requests[1].body.kind).toBe("task");
    expect(requests[1].body.status).toBe("in-progress");
    expect(requests[1].body.tags).toEqual(["eng", "p2"]);
    expect(requests[1].body.sourceId).toBe("cloud-101");

    expect(stampedDrafts).toEqual([{ id: "d1", cloud_id: "cloud-101", cloud_ref: "OFF-101" }]);
    expect(stampedTodos).toEqual([{ id: "t1", cloud_id: "cloud-102", cloud_ref: "OFF-102" }]);
  });

  it("links existing Cloud docs/tasks by title without creating duplicates and blocks concurrent runs", async () => {
    const postCalls: string[] = [];
    let releaseFirst!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });

    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      postCalls.push(String(input));
      await gate;
      return new Response(
        JSON.stringify({ id: "cloud-new-1", ref: "RYA-99" }),
        { status: 201, headers: { "Content-Type": "application/json" } },
      );
    }) as unknown as typeof fetch;

    const stampedDrafts: Array<{ id: string; cloud_id: string }> = [];
    const firstPromise = migrateLocalDataToCloud({
      cloud: { baseUrl: "https://cloud.offdesk.dev", token: "tok", fetchImpl },
      drafts: [
        makeDraft({ id: "d-existing", title: "Mothers & Co. 客户反馈拆解" }),
        makeDraft({ id: "d-brand-new", title: "Brand New Doc" }),
      ],
      todos: [],
      existingCloudDocs: [
        { id: "cloud-mothers-1", title: "Mothers & Co. 客户反馈拆解", ref: "RYA" },
      ],
      hubAdapters: {
        stampDraft: async (id, anchor) => {
          stampedDrafts.push({ id, cloud_id: anchor.cloud_id });
        },
        stampTodo: async () => {},
      },
    });

    // Second concurrent invocation must be dropped immediately instead of duplicating
    const concurrentResult = await migrateLocalDataToCloud({
      cloud: { baseUrl: "https://cloud.offdesk.dev", token: "tok", fetchImpl },
      drafts: [makeDraft({ id: "d-brand-new", title: "Brand New Doc" })],
      todos: [],
      hubAdapters: {
        stampDraft: async () => {},
        stampTodo: async () => {},
      },
    });
    expect(concurrentResult.migratedDrafts).toBe(0);

    releaseFirst();
    const firstResult = await firstPromise;
    expect(firstResult.migratedDrafts).toBe(2);
    // Only the truly new doc triggered POST /api/tasks; existing title was linked directly
    expect(postCalls).toHaveLength(1);
    expect(stampedDrafts).toEqual([
      { id: "d-existing", cloud_id: "cloud-mothers-1" },
      { id: "d-brand-new", cloud_id: "cloud-new-1" },
    ]);
  });

  it("creates the Cloud copy under the local id and adopts it when another device got there first (OFF-182)", async () => {
    const draftId = "9b971ad8-9391-463f-9a5e-a81aee1f2c80";
    const calls: Array<{ method: string; url: string; body: Record<string, unknown> }> = [];
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
      calls.push({ method, url, body });
      if (method === "POST") {
        // The phone already made it: the id is taken.
        return new Response("duplicate key", { status: 500 });
      }
      return new Response(
        JSON.stringify({ id: draftId, ref: "RYA-342", kind: "doc", name: "Plan" }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });
    const stamped: Array<{ id: string; cloud_id: string; cloud_ref: string }> = [];

    const res = await migrateLocalDataToCloud({
      cloud: { baseUrl: "https://cloud.test", token: "tok", fetchImpl },
      drafts: [makeDraft({ id: draftId, title: "Plan" })],
      todos: [],
      hubAdapters: {
        stampDraft: async (id, anchor) => {
          stamped.push({ id, cloud_id: anchor.cloud_id, cloud_ref: anchor.cloud_ref });
        },
        stampTodo: async () => undefined,
      },
    });

    expect(calls[0]).toMatchObject({ method: "POST", body: { id: draftId, kind: "doc" } });
    expect(calls[1]).toMatchObject({ method: "GET" });
    expect(calls[1].url).toContain(`/api/tasks/${draftId}`);
    expect(res.migratedDrafts).toBe(1);
    expect(res.errors).toEqual([]);
    expect(stamped).toEqual([{ id: draftId, cloud_id: draftId, cloud_ref: "RYA-342" }]);
  });
});

