// Client for terminal Bots and the work-item ledger (hub routes in terminal_bots.rs).

import type {
  AgentPermissionMode,
  BotSleepState,
  HubVersionInfo,
  InstalledAgent,
  MachineModelUsageSnapshot,
  StartAgentRun,
  StartedAgentRun,
  UpgradeAcceptedResponse,
  SideChatInfo,
  SideChatState,
} from "@offdesk/shared";
import { orchRequest } from "./orchestrationApi";
import type { BotAskInfo } from "./botAsksApi";
import { spaceScopeQuery, type SpaceScope } from "./botsModel";

export type { BotSleepState };

export type WorkItemStatus =
  | "planned"
  | "working"
  | "waiting"
  | "needs_you"
  | "review"
  | "done"
  | "canceled";

export type TerminalBotRuntimeMode = "pty" | "structured";

export interface SwitchBotRuntimeModeRequest {
  mode: TerminalBotRuntimeMode;
  carry_context?: boolean;
  force?: boolean;
}

export interface SwitchBotRuntimeModeResponse {
  bot: TerminalBot;
  structured_session_id?: string | null;
  resumed_session_ref?: string | null;
}

export function normalizeBotRuntimeMode(
  raw?: string | null,
): TerminalBotRuntimeMode {
  return raw === "structured" ? "structured" : "pty";
}

export function normalizeBotStructuredSessionId(
  raw?: string | null,
): string | null {
  const trimmed = raw?.trim();
  return trimmed ? trimmed : null;
}

export interface BotSessionLink {
  terminal_id: string;
  task_ref?: string | null;
  created_at: number;
  hibernated_at?: number | null;
  sleep_state?: BotSleepState | null;
  title?: string | null;
  last_message_at?: number | null;
  scope_key?: string | null;
  scope_label?: string | null;
}

export interface TerminalBot {
  id: string;
  /** null = the Default Space. */
  space_id: string | null;
  /** Primary clone session terminal id, or `""` when the Bot currently has 0 active clone sessions. */
  terminal_id: string;
  machine_id: string;
  name: string;
  handle: string;
  role: string;
  /** Optional 1-level sidebar group within its Space (e.g. "核心中台"). */
  group?: string | null;
  engine?: string | null;
  created_at: number;
  updated_at: number;
  archived_at?: number | null;
  /** The Space's manager Bot (at most one per Space). Absent from older hubs. */
  is_manager?: boolean;
  // Live state, computed by the hub on list / by-terminal responses. All optional so an
  // older hub still parses. The UI derives its status from these; the hub never does.
  /** Bumped on any change to the Bot's SOUL, rules, team rules or memory. */
  dossier_version?: number;
  /** true: the hub types a one-line dossier notice (no hook injection); false: hooks inject it. */
  dossier_notices?: boolean;
  /** Items in planned / working / waiting / needs_you / review. */
  open_items?: number;
  open_asks?: number;
  /** Items this Bot handed to others that are back in `review`, waiting for it to accept or reject. */
  open_reviews?: number;
  terminal_title?: string | null;
  cwd?: string | null;
  /** The terminal is live and its machine is online. */
  reachable?: boolean;
  /** The Bot's machine is connected to the hub. false = 断线; with `reachable === false` and this true the terminal itself is gone (离线). Absent from older hubs. */
  machine_online?: boolean;
  /** Why the Bot looks stuck: an item working/waiting for 24 h+ (`stale_item`) or its latest run errored (`run_error`). */
  stuck_reason?: "stale_item" | "run_error" | null;
  /** A coding agent is in the terminal's foreground right now. */
  agent_present?: boolean;
  /** Status of the terminal's latest agent run (starting, working, waiting, idle, done, error, gone), if any. */
  run_status?: string | null;
  /** That run has received hook signals, so `run_status` can be trusted. */
  run_reporting?: boolean;
  /** Latest assistant-or-user message of the Bot's conversation: a hub cache that may lag a few seconds. Null/absent until the hub first reads it, and on older hubs. */
  last_text?: string | null;
  /** Who said it: the Bot ("assistant") or the owner ("user"). */
  last_role?: "assistant" | "user" | null;
  /** When it was said (epoch ms). */
  last_at?: number | null;
  /** The Bot spoke last, after this user last looked (`markBotSeen`, synced across devices). Absent from older hubs. */
  unread?: boolean;
  /** Idle hibernation lifecycle state. Absent on older hubs (= "active"). */
  sleep_state?: BotSleepState;
  /** Epoch ms when the Bot entered hibernation; null when active. */
  hibernated_at?: number | null;
  /** Opt-out pin: when true, the idle reaper never hibernates this Bot. */
  keep_awake?: boolean;
  /** Whether pinned and related notes go into this Bot's conversations. Absent on hubs that can't turn it off. */
  inject_notes?: boolean;
  /** Mute all system notifications for this Bot (unread dot still shows). Absent on older hubs (= false). */
  notify_muted?: boolean;
  /** Send notification when this Bot requests permission/confirmation. Absent on older hubs (= true). */
  notify_on_permission?: boolean;
  /** Send notification when this Bot finishes a task/turn. Absent on older hubs (= true). */
  notify_on_done?: boolean;
  /** Send notification when this Bot encounters an error or cannot finish. Absent on older hubs (= true). */
  notify_on_error?: boolean;
  /** Optional calendar due date (`YYYY-MM-DD`). Absent/null on older hubs or when unset. */
  due_at?: string | null;
  /** Optional short countdown label (<=12 chars; UI defaults to "截止"/"Due"). */
  due_label?: string | null;
  /** Optional one-line progress/blocker note (<=40 chars). */
  status_text?: string | null;
  /** Per-Bot idle hibernation timeout in minutes; null uses the machine/global default. */
  idle_ttl_minutes?: number | null;
  /** All terminal sessions belonging to this Bot (1:N). Absent on older hubs. */
  sessions?: BotSessionLink[];
  /** Number of active external embed assistant sessions bound to this Bot. */
  embed_session_count?: number;
  /** Number of active scheduled routines configured on this Bot. */
  active_routine_count?: number;
  /** Execution channel for this Bot: `"pty"` (default) or `"structured"` (native headless agent_session). Absent on older hubs (= "pty"). */
  runtime_mode?: TerminalBotRuntimeMode;
  /** Bound native structured `agent_session` ID when `runtime_mode === "structured"`, else null. Absent on older hubs (= null). */
  structured_session_id?: string | null;
  /** Populated with `"member"` when viewed by an invited Space Member. */
  shared_role?: "member" | string | null;
}

