import { describe, expect, it, vi } from "vitest";
import type { DraftInfo, TodoInfo } from "./api";
import {
  listDraftsWithUnsyncedEdits,
  migrateLocalDataToCloud,
  pushLocalDraftEditsToCloud,
} from "./cloudMigration";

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

  it.each([
    ["syncs them itself", async () => true],
    ["can't say", async () => Promise.reject(new Error("offline"))],
  ])("leaves the to-dos to a Hub that %s, and still uploads the docs", async (_name, syncsTodos) => {
    const kinds: unknown[] = [];
    const result = await migrateLocalDataToCloud({
      cloud: {
        baseUrl: "https://cloud.offdesk.dev",
        token: "tok-123",
        fetchImpl: (async (_url: unknown, init?: RequestInit) => {
          kinds.push(JSON.parse(String(init?.body)).kind);
          return new Response(JSON.stringify({ id: "cloud-1", ref: "OFF-1" }), { status: 201 });
        }) as unknown as typeof fetch,
      },
      drafts: [makeDraft({ id: "d1" })],
      todos: [makeTodo({ id: "t1" })],
      hubAdapters: { stampDraft: async () => {}, stampTodo: async () => {}, syncsTodos },
    });
    expect(kinds).toEqual(["doc"]);
    expect(result).toMatchObject({ migratedDrafts: 1, migratedTodos: 0, skippedTodos: 1, todosLeftToHub: true, errors: [] });
  });

  it("puts a to-do made for a team's list in that team, and the others in the personal list", async () => {
    const teams: Record<string, string | null> = {};
    const fetchImpl = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { id: string };
      teams[body.id] = (init?.headers as Record<string, string>)["X-Offdesk-Team"] ?? null;
      return new Response(JSON.stringify({ id: body.id, ref: "OFF-1" }), { status: 201 });
    }) as unknown as typeof fetch;
    const list = (id: string, key: string, kind: "team" | "personal") =>
      ({ id, key, kind, name: key, orgSlug: "acme", openCount: 0 });
    await migrateLocalDataToCloud({
      cloud: { baseUrl: "https://cloud.offdesk.dev", token: "tok-123", fetchImpl },
      lists: [list("personal", "ME", "personal"), list("team-1", "OFF", "team")],
      drafts: [],
      todos: [
        makeTodo({ id: "for-the-team", title: "A", draft_id: null, project_group: "OFF" }),
        makeTodo({ id: "for-myself", title: "B", draft_id: null, project_group: "ME" }),
        makeTodo({ id: "in-a-group", title: "C", draft_id: null, project_group: "notes" }),
      ],
      hubAdapters: { stampDraft: async () => {}, stampTodo: async () => {} },
    });
    expect(teams).toEqual({ "for-the-team": "team-1", "for-myself": null, "in-a-group": null });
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
        makeDraft({ id: "d-existing", title: "Acme 客户反馈拆解" }),
        makeDraft({ id: "d-brand-new", title: "Brand New Doc" }),
      ],
      todos: [],
      existingCloudDocs: [
        { id: "cloud-acme-1", title: "Acme 客户反馈拆解", ref: "RYA" },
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
      { id: "d-existing", cloud_id: "cloud-acme-1" },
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

/** A tiny stand-in for Offdesk Cloud's /api/tasks (create, read, update with baseVersion). */
function fakeCloud() {
  const docs = new Map<string, { id: string; ref: string; name: string; description: string | null; version: number; updatedAt: string }>();
  const calls: Array<{ method: string; path: string }> = [];
  // Cloud's clock runs a few seconds ahead of the app's
  let tick = 5000;
  let clock = Date.now() + tick;
  let refSeq = 342;
  const reply = (status: number, body?: unknown) =>
    new Response(body === undefined ? "" : JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
    calls.push({ method, path: url.pathname });
    clock = Date.now() + (tick += 1000);
    if (method === "POST" && url.pathname === "/api/tasks") {
      const id = String(body.id);
      if (docs.has(id)) return reply(500, { error: "duplicate key" });
      const doc = { id, ref: `RYA-${refSeq++}`, name: String(body.name), description: (body.description as string) ?? null, version: 0, updatedAt: new Date(clock).toISOString() };
      docs.set(id, doc);
      return reply(200, { ...doc, kind: "doc" });
    }
    if (method === "GET" && url.pathname.startsWith("/api/tasks/")) {
      const doc = docs.get(decodeURIComponent(url.pathname.slice("/api/tasks/".length)));
      return doc ? reply(200, { ...doc, kind: "doc" }) : reply(404, { error: "Task not found" });
    }
    if (method === "PUT" && url.pathname === "/api/tasks") {
      const doc = docs.get(String(body.id));
      if (!doc) return reply(404, { error: "Task not found" });
      if (body.description !== undefined && body.description !== doc.description) {
        if (body.baseVersion !== undefined && body.baseVersion !== doc.version) return reply(409, { error: "conflict" });
        doc.description = (body.description as string) ?? null;
        doc.version += 1;
      }
      if (typeof body.name === "string") doc.name = body.name;
      doc.updatedAt = new Date(clock).toISOString();
      return reply(200, { ...doc, kind: "doc" });
    }
    return reply(404);
  });
  return { docs, calls, fetchImpl, edit: (id: string, description: string) => {
    const doc = docs.get(id)!;
    clock = Date.now() + (tick += 1000);
    doc.description = description;
    doc.version += 1;
    doc.updatedAt = new Date(clock).toISOString();
  } };
}

