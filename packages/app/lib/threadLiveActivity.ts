import type {
  AgentRunInfo,
  AgentSessionStatus,
  BrowserStateSnapshot,
  LocalAgentTaskRecord,
  TerminalInfo,
} from "@offdesk/shared";
import { stripOaiMemCitations } from "./precisionChatMarkdown";
import { extractLatestPlanSteps } from "./planSteps";
import type {
  BackgroundWorkItem,
  SwarmMemberInfo,
  TerminalTranscriptMessage,
} from "./terminalTranscriptApi";

export type ThreadLiveActivityState = "working" | "waiting" | "error";

export interface ThreadLiveActivity {
  state: ThreadLiveActivityState;
  /** Concise single-line human-readable description of what the AI is doing now. */
  summary: string;
  /** Best timestamp (epoch ms) for when this active turn/activity started or refreshed. */
  startedAtMs?: number | null;
  /** True when the live signal points to active tool execution. */
  isTooling?: boolean;
  /** While it waits: for a yes or no, for an answer, or only for the person to look. */
  asks?: "approval" | "question" | "other";
}

/**
 * Maximum age of a Hub `working` / `starting` run without any fresh signal
 * (`updated_at_ms`, `terminal.last_activity_ms`, `progress.current`, or recent
 * transcript turn) before we treat it as stale/idle rather than spinning forever.
 */
const STALE_WORKING_RUN_MS = 3 * 60_000;
/** Maximum age of a working Swarm helper before treating it as stale so spinners never get stuck. */
export const STALE_SWARM_MEMBER_MS = 3 * 60_000;
/** Maximum age of a non-cron running BackgroundWork item before treating it as stale. */
export const STALE_BACKGROUND_WORK_MS = 30 * 60_000;
const RECENT_IN_TURN_TOOL_MAX_AGE_MS = 30 * 60_000;
const OLD_TURN_AGENT_GUARD_MS = 5 * 60_000;

export interface StructuredStatusEntry {
  status: AgentSessionStatus;
  updatedAtMs: number;
}

/**
 * Resolves the effective status for a structured `agent_session`, comparing
 * `liveEntry.updatedAtMs >= hubSnapshotFetchedAtMs` so stale local WS state
 * never shadows a fresher `hubSnapshot` fetched after a disconnect/resync.
 */
export function resolveEffectiveStructuredStatus(params: {
  liveEntry?: StructuredStatusEntry | null;
  snapshotStatus?: AgentSessionStatus | null;
  hubSnapshotFetchedAtMs?: number | null;
}): AgentSessionStatus | null {
  const { liveEntry, snapshotStatus, hubSnapshotFetchedAtMs } = params;
  if (!liveEntry) return snapshotStatus ?? null;
  if (
    snapshotStatus &&
    typeof hubSnapshotFetchedAtMs === "number" &&
    Number.isFinite(hubSnapshotFetchedAtMs) &&
    hubSnapshotFetchedAtMs > 0 &&
    liveEntry.updatedAtMs < hubSnapshotFetchedAtMs
  ) {
    return snapshotStatus;
  }
  return liveEntry.status;
}

/**
 * Returns Swarm members that are actively working and have not aged past
 * `maxAgeMs` (default 3 minutes), preventing stale Swarm snapshots from
 * spinning forever.
 */
export function getActiveWorkingSwarmMembers(
  members: readonly SwarmMemberInfo[] | null | undefined,
  nowMs: number,
  opts?: { fallbackUpdatedAtMs?: number | null; maxAgeMs?: number },
): SwarmMemberInfo[] {
  if (!members || members.length === 0) return [];
  const maxAgeMs = opts?.maxAgeMs ?? STALE_SWARM_MEMBER_MS;
  const fallbackMs =
    typeof opts?.fallbackUpdatedAtMs === "number" &&
    Number.isFinite(opts.fallbackUpdatedAtMs) &&
    opts.fallbackUpdatedAtMs > 0
      ? opts.fallbackUpdatedAtMs
      : null;
  const active: SwarmMemberInfo[] = [];
  for (const member of members) {
    if (member.state !== "working") continue;
    const refMs =
      typeof member.activity_at_ms === "number" &&
      Number.isFinite(member.activity_at_ms) &&
      member.activity_at_ms > 0
        ? member.activity_at_ms
        : fallbackMs;
    if (refMs !== null && nowMs - refMs >= maxAgeMs) {
      continue;
    }
    active.push(member);
  }
  return active;
}

/**
 * Computes the earliest epoch-ms deadline at which any currently active working
 * Swarm member will expire, or `null` when no working member has a future
 * deadline. Used to schedule a single precise timeout instead of polling.
 */
export function getEarliestSwarmExpiryDeadlineMs(
  swarmMembersByThread: Readonly<
    Record<string, readonly SwarmMemberInfo[] | undefined>
  >,
  swarmUpdatedAtByThread?: Readonly<Record<string, number>>,
  nowMs = Date.now(),
  maxAgeMs = STALE_SWARM_MEMBER_MS,
): number | null {
  let earliest: number | null = null;
  for (const [tid, members] of Object.entries(swarmMembersByThread)) {
    if (!members || members.length === 0) continue;
    const fallbackMs = swarmUpdatedAtByThread?.[tid] ?? null;
    for (const member of members) {
      if (member.state !== "working") continue;
      const refMs =
        typeof member.activity_at_ms === "number" &&
        Number.isFinite(member.activity_at_ms) &&
        member.activity_at_ms > 0
          ? member.activity_at_ms
          : typeof fallbackMs === "number" &&
              Number.isFinite(fallbackMs) &&
              fallbackMs > 0
            ? fallbackMs
            : null;
      if (refMs === null) continue;
      const deadline = refMs + maxAgeMs;
      if (deadline <= nowMs) continue;
      if (earliest === null || deadline < earliest) {
        earliest = deadline;
      }
    }
  }
  return earliest;
}

