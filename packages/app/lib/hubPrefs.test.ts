import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "./imInboxFolders";
import {
  flushHubPrefs,
  hubPrefsStorage,
  hydrateHubPrefs,
  isHubPrefKey,
  resetHubPrefsForTests,
  setHubPrefsWriter,
  subscribeHubPrefs,
} from "./hubPrefs";

function installWindow() {
  const store = new Map<string, string>();
  const localStorage = {
    get length() {
      return store.size;
    },
    key: (i: number) => Array.from(store.keys())[i] ?? null,
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  };
  vi.stubGlobal("window", { localStorage, dispatchEvent: () => true });
  return store;
}

describe("hubPrefs", () => {
  let local: Map<string, string>;

  beforeEach(() => {
    vi.useFakeTimers();
    resetHubPrefsForTests();
    local = installWindow();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("knows which keys are preferences, prefixes included", () => {
    expect(isHubPrefKey("odk:composer-engine-prefs:v1")).toBe(true);
    expect(isHubPrefKey("offdesk.files.pinned.mac-1")).toBe(true);
    expect(isHubPrefKey("offdesk.files.pinned.")).toBe(false);
    expect(isHubPrefKey("offdesk:token")).toBe(false);
    expect(isHubPrefKey("offdesk:tasks:detail-width")).toBe(false);
  });

  it("writes go to the Hub's settings, not the browser's storage", async () => {
    const writer = vi.fn(async () => ({}));
    setHubPrefsWriter(writer);
    hubPrefsStorage.setItem("odk:composer-engine-prefs:v1", '{"t1":{"model":"opus"}}');
    hubPrefsStorage.setItem("offdesk:sidebar-thread-view", "project");
    expect(hubPrefsStorage.getItem("offdesk:sidebar-thread-view")).toBe("project");
    await vi.advanceTimersByTimeAsync(200);
    expect(writer).toHaveBeenCalledTimes(1);
    expect(writer).toHaveBeenCalledWith({
      "pref.odk:composer-engine-prefs:v1": '{"t1":{"model":"opus"}}',
      "pref.offdesk:sidebar-thread-view": "project",
    });
    expect(local.size).toBe(0);
  });

  it("a removal is sent as an empty value, which the Hub deletes", async () => {
    const writer = vi.fn(async () => ({}));
    setHubPrefsWriter(writer);
    hubPrefsStorage.removeItem("offdesk:prefix-bindings");
    await flushHubPrefs();
    expect(writer).toHaveBeenCalledWith({ "pref.offdesk:prefix-bindings": "" });
  });

  it("takes the Hub's values and announces the ones that changed", () => {
    const heard: string[] = [];
    const stop = subscribeHubPrefs((key) => heard.push(key));
    hydrateHubPrefs({
      "pref.offdesk:sidebar-thread-sort": "ref",
      "cloud.config": "{}",
    });
    stop();
    expect(hubPrefsStorage.getItem("offdesk:sidebar-thread-sort")).toBe("ref");
    expect(hubPrefsStorage.getItem("cloud.config")).toBeNull();
    expect(heard).toContain("offdesk:sidebar-thread-sort");
  });

  it("hands an old browser-kept value to a Hub that has none, then removes it", async () => {
    local.set("odk:composer-engine-prefs:v1", '{"t1":{"effort":"high"}}');
    local.set("offdesk:token", "jwt");
    const writer = vi.fn(async () => ({}));
    setHubPrefsWriter(writer);
    hydrateHubPrefs({});
    expect(hubPrefsStorage.getItem("odk:composer-engine-prefs:v1")).toBe('{"t1":{"effort":"high"}}');
    expect(local.has("odk:composer-engine-prefs:v1")).toBe(false);
    expect(local.get("offdesk:token")).toBe("jwt");
    await vi.advanceTimersByTimeAsync(200);
    expect(writer).toHaveBeenCalledWith({
      "pref.odk:composer-engine-prefs:v1": '{"t1":{"effort":"high"}}',
    });
  });

  it("the Hub's value wins over an old browser-kept one", () => {
    local.set("offdesk:sidebar-thread-view", "recent");
    hydrateHubPrefs({ "pref.offdesk:sidebar-thread-view": "project" });
    expect(hubPrefsStorage.getItem("offdesk:sidebar-thread-view")).toBe("project");
    expect(local.has("offdesk:sidebar-thread-view")).toBe(false);
  });

  it("a device's own message groups join the Hub's instead of being dropped", async () => {
    const key = "odk:im-inbox-custom-folders:v1";
    local.set(
      key,
      JSON.stringify({ folders: [{ id: "d1", name: "视频" }], assignments: { t2: "d1" } }),
    );
    const writer = vi.fn(async (_patch: Record<string, string>) => ({}));
    setHubPrefsWriter(writer);
    hydrateHubPrefs({
      [`pref.${key}`]: JSON.stringify({
        folders: [{ id: "h1", name: "Acme" }],
        assignments: { t1: "h1" },
      }),
    });
    const merged = {
      folders: [
        { id: "h1", name: "Acme" },
        { id: "d1", name: "视频" },
      ],
      assignments: { t1: "h1", t2: "d1" },
    };
    expect(JSON.parse(hubPrefsStorage.getItem(key)!)).toEqual(merged);
    expect(local.has(key)).toBe(false);
    await vi.advanceTimersByTimeAsync(200);
    expect(JSON.parse(writer.mock.calls[0]![0][`pref.${key}`]!)).toEqual(merged);
  });

  it("a write made here before the Hub answered is kept", () => {
    hubPrefsStorage.setItem("offdesk:sidebar-thread-view", "project");
    hydrateHubPrefs({ "pref.offdesk:sidebar-thread-view": "recent" });
    expect(hubPrefsStorage.getItem("offdesk:sidebar-thread-view")).toBe("project");
  });

  it("theme, language and fonts keep a first-paint copy that follows the Hub", () => {
    local.set("offdesk:theme", "paper");
    expect(hubPrefsStorage.getItem("offdesk:theme")).toBe("paper");
    hydrateHubPrefs({ "pref.offdesk:theme": "graphite" });
    expect(hubPrefsStorage.getItem("offdesk:theme")).toBe("graphite");
    expect(local.get("offdesk:theme")).toBe("graphite");
    hubPrefsStorage.setItem("offdesk:locale", "en-US");
    expect(local.get("offdesk:locale")).toBe("en-US");
  });

  it("after the Hub answered, a first-paint key it doesn't have falls back to the default", () => {
    hydrateHubPrefs({});
    // Handed over from the first-paint copy only when one existed
    expect(hubPrefsStorage.getItem("offdesk:accent")).toBeNull();
  });

  it("a failed write is sent again with the next one", async () => {
    const writer = vi
      .fn<(patch: Record<string, string>) => Promise<unknown>>()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue({});
    setHubPrefsWriter(writer);
    hubPrefsStorage.setItem("offdesk:sidebar-hover-switch", "1");
    await vi.advanceTimersByTimeAsync(200);
    hubPrefsStorage.setItem("offdesk:sidebar-thread-sort", "ref");
    await vi.advanceTimersByTimeAsync(200);
    expect(writer).toHaveBeenLastCalledWith({
      "pref.offdesk:sidebar-hover-switch": "1",
      "pref.offdesk:sidebar-thread-sort": "ref",
    });
  });
});
