import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { configure } from "./api";
import {
  LOCAL_CACHE_MAX_MESSAGES_PER_THREAD,
  LOCAL_CACHE_MAX_THREADS,
  clearLocalFirstCache,
  deleteCachedTranscript,
  isIndexedDbAvailable,
  loadAllCachedTranscripts,
  loadCachedBots,
  loadCachedTranscript,
  peekCachedBots,
  peekCachedTranscript,
  resolveLocalCacheScope,
  saveCachedBots,
  saveCachedTranscript,
  type AgentMessage,
} from "./localFirstCache";
import type { TerminalBot } from "./terminalBotsApi";
import { BOTS_POLL_MS, getTerminalBotsSnapshot, hydrateBotsFromCache } from "./botsStore";
import {
  dispatchAgentTranscriptDeltaFrame,
  subscribeAgentTranscriptDelta,
  type AgentTranscriptDeltaEvent,
} from "./usePrecisionHubState";
import {
  LIVE_DELTA_SUPPRESS_POLL_MS,
  mergeTranscriptDelta,
  shouldSkipBackgroundTailPoll,
} from "./usePrecisionTranscripts";

function makeBot(id: string, name = `Bot ${id}`): TerminalBot {
  return {
    id,
    terminal_id: `term-${id}`,
    space_id: "space-1",
    machine_id: "mac-1",
    name,
    handle: id,
    role: "engineer",
    created_at: 1_700_000_000_000,
    updated_at: 1_700_000_000_000,
    reachable: true,
    machine_online: true,
    sleep_state: "active",
  };
}

function makeMessage(
  id: string,
  text: string,
  role: AgentMessage["role"] = "agent",
  atMs = 1_700_000_000_000,
): AgentMessage {
  return { id, role, text, at_ms: atMs };
}

/**
 * Minimal synchronous/microtask in-memory mock of IndexedDB sufficient to
 * exercise the real IDB schema, transactions, `by_scope` index, and cold-start
 * reads in Node/Vitest without external dependencies.
 */
