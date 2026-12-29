import { describe, expect, it, vi } from "vitest";
import {
  PINNED_THREADS_SETTING,
  applyPinnedThreadsOps,
  createPinnedThreadsSyncController,
} from "./pinnedThreadsSync";
import { routeHubWsEvent } from "./hubEventRouter";
import { buildImInboxRows } from "./imInboxModel";
import { collectPinnedRowAliases, resolvePinnedRowKey } from "./pinnedOrder";
import {
  setPinnedThreadsMutationHandler,
  useOdkUiStore,
} from "./odkUiStore";
import type { LocalAgentTaskRecord } from "@offdesk/shared";
import type { PrecisionAgentMember } from "@/components/PrecisionDesktopShell.web";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("pinnedThreadsSync", () => {
  it("merges concurrent pins from a stale device instead of overwriting another device's pin", async () => {
    let hubState = ["a", "b"];
    let phoneState: string[] = [];

    const controller = createPinnedThreadsSyncController({
      getSettings: async () => ({
        settings: { [PINNED_THREADS_SETTING]: JSON.stringify(hubState) },
      }),
      updateSettings: async (patch) => {
        hubState = JSON.parse(patch[PINNED_THREADS_SETTING]);
        return {
          settings: { [PINNED_THREADS_SETTING]: JSON.stringify(hubState) },
        };
      },
      onApply: (ids) => {
        phoneState = ids;
      },
    });

    await controller.refreshFromHub({ force: true });
    expect(phoneState).toEqual(["a", "b"]);

    // PC pins "c" on Hub while phone has not received the WS broadcast yet.
    hubState = ["a", "b", "c"];

    // Phone pins "d" — controller reads latest Hub state and replays pin("d") on top.
    controller.enqueueOp({ kind: "pin", id: "d" });
    await vi.waitFor(() => {
      expect(hubState).toEqual(["a", "b", "c", "d"]);
    });
    expect(phoneState).toEqual(["a", "b", "c", "d"]);
    controller.dispose();
  });

  it("never reverts an optimistic local pin when an older GET or WS event arrives in flight", async () => {
    const initialGet = deferred<{ settings: Record<string, string> }>();
    let hubState = ["a", "b"];
    let localState: string[] = [];
    let getCall = 0;

    const controller = createPinnedThreadsSyncController({
      getSettings: () => {
        getCall += 1;
        if (getCall === 1) return initialGet.promise;
        return Promise.resolve({
          settings: { [PINNED_THREADS_SETTING]: JSON.stringify(hubState) },
        });
      },
      updateSettings: async (patch) => {
        hubState = JSON.parse(patch[PINNED_THREADS_SETTING]);
        return {
          settings: { [PINNED_THREADS_SETTING]: JSON.stringify(hubState) },
        };
      },
      onApply: (ids) => {
        localState = ids;
      },
    });

    const refreshPromise = controller.refreshFromHub({ force: true });
    // User pins "x" before the initial GET resolves.
    controller.enqueueOp({ kind: "pin", id: "x" });

    // Even if an older remote WS snapshot arrives mid-flight, "x" stays applied.
    controller.applyRemoteSetting(JSON.stringify(["a", "b"]));
    expect(localState).toEqual(["a", "b", "x"]);

    initialGet.resolve({
      settings: { [PINNED_THREADS_SETTING]: JSON.stringify(["a", "b"]) },
    });
    await refreshPromise;
    await vi.waitFor(() => {
      expect(hubState).toEqual(["a", "b", "x"]);
    });
    expect(localState).toEqual(["a", "b", "x"]);
    controller.dispose();
  });

  it("serializes rapid toggle-on then toggle-off without out-of-order PUT overwrites", async () => {
    const firstPut = deferred<{ settings: Record<string, string> }>();
    let hubState = ["a"];
    let localState: string[] = ["a"];
    let putCount = 0;

    const controller = createPinnedThreadsSyncController({
      getSettings: async () => ({
        settings: { [PINNED_THREADS_SETTING]: JSON.stringify(hubState) },
      }),
      updateSettings: async (patch) => {
        putCount += 1;
        const next = JSON.parse(patch[PINNED_THREADS_SETTING]) as string[];
        if (putCount === 1) {
          const res = await firstPut.promise;
          hubState = next;
          return res;
        }
        hubState = next;
        return {
          settings: { [PINNED_THREADS_SETTING]: JSON.stringify(hubState) },
        };
      },
      onApply: (ids) => {
        localState = ids;
      },
    });

    // Click 1: pin "b" (starts PUT #1)
    controller.enqueueOp({ kind: "pin", id: "b" });
    await vi.waitFor(() => expect(putCount).toBe(1));

    // Click 2 while PUT #1 is still in flight: unpin "b"
    controller.enqueueOp({ kind: "unpin", ids: ["b"] });

    // Resolve PUT #1 with ["a", "b"] — local state must NOT flicker back to ["a", "b"]
    // because the pending unpin("b") stays layered on top and flushes in PUT #2.
    firstPut.resolve({
      settings: { [PINNED_THREADS_SETTING]: JSON.stringify(["a", "b"]) },
    });

    await vi.waitFor(() => expect(putCount).toBe(2));
    expect(hubState).toEqual(["a"]);
    expect(localState).toEqual(["a"]);
    controller.dispose();
  });

  it("applies live settings_updated WS frames routed via routeHubWsEvent", () => {
    const routed = routeHubWsEvent({
      seq: 77,
      event: {
        type: "settings_updated",
        settings: {
          [PINNED_THREADS_SETTING]: JSON.stringify(["t-2", "t-1"]),
        },
      },
    });
    expect(routed).toEqual({
      kind: "settings-updated",
      seq: 77,
      settings: {
        [PINNED_THREADS_SETTING]: JSON.stringify(["t-2", "t-1"]),
      },
    });
  });

  it("preserves Bot primary pin across hibernated/active transitions and unpins all aliases", () => {
    const bot: PrecisionAgentMember = {
      id: "bot-1",
      name: "Alex",
      role: "Engineer",
      machineId: "m-1",
      terminalId: "term-1",
      runtimeMode: "structured",
      structuredSessionId: "sess-1",
      sessionIds: ["sess-1"],
      status: "idle",
      unread: false,
      waitingCount: 0,
    };
    const primaryThread: LocalAgentTaskRecord = {
      id: "sess-1",
      ref: "ODK-1",
      title: "Alex",
      machineId: "m-1",
      cwd: "/repo",
      createdAt: 1000,
      updatedAt: 2000,
      status: "in-progress",
      agentKind: "claude",
    };

    // Pinned earlier under bot.id while hibernated: must stay pinned once woken as sess-1.
    const rows = buildImInboxRows({
      threads: [primaryThread],
      agents: [bot],
      pinnedThreadIds: ["bot-1"],
      isZh: true,
    });
    expect(rows).toHaveLength(1);
    expect(rows[0].pinned).toBe(true);
    expect(resolvePinnedRowKey(rows[0], new Set(["bot-1"]))).toBe("bot-1");

    const aliases = collectPinnedRowAliases(rows[0]);
    expect(aliases).toEqual(
      expect.arrayContaining(["sess-1", "term-1", "bot-1"]),
    );

    // Toggling pin off via useOdkUiStore removes all alias keys and emits an unpin op.
    const emitted: unknown[] = [];
    setPinnedThreadsMutationHandler((op) => emitted.push(op));
    try {
      const store = useOdkUiStore.getState();
      store.hydratePinnedThreadIds(["bot-1", "other-chat"]);
      store.togglePinThread("sess-1", aliases);
      expect(useOdkUiStore.getState().pinnedThreadIds).toEqual(["other-chat"]);
      expect(emitted).toEqual([
        { kind: "unpin", ids: expect.arrayContaining(["sess-1", "term-1", "bot-1"]) },
      ]);
    } finally {
      setPinnedThreadsMutationHandler(null);
      useOdkUiStore.getState().hydratePinnedThreadIds([]);
    }
  });

  it("handles applyPinnedThreadsOps reorder + unpin cleanly", () => {
    const out = applyPinnedThreadsOps(
      ["other", "p1", "p2", "p3"],
      [
        { kind: "reorder", visibleIds: ["p3", "p1", "p2"] },
        { kind: "unpin", ids: ["p1"] },
        { kind: "pin", id: "p4" },
      ],
    );
    expect(out).toEqual(["other", "p3", "p2", "p4"]);
  });
});
