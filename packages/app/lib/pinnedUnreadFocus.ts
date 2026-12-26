import type { LocalAgentTaskRecord } from "@offdesk/shared";
import { resolveBotActiveThreadId } from "@/lib/botRuntimeMode";
import type { ThreadLiveActivity } from "@/lib/threadLiveActivity";
import type { PrecisionAgentMember } from "@/components/PrecisionDesktopShell.web";
import { cleanConversationTitle } from "@/components/PrecisionAgentIcon.web";

export type PinnedEntryDotTone = "wa" | "run" | "err" | "idle";

export interface ResolvedPinnedThreadEntry {
  thread: LocalAgentTaskRecord;
  ownerAgent: PrecisionAgentMember | null;
  label: string;
  unread: boolean;
  waiting: boolean;
  working: boolean;
  error: boolean;
  dotTone: PinnedEntryDotTone;
}

export interface AttentionSummary {
  total: number;
  pinnedWaiting: number;
  pinnedUnread: number;
  otherWaiting: number;
  otherUnread: number;
}

export function buildAgentByTerminalMap(
  agents: readonly PrecisionAgentMember[],
): Map<string, PrecisionAgentMember> {
  const map = new Map<string, PrecisionAgentMember>();
  for (const agent of agents) {
    if (agent.structuredSessionId) map.set(agent.structuredSessionId, agent);
    if (agent.terminalId) map.set(agent.terminalId, agent);
    for (const sid of agent.sessionIds ?? []) {
      if (sid) map.set(sid, agent);
    }
  }
  return map;
}

export function isAgentPinned(
  agent: Pick<
    PrecisionAgentMember,
    "terminalId" | "sessionIds" | "runtimeMode" | "structuredSessionId"
  >,
  pinnedSet: ReadonlySet<string>,
): boolean {
  if (agent.structuredSessionId && pinnedSet.has(agent.structuredSessionId)) {
    return true;
  }
  if (agent.terminalId && pinnedSet.has(agent.terminalId)) return true;
  if (agent.sessionIds?.some((sid) => pinnedSet.has(sid))) return true;
  return false;
}

export function resolvePinnedThreadEntries(params: {
  pinnedThreadIds: readonly string[];
  threads: readonly LocalAgentTaskRecord[];
  agents: readonly PrecisionAgentMember[];
  threadLiveActivityById?: ReadonlyMap<string, ThreadLiveActivity>;
}): ResolvedPinnedThreadEntry[] {
  const { pinnedThreadIds, threads, agents, threadLiveActivityById } = params;
  if (pinnedThreadIds.length === 0) return [];
  const threadById = new Map<string, LocalAgentTaskRecord>();
  for (const t of threads) threadById.set(t.id, t);
  const agentByTid = buildAgentByTerminalMap(agents);

  const out: ResolvedPinnedThreadEntry[] = [];
  const seen = new Set<string>();
  for (const id of pinnedThreadIds) {
    if (!id || seen.has(id)) continue;
    const thread = threadById.get(id);
    if (!thread) continue;
    seen.add(id);
    const ownerAgent = agentByTid.get(id) ?? null;
    const live = threadLiveActivityById?.get(id);
    const waiting =
      live?.state === "waiting" ||
      ownerAgent?.status === "waiting" ||
      (ownerAgent?.waitingCount ?? 0) > 0;
    const working =
      !waiting && (live?.state === "working" || ownerAgent?.status === "working");
    const error = !waiting && !working && live?.state === "error";
    const unread = Boolean(ownerAgent?.unread);
    const dotTone: PinnedEntryDotTone = waiting
      ? "wa"
      : working
        ? "run"
        : error
          ? "err"
          : "idle";
    const clean = cleanConversationTitle(thread.title) || thread.ref;
    const label =
      ownerAgent &&
      clean &&
      clean.trim().toLowerCase() !== ownerAgent.name.trim().toLowerCase() &&
      !clean.startsWith(ownerAgent.name)
        ? `${ownerAgent.name} · ${clean}`
        : ownerAgent?.name || clean;
    out.push({
      thread,
      ownerAgent,
      label,
      unread,
      waiting,
      working,
      error,
      dotTone,
    });
  }
  return out;
}

/**
 * Filter & prioritize agents for the "Focus (Pinned + Unread/Waiting)" view:
 * keeps pinned main-line agents plus any agent with unread replies or waiting
 * on user input, sorted with pinned main lines first (in pin order).
 */