export interface WorkItem {
  id: string;
  /** What it's called: its Cloud task's ref (`OFF-187`), or `ODK-12`. Absent from older hubs. */
  ref?: string;
  /** The number it had; old `odk://item/<n>` links still name it by that. */
  number: number;
  space_id: string | null;
  bot_id: string;
  title: string;
  body: string;
  done_means: string;
  status: WorkItemStatus;
  waiting_on: string;
  close_note: string;
  canceled_by_owner: boolean;
  created_at: number;
  updated_at: number;
  closed_at?: number | null;
  stale: boolean;
  waited_days: number;
  /** `code` items need a PR or diff to enter review. Absent from older hubs (= general). */
  kind?: "general" | "code";
  /** The Bot that handed this item over; null/absent: the owner or the Bot itself. */
  requested_by_bot_id?: string | null;
  requested_by_name?: string | null;
  requested_by_handle?: string | null;
  /** Its task on Offdesk Cloud, once it has one. */
  cloud_ref?: string | null;
  cloud_task_id?: string | null;
  /** The person's to-do it is, when it is one. */
  todo_id?: string | null;
}

export const workItemRef = (item: Pick<WorkItem, "ref" | "number">) => item.ref ?? `#${item.number}`;

export interface WorkItemEvent {
  id: string;
  item_id: string;
  seq: number;
  kind: string;
  actor_kind: "bot" | "owner" | "system";
  actor_ref?: string | null;
  /** The Bot's or owner's display name (Hub resolves it); null when unresolvable. Absent on older hubs. */
  actor_name?: string | null;
  /** The Bot's handle (avatar color seed). */
  actor_handle?: string | null;
  /** The owner's avatar picture. */
  actor_avatar_url?: string | null;
  payload: Record<string, unknown> | null;
  at: number;
  /** `asked` events: the ask itself (options, status, answer), to answer in place. */
  ask?: BotAskInfo | null;
}

export interface WorkItemDetail extends WorkItem {
  events: WorkItemEvent[];
}

