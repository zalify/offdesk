import React, {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Bot,
  CheckSquare,
  Columns2,
  FlaskConical,
  Search,
  Sparkles,
  Square,
  SquareTerminal,
  Users,
} from "lucide-react";
import type {
  BotSleepState,
  CloudTaskItem,
  LocalAgentTaskRecord,
  LocalAgentTaskStatus,
  SpaceInfo,
} from "@offdesk/shared";
import { useI18n, type MessageKey } from "@/lib/i18n";
import {
  localTaskRefStore,
  type LocalTaskRefStore,
} from "@/lib/localTaskRefs";
import { detectOS, isTauri, isTauriMobile } from "@/lib/platform";
import {
  clampDrawerWidth,
  readStoredDrawerWidth,
  writeStoredDrawerWidth,
} from "@/lib/drawerResize";
import { cn } from "@/lib/cn";
import {
  closeStackPane,
  enterStackMode,
  openInStack,
  reconcileStackSlots,
  reorderStackPanes,
} from "@/lib/commandGrid";
import { useOdkUiStore } from "@/lib/odkUiStore";
import type { ThreadLiveActivity } from "@/lib/threadLiveActivity";
import {
  createHoverDwellController,
  type HoverDwellController,
} from "@/lib/sidebarHoverPreferences";
import {
  EMPTY_THREAD_FORKS,
  resolveDerivedThreadOwner,
  type ThreadForkMap,
} from "@/lib/threadForks";
import type { CloudTeamMember } from "@/lib/cloudClient";
import {
  ORG_OVERVIEW_SCOPE_ID,
  filterAgentsByUnifiedScope,
  filterThreadsByUnifiedScope,
  type UnifiedSpace,
} from "@/lib/unifiedSpaces";
import {
  resolveBotActiveThreadId,
} from "@/lib/botRuntimeMode";
import type { TerminalBotRuntimeMode } from "@/lib/terminalBotsApi";
import {
  resolvePinnedThreadEntries,
  summarizeAttentionTargets,
} from "@/lib/pinnedUnreadFocus";
import { PrecisionCommandPalette } from "./PrecisionCommandPalette.web";
import { collectAgentThreads, resolveAgentPrimaryThread } from "@/lib/agentThreads";
import { AppTitleBar } from "./AppTitleBar.web";
import { PrecisionAccountMenu } from "./PrecisionAccountMenu.web";
import {
  PrecisionWorkspaceEditDialogs,
  type WorkspaceEditTarget,
} from "./PrecisionWorkspaceEditDialogs.web";
import { useHubPref } from "@/lib/useHubPref";
import { PrecisionSidebar, SIDEBAR_OPEN_PREF_KEY } from "./PrecisionSidebar.web";
import {
  PrecisionMessageColumn,
  useInboxAgentsLayoutChoice,
  useMessageSearch,
  type CreateChoice,
  type MessageSegment,
  type PrecisionMessageColumnProps,
} from "./PrecisionMessageColumn.web";
import type { ImInboxRow } from "@/lib/imInboxModel";
import {
  PrecisionAgentOpsPane,
  PrecisionAgentPage,
  PrecisionBotFatherPane,
} from "./PrecisionAgentPage.web";
import type { BotFatherLaunchRequest } from "./PrecisionBotFatherStudio.web";
import type { TeamOpsTab } from "./PrecisionTeamOpsDashboard.web";
import {
  CreateBotGroupDialog,
  PrecisionBotGroupChat,
} from "./PrecisionBotGroupChat.web";
import { listBotGroups, type BotGroupSummary } from "@/lib/botGroupsApi";
import { odkQueryClient, odkQueryKeys } from "@/lib/queryClient";
import {
  DetailBar,
  AppGround,
  AppMain,
  AppPane,
  AppPaneResizer,
  AppPanes,
  DetailMessage,
  DetailPane,
  DetailTabs,
  AppSheet,
  ListPane,
  type DetailPlace,
  PaneLoading,
  UnstyledAction,
} from "@/components/odk-ui";

import { lazyComponent } from "@/lib/lazyWithReload";
const PrecisionStackedPanes = lazyComponent(() =>
  import("./PrecisionStackedPanes.web").then((m) => ({
    default: m.PrecisionStackedPanes,
  })),
);

export const PRECISION_SIDEBAR_WIDTH = 236;
export const PRECISION_CHAT_COLUMN_WIDTH = 468;
export const PRECISION_CHAT_COLUMN_MIN_WIDTH = 320;
export const PRECISION_STAGE_MIN_WIDTH = 360;
/** Narrower windows have no room for two conversations beside the list. */
const SIDE_BY_SIDE_MIN_WIDTH = 1280;
const CHAT_SPLIT_WIDTH_STORAGE_KEY = "odk:precision:chat-split-width";

export type PrecisionNavItemId = "chat" | "bots" | "tasks" | "docs" | "files";
export type PrecisionPrimaryView = PrecisionNavItemId | "settings";
export type PrecisionStageTab =
  | "summary"
  | "agent"
  | "canvas"
  | "doc"
  | "task"
  | "files"
  | "terminal";

export interface PrecisionAgentMember {
  id: string;
  terminalId: string;
  machineId: string;
  name: string;
  handle?: string;
  role?: string;
  /** Optional 1-level sidebar group within its Space (e.g. "核心中台"). */
  group?: string | null;
  engine?: string | null;
  isManager?: boolean;
  keepAwake?: boolean;
  /** Whether pinned and related notes go into its conversations; undefined when the Hub can't turn it off. */
  injectNotes?: boolean;
  /** Mute all system notifications for this Bot (unread dot still shows). */
  notifyMuted?: boolean;
  /** Send notification when this Bot requests permission/confirmation. */
  notifyOnPermission?: boolean;
  /** Send notification when this Bot finishes a task/turn. */
  notifyOnDone?: boolean;
  /** Send notification when this Bot encounters an error or cannot complete. */
  notifyOnError?: boolean;
  /** Optional calendar due date (`YYYY-MM-DD`). */
  dueAt?: string | null;
  /** Optional short countdown label (<=12 chars). */
  dueLabel?: string | null;
  /** Optional one-line progress/blocker note (<=40 chars). */
  statusText?: string | null;
  /** Real latest message preview text from Hub (`bot.last_text`). */
  lastText?: string | null;
  /** Role of the latest message (`"user"` | `"assistant"`). */
  lastRole?: string | null;
  /** Epoch ms timestamp of the latest message (`bot.last_at`). */
  lastAt?: number | null;
  /** Bot hibernation lifecycle state (`active` | `hibernating` | `hibernated` | `waking` | `wake_failed`). */
  sleepState?: BotSleepState;
  /** Whether the Bot's host machine is currently connected to the Hub. */
  machineOnline?: boolean;
  status: "working" | "waiting" | "idle" | "offline";
  unread?: boolean;
  cwd?: string | null;
  /** Hub Space ID this AI Member belongs to (for project-level Space isolation). */
  spaceId?: string | null;
  /** All 1:N terminal session ids owned by this AI Member (includes primary `terminalId`). */
  sessionIds?: string[];
  /** Optional map of `terminalId -> taskRef` (e.g. `OFF-172`) for task-spawned sessions. */
  sessionTaskRefs?: Record<string, string>;
  /** Optional map of `terminalId -> bound customer/entity memory scope`. */
  sessionScopes?: Record<string, { scopeKey: string; scopeLabel?: string | null }>;
  /** Authoritative live status per terminal session from Hub `agent_runs`. */
  sessionStatuses?: Record<string, "working" | "waiting" | "idle">;
  /** Number of currently running/active sessions under this AI Member. */
  runningCount?: number;
  /** Number of sessions currently waiting for user decision/input. */
  waitingCount?: number;
  /** Number of active external embed assistant sessions bound to this Bot. */
  embedSessionCount?: number;
  /** Number of active scheduled routines configured on this Bot. */
  activeRoutineCount?: number;
  /** Execution channel: `"pty"` (default) or `"structured"` (native headless agent_session). */
  runtimeMode?: TerminalBotRuntimeMode;
  /** Bound native structured `agent_session` ID when `runtimeMode === "structured"`, else null. */
  structuredSessionId?: string | null;
  /** Distinct dormant PTY `terminal_id` suppressed from lists while running in `"structured"` mode. */
  dormantPtyTerminalId?: string | null;
  /** Epoch ms when the Bot was archived; null/undefined while active. */
  archivedAt?: number | null;
}
export type PrecisionRelayMode =
  | "direct"
  | "encrypted"
  | "autoSwitch"
  | "remoteApproval"
  | "offline";

export interface PrecisionRelayStatus {
  machineName: string;
  hubHost?: string | null;
  mode: PrecisionRelayMode;
  latencyMs?: number | null;
}

export interface PrecisionDesktopShellState {
  activeNav: PrecisionPrimaryView;
  activeStageTab: PrecisionStageTab;
  activeThreadId: string | null;
}

export const PRECISION_STAGE_TABS: readonly {
  id: PrecisionStageTab;
  labelKey: MessageKey;
}[] = [
  { id: "doc", labelKey: "stage.doc" },
  { id: "task", labelKey: "stage.task" },
  { id: "files", labelKey: "stage.files" },
  { id: "terminal", labelKey: "stage.terminal" },
] as const;

/**
 * The side panel's tabs: the conversation's summary first, then its outputs, files, open
 * tasks (only when there are any) and the agent's profile. On desktop the chat header
 * switches to the terminal, so only phone and foldable (`hideTerminal = false`) list it.
 */
export function effectiveStageTab(
  tab: PrecisionStageTab,
  hasProfile: boolean,
  hideTerminal = true,
): PrecisionStageTab {
  if (tab === "terminal") return hideTerminal ? "doc" : "terminal";
  if (tab === "agent") return hasProfile ? "agent" : "doc";
  if (tab === "canvas") return "doc";
  return tab;
}

/** Tabs listed in the stage's tab bar, in order. */
export function visibleStageTabs(
  shown: PrecisionStageTab,
  hasProfile: boolean,
  hideTerminal = true,
  taskCount = 0,
): PrecisionStageTab[] {
  const tabs: PrecisionStageTab[] = ["summary", "doc", "files"];
  if (taskCount > 0 || shown === "task") tabs.push("task");
  if (hasProfile) tabs.push("agent");
  if (!hideTerminal) tabs.push("terminal");
  return tabs;
}

export function stageTabLabel(tab: PrecisionStageTab, isZh: boolean): string {
  switch (tab) {
    case "summary":
      return isZh ? "摘要" : "Summary";
    case "files":
      return isZh ? "文件" : "Files";
    case "task":
      return isZh ? "任务" : "Tasks";
    case "agent":
      return isZh ? "档案" : "Profile";
    case "terminal":
      return isZh ? "终端" : "Terminal";
    default:
      return isZh ? "产出" : "Outputs";
  }
}

export function createPrecisionShellState(
  initial?: Partial<PrecisionDesktopShellState>,
): PrecisionDesktopShellState {
  return {
    activeNav: initial?.activeNav ?? "chat",
    activeStageTab: initial?.activeStageTab ?? "summary",
    activeThreadId: initial?.activeThreadId ?? null,
  };
}

export function selectPrecisionNav(
  state: PrecisionDesktopShellState,
  nav: PrecisionPrimaryView,
): PrecisionDesktopShellState {
  if (state.activeNav === nav) return state;
  return { ...state, activeNav: nav };
}