function summarizeWorkingSwarm(
  workingSwarm: readonly SwarmMemberInfo[],
  isZh: boolean,
): string {
  if (workingSwarm.length === 1) {
    const member = workingSwarm[0];
    const detail =
      cleanSingleLine(member.activity) || cleanSingleLine(member.task);
    if (detail) {
      const compact = detail.length > 44 ? `${detail.slice(0, 44)}…` : detail;
      return `${member.name}: ${compact}`;
    }
    return isZh ? `${member.name} 正在执行…` : `${member.name} working…`;
  }
  return isZh
    ? `${workingSwarm.length} 个帮手工作中…`
    : `${workingSwarm.length} helpers working…`;
}

/**
 * Returns unified `BackgroundWork` items that are actively running (and not stale).
 * Recurring `cron` items marked `running` stay active without aging out; one-shot
 * subagents/tasks/timers/threads respect `maxAgeMs` (default 30 minutes).
 */
export function getActiveBackgroundWorkItems(
  items: readonly BackgroundWorkItem[] | null | undefined,
  nowMs: number,
  opts?: { fallbackUpdatedAtMs?: number | null; maxAgeMs?: number },
): BackgroundWorkItem[] {
  if (!items || items.length === 0) return [];
  const maxAgeMs = opts?.maxAgeMs ?? STALE_BACKGROUND_WORK_MS;
  const fallbackMs =
    typeof opts?.fallbackUpdatedAtMs === "number" &&
    Number.isFinite(opts.fallbackUpdatedAtMs) &&
    opts.fallbackUpdatedAtMs > 0
      ? opts.fallbackUpdatedAtMs
      : null;
  const active: BackgroundWorkItem[] = [];
  for (const item of items) {
    if (item.status !== "running") continue;
    const isCron = item.kind === "cron";
    if (!isCron) {
      const refMs =
        typeof item.started_at_ms === "number" &&
        Number.isFinite(item.started_at_ms) &&
        item.started_at_ms > 0
          ? item.started_at_ms
          : fallbackMs;
      if (refMs !== null && nowMs - refMs >= maxAgeMs) {
        continue;
      }
    }
    active.push(item);
  }
  return active;
}

/**
 * Computes the earliest epoch-ms deadline at which any currently active non-cron
 * `BackgroundWork` item will expire, or `null` when no running item has a future
 * expiry deadline. Used to schedule a single exact timer so stuck items auto-expire.
 */
export function getEarliestBackgroundWorkExpiryDeadlineMs(
  backgroundWorkByThread: Readonly<
    Record<string, readonly BackgroundWorkItem[] | undefined>
  >,
  backgroundWorkUpdatedAtByThread?: Readonly<Record<string, number>>,
  nowMs = Date.now(),
  maxAgeMs = STALE_BACKGROUND_WORK_MS,
): number | null {
  let earliest: number | null = null;
  for (const [tid, items] of Object.entries(backgroundWorkByThread)) {
    if (!items || items.length === 0) continue;
    const fallbackMs = backgroundWorkUpdatedAtByThread?.[tid] ?? null;
    for (const item of items) {
      if (item.status !== "running") continue;
      if (item.kind === "cron") continue;
      const refMs =
        typeof item.started_at_ms === "number" &&
        Number.isFinite(item.started_at_ms) &&
        item.started_at_ms > 0
          ? item.started_at_ms
          : typeof fallbackMs === "number" &&
              Number.isFinite(fallbackMs) &&
              fallbackMs > 0
            ? fallbackMs
            : null;
      if (refMs === null) continue;
      const deadline = refMs + maxAgeMs;
      if (deadline <= nowMs) continue;
      if (earliest === null || deadline < earliest) {
        earliest = deadline;
      }
    }
  }
  return earliest;
}

