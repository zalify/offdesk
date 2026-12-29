// 消息's two parts: the agents themselves, as pictures over the list, and the chats under
// them. An agent's own chat is its picture; what it is doing for a task, or was asked on the
// side, is a row.
import type { ImInboxRow } from "./imInboxModel";

/** The order the person gave their agents (Hub setting): agent ids, JSON. */
export const IM_INBOX_AGENT_ORDER_KEY = "odk:im-inbox-agent-order:v1";
/** In the folded-sections map: whether every agent shows, or the first row of them. */
export const IM_INBOX_AGENTS_SECTION = "__agents__";
/** In the folded-sections map: the side chats nothing has happened in for a while. */
export const IM_INBOX_OLDER_SECTION = "__older__";
/** A side chat without a task is put away after this long without anything new. */
export const OLDER_CHAT_AFTER_MS = 7 * 24 * 60 * 60 * 1000;

export function parseAgentOrder(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}

/** Agents in the person's order; ones they never placed follow, as they came. */
export function orderInboxAgents<T extends { id: string }>(
  agents: readonly T[],
  order: readonly string[],
): T[] {
  const at = new Map(order.map((id, index) => [id, index]));
  return agents
    .map((agent, index) => ({ agent, index, rank: at.get(agent.id) ?? order.length }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map((entry) => entry.agent);
}

/**
 * The order to save after some agents were moved: `moved` (the ones that show, as they now
 * stand) first, then every other agent in the order it had.
 */
export function agentOrderAfterMove(
  current: readonly string[],
  moved: readonly string[],
): string[] {
  const placed = new Set(moved);
  return [...moved, ...current.filter((id) => !placed.has(id))];
}

/** A chat with an agent that is about no task: asked on the side. */
export function isSideChat(row: ImInboxRow): boolean {
  return row.kind === "thread" && !row.primary && Boolean(row.agent) && !row.taskRef;
}

/**
 * Side chats nothing has happened in for a week are put away under the list. One that is
 * open, unread, at work or waiting for the person stays (and comes back by itself).
 */
export function splitOlderChats(
  rows: readonly ImInboxRow[],
  options: { nowMs: number; isActive?: (row: ImInboxRow) => boolean },
): { recent: ImInboxRow[]; older: ImInboxRow[] } {
  const recent: ImInboxRow[] = [];
  const older: ImInboxRow[] = [];
  for (const row of rows) {
    const quiet =
      isSideChat(row) &&
      !row.pinned &&
      !row.unread &&
      row.unreadCount === 0 &&
      !row.needsApproval &&
      !row.working &&
      row.statusTone !== "waking" &&
      row.lastActivityMs > 0 &&
      options.nowMs - row.lastActivityMs > OLDER_CHAT_AFTER_MS &&
      !options.isActive?.(row);
    (quiet ? older : recent).push(row);
  }
  return { recent, older };
}

/** "OFF-229" as the two lines of a task's tile; a number without a list stays one line. */
export function splitTaskRef(ref: string): { list: string; number: string } | null {
  const match = /^([A-Za-z][A-Za-z0-9]*)-(\d+)$/.exec(ref.trim());
  return match ? { list: match[1].toUpperCase(), number: match[2] } : null;
}
