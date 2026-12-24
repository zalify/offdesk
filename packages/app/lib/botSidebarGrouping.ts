import type { PrecisionAgentMember } from "@/components/PrecisionDesktopShell.web";
import { getBotDueSeverity } from "./botDueStatus";

/** Hub-synced preference keys (registered in `lib/hubPrefs.ts`). */
export const BOT_GROUP_COLLAPSED_PREF_KEY = "offdesk:bot-group-collapsed";
export const BOT_GROUP_ORDER_PREF_KEY = "offdesk:bot-group-order";

/** Show the quick-filter input above the Bot list once the Space has more than this many Bots. */
export const BOT_QUICK_FILTER_THRESHOLD = 10;

export const UNGROUPED_BOT_GROUP_ID = "__ungrouped__";

export interface SidebarBotGroup<
  T extends Pick<
    PrecisionAgentMember,
    "group" | "unread" | "waitingCount" | "status" | "dueAt"
  > = PrecisionAgentMember,
> {
  /** Group name, or `UNGROUPED_BOT_GROUP_ID` for ungrouped Bots. */
  id: string;
  /** Display label for the group header. */
  label: string;
  isUngrouped: boolean;
  agents: T[];
  totalCount: number;
  /** Number of Bots in this group with unread messages. */
  unreadCount: number;
  /** Total pending waiting/decision count across Bots in this group. */
  waitingCount: number;
  /** Number of Bots currently waiting for user decision/input. */
  waitingAgentCount: number;
  /** Distinct Bots needing attention (`unread` or waiting for decision). */
  attentionCount: number;
  /** Number of Bots currently working. */
  workingCount: number;
  /** Number of Bots in this group whose `dueAt` is overdue (< 0 local days). */
  overdueCount: number;
  /** Number of Bots in this group whose `dueAt` is due within 0..=3 local days. */
  soonCount: number;
}

export function normalizeBotGroupName(
  raw: string | null | undefined,
): string | null {
  const trimmed = raw?.trim();
  return trimmed ? trimmed : null;
}

/**
 * Zero-regression guard: only enable grouped sidebar rendering when at least
 * one Bot in the current Space/scope actually has a non-empty `group`.
 */
export function hasAnyBotGroup(
  agents: readonly Pick<PrecisionAgentMember, "group">[],
): boolean {
  return agents.some((a) => normalizeBotGroupName(a.group) !== null);
}

/**
 * Filter Bots by name, @handle, role, or group name (case-insensitive substring match).
 */
export function filterAgentsByQuery<
  T extends Pick<
    PrecisionAgentMember,
    "name" | "handle" | "role" | "group" | "statusText" | "dueLabel"
  >,
>(agents: readonly T[], query: string): T[] {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return agents as T[];
  const withoutAt = normalized.startsWith("@")
    ? normalized.slice(1)
    : normalized;
  return agents.filter((agent) => {
    if (agent.name.toLowerCase().includes(normalized)) return true;
    if (
      agent.handle &&
      (agent.handle.toLowerCase().includes(normalized) ||
        (withoutAt.length > 0 && agent.handle.toLowerCase().includes(withoutAt)))
    ) {
      return true;
    }
    if (agent.role && agent.role.toLowerCase().includes(normalized)) return true;
    if (agent.group && agent.group.toLowerCase().includes(normalized)) return true;
    if (agent.statusText && agent.statusText.toLowerCase().includes(normalized)) return true;
    if (agent.dueLabel && agent.dueLabel.toLowerCase().includes(normalized)) return true;
    return false;
  });
}

/**
 * Ordered list of distinct non-empty Bot group names present in `agents`,
 * prioritizing any custom `groupOrder` configured for the Space, then preserving
 * first-seen order for newly added groups.
 */
export function collectDistinctBotGroups(
  agents: readonly Pick<PrecisionAgentMember, "group">[],
  groupOrder: readonly string[] = [],
): string[] {
  const present = new Set<string>();
  const firstSeen: string[] = [];
  for (const agent of agents) {
    const g = normalizeBotGroupName(agent.group);
    if (g && !present.has(g)) {
      present.add(g);
      firstSeen.push(g);
    }
  }
  const ordered: string[] = [];
  const emitted = new Set<string>();
  for (const raw of groupOrder) {
    const g = normalizeBotGroupName(raw);
    if (g && present.has(g) && !emitted.has(g)) {
      emitted.add(g);
      ordered.push(g);
    }
  }
  for (const g of firstSeen) {
    if (!emitted.has(g)) {
      emitted.add(g);
      ordered.push(g);
    }
  }
  return ordered;
}

/**
 * Partition `agents` into 1-level collapsible groups within the current Space.
 * Named groups appear first (ordered by `groupOrder`, then first-seen order),
 * followed by a trailing "未分组 / Ungrouped" section if any ungrouped Bots exist.
 */
export function groupAgentsForSidebar<
  T extends Pick<
    PrecisionAgentMember,
    "group" | "unread" | "waitingCount" | "status" | "dueAt"
  >,
