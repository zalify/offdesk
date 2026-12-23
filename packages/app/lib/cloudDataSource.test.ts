import { describe, expect, it } from "vitest";
import type { DraftInfo, TodoInfo } from "./api";
import {
  buildCloudDocCreatePayload,
  buildCloudTaskCreatePayload,
  listUnmigratedLocalItems,
  mapCloudDocToUnifiedOutput,
  mapCloudTaskToUnifiedTask,
  mapLocalDraftToUnifiedOutput,
  mapLocalTodoToUnifiedTask,
  normalizeTaskStatus,
  type CloudTaskRecord,
} from "./cloudDataSource";

function sampleTodo(overrides: Partial<TodoInfo> = {}): TodoInfo {
  return {
    id: "todo-1",
    user_id: "u1",
    title: "Ship cloud sync",
    notes: "Align local and cloud task models",
    status: "open",
    priority: 0,
    start_date: null,
    due_date: "2026-12-20",
    tags: ["backend"],
    inline_tags: [],
    project_group: "~",
    space_id: null,
    draft_id: null,
    source_terminal_id: null,
    attachments: [],
    completed_at: null,
    archived_at: null,
    cloud_id: null,
    cloud_ref: null,
    cloud_synced_at: null,
    created_at: 1700000000000,
    updated_at: 1700000001000,
    ...overrides,
  };
}

function sampleDraft(overrides: Partial<DraftInfo> = {}): DraftInfo {
  return {
    id: "draft-1",
    user_id: "u1",
    title: "Architecture RFC",
    content: "# Architecture RFC\n\nDetails here.",
    project_group: "~",
    source_terminal_id: "term-1",
    pinned: false,
    archived: false,
    created_at: 1700000000000,
    updated_at: 1700000002000,
    tags: ["design"],
    inline_tags: [],
    cloud_id: null,
    cloud_ref: null,
    cloud_synced_at: null,
    ...overrides,
  };
}

function sampleCloudTask(overrides: Partial<CloudTaskRecord> = {}): CloudTaskRecord {
  return {
    id: "cloud-t1",
    ref: "OFF-200",
    kind: "task",
    name: "Cloud task",
    description: "Markdown body",
    version: 2,
    status: "in-review",
    tags: ["cloud"],
    startDate: "2026-12-14",
    dueDate: "2026-12-20",
    dueHasTime: false,
    assignee: null,
    team: { id: "org-1", name: "Offdesk" },
    path: "/offdesk/OFF-200",
    commentCount: 3,
    attachmentCount: 1,
    publicToken: null,
    source: null,
    doneAt: null,
    archivedAt: null,
    createdAt: "2026-12-14T00:00:00.000Z",
    updatedAt: "2026-12-14T01:00:00.000Z",
    ...overrides,
  };
}

describe("cloudDataSource", () => {
  it("normalizes legacy open status to not-started while preserving the others", () => {
    expect(normalizeTaskStatus("open")).toBe("not-started");
    expect(normalizeTaskStatus("not-started")).toBe("not-started");
    expect(normalizeTaskStatus("in-progress")).toBe("in-progress");
    expect(normalizeTaskStatus("in-review")).toBe("in-review");
    expect(normalizeTaskStatus("done")).toBe("done");
    expect(normalizeTaskStatus("canceled")).toBe("canceled");
  });

  it("maps local todos and cloud tasks into the same UnifiedTask shape", () => {
    const local = mapLocalTodoToUnifiedTask(
      sampleTodo({ status: "in-progress", start_date: "2026-12-15" }),
    );
    expect(local.source).toBe("local");
    expect(local.status).toBe("in-progress");
    expect(local.startDate).toBe("2026-12-15");
    expect(local.dueDate).toBe("2026-12-20");

    const cloud = mapCloudTaskToUnifiedTask(sampleCloudTask());
    expect(cloud.source).toBe("cloud");
    expect(cloud.ref).toBe("OFF-200");
    expect(cloud.status).toBe("in-review");
    expect(cloud.team?.name).toBe("Offdesk");
  });

  it("keeps a canceled todo canceled when it moves to Cloud", () => {
    const todo = sampleTodo({ status: "canceled" });
    expect(mapLocalTodoToUnifiedTask(todo).status).toBe("canceled");
    expect(buildCloudTaskCreatePayload(todo).status).toBe("canceled");
  });

  it("maps local drafts and cloud docs into the same UnifiedOutput shape", () => {
    const local = mapLocalDraftToUnifiedOutput(sampleDraft());
    expect(local.source).toBe("local");
    expect(local.title).toBe("Architecture RFC");
    expect(local.tags).toEqual(["design"]);

    const cloud = mapCloudDocToUnifiedOutput(
      sampleCloudTask({ kind: "doc", ref: "OFF-201", name: "Cloud RFC", publicToken: "tok1" }),
    );
    expect(cloud.source).toBe("cloud");
    expect(cloud.ref).toBe("OFF-201");
    expect(cloud.publicToken).toBe("tok1");
  });

  it("only adds p1/p2/p3 tag during cloud task migration when priority is set", () => {
    const noPrio = buildCloudTaskCreatePayload(sampleTodo({ priority: 0 }));
    expect(noPrio.tags).toEqual(["backend"]);
    expect(noPrio.status).toBe("not-started");

    const highPrio = buildCloudTaskCreatePayload(
      sampleTodo({ priority: 2, status: "in-review", start_date: "2026-12-14" }),
      { sourceDocCloudId: "cloud-doc-9" },
    );
    expect(highPrio.tags).toEqual(["backend", "p2"]);
    expect(highPrio.status).toBe("in-review");
    expect(highPrio.startDate).toBe("2026-12-14");
    expect(highPrio.sourceId).toBe("cloud-doc-9");
  });

  it("derives fallback doc title from first markdown heading when local draft title is blank", () => {
    const payload = buildCloudDocCreatePayload(
      sampleDraft({ title: "", content: "## Weekly Recap\n\nAll green." }),
    );
    expect(payload.kind).toBe("doc");
    expect(payload.name).toBe("Weekly Recap");
    expect(payload.tags).toEqual(["design"]);
  });

  it("filters only un-migrated local items for one-click cloud migration", () => {
    const res = listUnmigratedLocalItems(
      [
        sampleTodo({ id: "t1", cloud_id: null }),
        sampleTodo({ id: "t2", cloud_id: "cloud-2", cloud_ref: "OFF-2" }),
      ],
      [
        sampleDraft({ id: "d1", cloud_id: null }),
        sampleDraft({ id: "d2", cloud_id: "cloud-d2", cloud_ref: "OFF-3" }),
      ],
    );
    expect(res.todos.map((t) => t.id)).toEqual(["t1"]);
    expect(res.drafts.map((d) => d.id)).toEqual(["d1"]);
    expect(res.total).toBe(2);
  });

  it("keeps docs over Cloud's body limit out of the migration count", () => {
    const res = listUnmigratedLocalItems(
      [],
      [
        sampleDraft({ id: "small", cloud_id: null }),
        sampleDraft({ id: "huge", cloud_id: null, content: "x".repeat(200_001) }),
      ],
    );
    expect(res.drafts.map((d) => d.id)).toEqual(["small"]);
    expect(res.tooLarge.map((d) => d.id)).toEqual(["huge"]);
    expect(res.total).toBe(1);
  });
});