function summarizeActiveBackgroundWork(
  activeItems: readonly BackgroundWorkItem[],
  isZh: boolean,
): string {
  if (activeItems.length === 1) {
    const item = activeItems[0];
    const label = cleanSingleLine(item.label);
    const detail = cleanSingleLine(item.detail);
    if (label && detail) {
      const combined = `${label}: ${detail}`;
      return combined.length > 52 ? `${combined.slice(0, 52)}…` : combined;
    }
    if (label) {
      return label.length > 52 ? `${label.slice(0, 52)}…` : label;
    }
    if (item.kind === "subagent") {
      return isZh ? "子代理执行中…" : "Subagent running…";
    }
    if (item.kind === "cron") {
      return isZh ? "定时任务运行中…" : "Cron job active…";
    }
    if (item.kind === "timer") {
      return isZh ? "计时器等待中…" : "Timer active…";
    }
    if (item.kind === "thread") {
      return isZh ? "子线程执行中…" : "Child thread running…";
    }
    return isZh ? "后台任务执行中…" : "Background task running…";
  }

  let subagents = 0;
  let tasks = 0;
  let crons = 0;
  let timers = 0;
  let threads = 0;
  for (const item of activeItems) {
    if (item.kind === "subagent") subagents += 1;
    else if (item.kind === "cron") crons += 1;
    else if (item.kind === "timer") timers += 1;
    else if (item.kind === "thread") threads += 1;
    else tasks += 1;
  }
  const parts: string[] = [];
  if (subagents > 0) {
    parts.push(
      isZh
        ? `${subagents} 个子代理`
        : `${subagents} subagent${subagents > 1 ? "s" : ""}`,
    );
  }
  if (threads > 0) {
    parts.push(
      isZh
        ? `${threads} 个子线程`
        : `${threads} thread${threads > 1 ? "s" : ""}`,
    );
  }
  if (tasks > 0) {
    parts.push(
      isZh
        ? `${tasks} 个后台任务`
        : `${tasks} bg task${tasks > 1 ? "s" : ""}`,
    );
  }
  if (crons > 0) {
    parts.push(
      isZh
        ? `${crons} 个定时`
        : `${crons} cron${crons > 1 ? "s" : ""}`,
    );
  }
  if (timers > 0) {
    parts.push(
      isZh
        ? `${timers} 个计时`
        : `${timers} timer${timers > 1 ? "s" : ""}`,
    );
  }
  return parts.join(" · ");
}

const GENERIC_TITLES = new Set([
  "claude",
  "claude code",
  "codex",
  "antigravity",
  "agy",
  "zsh",
  "bash",
  "fish",
  "sh",
  "terminal",
  "offdesk",
]);

const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const RAW_CLI_LAUNCH_RE =
  /^(?:env\s+|(?:\/[^\s]+\/)?(?:agy|claude|codex|zsh|bash|sh|fish|node|npx|pnpm)\b)|(?:OFFDESK_[A-Z0-9_]+=)|(?:--(?:model|effort|resume|permission|session|dangerously|append-system-prompt)\b)|(?:\s-i(?:\s|$))/i;

function cleanSingleLine(raw?: string | null): string {
  if (!raw) return "";
  return raw
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
}

function stripLeadingSpinnerGlyphs(raw: string): string {
  return raw
    .replace(/^[\u2800-\u28ff✳✦✱✴✻✽⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏●○•·⏳🔄✨\s]+/u, "")
    .trim();
}