function createMockIndexedDB(): {
  factory: IDBFactory;
  stores: Map<string, Map<string, Record<string, unknown>>>;
} {
  const stores = new Map<string, Map<string, Record<string, unknown>>>();

  function makeReq<T>(executor: () => T): IDBRequest<T> {
    const req = {
      result: undefined as unknown as T,
      error: null,
      onsuccess: null as ((ev: Event) => void) | null,
      onerror: null as ((ev: Event) => void) | null,
    } as unknown as IDBRequest<T>;
    queueMicrotask(() => {
      try {
        (req as unknown as { result: T }).result = executor();
        req.onsuccess?.(new Event("success"));
      } catch (err) {
        (req as unknown as { error: unknown }).error = err;
        req.onerror?.(new Event("error"));
      }
    });
    return req;
  }

  function makeObjectStore(name: string, keyPath: string): IDBObjectStore {
    let data = stores.get(name);
    if (!data) {
      data = new Map();
      stores.set(name, data);
    }
    const storeMap = data;
    return {
      createIndex: () => ({} as IDBIndex),
      put: (value: Record<string, unknown>) =>
        makeReq(() => {
          const key = String(value[keyPath]);
          storeMap.set(key, structuredClone(value));
          return key;
        }),
      get: (key: string) =>
        makeReq(() => {
          const v = storeMap.get(String(key));
          return v ? structuredClone(v) : undefined;
        }),
      delete: (key: string) =>
        makeReq(() => {
          storeMap.delete(String(key));
          return undefined;
        }),
      clear: () =>
        makeReq(() => {
          storeMap.clear();
          return undefined;
        }),
      index: (indexName: string) =>
        ({
          getAll: (query?: string) =>
            makeReq(() => {
              const out: Record<string, unknown>[] = [];
              for (const rec of storeMap.values()) {
                if (
                  query === undefined ||
                  (indexName === "by_scope" && rec.scope === query)
                ) {
                  out.push(structuredClone(rec));
                }
              }
              return out;
            }),
        }) as unknown as IDBIndex,
    } as unknown as IDBObjectStore;
  }

  const keyPaths = new Map<string, string>();
  const db = {
    objectStoreNames: {
      contains: (name: string) => stores.has(name),
    },
    createObjectStore: (name: string, opts?: { keyPath?: string }) => {
      const kp = opts?.keyPath ?? "id";
      keyPaths.set(name, kp);
      return makeObjectStore(name, kp);
    },
    transaction: (storeNames: string | string[]) => {
      const names = Array.isArray(storeNames) ? storeNames : [storeNames];
      const tx = {
        oncomplete: null as ((ev: Event) => void) | null,
        onerror: null as ((ev: Event) => void) | null,
        onabort: null as ((ev: Event) => void) | null,
        objectStore: (name: string) => {
          if (!names.includes(name)) {
            throw new Error(`Store ${name} not in transaction`);
          }
          return makeObjectStore(name, keyPaths.get(name) ?? "key");
        },
      } as unknown as IDBTransaction;
      // Fire oncomplete after nested microtasks finish (put + getAll + delete).
      setTimeout(() => {
        tx.oncomplete?.(new Event("complete"));
      }, 0);
      return tx;
    },
    close: () => {},
    onversionchange: null,
  } as unknown as IDBDatabase;

  const factory = {
    open: () => {
      const req = {
        result: db,
        error: null,
        onupgradeneeded: null as ((ev: Event) => void) | null,
        onsuccess: null as ((ev: Event) => void) | null,
        onerror: null as ((ev: Event) => void) | null,
        onblocked: null as ((ev: Event) => void) | null,
      } as unknown as IDBOpenDBRequest;
      queueMicrotask(() => {
        if (stores.size === 0) {
          req.onupgradeneeded?.(new Event("upgradeneeded") as IDBVersionChangeEvent);
        }
        req.onsuccess?.(new Event("success"));
      });
      return req;
    },
  } as unknown as IDBFactory;

  return { factory, stores };
}

