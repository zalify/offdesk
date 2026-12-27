// ── Shared data types (mirrors offdesk-protocol Rust types) ──

export interface MachineInfo {
  id: string
  name: string
  os: string
  home_dir: string
  /** Production machines default agent sessions to auto_run=false. */
  production?: boolean
}

export interface TerminalInfo {
  id: string
  machine_id: string
  title: string
  cwd: string
  workspace_group_id?: string | null
  cols: number
  rows: number
  reachable: boolean
  /** Best-effort live-screen detection; absent on older nodes. */
  // "folder_trust": Claude Code asks whether to trust its folder (answer it as the run's request)
  attention?: "confirmation" | "folder_trust" | null
  /** Set when an API-token client (the CLI an agent drives) opened it;
   *  absent when a person did, and from older hubs. */
  opened_by?: TerminalOpener | null
  /** When it last had output, ms since the epoch, in 30-second steps;
   *  absent until the node reports it, and from older nodes. */
  last_activity_ms?: number | null
  /** When the last message of its agent conversation was written, ms since the epoch.
   *  Stored by the hub, so restarts never change it; conversation lists show and sort by
   *  it. Absent for a plain shell, and from older hubs and nodes. */
  last_message_ms?: number | null
  /** What the person or the agent said last in that conversation, on one line. Tool calls
   *  don't count. Stored by the hub; absent for a plain shell, and from older hubs and nodes. */
  last_said?: { role: "user" | "agent" | "tool"; text: string } | null
  /** User-defined manual display title; hub-authoritative and synced across devices. */
  custom_title?: string | null
}

export interface TerminalOpener {
  /** "other" is a kind a newer hub added. */
  kind: "cli" | "other"
  /** The CLI's --label, else the API token's name. */
  label?: string | null
}

export interface SpaceInfo {
  id: string
  name: string
  icon?: string | null
  color?: string | null
  default_cwd?: string | null
  cloud_list_id?: string | null
  cloud_key?: string | null
  cloud_org_id?: string | null
  cloud_org_name?: string | null
  role?: "owner" | "member" | string | null
  owner_name?: string | null
  member_count?: number | null
  bot_group_order?: string[]
  sort_order: number
  created_at: number
  updated_at: number
}

export interface WorkspaceGroupInfo {
  id: string
  machine_id: string
  name: string
  sort_order: number
  space_id?: string | null
}

export interface DraftInfo {
  id: string
  user_id: string
  title: string
  content: string
  project_group: string
  source_terminal_id: string | null
  source_machine_id?: string | null
  pinned: boolean
  archived: boolean
  created_at: number
  updated_at: number
  tags?: string[]
  inline_tags?: string[]
  space_id?: string | null
  cloud_id?: string | null
  cloud_ref?: string | null
  cloud_synced_at?: number | null
}

export interface DraftStatsDaily {
  date: string
  count: number
}

export interface DraftStats {
  total: number
  active: number
  archived: number
  pinned: number
  untagged: number
  tag_count: number
  active_days: number
  daily: DraftStatsDaily[]
}

export type TodoStatus = 'open' | 'not-started' | 'in-progress' | 'in-review' | 'done' | 'canceled'
export type TodoPriority = 0 | 1 | 2 | 3

export interface TodoAttachmentInfo {
  id: string
  todo_id: string
  filename: string
  mime: string
  size_bytes: number
  created_at: number
  cloud_attachment_id?: string | null
}

export interface TodoAttachmentData extends TodoAttachmentInfo {
  data_base64: string
}

