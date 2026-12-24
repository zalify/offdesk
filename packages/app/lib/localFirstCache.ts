// Zero-dependency, failure-safe local-first cache backed by IndexedDB with an
// automatic in-memory fallback (for Vitest, SSR, private browsing, or restricted
// WebViews). All entries are scoped by Hub base URL (`getBaseUrl()`) so switching
// Hubs never leaks cached Bots or transcripts across origins.

import { getBaseUrl } from "./api";
import type { TerminalBot } from "./terminalBotsApi";
import type { TerminalTranscriptMessage } from "./terminalTranscriptApi";

export type AgentMessage = TerminalTranscriptMessage;

// v2: conversations kept by v1 can have a hole in them
export const LOCAL_CACHE_DB_NAME = "offdesk-local-first-v2";
const OLD_CACHE_DB_NAME = "offdesk-local-first-v1";
export const LOCAL_CACHE_DB_VERSION = 1;
export const LOCAL_CACHE_MAX_THREADS = 40;
export const LOCAL_CACHE_MAX_MESSAGES_PER_THREAD = 60;

const BOTS_STORE = "bots";
const TRANSCRIPTS_STORE = "transcripts";
const TRANSCRIPTS_SCOPE_INDEX = "by_scope";

export interface CachedBotsSnapshot {
  bots: TerminalBot[];
  updatedAt: number;
}

export interface CachedTranscriptTail {
  messages: AgentMessage[];
  updatedAt: number;
}

export interface LocalFirstCacheOptions {
  /** Override Hub base URL scope (defaults to `getBaseUrl()`). */
  baseUrl?: string;
  /** Optional explicit timestamp in ms (defaults to monotonic `Date.now()`). */
  now?: number;
}

interface StoredBotsRecord {
  scope: string;
  bots: TerminalBot[];
  updatedAt: number;
}

interface StoredTranscriptRecord {
  key: string;
  scope: string;
  threadId: string;
  messages: AgentMessage[];
  updatedAt: number;
}

// In-memory mirror & automatic fallback when IndexedDB is unavailable or fails.
const memoryBotsByScope = new Map<string, CachedBotsSnapshot>();
const memoryTranscriptsByScope = new Map<string, Map<string, CachedTranscriptTail>>();

let monotonicClock = 0;
function nextTimestamp(explicit?: number): number {
  if (typeof explicit === "number" && Number.isFinite(explicit)) {
    if (explicit > monotonicClock) monotonicClock = explicit;
    return explicit;
  }
  const now = Date.now();
  monotonicClock = now > monotonicClock ? now : monotonicClock + 1;
  return monotonicClock;
}

export function resolveLocalCacheScope(baseUrlOverride?: string): string {
  const raw = (baseUrlOverride !== undefined ? baseUrlOverride : getBaseUrl()) || "";
  const trimmed = raw.trim().replace(/\/+$/, "").toLowerCase();
  if (trimmed) return trimmed;
  if (typeof window !== "undefined" && window.location?.origin) {
    return window.location.origin.replace(/\/+$/, "").toLowerCase();
  }
  return "__default__";
}

function makeTranscriptKey(scope: string, threadId: string): string {
  return `${scope}::${threadId}`;
}

function getIdbFactory(): IDBFactory | null {
  try {
    if (typeof globalThis === "undefined") return null;
    const factory = (globalThis as { indexedDB?: IDBFactory | null }).indexedDB;
    if (!factory || typeof factory.open !== "function") return null;
    return factory;
  } catch {
    return null;
  }
}

let cachedIdbFactory: IDBFactory | null = null;
let dbPromise: Promise<IDBDatabase | null> | null = null;

function resetDbHandle(): void {
  cachedIdbFactory = null;
  dbPromise = null;
}

