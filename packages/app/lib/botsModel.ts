// Pure helpers for terminal Bots and the work-item ledger (no React, no network).

import type { TerminalBot, WorkItem, WorkItemEvent, WorkItemStatus } from "./terminalBotsApi";

/** Which Spaces a list covers: everything, the Default Space only, or one Space. */
export type SpaceScope =
  | { kind: "all" }
  | { kind: "default" }
  | { kind: "space"; id: string };

/** The scope for "current Space" (null = Default) or the 「全部 Space」 toggle. */
export function scopeFor(activeSpaceId: string | null, allSpaces: boolean): SpaceScope {
  if (allSpaces) return { kind: "all" };
  return activeSpaceId ? { kind: "space", id: activeSpaceId } : { kind: "default" };
}

/** Query string (with leading "?", or "") for the hub's list routes. */
export function spaceScopeQuery(
  scope: SpaceScope,
  extra: Record<string, string | undefined> = {},
): string {
  const params: string[] = [];
  if (scope.kind === "default") params.push("unscoped=true");
  if (scope.kind === "space") params.push(`space_id=${encodeURIComponent(scope.id)}`);
  for (const [key, value] of Object.entries(extra)) {
    if (value !== undefined && value !== "") {
      params.push(`${key}=${encodeURIComponent(value)}`);
    }
  }
  return params.length ? `?${params.join("&")}` : "";
}

/** `fetchNeedsYou`'s space argument: undefined = all, "default", or a Space id. */
export function needsYouSpaceArg(scope: SpaceScope): string | undefined {
  if (scope.kind === "all") return undefined;
  return scope.kind === "default" ? "default" : scope.id;
}

// --- avatars -----------------------------------------------------------------------------

const AVATAR_COLORS = [
  "#e5484d",
  "#f76b15",
  "#ca8a04",
  "#30a46c",
  "#12a594",
  "#0091ff",
  "#6e56cf",
  "#d6409f",
] as const;

/** Stable color for a name: the same name always gets the same color. */
export function botAvatarColor(name: string): string {
  let hash = 0;
  for (const ch of name.trim().toLowerCase()) {
    hash = (hash * 31 + (ch.codePointAt(0) ?? 0)) >>> 0;
  }
  return AVATAR_COLORS[hash % AVATAR_COLORS.length];
}

/** First visible character of the name, upper-cased ("?" when empty). */
export function botInitial(name: string): string {
  const first = Array.from(name.trim())[0];
  return first ? first.toUpperCase() : "?";
}

// --- team status -------------------------------------------------------------------------

export type BotStatusKey =
  | "disconnected"
  | "waking"
  | "hibernated"
  | "wake_failed"
  | "stuck"
  | "offline"
  | "waiting"
  | "working"
  | "idle"
  | "starting"
  | "running"
  | "no_agent";

export interface BotStatus {
  key: BotStatusKey;
  label: string;
  /** Extra explanation, shown as a tooltip (set for 卡住). */
  detail?: string;
}

const STUCK_DETAIL: Record<string, string> = {
  stale_item: "有事项超过 24 小时没有进展",
  run_error: "上次运行出错",
};

/**
 * The status chip for a Bot row. Never invented: `working` / `idle` only from a run whose
 * hooks are reporting; otherwise agent presence. Returns null when the hub gave no live
 * fields at all (an older hub), so the row shows no chip rather than a wrong one.
 */
export function botStatus(
  bot: Pick<
    TerminalBot,
    | "reachable"
    | "machine_online"
    | "sleep_state"
    | "stuck_reason"
    | "open_asks"
    | "run_status"
    | "run_reporting"
    | "agent_present"
  >,
): BotStatus | null {
  // Priority: 断线 -> 唤醒中 -> 休眠 -> 唤醒失败 -> 离线 -> 等你 -> 卡住 -> the rest.
  if (bot.machine_online === false) return { key: "disconnected", label: "断线" };
  if (bot.sleep_state === "waking") {
    return { key: "waking", label: "唤醒中", detail: "正在恢复终端与会话…" };
  }
  if (bot.sleep_state === "hibernated" || bot.sleep_state === "hibernating") {
    return { key: "hibernated", label: "休眠", detail: "空闲休眠中，发消息或打开终端自动唤醒" };
  }
  if (bot.sleep_state === "wake_failed") {
    return { key: "wake_failed", label: "唤醒失败", detail: "自动唤醒超时，点击重试或查看终端" };
  }
  if (bot.reachable === false) return { key: "offline", label: "离线" };
  if ((bot.open_asks ?? 0) > 0 || bot.run_status === "waiting") {
    return { key: "waiting", label: "等你" };
  }
  if (bot.stuck_reason) {
    return { key: "stuck", label: "卡住", detail: STUCK_DETAIL[bot.stuck_reason] };
  }
  if (bot.run_reporting) {
    if (bot.run_status === "working" || bot.run_status === "starting") {
      return { key: "working", label: "在做" };
    }
    if (bot.run_status === "idle") return { key: "idle", label: "空闲" };
  }
  // Launched and not seen yet (the node polls the foreground every few seconds)
  if (bot.run_status === "starting") return { key: "starting", label: "启动中" };
  if (bot.agent_present === true) return { key: "running", label: "运行中" };
  if (bot.agent_present === false) return { key: "no_agent", label: "无 agent" };
  return null;
}

