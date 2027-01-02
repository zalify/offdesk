import type { LocalAgentTaskRecord, TerminalInfo } from "@offdesk/shared";
import type { BotGroupSummary } from "@/lib/botGroupsApi";
import { formatBotDueCountdown } from "@/lib/botDueStatus";
import {
  collectDormantPtyTerminalIds,
  resolveBotActiveThreadId,
} from "@/lib/botRuntimeMode";
import { buildAgentByTerminalMap } from "@/lib/pinnedUnreadFocus";
import type { ThreadLiveActivity } from "@/lib/threadLiveActivity";
import {
  plainPreview,
  stripOwnerPrefix,
  systemLead,
  systemLineText,
} from "@/lib/assistantModel";
import { isFromPerson } from "@/lib/chatSenders";
import { parseOrchestrationMail } from "@/lib/offdeskSystemMessages";
import { stripOffdeskSystemTitlePrefix } from "@/lib/threadTitleAndRecap";
import { ORG_OVERVIEW_SCOPE_ID } from "@/lib/unifiedSpaces";
import {
  cleanConversationTitle,
  isRawCliOrPathTitle,
  resolveConversationAgent,
  runtimeName,
} from "@/components/PrecisionAgentIcon.web";
import type { PrecisionAgentMember } from "@/components/PrecisionDesktopShell.web";

export type LastSaid = NonNullable<TerminalInfo["last_said"]>;
export type ImInboxFilter = "all" | "unread";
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
  /** An agent's own chat has the agent's name; a task has its own, without the number. */
  title: string;
  subtitle?: string; // e.g. agent name when distinct from title, or group member count
  /** The agent's own chat, the one its picture opens. */
  primary: boolean;
  /** Who is on it, said before `preview`: an agent on a task, unless the person spoke last. */
  author?: string;
  /** The task it is about: OFF-240 */
  taskRef?: string;
  /** A chat without an agent: the folder it works in, which stands in for a picture. */
  project?: string;
  preview: string; // clean 1-line preview text (never empty if fallback status available)
  /** `preview` says what the agent is doing now (or its status), not the last message. */
  previewIsLive: boolean;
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

  // From another Agent, not from the user
  const mail = parseOrchestrationMail(trimmed);
  if (mail && !isFromPerson(mail.from)) return cleanSingleLine(plainPreview(mail.body));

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