>(
  agents: readonly T[],
  options: {
    groupOrder?: readonly string[];
    isZh?: boolean;
    now?: Date;
  } = {},
): SidebarBotGroup<T>[] {
  const { groupOrder = [], isZh = true, now = new Date() } = options;
  const byGroup = new Map<string, T[]>();
  const ungrouped: T[] = [];

  for (const agent of agents) {
    const g = normalizeBotGroupName(agent.group);
    if (g) {
      const bucket = byGroup.get(g);
      if (bucket) bucket.push(agent);
      else byGroup.set(g, [agent]);
    } else {
      ungrouped.push(agent);
    }
  }

  const orderedNames = collectDistinctBotGroups(agents, groupOrder);
  const buildGroup = (
    id: string,
    label: string,
    isUngrouped: boolean,
    members: T[],
  ): SidebarBotGroup<T> => {
    let unreadCount = 0;
    let waitingCount = 0;
    let waitingAgentCount = 0;
    let attentionCount = 0;
    let workingCount = 0;
    let overdueCount = 0;
    let soonCount = 0;

    for (const a of members) {
      const isUnread = Boolean(a.unread);
      const wait = a.waitingCount ?? 0;
      const isWaiting = wait > 0 || a.status === "waiting";
      if (isUnread) unreadCount += 1;
      if (wait > 0) waitingCount += wait;
      if (isWaiting) waitingAgentCount += 1;
      if (isUnread || isWaiting) attentionCount += 1;
      if (a.status === "working") workingCount += 1;
      const dueSeverity = getBotDueSeverity(a.dueAt, now);
      if (dueSeverity === "overdue") overdueCount += 1;
      else if (dueSeverity === "soon") soonCount += 1;
    }

    return {
      id,
      label,
      isUngrouped,
      agents: members,
      totalCount: members.length,
      unreadCount,
      waitingCount,
      waitingAgentCount,
      attentionCount,
      workingCount,
      overdueCount,
      soonCount,
    };
  };

  const result: SidebarBotGroup<T>[] = orderedNames.map((name) =>
    buildGroup(name, name, false, byGroup.get(name) ?? []),
  );
  if (ungrouped.length > 0) {
    result.push(
      buildGroup(
        UNGROUPED_BOT_GROUP_ID,
        isZh ? "未分组" : "Ungrouped",
        true,
        ungrouped,
      ),
    );
  }
  return result;
}

/**
 * Reorder a named group one slot up or down within the current visible named groups.
 */
export function moveBotGroupInOrder(
  namedGroups: readonly string[],
  groupName: string,
  direction: "up" | "down",
): string[] {
  const idx = namedGroups.indexOf(groupName);
  if (idx === -1) return [...namedGroups];
  const targetIdx = direction === "up" ? idx - 1 : idx + 1;
  if (targetIdx < 0 || targetIdx >= namedGroups.length) {
    return [...namedGroups];
  }
  const next = [...namedGroups];
  const [moved] = next.splice(idx, 1);
  next.splice(targetIdx, 0, moved);
  return next;
}

export type BotGroupCollapsedMap = Record<string, Record<string, boolean>>;

export function parseBotGroupCollapsedMap(
  raw: string | null | undefined,
): BotGroupCollapsedMap {
  if (!raw?.trim()) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {};
    }
    const out: BotGroupCollapsedMap = {};
    for (const [scope, value] of Object.entries(
      parsed as Record<string, unknown>,
    )) {
      if (!value || typeof value !== "object" || Array.isArray(value)) continue;
      const scopeMap: Record<string, boolean> = {};
      for (const [groupId, flag] of Object.entries(
        value as Record<string, unknown>,
      )) {
        if (typeof flag === "boolean") scopeMap[groupId] = flag;
      }
      out[scope] = scopeMap;
    }
    return out;
  } catch {
    return {};
  }
}

export function setBotGroupCollapsedInJson(
  raw: string | null | undefined,
  scopeKey: string,
  groupId: string,
  collapsed: boolean,
): string {
  const map = parseBotGroupCollapsedMap(raw);
  const scopeMap = { ...(map[scopeKey] ?? {}) };
  if (collapsed) {
    scopeMap[groupId] = true;
  } else {
    delete scopeMap[groupId];
  }
  if (Object.keys(scopeMap).length === 0) {
    delete map[scopeKey];
  } else {
    map[scopeKey] = scopeMap;
  }
  return JSON.stringify(map);
}

export type BotGroupOrderMap = Record<string, string[]>;

export function parseBotGroupOrderMap(
  raw: string | null | undefined,
): BotGroupOrderMap {
  if (!raw?.trim()) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {};
    }
    const out: BotGroupOrderMap = {};
    for (const [scope, value] of Object.entries(
      parsed as Record<string, unknown>,
    )) {
      if (!Array.isArray(value)) continue;
      const cleaned: string[] = [];
      const seen = new Set<string>();
      for (const item of value) {
        if (typeof item !== "string") continue;
        const g = normalizeBotGroupName(item);
        if (g && !seen.has(g)) {
          seen.add(g);
          cleaned.push(g);
        }
      }
      if (cleaned.length > 0) out[scope] = cleaned;
    }
    return out;
  } catch {
    return {};
  }
}

export function setBotGroupOrderInJson(
  raw: string | null | undefined,
  scopeKey: string,
  order: readonly string[],
): string {
  const map = parseBotGroupOrderMap(raw);
  const cleaned: string[] = [];
  const seen = new Set<string>();
  for (const item of order) {
    const g = normalizeBotGroupName(item);
    if (g && !seen.has(g)) {
      seen.add(g);
      cleaned.push(g);
    }
  }
  if (cleaned.length === 0) {
    delete map[scopeKey];
  } else {
    map[scopeKey] = cleaned;
  }
  return JSON.stringify(map);
}