function openCacheDb(): Promise<IDBDatabase | null> {
  const factory = getIdbFactory();
  if (!factory) {
    resetDbHandle();
    return Promise.resolve(null);
  }
  if (dbPromise && cachedIdbFactory === factory) {
    return dbPromise;
  }
  cachedIdbFactory = factory;
  dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const req = factory.open(LOCAL_CACHE_DB_NAME, LOCAL_CACHE_DB_VERSION);
      req.onupgradeneeded = () => {
        try {
          const db = req.result;
          if (!db.objectStoreNames.contains(BOTS_STORE)) {
            db.createObjectStore(BOTS_STORE, { keyPath: "scope" });
          }
          if (!db.objectStoreNames.contains(TRANSCRIPTS_STORE)) {
            const store = db.createObjectStore(TRANSCRIPTS_STORE, {
              keyPath: "key",
            });
            store.createIndex(TRANSCRIPTS_SCOPE_INDEX, "scope", {
              unique: false,
            });
          }
        } catch {
          // Swallow upgrade errors; fallback handles storage.
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        try {
          factory.deleteDatabase?.(OLD_CACHE_DB_NAME);
        } catch {
          // Only leftover space
        }
        db.onversionchange = () => {
          try {
            db.close();
          } catch {
            // ignore
          }
          if (cachedIdbFactory === factory) {
            dbPromise = null;
          }
        };
        resolve(db);
      };
      req.onerror = () => {
        if (cachedIdbFactory === factory) {
          dbPromise = null;
        }
        resolve(null);
      };
      req.onblocked = () => {
        resolve(null);
      };
    } catch {
      if (cachedIdbFactory === factory) {
        dbPromise = null;
      }
      resolve(null);
    }
  });
  return dbPromise;
}

function forEachScopeRecordsInTx(
  store: IDBObjectStore,
  scope: string,
  onRecords: (records: StoredTranscriptRecord[]) => void,
): void {
  try {
    const index = store.index(TRANSCRIPTS_SCOPE_INDEX);
    if (typeof index.getAll === "function") {
      const req = index.getAll(scope);
      req.onsuccess = () => {
        const items = Array.isArray(req.result)
          ? (req.result as StoredTranscriptRecord[])
          : [];
        onRecords(items);
      };
      req.onerror = () => onRecords([]);
      return;
    }
    const items: StoredTranscriptRecord[] = [];
    const cursorReq = index.openCursor(
      typeof IDBKeyRange !== "undefined" ? IDBKeyRange.only(scope) : scope,
    );
    cursorReq.onsuccess = () => {
      const cursor = cursorReq.result;
      if (!cursor) {
        onRecords(items);
        return;
      }
      items.push(cursor.value as StoredTranscriptRecord);
      cursor.continue();
    };
    cursorReq.onerror = () => onRecords(items);
  } catch {
    onRecords([]);
  }
}

function getMemoryTranscriptMap(scope: string): Map<string, CachedTranscriptTail> {
  let map = memoryTranscriptsByScope.get(scope);
  if (!map) {
    map = new Map<string, CachedTranscriptTail>();
    memoryTranscriptsByScope.set(scope, map);
  }
  return map;
}

function pruneMemoryTranscripts(map: Map<string, CachedTranscriptTail>): void {
  if (map.size <= LOCAL_CACHE_MAX_THREADS) return;
  const entries = Array.from(map.entries()).sort(
    (a, b) => a[1].updatedAt - b[1].updatedAt,
  );
  const overflow = entries.length - LOCAL_CACHE_MAX_THREADS;
  for (let i = 0; i < overflow; i += 1) {
    map.delete(entries[i][0]);
  }
}

function sanitizeTranscriptMessages(
  messages: readonly AgentMessage[],
): AgentMessage[] {
  return messages
    .filter((m) => m && typeof m.id === "string" && !m.id.startsWith("optimistic-"))
    .slice(-LOCAL_CACHE_MAX_MESSAGES_PER_THREAD);
}