export interface TodoInfo {
  id: string
  /** `ODK-12`, its own for good. Absent from older Hubs. */
  ref?: string | null
  /** What the Bot that took it on keeps about it. */
  item_id?: string | null
  /** The Hub's own `ODK-12`, when its Cloud task has another number. */
  local_ref?: string | null
  /** Its list on Offdesk Cloud; none is the person's own. */
  list_id?: string | null
  user_id: string
  title: string
  notes: string
  status: TodoStatus
  priority: TodoPriority
  start_date?: string | null
  due_date: string | null
  tags: string[]
  inline_tags: string[]
  project_group: string
  space_id: string | null
  draft_id: string | null
  source_terminal_id: string | null
  attachments?: TodoAttachmentInfo[]
  /** When it was done; a canceled todo has `canceled_at` instead. */
  completed_at: number | null
  canceled_at?: number | null
  archived_at?: number | null
  cloud_id?: string | null
  cloud_ref?: string | null
  cloud_synced_at?: number | null
  created_at: number
  updated_at: number
}

export interface TodoCounts {
  inbox: number
  today: number
  overdue: number
  upcoming: number
  open: number
  done_today: number
}

export interface DraftDatabaseInfo {
  id: string
  name: string
  project_group: string
  columns: unknown[]
  views: unknown[]
  row_count: number
  created_at: number
  updated_at: number
  space_id?: string | null
}

export type WorkspaceSplitDirection = "horizontal" | "vertical"

export type WorkspaceLayoutNode =
  | { type: "leaf"; terminalId: string }
  | {
      type: "split"
      direction: WorkspaceSplitDirection
      ratio: number
      first: WorkspaceLayoutNode
      second: WorkspaceLayoutNode
    }

export interface WorkspaceLayoutInfo {
  machine_id: string
  group_key: string
  root: WorkspaceLayoutNode | null
  updated_at: number
}

export interface DirEntry {
  name: string
  path: string
  is_dir: boolean
  /** Bytes; absent for directories and on older nodes. */
  size?: number
  /** Last modified, ms since epoch; absent on older nodes. */
  modified_ms?: number
  /** Short git status code ("M" | "A" | "?" | "D" | "R" | "U"), when available. */
  git_status?: string
}

export interface DiskInfo {
  mount_point: string
  total_bytes: number
  used_bytes: number
}

export interface MachineStatsSnapshot {
  machine_id: string
  stats: ResourceStats
}

export interface ControlLeaseSnapshot {
  machine_id: string
  controller_device_id: string | null
}

/** One agent browser = one tab of a node's headless Chromium (crates/protocol AgentBrowserInfo). */
export interface AgentBrowserInfo {
  id: string
  machine_id?: string
  url: string
  title: string
  /** Terminal the browser was opened from, when known. */
  opener_terminal_id?: string
  /** Opened in an isolated private context (no shared logins). Hand-added; mirrors the Rust record. */
  private?: boolean
  /** Who drives the page; owned by the hub. Absent from older Hubs (= agent). */
  controller?: AgentBrowserController
  /** While a person controls it: the viewer device that took control. */
  controller_device_id?: string
  /** While a person controls it: when they took control (ms since epoch). */
  controller_since?: number
  /** The agent is asking a person for help; cleared when a person hands control back. */
  handoff?: AgentBrowserHandoff
  /** The agent took control back; cleared when a person takes control. */
  reclaimed?: AgentBrowserReclaim
  /** The browser whose page opened this one (a popup or a `target=_blank` link). */
  opener_browser_id?: string
  /** Back / forward / loading state; absent from older nodes, which cannot navigate for a person. */
  nav?: AgentBrowserNav
  /** A JavaScript dialog the page is waiting on. */
  dialog?: AgentBrowserDialog
  /** The viewport the page is laid out for; absent from older nodes, which cannot change it. */
  view?: AgentBrowserView
}

/** `mobile` lasts only while a person controls the browser. */
export type AgentBrowserView = 'desktop' | 'mobile'

export type AgentBrowserController = 'agent' | 'human'

export interface AgentBrowserNav {
  can_go_back: boolean
  can_go_forward: boolean
  /** The main frame is loading. */
  loading: boolean
}

export interface AgentBrowserDialog {
  /** `beforeunload` is "Leave site?": accepting leaves, dismissing stays. */
  kind: 'alert' | 'confirm' | 'prompt' | 'beforeunload'
  message: string
  /** What a prompt is prefilled with. */
  default_prompt?: string
}