/** A stand-in for the Hub's drafts: edits bump updated_at, the Cloud anchor alone does not. */
function fakeHub(draft: DraftInfo) {
  let row = { ...draft };
  let clock = Date.now();
  return {
    get: () => row,
    edit: (patch: Partial<Pick<DraftInfo, "title" | "content">>) => {
      clock = Math.max(clock + 60_000, (row.cloud_synced_at ?? 0) + 1);
      row = { ...row, ...patch, updated_at: clock };
    },
    stampDraft: async (id: string, anchor: { cloud_id: string; cloud_ref: string; cloud_synced_at: number }) => {
      expect(id).toBe(row.id);
      row = { ...row, ...anchor };
    },
  };
}

describe("pushLocalDraftEditsToCloud (OFF-182)", () => {
  it("generate → rename → add content leaves exactly one Cloud doc, holding the latest title and text", async () => {
    const cloud = fakeCloud();
    const ctx = { baseUrl: "https://cloud.test", token: "tok", fetchImpl: cloud.fetchImpl };
    const hub = fakeHub(
      makeDraft({
        id: "9b971ad8-9391-463f-9a5e-a81aee1f2c80",
        title: "「文件」改名「电脑」：方案",
        content: "# 方案\n\n结论",
        updated_at: Date.now(),
      }),
    );
    const hubAdapters = { stampDraft: hub.stampDraft, stampTodo: async () => undefined };

    // 1. Generate: the new local draft is uploaded once
    await migrateLocalDataToCloud({ cloud: ctx, drafts: [hub.get()], todos: [], hubAdapters });
    expect(cloud.docs.size).toBe(1);
    expect(listDraftsWithUnsyncedEdits([hub.get()])).toEqual([]);

    // 2. Rename it locally: same draft, so the same Cloud doc is renamed
    hub.edit({ title: "「文件」改名「电脑」· 方案与 wireframe" });
    expect(listDraftsWithUnsyncedEdits([hub.get()])).toHaveLength(1);
    // A pass of the migration finds nothing new to create
    const again = await migrateLocalDataToCloud({ cloud: ctx, drafts: [hub.get()], todos: [], hubAdapters });
    expect(again.migratedDrafts).toBe(0);
    let res = await pushLocalDraftEditsToCloud({ cloud: ctx, drafts: [hub.get()], hubAdapters });
    expect(res).toMatchObject({ pushed: 1, skipped: [], errors: [] });

    // 3. Add the wireframe: the same Cloud doc gets the new text
    hub.edit({ content: "# 方案\n\n结论\n\n## Wireframe\n<svg/>" });
    res = await pushLocalDraftEditsToCloud({ cloud: ctx, drafts: [hub.get()], hubAdapters });
    expect(res).toMatchObject({ pushed: 1, skipped: [], errors: [] });

    expect(cloud.calls.filter((c) => c.method === "POST")).toHaveLength(1);
    expect([...cloud.docs.values()]).toEqual([
      expect.objectContaining({
        id: "9b971ad8-9391-463f-9a5e-a81aee1f2c80",
        name: "「文件」改名「电脑」· 方案与 wireframe",
        description: "# 方案\n\n结论\n\n## Wireframe\n<svg/>",
        version: 1,
      }),
    ]);
    // Nothing left to push: a further pass makes no requests
    expect(listDraftsWithUnsyncedEdits([hub.get()])).toEqual([]);
    const before = cloud.calls.length;
    await pushLocalDraftEditsToCloud({ cloud: ctx, drafts: [hub.get()], hubAdapters });
    expect(cloud.calls.length).toBe(before);
  });

  it("leaves a Cloud copy alone when it was changed in Cloud after the last upload", async () => {
    const cloud = fakeCloud();
    const ctx = { baseUrl: "https://cloud.test", token: "tok", fetchImpl: cloud.fetchImpl };
    const hub = fakeHub(makeDraft({ id: "draft-0001", title: "Plan", content: "v1" }));
    const hubAdapters = { stampDraft: hub.stampDraft, stampTodo: async () => undefined };
    await migrateLocalDataToCloud({ cloud: ctx, drafts: [hub.get()], todos: [], hubAdapters });

    cloud.edit("draft-0001", "edited on the web");
    hub.edit({ content: "v2 from the agent" });
    const res = await pushLocalDraftEditsToCloud({ cloud: ctx, drafts: [hub.get()], hubAdapters });

    expect(res.pushed).toBe(0);
    expect(res.skipped).toEqual([{ id: "draft-0001", title: "Plan", reason: "cloud-edited" }]);
    expect(cloud.docs.get("draft-0001")?.description).toBe("edited on the web");
    expect(cloud.calls.filter((c) => c.method === "PUT")).toHaveLength(0);
  });

  it("does not recreate a Cloud doc that was deleted", async () => {
    const cloud = fakeCloud();
    const ctx = { baseUrl: "https://cloud.test", token: "tok", fetchImpl: cloud.fetchImpl };
    const draft = makeDraft({ id: "draft-0002", cloud_id: "gone-1", cloud_ref: "RYA-1", cloud_synced_at: 1000, updated_at: 5000 });
    const stamped: string[] = [];
    const res = await pushLocalDraftEditsToCloud({
      cloud: ctx,
      drafts: [draft],
      hubAdapters: { stampDraft: async (id) => void stamped.push(id) },
    });
    expect(res.skipped).toEqual([{ id: "draft-0002", title: "Design Doc", reason: "missing" }]);
    expect(cloud.calls.map((c) => c.method)).toEqual(["GET"]);
    expect(stamped).toEqual([]);
  });

  it("hydrates summary_only drafts before migrating or pushing edits and skips oversized summaries", async () => {
    const cloud = fakeCloud();
    const ctx = { baseUrl: "https://cloud.test", token: "tok", fetchImpl: cloud.fetchImpl };
    const fullBody = "# Real Spec\n\nFull markdown body fetched on demand.";
    const hub = fakeHub(makeDraft({ id: "draft-summary-1", title: "Real Spec", content: fullBody }));
    const loadDraft = vi.fn(async () => hub.get());
    const hubAdapters = {
      stampDraft: hub.stampDraft,
      stampTodo: async () => undefined,
      loadDraft,
    };

    const summaryDraft = makeDraft({
      id: "draft-summary-1",
      title: "Real Spec",
      content: "",
      summary_only: true,
      content_bytes: fullBody.length,
      content_preview: fullBody.slice(0, 240),
    });
    const oversizedSummary = makeDraft({
      id: "draft-summary-huge",
      title: "Huge Screenshot Doc",
      content: "",
      summary_only: true,
      content_bytes: 250_000,
      content_preview: "data:image/png;base64,...",
    });

    const migrated = await migrateLocalDataToCloud({
      cloud: ctx,
      drafts: [summaryDraft, oversizedSummary],
      todos: [],
      hubAdapters,
    });
    expect(migrated.migratedDrafts).toBe(1);
    expect(loadDraft).toHaveBeenCalledTimes(1);
    expect(cloud.docs.get("draft-summary-1")?.description).toBe(fullBody);
    expect(cloud.docs.has("draft-summary-huge")).toBe(false);

    // Edit locally, pass summary_only representation into pushLocalDraftEditsToCloud
    const updatedBody = "# Real Spec\n\nUpdated body after hydration.";
    hub.edit({ content: updatedBody });
    const editedSummary = {
      ...hub.get(),
      content: "",
      summary_only: true,
      content_bytes: updatedBody.length,
      content_preview: updatedBody.slice(0, 240),
    };
    const pushed = await pushLocalDraftEditsToCloud({
      cloud: ctx,
      drafts: [editedSummary],
      hubAdapters,
    });
    expect(pushed.pushed).toBe(1);
    expect(loadDraft).toHaveBeenCalledTimes(2);
    expect(cloud.docs.get("draft-summary-1")?.description).toBe(updatedBody);
  });
});