/** Whether IndexedDB is currently available in this runtime. */
export function isIndexedDbAvailable(): boolean {
  return getIdbFactory() !== null;
}

/** Synchronous peek at the in-memory Bots cache for 0ms reads within a session. */
export function peekCachedBots(opts?: LocalFirstCacheOptions): TerminalBot[] | null {
  const scope = resolveLocalCacheScope(opts?.baseUrl);
  const hit = memoryBotsByScope.get(scope);
  return hit ? hit.bots : null;
}

/** Persist the latest Bots snapshot for the active Hub scope. */
export async function saveCachedBots(
  bots: readonly TerminalBot[],
  opts?: LocalFirstCacheOptions,
): Promise<void> {
  const scope = resolveLocalCacheScope(opts?.baseUrl);
  const updatedAt = nextTimestamp(opts?.now);
  const snapshot: CachedBotsSnapshot = {
    bots: bots.slice(),
    updatedAt,
  };
  memoryBotsByScope.set(scope, snapshot);

  const db = await openCacheDb();
  if (!db) return;
  try {
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(BOTS_STORE, "readwrite");
        const store = tx.objectStore(BOTS_STORE);
        const record: StoredBotsRecord = {
          scope,
          bots: snapshot.bots,
          updatedAt,
        };
        store.put(record);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      } catch {
        resolve();
      }
    });
  } catch {
    // Swallow quota / private-mode errors
  }
}

/** Load the cached Bots snapshot for the active Hub scope (IDB -> memory fallback). */
export async function loadCachedBots(
  opts?: LocalFirstCacheOptions,
): Promise<TerminalBot[] | null> {
  const scope = resolveLocalCacheScope(opts?.baseUrl);
  const mem = memoryBotsByScope.get(scope);

  const db = await openCacheDb();
  if (!db) {
    return mem ? mem.bots.slice() : null;
  }

  try {
    const record = await new Promise<StoredBotsRecord | null>((resolve) => {
      try {
        const tx = db.transaction(BOTS_STORE, "readonly");
        const store = tx.objectStore(BOTS_STORE);
        const req = store.get(scope);
        req.onsuccess = () => resolve((req.result as StoredBotsRecord | undefined) ?? null);
        req.onerror = () => resolve(null);
        tx.onerror = () => resolve(null);
        tx.onabort = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
    if (record && Array.isArray(record.bots)) {
      if (!mem || record.updatedAt >= mem.updatedAt) {
        memoryBotsByScope.set(scope, {
          bots: record.bots,
          updatedAt: record.updatedAt,
        });
        return record.bots.slice();
      }
    }
  } catch {
    // Swallow storage errors and return memory mirror
  }

  return mem ? mem.bots.slice() : null;
}

/** Synchronous peek at a cached transcript tail from memory (0ms). */
export function peekCachedTranscript(
  threadId: string,
  opts?: LocalFirstCacheOptions,
): CachedTranscriptTail | null {
  if (!threadId) return null;
  const scope = resolveLocalCacheScope(opts?.baseUrl);
  const map = memoryTranscriptsByScope.get(scope);
  const hit = map?.get(threadId);
  if (!hit) return null;
  return {
    messages: hit.messages.slice(),
    updatedAt: hit.updatedAt,
  };
}

/**
 * Persist a thread's transcript tail (bounded to last 60 messages per thread,
 * LRU-capped at 40 threads per Hub scope).
 */
export async function saveCachedTranscript(
  threadId: string,
  messages: readonly AgentMessage[],
  opts?: LocalFirstCacheOptions,
): Promise<void> {
  if (!threadId) return;
  const bounded = sanitizeTranscriptMessages(messages);
  if (bounded.length === 0) return;

  const scope = resolveLocalCacheScope(opts?.baseUrl);
  const updatedAt = nextTimestamp(opts?.now);
  const entry: CachedTranscriptTail = {
    messages: bounded,
    updatedAt,
  };

  const memMap = getMemoryTranscriptMap(scope);
  memMap.delete(threadId);
  memMap.set(threadId, entry);
  pruneMemoryTranscripts(memMap);

  const db = await openCacheDb();
  if (!db) return;

  try {
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(TRANSCRIPTS_STORE, "readwrite");
        const store = tx.objectStore(TRANSCRIPTS_STORE);
        const record: StoredTranscriptRecord = {
          key: makeTranscriptKey(scope, threadId),
          scope,
          threadId,
          messages: bounded,
          updatedAt,
        };
        store.put(record);

        forEachScopeRecordsInTx(store, scope, (all) => {
          if (all.length > LOCAL_CACHE_MAX_THREADS) {
            all.sort((a, b) => a.updatedAt - b.updatedAt);
            const overflow = all.length - LOCAL_CACHE_MAX_THREADS;
            for (let i = 0; i < overflow; i += 1) {
              try {
                store.delete(all[i].key);
              } catch {
                // ignore
              }
            }
          }
        });

        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      } catch {
        resolve();
      }
    });
  } catch {
    // Swallow quota / private-mode errors
  }
}