export interface AdoptBotInput {
  terminal_id: string;
  name: string;
  role?: string;
  /** Compact <=6-char lowercase handle (e.g. "odk", "app", "sales"). */
  handle?: string;
  /** Optional 1-level sidebar group within the Space. */
  group?: string;
  /** Omit for the Default Space. */
  space_id?: string | null;
  /** Make it the Space's manager; the current manager becomes a regular Bot. */
  is_manager?: boolean;
}

export interface PatchBotInput {
  name?: string;
  /** Update the Bot's unique @handle (1-32 chars of a-z, 0-9, '-'). */
  handle?: string;
  role?: string;
  /** Optional 1-level sidebar group within its Space; null or "" clears it. */
  group?: string | null;
  /** null moves the Bot to the Default Space; omit to keep it. */
  space_id?: string | null;
  /** true makes it the Space's manager (the old one loses the flag); false clears it. A manager cannot move into a Space that already has one (409). */
  is_manager?: boolean;
  /** Opt-out pin preventing automatic idle hibernation. */
  keep_awake?: boolean;
  /** Put pinned and related notes into this Bot's conversations (from their next start). */
  inject_notes?: boolean;
  /** Mute all system notifications for this Bot (unread dot still shows). */
  notify_muted?: boolean;
  /** Send notification when this Bot requests permission/confirmation. */
  notify_on_permission?: boolean;
  /** Send notification when this Bot finishes a task/turn. */
  notify_on_done?: boolean;
  /** Send notification when this Bot encounters an error or cannot finish. */
  notify_on_error?: boolean;
  /** Per-Bot idle hibernation timeout in minutes; null resets to the machine/global default. */
  idle_ttl_minutes?: number | null;
  /** Calendar due date (`YYYY-MM-DD`), or `""`/`null` to clear. */
  due_at?: string | null;
  /** Short countdown label (<=12 chars), or `""`/`null` to clear. */
  due_label?: string | null;
  /** One-line progress/blocker note (<=40 chars), or `""`/`null` to clear. */
  status_text?: string | null;
}

export type PatchTerminalBotInput = PatchBotInput;

export function listTerminalBots(
  scope: SpaceScope = { kind: "all" },
  signal?: AbortSignal,
): Promise<TerminalBot[]> {
  return orchRequest<TerminalBot[]>(
    "GET",
    `/api/terminal-bots${spaceScopeQuery(scope)}`,
    undefined,
    signal,
  );
}

export function adoptTerminalBot(input: AdoptBotInput): Promise<TerminalBot> {
  const body: AdoptBotInput = { ...input };
  if (!body.space_id) delete body.space_id;
  if (!body.role?.trim()) delete body.role;
  if (!body.handle?.trim()) delete body.handle;
  if (!body.is_manager) delete body.is_manager;
  return orchRequest<TerminalBot>("POST", "/api/terminal-bots", body);
}

export function patchTerminalBot(id: string, patch: PatchBotInput): Promise<TerminalBot> {
  return orchRequest<TerminalBot>("PATCH", `/api/terminal-bots/${encodeURIComponent(id)}`, patch);
}

export function archiveTerminalBot(
  id: string,
  options?: { force?: boolean },
): Promise<TerminalBot> {
  const qs = options?.force ? "?force=true" : "";
  return orchRequest<TerminalBot>(
    "DELETE",
    `/api/terminal-bots/${encodeURIComponent(id)}${qs}`,
  );
}

export function listArchivedTerminalBots(
  scope: SpaceScope = { kind: "all" },
  signal?: AbortSignal,
): Promise<TerminalBot[]> {
  return orchRequest<TerminalBot[]>(
    "GET",
    `/api/terminal-bots/archived${spaceScopeQuery(scope)}`,
    undefined,
    signal,
  );
}

export function restoreTerminalBot(id: string): Promise<TerminalBot> {
  return orchRequest<TerminalBot>(
    "POST",
    `/api/terminal-bots/${encodeURIComponent(id)}/restore`,
  );
}

export interface ForkBotFromSessionInput {
  terminal_id: string;
  name: string;
  handle?: string;
  role?: string;
  group?: string;
  space_id?: string | null;
  inherit_soul?: boolean;
  inherit_rules?: boolean;
}

export interface ForkBotFromSessionResult {
  bot: TerminalBot;
  source_bot?: TerminalBot | null;
  copied_soul: boolean;
  copied_rules: number;
}