describe("localFirstCache", () => {
  const originalIndexedDB = (globalThis as { indexedDB?: IDBFactory }).indexedDB;

  beforeEach(async () => {
    configure("http://127.0.0.1:9090", null);
    (globalThis as { indexedDB?: IDBFactory | undefined }).indexedDB = undefined;
    await clearLocalFirstCache();
  });

  afterEach(async () => {
    await clearLocalFirstCache();
    (globalThis as { indexedDB?: IDBFactory | undefined }).indexedDB = originalIndexedDB;
    configure("", null);
  });

  it("falls back cleanly to in-memory storage when indexedDB is unavailable", async () => {
    expect(isIndexedDbAvailable()).toBe(false);

    const bots = [makeBot("b1", "Alpha"), makeBot("b2", "Beta")];
    await saveCachedBots(bots);

    expect(peekCachedBots()).toEqual(bots);
    expect(await loadCachedBots()).toEqual(bots);

    const msgs = [
      makeMessage("1:0", "hello", "user", 1000),
      makeMessage("2:0", "world", "agent", 1001),
    ];
    await saveCachedTranscript("thread-1", msgs);

    const loaded = await loadCachedTranscript("thread-1");
    expect(loaded?.messages).toEqual(msgs);
    expect(peekCachedTranscript("thread-1")?.messages).toEqual(msgs);
  });

  it("caps stored transcript tails to the last 60 messages and strips optimistic placeholders", async () => {
    const many: AgentMessage[] = [];
    for (let i = 0; i < 85; i += 1) {
      many.push(makeMessage(`msg-${i}`, `line ${i}`, i % 2 === 0 ? "user" : "agent", 1000 + i));
    }
    many.push(makeMessage("optimistic-send-999", "unconfirmed", "user", 9999));

    await saveCachedTranscript("thread-big", many);

    const loaded = await loadCachedTranscript("thread-big");
    expect(loaded).not.toBeNull();
    expect(loaded!.messages).toHaveLength(LOCAL_CACHE_MAX_MESSAGES_PER_THREAD);
    expect(loaded!.messages[0].id).toBe("msg-25");
    expect(loaded!.messages[loaded!.messages.length - 1].id).toBe("msg-84");
    expect(loaded!.messages.some((m) => m.id.startsWith("optimistic-"))).toBe(false);
  });

  it("enforces LRU eviction beyond 40 threads and preserves recently read threads", async () => {
    for (let i = 0; i < 45; i += 1) {
      await saveCachedTranscript(`t-${i}`, [makeMessage(`m-${i}`, `body ${i}`)], {
        now: 10_000 + i,
      });
    }

    const all = await loadAllCachedTranscripts();
    expect(Object.keys(all)).toHaveLength(LOCAL_CACHE_MAX_THREADS);
    // Oldest 5 (t-0..t-4) must be evicted; t-5..t-44 remain.
    for (let i = 0; i < 5; i += 1) {
      expect(await loadCachedTranscript(`t-${i}`)).toBeNull();
    }
    expect(await loadCachedTranscript("t-5")).not.toBeNull();
    expect(await loadCachedTranscript("t-44")).not.toBeNull();

    // Reading t-5 touched its LRU timestamp; saving one more thread should now evict t-6, NOT t-5.
    await saveCachedTranscript("t-45", [makeMessage("m-45", "newest")]);
    expect(await loadCachedTranscript("t-5")).not.toBeNull();
    expect(await loadCachedTranscript("t-6")).toBeNull();
    expect(await loadCachedTranscript("t-45")).not.toBeNull();
  });

  it("isolates bots and transcripts by Hub origin (`getBaseUrl()`)", async () => {
    configure("http://hub-a.local:9090/", null);
    expect(resolveLocalCacheScope()).toBe("http://hub-a.local:9090");
    await saveCachedBots([makeBot("a1", "Hub A Bot")]);
    await saveCachedTranscript("shared-tid", [makeMessage("1", "from Hub A")]);

    configure("https://HUB-B.example.com/", null);
    expect(resolveLocalCacheScope()).toBe("https://hub-b.example.com");
    expect(await loadCachedBots()).toBeNull();
    expect(await loadCachedTranscript("shared-tid")).toBeNull();

    await saveCachedBots([makeBot("b1", "Hub B Bot")]);
    await saveCachedTranscript("shared-tid", [makeMessage("1", "from Hub B")]);

    // Switch back to Hub A — Hub A's data is untouched
    configure("http://hub-a.local:9090", null);
    expect((await loadCachedBots())?.map((b) => b.id)).toEqual(["a1"]);
    expect((await loadCachedTranscript("shared-tid"))?.messages[0].text).toBe("from Hub A");

    // Scoped clear removes only Hub A, leaving Hub B intact
    await clearLocalFirstCache({ baseUrl: "http://hub-a.local:9090" });
    expect(await loadCachedBots()).toBeNull();
    expect(await loadCachedTranscript("shared-tid")).toBeNull();

    configure("https://hub-b.example.com", null);
    expect((await loadCachedBots())?.map((b) => b.id)).toEqual(["b1"]);
    expect((await loadCachedTranscript("shared-tid"))?.messages[0].text).toBe("from Hub B");
  });

  it("swallows IndexedDB errors (private mode / quota / SecurityError) without breaking callers", async () => {
    (globalThis as { indexedDB?: IDBFactory }).indexedDB = {
      open: () => {
        throw new DOMException("Access denied", "SecurityError");
      },
    } as unknown as IDBFactory;

    await expect(saveCachedBots([makeBot("safe-1")])).resolves.toBeUndefined();
    expect((await loadCachedBots())?.map((b) => b.id)).toEqual(["safe-1"]);

    await expect(
      saveCachedTranscript("safe-t", [makeMessage("m1", "ok")]),
    ).resolves.toBeUndefined();
    expect((await loadCachedTranscript("safe-t"))?.messages[0].text).toBe("ok");

    await expect(deleteCachedTranscript("safe-t")).resolves.toBeUndefined();
    expect(await loadCachedTranscript("safe-t")).toBeNull();
  });

  it("persists and enforces 40-thread LRU eviction through IndexedDB when available", async () => {
    const mock = createMockIndexedDB();
    (globalThis as { indexedDB?: IDBFactory }).indexedDB = mock.factory;
    expect(isIndexedDbAvailable()).toBe(true);

    await saveCachedBots([makeBot("idb-1", "IDB Bot")]);
    for (let i = 0; i < 42; i += 1) {
      await saveCachedTranscript(`idb-t-${i}`, [makeMessage(`m-${i}`, `msg ${i}`)], {
        now: 50_000 + i,
      });
    }

    const idbTranscriptStore = mock.stores.get("transcripts");
    expect(idbTranscriptStore).toBeDefined();
    expect(idbTranscriptStore!.size).toBe(LOCAL_CACHE_MAX_THREADS);
    expect(await loadCachedTranscript("idb-t-0")).toBeNull();
    expect(await loadCachedTranscript("idb-t-1")).toBeNull();
    expect((await loadCachedTranscript("idb-t-41"))?.messages[0].text).toBe("msg 41");
    expect((await loadCachedBots())?.map((b) => b.id)).toEqual(["idb-1"]);
  });
});