function shortBasename(rawPath: string): string {
  const clean = rawPath.trim().replace(/^["'`]|["'`]$/g, "");
  if (!clean) return "";
  const parts = clean.split("/").filter(Boolean);
  return parts[parts.length - 1] ?? clean;
}

function cleanShellSnippet(rawCmd: string): string {
  let cmd = cleanSingleLine(rawCmd);
  // Strip leading `cd /some/path && ` prefixes and leading `VAR=val ` env assignments
  cmd = cmd.replace(/^cd\s+(?:"[^"]*"|'[^']*'|[^\s;&]+)\s*&&\s*/i, "");
  cmd = cmd.replace(/^(?:env\s+)?(?:[A-Z_][A-Z0-9_]*=(?:"[^"]*"|'[^']*'|[^\s]+)\s+)+/i, "");
  if (!cmd || UUID_RE.test(cmd) || /OFFDESK_RUN_ID/i.test(cmd)) return "";
  return cmd.length > 42 ? `${cmd.slice(0, 42)}…` : cmd;
}

function tryParseJsonRecord(raw: string): Record<string, unknown> | null {
  const trimmed = raw.trim();
  if (!trimmed.startsWith("{") || !trimmed.endsWith("}")) return null;
  try {
    const parsed = JSON.parse(trimmed);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // ignore non-JSON body
  }
  return null;
}

function summarizeToolMessage(
  msg: TerminalTranscriptMessage,
  isZh: boolean,
): string {
  const toolName = cleanSingleLine(msg.tool_name);
  const rawBody = cleanSingleLine(msg.text);
  const lower = toolName.toLowerCase();
  const jsonArgs = rawBody ? tryParseJsonRecord(rawBody) : null;

  const strField = (...keys: string[]): string => {
    if (!jsonArgs) return "";
    for (const k of keys) {
      const v = jsonArgs[k];
      if (typeof v === "string" && v.trim()) return cleanSingleLine(v);
    }
    return "";
  };

  // Explicit human summary field from tool call (e.g. run_command's toolSummary)
  const explicitSummary = strField("toolSummary", "description", "Description");
  if (explicitSummary && !RAW_CLI_LAUNCH_RE.test(explicitSummary)) {
    return explicitSummary.length > 48
      ? `${explicitSummary.slice(0, 48)}…`
      : explicitSummary;
  }

  // Read / view file
  if (
    lower === "read" ||
    lower === "read_file" ||
    lower === "view_file" ||
    lower === "view_file_outline"
  ) {
    const target = shortBasename(
      strField("Path", "file_path", "path") || (!jsonArgs ? rawBody : ""),
    );
    if (target) return isZh ? `正在读取 ${target}` : `Reading ${target}`;
    return isZh ? "正在读取文件…" : "Reading file…";
  }

  // Edit / write file
  if (
    lower === "edit" ||
    lower === "edit_file" ||
    lower === "multiedit" ||
    lower === "write" ||
    lower === "write_file" ||
    lower === "replace_file_content"
  ) {
    const target = shortBasename(
      strField("Path", "file_path", "path", "TargetFile") ||
        (!jsonArgs ? rawBody : ""),
    );
    if (target) return isZh ? `正在编辑 ${target}` : `Editing ${target}`;
    return isZh ? "正在修改代码…" : "Editing code…";
  }

  // Shell / command
  if (
    lower === "bash" ||
    lower === "run_command" ||
    lower === "shell" ||
    lower === "exec" ||
    lower === "terminal"
  ) {
    const cmd = cleanShellSnippet(
      strField("CommandLine", "command", "cmd") || (!jsonArgs ? rawBody : ""),
    );
    if (cmd) return isZh ? `正在执行 ${cmd}` : `Running ${cmd}`;
    return isZh ? "正在执行终端命令…" : "Running command…";
  }

  // Search / grep / glob
  if (
    lower === "grep" ||
    lower === "glob" ||
    lower === "grep_search" ||
    lower === "find_by_name" ||
    lower === "search"
  ) {
    const pattern =
      strField("Query", "pattern", "query", "Pattern") ||
      (!jsonArgs ? rawBody : "");
    const cleanPat = pattern.length > 32 ? `${pattern.slice(0, 32)}…` : pattern;
    if (cleanPat) return isZh ? `正在搜索 ${cleanPat}` : `Searching ${cleanPat}`;
    return isZh ? "正在搜索代码…" : "Searching codebase…";
  }

  // Web search / fetch
  if (lower.includes("web") || lower === "search_web") {
    const q = strField("query", "Query", "url");
    if (q && !q.startsWith("http")) {
      const compact = q.length > 32 ? `${q.slice(0, 32)}…` : q;
      return isZh ? `正在检索 ${compact}` : `Searching ${compact}`;
    }
    return isZh ? "正在联网检索…" : "Searching web…";
  }

  // Plan / task updates
  if (lower === "todowrite" || lower === "update_steps") {
    return isZh ? "正在更新执行步骤…" : "Updating plan…";
  }

  // Sub-agent delegation
  if (lower === "agent" || lower === "task" || lower === "invoke_subagent") {
    const role = strField("Role", "description", "subagent_type");
    if (role) return isZh ? `正在协作：${role}` : `Delegating: ${role}`;
    return isZh ? "正在调度子智能体…" : "Running sub-agent…";
  }

  // MCP tools (strip `mcp__server__` noise)
  if (lower.startsWith("mcp__")) {
    const parts = toolName.split("__").filter(Boolean);
    const nice = parts[parts.length - 1] ?? toolName;
    return isZh ? `正在调用 ${nice}` : `Calling ${nice}`;
  }

  // Generic tool with safe non-JSON non-CLI body
  if (
    toolName &&
    rawBody &&
    !jsonArgs &&
    !RAW_CLI_LAUNCH_RE.test(rawBody) &&
    !UUID_RE.test(rawBody) &&
    rawBody.toLowerCase() !== lower
  ) {
    const compactBody = rawBody.length > 42 ? `${rawBody.slice(0, 42)}…` : rawBody;
    return `${toolName}: ${compactBody}`;
  }
  if (toolName) {
    return isZh ? `正在调用 ${toolName}` : `Running ${toolName}`;
  }
  return isZh ? "正在执行工具…" : "Running tool…";
}

function extractDynamicRunTitle(
  run: AgentRunInfo | null,
  term: TerminalInfo | undefined,
  thread: LocalAgentTaskRecord,
): string {
  // Claude Code titles its terminal with a session topic, and Antigravity (`agy`)
  // titles its terminal with a directory shorthand (e.g. `a ~/p/site-machine`) —
  // neither represents what the agent is actively doing right now.
  const effectiveAgent = run?.agent ?? thread.agentKind;
  if (effectiveAgent === "claude" || effectiveAgent === "antigravity") return "";
  const candidates = [run?.title, term?.title];
  const threadTitleNorm = stripLeadingSpinnerGlyphs(
    cleanSingleLine(thread.title),
  ).toLowerCase();
  const cwdBase = (thread.cwd || "").split("/").filter(Boolean).pop()?.toLowerCase() ?? "";

  for (const raw of candidates) {
    const cleaned = stripLeadingSpinnerGlyphs(cleanSingleLine(raw));
    if (!cleaned || cleaned.length < 2) continue;
    const lower = cleaned.toLowerCase();
    if (GENERIC_TITLES.has(lower)) continue;
    if (lower === threadTitleNorm) continue;
    if (cwdBase && lower === cwdBase) continue;
    if (cleaned.startsWith("/") || cleaned.startsWith("~/")) continue;
    // Reject shell/TUI titles embedding shortened or absolute paths (e.g. `a ~/p/site-machine`)
    if (/(?:^|\s)~\/|(?:^|\s)\/[a-zA-Z0-9._-]/.test(cleaned)) continue;
    // Never surface raw PTY launch commands, env vars, UUIDs, or CLI flags
    if (RAW_CLI_LAUNCH_RE.test(cleaned) || UUID_RE.test(cleaned)) continue;
    if (/^[a-z0-9._-]+@[a-z0-9._-]+:/i.test(cleaned)) continue;
    return cleaned.length > 56 ? `${cleaned.slice(0, 56)}…` : cleaned;
  }
  return "";
}

function extractRecentToolMessage(
  msgs: readonly TerminalTranscriptMessage[],
  nowMs: number,
  maxAgeMs = 120_000,
): TerminalTranscriptMessage | null {
  for (let i = msgs.length - 1; i >= Math.max(0, msgs.length - 4); i -= 1) {
    const m = msgs[i];
    if (m.role === "user") break;
    if (m.role === "tool" && !m.questions?.length) {
      if (typeof m.at_ms !== "number" || nowMs - m.at_ms <= maxAgeMs) {
        return m;
      }
    }
  }
  return null;
}

/**
 * Slice `msgs` to only entries belonging to the current in-flight turn:
 * - Never crosses back past the most recent `user` message.
 * - Drops entries older than `pendingSince - 2s` when a fresh local send is pending.
 * - Returns empty if the trailing message is a stale (>5 min) completed agent reply
 *   (e.g. waking a previously idle thread before the new user prompt lands).
 */
function extractCurrentTurnMessages(
  msgs: readonly TerminalTranscriptMessage[],
  pendingSince: number | null,
  nowMs: number,
): readonly TerminalTranscriptMessage[] {
  if (msgs.length === 0) return [];
  const last = msgs[msgs.length - 1];
  if (
    last?.role === "agent" &&
    typeof last.at_ms === "number" &&
    nowMs - last.at_ms > OLD_TURN_AGENT_GUARD_MS
  ) {
    return [];
  }
  let startIdx = 0;
  for (let i = msgs.length - 1; i >= 0; i -= 1) {
    if (msgs[i]?.role === "user") {
      startIdx = i + 1;
      break;
    }
  }
  const slice = startIdx === 0 ? msgs : msgs.slice(startIdx);
  if (pendingSince === null) return slice;
  return slice.filter(
    (m) => typeof m.at_ms !== "number" || m.at_ms >= pendingSince - 2_000,
  );
}

function extractActiveInProgressPlanTitle(
  turnMsgs: readonly TerminalTranscriptMessage[],
): string {
  const steps = extractLatestPlanSteps(turnMsgs);
  const active = steps.find((step) => step.status === "in_progress");
  return active ? cleanSingleLine(active.title) : "";
}

function extractLastInTurnToolMessage(
  turnMsgs: readonly TerminalTranscriptMessage[],
  nowMs: number,
  maxAgeMs = RECENT_IN_TURN_TOOL_MAX_AGE_MS,
): TerminalTranscriptMessage | null {
  for (let i = turnMsgs.length - 1; i >= 0; i -= 1) {
    const m = turnMsgs[i];
    if (m.role === "user") break;
    if (
      m.role === "tool" &&
      !m.questions?.length &&
      (!m.plan || m.plan.length === 0)
    ) {
      if (typeof m.at_ms === "number" && nowMs - m.at_ms <= maxAgeMs) {
        return m;
      }
    }
  }
  return null;
}

function extractFirstSentence(raw?: string | null): string {
  const cleaned = cleanSingleLine(raw ? stripOaiMemCitations(raw) : raw)
    // Strip inline Markdown syntax so raw backticks/bold never leak into plain-text pills
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[`*_~]/g, "");
  if (!cleaned) return "";
  const first = cleaned.split(/(?<=[。！？.!?])\s+/)[0] ?? cleaned;
  return first.length > 68 ? `${first.slice(0, 68)}…` : first;
}

export function pickBestOpenRun(
  runs: readonly AgentRunInfo[] | undefined,
  terminalId: string,
): AgentRunInfo | null {
  if (!runs || runs.length === 0) return null;
  let best: AgentRunInfo | null = null;
  for (const run of runs) {
    if (run.terminal_id !== terminalId) continue;
    if (run.ended_at_ms) continue;
    if (!best || run.updated_at_ms > best.updated_at_ms) {
      best = run;
    }
  }
  return best;
}

export interface BuildThreadLiveActivityOptions {
  threads: readonly LocalAgentTaskRecord[];
  hubSnapshot: BrowserStateSnapshot | null;
  transcriptsByThread?: Readonly<
    Record<string, readonly TerminalTranscriptMessage[]>
  >;
  /** Lightweight background tail messages polled for working non-active threads. */
  backgroundTailByThread?: Readonly<
    Record<string, readonly TerminalTranscriptMessage[]>
  >;
  pendingTurnSinceByThread?: Readonly<Record<string, number>>;
  sendingByThread?: Readonly<Record<string, boolean>>;
  interruptedAtByThread?: Readonly<Record<string, number>>;
  /** Real-time WS status entries for structured `agent_sessions`, fenced against `hubSnapshotFetchedAtMs`. */
  structuredStatusByThread?: Readonly<Record<string, StructuredStatusEntry>>;
  /** Timestamp (epoch ms) when `hubSnapshot.agent_sessions` was last fetched. */
  hubSnapshotFetchedAtMs?: number | null;
  /** Observed Swarm workers per thread so active helpers keep sidebar/chat activity alive. */
  swarmMembersByThread?: Readonly<Record<string, readonly SwarmMemberInfo[]>>;
  /** Timestamp (epoch ms) when each thread's Swarm member list was last refreshed. */
  swarmUpdatedAtByThread?: Readonly<Record<string, number>>;
  /** Unified background work items per thread (Claude/Codex/Antigravity subagents, tasks, crons, timers, threads). */
  backgroundWorkByThread?: Readonly<
    Record<string, readonly BackgroundWorkItem[]>
  >;
  /** Timestamp (epoch ms) when each thread's background work list was last refreshed. */
  backgroundWorkUpdatedAtByThread?: Readonly<Record<string, number>>;
  isZh: boolean;
  nowMs?: number;
}

/**
 * Single source of truth for per-thread live activity (`working` / `waiting` / `error`).
 * Shared by BOTH the sidebar (wave loader + marquee ticker) AND the chat pane
 * (`resolveThreadAgentActivity`) so sidebar and conversation views never disagree.
 */
export function buildThreadLiveActivityMap({
  threads,
  hubSnapshot,
  transcriptsByThread = {},
  backgroundTailByThread = {},
  pendingTurnSinceByThread = {},
  sendingByThread = {},
  interruptedAtByThread = {},
  structuredStatusByThread = {},
  hubSnapshotFetchedAtMs = null,
  swarmMembersByThread = {},
  swarmUpdatedAtByThread = {},
  backgroundWorkByThread = {},
  backgroundWorkUpdatedAtByThread = {},
  isZh,
  nowMs = Date.now(),
}: BuildThreadLiveActivityOptions): Map<string, ThreadLiveActivity> {
  const map = new Map<string, ThreadLiveActivity>();
  const terminalsById = new Map(
    (hubSnapshot?.terminals ?? []).map((t) => [t.id, t]),
  );
  const agentSessionsById = new Map(
    (hubSnapshot?.agent_sessions ?? []).map((s) => [s.id, s]),
  );

  for (const thread of threads) {
    const id = thread.id;
    const run = pickBestOpenRun(hubSnapshot?.agent_runs, id);
    const term = terminalsById.get(id);
    const agentSession = agentSessionsById.get(id);
    const fullMsgs = transcriptsByThread[id];
    const msgs =
      fullMsgs && fullMsgs.length > 0
        ? fullMsgs
        : (backgroundTailByThread[id] ?? []);
    const lastMsg = msgs[msgs.length - 1];
    const pendingSince = pendingTurnSinceByThread[id] ?? null;
    const isSending = Boolean(sendingByThread[id]);
    const interruptedAt = interruptedAtByThread[id] ?? null;
    const effectiveStructuredStatus = resolveEffectiveStructuredStatus({
      liveEntry: structuredStatusByThread[id],
      snapshotStatus: agentSession?.status ?? null,
      hubSnapshotFetchedAtMs,
    });

    // Terminal structured states (`disconnected`, `error`) take precedence over
    // stale transcript messages so disconnected/errored sessions never keep a
    // 60-90s Sidebar spinner or stale question badge alive.
    if (effectiveStructuredStatus === "disconnected" && !isSending) {
      continue;
    }
    if (effectiveStructuredStatus === "error" && !isSending) {
      map.set(id, {
        state: "error",
        summary: isZh ? "执行异常" : "Session error",
        startedAtMs: null,
      });
      continue;
    }

    const lastMsgAt = typeof lastMsg?.at_ms === "number" ? lastMsg.at_ms : 0;
    const recentlyInterrupted =
      interruptedAt !== null &&
      (pendingSince === null || pendingSince < interruptedAt) &&
      !(lastMsg?.role === "agent" && lastMsgAt >= interruptedAt - 1000) &&
      !(run && run.updated_at_ms > interruptedAt + 3000);

    // 1. Waiting for user decision / confirmation
    const openRequest =
      run?.request && !run.request.answer_sent_at_ms ? run.request : null;
    const termNeedsAttention =
      term?.attention === "confirmation" || term?.attention === "folder_trust";
    const waitingOnQuestionCard =
      lastMsg?.role === "tool" &&
      (lastMsg.questions?.length ?? 0) > 0 &&
      !isSending &&
      (pendingSince === null || (lastMsgAt > 0 && pendingSince < lastMsgAt));
    if (
      openRequest ||
      termNeedsAttention ||
      run?.status === "waiting" ||
      effectiveStructuredStatus === "asked" ||
      waitingOnQuestionCard
    ) {
      const asks: ThreadLiveActivity["asks"] =
        openRequest?.kind === "approval" || (!openRequest && term?.attention === "confirmation")
          ? "approval"
          : openRequest?.kind === "question" ||
              waitingOnQuestionCard ||
              effectiveStructuredStatus === "asked"
            ? "question"
            : "other";
      const prompt = cleanSingleLine(
        openRequest?.prompt ||
          (waitingOnQuestionCard ? lastMsg?.questions?.[0]?.question : undefined),
      );
      const fallback =
        asks === "approval"
          ? isZh
            ? "有一步操作等你允许"
            : "Waiting for your OK"
          : asks === "question"
            ? isZh
              ? "有个问题等你回答"
              : "Waiting for your answer"
            : term?.attention === "folder_trust"
              ? isZh
                ? "要不要信任这个文件夹？"
                : "Trust this folder?"
              : isZh
                ? "等你确认"
                : "Needs your input";
      map.set(id, {
        state: "waiting",
        summary: prompt || fallback,
        asks,
        startedAtMs:
          openRequest?.created_at_ms ??
          (waitingOnQuestionCard ? lastMsgAt || null : null) ??
          run?.updated_at_ms ??
          null,
      });
      continue;
    }

    // 2. Run error
    if (run?.status === "error") {
      const text = cleanSingleLine(run.report?.text);
      map.set(id, {
        state: "error",
        summary: text || (isZh ? "执行异常" : "Run error"),
        startedAtMs: run.updated_at_ms,
      });
      continue;
    }

    if (recentlyInterrupted && !isSending) {
      continue;
    }

    const workingSwarm = getActiveWorkingSwarmMembers(
      swarmMembersByThread[id],
      nowMs,
      { fallbackUpdatedAtMs: swarmUpdatedAtByThread[id] },
    );
    const activeBgWork = getActiveBackgroundWorkItems(
      backgroundWorkByThread[id],
      nowMs,
      { fallbackUpdatedAtMs: backgroundWorkUpdatedAtByThread[id] },
    );

    // Structured `agent_sessions` report authoritative turn status directly from
    // Hub/ACP (`working` / `starting` / `idle`). When idle and there is no fresh
    // optimistic local send, active Swarm worker, or active background work,
    // do not keep spinning on an older tail line.
    const structuredWorking =
      effectiveStructuredStatus === "working" ||
      effectiveStructuredStatus === "starting";
    const structuredAuthoritativeIdle =
      effectiveStructuredStatus === "idle" &&
      !isSending &&
      pendingSince === null &&
      workingSwarm.length === 0 &&
      activeBgWork.length === 0;
    if (structuredAuthoritativeIdle) {
      continue;
    }

    // 3. Actively working (filtering out stale Hub `working` runs)
    const lastAgentAfterPending =
      pendingSince !== null &&
      lastMsg?.role === "agent" &&
      lastMsgAt > 0 &&
      lastMsgAt >= pendingSince - 1000;
    const hasFreshPending =
      pendingSince !== null &&
      !lastAgentAfterPending &&
      nowMs - pendingSince < 180_000;
    const hasRecentTool =
      lastMsg?.role === "tool" &&
      !lastMsg.questions?.length &&
      lastMsgAt > 0 &&
      nowMs - lastMsgAt < 90_000;
    const hasRecentUserTurn =
      lastMsg?.role === "user" &&
      !lastMsg.id.startsWith("optimistic-send-") &&
      lastMsgAt > 0 &&
      nowMs - lastMsgAt < 90_000;

    const runStatusWorking =
      run?.status === "working" || run?.status === "starting";
    const threadIsStale =
      thread.updatedAt > 0 && nowMs - thread.updatedAt > 5 * 60_000;
    const runUpdatedAtMs = run?.updated_at_ms ?? 0;
    const hasFreshRunUpdate =
      runUpdatedAtMs > 0 && nowMs - runUpdatedAtMs < STALE_WORKING_RUN_MS;
    // Ignore raw PTY heartbeats (`term.last_activity_ms`) on conversations whose
    // actual last chat message is >5 minutes old, OR whose Hub `working` run
    // itself has not been updated within `STALE_WORKING_RUN_MS` (e.g. an unhooked
    // Codex terminal that sat `working` for days and was just resized or bound to
    // a new Bot).
    const latestRunSignalMs =
      threadIsStale || !hasFreshRunUpdate
        ? runUpdatedAtMs
        : Math.max(runUpdatedAtMs, term?.last_activity_ms ?? 0);
    const hasProgressCurrent = Boolean(cleanSingleLine(run?.progress?.current));
    const hasFreshRunSignal =
      latestRunSignalMs > 0 && nowMs - latestRunSignalMs < STALE_WORKING_RUN_MS;

    let runGenuinelyWorking = false;
    if (runStatusWorking) {
      if (hasProgressCurrent) {
        runGenuinelyWorking = true;
      } else if (lastMsg?.role === "agent" && lastMsgAt > 0) {
        // After an agent reply, only treat as still actively working if the Hub
        // recorded fresh working progress AFTER that reply.
        runGenuinelyWorking =
          hasFreshRunSignal &&
          !threadIsStale &&
          latestRunSignalMs > lastMsgAt + 3_000;
      } else {
        // No final agent reply contradicting it — trust the Hub run only while
        // the conversation itself isn't long-idle with a stale `working` row.
        runGenuinelyWorking = hasFreshRunSignal && !threadIsStale;
      }
    }

    if (
      isSending ||
      structuredWorking ||
      runGenuinelyWorking ||
      hasFreshPending ||
      hasRecentTool ||
      hasRecentUserTurn ||
      workingSwarm.length > 0 ||
      activeBgWork.length > 0
    ) {
      let summary = "";
      let isTooling = false;

      // Signal 1: structured progress.current from hooks
      const progressCurrent = cleanSingleLine(run?.progress?.current);
      if (progressCurrent) {
        const prefix =
          run?.progress && run.progress.total > 0
            ? `${run.progress.done}/${run.progress.total} `
            : "";
        summary = `${prefix}${progressCurrent}`;
        isTooling = true;
      }

      // Signal 2: live tool call from transcript or background tail (only from current turn)
      if (!summary) {
        const lastToolFresh =
          lastMsg?.role === "tool" &&
          !lastMsg.questions?.length &&
          (typeof lastMsg.at_ms !== "number" || nowMs - lastMsg.at_ms <= 120_000) &&
          (pendingSince === null ||
            (typeof lastMsg.at_ms === "number" &&
              lastMsg.at_ms >= pendingSince - 2_000));
        const recentTool = lastToolFresh
          ? lastMsg
          : extractRecentToolMessage(msgs, nowMs, 120_000);
        if (
          recentTool &&
          (pendingSince === null ||
            (typeof recentTool.at_ms === "number" &&
              recentTool.at_ms >= pendingSince - 2_000))
        ) {
          summary = summarizeToolMessage(recentTool, isZh);
          isTooling = true;
        }
      }

      const genuinelyWorking = structuredWorking || runGenuinelyWorking;
      const turnMsgs = genuinelyWorking
        ? extractCurrentTurnMessages(msgs, pendingSince, nowMs)
        : [];

      // Signal 2b: active `in_progress` plan step from current turn when genuinely
      // working and no fresh tool (<= 120s) is currently running.
      if (!summary && genuinelyWorking) {
        const activePlanTitle = extractActiveInProgressPlanTitle(turnMsgs);
        if (activePlanTitle) {
          summary = activePlanTitle;
        }
      }

      // Signal 3: latest live agent report note (within last 10 min)
      if (
        !summary &&
        run?.report?.text &&
        run.report.kind !== "finished" &&
        // `check` carries checklist item numbers, not words for a person
        run.report.kind !== "check" &&
        nowMs - run.report.at_ms < 600_000
      ) {
        summary = cleanSingleLine(run.report.text);
      }

      // Signal 4: live CLI terminal/run title (e.g. Claude Code live task status)
      if (!summary) {
        const dynamicTitle = extractDynamicRunTitle(run, term, thread);
        if (dynamicTitle) {
          summary = dynamicTitle;
        }
      }

      // Signal 5: interim agent progress sentence ONLY when a freshly-written
      // reply from the current in-flight turn continues into more work (never
      // quote a stale reply from an earlier finished turn or while waking/starting).
      if (
        !summary &&
        lastMsg?.role === "agent" &&
        runGenuinelyWorking &&
        run?.status === "working" &&
        pendingSince === null &&
        lastMsgAt > 0 &&
        nowMs - lastMsgAt < 45_000
      ) {
        const interim = extractFirstSentence(lastMsg.text);
        if (interim) {
          summary = interim;
        }
      }

      // Signal 5b: recent in-turn tool call older than 120s (within 30 min) surfaced
      // explicitly as last activity so long waits do not collapse to bare "Thinking".
      if (!summary && genuinelyWorking) {
        const lastInTurnTool = extractLastInTurnToolMessage(
          turnMsgs,
          nowMs,
          RECENT_IN_TURN_TOOL_MAX_AGE_MS,
        );
        if (lastInTurnTool) {
          const toolText = summarizeToolMessage(lastInTurnTool, isZh);
          summary = isZh ? `最近活动：${toolText}` : `Last: ${toolText}`;
        }
      }

      // Signal 5c: active non-stale Swarm workers
      if (!summary && workingSwarm.length > 0) {
        summary = summarizeWorkingSwarm(workingSwarm, isZh);
      }

      // Signal 5d: active unified BackgroundWork items (Claude/Codex/Antigravity)
      if (!summary && activeBgWork.length > 0) {
        summary = summarizeActiveBackgroundWork(activeBgWork, isZh);
      }

      // Signal 6: explicit sending / starting / thinking fallback
      if (!summary) {
        if (isSending) {
          summary = isZh ? "正在发送消息…" : "Sending message…";
        } else if (
          run?.status === "starting" ||
          effectiveStructuredStatus === "starting"
        ) {
          summary = isZh ? "正在启动智能体…" : "Starting agent…";
        } else {
          summary = isZh ? "正在思考与执行…" : "Thinking & working…";
        }
      }

      const recentRunUpdatedAtMs =
        runUpdatedAtMs > 0 && nowMs - runUpdatedAtMs < 6 * 3600_000
          ? runUpdatedAtMs
          : null;
      const swarmStartedAtMs = workingSwarm.reduce<number | null>((acc, m) => {
        const at =
          typeof m.activity_at_ms === "number" &&
          Number.isFinite(m.activity_at_ms) &&
          m.activity_at_ms > 0
            ? m.activity_at_ms
            : null;
        if (at === null) return acc;
        return acc === null ? at : Math.min(acc, at);
      }, null);
      const bgWorkStartedAtMs = activeBgWork.reduce<number | null>((acc, item) => {
        const at =
          typeof item.started_at_ms === "number" &&
          Number.isFinite(item.started_at_ms) &&
          item.started_at_ms > 0
            ? item.started_at_ms
            : null;
        if (at === null) return acc;
        return acc === null ? at : Math.min(acc, at);
      }, null);
      map.set(id, {
        state: "working",
        summary,
        isTooling,
        startedAtMs:
          pendingSince ??
          (lastMsgAt > 0 && lastMsg?.role !== "agent" ? lastMsgAt : null) ??
          recentRunUpdatedAtMs ??
          swarmStartedAtMs ??
          bgWorkStartedAtMs ??
          null,
      });
    }
  }

  return map;
}