export function forkBotFromSession(
  input: ForkBotFromSessionInput,
): Promise<ForkBotFromSessionResult> {
  const body: ForkBotFromSessionInput = {
    ...input,
    name: input.name.trim(),
  };
  if (body.handle?.trim()) {
    body.handle = body.handle.trim().replace(/^@+/, "");
  } else {
    delete body.handle;
  }
  if (body.role?.trim()) {
    body.role = body.role.trim();
  } else {
    delete body.role;
  }
  if (body.group?.trim()) {
    body.group = body.group.trim();
  } else {
    delete body.group;
  }
  if (body.space_id === undefined) {
    delete body.space_id;
  }
  return orchRequest<ForkBotFromSessionResult>(
    "POST",
    "/api/terminal-bots/fork-from-session",
    body,
  );
}

export {
  bindBotSessionScope,
  type BindBotSessionScopeInput,
  type BindBotSessionScopeResult,
} from "./botDossierApi";

/** Attach an additional terminal session to a Bot (1:N AI Employee model). */
export function attachBotSession(
  id: string,
  input: { terminal_id: string; task_ref?: string | null },
): Promise<TerminalBot> {
  return orchRequest<TerminalBot>(
    "POST",
    `/api/terminal-bots/${encodeURIComponent(id)}/sessions`,
    input,
  );
}

/** Manually put an idle active Bot to sleep, freeing its terminal/agent processes. */
export async function hibernateBot(id: string): Promise<TerminalBot> {
  const res = await orchRequest<{ bot: TerminalBot }>(
    "POST",
    `/api/terminal-bots/${encodeURIComponent(id)}/hibernate`,
  );
  return res.bot;
}

export type BotRuntimeAgent = "claude" | "codex" | "antigravity";

export interface SwitchBotRuntimeInput {
  agent: BotRuntimeAgent;
  carry_context?: boolean;
  wake?: boolean;
  force?: boolean;
}

export interface SwitchBotRuntimeResult {
  bot: TerminalBot;
  carried_messages: number;
}

/** Wake a hibernated or wake_failed Bot on demand (idempotent single-flight on the hub). */
export async function wakeBot(id: string): Promise<TerminalBot> {
  const res = await orchRequest<{ bot: TerminalBot }>(
    "POST",
    `/api/terminal-bots/${encodeURIComponent(id)}/wake`,
  );
  return res.bot;
}

export interface RestartBotOptions {
  /** Force restart even if stuck in hibernating/waking state. */
  force?: boolean;
  /** Clear the saved resume/conversation session ID so the restarted agent starts a fresh conversation. */
  fresh?: boolean;
}

/**
 * Restart a Bot in place under the same `terminal_id` (wakes directly if hibernated/wake_failed).
 * By default preserves conversation context while refreshing process, hooks, skills, and MCP.
 */
export async function restartBot(
  id: string,
  opts?: RestartBotOptions,
): Promise<TerminalBot> {
  const body: RestartBotOptions = {};
  if (opts?.force !== undefined) body.force = opts.force;
  if (opts?.fresh !== undefined) body.fresh = opts.fresh;
  const res = await orchRequest<{ bot: TerminalBot }>(
    "POST",
    `/api/terminal-bots/${encodeURIComponent(id)}/restart`,
    body,
  );
  return res.bot;
}

export interface SwitchBotModelInput {
  engine?: BotRuntimeAgent;
  model?: string;
  effort?: string;
  carry_context?: boolean;
}

export interface SwitchBotModelResult {
  bot_id: string;
  terminal_id: string;
  status: "applied" | "queued" | "noop";
  previous_engine?: string | null;
  target_engine: string;
  model?: string | null;
  effort?: string | null;
  cross_engine: boolean;
  carried_messages: number;
  message: string;
}

/**
 * Switch a Bot's model, reasoning effort, and/or engine via Hub.
 * For Codex, Hub updates `resume_json` flags (`--model`, `-c model_reasoning_effort=...`)
 * and gracefully restarts in place via `codex resume` instead of sending unsupported slash commands.
 */