export interface AgentBrowserHandoff {
  reason: string
  /** ms since epoch */
  requested_at: number
}

export interface AgentBrowserReclaim {
  reason: string
  /** ms since epoch */
  at: number
  /** The device that lost control, when a person had it. */
  device_id?: string
}

/** `POST /api/machines/{m}/agent-browser/{b}/control` body. */
export interface AgentBrowserControlRequest {
  action: 'take' | 'release'
  /** Required for `take`: the viewer's device id (same one as the viewer WebSocket's `device_id` query). */
  device_id?: string
  /** `take` only: the viewport to use while in control (default desktop). Take again to switch. */
  view?: AgentBrowserView
}

/**
 * A person's input, sent over the viewer WebSocket as
 * `{"type":"input","event":AgentBrowserInputEvent}`. Dropped unless this
 * viewer's `device_id` is the browser's `controller_device_id`. Coordinates are
 * CSS px in the 1280x800 viewport; `modifiers` is the CDP bitmask
 * (Alt 1, Ctrl 2, Meta 4, Shift 8).
 */
export type AgentBrowserInputEvent =
  | {
      kind: 'mouse'
      action: 'move' | 'down' | 'up'
      x: number
      y: number
      button?: 'left' | 'middle' | 'right' | 'none'
      /** Bitmask of buttons held (left 1, right 2, middle 4). */
      buttons?: number
      click_count?: number
      modifiers?: number
    }
  | { kind: 'wheel'; x: number; y: number; delta_x?: number; delta_y?: number; modifiers?: number }
  | {
      kind: 'key'
      action: 'down' | 'up'
      key: string
      code?: string
      text?: string
      modifiers?: number
      key_code?: number
    }
  | { kind: 'text'; text: string }
  /** The toolbar: `goto` loads `url`. */
  | { kind: 'navigate'; action: 'back' | 'forward' | 'reload' | 'stop' | 'goto'; url?: string }
  /** Answer the page's JavaScript dialog. */
  | { kind: 'dialog'; accept: boolean; prompt_text?: string }

export interface BrowserStateSnapshot {
  snapshot_seq: number
  last_focused_terminal_id?: string | null
  machines: MachineInfo[]
  terminals: TerminalInfo[]
  workspace_groups?: WorkspaceGroupInfo[]
  spaces?: SpaceInfo[]
  workspace_layouts?: WorkspaceLayoutInfo[]
  machine_stats: MachineStatsSnapshot[]
  control_leases: ControlLeaseSnapshot[]
  agent_sessions?: AgentSessionInfo[]
  /** session_id → last_seen_seq for the requesting user (cross-device read sync). */
  agent_session_seen?: Record<string, number>
  /** Live agent browsers on online machines; absent from older Hubs. */
  agent_browsers?: AgentBrowserInfo[]
  /** Agent runs: open ones and those ended in the last day; absent from older Hubs. */
  agent_runs?: AgentRunInfo[]
  /** Side chats (支线对话) with their state; absent from older Hubs. */
  side_chats?: SideChatInfo[]
}

/** `active` → `review` (the agent says it's done) → `done` (the user confirmed). */
export type SideChatState = 'active' | 'review' | 'done'

/** A conversation branched off another one (`POST /api/side-chats`). */
export interface SideChatInfo {
  terminal_id: string
  parent_terminal_id: string
  state: SideChatState
  /** What the agent says it delivered, once it handed the side chat back. */
  summary?: string
  /** Optional title snapshot from Hub `terminal_sessions` (for hibernated/offline done side chats). */
  title?: string
  /** Optional machine id snapshot from Hub `terminal_sessions`. */
  machine_id?: string
  created_at_ms: number
  updated_at_ms: number
}

// ── Agent runs — mirrors crates/protocol/src/lib.rs (docs/plans/2026-10-14-agent-runs.md) ──

