import type { LocalAgentTaskRecord } from "@offdesk/shared";
import type { BotGroupSummary } from "@/lib/botGroupsApi";
import { formatBotDueCountdown } from "@/lib/botDueStatus";
import { buildAgentByTerminalMap } from "@/lib/pinnedUnreadFocus";
import type { ThreadLiveActivity } from "@/lib/threadLiveActivity";
import {
  plainPreview,
  stripOwnerPrefix,
  systemLead,
  systemLineText,
} from "@/lib/assistantModel";
import { stripOffdeskSystemTitlePrefix } from "@/lib/threadTitleAndRecap";
import { ORG_OVERVIEW_SCOPE_ID } from "@/lib/unifiedSpaces";
import {
  cleanConversationTitle,
  isRawCliOrPathTitle,
} from "@/components/PrecisionAgentIcon.web";
import type { PrecisionAgentMember } from "@/components/PrecisionDesktopShell.web";

export type ImInboxFilter = "all" | "unread" | "approval" | "pinned";
export type ImInboxRowKind = "thread" | "group";
export type ImInboxStatusTone =
  | "approval"
  | "working"
  | "waking"
  | "idle"
  | "sleep"
  | "error";

export interface ImInboxRow {
  id: string; // thread.id for threads, `group:${group.id}` for groups
  kind: ImInboxRowKind;
  thread?: LocalAgentTaskRecord;
  agent?: PrecisionAgentMember | null;
  group?: BotGroupSummary;
  title: string;
  subtitle?: string; // e.g. agent name when distinct from title, or group member count
  preview: string; // clean 1-line preview text (never empty if fallback status available)
  statusTone: ImInboxStatusTone;
  statusLabel: string; // human-friendly IM copy (NEVER raw "hibernated"/"waking")
  pinned: boolean;
  unread: boolean;
  unreadCount: number;
  needsApproval: boolean;
  working: boolean;
  dueBadge?: { text: string; tone: "overdue" | "soon" | "normal" } | null;
  lastActivityMs: number;
  spaceId: string | null;
}

export interface ImInboxCounts {
  all: number;
  unread: number;
  approval: number;
  pinned: number;
  totalAttention: number;
}

const GENERIC_THREAD_TITLES = new Set([
  "claude",
  "claude code",
  "codex",
  "antigravity",
  "agy",
  "gemini",
  "zsh",
  "bash",
  "fish",
  "sh",
  "terminal",
  "offdesk",
  "~",
]);

function cleanSingleLine(raw?: string | null): string {
  if (!raw) return "";
  return raw
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
}

/**
 * Format a Bot's latest Hub chat message (`last_text` / `last_role`) into a clean
 * single-line IM preview: strips `[Offdesk]` system wrappers and markdown syntax,
 * collapses whitespace, and prefixes `你：` / `You: ` when the user spoke last.
 */
export function formatLastMessagePreview(
  lastText?: string | null,
  lastRole?: string | null,
  isZh = true,
): string {
  if (!lastText) return "";
  const trimmed = lastText.trim();
  if (!trimmed) return "";

  const isOwnerWrapper = stripOwnerPrefix(trimmed) !== null;
  const isSystemWrapper = !isOwnerWrapper && systemLineText(trimmed) !== null;

  if (isSystemWrapper) {
    const unwrapped = stripOffdeskSystemTitlePrefix(trimmed);
    if (!unwrapped) return "";
    const sys = systemLineText(unwrapped);
    const cleaned = plainPreview(sys ?? unwrapped);
    if (!cleaned) return "";
    return cleanSingleLine(sys !== null ? systemLead(cleaned) : cleaned);
  }

  const cleaned = plainPreview(trimmed);
  if (!cleaned) return "";
  const body = cleanSingleLine(cleaned);
  if (!body) return "";

  if (lastRole === "user" || isOwnerWrapper) {
    return isZh ? `你：${body}` : `You: ${body}`;
  }
  return body;
}

function normalizeSpaceId(raw?: string | null): string | null {
  const trimmed = raw?.trim();
  return trimmed ? trimmed : null;
}

