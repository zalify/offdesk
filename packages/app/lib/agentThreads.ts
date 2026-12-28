import type { LocalAgentTaskRecord } from "@offdesk/shared";
import type { PrecisionAgentMember } from "@/components/PrecisionDesktopShell.web";
import { dormantPtyTerminalIdForBot, resolveBotActiveThreadId } from "@/lib/botRuntimeMode";

/** Which conversations are an agent's, which of them is its main one, and who comes first in a list. */

export const PIXEL_OFFICE_ALL_SPACE_ID = "__all__";
export const PIXEL_OFFICE_UNASSIGNED_SPACE_ID = "__unassigned__";

export interface PixelOfficeAgentCounts {
  working: number;
  waiting: number;
  idle: number;
  offline: number;
  total: number;
}

export function filterAgentsBySpace(
  agents: readonly PrecisionAgentMember[],
  spaceId: string,
): PrecisionAgentMember[] {
  if (!spaceId || spaceId === PIXEL_OFFICE_ALL_SPACE_ID) {
    return [...agents];
  }
  if (spaceId === PIXEL_OFFICE_UNASSIGNED_SPACE_ID) {
    return agents.filter((a) => !a.spaceId);
  }
  return agents.filter((a) => a.spaceId === spaceId);
}

export function computeOfficeAgentCounts(
  agents: readonly PrecisionAgentMember[],
): PixelOfficeAgentCounts {
  let working = 0;
  let waiting = 0;
  let idle = 0;
  let offline = 0;
  for (const agent of agents) {
    if (agent.status === "working") working += 1;
    else if (agent.status === "waiting") waiting += 1;
    else if (agent.status === "offline") offline += 1;
    else idle += 1;
  }
  return { working, waiting, idle, offline, total: agents.length };
}

function agentStatusPriority(status: PrecisionAgentMember["status"]): number {
  switch (status) {
    case "waiting":
      return 3;
    case "working":
      return 2;
    case "idle":
      return 1;
    case "offline":
    default:
      return 0;
  }
}

export function collectAgentThreads(
  agent: PrecisionAgentMember,
  threads: readonly LocalAgentTaskRecord[],
): LocalAgentTaskRecord[] {
  const dormantPtyId = dormantPtyTerminalIdForBot(agent);
  const primaryId = resolveBotActiveThreadId(agent);
  const ids = new Set<string>();
  if (primaryId) ids.add(primaryId);
  if (agent.structuredSessionId) ids.add(agent.structuredSessionId);
  if (agent.terminalId && agent.terminalId !== dormantPtyId) {
    ids.add(agent.terminalId);
  }
  for (const id of agent.sessionIds ?? []) {
    if (id && id !== dormantPtyId) ids.add(id);
  }
  const rank = (rec: LocalAgentTaskRecord): number => {
    const live = agent.sessionStatuses?.[rec.id];
    if (live === "waiting" || rec.status === "in-review") return 2;
    if (live === "working") return 1;
    return 0;
  };
  return threads
    .filter((t) => ids.has(t.id))
    .sort((a, b) => {
      // Keep the Bot's primary session anchored first so temporary handoff/question
      // sessions never push the main conversation out of view.
      const aPrimary = a.id === primaryId;
      const bPrimary = b.id === primaryId;
      if (aPrimary !== bPrimary) return aPrimary ? -1 : 1;
      const ra = rank(a);
      const rb = rank(b);
      if (ra !== rb) return rb - ra;
      return b.updatedAt - a.updatedAt;
    });
}

/**
 * Resolve the primary conversation to open when clicking a Bot's top row:
 * prefers the bound `structuredSessionId` when running in structured mode,
 * otherwise its canonical primary terminal (`agent.terminalId`) so
 * temporary handoff/question threads never hijack the main row click.
 */
export function resolveAgentPrimaryThread(
  agent: PrecisionAgentMember,
  threads: readonly LocalAgentTaskRecord[],
): LocalAgentTaskRecord | null {
  const primaryId = resolveBotActiveThreadId(agent);
  if (primaryId) {
    const primary = threads.find((t) => t.id === primaryId);
    if (primary) return primary;
  }
  return collectAgentThreads(agent, threads)[0] ?? null;
}

/**
 * Sort AI employees so agents needing user decisions float first, followed by
 * actively working agents, idle agents, and offline agents — tie-broken by most
 * recent thread activity.
 */
export function sortAgentsByPriority(
  agents: readonly PrecisionAgentMember[],
  threads: readonly LocalAgentTaskRecord[] = [],
): PrecisionAgentMember[] {
  const latestByAgent = new Map<string, number>();
  for (const agent of agents) {
    const matched = collectAgentThreads(agent, threads);
    latestByAgent.set(
      agent.id,
      matched.reduce((max, t) => Math.max(max, t.updatedAt), 0),
    );
  }
  return [...agents].sort((a, b) => {
    const pa = agentStatusPriority(a.status);
    const pb = agentStatusPriority(b.status);
    if (pa !== pb) return pb - pa;
    const ta = latestByAgent.get(a.id) ?? 0;
    const tb = latestByAgent.get(b.id) ?? 0;
    if (ta !== tb) return tb - ta;
    return a.name.localeCompare(b.name);
  });
}