/** A coding agent CLI in a terminal; "other" is one a newer Hub knows. */
export type RunAgent = 'claude' | 'codex' | 'antigravity' | 'other'

export type AgentRunStatus = 'starting' | 'working' | 'waiting' | 'idle' | 'done' | 'error' | 'gone' | 'other'

/** Something a run waits on a person for. */
export interface AgentRunRequest {
  id: string
  kind: 'approval' | 'question' | 'input' | 'other'
  /** The question or command, when its source gives one (screen recognition never does). */
  prompt?: string
  options?: AgentQuestionOption[]
  /** "screen"; later "hooks", "acp", "report". */
  source: string
  created_at_ms: number
  /** When a person's answer was typed in; the request stays open until the agent moves on. */
  answer_sent_at_ms?: number
}

/** One agent process's life in one terminal. */
export interface AgentRunInfo {
  id: string
  machine_id: string
  terminal_id?: string
  agent: RunAgent
  cwd: string
  status: AgentRunStatus
  /** The open request, while the run is waiting. */
  request?: AgentRunRequest
  /** From the agent's task list, when its hooks report it. */
  progress?: { done: number; total: number; current?: string }
  /** The latest note, blocked or finished report from the agent itself. */
  report?: { kind: 'note' | 'blocked' | 'check' | 'finished' | 'other'; text: string; link?: string; at_ms: number }
  /** The name it was started with (`POST /api/agent-runs`). */
  label?: string
  /** The starter's own reference (an issue, a task). */
  external_ref?: string
  /** What the agent calls its session while it runs: its terminal's title as the agent set it. */
  title?: string
  /** The run that started this one (an orchestration worker's parent). */
  parent_run_id?: string
  /** The multi-agent orchestration this run belongs to. */
  orchestration_id?: string
  started_at_ms: number
  updated_at_ms: number
  ended_at_ms?: number
}

/** The agent's own permission mode for a started run; auto goes ahead without asking (Claude auto, Codex --yolo). */
export type AgentPermissionMode = 'ask' | 'accept_edits' | 'plan' | 'auto'

/** `POST /api/agent-runs`: the Hub builds the command; it never takes a command line. */
export interface StartAgentRun {
  machine_id: string
  agent: 'claude' | 'codex' | 'antigravity'
  cwd: string
  /** Its first message, passed as one argument. */
  prompt?: string
  label?: string
  external_ref?: string
  /** Omitted: the agent's own settings decide. `plan` is Claude only. */
  permission_mode?: AgentPermissionMode
  /** Must hold the machine's control lease. */
  device_id?: string
  /**
   * Branch off the conversation in this terminal (same machine): Claude Code and Codex
   * start as a copy of its session and the original goes on untouched. Hub 0.54+.
   */
  fork_of?: string
  /** Put the new terminal's tab in this Space (must be yours). Omitted: the Default Space. */
  space_id?: string
  /** The terminal is adopted as a Bot right after: Claude gets its dossier through hooks. */
  bot?: boolean
  /** Start in a fresh git worktree beside the repo (`<repo>-bot-<slug>`, branch `bot/<slug>`); the folder must be in a git repo. */
  worktree?: boolean
  /** The Bot is a manager: Claude and Codex are held back from editing files and running commands other than `offdesk`. */
  manager?: boolean
  /** Optional model ID to launch the agent CLI with (`--model <id>`). */
  model?: string
  /** Optional reasoning effort level (`low`, `medium`, `high`, `xhigh`, `max`). */
  effort?: string
}

export interface StartedAgentRun {
  run: AgentRunInfo
  terminal: TerminalInfo
}

/** What an API token may do; `full` is everything, the `runs:*` scopes reach agent runs only. */
export type TokenScope = 'runs:read' | 'runs:answer' | 'runs:approve' | 'runs:start' | 'runs:message' | 'full'

/** How much of a run a scoped token sees; terminal output never. */
export type ContentLevel = 'metadata' | 'requests' | 'notes' | 'conversation'

