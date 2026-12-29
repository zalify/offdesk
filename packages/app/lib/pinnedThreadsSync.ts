import { reorderVisiblePinnedIds } from "./pinnedOrder";

export const PINNED_THREADS_SETTING = "pinned.threads";
export const MAX_PINNED_THREADS = 12;

export type PinnedThreadsOp =
  | { kind: "pin"; id: string }
  | { kind: "unpin"; ids: readonly string[] }
  | { kind: "reorder"; visibleIds: readonly string[] };

export function normalizePinnedThreadIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
    if (out.length >= MAX_PINNED_THREADS) break;
  }
  return out;
}

export function parsePinnedThreadsSetting(raw: string | null | undefined): string[] {
  if (!raw?.trim()) return [];
  try {
    return normalizePinnedThreadIds(JSON.parse(raw));
  } catch {
    return [];
  }
}

export function applyPinnedThreadsOp(
  base: readonly string[],
  op: PinnedThreadsOp,
): string[] {
  const current = normalizePinnedThreadIds(base);
  switch (op.kind) {
    case "pin": {
      const id = op.id.trim();
      if (!id) return current;
      if (current.includes(id)) return current;
      return [...current, id].slice(-MAX_PINNED_THREADS);
    }
    case "unpin": {
      const removeSet = new Set<string>();
      for (const rawId of op.ids) {
        const trimmed = rawId?.trim();
        if (trimmed) removeSet.add(trimmed);
      }
      if (removeSet.size === 0) return current;
      const next = current.filter((item) => !removeSet.has(item));
      return next.length === current.length ? current : next;
    }
    case "reorder":
      return reorderVisiblePinnedIds(current, op.visibleIds);
  }
}

export function applyPinnedThreadsOps(
  base: readonly string[],
  ops: readonly PinnedThreadsOp[],
): string[] {
  let acc = normalizePinnedThreadIds(base);
  for (const op of ops) {
    acc = applyPinnedThreadsOp(acc, op);
  }
  return acc;
}

export interface PinnedThreadsSyncControllerDeps {
  getSettings: () => Promise<{ settings?: Record<string, string> } | null | undefined>;
  updateSettings: (
    patch: Record<string, string>,
  ) => Promise<{ settings?: Record<string, string> } | null | undefined>;
  onApply: (ids: string[]) => void;
  getInitialLocalIds?: () => readonly string[];
  now?: () => number;
  minRefreshIntervalMs?: number;
}

export interface PinnedThreadsSyncController {
  /** Queue a local pin/unpin/reorder mutation and flush serially on top of latest Hub state. */
  enqueueOp: (op: PinnedThreadsOp) => void;
  /** Apply an authoritative Hub snapshot (e.g. from `/ws/events` `settings_updated`). */
  applyRemoteSetting: (raw: string | null | undefined) => void;
  /** Fetch latest `pinned.threads` from Hub and reconcile without clobbering pending local ops. */
  refreshFromHub: (opts?: { force?: boolean; seedLegacyIfUnset?: boolean }) => Promise<void>;
  /** Stop accepting further writes/updates after unmount or Hub disconnect. */
  dispose: () => void;
}

/**
 * Coordinates cross-device `pinned.threads` synchronization:
 * 1. Serializes all writes so rapid pin/unpin/reorder clicks never race out of order.
 * 2. Fetches latest Hub state before every write and replays only the local intent ops
 *    (`pin`, `unpin`, `reorder`), so a stale device never wipes out pins added on another device.
 * 3. Layers in-flight + pending local ops on top of incoming remote snapshots (`settings_updated`
 *    WS events or `GET /api/settings`), preventing optimistic clicks from flickering back.
 */