export function filterAgentsForFocusMode(params: {
  agents: readonly PrecisionAgentMember[];
  pinnedThreadIds: readonly string[];
}): PrecisionAgentMember[] {
  const { agents, pinnedThreadIds } = params;
  const pinnedSet = new Set(pinnedThreadIds);
  const pinOrder = new Map<string, number>();
  pinnedThreadIds.forEach((id, idx) => pinOrder.set(id, idx));

  const pinnedIndexFor = (agent: PrecisionAgentMember): number => {
    let best = Number.POSITIVE_INFINITY;
    if (agent.structuredSessionId && pinOrder.has(agent.structuredSessionId)) {
      best = Math.min(best, pinOrder.get(agent.structuredSessionId)!);
    }
    if (agent.terminalId && pinOrder.has(agent.terminalId)) {
      best = Math.min(best, pinOrder.get(agent.terminalId)!);
    }
    for (const sid of agent.sessionIds ?? []) {
      if (pinOrder.has(sid)) {
        best = Math.min(best, pinOrder.get(sid)!);
      }
    }
    return best;
  };

  const kept = agents.filter(
    (a) =>
      isAgentPinned(a, pinnedSet) ||
      Boolean(a.unread) ||
      a.status === "waiting" ||
      (a.waitingCount ?? 0) > 0,
  );

  return kept.sort((a, b) => {
    const aPin = pinnedIndexFor(a);
    const bPin = pinnedIndexFor(b);
    if (aPin !== bPin) return aPin - bPin;
    const aWait = a.status === "waiting" || (a.waitingCount ?? 0) > 0 ? 1 : 0;
    const bWait = b.status === "waiting" || (b.waitingCount ?? 0) > 0 ? 1 : 0;
    if (aWait !== bWait) return bWait - aWait;
    const aUnread = a.unread ? 1 : 0;
    const bUnread = b.unread ? 1 : 0;
    if (aUnread !== bUnread) return bUnread - aUnread;
    return 0;
  });
}

export function summarizeAttentionTargets(params: {
  pinnedEntries: readonly ResolvedPinnedThreadEntry[];
  agents: readonly PrecisionAgentMember[];
  threads: readonly LocalAgentTaskRecord[];
  threadLiveActivityById?: ReadonlyMap<string, ThreadLiveActivity>;
}): AttentionSummary {
  const { pinnedEntries, agents, threads, threadLiveActivityById } = params;
  const pinnedIds = new Set(pinnedEntries.map((e) => e.thread.id));
  let pinnedWaiting = 0;
  let pinnedUnread = 0;
  for (const e of pinnedEntries) {
    if (e.waiting) pinnedWaiting += 1;
    else if (e.unread) pinnedUnread += 1;
  }

  const countedIds = new Set<string>(pinnedIds);
  let otherWaiting = 0;
  let otherUnread = 0;
  for (const a of agents) {
    const tid = resolveBotActiveThreadId(a) || a.id;
    if (
      countedIds.has(tid) ||
      (a.structuredSessionId && pinnedIds.has(a.structuredSessionId)) ||
      a.sessionIds?.some((sid) => pinnedIds.has(sid))
    ) {
      continue;
    }
    const isWait = a.status === "waiting" || (a.waitingCount ?? 0) > 0;
    if (isWait) {
      otherWaiting += 1;
      countedIds.add(tid);
    } else if (a.unread) {
      otherUnread += 1;
      countedIds.add(tid);
    }
  }
  for (const t of threads) {
    if (countedIds.has(t.id)) continue;
    if (threadLiveActivityById?.get(t.id)?.state === "waiting") {
      otherWaiting += 1;
      countedIds.add(t.id);
    }
  }

  return {
    total: pinnedWaiting + pinnedUnread + otherWaiting + otherUnread,
    pinnedWaiting,
    pinnedUnread,
    otherWaiting,
    otherUnread,
  };
}

/**
 * Partition an expanded mobile Bot's sessions so the first screen isn't swallowed
 * by 8+ old multi-day sub-sessions: always keeps primary, active, and pinned
 * sessions plus the most recent ones up to `maxVisible` (default 3).
 */
export function partitionCompactAgentThreads(params: {
  threads: readonly LocalAgentTaskRecord[];
  primaryTerminalId?: string | null;
  activeThreadId?: string | null;
  pinnedThreadIds?: readonly string[];
  maxVisible?: number;
}): {
  visibleThreads: LocalAgentTaskRecord[];
  hiddenThreads: LocalAgentTaskRecord[];
} {
  const {
    threads,
    primaryTerminalId = null,
    activeThreadId = null,
    pinnedThreadIds = [],
    maxVisible = 3,
  } = params;
  if (threads.length <= maxVisible) {
    return { visibleThreads: [...threads], hiddenThreads: [] };
  }
  const pinnedSet = new Set(pinnedThreadIds);
  const mustKeep = new Set<string>();
  if (primaryTerminalId) mustKeep.add(primaryTerminalId);
  if (activeThreadId) mustKeep.add(activeThreadId);
  for (const t of threads) {
    if (pinnedSet.has(t.id)) mustKeep.add(t.id);
  }

  const visibleIds = new Set<string>();
  // Keep required ones first, then fill up to maxVisible in existing order
  for (let i = 0; i < threads.length; i += 1) {
    const t = threads[i];
    if (i === 0 || mustKeep.has(t.id)) {
      visibleIds.add(t.id);
    }
  }
  for (const t of threads) {
    if (visibleIds.size >= maxVisible) break;
    visibleIds.add(t.id);
  }

  const visibleThreads: LocalAgentTaskRecord[] = [];
  const hiddenThreads: LocalAgentTaskRecord[] = [];
  for (const t of threads) {
    if (visibleIds.has(t.id)) visibleThreads.push(t);
    else hiddenThreads.push(t);
  }
  return { visibleThreads, hiddenThreads };
}