export function switchBotModel(
  id: string,
  input: SwitchBotModelInput,
): Promise<SwitchBotModelResult> {
  const body: SwitchBotModelInput = {};
  if (input.engine !== undefined) body.engine = input.engine;
  if (input.model !== undefined) body.model = input.model;
  if (input.effort !== undefined) body.effort = input.effort;
  if (input.carry_context !== undefined) body.carry_context = input.carry_context;
  return orchRequest<SwitchBotModelResult>(
    "POST",
    `/api/terminal-bots/${encodeURIComponent(id)}/model`,
    body,
  );
}

/** Switch a Bot's underlying agent runtime (e.g. antigravity <-> codex <-> claude), keeping its terminal_id and dossier. */
export function switchBotRuntime(
  id: string,
  input: SwitchBotRuntimeInput,
): Promise<SwitchBotRuntimeResult> {
  const body: SwitchBotRuntimeInput = { agent: input.agent };
  if (input.carry_context !== undefined) body.carry_context = input.carry_context;
  if (input.wake !== undefined) body.wake = input.wake;
  if (input.force !== undefined) body.force = input.force;
  return orchRequest<SwitchBotRuntimeResult>(
    "POST",
    `/api/terminal-bots/${encodeURIComponent(id)}/switch-runtime`,
    body,
  );
}

/**
 * Switch a Bot's execution channel between `"pty"` (terminal) and `"structured"`
 * (native headless `agent_session`), gracefully stopping the old runtime and
 * optionally carrying conversation context into the new channel.
 */
export function switchBotRuntimeMode(
  botId: string,
  body: SwitchBotRuntimeModeRequest,
): Promise<SwitchBotRuntimeModeResponse> {
  const payload: SwitchBotRuntimeModeRequest = { mode: body.mode };
  if (body.carry_context !== undefined) payload.carry_context = body.carry_context;
  if (body.force !== undefined) payload.force = body.force;
  return orchRequest<SwitchBotRuntimeModeResponse>(
    "POST",
    `/api/terminal-bots/${encodeURIComponent(botId)}/runtime-mode`,
    payload,
  );
}

export interface SwitchTerminalRuntimeInput {
  agent: BotRuntimeAgent;
  carry_context?: boolean;
  force?: boolean;
}

export interface SwitchTerminalRuntimeResult {
  terminal_id: string;
  agent: string;
  carried_messages: number;
  in_place: boolean;
}

/**
 * Temporarily switch a single conversation (`terminal_id`) between `claude`, `codex`, and
 * `antigravity` in place WITHOUT modifying any owning Bot's default engine preference.
 */
export function switchTerminalRuntime(
  machineId: string,
  terminalId: string,
  input: SwitchTerminalRuntimeInput,
): Promise<SwitchTerminalRuntimeResult> {
  const body: SwitchTerminalRuntimeInput = { agent: input.agent };
  if (input.carry_context !== undefined) body.carry_context = input.carry_context;
  if (input.force !== undefined) body.force = input.force;
  return orchRequest<SwitchTerminalRuntimeResult>(
    "POST",
    `/api/machines/${encodeURIComponent(machineId)}/terminals/${encodeURIComponent(terminalId)}/switch-runtime`,
    body,
  );
}

export interface UpgradeTerminalToStructuredInput {
  carry_context?: boolean;
  force?: boolean;
}

export interface UpgradeTerminalToStructuredResult {
  session: import("@offdesk/shared").AgentSessionInfo;
  old_terminal_id: string;
  carried_messages: number;
  resumed_session_ref: string | null;
}

/**
 * Upgrade any legacy PTY AI conversation (Bot clone, side chat, standalone PTY chat,
 * or Bot primary terminal) to Native Structured mode (`agent_sessions`), preserving
 * native CLI resume history, Bot session tabs, and side-chat nesting.
 */
export function upgradeTerminalToStructured(
  machineId: string,
  terminalId: string,
  input: UpgradeTerminalToStructuredInput = {},
): Promise<UpgradeTerminalToStructuredResult> {
  const body: UpgradeTerminalToStructuredInput = {};
  if (input.carry_context !== undefined) body.carry_context = input.carry_context;
  if (input.force !== undefined) body.force = input.force;
  return orchRequest<UpgradeTerminalToStructuredResult>(
    "POST",
    `/api/machines/${encodeURIComponent(machineId)}/terminals/${encodeURIComponent(terminalId)}/upgrade-structured`,
    body,
  );
}