/**
 * Load a thread's cached transcript tail for the active Hub scope.
 * Touches LRU recency on hit so actively visited threads stay hot.
 */
export async function loadCachedTranscript(
  threadId: string,
  opts?: LocalFirstCacheOptions,
): Promise<CachedTranscriptTail | null> {
  if (!threadId) return null;
  const scope = resolveLocalCacheScope(opts?.baseUrl);
  const memMap = memoryTranscriptsByScope.get(scope);
  const memHit = memMap?.get(threadId) ?? null;

  const db = await openCacheDb();
  let result: CachedTranscriptTail | null = memHit
    ? { messages: memHit.messages.slice(), updatedAt: memHit.updatedAt }
    : null;

  if (db) {
    try {
      const record = await new Promise<StoredTranscriptRecord | null>((resolve) => {
        try {
          const tx = db.transaction(TRANSCRIPTS_STORE, "readonly");
          const store = tx.objectStore(TRANSCRIPTS_STORE);
          const req = store.get(makeTranscriptKey(scope, threadId));
          req.onsuccess = () =>
            resolve((req.result as StoredTranscriptRecord | undefined) ?? null);
          req.onerror = () => resolve(null);
          tx.onerror = () => resolve(null);
          tx.onabort = () => resolve(null);
        } catch {
          resolve(null);
        }
      });
      if (record && Array.isArray(record.messages) && record.messages.length > 0) {
        if (!result || record.updatedAt >= result.updatedAt) {
          result = {
            messages: record.messages.slice(-LOCAL_CACHE_MAX_MESSAGES_PER_THREAD),
            updatedAt: record.updatedAt,
          };
        }
      }
    } catch {
      // Fall back to memory hit
    }
  }

  if (!result) return null;

  // Touch LRU recency in memory (and best-effort in IDB) on read.
  const touchedAt = nextTimestamp(opts?.now);
  const refreshed: CachedTranscriptTail = {
    messages: result.messages.slice(),
    updatedAt: touchedAt,
  };
  const targetMap = getMemoryTranscriptMap(scope);
  targetMap.delete(threadId);
  targetMap.set(threadId, refreshed);
  pruneMemoryTranscripts(targetMap);

  if (db) {
    try {
      const tx = db.transaction(TRANSCRIPTS_STORE, "readwrite");
      const store = tx.objectStore(TRANSCRIPTS_STORE);
      const touchedRecord: StoredTranscriptRecord = {
        key: makeTranscriptKey(scope, threadId),
        scope,
        threadId,
        messages: refreshed.messages,
        updatedAt: touchedAt,
      };
      store.put(touchedRecord);
    } catch {
      // Best-effort LRU touch
    }
  }

  return result;
}

