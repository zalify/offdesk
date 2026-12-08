import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TerminalInfo } from "@offdesk/shared";

import {
  MAX_PINNED_TERMINALS,
  PINNED_TERMINALS_KEY,
  closedPinIds,
  parsePinnedTerminals,
  pinAction,
  pinTerminal,
  readPinnedTerminals,
  refreshPins,
  subscribePinnedTerminals,
  unpinTerminals,
} from "./pinnedTerminals";

const terminal = (id: string, over: Partial<TerminalInfo> = {}): TerminalInfo =>
  ({ id, machine_id: "m1", title: id, cwd: "/tmp", reachable: true, ...over }) as TerminalInfo;

function memoryStorage() {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
  };
}

let storageListeners: Array<(event: { key: string | null }) => void> = [];

function stubWindow(localStorage: unknown) {
  storageListeners = [];
  vi.stubGlobal("window", {
    localStorage,
    addEventListener: (_: string, fn: (event: { key: string | null }) => void) => storageListeners.push(fn),
    removeEventListener: () => {},
  });
}

describe("pinned terminals store", () => {
  beforeEach(() => stubWindow(memoryStorage()));
  afterEach(() => vi.unstubAllGlobals());

  it("adds in pin order, removes, and keeps a stable snapshot", () => {
    pinTerminal(terminal("a"));
    pinTerminal(terminal("b"));
    pinTerminal(terminal("a"));
    const snapshot = readPinnedTerminals();
    expect(snapshot).toEqual([
      { id: "a", machineId: "m1", title: "a" },
      { id: "b", machineId: "m1", title: "b" },
    ]);
    expect(readPinnedTerminals()).toBe(snapshot);
    unpinTerminals(["a"]);
    expect(readPinnedTerminals().map((p) => p.id)).toEqual(["b"]);
  });

  it("disables pinning at the cap instead of evicting", () => {
    for (let i = 0; i < MAX_PINNED_TERMINALS; i += 1) pinTerminal(terminal(`t${i}`));
    const extra = terminal("extra");
    expect(pinAction(readPinnedTerminals(), extra)).toMatchObject({ disabled: true, label: "固定到标题栏" });
    pinTerminal(extra);
    expect(readPinnedTerminals()).toHaveLength(MAX_PINNED_TERMINALS);
    expect(readPinnedTerminals()[0].id).toBe("t0");
    expect(pinAction(readPinnedTerminals(), terminal("t0"))).toMatchObject({ disabled: false, label: "取消固定" });
  });

  it("notifies on local writes and on the storage event", () => {
    const listener = vi.fn();
    const unsubscribe = subscribePinnedTerminals(listener);
    pinTerminal(terminal("a"));
    expect(listener).toHaveBeenCalledTimes(1);
    window.localStorage.setItem(PINNED_TERMINALS_KEY, "[]");
    storageListeners.forEach((fn) => fn({ key: PINNED_TERMINALS_KEY }));
    expect(listener).toHaveBeenCalledTimes(2);
    expect(readPinnedTerminals()).toEqual([]);
    unsubscribe();
  });

  it("tolerates corrupt storage", () => {
    for (const raw of ["{", "{}", "null", "3", '[null,1,{"id":2}]']) {
      expect(parsePinnedTerminals(raw)).toEqual([]);
    }
    window.localStorage.setItem(PINNED_TERMINALS_KEY, "not json");
    expect(readPinnedTerminals()).toEqual([]);
    pinTerminal(terminal("a"));
    expect(readPinnedTerminals()).toHaveLength(1);
  });

  it("keeps working for the page when storage is blocked", () => {
    stubWindow({
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    });
    pinTerminal(terminal("blocked"));
    expect(readPinnedTerminals().map((p) => p.id)).toContain("blocked");
    unpinTerminals(["blocked"]);
    expect(readPinnedTerminals().map((p) => p.id)).not.toContain("blocked");
    // A later successful write drops the in-memory copy.
    stubWindow(memoryStorage());
    pinTerminal(terminal("later"));
    expect(window.localStorage.getItem(PINNED_TERMINALS_KEY)).toContain("later");
  });
});

describe("pin pruning and refresh", () => {
  const pins = [{ id: "a", machineId: "m1", title: "a" }];

  it("never prunes on an unsettled, offline or unloaded machine", () => {
    expect(closedPinIds(pins, [])).toEqual([]);
    expect(closedPinIds(pins, [terminal("b", { reachable: false })])).toEqual([]);
    expect(closedPinIds(pins, [terminal("c", { machine_id: "m2" })])).toEqual([]);
    expect(closedPinIds(pins, [terminal("a", { reachable: false }), terminal("b")])).toEqual([]);
  });

  it("prunes a terminal a reporting machine no longer lists", () => {
    expect(closedPinIds(pins, [terminal("b")])).toEqual(["a"]);
  });

  it("refreshes titles from reachable terminals only", () => {
    expect(refreshPins(pins, [terminal("a", { title: "new", reachable: false })])).toBe(pins);
    expect(refreshPins(pins, [terminal("a")])).toBe(pins);
    expect(refreshPins(pins, [terminal("a", { title: "new" })])[0].title).toBe("new");
  });
});
