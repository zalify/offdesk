import type { LocalAgentTaskRecord } from "@offdesk/shared";
import type { BotGroupSummary } from "@/lib/botGroupsApi";
import { collectDormantPtyTerminalIds } from "@/lib/botRuntimeMode";
import { hubPrefsStorage } from "@/lib/hubPrefs";
import type { PrecisionAgentMember } from "@/components/PrecisionDesktopShell.web";

/** Kept in the Hub's settings (lib/hubPrefs.ts), so every phone shows the same ones. */
export const MOBILE_RECENT_STORAGE_KEY = "odk.mobile.recent.v1";
export const MAX_MOBILE_RECENT_ITEMS = 8;

/** Minimum downward finger travel (px) before capturing pull-down gesture. */
export const PULL_DOWN_ACTIVATION_PX = 12;
/** Rubber-banded offset (px) at which releasing triggers the pull-down tray. */
export const PULL_DOWN_TRIGGER_PX = 64;
/** Maximum visual pull-down offset (px). */
export const PULL_DOWN_MAX_PX = 112;

export interface PullDownProgress {
  offset: number;
  armed: boolean;
}

/** Pure rubber-band resistance calculation for vertical pull-down distance. */
export function computePullDownOffset(rawDeltaY: number): PullDownProgress {
  if (!Number.isFinite(rawDeltaY) || rawDeltaY <= PULL_DOWN_ACTIVATION_PX) {
    return { offset: 0, armed: false };
  }
  const effective = rawDeltaY - PULL_DOWN_ACTIVATION_PX;
  // Smooth diminishing curve approaching PULL_DOWN_MAX_PX
  const damped =
    (PULL_DOWN_MAX_PX * effective) / (effective + PULL_DOWN_MAX_PX * 0.9);
  const offset = Math.min(PULL_DOWN_MAX_PX, Math.round(damped));
  return {
    offset,
    armed: offset >= PULL_DOWN_TRIGGER_PX,
  };
}

export interface StoredRecentEntry {
  kind: "agent" | "thread";
  id: string;
  at: number;
}

type RecentStorage = Pick<Storage, "getItem" | "setItem">;

