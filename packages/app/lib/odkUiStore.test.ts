import { beforeEach, describe, expect, it } from "vitest";
import { useOdkUiStore } from "./odkUiStore";
import {
  odkQueryClient,
  odkQueryKeys,
  setSharedQueryData,
} from "./queryClient";
import { ORG_OVERVIEW_SCOPE_ID } from "./unifiedSpaces";

describe("useOdkUiStore (Zustand client UI dispatcher)", () => {
  beforeEach(() => {
    useOdkUiStore.getState().resetUiStore();
  });

  it("dispatches navigation, space scope, and dialog actions cleanly", () => {
    const store = useOdkUiStore.getState();
    expect(store.activeSpaceId).toBe(ORG_OVERVIEW_SCOPE_ID);
    expect(store.activeThreadId).toBeNull();
    expect(store.newChatOpen).toBe(false);

    store.setActiveSpaceId("space-odk");
    store.setActiveThreadId("term-42");
    store.openNewChatDialog({ asAgent: true, cwd: "/repo/odk" });

    const next = useOdkUiStore.getState();
    expect(next.activeSpaceId).toBe("space-odk");
    expect(next.activeThreadId).toBe("term-42");
    expect(next.newChatOpen).toBe(true);
    expect(next.newChatDefaultAgent).toBe(true);
    expect(next.newChatDefaultCwd).toBe("/repo/odk");

    next.closeNewChatDialog();
    expect(useOdkUiStore.getState().newChatOpen).toBe(false);
    expect(useOdkUiStore.getState().newChatDefaultCwd).toBeNull();
  });

  it("increments focusedTaskTarget sequence monotonically on repeated focusTask dispatches", () => {
    useOdkUiStore.getState().focusTask("task-1", "ODK");
    const first = useOdkUiStore.getState().focusedTaskTarget;
    expect(first).toEqual({ taskId: "task-1", listKey: "ODK", seq: 1 });

    useOdkUiStore.getState().focusTask("task-1", "ODK");
    const second = useOdkUiStore.getState().focusedTaskTarget;
    expect(second).toEqual({ taskId: "task-1", listKey: "ODK", seq: 2 });

    useOdkUiStore.getState().clearFocusedTask();
    expect(useOdkUiStore.getState().focusedTaskTarget).toBeNull();
  });

  it("supports functional updates for activeThreadId and adoptDialog", () => {
    useOdkUiStore.getState().setActiveThreadId("term-1");
    useOdkUiStore
      .getState()
      .setActiveThreadId((prev) => (prev === "term-1" ? "term-2" : prev));
    expect(useOdkUiStore.getState().activeThreadId).toBe("term-2");

    useOdkUiStore.getState().setAdoptDialog({
      record: {
        id: "term-2",
        ref: "ODK-2",
        title: "Build",
        cwd: "/tmp",
        machineId: "m1",
        agentKind: "claude",
        status: "in-progress",
        createdAt: 1,
        updatedAt: 1,
      },
      name: "Builder",
      role: "CI",
      saving: false,
      error: null,
    });
    useOdkUiStore
      .getState()
      .setAdoptDialog((prev) => (prev ? { ...prev, saving: true } : null));
    expect(useOdkUiStore.getState().adoptDialog?.saving).toBe(true);
  });
});

describe("setSharedQueryData (TanStack Query structural sharing for Hub entities)", () => {
  beforeEach(() => {
    odkQueryClient.clear();
  });

  it("preserves exact array and element references when Hub refetch returns unchanged data", () => {
    const key = odkQueryKeys.hubBots();
    const initial = [
      { id: "bot-1", name: "ODK开发", status: "working" },
      { id: "bot-2", name: "Mogiu Dev", status: "idle" },
    ];
    const stored = setSharedQueryData(key, initial, []);
    expect(stored).toBe(initial);

    // Simulate a fresh JSON response from Hub with identical values
    const refetched = [
      { id: "bot-1", name: "ODK开发", status: "working" },
      { id: "bot-2", name: "Mogiu Dev", status: "idle" },
    ];
    const afterSame = setSharedQueryData(key, refetched, []);
    expect(afterSame).toBe(stored);
    expect(afterSame[0]).toBe(stored[0]);
    expect(afterSame[1]).toBe(stored[1]);
  });

  it("reuses unchanged item references when only one entity updates", () => {
    const key = odkQueryKeys.hubBots();
    const initial = [
      { id: "bot-1", name: "ODK开发", status: "working" },
      { id: "bot-2", name: "Mogiu Dev", status: "idle" },
    ];
    const stored = setSharedQueryData(key, initial, []);

    const partialUpdate = [
      { id: "bot-1", name: "ODK开发", status: "waiting" },
      { id: "bot-2", name: "Mogiu Dev", status: "idle" },
    ];
    const updated = setSharedQueryData(key, partialUpdate, []);
    expect(updated).not.toBe(stored);
    expect(updated[0]).not.toBe(stored[0]);
    expect(updated[0].status).toBe("waiting");
    // Unchanged entity keeps exact JS reference
    expect(updated[1]).toBe(stored[1]);
  });
});