/** Manager first, then the rest by name; `manager` is null when the Space has none. */
export function splitTeam(bots: TerminalBot[]): { manager: TerminalBot | null; members: TerminalBot[] } {
  const manager = bots.find((b) => b.is_manager) ?? null;
  const members = bots
    .filter((b) => b !== manager)
    .sort((a, b) => a.name.localeCompare(b.name, "zh"));
  return { manager, members };
}

// --- delivery of answered asks -----------------------------------------------------------

/** Answer states where the text has not reached the Bot's terminal yet. */
const UNDELIVERED = new Set([
  "pending",
  "sending",
  "held",
  "held_typing",
  "held_no_agent",
  "held_confirmation",
  "held_waking",
  "failed",
]);

export function isUndelivered(status?: string | null): boolean {
  return !!status && UNDELIVERED.has(status);
}

/** Subtle status line for an answered-but-undelivered ask (null = nothing to show). */
export function deliveryStatusCopy(status?: string | null): string | null {
  switch (status) {
    case "pending":
    case "held":
    case "held_typing":
      return "已回答，等终端空闲后送达";
    case "sending":
      return "已回答，正在送达…";
    case "held_confirmation":
      return "已回答，终端正在等你确认，确认后送达";
    case "held_no_agent":
      return "终端里没有 agent，暂未送达";
    case "held_waking":
      return "正在唤醒 Bot，就绪后自动送达";
    case "failed":
      return "送达失败，请到终端里直接告诉它";
    default:
      return null;
  }
}

// --- ledger ------------------------------------------------------------------------------

export type LedgerSectionKey =
  | "needs_you"
  | "working"
  | "waiting"
  | "review"
  | "planned"
  | "closed";

export const LEDGER_SECTIONS: ReadonlyArray<{ key: LedgerSectionKey; label: string }> = [
  { key: "needs_you", label: "需要你" },
  { key: "working", label: "在做" },
  { key: "waiting", label: "等外部" },
  { key: "review", label: "待验收" },
  { key: "planned", label: "计划中" },
  { key: "closed", label: "最近完成" },
];

export const STATUS_LABELS: Record<WorkItemStatus, string> = {
  planned: "计划中",
  working: "在做",
  waiting: "等外部",
  needs_you: "需要你",
  review: "待验收",
  done: "已完成",
  canceled: "已取消",
};

export function statusLabel(status: string): string {
  return STATUS_LABELS[status as WorkItemStatus] ?? status;
}

export interface LedgerGroup {
  key: LedgerSectionKey;
  label: string;
  items: WorkItem[];
}

/** Closed items shown under 「最近完成」. */
export const RECENT_CLOSED_LIMIT = 20;

/**
 * Groups items into ledger sections. Open sections list stale items first, then the
 * longest-quiet first; closed items are newest first and capped. Empty sections are kept
 * (callers decide whether to render them) so the order stays stable.
 */
export function groupLedgerItems(items: WorkItem[]): LedgerGroup[] {
  return LEDGER_SECTIONS.map(({ key, label }) => {
    let list: WorkItem[];
    if (key === "closed") {
      list = items
        .filter((i) => i.status === "done" || i.status === "canceled")
        .sort((a, b) => (b.closed_at ?? b.updated_at) - (a.closed_at ?? a.updated_at))
        .slice(0, RECENT_CLOSED_LIMIT);
    } else {
      list = items
        .filter((i) => i.status === key)
        .sort((a, b) => {
          if (a.stale !== b.stale) return a.stale ? -1 : 1;
          return a.updated_at - b.updated_at || a.number - b.number;
        });
    }
    return { key, label, items: list };
  });
}

export function staleLabel(waitedDays?: number | null): string {
  const days = Math.max(1, Math.floor(waitedDays ?? 0));
  return `等了 ${days} 天`;
}