/** A scoped token's scopes and limits (none on a token: full access). */
export interface TokenAccess {
  scopes: TokenScope[]
  /** Omitted: every machine except production ones. */
  machines?: string[]
  include_production?: boolean
  /** Where `runs:start` may start agents; required with it. */
  dirs?: string[]
  agents?: RunAgent[]
  content?: ContentLevel
  max_starts_per_hour?: number
  max_answers_per_hour?: number
}

/** One selectable model reported directly by a coding agent CLI on a machine. */
export interface AgentModelOption {
  id: string
  label: string
  short_label?: string
  efforts?: string[]
  default_effort?: string
}

/** `GET /api/machines/{id}/agents`: the coding agent CLIs a machine found. */
export interface InstalledAgent {
  agent: RunAgent
  version?: string
  models?: AgentModelOption[]
}

/** One rate-limit / quota window for a coding agent's LLM account. */
export interface ModelUsageBucket {
  id: string
  label: string
  remaining_percent: number
  group?: string
  window?: string
  resets_at?: string
}

/** Remaining LLM quota snapshot for one coding agent CLI on a machine. */
export interface ProviderModelUsage {
  agent: RunAgent
  account?: string
  plan?: string
  buckets: ModelUsageBucket[]
  credits_balance?: string
  source?: string
  error?: string
  updated_at_ms?: number
  cli_version?: string
  latest_cli_version?: string
  active_session_count?: number
}

/** Aggregated LLM remaining usage snapshot reported by one machine. */
export interface MachineModelUsage {
  providers: ProviderModelUsage[]
  collected_at_ms: number
}

/** `GET /api/machines/usage`: per-machine remaining LLM usage snapshot. */
export interface MachineModelUsageSnapshot {
  machine_id: string
  machine_name: string
  online: boolean
  node_version?: string
  usage?: MachineModelUsage
}

export type UpgradeStage =
  | 'downloading'
  | 'installing'
  | 'restarting'
  | 'completed'
  | 'failed'

export interface HubVersionInfo {
  hub: string
  latest: string | null
  update_available: boolean
  /** Present when the desktop app manages the hub's binaries (hub 0.57+):
   *  they follow Hub releases on their own. */
  managed?: ManagedHubInfo
}

/** How an update of the app-managed hub and node binaries ended
 *  (offdesk_protocol::managed::Outcome). */
export interface ManagedUpdateOutcome {
  from: string
  to: string
  source: 'auto' | 'manual' | 'app'
  result: 'ok' | 'failed' | 'rolled_back'
  error: string | null
  /** Unix seconds. */
  at: number
}

export interface ManagedHubInfo {
  auto_follow: boolean
  updating: boolean
  last: ManagedUpdateOutcome | null
}

export interface UpgradeAcceptedResponse {
  ok: boolean
  target_version: string
  mode: string
  request_id: string
}

// ── Agent sessions (ACP) — mirrors crates/protocol/src/lib.rs ──

export type AgentKind = "claude" | "codex" | "antigravity" | "grok" | "kimi"

export type AgentSessionStatus =
  | "starting"
  | "working"
  | "asked"
  | "idle"
  | "error"
  | "disconnected"

/** One model an agent session can run on (mirrors AgentModelInfo in Rust). */
export interface AgentModelInfo {
  model_id: string
  name: string
  description?: string | null
}

export interface AgentSessionInfo {
  id: string
  machine_id: string
  agent_kind: AgentKind
  cwd: string
  /** Agent/user visible title; defaults to the last path segment of `cwd`. */
  title: string
  status: AgentSessionStatus
  auto_run: boolean
  /** Set once session/new returns; needed for resume. */
  acp_session_id?: string | null
  workspace_group_id?: string | null
  /** Models this session can switch between; empty/missing = unsupported. */
  available_models?: AgentModelInfo[]
  /** The model currently in use, if the agent reported one. */
  current_model_id?: string | null
  last_event_seq: number
  created_at_ms: number
}