/** Load all cached transcript tails for the active Hub scope (used on cold start). */
export async function loadAllCachedTranscripts(
  opts?: LocalFirstCacheOptions,
): Promise<Record<string, CachedTranscriptTail>> {
  const scope = resolveLocalCacheScope(opts?.baseUrl);
  const out: Record<string, CachedTranscriptTail> = {};

  const memMap = memoryTranscriptsByScope.get(scope);
  if (memMap) {
    for (const [tid, entry] of memMap.entries()) {
      out[tid] = { messages: entry.messages.slice(), updatedAt: entry.updatedAt };
    }
  }

  const db = await openCacheDb();
  if (!db) return out;

  try {
    const records = await new Promise<StoredTranscriptRecord[]>((resolve) => {
      try {
        const tx = db.transaction(TRANSCRIPTS_STORE, "readonly");
        const store = tx.objectStore(TRANSCRIPTS_STORE);
        forEachScopeRecordsInTx(store, scope, resolve);
        tx.onerror = () => resolve([]);
        tx.onabort = () => resolve([]);
      } catch {
        resolve([]);
      }
    });
    const targetMap = getMemoryTranscriptMap(scope);
    for (const rec of records) {
      if (!rec?.threadId || !Array.isArray(rec.messages) || rec.messages.length === 0) {
        continue;
      }
      const existing = out[rec.threadId];
      if (!existing || rec.updatedAt >= existing.updatedAt) {
        const tail: CachedTranscriptTail = {
          messages: rec.messages.slice(-LOCAL_CACHE_MAX_MESSAGES_PER_THREAD),
          updatedAt: rec.updatedAt,
        };
        out[rec.threadId] = tail;
        targetMap.set(rec.threadId, tail);
      }
    }
    pruneMemoryTranscripts(targetMap);
  } catch {
    // Return whatever memory had
  }

  return out;
}

/** Delete a single thread's cached transcript tail from the active Hub scope. */
export async function deleteCachedTranscript(
  threadId: string,
  opts?: LocalFirstCacheOptions,
): Promise<void> {
  if (!threadId) return;
  const scope = resolveLocalCacheScope(opts?.baseUrl);
  memoryTranscriptsByScope.get(scope)?.delete(threadId);

  const db = await openCacheDb();
  if (!db) return;
  try {
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(TRANSCRIPTS_STORE, "readwrite");
        const store = tx.objectStore(TRANSCRIPTS_STORE);
        store.delete(makeTranscriptKey(scope, threadId));
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      } catch {
        resolve();
      }
    });
  } catch {
    // ignore
  }
}

/**
 * Clear cached bots & transcripts.
 * - When `opts.baseUrl` is specified, clears only that Hub origin's entries.
 * - When omitted, clears ALL cached entries across all scopes.
 */
export async function clearLocalFirstCache(opts?: {
  baseUrl?: string;
}): Promise<void> {
  const scoped = opts?.baseUrl !== undefined;
  const scope = scoped ? resolveLocalCacheScope(opts.baseUrl) : null;

  if (scope !== null) {
    memoryBotsByScope.delete(scope);
    memoryTranscriptsByScope.delete(scope);
  } else {
    memoryBotsByScope.clear();
    memoryTranscriptsByScope.clear();
  }

  const db = await openCacheDb();
  if (!db) return;

  try {
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction([BOTS_STORE, TRANSCRIPTS_STORE], "readwrite");
        const botsStore = tx.objectStore(BOTS_STORE);
        const transcriptsStore = tx.objectStore(TRANSCRIPTS_STORE);
        if (scope !== null) {
          botsStore.delete(scope);
          forEachScopeRecordsInTx(transcriptsStore, scope, (all) => {
            for (const rec of all) {
              try {
                transcriptsStore.delete(rec.key);
              } catch {
                // ignore
              }
            }
          });
        } else {
          botsStore.clear();
          transcriptsStore.clear();
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      } catch {
        resolve();
      }
    });
  } catch {
    // Swallow storage errors
  }
}