/** Compact relative age: 刚刚 / 5 分钟 / 3 小时 / 2 天. */
export function ageLabel(sinceMs: number, nowMs = Date.now()): string {
  const sec = Math.max(0, Math.floor((nowMs - sinceMs) / 1000));
  if (sec < 60) return "刚刚";
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min} 分钟`;
  const hours = Math.floor(min / 60);
  if (hours < 24) return `${hours} 小时`;
  return `${Math.floor(hours / 24)} 天`;
}

export function actorLabel(
  event: Pick<WorkItemEvent, "actor_kind" | "actor_ref">,
  botsById: ReadonlyMap<string, Pick<TerminalBot, "name">>,
): string {
  if (event.actor_kind === "owner") return "主人";
  if (event.actor_kind === "system") return "系统";
  const bot = event.actor_ref ? botsById.get(event.actor_ref) : undefined;
  return bot?.name ?? "Bot";
}

function str(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/** One-line Chinese summary of an event's payload. */
export function eventSummary(event: Pick<WorkItemEvent, "kind" | "payload">): string {
  const p = (event.payload ?? {}) as Record<string, unknown>;
  switch (event.kind) {
    case "made":
      return `创建：${str(p.title)}`.trim();
    case "edited": {
      const fields = Array.isArray(p.fields) ? p.fields.map(String).join("、") : "";
      return fields ? `修改了 ${fields}` : "修改了内容";
    }
    case "status": {
      let text = `${statusLabel(str(p.from))} → ${statusLabel(str(p.to))}`;
      if (str(p.waiting_on)) text += `（等：${str(p.waiting_on)}）`;
      if (str(p.note)) text += `：${str(p.note)}`;
      return text;
    }
    case "commented":
      return str(p.text);
    case "asked":
      return `提问：${str(p.question)}`;
    case "answered":
      return `回答「${str(p.question)}」：${str(p.answer)}`;
    case "skipped":
      return `跳过了「${str(p.question)}」`;
    case "linked":
      return "已关联";
    case "review": {
      const what = str(p.pr) ? `PR ${str(p.pr)}` : str(p.diff) ? "附了 diff" : "";
      const note = str(p.note);
      return `交回验收${what ? `：${what}` : ""}${note ? `（${note}）` : ""}`;
    }
    default:
      return event.kind;
  }
}

/** Inputs the owner must give when moving an item to `to`. */
export type StatusInput = "waiting_on" | "note" | "reason";

export function requiredInputFor(to: WorkItemStatus): StatusInput | null {
  switch (to) {
    case "waiting":
      return "waiting_on";
    case "done":
      return "note";
    case "canceled":
      return "reason";
    default:
      return null;
  }
}

/** Statuses the owner can move an item to from `from` (never the current one). */
export function ownerStatusTargets(from: string): WorkItemStatus[] {
  const all: WorkItemStatus[] = ["planned", "working", "waiting", "review", "done", "canceled"];
  return all.filter((s) => s !== from);
}

/** Request body for an owner status change; null while a required input is missing. */
export function buildStatusPatch(
  to: WorkItemStatus,
  input: string,
): { status: WorkItemStatus; waiting_on?: string; note?: string } | null {
  const text = input.trim();
  const need = requiredInputFor(to);
  if (need && !text) return null;
  if (need === "waiting_on") return { status: to, waiting_on: text };
  if (need) return { status: to, note: text };
  return { status: to };
}

// --- delegation review -----------------------------------------------------------------

/** The evidence a worker attached when it handed an item back (the latest `review` event). */
export interface ReviewEvidence {
  pr: string;
  diff: string;
  note: string;
}

export function latestReviewEvidence(
  events: ReadonlyArray<Pick<WorkItemEvent, "kind" | "payload" | "seq">>,
): ReviewEvidence | null {
  let latest: Pick<WorkItemEvent, "kind" | "payload" | "seq"> | null = null;
  for (const event of events) {
    if (event.kind === "review" && (!latest || event.seq > latest.seq)) latest = event;
  }
  if (!latest) return null;
  const p = (latest.payload ?? {}) as Record<string, unknown>;
  return { pr: str(p.pr), diff: str(p.diff), note: str(p.note) };
}

/** 「@经理 交办」 for an item another Bot handed over; null otherwise. */
export function requestedByLabel(
  item: Pick<WorkItem, "requested_by_bot_id" | "requested_by_name" | "requested_by_handle">,
): string | null {
  if (!item.requested_by_bot_id) return null;
  const who = item.requested_by_name || item.requested_by_handle;
  return who ? `@${who} 交办` : "其他 Bot 交办";
}

export const DEFAULT_ACCEPT_NOTE = "验收通过";

/**
 * The note for an owner accept / reject. The hub requires one; accepting falls back to a
 * default, rejecting needs real words (the worker reads them). null while one is missing.
 */
export function reviewDecisionNote(action: "accept" | "reject", input: string): string | null {
  const text = input.trim();
  if (text) return text;
  return action === "accept" ? DEFAULT_ACCEPT_NOTE : null;
}

/**
 * What the phone title-bar 助理 badge shows, over Bots of every Space: how many need the owner
 * (an open ask, or a run waiting on them), and how many only have something unread.
 */
export function ownerAttention(
  bots: Array<Pick<TerminalBot, "archived_at" | "open_asks" | "run_status" | "unread">>,
): { waiting: number; unread: number } {
  let waiting = 0;
  let unread = 0;
  for (const bot of bots) {
    if (bot.archived_at) continue;
    if ((bot.open_asks ?? 0) > 0 || bot.run_status === "waiting") waiting += 1;
    else if (bot.unread) unread += 1;
  }
  return { waiting, unread };
}