function sameText(a?: string | null, b?: string | null): boolean {
  if (!a || !b) return false;
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

function computeDueBadge(
  agent: PrecisionAgentMember | null | undefined,
  isZh: boolean,
  now?: Date,
): ImInboxRow["dueBadge"] {
  if (!agent?.dueAt) return null;
  const countdown = formatBotDueCountdown(agent.dueAt, agent.dueLabel, isZh, now);
  if (!countdown) return null;
  return {
    text: countdown.pillText,
    tone: countdown.severity,
  };
}

function resolvePrimaryThreadIdForAgent(agent: PrecisionAgentMember): string {
  const tid = agent.terminalId?.trim();
  if (tid) return tid;
  const firstSession = agent.sessionIds?.find((sid) => Boolean(sid?.trim()));
  if (firstSession) return firstSession.trim();
  return agent.id;
}

/**
 * Translate raw runtime / sleep states into natural WeChat/Feishu Chinese/English IM copy.
 * Never exposes internal lifecycle strings like "hibernated" or "waking".
 */
export function humanizeImStatus(input: {
  sleepState?: string | null;
  working?: boolean;
  needsApproval?: boolean;
  error?: boolean;
  isZh: boolean;
}): { tone: ImInboxStatusTone; label: string } {
  const { working = false, needsApproval = false, error = false, isZh } = input;
  const sleep = (input.sleepState ?? "").trim().toLowerCase();

  if (needsApproval) {
    return {
      tone: "approval",
      label: isZh ? "等你拍板" : "Needs you",
    };
  }
  if (error || sleep === "wake_failed") {
    return {
      tone: "error",
      label: isZh ? "需要重试" : "Needs retry",
    };
  }
  if (sleep === "waking") {
    return {
      tone: "waking",
      label: isZh ? "正在启动…" : "Starting…",
    };
  }
  if (working) {
    return {
      tone: "working",
      label: isZh ? "思考中…" : "Thinking…",
    };
  }
  if (sleep === "hibernated" || sleep === "hibernating" || sleep === "offline") {
    return {
      tone: "sleep",
      label: isZh ? "空闲" : "Idle",
    };
  }
  return {
    tone: "idle",
    label: isZh ? "就绪" : "Ready",
  };
}

function compareRows(
  a: { row: ImInboxRow; pinIndex: number },
  b: { row: ImInboxRow; pinIndex: number },
): number {
  // 1. Pinned first, preserving exact index order from pinnedThreadIds
  if (a.pinIndex !== b.pinIndex) {
    return a.pinIndex - b.pinIndex;
  }
  // 2. Needs approval next
  const aApproval = a.row.needsApproval ? 1 : 0;
  const bApproval = b.row.needsApproval ? 1 : 0;
  if (aApproval !== bApproval) {
    return bApproval - aApproval;
  }
  // 3. Unread next
  const aUnread = a.row.unread ? 1 : 0;
  const bUnread = b.row.unread ? 1 : 0;
  if (aUnread !== bUnread) {
    return bUnread - aUnread;
  }
  // 4. Most recent activity descending
  if (a.row.lastActivityMs !== b.row.lastActivityMs) {
    return b.row.lastActivityMs - a.row.lastActivityMs;
  }
  // 5. Deterministic tie-break by id
  if (a.row.id < b.row.id) return -1;
  if (a.row.id > b.row.id) return 1;
  return 0;
}

export function buildImInboxRows(params: {
  threads: readonly LocalAgentTaskRecord[];
  agents: readonly PrecisionAgentMember[];
  botGroups?: readonly BotGroupSummary[];
  pinnedThreadIds: readonly string[];
  threadLiveActivityById?: ReadonlyMap<string, ThreadLiveActivity>;
  isZh: boolean;
  now?: Date;
}): ImInboxRow[] {
  const {
    threads,
    agents,
    botGroups = [],
    pinnedThreadIds,
    threadLiveActivityById,
    isZh,
    now,
  } = params;

  const pinOrder = new Map<string, number>();
  pinnedThreadIds.forEach((rawId, idx) => {
    const id = rawId?.trim();
    if (id && !pinOrder.has(id)) {
      pinOrder.set(id, idx);
    }
  });

  const agentByTid = buildAgentByTerminalMap(agents);
  const seenRowIds = new Set<string>();
  const entries: Array<{ row: ImInboxRow; pinIndex: number }> = [];

  // 1. Threads (Bot primary/sub-session threads + regular threads)
  for (const thread of threads) {
    const id = thread.id;
    if (!id || seenRowIds.has(id)) continue;
    seenRowIds.add(id);

    const agent = agentByTid.get(id) ?? null;
    const isPrimaryForAgent = Boolean(
      agent && resolvePrimaryThreadIdForAgent(agent) === id,
    );
    const live = threadLiveActivityById?.get(id);
    const sessionStatus = agent?.sessionStatuses?.[id];

    const needsApproval =
      live?.state === "waiting" ||
      sessionStatus === "waiting" ||
      (isPrimaryForAgent &&
        (agent?.status === "waiting" || (agent?.waitingCount ?? 0) > 0));

    const hasError =
      live?.state === "error" ||
      (isPrimaryForAgent && agent?.sleepState === "wake_failed");

    const isWorking =
      !needsApproval &&
      !hasError &&
      (live?.state === "working" ||
        sessionStatus === "working" ||
        (isPrimaryForAgent && agent?.status === "working"));

    const effectiveSleepState = isPrimaryForAgent
      ? (agent?.sleepState ?? (agent?.status === "offline" ? "hibernated" : null))
      : null;

    const status = humanizeImStatus({
      sleepState: effectiveSleepState,
      working: isWorking,
      needsApproval,
      error: hasError,
      isZh,
    });

    const unread = isPrimaryForAgent ? Boolean(agent?.unread) : false;
    const unreadCount = unread
      ? Math.max(1, isPrimaryForAgent ? (agent?.waitingCount ?? 1) : 1)
      : 0;

    const rawCleanedTitle = cleanSingleLine(cleanConversationTitle(thread.title));
    const isRawCliOrPath = isRawCliOrPathTitle(rawCleanedTitle);
    const isGenericTitle =
      !rawCleanedTitle ||
      isRawCliOrPath ||
      GENERIC_THREAD_TITLES.has(rawCleanedTitle.toLowerCase());

    const agentName = cleanSingleLine(agent?.name);
    const agentRole = cleanSingleLine(agent?.role);
    const taskRef = cleanSingleLine(agent?.sessionTaskRefs?.[id]);
    const title =
      agentName && isGenericTitle
        ? !isPrimaryForAgent && taskRef
          ? `${agentName} · ${taskRef}`
          : !isPrimaryForAgent
            ? `${agentName} · ${isZh ? "支线会话" : "Sub-chat"}`
            : agentName
        : (!isRawCliOrPath ? rawCleanedTitle : "") ||
          agentName ||
          thread.ref ||
          rawCleanedTitle ||
          id;

    let subtitle: string | undefined;
    if (agentName && !sameText(agentName, title)) {
      subtitle = agentName;
    } else if (isPrimaryForAgent && agentRole && !sameText(agentRole, title)) {
      subtitle = agentRole;
    }

    const liveSummary = cleanSingleLine(live?.summary);
    const formattedLastMessage = isPrimaryForAgent
      ? formatLastMessagePreview(agent?.lastText, agent?.lastRole, isZh)
      : "";
    const statusText = isPrimaryForAgent ? cleanSingleLine(agent?.statusText) : "";
    const isActiveTone =
      status.tone === "approval" ||
      status.tone === "working" ||
      status.tone === "waking" ||
      status.tone === "error";

    const preview =
      liveSummary ||
      formattedLastMessage ||
      statusText ||
      (isActiveTone
        ? status.label
        : (isPrimaryForAgent && agentRole) || subtitle || status.label);

    const pinIndex = pinOrder.get(id) ?? Number.POSITIVE_INFINITY;
    const lastActivityMs = Math.max(
      thread.updatedAt || 0,
      thread.createdAt || 0,
      live?.startedAtMs || 0,
      isPrimaryForAgent ? agent?.lastAt || 0 : 0,
    );

    entries.push({
      pinIndex,
      row: {
        id,
        kind: "thread",
        thread,
        agent,
        title,
        ...(subtitle ? { subtitle } : {}),
        preview,
        statusTone: status.tone,
        statusLabel: status.label,
        pinned: Number.isFinite(pinIndex),
        unread,
        unreadCount,
        needsApproval,
        working: status.tone === "working",
        dueBadge: isPrimaryForAgent ? computeDueBadge(agent, isZh, now) : null,
        lastActivityMs,
        spaceId:
          normalizeSpaceId(thread.spaceId) ??
          normalizeSpaceId(agent?.spaceId) ??
          null,
      },
    });
  }

  // 2. Agents whose primary terminal is hibernated / not present in `threads`
  for (const agent of agents) {
    const primaryTid = agent.terminalId?.trim() || "";
    const rowId = primaryTid || agent.id;
    if (!rowId || seenRowIds.has(rowId)) continue;
    if (
      !primaryTid &&
      agent.sessionIds?.some((sid) => Boolean(sid && seenRowIds.has(sid)))
    ) {
      continue;
    }
    seenRowIds.add(rowId);

    const live = threadLiveActivityById?.get(rowId);
    const needsApproval =
      live?.state === "waiting" ||
      agent.status === "waiting" ||
      (agent.waitingCount ?? 0) > 0;
    const hasError =
      live?.state === "error" || agent.sleepState === "wake_failed";
    const isWorking =
      !needsApproval &&
      !hasError &&
      (live?.state === "working" || agent.status === "working");

    const effectiveSleepState =
      agent.sleepState ?? (agent.status === "offline" ? "hibernated" : null);

    const status = humanizeImStatus({
      sleepState: effectiveSleepState,
      working: isWorking,
      needsApproval,
      error: hasError,
      isZh,
    });

    const unread = Boolean(agent.unread);
    const unreadCount = unread ? Math.max(1, agent.waitingCount ?? 1) : 0;
    const title = cleanSingleLine(agent.name) || agent.id;
    const role = cleanSingleLine(agent.role);
    const subtitle = role && !sameText(role, title) ? role : undefined;

    const liveSummary = cleanSingleLine(live?.summary);
    const formattedLastMessage = formatLastMessagePreview(
      agent.lastText,
      agent.lastRole,
      isZh,
    );
    const statusText = cleanSingleLine(agent.statusText);
    const isActiveTone =
      status.tone === "approval" ||
      status.tone === "working" ||
      status.tone === "waking" ||
      status.tone === "error";

    const preview =
      liveSummary ||
      formattedLastMessage ||
      statusText ||
      (isActiveTone ? status.label : role || status.label);

    const pinIndex = Math.min(
      pinOrder.get(rowId) ?? Number.POSITIVE_INFINITY,
      pinOrder.get(agent.id) ?? Number.POSITIVE_INFINITY,
    );

    entries.push({
      pinIndex,
      row: {
        id: rowId,
        kind: "thread",
        agent,
        title,
        ...(subtitle ? { subtitle } : {}),
        preview,
        statusTone: status.tone,
        statusLabel: status.label,
        pinned: Number.isFinite(pinIndex),
        unread,
        unreadCount,
        needsApproval,
        working: status.tone === "working",
        dueBadge: computeDueBadge(agent, isZh, now),
        lastActivityMs: Math.max(live?.startedAtMs || 0, agent.lastAt || 0),
        spaceId: normalizeSpaceId(agent.spaceId),
      },
    });
  }

  // 3. Bot Groups
  for (const group of botGroups) {
    if (!group?.id) continue;
    const rowId = `group:${group.id}`;
    if (seenRowIds.has(rowId)) continue;
    seenRowIds.add(rowId);

    const members = Array.isArray(group.members) ? group.members : [];
    const memberCount = members.length;
    const subtitle = isZh
      ? `${memberCount} 位成员`
      : `${memberCount} ${memberCount === 1 ? "member" : "members"}`;

    const hasWakingMember = members.some(
      (m) => (m.sleep_state ?? "").trim().toLowerCase() === "waking",
    );
    const allMembersSleeping =
      memberCount > 0 &&
      members.every((m) => {
        const s = (m.sleep_state ?? "").trim().toLowerCase();
        return s === "hibernated" || s === "hibernating" || s === "offline";
      });

    const status = humanizeImStatus({
      sleepState: hasWakingMember
        ? "waking"
        : allMembersSleeping
          ? "hibernated"
          : "active",
      isZh,
    });

    const lastMsgText = cleanSingleLine(group.last_message?.text);
    const lastAuthor = cleanSingleLine(group.last_message?.author_name);
    const preview = lastMsgText
      ? lastAuthor
        ? `${lastAuthor}: ${lastMsgText}`
        : lastMsgText
      : subtitle || status.label;

    const pinIndex = Math.min(
      pinOrder.get(rowId) ?? Number.POSITIVE_INFINITY,
      pinOrder.get(group.id) ?? Number.POSITIVE_INFINITY,
    );

    const lastActivityMs = Math.max(
      group.last_message?.created_at || 0,
      group.updated_at || 0,
      group.created_at || 0,
    );

    entries.push({
      pinIndex,
      row: {
        id: rowId,
        kind: "group",
        group,
        title:
          cleanSingleLine(group.name) ||
          (isZh ? "未命名群聊" : "Untitled group"),
        subtitle,
        preview,
        statusTone: status.tone,
        statusLabel: status.label,
        pinned: Number.isFinite(pinIndex),
        unread: false,
        unreadCount: 0,
        needsApproval: false,
        working: false,
        dueBadge: null,
        lastActivityMs,
        spaceId: normalizeSpaceId(group.space_id),
      },
    });
  }

  entries.sort(compareRows);
  return entries.map((e) => e.row);
}

export function filterImInboxRows(params: {
  rows: readonly ImInboxRow[];
  filter: ImInboxFilter;
  query?: string;
  spaceId?: string | null;
}): ImInboxRow[] {
  const { rows, filter, query, spaceId } = params;
  const normalizedSpace = normalizeSpaceId(spaceId);
  const scopeSpace =
    normalizedSpace && normalizedSpace !== ORG_OVERVIEW_SCOPE_ID
      ? normalizedSpace
      : null;
  const normalizedQuery = query?.trim().toLowerCase() ?? "";

  return rows.filter((row) => {
    if (scopeSpace && row.spaceId !== scopeSpace) {
      return false;
    }
    if (filter === "unread" && !(row.unread || row.unreadCount > 0)) {
      return false;
    }
    if (filter === "approval" && !row.needsApproval) {
      return false;
    }
    if (filter === "pinned" && !row.pinned) {
      return false;
    }
    if (normalizedQuery) {
      const haystacks = [
        row.title,
        row.subtitle,
        row.preview,
        row.agent?.name,
        row.group?.name,
      ];
      const matched = haystacks.some(
        (text) => Boolean(text) && text!.toLowerCase().includes(normalizedQuery),
      );
      if (!matched) return false;
    }
    return true;
  });
}

export function computeImInboxCounts(
  rows: readonly ImInboxRow[],
): ImInboxCounts {
  let unread = 0;
  let approval = 0;
  let pinned = 0;
  let totalAttention = 0;

  for (const row of rows) {
    const isUnread = row.unread || row.unreadCount > 0;
    if (isUnread) unread += 1;
    if (row.needsApproval) approval += 1;
    if (row.pinned) pinned += 1;
    if (row.needsApproval || isUnread) totalAttention += 1;
  }

  return {
    all: rows.length,
    unread,
    approval,
    pinned,
    totalAttention,
  };
}

export function resolveNextAttentionRow(
  rows: readonly ImInboxRow[],
  activeRowId: string | null | undefined,
): ImInboxRow | null {
  const active = activeRowId?.trim() || null;
  const isSameAsActive = (row: ImInboxRow): boolean => {
    if (!active) return false;
    if (row.id === active) return true;
    if (row.thread?.id === active) return true;
    if (row.kind === "group" && row.group?.id === active) return true;
    return false;
  };

  for (const row of rows) {
    if (row.needsApproval && !isSameAsActive(row)) {
      return row;
    }
  }
  for (const row of rows) {
    if ((row.unread || row.unreadCount > 0) && !isSameAsActive(row)) {
      return row;
    }
  }
  return null;
}