/** Gracefully hibernate and immediately wake an adopted Bot to attach Offdesk hooks under the same terminal_id. */
export async function upgradeBotHooks(id: string): Promise<TerminalBot> {
  const res = await orchRequest<{ bot: TerminalBot }>(
    "POST",
    `/api/terminal-bots/${encodeURIComponent(id)}/upgrade-hooks`,
  );
  return res.bot;
}

export async function getBotByTerminal(
  terminalId: string,
  signal?: AbortSignal,
): Promise<TerminalBot | null> {
  const res = await orchRequest<{ bot: TerminalBot | null }>(
    "GET",
    `/api/terminal-bots/by-terminal/${encodeURIComponent(terminalId)}`,
    undefined,
    signal,
  );
  return res?.bot ?? null;
}

export function listWorkItems(
  opts: { scope?: SpaceScope; botId?: string | null; includeClosed?: boolean } = {},
  signal?: AbortSignal,
): Promise<WorkItem[]> {
  const query = spaceScopeQuery(opts.scope ?? { kind: "all" }, {
    bot_id: opts.botId ?? undefined,
    include_closed: opts.includeClosed === false ? undefined : "true",
  });
  return orchRequest<WorkItem[]>("GET", `/api/work-items${query}`, undefined, signal);
}

export function getWorkItem(id: string, signal?: AbortSignal): Promise<WorkItemDetail> {
  return orchRequest<WorkItemDetail>(
    "GET",
    `/api/work-items/${encodeURIComponent(id)}`,
    undefined,
    signal,
  );
}

export function patchWorkItem(
  id: string,
  patch: {
    title?: string;
    body?: string;
    status?: WorkItemStatus;
    waiting_on?: string;
    note?: string;
  },
): Promise<WorkItem> {
  return orchRequest<WorkItem>("PATCH", `/api/work-items/${encodeURIComponent(id)}`, patch);
}

export function commentWorkItem(id: string, text: string): Promise<WorkItemEvent> {
  return orchRequest<WorkItemEvent>(
    "POST",
    `/api/work-items/${encodeURIComponent(id)}/comments`,
    { text },
  );
}

/** Owner accepts an item in review (-> done). The hub requires a note. */
export function acceptWorkItem(id: string, note: string): Promise<WorkItem> {
  return orchRequest<WorkItem>("POST", `/api/work-items/${encodeURIComponent(id)}/accept`, { note });
}

/** Owner sends an item in review back to the worker (-> working). The hub requires a note. */
export function rejectWorkItem(id: string, note: string): Promise<WorkItem> {
  return orchRequest<WorkItem>("POST", `/api/work-items/${encodeURIComponent(id)}/reject`, { note });
}

// --- starting agents (POST /api/agent-runs, GET /api/machines/{id}/agents) -----------------

export type StartAgentRunInput = Omit<StartAgentRun, "permission_mode"> & {
  /** Required by the hub: the calling device must hold the machine's control lease. */
  device_id: string;
  permission_mode?: AgentPermissionMode;
};

/** Start a coding agent in a new terminal; its tab goes in `space_id` when given. */
export function startAgentRun(input: StartAgentRunInput): Promise<StartedAgentRun> {
  const body: StartAgentRunInput = { ...input };
  if (!body.space_id) delete body.space_id;
  if (!body.label?.trim()) delete body.label;
  if (!body.prompt?.trim()) delete body.prompt;
  if (!body.external_ref?.trim()) delete body.external_ref;
  if (!body.permission_mode) delete body.permission_mode;
  if (!body.bot) delete body.bot;
  if (!body.worktree) delete body.worktree;
  if (!body.manager) delete body.manager;
  if (!body.model?.trim()) delete body.model;
  if (!body.effort?.trim()) delete body.effort;
  if (!body.fork_of?.trim()) delete body.fork_of;
  return orchRequest<StartedAgentRun>("POST", "/api/agent-runs", body);
}

/**
 * 支线对话: start Claude Code or Codex as a branch of the conversation in `fork_of`
 * (a copy of its session; the original goes on). An older Hub has no such route and
 * answers 404, so the caller seeds a fresh session instead.
 */
export function startSideChat(
  input: Pick<StartAgentRunInput, "machine_id" | "agent" | "cwd" | "label" | "device_id" | "prompt"> & {
    fork_of: string;
  },
): Promise<StartedAgentRun> {
  const body: Record<string, string> = { ...input };
  if (!body.label?.trim()) delete body.label;
  if (!body.prompt?.trim()) delete body.prompt;
  return orchRequest<StartedAgentRun>("POST", "/api/side-chats", body);
}