export function selectPrecisionStageTab(
  state: PrecisionDesktopShellState,
  tab: PrecisionStageTab,
): PrecisionDesktopShellState {
  if (state.activeStageTab === tab) return state;
  return { ...state, activeStageTab: tab };
}

export function selectPrecisionThread(
  state: PrecisionDesktopShellState,
  threadId: string,
): PrecisionDesktopShellState {
  if (state.activeThreadId === threadId && state.activeNav === "chat") {
    return state;
  }
  return {
    ...state,
    activeNav: "chat",
    activeThreadId: threadId,
  };
}

export function isSplitChatLayout(activeNav: PrecisionPrimaryView): boolean {
  return activeNav === "chat" || activeNav === "bots";
}

export type PrecisionGlobalShortcutAction =
  | "command-palette"
  | "new-chat"
  | "new-task"
  | "quick-terminal";

function isTerminalKeyboardTarget(target: EventTarget | null | undefined): boolean {
  if (!target || typeof target !== "object") return false;
  const el = target as {
    classList?: { contains?: (cls: string) => boolean };
    closest?: (selector: string) => unknown;
  };
  if (el.classList?.contains?.("xterm-helper-textarea")) return true;
  if (
    typeof el.closest === "function" &&
    Boolean(el.closest(".xterm, [data-terminal-surface]"))
  ) {
    return true;
  }
  return false;
}

/**
 * Matches global desktop workbench shortcuts:
 * - `⌘K` / `Ctrl+K` → Command Palette
 * - `⌘N` / `Ctrl+N` → New Chat (`Ctrl+N` yields inside terminal surfaces for readline)
 * - `⌘T` / `Ctrl+T` → New Task (`Ctrl+T` yields inside terminal surfaces for readline)
 */
export function matchPrecisionGlobalShortcut(
  event: Pick<
    KeyboardEvent,
    "key" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey"
  > & {
    repeat?: boolean;
    isComposing?: boolean;
    target?: EventTarget | null;
  },
): PrecisionGlobalShortcutAction | null {
  if (event.isComposing || event.repeat) return null;
  if (event.altKey || event.shiftKey) return null;
  const usesMeta = event.metaKey && !event.ctrlKey;
  const usesCtrl = event.ctrlKey && !event.metaKey;
  if (!usesMeta && !usesCtrl) return null;

  const key = event.key.toLowerCase();
  if (key === "k") return "command-palette";
  // ⌘F / Ctrl+F searches too; Ctrl+F stays the terminal's (forward a character)
  if (key === "f") {
    if (usesCtrl && isTerminalKeyboardTarget(event.target)) return null;
    return "command-palette";
  }
  if (key === "n") {
    if (usesCtrl && isTerminalKeyboardTarget(event.target)) return null;
    return "new-chat";
  }
  if (key === "t") {
    if (usesCtrl && isTerminalKeyboardTarget(event.target)) return null;
    return "new-task";
  }
  if (key === "j") {
    if (usesCtrl && isTerminalKeyboardTarget(event.target)) return null;
    return "quick-terminal";
  }
  if (usesCtrl && key === "`") {
    return "quick-terminal";
  }
  return null;
}

export type PrecisionDotVariant = "run" | "wa" | "ok" | "err" | "idle";

export function resolveThreadDotVariant(
  status: LocalAgentTaskStatus,
): PrecisionDotVariant {
  switch (status) {
    case "in-progress":
      return "run";
    case "in-review":
      return "wa";
    case "done":
      return "ok";
    case "canceled":
    case "not-started":
    default:
      return "idle";
  }
}

export function formatThreadDisplayRef(record: LocalAgentTaskRecord): string {
  return record.cloudBinding?.cloudRef ?? record.ref;
}

import {
  resolveActiveThread,
  resolveStableActiveThread,
  resolveThreadAgent,
  sortActiveThreads,
} from "@/lib/precisionThreadGrouping";

export {
  resolveActiveThread,
  sortActiveThreads,
};

/**
 * Resolve the active thread when viewing a specific Agent's thread view:
 * if `activeThreadId` is transiently absent from `threads` (e.g. while a newly
 * started or waking session is syncing), only fall back to a thread owned by
 * `scopeAgent` — never hijack the view with another Agent's top thread.
 */
export function resolveScopedActiveThread(
  threads: readonly LocalAgentTaskRecord[],
  activeThreadId: string | null | undefined,
  scopeAgent: PrecisionAgentMember | null | undefined,
): LocalAgentTaskRecord | null {
  if (threads.length === 0) return null;
  if (activeThreadId) {
    const exact = threads.find(
      (t) => t.id === activeThreadId || t.ref === activeThreadId,
    );
    if (exact) return exact;
  }
  if (scopeAgent) {
    return resolveAgentPrimaryThread(scopeAgent, threads);
  }
  return threads[0] ?? null;
}

export interface PrecisionDesktopShellProps {
  /** Synced Cloud tasks of every list, for the ⌘K / ⌘F search palette. */
  paletteTasks?: readonly CloudTaskItem[];
  /** Controlled active nav item; omit for uncontrolled internal state. */
  activeNav?: PrecisionPrimaryView;
  defaultNav?: PrecisionPrimaryView;
  onSelectNav?: (nav: PrecisionPrimaryView) => void;
  /** Imperative one-shot request to switch the active primary nav view (e.g., jumping to Tasks after ⌘T creation). */
  focusNavRequest?: { nav: PrecisionPrimaryView; seq: number } | null;

  /** Controlled active right-stage tab when in chat split view. */
  activeStageTab?: PrecisionStageTab;
  defaultStageTab?: PrecisionStageTab;
  defaultStageOpen?: boolean;
  onSelectStageTab?: (tab: PrecisionStageTab) => void;

  /** Controlled active thread id or ODK ref. */
  activeThreadId?: string | null;
  defaultThreadId?: string | null;
  /** Optional controlled pinned thread IDs (defaults to `useOdkUiStore`). */
  pinnedThreadIds?: readonly string[];
  onSelectThread?: (record: LocalAgentTaskRecord) => void;
  /** Called when the user deletes a conversation from the sidebar context menu. */
  onDeleteThread?: (record: LocalAgentTaskRecord) => void;
  onDeleteThreads?: (records: readonly LocalAgentTaskRecord[]) => void;
  /** Called when the user renames a conversation title. */
  onRenameThread?: (record: LocalAgentTaskRecord, nextTitle: string) => void;
  /** Called when the user clicks "+ New chat" in the left sidebar or presses `⌘N`. */
  onNewChat?: () => void;
  /** OFF-194: open a plain shell terminal (no agent) as a new conversation. */
  onNewTerminal?: () => void;
  /** Toggle the floating/docked Quick Shell Terminal drawer (`⌘J` / `Ctrl+\``). */
  onToggleQuickTerminal?: () => void;
  /** Whether the Quick Shell Terminal drawer is currently open. */
  quickTerminalOpen?: boolean;
  /** Called when the user triggers New Task (`⌘T` or Command Palette). */
  onNewTask?: () => void;
  /** Called when the user clicks the circular `+` button at the end of the Agents strip. */
  onNewAgent?: () => void;
  /** Spawn a brand-new conversation nested directly under an Agent in the sidebar. */
  onStartAgentThread?: (
    agent: PrecisionAgentMember,
  ) => Promise<LocalAgentTaskRecord | void> | void;

  /** Slack-style AI Members (Hub TerminalBots) displayed above regular threads. */
  agents?: readonly PrecisionAgentMember[];
  /** True while the initial Hub bootstrap/agents sync is still in flight. */
  hubLoading?: boolean;
  /** The first load isn't in yet: 消息 and the agents say so, not the half there is. */
  listLoading?: boolean;
  /** Live per-thread AI activity map (working/waiting/error) for sidebar loaders & tickers. */
  threadLiveActivityById?: ReadonlyMap<string, ThreadLiveActivity>;
  /** Temporary engine-switch links (child → parent) used to nest chats. */
  threadForks?: ThreadForkMap;
  /** Hub Spaces for isolating agents by project (e.g. ODK, Zalify). */
  spaces?: readonly SpaceInfo[];
  /** Shared Bot Group rooms (when lifted to PrecisionWorkbench to avoid double-fetching). */
  botGroups?: readonly BotGroupSummary[];
  /** Controlled active Bot Group room id. */
  activeBotGroupId?: string | null;
  onSelectBotGroup?: (group: BotGroupSummary) => void;
  onClearBotGroup?: () => void;
  onCreateBotGroup?: () => void;
  onPeekThread?: (threadId: string, fallbackAgentId?: string) => void;
  /** Unified local + Offdesk Cloud spaces (Org → Spaces). */
  unifiedSpaces?: readonly UnifiedSpace[];
  /** Top-level Org display name (e.g. "Zalify" from Better Auth Org or custom HQ name). */
  orgName?: string;
  /** Not known yet: the tile stays empty rather than show a stand-in's initial. */
  orgNameLoading?: boolean;
  /** Show the org layer (组织): only in two or more Cloud orgs (see orgLayer.ts). */
  orgLayer?: boolean;
  orgLogo?: string | null;
  onRenameOrg?: (nextName: string) => void;
  onUploadOrgLogo?: (file: File) => Promise<void>;
  onRemoveOrgLogo?: () => Promise<void>;
  onUploadSpaceLogo?: (space: UnifiedSpace, file: File) => Promise<void>;
  onRemoveSpaceLogo?: (space: UnifiedSpace) => Promise<void>;
  activeSpaceId?: string;
  onSelectSpace?: (spaceId: string) => void;
  /** Create a new Hub Space from Pixel Space. */
  onCreateSpace?: (input: { name: string; color?: string }) => Promise<SpaceInfo | void>;
  onOpenSpaceMembers?: (space: { id: string; name: string }) => void;
  hideStageTerminal?: boolean;
  /** Optional live count badges for the right-side Workspace stage tabs (e.g. Artifacts / Tasks). */
  getStageTabCounts?: (ctx: {
    activeThread: LocalAgentTaskRecord | null;
    activeAgent: PrecisionAgentMember | null;
  }) => Partial<Record<PrecisionStageTab, number>>;
  /** Move an AI Member (Bot) to another Hub Space (null = Default Space). */
  onMoveAgentToSpace?: (agentId: string, spaceId: string | null) => Promise<void>;
  /** Assign or clear a Bot's 1-level sidebar group within its Space. */
  onSetAgentGroup?: (agentId: string, group: string | null) => Promise<void>;
  cloudSignedIn?: boolean;
  onPromoteSpaceToCloud?: (space: UnifiedSpace) => Promise<unknown>;
  cloudTeamMembers?: readonly CloudTeamMember[];
  /** Called when the user selects an AI Member to open its direct chat. */
  onSelectAgent?: (agent: PrecisionAgentMember) => void;
  /** Called when the user marks multiple unread AI Members as read at once. */
  onMarkAllAgentsRead?: (agentIds: readonly string[]) => void;
  /** Called when the user promotes a regular conversation into an AI Member. */
  onAdoptThread?: (record: LocalAgentTaskRecord) => void;
  /** 新建分身 of a chat that has no agent. */
  onBranchThread?: (record: LocalAgentTaskRecord) => void;
  /** 转为主对话, for a side chat. */
  onUnnestThread?: (record: LocalAgentTaskRecord) => void;
  /** Saves the order of a space's agent groups. */
  onUpdateBotGroupOrder?: (spaceId: string, order: string[]) => Promise<void>;
  onHandoffThread?: (record: LocalAgentTaskRecord) => void;
  /** Called when the user archives an AI Member from its context menu. */
  onArchiveAgent?: (
    agent: PrecisionAgentMember,
    options?: { force?: boolean },
  ) => Promise<unknown> | void;
  /** Fork a Bot's clone session into a brand-new independent Agent (Bot). */
  onForkThreadToBot?: (
    record: LocalAgentTaskRecord,
    sourceAgent: PrecisionAgentMember,
  ) => void;
  /** Archived Bots shown in the Team recycle bin. */
  archivedAgents?: readonly PrecisionAgentMember[];
  onLoadArchivedAgents?: () => Promise<void> | void;
  onRestoreAgent?: (agentId: string) => Promise<unknown> | void;
  /** Render-prop for the AI Member dossier (Soul / Rules / Memory) stage. */
  renderAgentDossier?: (ctx: {
    agent: PrecisionAgentMember;
    activeThread: LocalAgentTaskRecord | null;
  }) => ReactNode;
  /** Render-prop for the 1:N AI Member Workspace (Sessions / Tasks / Dossier / Artifacts). */
  renderAgentWorkspace?: (ctx: {
    agent: PrecisionAgentMember;
    initialTab?: "sessions" | "tasks" | "dossier" | "artifacts";
    /** "column": the narrow thread feed kept beside an open thread. */
    layout?: "page" | "column";
    selectedThreadId?: string | null;
    onOpenThread: (record: LocalAgentTaskRecord) => void;
    onEnterThreadMode: () => void;
  }) => ReactNode;