export interface AgentQuestionOption {
  id: string
  label: string
  detail?: string | null
}

export interface BackgroundWorkItem {
  id: string
  /** `"subagent" | "task" | "cron" | "timer" | "thread"` */
  kind: string
  label: string
  /** `"running" | "idle" | "completed" | "failed"` */
  status: string
  started_at_ms?: number | null
  detail?: string | null
}

/** Normalized ACP session updates; the hub persists them as the event log. */
export type AgentEvent =
  | { type: "user_message"; text: string }
  | { type: "agent_message_chunk"; text: string }
  | { type: "thought_chunk"; text: string }
  | {
      type: "tool_call"
      tool_call_id: string
      title: string
      kind?: string | null
      status: string
    }
  | {
      type: "tool_call_update"
      tool_call_id: string
      status?: string | null
      content?: string | null
    }
  | { type: "plan"; entries_json: string }
  | {
      type: "question"
      request_id: string
      prompt: string
      options: AgentQuestionOption[]
    }
  | { type: "question_resolved"; request_id: string }
  | { type: "turn_ended"; stop_reason: string }
  | { type: "error"; message: string }
  | { type: "background_work"; items: BackgroundWorkItem[] }

export interface ResourceStats {
  cpu_percent: number
  memory_total: number
  memory_used: number
  swap_total?: number
  swap_used?: number
  disks: DiskInfo[]
}

export type BotSleepState = 'active' | 'hibernating' | 'hibernated' | 'waking' | 'wake_failed'

// ── Hub → Machine messages (discriminated union on "type") ──

export type HubToMachine =
  | HubToMachine.CreateTerminal
  | HubToMachine.DestroyTerminal
  | HubToMachine.TerminalInput
  | HubToMachine.TerminalResize
  | HubToMachine.FsListDir
  | HubToMachine.ImagePaste
  | HubToMachine.Ping

export namespace HubToMachine {
  export interface CreateTerminal {
    type: 'create_terminal'
    request_id: string
    cwd: string
    cols: number
    rows: number
  }

  export interface DestroyTerminal {
    type: 'destroy_terminal'
    terminal_id: string
  }

  export interface TerminalInput {
    type: 'terminal_input'
    terminal_id: string
    data: string
  }

  export interface TerminalResize {
    type: 'terminal_resize'
    terminal_id: string
    cols: number
    rows: number
  }

  export interface FsListDir {
    type: 'fs_list'
    request_id: string
    path: string
  }

  export interface ImagePaste {
    type: 'image_paste'
    terminal_id: string
    /** Base64-encoded image data */
    data: string
    /** MIME type (e.g. "image/png") */
    mime: string
    /** Suggested filename */
    filename: string
  }

  export interface Ping {
    type: 'ping'
  }
}

// ── Machine → Hub messages (discriminated union on "type") ──

export type MachineToHub =
  | MachineToHub.Register
  | MachineToHub.TerminalCreated
  | MachineToHub.TerminalCreateError
  | MachineToHub.TerminalDestroyed
  | MachineToHub.TerminalOutput
  | MachineToHub.FsListResult
  | MachineToHub.FsListError
  | MachineToHub.ResourceStatsMessage
  | MachineToHub.Pong

export namespace MachineToHub {
  export interface Register {
    type: 'register'
    machine_id: string
    name: string
    os: string
    home_dir: string
  }

  export interface TerminalCreated {
    type: 'terminal_created'
    request_id: string
    terminal_id: string
    title: string
    cwd: string
    cols: number
    rows: number
  }

  export interface TerminalCreateError {
    type: 'terminal_create_error'
    request_id: string
    error: string
  }

  export interface TerminalDestroyed {
    type: 'terminal_destroyed'
    terminal_id: string
  }

  export interface TerminalOutput {
    type: 'terminal_output'
    terminal_id: string
    data: string
  }

  export interface FsListResult {
    type: 'fs_list_result'
    request_id: string
    entries: DirEntry[]
  }