/** Record a side chat the app started itself (seeded) under its conversation. */
export function registerSideChat(terminalId: string, parentTerminalId: string): Promise<SideChatInfo> {
  return orchRequest<SideChatInfo>("POST", "/api/side-chats/register", {
    terminal_id: terminalId,
    parent_terminal_id: parentTerminalId,
  });
}

/** The user confirms a side chat (`done`) or sends it back (`active`). */
export function setSideChatState(terminalId: string, state: SideChatState): Promise<SideChatInfo> {
  return orchRequest<SideChatInfo>("PATCH", `/api/side-chats/${encodeURIComponent(terminalId)}`, { state });
}

/** 转为主对话: the conversation is no longer a side chat. */
export function removeSideChat(terminalId: string): Promise<void> {
  return orchRequest<void>("DELETE", `/api/side-chats/${encodeURIComponent(terminalId)}`);
}

/** The coding agent CLIs a machine found installed; empty while its node hasn't reported. */
export async function listMachineAgents(
  machineId: string,
  signal?: AbortSignal,
): Promise<InstalledAgent[]> {
  const agents = await orchRequest<InstalledAgent[]>(
    "GET",
    `/api/machines/${encodeURIComponent(machineId)}/agents`,
    undefined,
    signal,
  );
  return agents ?? [];
}

/** Ask a machine to look for agent CLIs again (one was just installed); the next list has them. */
export function refreshMachineAgents(machineId: string): Promise<void> {
  return orchRequest<void>("POST", `/api/machines/${encodeURIComponent(machineId)}/agents/refresh`);
}

/** The person's own recent Claude Code or Codex session on a machine, outside Offdesk. */
export interface MachineAgentSession {
  agent: string;
  session_id: string;
  cwd: string;
  title: string;
  updated_at_ms: number;
  open_elsewhere: boolean;
}

/** Newest first. A Hub or machine too old to say answers with an error. */
export async function listMachineSessions(
  machineId: string,
  days: number,
  signal?: AbortSignal,
): Promise<MachineAgentSession[]> {
  const sessions = await orchRequest<MachineAgentSession[]>(
    "GET",
    `/api/machines/${encodeURIComponent(machineId)}/sessions?days=${days}&limit=100`,
    undefined,
    signal,
  );
  return Array.isArray(sessions) ? sessions : [];
}

/** Remaining LLM usage snapshots across all machines owned by the user. */
export async function listMachinesUsage(
  signal?: AbortSignal,
): Promise<MachineModelUsageSnapshot[]> {
  const snapshots = await orchRequest<MachineModelUsageSnapshot[]>(
    "GET",
    "/api/machines/usage",
    undefined,
    signal,
  );
  return snapshots ?? [];
}

/** Ask a single machine to re-collect its remaining LLM usage immediately. */
export async function refreshMachineUsage(machineId: string): Promise<void> {
  await orchRequest<unknown>(
    "POST",
    `/api/machines/${encodeURIComponent(machineId)}/usage/refresh`,
  );
}

/** Ask all online machines to re-collect their remaining LLM usage immediately. */
export async function refreshAllMachinesUsage(): Promise<void> {
  await orchRequest<unknown>("POST", "/api/machines/usage/refresh");
}

/**
 * Hub's own version and the latest published release. `checkNow` (a refresh press)
 * makes the Hub look for a new release first instead of answering from its hourly
 * check; older Hubs ignore it.
 */
export async function getHubVersion(
  signal?: AbortSignal,
  checkNow = false,
): Promise<HubVersionInfo> {
  return orchRequest<HubVersionInfo>(
    "GET",
    checkNow ? "/api/version?refresh=1" : "/api/version",
    undefined,
    signal,
  );
}

/** Remotely upgrade an online machine's `offdesk-node` (or `ODK.app`). */
export async function upgradeMachineNode(
  machineId: string,
  targetVersion?: string,
): Promise<UpgradeAcceptedResponse> {
  return orchRequest<UpgradeAcceptedResponse>(
    "POST",
    `/api/machines/${encodeURIComponent(machineId)}/upgrade`,
    targetVersion ? { target_version: targetVersion } : {},
  );
}

