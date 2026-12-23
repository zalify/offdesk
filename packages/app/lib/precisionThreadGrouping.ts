import type { LocalAgentTaskRecord } from "@offdesk/shared";
import { activityAge } from "./sessionList";

export const SIDEBAR_THREAD_VIEW_STORAGE_KEY = "offdesk:sidebar-thread-view";
export type SidebarThreadViewMode = "recent" | "project";

export const SIDEBAR_THREAD_SORT_STORAGE_KEY = "offdesk:sidebar-thread-sort";
export type SidebarThreadSortMode = "recent" | "ref";

export function parseRefSequence(ref: string): number {
  const match = ref.match(/(\d+)$/);
  return match ? Number(match[1]) : 0;
}

export interface ThreadWorktreeBucket {
  key: string;
  name: string | null;
  cwd: string;
  threads: LocalAgentTaskRecord[];
}

export interface ThreadProjectGroup {
  key: string;
  name: string;
  cwd: string;
  worktrees: ThreadWorktreeBucket[];
  totalCount: number;
}

function parseProjectAndWorktree(rawCwd?: string | null): {
  projectKey: string;
  projectName: string;
  projectCwd: string;
  worktreeName: string | null;
  worktreeCwd: string;
} {
  const trimmed = (rawCwd ?? "").trim();
  if (!trimmed || trimmed === "~") {
    return {
      projectKey: "~",
      projectName: "~",
      projectCwd: "~",
      worktreeName: null,
      worktreeCwd: "~",
    };
  }
  const normalized =
    trimmed.length > 1 ? trimmed.replace(/[\\/]+$/, "") : trimmed;

  // Match nested worktree paths: <project>/.worktrees/<branch> or <project>/worktrees/<branch>
  const worktreeMatch = normalized.match(
    /^(.+?)[\\/](?:\.worktrees|worktrees)[\\/](.+)$/,
  );
  if (worktreeMatch) {
    const projectCwd = worktreeMatch[1] || "~";
    const worktreeName = worktreeMatch[2] || "worktree";
    const parts = projectCwd.split(/[\\/]/).filter(Boolean);
    const projectName = parts[parts.length - 1] ?? projectCwd;
    return {
      projectKey: projectCwd,
      projectName,
      projectCwd,
      worktreeName,
      worktreeCwd: normalized,
    };
  }

  const parts = normalized.split(/[\\/]/).filter(Boolean);
  const projectName = parts[parts.length - 1] ?? normalized;
  return {
    projectKey: normalized,
    projectName,
    projectCwd: normalized,
    worktreeName: null,
    worktreeCwd: normalized,
  };
}

/**
 * Group threads into collapsible `Project -> Worktree -> Session` buckets while
 * preserving the input recency order of projects, worktrees, and threads.
 */
export function groupThreadsByProject(
  threads: readonly LocalAgentTaskRecord[],
): ThreadProjectGroup[] {
  const projectMap = new Map<string, ThreadProjectGroup>();
  const groups: ThreadProjectGroup[] = [];

  for (const record of threads) {
    const parsed = parseProjectAndWorktree(record.cwd);
    let group = projectMap.get(parsed.projectKey);
    if (!group) {
      group = {
        key: parsed.projectKey,
        name: parsed.projectName,
        cwd: parsed.projectCwd,
        worktrees: [],
        totalCount: 0,
      };
      projectMap.set(parsed.projectKey, group);
      groups.push(group);
    }

    const wtKey = parsed.worktreeName
      ? `${parsed.projectKey}::${parsed.worktreeName}`
      : `${parsed.projectKey}::__main__`;
    let bucket = group.worktrees.find((w) => w.key === wtKey);
    if (!bucket) {
      bucket = {
        key: wtKey,
        name: parsed.worktreeName,
        cwd: parsed.worktreeCwd,
        threads: [],
      };
      group.worktrees.push(bucket);
    }
    bucket.threads.push(record);
    group.totalCount += 1;
  }

  return groups;
}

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

export function sortThreadsByMode(
  records: readonly LocalAgentTaskRecord[],
  mode: SidebarThreadSortMode = "recent",
): LocalAgentTaskRecord[] {
  return [...records].sort((a, b) => {
    if (mode === "ref") {
      const refDiff = parseRefSequence(b.ref) - parseRefSequence(a.ref);
      if (refDiff !== 0) return refDiff;
      if (a.updatedAt !== b.updatedAt) return b.updatedAt - a.updatedAt;
      return b.ref.localeCompare(a.ref);
    }
    if (a.updatedAt !== b.updatedAt) return b.updatedAt - a.updatedAt;
    const refDiff = parseRefSequence(b.ref) - parseRefSequence(a.ref);
    if (refDiff !== 0) return refDiff;
    return b.ref.localeCompare(a.ref);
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
