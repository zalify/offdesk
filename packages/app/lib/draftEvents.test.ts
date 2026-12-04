import { describe, expect, test } from "vitest";
import type { DraftInfo } from "@offdesk/shared";

import { applyDraftSyncEvent, emitDraftSyncEvent, subscribeDraftSyncEvents } from "./draftEvents";

function makeDraft(overrides: Partial<DraftInfo> = {}): DraftInfo {
  return {
    id: "d1",
    user_id: "u1",
    title: "",
    content: "hello #ideas",
    project_group: "~",
    source_terminal_id: null,
    space_id: null,
    pinned: false,
    archived: false,
    created_at: 1000,
    updated_at: 1000,
    tags: ["ideas"],
    inline_tags: ["ideas"],
    ...overrides,
  };
}

describe("draftEvents", () => {
  test("applyDraftSyncEvent handles create, update, delete, sorting, and space scope", () => {
    const d1 = makeDraft({ id: "d1", updated_at: 1000, space_id: "s1" });
    const d2 = makeDraft({ id: "d2", updated_at: 2000, space_id: null });
    const d3 = makeDraft({ id: "d3", updated_at: 500, pinned: true, space_id: "s1" });
    const otherSpace = makeDraft({ id: "d4", updated_at: 3000, space_id: "s2" });

    const scope = { spaceId: "s1", includeUnscoped: true };
    let list = applyDraftSyncEvent([], { type: "draft_created", draft: d1 }, scope);
    list = applyDraftSyncEvent(list, { type: "draft_created", draft: d2 }, scope);
    list = applyDraftSyncEvent(list, { type: "draft_created", draft: d3 }, scope);
    // Out-of-scope draft is ignored.
    list = applyDraftSyncEvent(list, { type: "draft_created", draft: otherSpace }, scope);

    // Sorted purely by updated_at DESC (legacy pinned flag ignored).
    expect(list.map((d) => d.id)).toEqual(["d2", "d1", "d3"]);

    // Strict space scope drops unscoped draft.
    const strict = applyDraftSyncEvent(list, { type: "draft_updated", draft: { ...d2, content: "edited" } }, { spaceId: "s1", includeUnscoped: false });
    expect(strict.map((d) => d.id)).toEqual(["d1", "d3"]);

    // Delete removes by id.
    const afterDel = applyDraftSyncEvent(list, { type: "draft_deleted", draft_id: "d2" }, scope);
    expect(afterDel.map((d) => d.id)).toEqual(["d1", "d3"]);
  });

  test("subscribeDraftSyncEvents delivers emitted events and unsubscribes cleanly", () => {
    const seen: string[] = [];
    const unsub = subscribeDraftSyncEvents((ev) => seen.push(ev.type));
    emitDraftSyncEvent({ type: "draft_deleted", draft_id: "d1" });
    unsub();
    emitDraftSyncEvent({ type: "draft_deleted", draft_id: "d2" });
    expect(seen).toEqual(["draft_deleted"]);
  });
});