export function readStoredRecentEntries(
  storage: RecentStorage = hubPrefsStorage,
): StoredRecentEntry[] {
  try {
    const raw = storage.getItem(MOBILE_RECENT_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const out: StoredRecentEntry[] = [];
    for (const item of parsed) {
      if (
        item &&
        (item.kind === "agent" || item.kind === "thread") &&
        typeof item.id === "string" &&
        item.id.trim()
      ) {
        out.push({
          kind: item.kind,
          id: item.id,
          at: typeof item.at === "number" ? item.at : 0,
        });
      }
    }
    return out.slice(0, MAX_MOBILE_RECENT_ITEMS);
  } catch {
    return [];
  }
}

export function recordRecentMobileEntry(
  entry: { kind: "agent" | "thread"; id: string },
  nowMs = Date.now(),
  storage: RecentStorage = hubPrefsStorage,
): StoredRecentEntry[] {
  const id = entry.id.trim();
  if (!id) return readStoredRecentEntries(storage);
  const prev = readStoredRecentEntries(storage).filter(
    (e) => !(e.kind === entry.kind && e.id === id),
  );
  const next: StoredRecentEntry[] = [
    { kind: entry.kind, id, at: nowMs },
    ...prev,
  ].slice(0, MAX_MOBILE_RECENT_ITEMS);
  storage.setItem(MOBILE_RECENT_STORAGE_KEY, JSON.stringify(next));
  return next;
}

export type ResolvedRecentItem =
  | {
      key: string;
      kind: "agent";
      agent: PrecisionAgentMember;
      unread: boolean;
    }
  | {
      key: string;
      kind: "thread";
      thread: LocalAgentTaskRecord;
      unread: boolean;
    };

/**
 * Resolve up to `max` recently used Agents/threads for the pull-down grid:
 * 1. Explicit locally-recorded recent taps first (deduplicated against Agent primary thread).
 * 2. Backfilled by most recently active Agents & threads so first pull-down is never empty.
 */
export function resolveRecentMobileItems({
  stored,
  agents,
  threads,
  max = MAX_MOBILE_RECENT_ITEMS,
}: {
  stored: readonly StoredRecentEntry[];
  agents: readonly PrecisionAgentMember[];
  threads: readonly LocalAgentTaskRecord[];
  max?: number;
}): ResolvedRecentItem[] {
  const agentById = new Map(agents.map((a) => [a.id, a] as const));
  const agentByThreadId = new Map<string, PrecisionAgentMember>();
  const dormantPtyIds = collectDormantPtyTerminalIds(agents);
  for (const agent of agents) {
    if (agent.structuredSessionId) {
      agentByThreadId.set(agent.structuredSessionId, agent);
    }
    if (agent.terminalId) agentByThreadId.set(agent.terminalId, agent);
    for (const sid of agent.sessionIds ?? []) {
      if (sid && !agentByThreadId.has(sid)) agentByThreadId.set(sid, agent);
    }
  }
  const threadById = new Map(threads.map((t) => [t.id, t] as const));

  const out: ResolvedRecentItem[] = [];
  const seenAgentIds = new Set<string>();
  const seenThreadIds = new Set<string>();

  const pushAgent = (agent: PrecisionAgentMember) => {
    if (out.length >= max || seenAgentIds.has(agent.id)) return;
    seenAgentIds.add(agent.id);
    if (agent.structuredSessionId) seenThreadIds.add(agent.structuredSessionId);
    if (agent.terminalId) seenThreadIds.add(agent.terminalId);
    out.push({
      key: `agent:${agent.id}`,
      kind: "agent",
      agent,
      unread: Boolean(agent.unread),
    });
  };

  const pushThread = (thread: LocalAgentTaskRecord) => {
    if (out.length >= max || seenThreadIds.has(thread.id)) return;
    if (dormantPtyIds.has(thread.id)) {
      const owner = agentByThreadId.get(thread.id);
      if (owner) pushAgent(owner);
      return;
    }
    const owner = agentByThreadId.get(thread.id);
    if (owner) {
      pushAgent(owner);
      return;
    }
    seenThreadIds.add(thread.id);
    out.push({
      key: `thread:${thread.id}`,
      kind: "thread",
      thread,
      unread: false,
    });
  };

  for (const entry of stored) {
    if (out.length >= max) break;
    if (entry.kind === "agent") {
      const a = agentById.get(entry.id);
      if (a) pushAgent(a);
    } else {
      const t = threadById.get(entry.id);
      if (t) pushThread(t);
    }
  }

  // Backfill with recently updated threads (promoting owned threads to their Agent)
  const sortedThreads = [...threads].sort(
    (a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0),
  );
  for (const t of sortedThreads) {
    if (out.length >= max) break;
    pushThread(t);
  }

  // Backfill remaining slots with remaining Agents
  for (const a of agents) {
    if (out.length >= max) break;
    pushAgent(a);
  }

  return out;
}

export interface PullDownSearchResults {
  agents: PrecisionAgentMember[];
  threads: LocalAgentTaskRecord[];
  groups: BotGroupSummary[];
}

export function filterPullDownResults({
  query,
  agents,
  threads,
  botGroups,
}: {
  query: string;
  agents: readonly PrecisionAgentMember[];
  threads: readonly LocalAgentTaskRecord[];
  botGroups: readonly BotGroupSummary[];
}): PullDownSearchResults {
  const q = query.trim().toLowerCase();
  if (!q) {
    return { agents: [], threads: [], groups: [] };
  }
  const matchedAgents = agents
    .filter((a) => {
      const hay = `${a.name} ${a.handle ?? ""} ${a.role ?? ""}`.toLowerCase();
      return hay.includes(q);
    })
    .slice(0, 8);

  const ownedThreadIds = collectDormantPtyTerminalIds(agents);
  for (const a of agents) {
    if (a.structuredSessionId) ownedThreadIds.add(a.structuredSessionId);
  }
  for (const a of matchedAgents) {
    if (a.terminalId) ownedThreadIds.add(a.terminalId);
    if (a.structuredSessionId) ownedThreadIds.add(a.structuredSessionId);
  }

  const matchedThreads = threads
    .filter((t) => {
      if (ownedThreadIds.has(t.id)) return false;
      const hay = `${t.title ?? ""} ${t.ref ?? ""} ${t.cwd ?? ""}`.toLowerCase();
      return hay.includes(q);
    })
    .slice(0, 8);

  const matchedGroups = botGroups
    .filter((g) => g.name.toLowerCase().includes(q))
    .slice(0, 5);

  return {
    agents: matchedAgents,
    threads: matchedThreads,
    groups: matchedGroups,
  };
}
