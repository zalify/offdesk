import type { LocalAgentTaskRecord } from "@offdesk/shared";
import { activityAge } from "./sessionList";

const THREAD_STATUS_SORT_WEIGHT: Record<LocalAgentTaskRecord["status"], number> =
  {
    "in-progress": 0,
    "in-review": 1,
    "not-started": 2,
    done: 3,
    canceled: 4,
  };

export function sortActiveThreads(
  records: readonly LocalAgentTaskRecord[],
): LocalAgentTaskRecord[] {
  return [...records].sort((a, b) => {
    const statusDiff =
      THREAD_STATUS_SORT_WEIGHT[a.status] - THREAD_STATUS_SORT_WEIGHT[b.status];
    if (statusDiff !== 0) return statusDiff;
    if (a.updatedAt !== b.updatedAt) return b.updatedAt - a.updatedAt;
    return a.ref.localeCompare(b.ref);
  });
}

export function resolveActiveThread(
  threads: readonly LocalAgentTaskRecord[],
  activeThreadId: string | null,
): LocalAgentTaskRecord | null {
  if (threads.length === 0) return null;
  if (activeThreadId) {
    const matched = threads.find(
      (rec) => rec.id === activeThreadId || rec.ref === activeThreadId,
    );
    if (matched) return matched;
  }
  return threads[0] ?? null;
}

/**
 * Stable active-thread resolution that refuses to ping-pong to `threads[0]` when
 * an explicitly selected `activeThreadId` is momentarily absent from `threads`
 * (e.g. during a Hub reconnect, wake, or optimistic `+ New` sync frame).
 *
 * Resolution priority:
 * 1. Exact match in `threads` by `id` or `ref`.
 * 2. If `activeThreadId` is non-null and matches `lastResolvedThread`, hold
 *    `lastResolvedThread` rather than hijacking the view to another session.
 * 3. If `scopeThreads` is provided (Agent-scoped view), fall back only within
 *    `scopeThreads` (never to another Agent's thread).
 * 4. Otherwise fall back to `threads[0] ?? null`.
 */
export function resolveStableActiveThread(params: {
  threads: readonly LocalAgentTaskRecord[];
  activeThreadId: string | null | undefined;
  lastResolvedThread?: LocalAgentTaskRecord | null;
  scopeThreads?: readonly LocalAgentTaskRecord[] | null;
}): LocalAgentTaskRecord | null {
  const { threads, activeThreadId, lastResolvedThread, scopeThreads } = params;
  if (activeThreadId) {
    const exact = threads.find(
      (rec) => rec.id === activeThreadId || rec.ref === activeThreadId,
    );
    if (exact) return exact;
    if (
      lastResolvedThread &&
      (lastResolvedThread.id === activeThreadId ||
        lastResolvedThread.ref === activeThreadId)
    ) {
      return lastResolvedThread;
    }
  }
  if (scopeThreads !== undefined && scopeThreads !== null) {
    return scopeThreads[0] ?? null;
  }
  return threads[0] ?? null;
}

/**
 * Compact relative age label for a conversation row ("刚刚"/"now", "5m", "3h", "2d").
 * Matches the legacy terminal sidebar's `activityAge` bucketing.
 */
export function formatThreadActivityAge(
  updatedAt: number | null | undefined,
  nowMs: number,
  isZh: boolean,
): string | null {
  if (typeof updatedAt !== "number" || !Number.isFinite(updatedAt) || updatedAt <= 0) {
    return null;
  }
  const age = activityAge(updatedAt, nowMs);
  if (!age) return null;
  if (age === "now") return isZh ? "刚刚" : "now";
  return age;
}

/**
 * The Agent a conversation belongs to. A conversation shows an Agent only when it is that
 * Agent's own terminal or session; the last selected Agent is used only when there is no
 * conversation at all, so a plain conversation never borrows another Agent's name.
 */
export function resolveThreadAgent<A extends { id: string }>(
  activeThread: { id: string } | null,
  agentByTerminalId: ReadonlyMap<string, A>,
  agents: readonly A[],
  selectedAgentId: string | null,
): A | null {
  if (activeThread) return agentByTerminalId.get(activeThread.id) ?? null;
  if (selectedAgentId) return agents.find((a) => a.id === selectedAgentId) ?? null;
  return null;
}