export function createPinnedThreadsSyncController(
  deps: PinnedThreadsSyncControllerDeps,
): PinnedThreadsSyncController {
  const now = deps.now ?? (() => Date.now());
  const minRefreshIntervalMs = deps.minRefreshIntervalMs ?? 2_500;

  let disposed = false;
  let serverBase: string[] = [];
  let inFlightOps: PinnedThreadsOp[] = [];
  let pendingOps: PinnedThreadsOp[] = [];
  let flushing = false;
  let refreshing = false;
  let lastSyncedAtMs = 0;

  const publishEffective = () => {
    if (disposed) return;
    const effective = applyPinnedThreadsOps(serverBase, [
      ...inFlightOps,
      ...pendingOps,
    ]);
    deps.onApply(effective);
  };

  const flush = async (): Promise<void> => {
    if (disposed || flushing) return;
    flushing = true;
    try {
      while (!disposed && pendingOps.length > 0) {
        const batch = pendingOps;
        pendingOps = [];
        inFlightOps = batch;

        try {
          const latestRes = await deps.getSettings();
          if (disposed) return;
          const rawLatest = latestRes?.settings?.[PINNED_THREADS_SETTING];
          const base =
            rawLatest !== undefined
              ? parsePinnedThreadsSetting(rawLatest)
              : serverBase;

          const nextToWrite = applyPinnedThreadsOps(base, batch);
          const putRes = await deps.updateSettings({
            [PINNED_THREADS_SETTING]: JSON.stringify(nextToWrite),
          });
          if (disposed) return;

          const rawSaved = putRes?.settings?.[PINNED_THREADS_SETTING];
          serverBase =
            rawSaved !== undefined
              ? parsePinnedThreadsSetting(rawSaved)
              : nextToWrite;
          lastSyncedAtMs = now();
          inFlightOps = [];
          publishEffective();
        } catch {
          // Keep failed batch ahead of any newer ops so the next interaction
          // or reconnect retries in exact user order.
          pendingOps = [...batch, ...pendingOps];
          inFlightOps = [];
          return;
        }
      }
    } finally {
      flushing = false;
      if (!disposed && pendingOps.length > 0) {
        // An op arrived right as the loop was exiting; run one more pass.
        void flush();
      }
    }
  };

  const applyRemoteSetting = (raw: string | null | undefined): void => {
    if (disposed) return;
    serverBase = parsePinnedThreadsSetting(raw);
    lastSyncedAtMs = now();
    publishEffective();
  };

  const refreshFromHub = async (opts?: {
    force?: boolean;
    seedLegacyIfUnset?: boolean;
  }): Promise<void> => {
    if (disposed) return;
    const force = Boolean(opts?.force);
    if (!force && (flushing || refreshing || now() - lastSyncedAtMs < minRefreshIntervalMs)) {
      return;
    }
    refreshing = true;
    try {
      const res = await deps.getSettings();
      if (disposed) return;
      const raw = res?.settings?.[PINNED_THREADS_SETTING];
      if (raw !== undefined) {
        serverBase = parsePinnedThreadsSetting(raw);
        lastSyncedAtMs = now();
        publishEffective();
      } else if (
        opts?.seedLegacyIfUnset &&
        inFlightOps.length === 0 &&
        pendingOps.length === 0
      ) {
        const legacyLocal = normalizePinnedThreadIds(
          deps.getInitialLocalIds?.() ?? [],
        );
        if (legacyLocal.length > 0) {
          for (const id of legacyLocal) {
            pendingOps.push({ kind: "pin", id });
          }
        } else {
          serverBase = [];
          lastSyncedAtMs = now();
        }
      } else {
        lastSyncedAtMs = now();
      }
    } catch {
      // Offline / transient network error; leave local state intact.
    } finally {
      refreshing = false;
    }

    if (!disposed && pendingOps.length > 0) {
      void flush();
    }
  };

  const enqueueOp = (op: PinnedThreadsOp): void => {
    if (disposed) return;
    pendingOps.push(op);
    void flush();
  };

  const dispose = (): void => {
    disposed = true;
  };

  return {
    enqueueOp,
    applyRemoteSetting,
    refreshFromHub,
    dispose,
  };
}