  export interface FsListError {
    type: 'fs_list_error'
    request_id: string
    error: string
  }

  export interface ResourceStatsMessage {
    type: 'resource_stats'
    stats: ResourceStats
  }

  export interface Pong {
    type: 'pong'
  }
}

// ── Browser-facing events (Hub → Browser via events WebSocket) ──

export type BrowserEvent =
  | BrowserEvent.MachineOnline
  | BrowserEvent.MachineOffline
  | BrowserEvent.MachineRemoved
  | BrowserEvent.TerminalCreated
  | BrowserEvent.TerminalUpdated
  | BrowserEvent.TerminalResized
  | BrowserEvent.TerminalDestroyed
  | BrowserEvent.TerminalReachableChanged
  | BrowserEvent.WorkspaceGroupCreated
  | BrowserEvent.WorkspaceGroupUpdated
  | BrowserEvent.WorkspaceGroupDeleted
  | BrowserEvent.SpaceCreated
  | BrowserEvent.SpaceUpdated
  | BrowserEvent.SpaceDeleted
  | BrowserEvent.WorkspaceLayoutUpdated
  | BrowserEvent.MachineStats
  | BrowserEvent.MachineModelUsage
  | BrowserEvent.MachineUpgradeProgress
  | BrowserEvent.HubUpgradeProgress
  | BrowserEvent.ModeChanged
  | BrowserEvent.AgentSessionCreated
  | BrowserEvent.AgentSessionUpdated
  | BrowserEvent.AgentSessionDestroyed
  | BrowserEvent.AgentSessionEvent
  | BrowserEvent.AgentSessionSeen
  | BrowserEvent.AgentBrowserCreated
  | BrowserEvent.AgentBrowserUpdated
  | BrowserEvent.AgentBrowserDestroyed
  | BrowserEvent.AgentRunUpdated
  | BrowserEvent.DraftCreated
  | BrowserEvent.DraftUpdated
  | BrowserEvent.DraftDeleted
  | BrowserEvent.TodoCreated
  | BrowserEvent.TodoUpdated
  | BrowserEvent.TodoDeleted
  | BrowserEvent.BotSleepStateChanged

export namespace BrowserEvent {
  export interface MachineOnline {
    type: 'machine_online'
    machine: MachineInfo
  }

  export interface MachineOffline {
    type: 'machine_offline'
    machine_id: string
  }

  export interface MachineRemoved {
    type: 'machine_removed'
    machine_id: string
  }

  export interface TerminalCreated {
    type: 'terminal_created'
    terminal: TerminalInfo
  }

  export interface TerminalUpdated {
    type: 'terminal_updated'
    terminal: TerminalInfo
  }

  export interface TerminalResized {
    type: 'terminal_resized'
    terminal: TerminalInfo
  }

  export interface TerminalDestroyed {
    type: 'terminal_destroyed'
    machine_id: string
    terminal_id: string
  }

  export interface TerminalReachableChanged {
    type: 'terminal_reachable_changed'
    machine_id: string
    terminal_id: string
    reachable: boolean
  }

  export interface WorkspaceGroupCreated {
    type: 'workspace_group_created'
    group: WorkspaceGroupInfo
  }

  export interface WorkspaceGroupUpdated {
    type: 'workspace_group_updated'
    group: WorkspaceGroupInfo
  }

  export interface WorkspaceGroupDeleted {
    type: 'workspace_group_deleted'
    machine_id: string
    group_id: string
  }

  export interface SpaceCreated {
    type: 'space_created'
    space: SpaceInfo
  }

  export interface SpaceUpdated {
    type: 'space_updated'
    space: SpaceInfo
  }

  export interface SpaceDeleted {
    type: 'space_deleted'
    space_id: string
  }

  export interface WorkspaceLayoutUpdated {
    type: 'workspace_layout_updated'
    layout: WorkspaceLayoutInfo
  }

  export interface MachineStats {
    type: 'machine_stats'
    machine_id: string
    stats: ResourceStats
  }