describe("mergeTranscriptDelta", () => {
  it("appends new messages in order", () => {
    const existing = [makeMessage("1:0", "hi", "user", 100)];
    const incoming = [
      makeMessage("2:0", "working...", "tool", 101),
      makeMessage("3:0", "done!", "agent", 102),
    ];
    const merged = mergeTranscriptDelta(existing, incoming, false);
    expect(merged.map((m) => m.id)).toEqual(["1:0", "2:0", "3:0"]);
    expect(merged[2].text).toBe("done!");
  });

  it("deduplicates identical messages (preserving reference) and updates changed messages in place by id", () => {
    const existing = [
      makeMessage("1:0", "hi", "user", 100),
      makeMessage("2:0", "hel", "agent", 101),
      makeMessage("3:0", "run", "tool", 102),
    ];

    // Identical re-delivery returns the same array reference (no unnecessary re-render)
    const noop = mergeTranscriptDelta(existing, [makeMessage("2:0", "hel", "agent", 101)], false);
    expect(noop).toBe(existing);

    // Streaming update to existing id updates in place without changing order or duplicating
    const updated = mergeTranscriptDelta(
      existing,
      [
        makeMessage("2:0", "hello world!", "agent", 101),
        makeMessage("4:0", "follow-up", "agent", 103),
      ],
      false,
    );
    expect(updated.map((m) => m.id)).toEqual(["1:0", "2:0", "3:0", "4:0"]);
    expect(updated[1].text).toBe("hello world!");
    expect(updated[3].text).toBe("follow-up");
  });

  it("replaces the entire transcript cleanly when reset is true", () => {
    const existing = [
      makeMessage("100:0", "old turn 1", "user", 100),
      makeMessage("200:0", "old reply 1", "agent", 101),
    ];
    const incoming = [makeMessage("1:0", "fresh session", "user", 200)];
    const replaced = mergeTranscriptDelta(existing, incoming, true);
    expect(replaced).toEqual(incoming);

    // Empty reset clears transcript
    expect(mergeTranscriptDelta(existing, [], true)).toEqual([]);
  });

  it("prunes optimistic user placeholder when confirmed by an incoming user delta", () => {
    const existing = [
      makeMessage("1:0", "earlier", "agent", 100),
      makeMessage("optimistic-send-101", "ship it", "user", 101),
    ];
    const incoming = [makeMessage("2:0", "ship it", "user", 102)];
    const merged = mergeTranscriptDelta(existing, incoming, false);
    expect(merged).toEqual([
      makeMessage("1:0", "earlier", "agent", 100),
      makeMessage("2:0", "ship it", "user", 102),
    ]);
  });
});

