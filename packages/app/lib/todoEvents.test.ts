import { describe, expect, test } from "vitest";
import type { TodoInfo } from "@offdesk/shared";

import { applyTodoSyncEvent, emitTodoSyncEvent, subscribeTodoSyncEvents } from "./todoEvents";

function makeTodo(overrides: Partial<TodoInfo> = {}): TodoInfo {
  return {
    id: "t1",
    user_id: "u1",
    title: "Ship todo v1",
    notes: "",
    status: "open",
    priority: 2,
    due_date: null,
    tags: ["work"],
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

describe("todoEvents", () => {
  test("applyTodoSyncEvent handles create, update, delete, and space/unscoped scope", () => {
    const t1 = makeTodo({ id: "t1", space_id: "s1" });
    const t2 = makeTodo({ id: "t2", space_id: null });
    const other = makeTodo({ id: "t3", space_id: "s2" });

    const scope = { spaceId: "s1", includeUnscoped: true };
    let list = applyTodoSyncEvent([], { type: "todo_created", todo: t1 }, scope);
    list = applyTodoSyncEvent(list, { type: "todo_created", todo: t2 }, scope);
    list = applyTodoSyncEvent(list, { type: "todo_created", todo: other }, scope);
    expect(list.map((t) => t.id)).toEqual(["t2", "t1"]);

    // Strict space filter drops unscoped item on update.
    const strict = applyTodoSyncEvent(
      list,
      { type: "todo_updated", todo: { ...t2, title: "Updated" } },
      { spaceId: "s1", includeUnscoped: false },
    );
    expect(strict.map((t) => t.id)).toEqual(["t1"]);

    // Delete removes by todo_id.
    const afterDel = applyTodoSyncEvent(list, { type: "todo_deleted", todo_id: "t2" }, scope);
    expect(afterDel.map((t) => t.id)).toEqual(["t1"]);
  });

  test("subscribeTodoSyncEvents notifies listeners and unsubscribes cleanly", () => {
    const seen: string[] = [];
    const unsub = subscribeTodoSyncEvents((ev) => seen.push(ev.type));
    emitTodoSyncEvent({ type: "todo_deleted", todo_id: "t1" });
    unsub();
    emitTodoSyncEvent({ type: "todo_deleted", todo_id: "t2" });
    expect(seen).toEqual(["todo_deleted"]);
  });
});