  /** Explicit thread records; when omitted, reads from `taskRefStore` / `localTaskRefStore`. */
  threads?: readonly LocalAgentTaskRecord[];
  taskRefStore?: LocalTaskRefStore;

  /** Bottom Relay status pill data. Defaults to `Mac Studio · Direct 12ms`. */
  relay?: PrecisionRelayStatus;
  onRelayClick?: () => void;
  /** Right of the chat while no stage is open (the first run's phone panel). */
  chatAside?: React.ReactNode;
  /** One row above the sidebar's footer. */
  sidebarNotice?: React.ReactNode;

  /** Command palette (`⌘K`) trigger callback. */
  onOpenCommandPalette?: () => void;
  /** Optional imperative launch request to open @botfather Studio with target bot/mode/context. */
  botFatherLaunch?: BotFatherLaunchRequest | null;

  /** Render-prop slots */
  renderChat?: (ctx: {
    activeThread: LocalAgentTaskRecord | null;
    activeStageTab: PrecisionStageTab;
    onSelectStageTab: (tab: PrecisionStageTab) => void;
    stageOpen: boolean;
    onToggleStage: () => void;
    hideHeader?: boolean;
    /** Where the chat stands: the way back, expanding over the list. */
    place?: DetailPlace;
    onOpenSideBySide?: () => void;
    onUnifiedViewerOpenChange?: (open: boolean) => void;
    closeUnifiedViewerNonce?: number;
  }) => ReactNode;
  /** The 新对话 page, in place of the chat while `newChatOpen` (`useOdkUiStore`). */
  renderNewChat?: (ctx: { place: DetailPlace }) => ReactNode;
  /** The side panel's 摘要 tab. */
  renderChatSummary?: (ctx: { activeThread: LocalAgentTaskRecord }) => ReactNode;
  renderCanvas?: (ctx: { activeThread: LocalAgentTaskRecord | null }) => ReactNode;
  renderTaskDoc?: (ctx: {
    mode: "doc" | "task";
    activeThread: LocalAgentTaskRecord | null;
    surface?: "stage" | "nav";
    /** Given only by the nav page (产出); opens a thread in chat. */
    onOpenThread?: (threadId: string) => void;
  }) => ReactNode;
  renderFiles?: (ctx: {
    activeThread: LocalAgentTaskRecord | null;
    surface: "stage" | "nav";
    /** Given only by the nav page (电脑); opens a thread in chat. */
    onOpenThread?: (threadId: string) => void;
  }) => ReactNode;
  renderTerminal?: (ctx: { activeThread: LocalAgentTaskRecord | null }) => ReactNode;
  renderMultiList?: (ctx: {
    activeThread: LocalAgentTaskRecord | null;
    onOpenThread: (threadId: string) => void;
    onNewTask?: () => void;
    /** A project's name and logo. */
    onEditProject?: (spaceId: string) => void;
  }) => ReactNode;
  renderSettings?: (ctx: { onClose: () => void }) => ReactNode;

  className?: string;
}

const DEFAULT_RELAY_STATUS: PrecisionRelayStatus = {
  machineName: "Mac Studio",
  mode: "direct",
  latencyMs: 12,
};

const SLOT_EMPTY_CLASS =
  "flex flex-1 items-center justify-center p-6 font-mono text-xs text-foreground-muted";

