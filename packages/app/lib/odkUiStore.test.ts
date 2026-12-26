import { beforeEach, describe, expect, it } from "vitest";
import {
  getAgentAvatarPref,
  setAgentAvatarPref,
  useAgentAvatarStore,
} from "./agentAvatarPrefs";
import { resolveThreadMainView, useOdkUiStore } from "./odkUiStore";
import {
  odkQueryClient,
  odkQueryKeys,
  setSharedQueryData,
} from "./queryClient";
import {
  clearTaskAiError,
  clearTaskAiRewrite,
  recordTaskAiError,
  recordTaskAiRewrite,
  setTaskEnrichingState,
  useTaskAiEnrichStore,
} from "./taskAiEnrich";
import { ORG_OVERVIEW_SCOPE_ID } from "./unifiedSpaces";

describe("useOdkUiStore (Zustand client UI dispatcher)", () => {
  beforeEach(() => {
    useOdkUiStore.getState().resetUiStore();
  });

  it("hides the phone dock while any view asks, and releases each ask once", () => {
    const store = useOdkUiStore.getState();
    const releaseA = store.hidePhoneDock();
    const releaseB = store.hidePhoneDock();
    expect(useOdkUiStore.getState().phoneDockHiders).toBe(2);
    releaseA();
    releaseA();
    expect(useOdkUiStore.getState().phoneDockHiders).toBe(1);
    releaseB();
    expect(useOdkUiStore.getState().phoneDockHiders).toBe(0);
  });

  it("tracks foldable artifact split holds idempotently", () => {
    const store = useOdkUiStore.getState();
    const releaseA = store.holdFoldableArtifactSplit();
    const releaseB = store.holdFoldableArtifactSplit();
    expect(useOdkUiStore.getState().foldableArtifactSplitCount).toBe(2);
    releaseA();
    releaseA();
    expect(useOdkUiStore.getState().foldableArtifactSplitCount).toBe(1);
    releaseB();
    expect(useOdkUiStore.getState().foldableArtifactSplitCount).toBe(0);
  });

  it("opens only New Terminal conversations as their terminal, all others as chat (OFF-194)", () => {
    const store = useOdkUiStore.getState();
    expect(resolveThreadMainView(store.threadMainViews, "t1", false)).toBe("chat");
    expect(resolveThreadMainView(store.threadMainViews, "s1", true)).toBe("terminal");
    expect(resolveThreadMainView(store.threadMainViews, null, false)).toBe("chat");
    store.setThreadMainView("t1", "terminal");
    const views = useOdkUiStore.getState().threadMainViews;
    expect(resolveThreadMainView(views, "t1", false)).toBe("terminal");
    // Each conversation keeps its own view
    expect(resolveThreadMainView(views, "t2", false)).toBe("chat");
    // Setting the current value again changes nothing
    store.setThreadMainView("t2", "chat");
    expect(useOdkUiStore.getState().threadMainViews).toBe(views);
  });

  it("fits a newly created terminal once (OFF-194)", () => {
    const store = useOdkUiStore.getState();
    expect(store.takeFitOnOpen("t1")).toBe(false);
    store.requestFitOnOpen("t1");
    expect(useOdkUiStore.getState().takeFitOnOpen("t1")).toBe(true);
    expect(useOdkUiStore.getState().takeFitOnOpen("t1")).toBe(false);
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

  it("manages unified shell nav, stage, selected agent, and composer drafts", () => {
    const s = useOdkUiStore.getState();
    s.setActiveNav("bots");
    s.setSelectedAgentId("bot-odk");
    s.setStageOpen(true);
    s.setStageMaximized(true);
    s.setComposerDraft("term-1", "hello");
    s.setComposerDraft("term-1", (prev) => `${prev} @README.md`);

    const cur = useOdkUiStore.getState();
    expect(cur.activeNav).toBe("bots");
    expect(cur.selectedAgentId).toBe("bot-odk");
    expect(cur.stageOpen).toBe(true);
    expect(cur.stageMaximized).toBe(true);
    expect(cur.composerDraftsByThread["term-1"]).toBe("hello @README.md");

    // Closing stage automatically clears stageMaximized
    cur.setStageOpen(false);
    expect(useOdkUiStore.getState().stageOpen).toBe(false);
    expect(useOdkUiStore.getState().stageMaximized).toBe(false);
  });

  it("reorders visible pinnedThreadIds while preserving other-space pins", () => {
    const store = useOdkUiStore.getState();
    store.hydratePinnedThreadIds(["other-space", "pin-1", "pin-2", "pin-3"]);
    store.reorderPinnedThreads(["pin-3", "pin-1", "pin-2"]);
    expect(useOdkUiStore.getState().pinnedThreadIds).toEqual([
      "other-space",
      "pin-3",
      "pin-1",
      "pin-2",
    ]);
  });
});

describe("Zustand domain stores (agentAvatarPrefs & taskAiEnrich)", () => {
  it("stores and clears agent avatar preferences reactively in Zustand", () => {
    setAgentAvatarPref("bot-test", { emoji: "🎨", color: "violet" });
    expect(getAgentAvatarPref("bot-test")).toEqual({
      emoji: "🎨",
      color: "violet",
    });
    expect(useAgentAvatarStore.getState().prefs["bot-test"]?.emoji).toBe("🎨");

    setAgentAvatarPref("bot-test", null);
    expect(getAgentAvatarPref("bot-test")).toBeNull();
  });

  it("tracks task AI enriching, rewrite, and error states in Zustand", () => {
    setTaskEnrichingState("t-1", {
      taskId: "t-1",
      startedAt: 100,
      originalTitle: "Analyzing...",
      phase: "analyzing",
    });
    expect(useTaskAiEnrichStore.getState().enrichingMap["t-1"]?.phase).toBe(
      "analyzing",
    );
    setTaskEnrichingState("t-1", null);
    expect(useTaskAiEnrichStore.getState().enrichingMap["t-1"]).toBeUndefined();

    recordTaskAiRewrite({
      taskId: "t-1",
      originalTitle: "old",
      originalNotes: "",
      at: 200,
    });
    expect(useTaskAiEnrichStore.getState().rewriteMap["t-1"]?.originalTitle).toBe(
      "old",
    );
    clearTaskAiRewrite("t-1");
    expect(useTaskAiEnrichStore.getState().rewriteMap["t-1"]).toBeUndefined();

    recordTaskAiError("t-1", "timeout");
    expect(useTaskAiEnrichStore.getState().errorMap["t-1"]?.message).toBe(
      "timeout",
    );
    clearTaskAiError("t-1");
    expect(useTaskAiEnrichStore.getState().errorMap["t-1"]).toBeUndefined();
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