/** Remotely upgrade the connected `offdesk-hub` process. */
export async function upgradeHub(
  targetVersion?: string,
): Promise<UpgradeAcceptedResponse> {
  return orchRequest<UpgradeAcceptedResponse>(
    "POST",
    "/api/hub/upgrade",
    targetVersion ? { target_version: targetVersion } : {},
  );
}

/** Remotely upgrade an installed LLM CLI (`claude`, `codex`, `antigravity`) on a machine. */
export async function upgradeMachineAgentCli(
  machineId: string,
  agent: "claude" | "codex" | "antigravity",
): Promise<{ ok: boolean; request_id: string; agent: string }> {
  return orchRequest<{ ok: boolean; request_id: string; agent: string }>(
    "POST",
    `/api/machines/${encodeURIComponent(machineId)}/agents/${encodeURIComponent(agent)}/upgrade`,
  );
}

// --- the Space's dispatcher (hub routes in dispatcher.rs) ------------------------------

/** What the hub did with a message to the dispatcher. */
export interface DispatcherSendResult {
  bot: TerminalBot;
  /** This message started the dispatcher. */
  created: boolean;
  /** "started": the first prompt of a new dispatcher; "queued": waits for its terminal. */
  delivery: "started" | "queued";
}

/** `default` is how the hub names the Default Space (a null space id). */
export function dispatcherPath(spaceId: string | null | undefined): string {
  const space = spaceId ? encodeURIComponent(spaceId) : "default";
  return `/api/spaces/${space}/dispatcher`;
}

/** The Space's dispatcher (its manager Bot), or null while it has none. */
export async function getDispatcher(
  spaceId: string | null,
  signal?: AbortSignal,
): Promise<TerminalBot | null> {
  const res = await orchRequest<{ bot: TerminalBot | null }>(
    "GET",
    dispatcherPath(spaceId),
    undefined,
    signal,
  );
  return res?.bot ?? null;
}

/**
 * Tell the dispatcher something. The first message starts it; `machineId` only matters
 * then, when several machines are online and none holds the Space's Bots. Starting needs
 * the calling device's control lease, so pass `deviceId` from the app context.
 */
export function sendToDispatcher(
  spaceId: string | null,
  text: string,
  machineId?: string,
  deviceId?: string,
): Promise<DispatcherSendResult> {
  const body: { text: string; machine_id?: string; device_id?: string } = { text: text.trim() };
  if (machineId?.trim()) body.machine_id = machineId.trim();
  if (deviceId) body.device_id = deviceId;
  return orchRequest<DispatcherSendResult>("POST", `${dispatcherPath(spaceId)}/messages`, body);
}

// --- talking to any Bot (hub routes in terminal_bots.rs) --------------------------------

/** What the hub did with the owner's message to a Bot. */
export interface BotSendResult {
  queued: boolean;
  message_id: string;
}

/**
 * Say something to a Bot as the owner. The hub types it into the Bot's terminal as
 * 「[Offdesk] 用户：…」 once an agent is there and nobody is typing, so `queued` does not
 * mean it has arrived. Rejects an empty text without calling the hub.
 */
export function sendToBot(botId: string, text: string): Promise<BotSendResult> {
  const body = { text: text.trim() };
  if (!body.text) return Promise.reject(new Error("消息不能为空"));
  return orchRequest<BotSendResult>("POST", `/api/terminal-bots/${encodeURIComponent(botId)}/messages`, body);
}

/** The owner has looked at the Bot's conversation: clears its unread mark on every device. */
export function markBotSeen(botId: string): Promise<{ seen_at: number }> {
  return orchRequest<{ seen_at: number }>("PUT", `/api/terminal-bots/${encodeURIComponent(botId)}/seen`);
}

export interface ReloadTerminalResult {
  terminal_id: string;
  agent: string;
}

/**
 * Restart the agent in a conversation on the same session (OFF-197), so it loads its
 * MCP servers again. Resolves once the computer has the conversation back.
 */
export function reloadTerminal(
  machineId: string,
  terminalId: string,
): Promise<ReloadTerminalResult> {
  return orchRequest<ReloadTerminalResult>(
    "POST",
    `/api/machines/${encodeURIComponent(machineId)}/terminals/${encodeURIComponent(terminalId)}/reload`,
  );
}