export function PrecisionDesktopShell({
  activeNav: controlledNav,
  defaultNav = "chat",
  onSelectNav,
  focusNavRequest,
  activeStageTab: controlledStageTab,
  defaultStageTab = "summary",
  defaultStageOpen = false,
  onSelectStageTab,
  activeThreadId: controlledThreadId,
  defaultThreadId = null,
  pinnedThreadIds: controlledPinnedThreadIds,
  onSelectThread,
  onDeleteThread,
  onDeleteThreads,
  onRenameThread,
  onNewChat,
  onNewTerminal,
  onToggleQuickTerminal,
  onNewTask,
  onNewAgent,
  onStartAgentThread,
  agents = [],
  hubLoading = false,
  listLoading = false,
  threadLiveActivityById,
  threadForks,
  spaces = [],
  botGroups: providedBotGroups,
  activeBotGroupId: controlledBotGroupId,
  onSelectBotGroup,
  onClearBotGroup,
  onCreateBotGroup,
  onPeekThread,
  unifiedSpaces = [],
  orgName,
  orgNameLoading,
  orgLogo,
  onRenameOrg,
  orgLayer = false,
  onUploadOrgLogo,
  onRemoveOrgLogo,
  onUploadSpaceLogo,
  onRemoveSpaceLogo,
  activeSpaceId: controlledSpaceId,
  onSelectSpace,
  onCreateSpace,
  onOpenSpaceMembers,
  hideStageTerminal = true,
  getStageTabCounts,
  onMoveAgentToSpace,
  onSetAgentGroup,
  cloudSignedIn = false,
  onPromoteSpaceToCloud,
  cloudTeamMembers = [],
  onSelectAgent,
  onMarkAllAgentsRead,
  onAdoptThread,
  onBranchThread,
  onUnnestThread,
  onUpdateBotGroupOrder,
  onHandoffThread,
  onArchiveAgent,
  onForkThreadToBot,
  archivedAgents,
  onLoadArchivedAgents,
  onRestoreAgent,
  renderAgentDossier,
  renderAgentWorkspace,
  threads: providedThreads,
  taskRefStore = localTaskRefStore,
  relay = DEFAULT_RELAY_STATUS,
  onRelayClick,
  chatAside,
  sidebarNotice,
  onOpenCommandPalette,
  botFatherLaunch,
  paletteTasks,
  renderChat,
  renderNewChat,
  renderChatSummary,
  renderCanvas,
  renderTaskDoc,
  renderFiles,
  renderTerminal,
  renderMultiList,
  renderSettings,
  className,
}: PrecisionDesktopShellProps) {
  const { locale, t } = useI18n();
  const isZh = locale === "zh-CN";

  const [stageOpen, setStageOpen] = useState<boolean>(defaultStageOpen);
  const [stageMaximized, setStageMaximized] = useState<boolean>(false);
  const splitContainerRef = useRef<HTMLDivElement | null>(null);
  const splitDragRef = useRef<{ startX: number; startWidth: number } | null>(
    null,
  );
  const [chatSplitWidth, setChatSplitWidth] = useState<number>(
    () =>
      readStoredDrawerWidth(
        CHAT_SPLIT_WIDTH_STORAGE_KEY,
        PRECISION_CHAT_COLUMN_MIN_WIDTH,
      ) ?? PRECISION_CHAT_COLUMN_WIDTH,
  );
  const [resizingSplit, setResizingSplit] = useState<boolean>(false);

  const clampChatSplitWidth = useCallback((requested: number): number => {
    const containerWidth = splitContainerRef.current?.clientWidth ?? 0;
    if (containerWidth <= 0) {
      return Math.max(PRECISION_CHAT_COLUMN_MIN_WIDTH, Math.round(requested));
    }
    return clampDrawerWidth({
      width: requested,
      viewportWidth: containerWidth,
      minWidth: PRECISION_CHAT_COLUMN_MIN_WIDTH,
      maxFraction: 0.72,
      minClearance: PRECISION_STAGE_MIN_WIDTH,
    });
  }, []);

  useEffect(() => {
    if (!stageOpen || stageMaximized) return;
    const handleWindowResize = () => {
      setChatSplitWidth((prev) => clampChatSplitWidth(prev));
    };
    window.addEventListener("resize", handleWindowResize);
    return () => window.removeEventListener("resize", handleWindowResize);
  }, [clampChatSplitWidth, stageMaximized, stageOpen]);

  const handleSplitPointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.button !== 0) return;
      e.preventDefault();
      splitDragRef.current = {
        startX: e.clientX,
        startWidth: chatSplitWidth,
      };
      setResizingSplit(true);
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // ignore if pointer capture is unavailable
      }
    },
    [chatSplitWidth],
  );

  const handleSplitPointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const drag = splitDragRef.current;
      if (!drag) return;
      const next = clampChatSplitWidth(
        drag.startWidth + (e.clientX - drag.startX),
      );
      setChatSplitWidth(next);
    },
    [clampChatSplitWidth],
  );

  const finishSplitDrag = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!splitDragRef.current) return;
      splitDragRef.current = null;
      setResizingSplit(false);
      try {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch {
        // ignore
      }
      writeStoredDrawerWidth(CHAT_SPLIT_WIDTH_STORAGE_KEY, chatSplitWidth);
    },
    [chatSplitWidth],
  );

  const handleSplitDoubleClick = useCallback(() => {
    const next = clampChatSplitWidth(PRECISION_CHAT_COLUMN_WIDTH);
    setChatSplitWidth(next);
    writeStoredDrawerWidth(CHAT_SPLIT_WIDTH_STORAGE_KEY, null);
  }, [clampChatSplitWidth]);

  const handleSplitKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      const step = e.shiftKey ? 48 : 24;
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        const next = clampChatSplitWidth(chatSplitWidth - step);
        setChatSplitWidth(next);
        writeStoredDrawerWidth(CHAT_SPLIT_WIDTH_STORAGE_KEY, next);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        const next = clampChatSplitWidth(chatSplitWidth + step);
        setChatSplitWidth(next);
        writeStoredDrawerWidth(CHAT_SPLIT_WIDTH_STORAGE_KEY, next);
      } else if (e.key === "Home") {
        e.preventDefault();
        handleSplitDoubleClick();
      }
    },
    [chatSplitWidth, clampChatSplitWidth, handleSplitDoubleClick],
  );
  const [paletteOpen, setPaletteOpen] = useState<boolean>(false);
  const selectedAgentId = useOdkUiStore((s) => s.selectedAgentId);
  const setSelectedAgentId = useOdkUiStore((s) => s.setSelectedAgentId);
  const storePinnedThreadIds = useOdkUiStore((s) => s.pinnedThreadIds);
  const pinnedThreadIds = controlledPinnedThreadIds ?? storePinnedThreadIds;
  const togglePinThread = useOdkUiStore((s) => s.togglePinThread);
  const reorderPinnedThreads = useOdkUiStore((s) => s.reorderPinnedThreads);
  const commandGridMode = useOdkUiStore((s) => s.commandGridMode);
  const commandGridSlotIds = useOdkUiStore((s) => s.commandGridSlotIds);
  const commandGridFocusedSlot = useOdkUiStore((s) => s.commandGridFocusedSlot);
  const setCommandGridState = useOdkUiStore((s) => s.setCommandGridState);
  const [agentViewMode, setAgentViewMode] = useState<
    "office" | "workspace" | "thread" | "group"
  >("office");
  // In the office view: the page of the agent picked in the list, or the Ops dashboard
  const [agentPane, setAgentPane] = useState<string>("");
  const [internalBotGroupId, setInternalBotGroupId] = useState<string | null>(
    null,
  );
  const [internalCreateBotGroupOpen, setInternalCreateBotGroupOpen] =
    useState(false);
  const selectedBotGroupId =
    controlledBotGroupId !== undefined
      ? controlledBotGroupId
      : internalBotGroupId;
  const clearBotGroup = useCallback(() => {
    if (controlledBotGroupId === undefined) {
      setInternalBotGroupId(null);
    }
    onClearBotGroup?.();
  }, [controlledBotGroupId, onClearBotGroup]);
  const openCreateBotGroup = useCallback(() => {
    if (onCreateBotGroup) {
      onCreateBotGroup();
    } else {
      setInternalCreateBotGroupOpen(true);
    }
  }, [onCreateBotGroup]);
  const [internalSpaceId, setInternalSpaceId] = useState<string>(
    ORG_OVERVIEW_SCOPE_ID,
  );
  const activeOfficeSpaceId = controlledSpaceId ?? internalSpaceId;
  const handleSelectOfficeSpace = useCallback(
    (next: string) => {
      if (controlledSpaceId === undefined) {
        setInternalSpaceId(next);
      }
      onSelectSpace?.(next);
    },
    [controlledSpaceId, onSelectSpace],
  );
  const [agentWorkspaceInitialTab, setAgentWorkspaceInitialTab] = useState<
    "sessions" | "tasks" | "dossier" | "artifacts"
  >("sessions");

  const [internalState, setInternalState] = useState<PrecisionDesktopShellState>(
    () =>
      createPrecisionShellState({
        activeNav: defaultNav,
        activeStageTab: defaultStageTab,
        activeThreadId: defaultThreadId,
      }),
  );

  const activeNav = controlledNav ?? internalState.activeNav;

  useEffect(() => {
    if (!focusNavRequest?.seq) return;
    setInternalState((prev) => selectPrecisionNav(prev, focusNavRequest.nav));
    onSelectNav?.(focusNavRequest.nav);
  }, [focusNavRequest?.nav, focusNavRequest?.seq, onSelectNav]);
  const activeStageTab = controlledStageTab ?? internalState.activeStageTab;
  const activeThreadId =
    controlledThreadId !== undefined
      ? controlledThreadId
      : internalState.activeThreadId;

  const storeSnapshot = useSyncExternalStore(
    taskRefStore.subscribe,
    taskRefStore.getSnapshot,
    taskRefStore.getSnapshot,
  );

  const sortedThreads = useMemo(
    () => sortActiveThreads(providedThreads ?? storeSnapshot),
    [providedThreads, storeSnapshot],
  );

  const [savedSidebarOpen, saveSidebarOpen] = useHubPref(SIDEBAR_OPEN_PREF_KEY);
  const sidebarOpen = savedSidebarOpen === "1";
  const [messageSegment, setMessageSegment] = useState<MessageSegment>("chat");
  const messageSearch = useMessageSearch();
  // 消息 was tapped again: its list is what should show
  const jumpSeq = useOdkUiStore((state) => state.inboxJumpSeq);
  const [seenJumpSeq, setSeenJumpSeq] = useState(jumpSeq);
  if (seenJumpSeq !== jumpSeq) {
    setSeenJumpSeq(jumpSeq);
    setMessageSegment("chat");
  }
  const locateSeq = useOdkUiStore((state) => state.inboxLocateSeq);
  const [seenLocateSeq, setSeenLocateSeq] = useState(locateSeq);
  if (seenLocateSeq !== locateSeq) {
    setSeenLocateSeq(locateSeq);
    setMessageSegment("chat");
  }

  const feishuInboxHoverRef = useRef<HoverDwellController | null>(null);
  if (!feishuInboxHoverRef.current) {
    feishuInboxHoverRef.current = createHoverDwellController();
  }
  useEffect(() => {
    return () => {
      feishuInboxHoverRef.current?.cancel();
    };
  }, []);

  const pinnedEntries = useMemo(
    () =>
      resolvePinnedThreadEntries({
        pinnedThreadIds,
        threads: sortedThreads,
        agents,
        threadLiveActivityById,
      }),
    [pinnedThreadIds, sortedThreads, agents, threadLiveActivityById],
  );

  const attentionSummary = useMemo(
    () =>
      summarizeAttentionTargets({
        pinnedEntries,
        agents,
        threads: sortedThreads,
        threadLiveActivityById,
      }),
    [pinnedEntries, agents, sortedThreads, threadLiveActivityById],
  );

  const feishuChatBadgeCount = useMemo(() => {
    const agentAttention = agents.filter(
      (a) => a.unread || a.status === "waiting" || (a.waitingCount ?? 0) > 0,
    ).length;
    return Math.max(attentionSummary.total, agentAttention);
  }, [agents, attentionSummary.total]);

  const agentByTerminalId = useMemo(() => {
    const direct = new Map<string, PrecisionAgentMember>();
    for (const a of agents) {
      if (a.structuredSessionId) direct.set(a.structuredSessionId, a);
      if (a.terminalId) direct.set(a.terminalId, a);
      for (const sid of a.sessionIds ?? []) {
        if (sid) direct.set(sid, a);
      }
    }
    const forks = threadForks ?? EMPTY_THREAD_FORKS;
    if (forks.size === 0) return direct;
    const map = new Map(direct);
    for (const childId of forks.keys()) {
      if (map.has(childId)) continue;
      const owner = resolveDerivedThreadOwner(childId, direct, forks);
      if (owner) map.set(childId, owner);
    }
    return map;
  }, [agents, threadForks]);

  const scopedAgents = useMemo(
    () => filterAgentsByUnifiedScope(agents, activeOfficeSpaceId, unifiedSpaces),
    [activeOfficeSpaceId, agents, unifiedSpaces],
  );

  const activeGroupSpaceId = useMemo(() => {
    if (activeOfficeSpaceId === ORG_OVERVIEW_SCOPE_ID) return null;
    const found = unifiedSpaces.find((sp) => sp.id === activeOfficeSpaceId);
    return found?.localSpaceId ?? null;
  }, [activeOfficeSpaceId, unifiedSpaces]);

  const botGroupsQuery = useQuery(
    {
      queryKey: odkQueryKeys.hubBotGroups(activeGroupSpaceId),
      queryFn: ({ signal }) => listBotGroups(activeGroupSpaceId, signal),
      enabled:
        providedBotGroups === undefined &&
        (activeNav === "bots" || activeNav === "chat"),
      staleTime: 10_000,
      retry: false,
    },
    odkQueryClient,
  );
  const botGroups: readonly BotGroupSummary[] =
    providedBotGroups !== undefined
      ? providedBotGroups
      : Array.isArray(botGroupsQuery.data)
        ? botGroupsQuery.data
        : [];

  const regularThreads = useMemo(
    () =>
      filterThreadsByUnifiedScope(
        sortedThreads,
        activeOfficeSpaceId,
        agents,
        unifiedSpaces,
      ),
    [activeOfficeSpaceId, agents, sortedThreads, unifiedSpaces],
  );

  const selectedAgentRecord = useMemo(
    () =>
      selectedAgentId
        ? (agents.find((a) => a.id === selectedAgentId) ?? null)
        : null,
    [agents, selectedAgentId],
  );

  const lastResolvedActiveThreadRef = useRef<LocalAgentTaskRecord | null>(null);
  const activeThread = useMemo(() => {
    const scopeThreads =
      activeNav === "bots" && agentViewMode === "thread" && selectedAgentRecord
        ? collectAgentThreads(selectedAgentRecord, sortedThreads)
        : undefined;
    const resolved = resolveStableActiveThread({
      threads: sortedThreads,
      activeThreadId,
      lastResolvedThread: lastResolvedActiveThreadRef.current,
      scopeThreads,
    });
    if (
      resolved &&
      activeThreadId &&
      (resolved.id === activeThreadId || resolved.ref === activeThreadId)
    ) {
      lastResolvedActiveThreadRef.current = resolved;
    } else if (!activeThreadId) {
      lastResolvedActiveThreadRef.current = resolved;
    }
    return resolved;
  }, [
    activeNav,
    activeThreadId,
    agentViewMode,
    selectedAgentRecord,
    sortedThreads,
  ]);

  // Keep selectedAgentId aligned with the owner of an explicitly opened thread
  // when in agent thread view so breadcrumb and scoped fallback never diverge.
  useEffect(() => {
    if (activeNav !== "bots" || agentViewMode !== "thread" || !activeThread) {
      return;
    }
    const owner = agentByTerminalId.get(activeThread.id);
    if (owner && owner.id !== selectedAgentId) {
      setSelectedAgentId(owner.id);
    }
  }, [
    activeNav,
    activeThread,
    agentByTerminalId,
    agentViewMode,
    selectedAgentId,
    setSelectedAgentId,
  ]);

  const activeAgent = useMemo(
    () =>
      resolveThreadAgent(activeThread, agentByTerminalId, agents, selectedAgentId),
    [activeThread, agentByTerminalId, agents, selectedAgentId],
  );
  const hasStageProfile = Boolean(activeAgent && renderAgentDossier);
  const shownStageTab = effectiveStageTab(
    activeStageTab,
    hasStageProfile,
    hideStageTerminal,
  );

  const workspaceAgent = useMemo(() => {
    if (selectedAgentRecord) return selectedAgentRecord;
    return activeAgent ?? agents[0] ?? null;
  }, [activeAgent, agents, selectedAgentRecord]);

  const workspaceAgentThreads = useMemo(
    () =>
      workspaceAgent ? collectAgentThreads(workspaceAgent, sortedThreads) : [],
    [sortedThreads, workspaceAgent],
  );

  // In thread view, the breadcrumb must always name the actual owner of
  // `activeThread` so a stale `selectedAgentId` never renders `← Agent A / Agent B's chat`.

  const handleSelectNav = useCallback(
    (nav: PrecisionPrimaryView) => {
      if (controlledNav === undefined) {
        setInternalState((prev) => selectPrecisionNav(prev, nav));
      }
      useOdkUiStore.getState().setActiveNav(nav);
      onSelectNav?.(nav);
      if (nav === "bots") {
        clearBotGroup();
        setAgentViewMode("office");
      }
    },
    [clearBotGroup, controlledNav, onSelectNav],
  );

  useEffect(() => {
    const onGlobalKeyDown = (e: KeyboardEvent) => {
      const action = matchPrecisionGlobalShortcut(e);
      if (!action) return;
      if (action === "command-palette") {
        // An editor with its own find (⌘F) already took the key
        if (e.defaultPrevented) return;
        e.preventDefault();
        if (onOpenCommandPalette) {
          onOpenCommandPalette();
        } else {
          setPaletteOpen((prev) => !prev);
        }
        return;
      }
      if (action === "new-chat" && onNewChat) {
        e.preventDefault();
        setPaletteOpen(false);
        onNewChat();
        handleSelectNav("chat");
        return;
      }
      if (action === "new-task") {
        e.preventDefault();
        setPaletteOpen(false);
        if (onNewTask) {
          onNewTask();
        } else {
          handleSelectNav("tasks");
        }
        return;
      }
      if (action === "quick-terminal") {
        if (onToggleQuickTerminal) {
          e.preventDefault();
          setPaletteOpen(false);
          onToggleQuickTerminal();
        } else if (onNewTerminal) {
          e.preventDefault();
          setPaletteOpen(false);
          onNewTerminal();
        }
      }
    };
    window.addEventListener("keydown", onGlobalKeyDown);
    return () => window.removeEventListener("keydown", onGlobalKeyDown);
  }, [
    handleSelectNav,
    onNewChat,
    onNewTask,
    onNewTerminal,
    onOpenCommandPalette,
    onToggleQuickTerminal,
  ]);

  const [closeUnifiedViewerNonce, setCloseUnifiedViewerNonce] = useState(0);
  const stageOpenRef = useRef(stageOpen);
  stageOpenRef.current = stageOpen;

  const handleSelectStageTab = useCallback(
    (tab: PrecisionStageTab) => {
      if (!stageOpenRef.current) {
        setCloseUnifiedViewerNonce((n) => n + 1);
      }
      setStageOpen(true);
      if (controlledStageTab === undefined) {
        setInternalState((prev) => selectPrecisionStageTab(prev, tab));
      }
      onSelectStageTab?.(tab);
    },
    [controlledStageTab, onSelectStageTab],
  );

  const handleToggleStage = useCallback(() => {
    if (stageOpenRef.current) {
      setStageOpen(false);
      setStageMaximized(false);
    } else {
      setStageOpen(true);
      setCloseUnifiedViewerNonce((n) => n + 1);
    }
  }, []);

  const handleUnifiedViewerOpenChange = useCallback((open: boolean) => {
    if (open) {
      setStageOpen(false);
      setStageMaximized(false);
    }
  }, []);

  const sortedThreadIdSet = useMemo(
    () => new Set(sortedThreads.map((t) => t.id)),
    [sortedThreads],
  );
  const reconciledGridSlots = useMemo(
    () =>
      reconcileStackSlots({
        slotIds: commandGridSlotIds,
        validThreadIds: sortedThreadIdSet,
        activeThreadId: activeThread?.id ?? null,
      }),
    [activeThread?.id, commandGridSlotIds, sortedThreadIdSet],
  );

  const handleToggleStackMode = useCallback(() => {
    if (commandGridMode === "stack") {
      setCommandGridState({
        mode: "single",
        slotIds: activeThread ? [activeThread.id] : [],
        focusedSlot: 0,
      });
      return;
    }
    const next = enterStackMode({
      currentSlotIds: commandGridSlotIds,
      activeThreadId: activeThread?.id ?? null,
      pinnedThreadIds,
      threads: sortedThreads,
    });
    setCommandGridState({
      mode: "stack",
      slotIds: next.slotIds,
      focusedSlot: next.focusedSlot,
    });
    if (activeNav === "bots" && agentViewMode !== "thread") {
      setAgentViewMode("thread");
    }
    if (stageOpen) {
      setStageOpen(false);
      setStageMaximized(false);
    }
  }, [
    activeNav,
    activeThread,
    agentViewMode,
    commandGridMode,
    commandGridSlotIds,
    pinnedThreadIds,
    setCommandGridState,
    sortedThreads,
    stageOpen,
  ]);

  const newChatOpen = useOdkUiStore((s) => s.newChatOpen) && Boolean(renderNewChat);
  const setNewChatOpen = useOdkUiStore((s) => s.setNewChatOpen);
  const handleSelectThread = useCallback(
    (record: LocalAgentTaskRecord) => {
      setNewChatOpen(false);
      clearBotGroup();
      setAgentViewMode("thread");
      const owner = agentByTerminalId.get(record.id);
      if (owner) {
        setSelectedAgentId(owner.id);
      }
      if (commandGridMode === "stack") {
        const nextStack = openInStack({
          slotIds: reconciledGridSlots,
          focusedSlot: commandGridFocusedSlot,
          threadId: record.id,
        });
        setCommandGridState(nextStack);
      }
      if (controlledThreadId === undefined || controlledNav === undefined) {
        setInternalState((prev) => selectPrecisionThread(prev, record.id));
      }
      if (controlledNav !== "chat") {
        onSelectNav?.("chat");
      }
      onSelectThread?.(record);
    },
    [
      agentByTerminalId,
      clearBotGroup,
      commandGridFocusedSlot,
      commandGridMode,
      controlledNav,
      controlledThreadId,
      onSelectNav,
      onSelectThread,
      reconciledGridSlots,
      setCommandGridState,
      setNewChatOpen,
      setSelectedAgentId,
    ],
  );

  // Whatever asked for a new chat, it is on the messages page
  const newChatWasOpen = useRef(newChatOpen);
  useEffect(() => {
    if (newChatOpen && !newChatWasOpen.current) {
      if (activeNav !== "chat") handleSelectNav("chat");
      clearBotGroup();
      setAgentViewMode("thread");
    }
    newChatWasOpen.current = newChatOpen;
  }, [activeNav, clearBotGroup, handleSelectNav, newChatOpen]);

  const handleOpenThreadById = useCallback(
    (threadId: string) => {
      const matched = sortedThreads.find(
        (rec) => rec.id === threadId || rec.ref === threadId,
      );
      if (matched) {
        handleSelectThread(matched);
        return;
      }
      if (controlledThreadId === undefined || controlledNav === undefined) {
        setInternalState((prev) => selectPrecisionThread(prev, threadId));
      }
      onSelectNav?.("chat");
    },
    [controlledNav, controlledThreadId, handleSelectThread, onSelectNav, sortedThreads],
  );

  const handleTriggerCommandPalette = useCallback(() => {
    if (onOpenCommandPalette) {
      onOpenCommandPalette();
    } else {
      setPaletteOpen(true);
    }
  }, [onOpenCommandPalette]);

  const handleSelectAgentClick = useCallback(
    (agent: PrecisionAgentMember) => {
      setNewChatOpen(false);
      setSelectedAgentId(agent.id);
      setAgentWorkspaceInitialTab("sessions");
      // Clicking an Agent jumps straight into its primary conversation
      // (falling back to its most recent thread if the primary isn't loaded yet).
      // Only fall back to the Agent workspace landing screen when it has no threads yet.
      const matched = resolveAgentPrimaryThread(agent, sortedThreads);
      if (matched) {
        if (commandGridMode === "stack") {
          const nextStack = openInStack({
            slotIds: reconciledGridSlots,
            focusedSlot: commandGridFocusedSlot,
            threadId: matched.id,
          });
          setCommandGridState(nextStack);
        }
        setAgentViewMode("thread");
        if (controlledThreadId === undefined) {
          setInternalState((prev) => ({
            ...prev,
            activeNav: "bots",
            activeThreadId: matched.id,
          }));
        }
        onSelectThread?.(matched);
      } else if (renderAgentWorkspace) {
        setAgentViewMode("workspace");
      } else {
        setAgentViewMode("thread");
        const fallbackTid = resolveBotActiveThreadId(agent);
        if (onSelectAgent) {
          onSelectAgent(agent);
        } else if (controlledThreadId === undefined && fallbackTid) {
          setInternalState((prev) => ({
            ...prev,
            activeNav: "bots",
            activeThreadId: fallbackTid,
          }));
        }
      }
      if (controlledNav === undefined) {
        setInternalState((prev) => selectPrecisionNav(prev, "bots"));
      }
      onSelectNav?.("bots");
    },
    [
      commandGridFocusedSlot,
      commandGridMode,
      controlledNav,
      controlledThreadId,
      onSelectAgent,
      onMarkAllAgentsRead,
      onSelectNav,
      onSelectThread,
      reconciledGridSlots,
      renderAgentWorkspace,
      setCommandGridState,
      setSelectedAgentId,
      sortedThreads,
    ],
  );

  const handleOpenAgentProfile = useCallback(
    (agent: PrecisionAgentMember) => {
      setSelectedAgentId(agent.id);
      if (renderAgentWorkspace) {
        setAgentWorkspaceInitialTab("dossier");
        setAgentViewMode("workspace");
        if (controlledNav === undefined) {
          setInternalState((prev) => selectPrecisionNav(prev, "bots"));
        }
        onSelectNav?.("bots");
      } else {
        handleSelectAgentClick(agent);
        handleSelectStageTab("agent");
      }
    },
    [
      controlledNav,
      handleSelectAgentClick,
      handleSelectStageTab,
      onSelectNav,
      renderAgentWorkspace,
      setSelectedAgentId,
    ],
  );

  const handleFeishuSelectAgent = useCallback(
    (agent: PrecisionAgentMember) => {
      setNewChatOpen(false);
      clearBotGroup();
      setSelectedAgentId(agent.id);
      const matched = resolveAgentPrimaryThread(agent, sortedThreads);
      if (matched) {
        setAgentViewMode("thread");
        handleSelectThread(matched);
        return;
      }
      const primaryTid = resolveBotActiveThreadId(agent);
      if (!primaryTid && renderAgentWorkspace) {
        setAgentWorkspaceInitialTab("sessions");
        setAgentViewMode("workspace");
        if (controlledNav === undefined) {
          setInternalState((prev) => selectPrecisionNav(prev, "chat"));
        }
        if (controlledNav !== "chat") {
          onSelectNav?.("chat");
        }
        return;
      }
      setAgentViewMode("thread");
      if (onSelectAgent) {
        onSelectAgent(agent);
      } else if (controlledThreadId === undefined && primaryTid) {
        setInternalState((prev) => ({
          ...prev,
          activeNav: "chat",
          activeThreadId: primaryTid,
        }));
      }
      if (controlledNav !== "chat") {
        onSelectNav?.("chat");
      }
    },
    [
      clearBotGroup,
      controlledNav,
      controlledThreadId,
      handleSelectThread,
      onSelectAgent,
      onSelectNav,
      renderAgentWorkspace,
      setSelectedAgentId,
      sortedThreads,
    ],
  );

  const handleFeishuSelectAgentThread = useCallback(
    (agent: PrecisionAgentMember, record: LocalAgentTaskRecord) => {
      clearBotGroup();
      setAgentViewMode("thread");
      setSelectedAgentId(agent.id);
      handleSelectThread(record);
    },
    [clearBotGroup, handleSelectThread, setSelectedAgentId],
  );

  const handleFeishuSelectBotGroup = useCallback(
    (group: BotGroupSummary) => {
      setNewChatOpen(false);
      if (controlledBotGroupId === undefined) {
        setInternalBotGroupId(group.id);
      }
      onSelectBotGroup?.(group);
      setAgentViewMode("group");
      if (controlledNav === undefined) {
        setInternalState((prev) => selectPrecisionNav(prev, "chat"));
      }
      if (controlledNav !== "chat") {
        onSelectNav?.("chat");
      }
    },
    [controlledBotGroupId, controlledNav, onSelectBotGroup, onSelectNav],
  );

  const handleFeishuHoverRow = useCallback(
    (row: ImInboxRow, buttons: number) => {
      feishuInboxHoverRef.current?.schedule(
        () => {
          if (row.kind === "group" && row.group) {
            handleFeishuSelectBotGroup(row.group);
          } else if (row.agent && row.thread) {
            handleFeishuSelectAgentThread(row.agent, row.thread);
          } else if (row.thread) {
            handleSelectThread(row.thread);
          } else if (row.agent) {
            handleFeishuSelectAgent(row.agent);
          }
        },
        { buttons },
      );
    },
    [
      handleFeishuSelectAgent,
      handleFeishuSelectAgentThread,
      handleFeishuSelectBotGroup,
      handleSelectThread,
    ],
  );

  const handleDeleteThread = useCallback(
    (record: LocalAgentTaskRecord) => {
      if (onDeleteThread) {
        onDeleteThread(record);
      } else {
        taskRefStore.remove(record.id);
      }
    },
    [onDeleteThread, taskRefStore],
  );

  const handleDeleteThreads = useCallback(
    (recordsToDelete: readonly LocalAgentTaskRecord[]) => {
      if (onDeleteThreads) {
        onDeleteThreads(recordsToDelete);
      } else if (onDeleteThread) {
        for (const record of recordsToDelete) {
          onDeleteThread(record);
        }
      } else {
        for (const record of recordsToDelete) {
          taskRefStore.remove(record.id);
        }
      }
    },
    [onDeleteThread, onDeleteThreads, taskRefStore],
  );

  const splitMode = isSplitChatLayout(activeNav);
  const tauriDesktop = isTauri() && !isTauriMobile();
  const isMacTauri = tauriDesktop && detectOS() === "macos";

  const renderStageContent = () => {
    switch (shownStageTab) {
      case "summary":
        return activeThread && renderChatSummary ? (
          renderChatSummary({ activeThread })
        ) : (
          <div className={SLOT_EMPTY_CLASS}>
            {isZh ? "打开一个对话，这里会显示它做到哪了" : "Open a chat to see where it stands"}
          </div>
        );
      case "agent":
        return activeAgent && renderAgentDossier ? (
          renderAgentDossier({ agent: activeAgent, activeThread })
        ) : (
          <div className={SLOT_EMPTY_CLASS}>
            {isZh ? "选择一个 AI 同事查看档案与记忆" : "Select an AI member to view profile & memory"}
          </div>
        );
      case "canvas":
        return renderCanvas ? (
          renderCanvas({ activeThread })
        ) : (
          <div className={SLOT_EMPTY_CLASS}>{t("stage.canvas")}</div>
        );
      case "doc":
        return renderTaskDoc ? (
          renderTaskDoc({ mode: "doc", activeThread, surface: "stage" })
        ) : (
          <div className={SLOT_EMPTY_CLASS}>{t("stage.doc")}</div>
        );
      case "task":
        return renderTaskDoc ? (
          renderTaskDoc({ mode: "task", activeThread, surface: "stage" })
        ) : (
          <div className={SLOT_EMPTY_CLASS}>{t("stage.task")}</div>
        );
      case "files":
        return renderFiles ? (
          renderFiles({ activeThread, surface: "stage" })
        ) : (
          <div className={SLOT_EMPTY_CLASS}>{t("stage.files")}</div>
        );
      case "terminal":
        return renderTerminal ? (
          renderTerminal({ activeThread })
        ) : (
          <div className={SLOT_EMPTY_CLASS}>{t("stage.terminal")}</div>
        );
    }
  };

  // ── The list beside the chat ──────────────────────────────────────────────
  const [opsTabRequest, setOpsTabRequest] = useState<{
    tab: TeamOpsTab;
    seq: number;
  } | null>(null);
  const botFatherSeqRef = useRef(0);
  const lastExternalBotFatherSeqRef = useRef(0);
  const [localBotFatherLaunch, setLocalBotFatherLaunch] =
    useState<BotFatherLaunchRequest | null>(null);
  const pageAgent =
    agentPane === "ops" || agentPane === "botfather"
      ? null
      : (agents.find((agent) => agent.id === agentPane) ?? null);
  /** An agent's page, BotFather Studio, or the Ops dashboard, in place of a conversation. */
  const openAgentPane = (pane: string) => {
    setNewChatOpen(false);
    if (pane !== "ops" && pane !== "botfather") {
      setSelectedAgentId(pane);
    } else {
      setAgentViewMode("office");
    }
    setAgentPane(pane);
    handleSelectNav("bots");
  };
  const openBotFather = (opts?: {
    targetBotId?: string | null;
    botId?: string | null;
    mode?: "debug" | "tidy" | "create" | "ruminate";
    prompt?: string;
    handoffContext?: string[];
  }) => {
    botFatherSeqRef.current += 1;
    setLocalBotFatherLaunch({
      targetBotId: opts?.targetBotId ?? opts?.botId ?? null,
      mode: opts?.mode ?? "debug",
      prompt: opts?.prompt,
      handoffContext: opts?.handoffContext,
      seq: botFatherSeqRef.current,
    });
    setMessageSegment("bots");
    openAgentPane("botfather");
  };
  useEffect(() => {
    const seq = botFatherLaunch?.seq ?? 0;
    if (!seq || seq === lastExternalBotFatherSeqRef.current) return;
    lastExternalBotFatherSeqRef.current = seq;
    setLocalBotFatherLaunch(botFatherLaunch ?? null);
    setMessageSegment("bots");
    setNewChatOpen(false);
    setAgentViewMode("office");
    setAgentPane("botfather");
    handleSelectNav("bots");
  }, [botFatherLaunch, handleSelectNav, setNewChatOpen]);
  const openAgentOpsDebug = () => {
    setOpsTabRequest((prev) => ({ tab: "debug", seq: (prev?.seq ?? 0) + 1 }));
    setMessageSegment("bots");
    openAgentPane("ops");
  };
  const startAgentThread = onStartAgentThread
    ? async (agent: PrecisionAgentMember) => {
        setSelectedAgentId(agent.id);
        const created = await onStartAgentThread(agent);
        if (created) handleSelectThread(created);
      }
    : undefined;
  const openBotGroupId =
    selectedBotGroupId &&
    (agentViewMode === "group" || controlledBotGroupId !== undefined)
      ? selectedBotGroupId
      : null;
  const showingNewChat = newChatOpen && activeNav === "chat";
  const showingChatFromList = activeNav === "chat" && !openBotGroupId && !showingNewChat;
  const activeSpace = unifiedSpaces.find((space) =>
    [space.id, space.localSpaceId, space.cloudListId].includes(activeOfficeSpaceId),
  );
  const agentsLayoutChoice = useInboxAgentsLayoutChoice({
    agentCount: scopedAgents.length,
    enabled: messageSegment === "chat",
  });
  const createChoices: CreateChoice[] = [
    {
      id: "group",
      icon: <Users />,
      label: isZh ? "新建群聊" : "New group chat",
      onSelect: openCreateBotGroup,
    },
    ...(onNewAgent
      ? [
          {
            id: "agent",
            icon: <Sparkles />,
            label: isZh ? "新建智能体" : "New agent",
            onSelect: onNewAgent,
          },
        ]
      : []),
    {
      id: "botfather-create",
      icon: <Sparkles />,
      label: isZh ? "✨ 对话式起草 (@botfather)" : "✨ Draft with @botfather",
      onSelect: () => openBotFather({ mode: "create" }),
    },
    ...(onToggleQuickTerminal || onNewTerminal
      ? [
          {
            id: "terminal",
            icon: <SquareTerminal />,
            label: isZh ? "随手终端" : "Quick terminal",
            shortcut: "⌘J",
            apart: true,
            onSelect: () => {
              if (onToggleQuickTerminal) {
                onToggleQuickTerminal();
              } else if (onNewTerminal) {
                if (activeNav !== "chat") handleSelectNav("chat");
                onNewTerminal();
              }
            },
          },
        ]
      : []),
    ...(onNewTask
      ? [
          {
            id: "task",
            icon: <CheckSquare />,
            label: isZh ? "新建任务" : "New task",
            shortcut: "⌘T",
            apart: !onNewTerminal,
            onSelect: onNewTask,
          },
        ]
      : []),
    {
      id: "agents",
      icon: <Bot />,
      label: isZh ? "管理智能体" : "Manage agents",
      apart: true,
      onSelect: () => setMessageSegment("bots"),
    },
    {
      id: "agent-debug",
      icon: <FlaskConical />,
      label: isZh ? "智能体调试" : "Agent debug",
      onSelect: openAgentOpsDebug,
    },
    ...(agentsLayoutChoice ? [agentsLayoutChoice] : []),
  ];

  const stageTabCounts = getStageTabCounts?.({ activeThread, activeAgent });

  // The Mac window buttons are wider than the rail, so they get a strip of their own
  const macTitleBar = isMacTauri;

  const dragRegionStyle = tauriDesktop
    ? ({ WebkitAppRegion: "drag" } as React.CSSProperties)
    : undefined;
  const noDragRegionStyle = tauriDesktop
    ? ({ WebkitAppRegion: "no-drag" } as React.CSSProperties)
    : undefined;

  // Side by side starts from the chat's ⋯ menu; this bar over the panes ends it
  const showsAgentPage =
    activeNav === "bots" &&
    (agentViewMode !== "thread" ||
      !workspaceAgent ||
      (Boolean(renderAgentWorkspace) && workspaceAgentThreads.length === 0));
  const showsGroupChat =
    activeNav === "chat" && Boolean(openBotGroupId);
  const showStackBar =
    splitMode &&
    Boolean(renderChat) &&
    !showsAgentPage &&
    !showsGroupChat &&
    !showingNewChat &&
    commandGridMode === "stack";

  const [editingWorkspace, setEditingWorkspace] = useState<WorkspaceEditTarget | null>(null);
  const connection = { machineName: relay.machineName, online: relay.mode !== "offline" };
  const accountMenu = (
    <PrecisionAccountMenu
      variant={sidebarOpen ? "named" : "rail"}
      orgName={orgName}
      orgNameLoading={orgNameLoading}
      orgLogo={orgLogo}
      onEditOrg={
        orgLayer && (onRenameOrg || onUploadOrgLogo)
          ? () => setEditingWorkspace({ kind: "org" })
          : undefined
      }
            connection={connection}
      onOpenConnection={onRelayClick}
      onOpenSettings={() => handleSelectNav("settings")}
    />
  );

  const onMessages = activeNav === "chat" || activeNav === "bots";
  const messages: PrecisionMessageColumnProps["messages"] = {
    loading: listLoading,
    threads: regularThreads,
    agents: scopedAgents,
    botGroups,
    pinnedThreadIds,
    threadForks,
    threadLiveActivityById,
    activeThreadId: showingChatFromList ? (activeThread?.id ?? null) : null,
    activeBotGroupId: activeNav === "chat" && !showingNewChat ? openBotGroupId : null,
    selectedAgentId: showingChatFromList ? selectedAgentId : null,
    onSelectThread: (record, agent) =>
      agent ? handleFeishuSelectAgentThread(agent, record) : handleSelectThread(record),
    onSelectAgent: handleFeishuSelectAgent,
    onSelectBotGroup: handleFeishuSelectBotGroup,
    // Passing over the list doesn't take away a page or a message being written
    onHoverRow: showingNewChat || !onMessages ? undefined : handleFeishuHoverRow,
    onHoverLeave: () => feishuInboxHoverRef.current?.cancel(),
    connection,
    onOpenConnection: onRelayClick,
    onTogglePinThread: togglePinThread,
    onReorderPinnedThreads: reorderPinnedThreads,
    onRenameThread,
    onStartAgentThread: startAgentThread,
    onBranchThread,
    onOpenAgentProfile: handleOpenAgentProfile,
    onNewAgent,
    onUnnestThread,
    onForkThreadToBot,
    onAdoptThread,
    onHandoffThread,
    onDeleteThread: handleDeleteThread,
    onDeleteThreads: handleDeleteThreads,
  };
  const messageColumn = (
    <>
      <PrecisionMessageColumn
        segment={messageSegment}
        onSegmentChange={setMessageSegment}
        search={messageSearch}
        searchesEverything
        // The Mac's title bar has the search
        onOpenCommandPalette={macTitleBar ? undefined : handleTriggerCommandPalette}
        more={createChoices}
        withoutHeader={sidebarOpen}
        messages={messages}
        agents={{
          loading: listLoading,
          agents: scopedAgents,
          archivedAgents,
          threadLiveActivityById,
          selectedAgentId:
            activeNav === "bots" && agentViewMode === "office"
              ? agentPane === "ops" || agentPane === "botfather"
                ? null
                : agentPane
              : selectedAgentId,
          groupOrder: activeSpace?.botGroupOrder,
          onSelectAgent: (agent) => openAgentPane(agent.id),
          onNewAgent,
          onDraftAgentWithBotFather: () => openBotFather({ mode: "create" }),
          botfather: {
            active:
              activeNav === "bots" &&
              agentViewMode === "office" &&
              agentPane === "botfather",
            onOpen: () => openBotFather(),
          },
          ops: {
            active: activeNav === "bots" && agentViewMode === "office" && agentPane === "ops",
            onOpen: () => {
              setOpsTabRequest(null);
              openAgentPane("ops");
            },
          },
          onStartAgentThread: startAgentThread,
          onOpenAgentProfile: handleOpenAgentProfile,
          onSetAgentGroup,
          onReorderGroups:
            activeSpace?.localSpaceId && onUpdateBotGroupOrder
              ? (order) => onUpdateBotGroupOrder(activeSpace.id, order)
              : undefined,
          onArchiveAgent,
          onLoadArchivedAgents,
          onRestoreAgent,
        }}
      />
      {sidebarNotice ? (
        <div className="shrink-0 px-2.5 pt-1 pb-2 empty:hidden">{sidebarNotice}</div>
      ) : null}
    </>
  );

  return (
    <AppGround
      className={cn(macTitleBar && "pt-9", className)}
      data-testid="precision-desktop-shell"
      data-density="dense"
      data-active-nav={activeNav}
      data-active-stage={shownStageTab}
    >
      {macTitleBar ? (
        <div className="absolute inset-x-0 top-0">
          <AppTitleBar
            isMobile={false}
            onGround
            center={
              <UnstyledAction
                onClick={handleTriggerCommandPalette}
                data-testid="precision-cmdk-trigger"
                style={noDragRegionStyle}
                className="pointer-events-auto flex h-[26px] w-full max-w-[400px] items-center justify-center gap-2 rounded-lg bg-accent px-3 text-xs text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <Search size={13} strokeWidth={1.8} className="shrink-0" />
                <span className="truncate">
                  {isZh ? "搜索对话、任务、文件" : "Search chats, tasks, files"}
                </span>
                <span className="shrink-0 text-[11px] opacity-80">⌘K</span>
              </UnstyledAction>
            }
          />
        </div>
      ) : null}
      <PrecisionSidebar
        folded={!sidebarOpen}
        onFoldedChange={(folded) => saveSidebarOpen(folded ? null : "1")}
        dragStyle={dragRegionStyle}
        noDragStyle={noDragRegionStyle}
        activeNav={activeNav}
        onSelectNav={(nav) => {
          if (nav === "chat" && activeNav === "chat") {
            useOdkUiStore.getState().jumpToNextUnread();
          } else {
            if (nav === "chat") setMessageSegment("chat");
            handleSelectNav(nav);
          }
        }}
        waitingCount={feishuChatBadgeCount}
        accountMenu={accountMenu}
        onNewChat={onNewChat}
        createMore={createChoices}
        // The Mac's title bar has the search
        onOpenCommandPalette={macTitleBar ? undefined : handleTriggerCommandPalette}
        computer={{ name: connection.machineName, online: connection.online, onOpen: onRelayClick }}
        onOpenSettings={() => handleSelectNav("settings")}
        chats={messages}
      >
        {sidebarOpen ? messageColumn : null}
      </PrecisionSidebar>
      <AppSheet underTitleBar={macTitleBar}>
        {onMessages && !sidebarOpen ? (
          <ListPane testId="precision-message-column" label={isZh ? "消息列表" : "Messages"}>
            {messageColumn}
          </ListPane>
        ) : null}

        {/* What is open, beside the list */}
        <AppMain data-testid="precision-main-panel">
          {showStackBar ? (
            <div
              className="hidden shrink-0 items-center justify-end gap-2 px-1 @min-[1024px]/main:flex"
              data-testid="precision-top-workspace-bar"
              style={noDragRegionStyle}
            >
              <div
                className="flex shrink-0 items-center gap-1"
                data-testid="precision-command-grid-switcher"
              >
                <UnstyledAction
                  onClick={handleToggleStackMode}
                  aria-pressed={commandGridMode === "stack"}
                  title={
                    commandGridMode === "stack"
                      ? isZh
                        ? "切回单窗聚焦"
                        : "Back to single pane"
                      : isZh
                        ? "开启水平堆叠分屏（全高并排多会话，点 @agent 向右顺次铺开）"
                        : "Open horizontal stacked panes (full-height side-by-side)"
                  }
                  data-testid="command-grid-mode-stack"
                  className={cn(
                    "inline-flex h-[26px] items-center gap-1.5 rounded-lg border px-2 text-[11.5px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    commandGridMode === "stack"
                      ? "border-brand/45 bg-brand/12 text-brand shadow-2xs"
                      : "border-border-outline/80 bg-background/75 text-foreground-secondary hover:bg-surface-hover hover:text-foreground",
                  )}
                >
                  <Columns2 size={12.5} strokeWidth={1.9} />
                  <span>
                    {commandGridMode === "stack"
                      ? isZh
                        ? `堆叠 (${reconciledGridSlots.length})`
                        : `Stacked (${reconciledGridSlots.length})`
                      : isZh
                        ? "堆叠分屏"
                        : "Stack"}
                  </span>
                </UnstyledAction>
                {commandGridMode === "stack" ? (
                  <UnstyledAction
                    onClick={handleToggleStackMode}
                    aria-label={isZh ? "切回单窗" : "Single pane"}
                    title={isZh ? "切回单窗" : "Single pane"}
                    data-testid="command-grid-mode-single"
                    className="inline-flex size-[26px] items-center justify-center rounded-lg border border-border-outline/80 bg-background/75 text-foreground-muted transition-colors hover:bg-surface-hover hover:text-foreground"
                  >
                    <Square size={11.5} strokeWidth={1.9} />
                  </UnstyledAction>
                ) : null}
              </div>
            </div>
          ) : null}
          {showingNewChat && renderNewChat ? (
            renderNewChat({ place: { density: "dense", onClose: () => setNewChatOpen(false) } })
          ) : (activeNav === "bots" || activeNav === "chat") && openBotGroupId ? (
            <PrecisionBotGroupChat
              groupId={openBotGroupId}
              agents={agents}
              onPeekThread={onPeekThread}
              onGroupDeleted={() => {
                clearBotGroup();
                setAgentViewMode("thread");
              }}
            />
          ) : activeNav === "bots" && (agentViewMode === "office" || !workspaceAgent) ? (
            <AppPane
              className="min-w-0 flex-1"
              aria-label={isZh ? "智能体" : "Agent"}
              data-testid="precision-agent-pane"
            >
              <DetailPane density="dense">
                {agentPane === "botfather" ? (
                  <PrecisionBotFatherPane
                    agents={agents}
                    launch={localBotFatherLaunch}
                    onOpenChat={handleFeishuSelectAgent}
                    onCreateFromDraft={onNewAgent ? () => onNewAgent() : undefined}
                  />
                ) : agentPane === "ops" ? (
                  <PrecisionAgentOpsPane
                    spaceId={activeSpace ? (activeSpace.localSpaceId ?? activeSpace.id) : null}
                    spaceName={activeSpace?.name ?? orgName?.trim() ?? (isZh ? "全部项目" : "All projects")}
                    agents={scopedAgents}
                    initialTab={opsTabRequest?.tab}
                    requestedTab={opsTabRequest}
                    onOpenChat={handleFeishuSelectAgent}
                    onHandoffToBotFather={({ botId, handoffContext }) =>
                      openBotFather({ botId, mode: "debug", handoffContext })
                    }
                  />
                ) : pageAgent ? (
                  <PrecisionAgentPage
                    key={pageAgent.id}
                    agent={pageAgent}
                    threads={sortedThreads}
                    threadLiveActivityById={threadLiveActivityById}
                    spaces={unifiedSpaces}
                    onMoveToSpace={onMoveAgentToSpace}
                    onOpenChat={handleFeishuSelectAgent}
                    onOpenThread={(record) => handleFeishuSelectAgentThread(pageAgent, record)}
                    onStartThread={startAgentThread}
                    onOpenProfile={handleOpenAgentProfile}
                    onOpenBotFather={(opts) => openBotFather(opts)}
                    onNewTask={onNewTask}
                  />
                ) : (
                  <DetailMessage testId="detail-placeholder">
                    {isZh ? "选一个智能体，在这里看它在做什么" : "Pick an agent to see what it is doing"}
                  </DetailMessage>
                )}
              </DetailPane>
            </AppPane>
          ) : ((activeNav === "bots" &&
              workspaceAgent &&
              renderAgentWorkspace &&
              (agentViewMode === "workspace" || workspaceAgentThreads.length === 0)) ||
            (activeNav === "chat" &&
              workspaceAgent &&
              renderAgentWorkspace &&
              agentViewMode === "workspace")) ? (
            renderAgentWorkspace({
              agent: workspaceAgent,
              initialTab: agentWorkspaceInitialTab,
              onOpenThread: handleSelectThread,
              onEnterThreadMode: () => setAgentViewMode("thread"),
            })
          ) : splitMode ? (
            <AppPanes
              ref={splitContainerRef}
              className={cn(resizingSplit && "select-none")}
              data-testid="precision-chat-split"
            >
              {commandGridMode === "stack" &&
              reconciledGridSlots.length >= 2 &&
              renderChat ? (
                <AppPane
                  className={cn("min-w-0 flex-1", stageOpen && stageMaximized && "hidden")}
                  aria-label={isZh ? "堆叠分屏工作台" : "Stacked panes"}
                  data-testid="precision-chat-column"
                >
                  <Suspense fallback={<PaneLoading className="bg-surface" />}>
                    <PrecisionStackedPanes
                      slotIds={reconciledGridSlots}
                      focusedSlot={commandGridFocusedSlot}
                      threads={sortedThreads}
                      pinnedThreadIds={pinnedThreadIds}
                      agentByTerminalId={agentByTerminalId}
                      threadLiveActivityById={threadLiveActivityById}
                      activeStageTab={shownStageTab}
                      stageOpen={stageOpen}
                      isZh={isZh}
                      onFocusPane={(paneIndex, thread) => {
                        setCommandGridState({ focusedSlot: paneIndex });
                        if (thread.id !== activeThread?.id) {
                          const owner = agentByTerminalId.get(thread.id);
                          if (owner) setSelectedAgentId(owner.id);
                          if (controlledThreadId === undefined) {
                            setInternalState((prev) => ({
                              ...prev,
                              activeThreadId: thread.id,
                            }));
                          }
                          onSelectThread?.(thread);
                        }
                      }}
                      onOpenDroppedThread={(threadId, afterIndex) => {
                        const nextStack = openInStack({
                          slotIds: reconciledGridSlots,
                          focusedSlot: commandGridFocusedSlot,
                          threadId,
                          afterIndex,
                        });
                        setCommandGridState(nextStack);
                        const rec = sortedThreads.find((t) => t.id === threadId);
                        if (rec) {
                          const owner = agentByTerminalId.get(rec.id);
                          if (owner) setSelectedAgentId(owner.id);
                          if (controlledThreadId === undefined) {
                            setInternalState((prev) => ({
                              ...prev,
                              activeThreadId: rec.id,
                            }));
                          }
                          onSelectThread?.(rec);
                        }
                      }}
                      onReorderPanes={(fromIndex, toIndex) => {
                        const nextSlots = reorderStackPanes({
                          slotIds: reconciledGridSlots,
                          fromIndex,
                          toIndex,
                        });
                        setCommandGridState({
                          slotIds: nextSlots,
                          focusedSlot: toIndex,
                        });
                      }}
                      onClosePane={(paneIndex) => {
                        const res = closeStackPane({
                          slotIds: reconciledGridSlots,
                          focusedSlot: commandGridFocusedSlot,
                          index: paneIndex,
                        });
                        setCommandGridState({
                          mode: res.shouldExitStack ? "single" : "stack",
                          slotIds: res.slotIds,
                          focusedSlot: res.focusedSlot,
                        });
                        if (
                          res.remainingActiveId &&
                          res.remainingActiveId !== activeThread?.id
                        ) {
                          const rec = sortedThreads.find(
                            (t) => t.id === res.remainingActiveId,
                          );
                          if (rec) {
                            const owner = agentByTerminalId.get(rec.id);
                            if (owner) setSelectedAgentId(owner.id);
                            if (controlledThreadId === undefined) {
                              setInternalState((prev) => ({
                                ...prev,
                                activeThreadId: rec.id,
                              }));
                            }
                            onSelectThread?.(rec);
                          }
                        }
                      }}
                      onMaximizePane={(thread) => {
                        setCommandGridState({
                          mode: "single",
                          slotIds: [thread.id],
                          focusedSlot: 0,
                        });
                        const owner = agentByTerminalId.get(thread.id);
                        if (owner) setSelectedAgentId(owner.id);
                        if (controlledThreadId === undefined) {
                          setInternalState((prev) => ({
                            ...prev,
                            activeThreadId: thread.id,
                          }));
                        }
                        onSelectThread?.(thread);
                      }}
                      onTogglePinThread={(threadId) => togglePinThread(threadId)}
                      onSelectStageTab={handleSelectStageTab}
                      onToggleStageForThread={(thread) => {
                        const owner = agentByTerminalId.get(thread.id);
                        if (owner) setSelectedAgentId(owner.id);
                        if (thread.id !== activeThread?.id) {
                          if (controlledThreadId === undefined) {
                            setInternalState((prev) => ({
                              ...prev,
                              activeThreadId: thread.id,
                            }));
                          }
                          onSelectThread?.(thread);
                        }
                        handleToggleStage();
                      }}
                      renderChat={renderChat}
                    />
                  </Suspense>
                </AppPane>
              ) : (
              <>
              <AppPane
                className={cn(
                  stageOpen && stageMaximized
                    ? "hidden"
                    : stageOpen
                      ? "shrink-0"
                      : "odk-shell-chat--expanded w-auto flex-1",
                )}
                style={
                  stageOpen && !stageMaximized
                    ? { width: chatSplitWidth }
                    : undefined
                }
                aria-label={t("nav.chat")}
                data-testid="precision-chat-column"
              >
                {renderChat ? (
                  renderChat({
                    activeThread,
                    activeStageTab: shownStageTab,
                    onSelectStageTab: handleSelectStageTab,
                    stageOpen,
                    onToggleStage: handleToggleStage,
                    onOpenSideBySide:
                      typeof window !== "undefined" &&
                      window.innerWidth >= SIDE_BY_SIDE_MIN_WIDTH
                        ? handleToggleStackMode
                        : undefined,
                    onUnifiedViewerOpenChange: handleUnifiedViewerOpenChange,
                    closeUnifiedViewerNonce,
                  })
                ) : (
                  <div className={SLOT_EMPTY_CLASS}>{t("nav.chat")}</div>
                )}
              </AppPane>
              </>
              )}

              {stageOpen && !stageMaximized && commandGridMode === "single" ? (
                <AppPaneResizer
                  resizing={resizingSplit}
                  aria-label={
                    isZh ? "拖动调整对话与工作区宽度" : "Resize chat and stage panes"
                  }
                  aria-valuemin={PRECISION_CHAT_COLUMN_MIN_WIDTH}
                  aria-valuenow={chatSplitWidth}
                  title={
                    isZh
                      ? "拖动调整宽度（双击恢复默认）"
                      : "Drag to resize (double-click to reset)"
                  }
                  data-testid="precision-chat-stage-resizer"
                  onPointerDown={handleSplitPointerDown}
                  onPointerMove={handleSplitPointerMove}
                  onPointerUp={finishSplitDrag}
                  onPointerCancel={finishSplitDrag}
                  onDoubleClick={handleSplitDoubleClick}
                  onKeyDown={handleSplitKeyDown}
                />
              ) : null}

              {stageOpen ? (
                <AppPane
                  className={cn(
                    "min-w-0",
                    commandGridMode !== "single" && !stageMaximized ? "w-95 shrink-0" : "flex-1",
                  )}
                  aria-label="Live stage"
                  data-testid="precision-live-stage"
                >
                  <DetailPane
                    density="dense"
                    expanded={stageMaximized}
                    onToggleExpanded={() => setStageMaximized((prev) => !prev)}
                    onClose={handleToggleStage}
                  >
                    <DetailBar>
                      <DetailTabs
                        label={isZh ? "侧面板" : "Side panel"}
                        testId="precision-stage-tab"
                        items={visibleStageTabs(
                          shownStageTab,
                          hasStageProfile,
                          hideStageTerminal,
                          stageTabCounts?.task,
                        ).map((id) => ({
                          id,
                          label: stageTabLabel(id, isZh),
                          count: id === "task" ? stageTabCounts?.task : undefined,
                        }))}
                        value={shownStageTab}
                        onChange={handleSelectStageTab}
                      />
                    </DetailBar>
                  </DetailPane>

                  <div
                    className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-surface"
                    role="tabpanel"
                    data-testid={`precision-stage-panel-${shownStageTab}`}
                  >
                    {renderStageContent()}
                  </div>
                </AppPane>
              ) : (
                chatAside
              )}
            </AppPanes>
          ) : (
            <div
              className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
              data-testid={`precision-view-${activeNav}`}
            >
              {activeNav === "tasks" ? (
                renderMultiList ? (
                  renderMultiList({
                    onEditProject: onUploadSpaceLogo
                      ? (id) => setEditingWorkspace({ kind: "space", id })
                      : undefined,
                    activeThread,
                    onOpenThread: handleOpenThreadById,
                    onNewTask,
                  })
                ) : (
                  <div className={SLOT_EMPTY_CLASS}>{t("nav.tasks")}</div>
                )
              ) : activeNav === "docs" ? (
                renderTaskDoc ? (
                  renderTaskDoc({
                    mode: "doc",
                    activeThread,
                    surface: "nav",
                    onOpenThread: handleOpenThreadById,
                  })
                ) : (
                  <div className={SLOT_EMPTY_CLASS}>
                    {t("nav.docsCanvas")}
                  </div>
                )
              ) : activeNav === "files" ? (
                renderFiles ? (
                  renderFiles({
                    activeThread,
                    surface: "nav",
                    onOpenThread: handleOpenThreadById,
                  })
                ) : (
                  <div className={SLOT_EMPTY_CLASS}>{t("nav.files")}</div>
                )
              ) : renderSettings ? (
                renderSettings({ onClose: () => handleSelectNav("chat") })
              ) : (
                <div className={SLOT_EMPTY_CLASS}>{t("nav.settings")}</div>
              )}
            </div>
          )}
        </AppMain>
      </AppSheet>

      <PrecisionWorkspaceEditDialogs
        target={editingWorkspace}
        onClose={() => setEditingWorkspace(null)}
        orgName={orgName?.trim() || (isZh ? "我的总部" : "My HQ")}
        orgLogo={orgLogo}
        unifiedSpaces={unifiedSpaces}
        cloudSignedIn={cloudSignedIn}
        onRenameOrg={onRenameOrg}
        onUploadOrgLogo={onUploadOrgLogo}
        onRemoveOrgLogo={onRemoveOrgLogo}
        onUploadSpaceLogo={onUploadSpaceLogo}
        onRemoveSpaceLogo={onRemoveSpaceLogo}
      />

      {/* Coss UI Command Palette (⌘K) */}
      <PrecisionCommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        agents={agents}
        threads={sortedThreads}
        tasks={paletteTasks}
        onSelectAgent={(agent) => {
          if (
            activeOfficeSpaceId !== ORG_OVERVIEW_SCOPE_ID &&
            !scopedAgents.some((a) => a.id === agent.id)
          ) {
            handleSelectOfficeSpace(ORG_OVERVIEW_SCOPE_ID);
          }
          handleFeishuSelectAgent(agent);
        }}
        onSelectThread={(record) => {
          if (
            activeOfficeSpaceId !== ORG_OVERVIEW_SCOPE_ID &&
            !regularThreads.some((t) => t.id === record.id)
          ) {
            handleSelectOfficeSpace(ORG_OVERVIEW_SCOPE_ID);
          }
          handleSelectThread(record);
        }}
        onNewChat={() => onNewChat?.()}
        onNewTask={onNewTask}
        onOpenAgentDebug={openAgentOpsDebug}
        onSelectNav={handleSelectNav}
      />

      {onCreateBotGroup === undefined ? (
        <CreateBotGroupDialog
          open={internalCreateBotGroupOpen}
          onOpenChange={setInternalCreateBotGroupOpen}
          agents={scopedAgents.length > 0 ? scopedAgents : agents}
          spaceId={activeGroupSpaceId}
          onCreated={(created) => {
            setInternalBotGroupId(created.id);
            onSelectBotGroup?.(created);
            setAgentViewMode("group");
            const targetNav = "chat";
            if (controlledNav === undefined) {
              setInternalState((prev) => selectPrecisionNav(prev, targetNav));
            }
            onSelectNav?.(targetNav);
          }}
        />
      ) : null}
    </AppGround>
  );
}