  export interface MachineModelUsage {
    type: 'machine_model_usage'
    machine_id: string
    usage: import('./contracts').MachineModelUsage
  }

  export interface MachineUpgradeProgress {
    type: 'machine_upgrade_progress'
    machine_id: string
    target_version: string
    stage: import('./contracts').UpgradeStage
    message?: string
  }

  export interface HubUpgradeProgress {
    type: 'hub_upgrade_progress'
    target_version: string
    stage: import('./contracts').UpgradeStage
    message?: string
  }

  export interface ModeChanged {
    type: 'mode_changed'
    machine_id: string
    controller_device_id: string | null
  }

  export interface AgentSessionCreated {
    type: 'agent_session_created'
    session: AgentSessionInfo
  }

  export interface AgentSessionUpdated {
    type: 'agent_session_updated'
    session: AgentSessionInfo
  }

  export interface AgentSessionDestroyed {
    type: 'agent_session_destroyed'
    session_id: string
  }

  export interface AgentSessionEvent {
    type: 'agent_session_event'
    session_id: string
    seq: number
    event: AgentEvent
  }

  export interface AgentSessionSeen {
    type: 'agent_session_seen'
    session_id: string
    last_seen_seq: number
  }

  export interface AgentBrowserCreated {
    type: 'agent_browser_created'
    browser: AgentBrowserInfo
  }

  export interface AgentBrowserUpdated {
    type: 'agent_browser_updated'
    browser: AgentBrowserInfo
  }

  export interface AgentBrowserDestroyed {
    type: 'agent_browser_destroyed'
    machine_id: string
    browser_id: string
  }

  /** An agent run started, changed status, or ended. */
  export interface AgentRunUpdated {
    type: 'agent_run_updated'
    run: AgentRunInfo
  }

  export interface DraftCreated {
    type: 'draft_created'
    draft: DraftInfo
    /** When true, clients should open and focus this artifact in the live Artifact Stage. */
    present?: boolean
  }

  export interface DraftUpdated {
    type: 'draft_updated'
    draft: DraftInfo
    /** When true, clients should open and focus this artifact in the live Artifact Stage. */
    present?: boolean
  }

  export interface DraftDeleted {
    type: 'draft_deleted'
    draft_id: string
  }

  export interface TodoCreated {
    type: 'todo_created'
    todo: TodoInfo
  }

  export interface TodoUpdated {
    type: 'todo_updated'
    todo: TodoInfo
  }

  export interface TodoDeleted {
    type: 'todo_deleted'
    todo_id: string
  }

  export interface BotSleepStateChanged {
    type: 'bot_sleep_state_changed'
    bot_id: string
    machine_id: string
    terminal_id: string
    sleep_state: BotSleepState
    hibernated_at?: number | null
  }
}

export interface BrowserEventEnvelope {
  seq: number
  event: BrowserEvent
}

export interface EventsPing {
  type: "ping"
  t: number
}

export interface EventsPong {
  type: "pong"
  t: number
}

// ── Auth / persistence types (not in Rust yet) ──

export interface User {
  id: string
  displayName: string
  avatarUrl: string | null
  role: string
}

export interface Bookmark {
  id: string
  machine_id: string
  path: string
  label: string
  sort_order: number
}

export interface LoginResponse {
  token: string
}

export interface CreateRegistrationTokenResponse {
  token: string
  expires_at: number
}

export interface RegisterMachineResponse {
  machineId: string
  machineSecret: string
}

// ── Workspace limits ──

// A tab (a persistent workspace group, or the cwd fallback tab) renders every
// one of its terminals as a split pane on desktop. Past this many the grid is
// squeezed into unusable slivers, so tabs are capped: splits refuse to go over
// it, and terminal creation overflows into a fresh tab instead. Mirrored by
// MAX_PANES_PER_TAB in crates/hub/src/routes/terminals.rs.
export const MAX_PANES_PER_TAB = 4