export function resolvePrimaryThreadIdForAgent(
  agent: Pick<
    PrecisionAgentMember,
    "id" | "terminalId" | "sessionIds" | "runtimeMode" | "structuredSessionId"
  >,
): string {
  const active = resolveBotActiveThreadId(agent);
  if (active) return active;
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

/** The folder a chat works in, `~` for the home folder. */
export function threadProject(thread: Pick<LocalAgentTaskRecord, "cwd">): string {
  const parts = (thread.cwd ?? "").split("/").filter(Boolean);
  const inHome = parts.length === 2 && (parts[0] === "Users" || parts[0] === "home");
  return inHome ? "~" : (parts[parts.length - 1] ?? "");
}

// With only a space after it, one digit is more likely a name: GPT-4 的价格
const LEADING_REF_RE =
  /^(?:([A-Z][A-Z0-9]{1,6}-\d+)\s*[·:：|—–-]\s*|([A-Z][A-Z0-9]{1,6}-\d{2,})\s+)(?=\S)/;
const TRAILING_REF_RE = /\s+[·|—–-]\s*([A-Z][A-Z0-9]{1,6}-\d+)$/;

/** "OFF-240 · 12 月月报" → its name and its number apart. */
export function splitTaskRef(title: string): { title: string; ref: string | null } {
  const lead = LEADING_REF_RE.exec(title);
  if (lead) return { title: title.slice(lead[0].length), ref: lead[1] ?? lead[2] };
  const tail = TRAILING_REF_RE.exec(title);
  if (tail) return { title: title.slice(0, tail.index), ref: tail[1] };
  return { title, ref: null };
}

/**
 * What a conversation is called, the same in the list and over the chat. An agent's own chat has
 * the agent's name; a task has its own, with its number apart; a chat without an agent keeps its
 * title, which is empty when it is only a command or a path.
 */
export function chatName({
  thread,
  agent,
  isPrimary,
  isZh,
}: {
  thread: Pick<LocalAgentTaskRecord, "id" | "title">;
  agent: Pick<PrecisionAgentMember, "name" | "sessionTaskRefs"> | null;
  /** It is the agent's own chat. */
  isPrimary: boolean;
  isZh: boolean;
}): { title: string; taskRef?: string; isTask: boolean } {
  const cleaned = cleanSingleLine(cleanConversationTitle(thread.title));
  const agentName = cleanSingleLine(agent?.name);
  if (!agentName) {
    return { title: isRawCliOrPathTitle(cleaned) ? "" : cleaned, isTask: false };
  }
  const generic =
    !cleaned ||
    isRawCliOrPathTitle(cleaned) ||
    GENERIC_THREAD_TITLES.has(cleaned.toLowerCase());
  const named = generic ? { title: "", ref: null } : splitTaskRef(cleaned);
  const taskRef = cleanSingleLine(agent?.sessionTaskRefs?.[thread.id]) || named.ref || undefined;
  if (isPrimary && !taskRef) return { title: agentName, isTask: false };
  return {
    title: named.title || (isPrimary ? agentName : taskRef || (isZh ? "分身对话" : "Clone chat")),
    taskRef,
    isTask: true,
  };
}

/** With nothing said yet: what runs there and in which folder, which beats a bare "Ready". */
export function threadPlaceLine(thread: LocalAgentTaskRecord, isZh: boolean): string {
  const runtime = runtimeName(resolveConversationAgent(thread), isZh);
  const folder = threadProject(thread);
  return folder ? `${runtime} · ${folder}` : runtime;
}

/** What an agent is doing, without the command it typed or its step count: those belong in the chat. */
export function plainLiveSummary(live: string, isZh: boolean): string {
  // How far along its own list it is (1/3) says nothing here
  const raw = live.replace(/^\d+\/\d+\s+/, "");
  if (raw.startsWith("正在执行 ") || raw.startsWith("Running ")) {
    return isZh ? "正在运行命令" : "Running a command";
  }
  return raw;
}

function compareRows(
  a: { row: ImInboxRow; pinIndex: number },
  b: { row: ImInboxRow; pinIndex: number },
): number {
  // 1. Pinned first, preserving exact index order from pinnedThreadIds
  if (a.pinIndex !== b.pinIndex) {
    return a.pinIndex - b.pinIndex;
  }
  // 2. Most recent activity first
  if (a.row.lastActivityMs !== b.row.lastActivityMs) {
    return b.row.lastActivityMs - a.row.lastActivityMs;
  }
  // 3. Deterministic tie-break by id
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
  /** What was last said per conversation (`TerminalInfo.last_said`). */
  lastSaidById?: ReadonlyMap<string, LastSaid>;
  isZh: boolean;
  now?: Date;
}): ImInboxRow[] {
  const {
    threads,
    agents,
    botGroups = [],
    pinnedThreadIds,
    threadLiveActivityById,
    lastSaidById,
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
  const dormantPtyIds = collectDormantPtyTerminalIds(agents);
  const seenRowIds = new Set<string>();
  const entries: Array<{ row: ImInboxRow; pinIndex: number }> = [];

  // 1. Threads (Bot primary/sub-session threads + regular threads)
  for (const thread of threads) {
    const id = thread.id;
    if (!id || seenRowIds.has(id) || dormantPtyIds.has(id)) continue;
    seenRowIds.add(id);

    const agent = agentByTid.get(id) ?? null;
    const isPrimaryForAgent = Boolean(
      agent && resolvePrimaryThreadIdForAgent(agent) === id,
    );
    const live = threadLiveActivityById?.get(id);
    const sessionStatus = agent?.sessionStatuses?.[id];
    // The agent's own status is about all of its chats: a task that works or waits isn't this one
    const standsForAgent = isPrimaryForAgent && sessionStatus === undefined;

    const needsApproval =
      live?.state === "waiting" ||
      sessionStatus === "waiting" ||
      (standsForAgent && (agent?.status === "waiting" || (agent?.waitingCount ?? 0) > 0));

    const hasError =
      live?.state === "error" ||
      (isPrimaryForAgent && agent?.sleepState === "wake_failed");

    const isWorking =
      !needsApproval &&
      !hasError &&
      (live?.state === "working" ||
        sessionStatus === "working" ||
        (standsForAgent && agent?.status === "working"));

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
      ? Math.max(1, standsForAgent ? (agent?.waitingCount ?? 1) : 1)
      : 0;

    const agentName = cleanSingleLine(agent?.name);
    const agentRole = cleanSingleLine(agent?.role);
    const name = chatName({ thread, agent, isPrimary: isPrimaryForAgent, isZh });
    const { taskRef, isTask } = name;
    const title = name.title || thread.ref || cleanSingleLine(thread.title) || id;

    let subtitle: string | undefined;
    if (agentName && !sameText(agentName, title)) {
      subtitle = agentName;
    } else if (isPrimaryForAgent && agentRole && !sameText(agentRole, title)) {
      subtitle = agentRole;
    }

    const liveSummary = plainLiveSummary(cleanSingleLine(live?.summary), isZh);
    const lastSaid = lastSaidById?.get(id);
    const formattedLastMessage =
      (isPrimaryForAgent
        ? formatLastMessagePreview(agent?.lastText, agent?.lastRole, isZh)
        : "") || formatLastMessagePreview(lastSaid?.text, lastSaid?.role, isZh);
    const statusText = isPrimaryForAgent ? cleanSingleLine(agent?.statusText) : "";
    const isActiveTone =
      status.tone === "approval" ||
      status.tone === "working" ||
      status.tone === "waking" ||
      status.tone === "error";

    const isBusy = status.tone === "working" || status.tone === "waking";
    const preview =
      liveSummary ||
      (isBusy ? statusText || status.label : "") ||
      formattedLastMessage ||
      statusText ||
      (isActiveTone
        ? status.label
        : (isPrimaryForAgent && agentRole) || threadPlaceLine(thread, isZh));
    // 你：… already says whose words they are
    const personSpokeLast =
      preview === formattedLastMessage && /^(你：|You: )/.test(formattedLastMessage);

    const pinIndex =
      isPrimaryForAgent && agent
        ? Math.min(
            pinOrder.get(id) ?? Number.POSITIVE_INFINITY,
            pinOrder.get(agent.id) ?? Number.POSITIVE_INFINITY,
            agent.terminalId
              ? (pinOrder.get(agent.terminalId) ?? Number.POSITIVE_INFINITY)
              : Number.POSITIVE_INFINITY,
            agent.structuredSessionId
              ? (pinOrder.get(agent.structuredSessionId) ?? Number.POSITIVE_INFINITY)
              : Number.POSITIVE_INFINITY,
          )
        : (pinOrder.get(id) ?? Number.POSITIVE_INFINITY);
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
        primary: isPrimaryForAgent,
        ...(isTask && !personSpokeLast && !sameText(agentName, title)
          ? { author: agentName }
          : {}),
        ...(taskRef && !sameText(taskRef, title) ? { taskRef } : {}),
        ...(agent ? {} : { project: threadProject(thread) }),
        preview,
        previewIsLive: isBusy,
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
    const primaryTid = resolveBotActiveThreadId(agent);
    const rowId = primaryTid || agent.id;
    if (!rowId || seenRowIds.has(rowId)) continue;
    const hasSeenSession = Boolean(
      agent.sessionIds?.some((sid) => Boolean(sid && seenRowIds.has(sid))),
    );
    if (!primaryTid && hasSeenSession) {
      continue;
    }

    const live = threadLiveActivityById?.get(rowId);
    const needsApproval =
      live?.state === "waiting" ||
      agent.status === "waiting" ||
      (agent.waitingCount ?? 0) > 0;
    const unread = Boolean(agent.unread);

    // Clone-as-Entity: a Bot with 0 active clone sessions (`terminalId === ""`) stays
    // cleanly in Contacts/Team rather than synthesizing a ghost row in the message stream,
    // unless it has an urgent approval request or unread message.
    if (!primaryTid && !needsApproval && !unread) {
      continue;
    }

    seenRowIds.add(rowId);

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

    const unreadCount = unread ? Math.max(1, agent.waitingCount ?? 1) : 0;
    const title = cleanSingleLine(agent.name) || agent.id;
    const role = cleanSingleLine(agent.role);
    const subtitle = role && !sameText(role, title) ? role : undefined;

    const liveSummary = plainLiveSummary(cleanSingleLine(live?.summary), isZh);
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

    const isBusy = status.tone === "working" || status.tone === "waking";
    const preview =
      liveSummary ||
      (isBusy ? statusText || status.label : "") ||
      formattedLastMessage ||
      statusText ||
      (isActiveTone ? status.label : role || status.label);

    const pinIndex = Math.min(
      pinOrder.get(rowId) ?? Number.POSITIVE_INFINITY,
      pinOrder.get(agent.id) ?? Number.POSITIVE_INFINITY,
      agent.terminalId
        ? (pinOrder.get(agent.terminalId) ?? Number.POSITIVE_INFINITY)
        : Number.POSITIVE_INFINITY,
      agent.structuredSessionId
        ? (pinOrder.get(agent.structuredSessionId) ?? Number.POSITIVE_INFINITY)
        : Number.POSITIVE_INFINITY,
    );

    entries.push({
      pinIndex,
      row: {
        id: rowId,
        kind: "thread",
        agent,
        title,
        ...(subtitle ? { subtitle } : {}),
        primary: true,
        preview,
        previewIsLive: isBusy,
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
        primary: false,
        preview,
        previewIsLive: false,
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
    if (filter === "unread" && !(row.unread || row.unreadCount > 0 || row.needsApproval)) {
      return false;
    }
    if (normalizedQuery) {
      const haystacks = [
        row.title,
        row.subtitle,
        row.preview,
        row.agent?.name,
        row.group?.name,
        row.thread?.title,
        row.taskRef,
        row.project,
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

/**
 * The next row that waits for the user, in list order after `afterRowId` and back to the
 * top at the end: tapping 消息 again and again visits each of them.
 */
export function nextAttentionRowAfter(
  rows: readonly ImInboxRow[],
  afterRowId: string | null,
): ImInboxRow | null {
  const waiting = rows.filter((r) => r.needsApproval || r.unread || r.unreadCount > 0);
  if (waiting.length === 0) return null;
  const at = waiting.findIndex((r) => r.id === afterRowId);
  return waiting[(at + 1) % waiting.length];
}

const WEEKDAYS_ZH = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
const WEEKDAYS_EN = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS_EN = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** When a row last moved: 刚刚, 3 分钟, 2 小时, 昨天, 周三, 12/3. */
export function formatInboxTime(atMs: number, nowMs: number, isZh: boolean): string {
  if (!Number.isFinite(atMs) || atMs <= 0) return "";
  const minutes = Math.floor(Math.max(0, nowMs - atMs) / 60_000);
  if (minutes < 1) return isZh ? "刚刚" : "now";
  if (minutes < 60) return isZh ? `${minutes} 分钟` : `${minutes}m`;
  const at = new Date(atMs);
  const now = new Date(nowMs);
  const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((startOfDay(now) - startOfDay(at)) / 86_400_000);
  const hours = Math.floor(minutes / 60);
  if (days <= 0 || hours < 6) return isZh ? `${hours} 小时` : `${hours}h`;
  if (days === 1) return isZh ? "昨天" : "Yesterday";
  if (days < 7) return (isZh ? WEEKDAYS_ZH : WEEKDAYS_EN)[at.getDay()];
  const sameYear = at.getFullYear() === now.getFullYear();
  if (isZh) {
    const day = `${at.getMonth() + 1}/${at.getDate()}`;
    return sameYear ? day : `${at.getFullYear()}/${day}`;
  }
  const day = `${MONTHS_EN[at.getMonth()]} ${at.getDate()}`;
  return sameYear ? day : `${day}, ${at.getFullYear()}`;
}

export type InboxDay = "today" | "yesterday" | "earlier";

/** Rows under the day they last moved, in the order they come in; one at work is today's. */
export function groupRowsByDay(
  rows: readonly ImInboxRow[],
  nowMs: number,
): { day: InboxDay; rows: ImInboxRow[] }[] {
  const now = new Date(nowMs);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1).getTime();
  const byDay: Record<InboxDay, ImInboxRow[]> = { today: [], yesterday: [], earlier: [] };
  for (const row of rows) {
    const at = row.lastActivityMs;
    byDay[row.working || at >= today ? "today" : at >= yesterday ? "yesterday" : "earlier"].push(row);
  }
  return (["today", "yesterday", "earlier"] as const)
    .map((day) => ({ day, rows: byDay[day] }))
    .filter((group) => group.rows.length > 0);
}

/** `formatInboxTime` under a heading that says 昨天 already: the time of day. */
export function formatInboxTimeUnder(
  day: InboxDay | undefined,
  atMs: number,
  nowMs: number,
  isZh: boolean,
): string {
  if (day !== "yesterday") return formatInboxTime(atMs, nowMs, isZh);
  const at = new Date(atMs);
  const minutes = String(at.getMinutes()).padStart(2, "0");
  if (isZh) return `${String(at.getHours()).padStart(2, "0")}:${minutes}`;
  return `${at.getHours() % 12 || 12}:${minutes} ${at.getHours() < 12 ? "AM" : "PM"}`;
}