describe("agent_transcript_delta WS pub/sub & smart polling backoff", () => {
  it("dispatches direct and enveloped agent_transcript_delta frames to subscribers", () => {
    const received: AgentTranscriptDeltaEvent[] = [];
    const unsubscribe = subscribeAgentTranscriptDelta((ev) => received.push(ev));

    try {
      expect(dispatchAgentTranscriptDeltaFrame({ type: "ping" })).toBe(false);

      const handledDirect = dispatchAgentTranscriptDeltaFrame({
        type: "agent_transcript_delta",
        machine_id: "mac-1",
        terminal_id: "term-1",
        messages: [makeMessage("1:0", "hello", "agent", 500)],
        reset: false,
        usage: { model: "claude-opus-5-5", contextPercent: 42 },
      });
      expect(handledDirect).toBe(true);

      const handledEnveloped = dispatchAgentTranscriptDeltaFrame({
        seq: 99,
        event: {
          type: "agent_transcript_delta",
          machine_id: "mac-1",
          terminal_id: "term-2",
          messages: [makeMessage("0:0", "reset msg", "user", 600)],
          reset: true,
        },
      });
      expect(handledEnveloped).toBe(true);

      expect(received).toHaveLength(2);
      expect(received[0]).toMatchObject({
        type: "agent_transcript_delta",
        machine_id: "mac-1",
        terminal_id: "term-1",
        reset: false,
        usage: { model: "claude-opus-5-5", contextPercent: 42 },
      });
      expect(received[1]).toMatchObject({
        type: "agent_transcript_delta",
        terminal_id: "term-2",
        reset: true,
      });
    } finally {
      unsubscribe();
    }
  });

  it("skips 6s background tail polling while live deltas are fresh (< 30s) or tab is hidden", () => {
    const now = 1_700_000_050_000;
    const lastDeltaAtByThread = {
      "fresh-thread": now - 5_000,
      "stale-thread": now - LIVE_DELTA_SUPPRESS_POLL_MS - 1,
    };

    expect(
      shouldSkipBackgroundTailPoll({
        threadId: "fresh-thread",
        lastDeltaAtByThread,
        nowMs: now,
        isDocumentHidden: false,
      }),
    ).toBe(true);

    expect(
      shouldSkipBackgroundTailPoll({
        threadId: "stale-thread",
        lastDeltaAtByThread,
        nowMs: now,
        isDocumentHidden: false,
      }),
    ).toBe(false);

    expect(
      shouldSkipBackgroundTailPoll({
        threadId: "legacy-daemon-thread",
        lastDeltaAtByThread,
        nowMs: now,
        isDocumentHidden: false,
      }),
    ).toBe(false);

    expect(
      shouldSkipBackgroundTailPoll({
        threadId: "legacy-daemon-thread",
        lastDeltaAtByThread,
        nowMs: now,
        isDocumentHidden: true,
      }),
    ).toBe(true);

    expect(
      shouldSkipBackgroundTailPoll({
        threadId: "dead-terminal",
        lastDeltaAtByThread,
        nowMs: now,
        isDocumentHidden: false,
        terminalLive: false,
      }),
    ).toBe(true);

    expect(
      shouldSkipBackgroundTailPoll({
        threadId: "vanished-terminal",
        lastDeltaAtByThread,
        nowMs: now,
        isDocumentHidden: false,
        missingThreads: new Set(["vanished-terminal"]),
      }),
    ).toBe(true);
  });

  it("backs off botsStore polling interval to 45s and hydrates bots from localFirstCache before network", async () => {
    expect(BOTS_POLL_MS).toBe(45_000);
    configure("http://127.0.0.1:9090", null);
    await clearLocalFirstCache();
    await saveCachedBots([makeBot("cached-bot-1", "Cached Alpha")]);
    await hydrateBotsFromCache();
    expect(getTerminalBotsSnapshot().map((b) => b.id)).toEqual(["cached-bot-1"]);
    await clearLocalFirstCache();
    configure("", null);
  });
});
