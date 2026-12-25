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
  ArrowLeft,
  CheckSquare,
  Columns2,
  FolderOpen,
  Maximize2,
  Minimize2,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  Pin,
  Plus,
  Search,
  Sparkles,
  Square,
  Terminal,
  UserRound,
  X,
} from "lucide-react";
import type {
  BotSleepState,
  CloudTaskItem,
  LocalAgentTaskRecord,
  LocalAgentTaskStatus,
  SpaceInfo,
} from "@offdesk/shared";
import { useI18n, type MessageKey } from "@/lib/i18n";
import { DEFAULT_ACCENT_PRESET, type AccentPreset } from "@/lib/themes";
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
  COMMAND_GRID_DRAG_MIME,
  enterStackMode,
  openInStack,
  reconcileStackSlots,
  reorderStackPanes,
} from "@/lib/commandGrid";
import { useOdkUiStore } from "@/lib/odkUiStore";
import type { ThreadLiveActivity } from "@/lib/threadLiveActivity";
import {
  canHoverSwitch,
  createHoverDwellController,
  useSidebarHoverPreferences,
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
  pickNextAttentionThread,
  resolvePinnedThreadEntries,
  summarizeAttentionTargets,
} from "@/lib/pinnedUnreadFocus";
import { PrecisionCommandPalette } from "./PrecisionCommandPalette.web";
import {
  PrecisionPixelOffice,
  collectAgentThreads,
  resolveAgentPrimaryThread,
} from "./PrecisionPixelOffice.web";
import { PrecisionSidebar } from "./PrecisionSidebar.web";
import { AppTitleBar } from "./AppTitleBar.web";
import { PrecisionAccountMenu } from "./PrecisionAccountMenu.web";
import {
  PrecisionFeishuRail,
  PrecisionFeishuStreamColumn,
} from "./PrecisionFeishuRail.web";
import type { ImInboxRow } from "@/lib/imInboxModel";
import { PrecisionAgentRoster } from "./PrecisionAgentRoster.web";
import {
  CreateBotGroupDialog,
  PrecisionBotGroupChat,
} from "./PrecisionBotGroupChat.web";
import { listBotGroups, type BotGroupSummary } from "@/lib/botGroupsApi";
import { odkQueryClient, odkQueryKeys } from "@/lib/queryClient";
import type { ArtifactsWorkspaceMode } from "./PrecisionDocsCanvasWorkspace.web";
import { cleanConversationTitle } from "./PrecisionAgentIcon.web";
import {
  ActionChip,
  Badge,
  Button,
  IconButton,
  PaneLoading,
  StatusDot,
  Tabs,
  TabsList,
  TabsTab,
  UnstyledAction,
} from "@/components/odk-ui";

const PrecisionStackedPanes = React.lazy(() =>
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

export type PrecisionDesktopShellMode = "feishu" | "classic";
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

export const PRECISION_NAV_ITEMS: readonly {
  id: PrecisionNavItemId;
  labelKey: MessageKey;
}[] = [
  { id: "chat", labelKey: "nav.chat" },
  { id: "bots", labelKey: "nav.bots" },
  { id: "tasks", labelKey: "nav.tasks" },
  { id: "docs", labelKey: "nav.docsCanvas" },
  { id: "files", labelKey: "nav.files" },
] as const;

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

/**
 * Only show the side-by-side Agent thread-feed column when the Agent actually
 * has multiple conversations to switch between (`threadCount > 1`), no right
 * stage is open, and the user hasn't collapsed it. Avoids wasting 300px+ of
 * empty space on single-thread Agents and leaves room for the Chat Artifacts rail.
 */
export function shouldShowAgentFeedColumn(params: {
  activeNav: PrecisionPrimaryView;
  agentViewMode: "office" | "workspace" | "thread" | "group";
  hasWorkspaceRenderer: boolean;
  stageOpen: boolean;
  threadCount: number;
  collapsed?: boolean;
}): boolean {
  return (
    params.activeNav === "bots" &&
    params.agentViewMode === "thread" &&
    params.hasWorkspaceRenderer &&
    !params.stageOpen &&
    params.threadCount > 1 &&
    !params.collapsed
  );
}

export type PrecisionGlobalShortcutAction =
  | "command-palette"
  | "new-chat"
  | "new-task";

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

export function getRelayDotVariant(
  mode: PrecisionRelayMode,
): PrecisionDotVariant {
  switch (mode) {
    case "direct":
    case "encrypted":
      return "ok";
    case "autoSwitch":
    case "remoteApproval":
      return "wa";
    case "offline":
    default:
      return "err";
  }
}

export function getRelayModeLabelKey(mode: PrecisionRelayMode): MessageKey {
  switch (mode) {
    case "direct":
      return "relay.direct";
    case "encrypted":
      return "relay.encrypted";
    case "autoSwitch":
      return "relay.autoSwitch";
    case "remoteApproval":
      return "relay.remoteApproval";
    case "offline":
    default:
      return "relay.notConnected";
  }
}

export function formatRelayStatusLabel(
  relay: PrecisionRelayStatus,
  t: (key: MessageKey) => string,
): string {
  const modeLabel = t(getRelayModeLabelKey(relay.mode));
  if (
    relay.mode !== "offline" &&
    typeof relay.latencyMs === "number" &&
    Number.isFinite(relay.latencyMs)
  ) {
    return `${relay.machineName} · ${modeLabel} ${Math.round(relay.latencyMs)}ms`;
  }
  return `${relay.machineName} · ${modeLabel}`;
}

import {
  groupThreadsByProject,
  resolveActiveThread,
  resolveStableActiveThread,
  resolveThreadAgent,
  SIDEBAR_THREAD_VIEW_STORAGE_KEY,
  sortActiveThreads,
  type SidebarThreadViewMode,
  type ThreadProjectGroup,
  type ThreadWorktreeBucket,
} from "@/lib/precisionThreadGrouping";

export {
  groupThreadsByProject,
  resolveActiveThread,
  SIDEBAR_THREAD_VIEW_STORAGE_KEY,
  sortActiveThreads,
  type SidebarThreadViewMode,
  type ThreadProjectGroup,
  type ThreadWorktreeBucket,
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
  /** "classic" is the view before the redesign; nothing in the app opens it any more. */
  defaultDesktopShellMode?: PrecisionDesktopShellMode;
  /** Controlled active nav item; omit for uncontrolled internal state. */
  activeNav?: PrecisionPrimaryView;
  defaultNav?: PrecisionPrimaryView;
  onSelectNav?: (nav: PrecisionPrimaryView) => void;
  /** Imperative one-shot request to switch the active primary nav view (e.g., jumping to Tasks after ⌘T creation). */
  focusNavRequest?: { nav: PrecisionPrimaryView; seq: number } | null;

  /** Controlled active right-stage tab when in chat split view. */
  activeStageTab?: PrecisionStageTab;
  defaultStageTab?: PrecisionStageTab;
  onSelectStageTab?: (tab: PrecisionStageTab) => void;
  /** Whether the right-side supplementary stage is open by default. Defaults to `false`. */
  defaultStageOpen?: boolean;

  /** Controlled active thread id or ODK ref. */
  activeThreadId?: string | null;
  defaultThreadId?: string | null;
  /** Optional controlled pinned thread IDs (defaults to `useOdkUiStore`). */
  pinnedThreadIds?: readonly string[];
  onSelectThread?: (record: LocalAgentTaskRecord) => void;
  /** Called when the user deletes a conversation from the sidebar context menu. */
  onDeleteThread?: (record: LocalAgentTaskRecord) => void;
  /** Called when the user renames a conversation title. */
  onRenameThread?: (record: LocalAgentTaskRecord, nextTitle: string) => void;
  /** Called when the user clicks "+ New chat" in the left sidebar or presses `⌘N`. */
  onNewChat?: () => void;
  /** OFF-194: open a plain shell terminal (no agent) as a new conversation. */
  onNewTerminal?: () => void;
  /** Called when the user clicks the per-project/worktree `+` button in grouped view. */
  onNewChatInCwd?: (cwd: string) => void;
  /** Called when the user triggers New Task (`⌘T` or Command Palette). */
  onNewTask?: () => void;
  /** Called when the user triggers quick Memo capture from the global Split Create button. */
  onNewMemo?: () => void;
  /** Called when the user triggers New Doc from the global Split Create button. */
  onNewDoc?: () => void;
  /** Called when the user triggers New Table from the global Split Create button. */
  onNewTable?: () => void;
  /** Active Artifacts sub-mode so the Split Create button reflects the current Artifacts tab. */
  artifactsMode?: ArtifactsWorkspaceMode;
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
  /** Live per-thread AI activity map (working/waiting/error) for sidebar loaders & tickers. */
  threadLiveActivityById?: ReadonlyMap<string, ThreadLiveActivity>;
  /** Temporary engine-switch links (child → parent) used to nest chats. */
  threadForks?: ThreadForkMap;
  /** Hub Spaces for isolating agents by project (e.g. ODK, Zalify). */
  spaces?: readonly SpaceInfo[];
  /** Unified local + Offdesk Cloud spaces (Org → Spaces). */
  unifiedSpaces?: readonly UnifiedSpace[];
  /** Top-level Org display name (e.g. "Zalify" from Better Auth Org or custom HQ name). */
  orgName?: string;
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
  /** Persist custom Bot group display order for a Space. */
  onUpdateBotGroupOrder?: (spaceId: string, order: string[]) => Promise<void>;
  cloudSignedIn?: boolean;
  onPromoteSpaceToCloud?: (space: UnifiedSpace) => Promise<unknown>;
  cloudTeamMembers?: readonly CloudTeamMember[];
  /** Called when the user selects an AI Member to open its direct chat. */
  onSelectAgent?: (agent: PrecisionAgentMember) => void;
  /** Called when the user marks multiple unread AI Members as read at once. */
  onMarkAllAgentsRead?: (agentIds: readonly string[]) => void;
  /** Called when the user promotes a regular conversation into an AI Member. */
  onAdoptThread?: (record: LocalAgentTaskRecord) => void;
  /** 支线对话: branch a conversation into a side chat nested under it. */
  onBranchThread?: (record: LocalAgentTaskRecord) => void;
  /** 转为主对话: move a nested conversation back to the top level. */
  onUnnestThread?: (record: LocalAgentTaskRecord) => void;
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
  archivedAgentsLoading?: boolean;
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

  /** Quick Light/Dark & Accent controls in the bottom-left sidebar footer. */
  resolvedTheme?: "light" | "dark";
  onToggleTheme?: () => void;
  accent?: AccentPreset;
  onSelectAccent?: (accent: AccentPreset) => void;
  /** Right of the chat while no stage is open (the first run's phone panel). */
  chatAside?: React.ReactNode;
  /** One row above the sidebar's footer. */
  sidebarNotice?: React.ReactNode;

  /** Command palette (`⌘K`) trigger callback. */
  onOpenCommandPalette?: () => void;

  /** Render-prop slots */
  renderChat?: (ctx: {
    activeThread: LocalAgentTaskRecord | null;
    activeStageTab: PrecisionStageTab;
    onSelectStageTab: (tab: PrecisionStageTab) => void;
    stageOpen: boolean;
    onToggleStage: () => void;
    hideHeader?: boolean;
    /** Expands the chat over the list; given by the foldable shell. */
    expandControl?: ReactNode;
    onOpenSideBySide?: () => void;
    onUnifiedViewerOpenChange?: (open: boolean) => void;
    closeUnifiedViewerNonce?: number;
  }) => ReactNode;
  /** The side panel's 摘要 tab. */
  renderChatSummary?: (ctx: { activeThread: LocalAgentTaskRecord }) => ReactNode;
  renderCanvas?: (ctx: { activeThread: LocalAgentTaskRecord | null }) => ReactNode;
  renderTaskDoc?: (ctx: {
    mode: "doc" | "task";
    activeThread: LocalAgentTaskRecord | null;
    surface?: "stage" | "nav";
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
  }) => ReactNode;
  renderTasksSidebar?: () => ReactNode;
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
  defaultDesktopShellMode,
  activeNav: controlledNav,
  defaultNav = "chat",
  onSelectNav,
  focusNavRequest,
  activeStageTab: controlledStageTab,
  defaultStageTab = "summary",
  onSelectStageTab,
  defaultStageOpen = false,
  activeThreadId: controlledThreadId,
  defaultThreadId = null,
  pinnedThreadIds: controlledPinnedThreadIds,
  onSelectThread,
  onDeleteThread,
  onRenameThread,
  onNewChat,
  onNewTerminal,
  onNewChatInCwd,
  onNewTask,
  onNewMemo,
  onNewDoc,
  onNewTable,
  artifactsMode,
  onNewAgent,
  onStartAgentThread,
  agents = [],
  hubLoading = false,
  threadLiveActivityById,
  threadForks,
  spaces = [],
  unifiedSpaces = [],
  orgName,
  orgLayer = false,
  orgLogo,
  onRenameOrg,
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
  onUpdateBotGroupOrder,
  cloudSignedIn = false,
  onPromoteSpaceToCloud,
  cloudTeamMembers = [],
  onSelectAgent,
  onMarkAllAgentsRead,
  onAdoptThread,
  onBranchThread,
  onUnnestThread,
  onHandoffThread,
  onArchiveAgent,
  onForkThreadToBot,
  archivedAgents,
  archivedAgentsLoading,
  onLoadArchivedAgents,
  onRestoreAgent,
  renderAgentDossier,
  renderAgentWorkspace,
  threads: providedThreads,
  taskRefStore = localTaskRefStore,
  relay = DEFAULT_RELAY_STATUS,
  onRelayClick,
  resolvedTheme = "light",
  onToggleTheme,
  accent = DEFAULT_ACCENT_PRESET,
  onSelectAccent,
  chatAside,
  sidebarNotice,
  onOpenCommandPalette,
  paletteTasks,
  renderChat,
  renderChatSummary,
  renderCanvas,
  renderTaskDoc,
  renderFiles,
  renderTerminal,
  renderMultiList,
  renderTasksSidebar,
  renderSettings,
  className,
}: PrecisionDesktopShellProps) {
  const { locale, t } = useI18n();
  const isZh = locale === "zh-CN";

  const desktopShellMode = defaultDesktopShellMode ?? "feishu";
  const isFeishuMode = desktopShellMode === "feishu";

  const [stageOpen, setStageOpen] = useState<boolean>(() =>
    desktopShellMode === "feishu" ? false : defaultStageOpen,
  );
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
  const unpinThread = useOdkUiStore((s) => s.unpinThread);
  const togglePinThread = useOdkUiStore((s) => s.togglePinThread);
  const commandGridMode = useOdkUiStore((s) => s.commandGridMode);
  const commandGridSlotIds = useOdkUiStore((s) => s.commandGridSlotIds);
  const commandGridFocusedSlot = useOdkUiStore((s) => s.commandGridFocusedSlot);
  const setCommandGridState = useOdkUiStore((s) => s.setCommandGridState);
  const [agentViewMode, setAgentViewMode] = useState<
    "office" | "workspace" | "thread" | "group"
  >(() => (desktopShellMode === "feishu" ? "office" : "thread"));
  const [selectedBotGroupId, setSelectedBotGroupId] = useState<string | null>(
    null,
  );
  const [createBotGroupOpen, setCreateBotGroupOpen] = useState(false);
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

  const { hoverSwitch } = useSidebarHoverPreferences();
  const pinnedHoverRef = useRef<HoverDwellController | null>(null);
  if (!pinnedHoverRef.current) {
    pinnedHoverRef.current = createHoverDwellController();
  }
  const topSpaceHoverRef = useRef<HoverDwellController | null>(null);
  if (!topSpaceHoverRef.current) {
    topSpaceHoverRef.current = createHoverDwellController();
  }
  const feishuInboxHoverRef = useRef<HoverDwellController | null>(null);
  if (!feishuInboxHoverRef.current) {
    feishuInboxHoverRef.current = createHoverDwellController();
  }
  const topSpaceWheelAtRef = useRef<number>(0);
  useEffect(() => {
    return () => {
      pinnedHoverRef.current?.cancel();
      topSpaceHoverRef.current?.cancel();
      feishuInboxHoverRef.current?.cancel();
    };
  }, []);

  const handleTopSpaceWheel = useCallback(
    (e: React.WheelEvent<HTMLDivElement>) => {
      if (!canHoverSwitch()) return;
      if (!onSelectSpace || unifiedSpaces.length === 0) return;
      const delta = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
      if (Math.abs(delta) < 6) return;
      const now = Date.now();
      if (now - topSpaceWheelAtRef.current < 140) return;
      topSpaceWheelAtRef.current = now;
      e.preventDefault();
      topSpaceHoverRef.current?.cancel();
      const order = [ORG_OVERVIEW_SCOPE_ID, ...unifiedSpaces.map((sp) => sp.id)];
      const currentIdx = order.indexOf(activeOfficeSpaceId);
      const step = delta > 0 ? 1 : -1;
      const nextIdx =
        currentIdx < 0
          ? 0
          : (currentIdx + step + order.length) % order.length;
      handleSelectOfficeSpace(order[nextIdx]);
    },
    [activeOfficeSpaceId, handleSelectOfficeSpace, onSelectSpace, unifiedSpaces],
  );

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
      enabled: activeNav === "bots" || (isFeishuMode && activeNav === "chat"),
      staleTime: 10_000,
      retry: false,
    },
    odkQueryClient,
  );
  const botGroups: readonly BotGroupSummary[] = Array.isArray(
    botGroupsQuery.data,
  )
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

  const nextAttention = useMemo(
    () =>
      pickNextAttentionThread({
        pinnedEntries,
        agents,
        threads: sortedThreads,
        threadLiveActivityById,
        activeThreadId: activeThread?.id ?? null,
      }),
    [
      pinnedEntries,
      agents,
      sortedThreads,
      threadLiveActivityById,
      activeThread?.id,
    ],
  );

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
  const threadBreadcrumbAgent = useMemo(() => {
    if (activeThread) {
      const owner = agentByTerminalId.get(activeThread.id);
      if (owner) return owner;
    }
    return workspaceAgent;
  }, [activeThread, agentByTerminalId, workspaceAgent]);

  const threadBreadcrumbChatCount = useMemo(
    () =>
      threadBreadcrumbAgent
        ? collectAgentThreads(threadBreadcrumbAgent, sortedThreads).length
        : 0,
    [sortedThreads, threadBreadcrumbAgent],
  );

  const handleSelectNav = useCallback(
    (nav: PrecisionPrimaryView) => {
      if (controlledNav === undefined) {
        setInternalState((prev) => selectPrecisionNav(prev, nav));
      }
      useOdkUiStore.getState().setActiveNav(nav);
      onSelectNav?.(nav);
      if (nav === "bots") {
        if (isFeishuMode) {
          setSelectedBotGroupId(null);
          setAgentViewMode("office");
          return;
        }
        const target =
          (selectedAgentId
            ? agents.find((a) => a.id === selectedAgentId)
            : null) ??
          activeAgent ??
          agents[0] ??
          null;
        if (target) {
          setSelectedAgentId(target.id);
          setAgentWorkspaceInitialTab("sessions");
          const matched = collectAgentThreads(target, sortedThreads)[0] ?? null;
          if (matched) {
            setAgentViewMode("thread");
            if (controlledThreadId === undefined) {
              setInternalState((prev) => ({
                ...prev,
                activeNav: "bots",
                activeThreadId: matched.id,
              }));
            }
            onSelectThread?.(matched);
          } else {
            setAgentViewMode(renderAgentWorkspace ? "workspace" : "thread");
          }
        } else {
          setAgentViewMode("office");
        }
      }
    },
    [
      activeAgent,
      agents,
      controlledNav,
      controlledThreadId,
      isFeishuMode,
      onSelectNav,
      onSelectThread,
      renderAgentWorkspace,
      selectedAgentId,
      setSelectedAgentId,
      sortedThreads,
    ],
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
      }
    };
    window.addEventListener("keydown", onGlobalKeyDown);
    return () => window.removeEventListener("keydown", onGlobalKeyDown);
  }, [handleSelectNav, onNewChat, onNewTask, onOpenCommandPalette]);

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

  const handleSelectThread = useCallback(
    (record: LocalAgentTaskRecord) => {
      setSelectedBotGroupId(null);
      if (isFeishuMode) {
        setAgentViewMode("thread");
      }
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
      commandGridFocusedSlot,
      commandGridMode,
      controlledNav,
      controlledThreadId,
      isFeishuMode,
      onSelectNav,
      onSelectThread,
      reconciledGridSlots,
      setCommandGridState,
      setSelectedAgentId,
    ],
  );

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
        if (onSelectAgent) {
          onSelectAgent(agent);
        } else if (controlledThreadId === undefined) {
          setInternalState((prev) => ({
            ...prev,
            activeNav: "bots",
            activeThreadId: agent.terminalId,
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
      setSelectedBotGroupId(null);
      setSelectedAgentId(agent.id);
      const matched = resolveAgentPrimaryThread(agent, sortedThreads);
      if (matched) {
        setAgentViewMode("thread");
        handleSelectThread(matched);
        return;
      }
      if (!agent.terminalId?.trim() && renderAgentWorkspace) {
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
      } else if (controlledThreadId === undefined && agent.terminalId) {
        setInternalState((prev) => ({
          ...prev,
          activeNav: "chat",
          activeThreadId: agent.terminalId,
        }));
      }
      if (controlledNav !== "chat") {
        onSelectNav?.("chat");
      }
    },
    [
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
      setSelectedBotGroupId(null);
      setAgentViewMode("thread");
      setSelectedAgentId(agent.id);
      handleSelectThread(record);
    },
    [handleSelectThread, setSelectedAgentId],
  );

  const handleFeishuSelectBotGroup = useCallback(
    (group: BotGroupSummary) => {
      setSelectedBotGroupId(group.id);
      setAgentViewMode("group");
      if (controlledNav === undefined) {
        setInternalState((prev) => selectPrecisionNav(prev, "chat"));
      }
      if (controlledNav !== "chat") {
        onSelectNav?.("chat");
      }
    },
    [controlledNav, onSelectNav],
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

  const handleOpenAgentThread = useCallback(
    (record: LocalAgentTaskRecord) => {
      if (isFeishuMode) {
        handleSelectThread(record);
        return;
      }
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
      setAgentViewMode("thread");
      if (controlledThreadId === undefined) {
        setInternalState((prev) => ({
          ...prev,
          activeNav: "bots",
          activeThreadId: record.id,
        }));
      }
      onSelectThread?.(record);
    },
    [
      agentByTerminalId,
      commandGridFocusedSlot,
      commandGridMode,
      controlledThreadId,
      handleSelectThread,
      isFeishuMode,
      onSelectThread,
      reconciledGridSlots,
      setCommandGridState,
      setSelectedAgentId,
    ],
  );

  const handleOpenPinnedThread = useCallback(
    (record: LocalAgentTaskRecord) => {
      if (isFeishuMode) {
        handleSelectThread(record);
        return;
      }
      const owner = agentByTerminalId.get(record.id);
      if (owner) {
        setSelectedAgentId(owner.id);
        if (commandGridMode === "stack") {
          const nextStack = openInStack({
            slotIds: reconciledGridSlots,
            focusedSlot: commandGridFocusedSlot,
            threadId: record.id,
          });
          setCommandGridState(nextStack);
        }
        setAgentViewMode("thread");
        if (controlledNav === undefined) {
          setInternalState((prev) => ({
            ...prev,
            activeNav: "bots",
            activeThreadId: record.id,
          }));
        } else {
          onSelectNav?.("bots");
        }
        onSelectThread?.(record);
      } else {
        handleSelectThread(record);
      }
    },
    [
      agentByTerminalId,
      commandGridFocusedSlot,
      commandGridMode,
      controlledNav,
      handleSelectThread,
      isFeishuMode,
      onSelectNav,
      onSelectThread,
      reconciledGridSlots,
      setCommandGridState,
      setSelectedAgentId,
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

  // Agent sessions now live nested directly under each Agent in the left sidebar;
  // keep the middle card-feed column collapsed by default so Chat + Artifacts get full width.
  const [agentFeedCollapsed, setAgentFeedCollapsed] = useState(true);
  const relayLabel = formatRelayStatusLabel(relay, t);
  const relayDotVariant = getRelayDotVariant(relay.mode);
  const splitMode = isSplitChatLayout(activeNav);
  const canToggleAgentFeedColumn =
    activeNav === "bots" &&
    agentViewMode === "thread" &&
    Boolean(renderAgentWorkspace) &&
    !stageOpen &&
    threadBreadcrumbChatCount > 1;
  // A thread opened from an Agent's page keeps the Agent's thread feed beside it
  // only when the Agent has 2+ conversations (wide windows, no stage open, not collapsed).
  const showAgentFeedColumn = shouldShowAgentFeedColumn({
    activeNav,
    agentViewMode,
    hasWorkspaceRenderer: Boolean(renderAgentWorkspace),
    stageOpen,
    threadCount: threadBreadcrumbChatCount,
    collapsed: agentFeedCollapsed,
  });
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

  // The Mac window buttons are wider than the rail, so the 3-column shell gives them
  // a strip of their own. Classic mode's sidebar is wide enough to hold them.
  const macTitleBar = isMacTauri && isFeishuMode;

  const dragRegionStyle = tauriDesktop
    ? ({ WebkitAppRegion: "drag" } as React.CSSProperties)
    : undefined;
  const noDragRegionStyle = tauriDesktop
    ? ({ WebkitAppRegion: "no-drag" } as React.CSSProperties)
    : undefined;

  const connection = { machineName: relay.machineName, online: relay.mode !== "offline" };
  const renderAccountMenu = (variant: "rail" | "named") => (
    <PrecisionAccountMenu
      variant={variant}
      orgName={orgName}
      orgLogo={orgLogo}
      unifiedSpaces={unifiedSpaces}
      activeSpaceId={activeOfficeSpaceId}
      onSelectSpace={onSelectSpace ? handleSelectOfficeSpace : undefined}
      onCreateSpace={onCreateSpace}
      onOpenSpaceMembers={onOpenSpaceMembers}
      allAgents={agents}
      {...(variant === "rail"
        ? {
            connection,
            onOpenConnection: onRelayClick,
            onOpenSettings: () => handleSelectNav("settings"),
          }
        : {})}
    />
  );

  return (
    <div
      className={cn(
        "relative box-border flex h-full min-h-0 w-full overflow-hidden bg-sidebar font-sans text-foreground",
        isFeishuMode ? "p-0" : "py-2 pr-2 pl-0",
        macTitleBar && "pt-9",
        className,
      )}
      data-testid="precision-desktop-shell"
      data-desktop-shell-mode={desktopShellMode}
      data-active-nav={activeNav}
      data-active-stage={shownStageTab}
    >
      {macTitleBar ? (
        <div className="absolute inset-x-0 top-0">
          <AppTitleBar
            isMobile={false}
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
      {isFeishuMode ? (
        <>
          <PrecisionFeishuRail
            tauriDesktop={tauriDesktop}
            dragRegionStyle={dragRegionStyle}
            noDragRegionStyle={noDragRegionStyle}
            activeNav={activeNav}
            onSelectNav={(nav) => {
              if (nav === "chat" && activeNav === "chat") {
                useOdkUiStore.getState().jumpToNextUnread();
              } else {
                handleSelectNav(nav);
              }
            }}
            unreadAttentionCount={feishuChatBadgeCount}
            accountMenu={renderAccountMenu("rail")}
          />
          {activeNav === "chat" || activeNav === "bots" ? (
            <PrecisionFeishuStreamColumn
              unifiedSpaces={unifiedSpaces}
              activeSpaceId={activeOfficeSpaceId}
              scopedAgents={scopedAgents}
              threads={regularThreads}
              botGroups={botGroups}
              pinnedThreadIds={pinnedThreadIds}
              onTogglePinThread={(threadId) => togglePinThread(threadId)}
              threadLiveActivityById={threadLiveActivityById}
              activeThreadId={activeThread?.id ?? null}
              activeBotGroupId={
                agentViewMode === "group" ? selectedBotGroupId : null
              }
              selectedAgentId={selectedAgentId}
              onSelectThread={handleSelectThread}
              onSelectAgent={handleFeishuSelectAgent}
              onSelectAgentThread={handleFeishuSelectAgentThread}
              onStartAgentThread={
                onStartAgentThread
                  ? async (agent) => {
                      setSelectedAgentId(agent.id);
                      const created = await onStartAgentThread(agent);
                      if (created) {
                        handleSelectThread(created);
                      }
                    }
                  : undefined
              }
              onSelectBotGroup={handleFeishuSelectBotGroup}
              onOpenAgentProfile={handleOpenAgentProfile}
              onArchiveAgent={onArchiveAgent}
              onForkThreadToBot={onForkThreadToBot}
              archivedAgents={archivedAgents}
              archivedAgentsLoading={archivedAgentsLoading}
              onLoadArchivedAgents={onLoadArchivedAgents}
              onRestoreAgent={onRestoreAgent}
              onSetAgentGroup={onSetAgentGroup}
              onRenameThread={onRenameThread}
              onHandoffThread={onHandoffThread}
              onAdoptThread={onAdoptThread}
              onDeleteThread={handleDeleteThread}
              onHoverRow={handleFeishuHoverRow}
              onHoverLeave={() => feishuInboxHoverRef.current?.cancel()}
              onTriggerCommandPalette={macTitleBar ? undefined : handleTriggerCommandPalette}
              connection={connection}
              onOpenConnection={onRelayClick}
              onNewChat={onNewChat}
              onNewTerminal={
                onNewTerminal
                  ? () => {
                      if (activeNav !== "chat") handleSelectNav("chat");
                      onNewTerminal();
                    }
                  : undefined
              }
              onNewBotGroup={() => setCreateBotGroupOpen(true)}
              onNewAgent={onNewAgent}
              onNewTask={onNewTask}
              isManageTeamOpen={activeNav === "bots"}
              onOpenManageTeam={() => handleSelectNav("bots")}
              footerNotice={sidebarNotice}
              noDragRegionStyle={noDragRegionStyle}
            />
          ) : activeNav === "tasks" && renderTasksSidebar ? (
            <aside
              className="box-border flex h-full w-[248px] shrink-0 flex-col border-r border-border-outline/80 bg-sidebar/95"
              data-testid="precision-feishu-tasks-column"
              aria-label={t("nav.tasks")}
            >
              <div
                className="flex h-[50px] shrink-0 items-center justify-between gap-1.5 px-3"
                style={noDragRegionStyle}
              >
                <div className="flex min-w-0 flex-1 items-center gap-1.5">
                  <h2 className="shrink-0 text-[14px] font-semibold tracking-tight text-foreground">
                    {t("nav.tasks")}
                  </h2>
                  {renderAccountMenu("named")}
                </div>
                {onNewTask ? (
                  <IconButton
                    variant="ghost"
                    size="icon-xs"
                    onClick={onNewTask}
                    aria-label={isZh ? "新建任务" : "New Task"}
                    title={isZh ? "新建任务 (⌘T)" : "New Task (⌘T)"}
                    data-testid="precision-feishu-new-task"
                    className="size-7 rounded-lg text-foreground-muted hover:bg-surface-hover hover:text-foreground"
                  >
                    <Plus size={15} strokeWidth={2} />
                  </IconButton>
                ) : null}
              </div>
              <div
                className="min-h-0 flex-1 overflow-y-auto px-2 py-2"
                data-testid="precision-tasks-sidebar"
              >
                {renderTasksSidebar()}
              </div>
            </aside>
          ) : null}
        </>
      ) : (
        <PrecisionSidebar
          tauriDesktop={tauriDesktop}
          isMacTauri={isMacTauri}
          dragRegionStyle={dragRegionStyle}
          noDragRegionStyle={noDragRegionStyle}
          navItems={PRECISION_NAV_ITEMS}
          activeNav={activeNav}
          onSelectNav={handleSelectNav}
          orgName={orgName}
          orgLayer={orgLayer}
          orgLogo={orgLogo}
          cloudSignedIn={cloudSignedIn}
          onRenameOrg={onRenameOrg}
          onUploadOrgLogo={onUploadOrgLogo}
          onRemoveOrgLogo={onRemoveOrgLogo}
          onUploadSpaceLogo={onUploadSpaceLogo}
          onRemoveSpaceLogo={onRemoveSpaceLogo}
          unifiedSpaces={unifiedSpaces}
          activeSpaceId={activeOfficeSpaceId}
          onSelectSpace={handleSelectOfficeSpace}
          onCreateSpace={onCreateSpace}
          onOpenSpaceMembers={onOpenSpaceMembers}
          agents={scopedAgents}
          allAgents={agents}
          onMarkAllAgentsRead={onMarkAllAgentsRead}
          hubLoading={hubLoading}
          selectedAgentId={
            agentViewMode === "office" || agentViewMode === "group"
              ? null
              : (workspaceAgent?.id ?? null)
          }
          isPixelOfficeOpen={activeNav === "bots" && agentViewMode === "office"}
          onOpenPixelOffice={() => {
            setSelectedBotGroupId(null);
            setAgentViewMode("office");
            if (controlledNav === undefined) {
              setInternalState((prev) => selectPrecisionNav(prev, "bots"));
            }
            onSelectNav?.("bots");
          }}
          botGroups={botGroups}
          selectedBotGroupId={
            activeNav === "bots" && agentViewMode === "group"
              ? selectedBotGroupId
              : null
          }
          onSelectBotGroup={(group) => {
            setSelectedBotGroupId(group.id);
            setAgentViewMode("group");
            if (controlledNav === undefined) {
              setInternalState((prev) => selectPrecisionNav(prev, "bots"));
            }
            onSelectNav?.("bots");
          }}
          onNewBotGroup={() => setCreateBotGroupOpen(true)}
          agentByTerminalId={agentByTerminalId}
          threadLiveActivityById={threadLiveActivityById}
          threadForks={threadForks}
          activeThread={activeThread}
          pinnedThreadIds={pinnedThreadIds}
          onTogglePinThread={(threadId) => togglePinThread(threadId)}
          regularThreads={regularThreads}
          allThreads={sortedThreads}
          formatThreadRef={formatThreadDisplayRef}
          onTriggerCommandPalette={handleTriggerCommandPalette}
          onSelectAgent={handleSelectAgentClick}
          onSelectAgentThread={(agent, record) => {
            setSelectedAgentId(agent.id);
            handleOpenAgentThread(record);
          }}
          onStartAgentThread={
            onStartAgentThread
              ? async (agent) => {
                  setSelectedAgentId(agent.id);
                  const created = await onStartAgentThread(agent);
                  if (created) {
                    handleOpenAgentThread(created);
                  } else {
                    setAgentViewMode("thread");
                  }
                }
              : undefined
          }
          onOpenAgentProfile={handleOpenAgentProfile}
          onNewAgent={onNewAgent}
          onArchiveAgent={onArchiveAgent}
          onForkThreadToBot={onForkThreadToBot}
          onSetAgentGroup={onSetAgentGroup}
          onUpdateBotGroupOrder={onUpdateBotGroupOrder}
          onNewChat={onNewChat}
          onNewTerminal={
            onNewTerminal
              ? () => {
                  if (activeNav !== "chat") handleSelectNav("chat");
                  onNewTerminal();
                }
              : undefined
          }
          onNewChatInCwd={onNewChatInCwd}
          onNewTask={onNewTask}
          onNewMemo={onNewMemo}
          onNewDoc={onNewDoc}
          onNewTable={onNewTable}
          artifactsMode={artifactsMode}
          onSelectThread={handleSelectThread}
          onRenameThread={onRenameThread}
          onAdoptThread={onAdoptThread}
          onBranchThread={onBranchThread}
          onUnnestThread={onUnnestThread}
          onHandoffThread={onHandoffThread}
          onDeleteThread={handleDeleteThread}
          renderTasksSidebar={renderTasksSidebar}
          relayLabel={relayLabel}
          relayDotVariant={relayDotVariant}
          onRelayClick={onRelayClick}
          resolvedTheme={resolvedTheme}
          onToggleTheme={onToggleTheme}
          accent={accent}
          onSelectAccent={onSelectAccent}
          footerNotice={sidebarNotice}
        />
      )}

      {/* Main Panel (edge-to-edge in Feishu 3-column mode; rounded inset panel in Classic mode) */}
      <main
        className={cn(
          "@container/main box-border flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background-secondary",
          !isFeishuMode &&
            "rounded-2xl border border-border-outline bg-clip-padding shadow-sm",
        )}
        data-testid="precision-main-panel"
      >
        {(() => {
          const isAgentOfficeOrWorkspace =
            activeNav === "bots" &&
            (agentViewMode !== "thread" ||
              !workspaceAgent ||
              (Boolean(renderAgentWorkspace) &&
                workspaceAgentThreads.length === 0));
          const isFeishuGroupChatOpen =
            isFeishuMode &&
            activeNav === "chat" &&
            agentViewMode === "group" &&
            Boolean(selectedBotGroupId);
          const showGridSwitcher =
            splitMode &&
            Boolean(renderChat) &&
            !isAgentOfficeOrWorkspace &&
            !isFeishuGroupChatOpen &&
            // The 3-column shell starts it from the chat's ⋯ menu
            (!isFeishuMode || commandGridMode === "stack");
          const showTopSpaces =
            !isFeishuMode && Boolean(onSelectSpace && unifiedSpaces.length > 0);
          const showPinned = !isFeishuMode && pinnedEntries.length > 0;
          // Tapping 消息 again does this in the 3-column shell
          const showAttentionJump =
            !isFeishuMode && attentionSummary.total > 0 && Boolean(nextAttention);
          if (
            !showTopSpaces &&
            !showPinned &&
            !showGridSwitcher &&
            !showAttentionJump
          ) {
            return null;
          }
          const resolvedOrgName =
            orgName?.trim() || (isZh ? "全部空间" : "All Spaces");
          const orgInitial =
            Array.from(resolvedOrgName)[0]?.toUpperCase() || "A";
          const isOrgOverview =
            activeOfficeSpaceId === ORG_OVERVIEW_SCOPE_ID ||
            !unifiedSpaces.some((sp) => sp.id === activeOfficeSpaceId);
          const totalUnreadAllSpaces = agents.filter((a) => a.unread).length;
          return (
            <div
              className={cn(
                "shrink-0 items-center gap-2 border-b border-border-outline/80 bg-surface/90 px-2.5",
                isFeishuMode ? "justify-end py-0.5" : "py-1",
                !showTopSpaces && !showPinned && !showAttentionJump
                  ? "hidden justify-end @min-[1024px]/main:flex"
                  : "flex",
              )}
              data-testid="precision-top-workspace-bar"
              style={noDragRegionStyle}
            >
              {showTopSpaces ? (
                <div
                  className="flex shrink-0 items-center gap-1.5"
                  data-testid="precision-top-space-strip"
                  data-hover-switch={hoverSwitch}
                  aria-label={isZh ? "工作区快速切换" : "Workspaces"}
                  onWheel={handleTopSpaceWheel}
                  onMouseLeave={() => topSpaceHoverRef.current?.cancel()}
                >
                  <UnstyledAction
                    onClick={() => {
                      topSpaceHoverRef.current?.cancel();
                      handleSelectOfficeSpace(ORG_OVERVIEW_SCOPE_ID);
                    }}
                    onMouseEnter={(e) => {
                      if (!isOrgOverview) {
                        topSpaceHoverRef.current?.schedule(
                          () => handleSelectOfficeSpace(ORG_OVERVIEW_SCOPE_ID),
                          { buttons: e.buttons },
                        );
                      }
                    }}
                    onMouseLeave={() => topSpaceHoverRef.current?.cancel()}
                    aria-label={
                      totalUnreadAllSpaces > 0
                        ? `${resolvedOrgName} · ${totalUnreadAllSpaces} ${isZh ? "未读" : "unread"}`
                        : resolvedOrgName
                    }
                    aria-current={isOrgOverview ? "page" : undefined}
                    title={
                      totalUnreadAllSpaces > 0
                        ? `${resolvedOrgName} · ${isZh ? `${totalUnreadAllSpaces} 个智能体有未读` : `${totalUnreadAllSpaces} unread`}`
                        : resolvedOrgName
                    }
                    data-testid="precision-top-space-all"
                    className={cn(
                      "relative flex size-[26px] shrink-0 items-center justify-center rounded-[7px] border text-[11.5px] font-semibold transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      isOrgOverview
                        ? "border-brand/60 bg-foreground text-background shadow-xs ring-2 ring-brand/25"
                        : "border-border-outline bg-background/80 text-foreground-secondary hover:border-border hover:bg-surface-hover hover:text-foreground",
                    )}
                  >
                    {orgLogo ? (
                      <img
                        src={orgLogo}
                        alt={resolvedOrgName}
                        className="size-full rounded-[6px] object-cover"
                      />
                    ) : (
                      <span aria-hidden="true">{orgInitial}</span>
                    )}
                    {totalUnreadAllSpaces > 0 ? (
                      <span
                        aria-hidden="true"
                        data-testid="precision-top-space-unread-all"
                        className="pointer-events-none absolute -top-1 -right-1 inline-flex h-[14px] min-w-[14px] items-center justify-center rounded-full bg-brand px-1 font-mono text-[9px] font-semibold leading-none text-white ring-2 ring-surface"
                      >
                        {totalUnreadAllSpaces > 9 ? "9+" : totalUnreadAllSpaces}
                      </span>
                    ) : null}
                  </UnstyledAction>

                  {unifiedSpaces.map((sp) => {
                    const isSelected = activeOfficeSpaceId === sp.id;
                    const initial =
                      Array.from(sp.name.trim())[0]?.toUpperCase() || "S";
                    const isShared =
                      sp.role === "member" || (sp.memberCount ?? 0) > 0;
                    const spaceUnreadCount = sp.localSpaceId
                      ? agents.filter(
                          (a) => a.unread && a.spaceId === sp.localSpaceId,
                        ).length
                      : 0;
                    const baseTitle =
                      sp.role === "member"
                        ? `${sp.name} · ${isZh ? "受邀空间" : "Shared space"}`
                        : sp.memberCount && sp.memberCount > 0
                          ? `${sp.name} · ${isZh ? `${sp.memberCount} 位成员` : `${sp.memberCount} members`}`
                          : sp.name;
                    const tileTitle =
                      spaceUnreadCount > 0
                        ? `${baseTitle} · ${isZh ? `${spaceUnreadCount} 未读` : `${spaceUnreadCount} unread`}`
                        : baseTitle;
                    const tileColor = sp.color || "#2563eb";
                    return (
                      <UnstyledAction
                        key={sp.id}
                        onClick={() => {
                          topSpaceHoverRef.current?.cancel();
                          handleSelectOfficeSpace(sp.id);
                        }}
                        onMouseEnter={(e) => {
                          if (!isSelected) {
                            topSpaceHoverRef.current?.schedule(
                              () => handleSelectOfficeSpace(sp.id),
                              { buttons: e.buttons },
                            );
                          }
                        }}
                        onMouseLeave={() => topSpaceHoverRef.current?.cancel()}
                        aria-label={tileTitle}
                        aria-current={isSelected ? "page" : undefined}
                        title={tileTitle}
                        data-testid={`precision-top-space-item-${sp.id}`}
                        style={
                          sp.logo
                            ? undefined
                            : {
                                backgroundColor: isSelected
                                  ? tileColor
                                  : `${tileColor}1f`,
                                color: isSelected ? "#ffffff" : tileColor,
                                borderColor: isSelected
                                  ? tileColor
                                  : `${tileColor}48`,
                              }
                        }
                        className={cn(
                          "relative flex size-[26px] shrink-0 items-center justify-center rounded-[7px] border text-[11.5px] font-semibold leading-none transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                          sp.logo &&
                            (isSelected
                              ? "border-brand/60 shadow-xs ring-2 ring-brand/25"
                              : "border-border-outline hover:border-border"),
                          !sp.logo &&
                            (isSelected
                              ? "shadow-xs ring-2 ring-brand/25"
                              : "hover:brightness-95 dark:hover:brightness-110"),
                        )}
                      >
                        {sp.logo ? (
                          <img
                            src={sp.logo}
                            alt={sp.name}
                            className="size-full rounded-[6px] object-cover"
                          />
                        ) : (
                          <span aria-hidden="true">{initial}</span>
                        )}
                        {spaceUnreadCount > 0 ? (
                          <span
                            aria-hidden="true"
                            data-testid={`precision-top-space-unread-${sp.id}`}
                            className="pointer-events-none absolute -top-1 -right-1 inline-flex h-[14px] min-w-[14px] items-center justify-center rounded-full bg-brand px-1 font-mono text-[9px] font-semibold leading-none text-white ring-2 ring-surface"
                          >
                            {spaceUnreadCount > 9 ? "9+" : spaceUnreadCount}
                          </span>
                        ) : null}
                        {isShared ? (
                          <span
                            aria-hidden="true"
                            data-testid={`precision-top-space-shared-${sp.id}`}
                            className="pointer-events-none absolute -right-0.5 -bottom-0.5 size-[7px] rounded-full bg-emerald-500 ring-[1.5px] ring-surface"
                          />
                        ) : null}
                      </UnstyledAction>
                    );
                  })}
                </div>
              ) : null}

              {showTopSpaces && showPinned ? (
                <div
                  className="h-4 w-px shrink-0 bg-border-outline/80"
                  aria-hidden="true"
                />
              ) : null}

              {showPinned ? (
                <div
                  className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
                  data-testid="precision-pinned-threads-bar"
                  data-hover-switch={hoverSwitch}
                  onPointerMove={() => {
                    if (pinnedHoverRef.current?.isHeld()) {
                      pinnedHoverRef.current.releaseHold();
                    }
                  }}
                  onMouseLeave={() => pinnedHoverRef.current?.cancel()}
                >
                  <Pin
                    size={12}
                    strokeWidth={1.9}
                    className="shrink-0 text-foreground-muted"
                    aria-hidden="true"
                  />
                  {pinnedEntries.map((entry) => {
                    const rec = entry.thread;
                    const isCurrent =
                      (activeNav === "chat" ||
                        (activeNav === "bots" && agentViewMode === "thread")) &&
                      activeThread?.id === rec.id;
                    const showUnread = entry.unread && !isCurrent;
                    const showWaiting = entry.waiting && !isCurrent;
                    const label = entry.label;
                    return (
                      <div
                        key={rec.id}
                        data-testid={`pinned-thread-tab-${rec.id}`}
                        draggable
                        onDragStart={(e) => {
                          e.dataTransfer.setData(
                            COMMAND_GRID_DRAG_MIME,
                            rec.id,
                          );
                          e.dataTransfer.effectAllowed = "copyMove";
                        }}
                        className={cn(
                          "group/pin flex max-w-[210px] shrink-0 items-center gap-1 rounded-lg border px-2 py-1 text-xs transition-colors",
                          isCurrent
                            ? "border-brand/50 bg-brand/10 font-medium text-foreground"
                            : showWaiting
                              ? "border-amber-500/50 bg-amber-500/10 font-medium text-foreground hover:bg-amber-500/15"
                              : showUnread
                                ? "border-brand/45 bg-brand/8 font-semibold text-foreground hover:bg-brand/14"
                                : "border-border-outline/70 bg-background/70 text-foreground-secondary hover:bg-surface-hover hover:text-foreground",
                        )}
                      >
                        <UnstyledAction
                          onClick={() => {
                            pinnedHoverRef.current?.cancel();
                            handleOpenPinnedThread(rec);
                          }}
                          onMouseEnter={(e) => {
                            if (!isCurrent) {
                              pinnedHoverRef.current?.schedule(
                                () => handleOpenPinnedThread(rec),
                                { buttons: e.buttons },
                              );
                            }
                          }}
                          onMouseLeave={() => pinnedHoverRef.current?.cancel()}
                          className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                          title={
                            showWaiting
                              ? `${label} · ${isZh ? "等待回复" : "Waiting"}`
                              : showUnread
                                ? `${label} · ${isZh ? "有未读回复" : "Unread reply"}`
                                : label
                          }
                        >
                          <StatusDot tone={entry.dotTone} size="xs" />
                          <span className="truncate">{label}</span>
                          {showUnread ? (
                            <span
                              data-testid={`pinned-thread-unread-${rec.id}`}
                              className="size-1.5 shrink-0 rounded-full bg-brand ring-2 ring-brand/25"
                              aria-label={isZh ? "有未读消息" : "Unread"}
                            />
                          ) : null}
                        </UnstyledAction>
                        <UnstyledAction
                          onMouseEnter={() => pinnedHoverRef.current?.cancel()}
                          onClick={() => {
                            pinnedHoverRef.current?.hold();
                            unpinThread(rec.id);
                          }}
                          aria-label={
                            isZh ? `取消固定 ${label}` : `Unpin ${label}`
                          }
                          title={isZh ? "取消固定" : "Unpin"}
                          data-testid={`pinned-thread-unpin-${rec.id}`}
                          className="flex size-4 shrink-0 items-center justify-center rounded text-foreground-muted opacity-60 transition-opacity hover:bg-surface-hover hover:text-foreground group-hover/pin:opacity-100"
                        >
                          <X size={11} strokeWidth={2} />
                        </UnstyledAction>
                      </div>
                    );
                  })}
                </div>
              ) : null}

              {showAttentionJump && nextAttention ? (
                <ActionChip
                  tone="brand"
                  onClick={() => {
                    pinnedHoverRef.current?.cancel();
                    handleOpenPinnedThread(nextAttention.thread);
                  }}
                  data-testid="precision-next-attention-btn"
                  title={
                    isZh
                      ? `跳转到 ${nextAttention.label}（${nextAttention.kind === "waiting" ? "待回复" : "未读"}）`
                      : `Jump to ${nextAttention.label} (${nextAttention.kind === "waiting" ? "waiting" : "unread"})`
                  }
                  className={cn(
                    "h-[26px] shrink-0 px-2.5 text-[11.5px] font-medium",
                    !showPinned && "ml-auto",
                  )}
                >
                  {nextAttention.kind === "waiting" ? (
                    <StatusDot tone="wa" size="xs" />
                  ) : (
                    <span
                      className="size-1.5 shrink-0 rounded-full bg-brand"
                      aria-hidden="true"
                    />
                  )}
                  <span>
                    {isZh
                      ? `下一条未读 (${attentionSummary.total})`
                      : `Next unread (${attentionSummary.total})`}
                  </span>
                </ActionChip>
              ) : null}

              {showGridSwitcher ? (
                <div
                  className={cn(
                    "hidden shrink-0 items-center gap-1 @min-[1024px]/main:flex",
                    !showPinned && !showAttentionJump && "ml-auto",
                  )}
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
              ) : null}
            </div>
          );
        })()}
        {(activeNav === "bots" || (isFeishuMode && activeNav === "chat")) &&
        agentViewMode === "group" &&
        selectedBotGroupId ? (
          <PrecisionBotGroupChat
            groupId={selectedBotGroupId}
            agents={agents}
            onGroupDeleted={() => {
              setSelectedBotGroupId(null);
              setAgentViewMode(isFeishuMode ? "thread" : "office");
            }}
          />
        ) : activeNav === "bots" &&
        agentViewMode === "office" &&
        scopedAgents.length > 0 &&
        renderAgentWorkspace ? (
          <PrecisionAgentRoster
            agents={scopedAgents}
            threads={sortedThreads}
            onNewAgent={onNewAgent}
            onOpenAgent={(agent) => {
              setSelectedAgentId(agent.id);
              setAgentWorkspaceInitialTab("sessions");
              setAgentViewMode("workspace");
            }}
          />
        ) : activeNav === "bots" && (agentViewMode === "office" || !workspaceAgent) ? (
          <PrecisionPixelOffice
            agents={agents}
            hubLoading={hubLoading}
            spaces={spaces}
            unifiedSpaces={unifiedSpaces}
            orgName={orgName}
            onRenameOrg={onRenameOrg}
            threads={sortedThreads}
            selectedSpaceId={activeOfficeSpaceId}
            onSelectSpace={handleSelectOfficeSpace}
            onCreateSpace={onCreateSpace}
            onMoveAgentToSpace={onMoveAgentToSpace}
            cloudSignedIn={cloudSignedIn}
            onPromoteSpaceToCloud={onPromoteSpaceToCloud}
            cloudTeamMembers={cloudTeamMembers}
            selectedAgentId={selectedAgentId}
            workspaceInitialTab={agentWorkspaceInitialTab}
            renderAgentWorkspace={renderAgentWorkspace}
            onOpenThread={handleOpenAgentThread}
            onEnterThreadMode={() => setAgentViewMode("thread")}
            onSelectAgent={(agent) => {
              setSelectedAgentId(agent.id);
              if (!renderAgentWorkspace) {
                onSelectAgent?.(agent);
              }
            }}
            onOpenAgentWorkspace={(agent) => {
              setSelectedAgentId(agent.id);
              setAgentWorkspaceInitialTab("sessions");
              setAgentViewMode(renderAgentWorkspace ? "workspace" : "thread");
            }}
            onOpenAgentChat={(agent) => {
              setSelectedAgentId(agent.id);
              const matched = sortedThreads.find(
                (t) =>
                  t.id === agent.terminalId ||
                  agent.sessionIds?.includes(t.id),
              );
              if (matched) {
                handleOpenAgentThread(matched);
              } else {
                handleSelectAgentClick(agent);
              }
            }}
            onNewAgent={onNewAgent}
            onNewTask={onNewTask}
          />
        ) : ((activeNav === "bots" &&
            workspaceAgent &&
            renderAgentWorkspace &&
            (agentViewMode === "workspace" || workspaceAgentThreads.length === 0)) ||
          (isFeishuMode &&
            activeNav === "chat" &&
            workspaceAgent &&
            renderAgentWorkspace &&
            agentViewMode === "workspace")) ? (
          renderAgentWorkspace({
            agent: workspaceAgent,
            initialTab: agentWorkspaceInitialTab,
            onOpenThread: handleOpenAgentThread,
            onEnterThreadMode: () => setAgentViewMode("thread"),
          })
        ) : splitMode ? (
          <div
            ref={splitContainerRef}
            className={cn(
              "flex min-h-0 min-w-0 flex-1",
              resizingSplit && "select-none",
            )}
            data-testid="precision-chat-split"
          >
            {commandGridMode === "stack" &&
            reconciledGridSlots.length >= 2 &&
            renderChat ? (
              <section
                className={cn(
                  "box-border flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background-secondary",
                  stageOpen && stageMaximized && "hidden",
                )}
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
              </section>
            ) : (
            <>
            {showAgentFeedColumn && threadBreadcrumbAgent && renderAgentWorkspace ? (
              <div
                className="hidden w-[300px] shrink-0 flex-col overflow-hidden border-r border-border-outline @min-[1100px]/main:flex"
                data-testid="agent-thread-feed-column"
              >
                {renderAgentWorkspace({
                  agent: threadBreadcrumbAgent,
                  layout: "column",
                  selectedThreadId: activeThread?.id ?? null,
                  onOpenThread: handleOpenAgentThread,
                  onEnterThreadMode: () => setAgentViewMode("thread"),
                })}
              </div>
            ) : null}
            <section
              className={cn(
                "box-border flex min-h-0 flex-col overflow-hidden bg-background-secondary",
                stageOpen && stageMaximized
                  ? "hidden"
                  : stageOpen
                    ? "shrink-0"
                    : "odk-shell-chat--expanded w-auto flex-1 border-r-0",
              )}
              style={
                stageOpen && !stageMaximized
                  ? { width: chatSplitWidth }
                  : undefined
              }
              aria-label={t("nav.chat")}
              data-testid="precision-chat-column"
            >
              {!isFeishuMode && activeNav === "bots" && threadBreadcrumbAgent && renderAgentWorkspace ? (
                <div
                  className="flex shrink-0 items-center justify-between gap-2 border-b border-border-outline bg-surface/80 px-3.5 py-2"
                  data-testid="agent-thread-breadcrumb"
                >
                  <div className="flex min-w-0 items-center gap-1.5 text-[12.5px]">
                    <Button
                      variant="ghost"
                      size="xs"
                      onClick={() => {
                        setSelectedAgentId(threadBreadcrumbAgent.id);
                        setAgentWorkspaceInitialTab("sessions");
                        setAgentViewMode("workspace");
                      }}
                      className="gap-1 px-1.5 font-semibold text-foreground-secondary hover:text-foreground"
                    >
                      <ArrowLeft size={13} />
                      <span>{threadBreadcrumbAgent.name}</span>
                    </Button>
                    <span className="text-foreground-muted">/</span>
                    <span className="truncate font-medium text-foreground">
                      {activeThread
                        ? cleanConversationTitle(activeThread.title) ||
                          activeThread.ref
                        : isZh
                          ? "对话"
                          : "Conversation"}
                    </span>
                    {activeThread &&
                    threadBreadcrumbAgent.sessionTaskRefs?.[activeThread.id] ? (
                      <Badge variant="info" size="sm" className="shrink-0">
                        {threadBreadcrumbAgent.sessionTaskRefs[activeThread.id]}
                      </Badge>
                    ) : null}
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {canToggleAgentFeedColumn ? (
                      <IconButton
                        variant="ghost"
                        size="icon-xs"
                        onClick={() => setAgentFeedCollapsed((prev) => !prev)}
                        aria-label={
                          agentFeedCollapsed
                            ? isZh
                              ? "展开话题列表"
                              : "Show thread list"
                            : isZh
                              ? "收起话题列表"
                              : "Hide thread list"
                        }
                        title={
                          agentFeedCollapsed
                            ? isZh
                              ? "展开话题列表"
                              : "Show thread list"
                            : isZh
                              ? "收起话题列表"
                              : "Hide thread list"
                        }
                        className="hidden shrink-0 @min-[1100px]/main:inline-flex"
                        data-testid="agent-thread-feed-toggle"
                      >
                        {agentFeedCollapsed ? (
                          <PanelLeftOpen size={13} />
                        ) : (
                          <PanelLeftClose size={13} />
                        )}
                      </IconButton>
                    ) : null}
                    <Button
                      variant="outline"
                      size="xs"
                      onClick={() => {
                        setSelectedAgentId(threadBreadcrumbAgent.id);
                        setAgentWorkspaceInitialTab("sessions");
                        setAgentViewMode("workspace");
                      }}
                      className={cn(
                        "shrink-0",
                        showAgentFeedColumn && "@min-[1100px]/main:hidden",
                      )}
                    >
                      {isZh
                        ? `全部话题 (${threadBreadcrumbChatCount})`
                        : `All threads (${threadBreadcrumbChatCount})`}
                    </Button>
                    {showAgentFeedColumn ? (
                      <IconButton
                        variant="ghost"
                        size="icon-xs"
                        onClick={() => {
                          setSelectedAgentId(threadBreadcrumbAgent.id);
                          setAgentWorkspaceInitialTab("sessions");
                          setAgentViewMode("workspace");
                        }}
                        aria-label={isZh ? "关闭话题" : "Close thread"}
                        title={isZh ? "关闭话题" : "Close thread"}
                        className="hidden shrink-0 @min-[1100px]/main:inline-flex"
                        data-testid="agent-thread-close"
                      >
                        <X size={13} />
                      </IconButton>
                    ) : null}
                  </div>
                </div>
              ) : null}
              {renderChat ? (
                renderChat({
                  activeThread,
                  activeStageTab: shownStageTab,
                  onSelectStageTab: handleSelectStageTab,
                  stageOpen,
                  onToggleStage: handleToggleStage,
                  onOpenSideBySide:
                    isFeishuMode &&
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
            </section>
            </>
            )}

            {stageOpen && !stageMaximized && commandGridMode === "single" ? (
              <div
                role="separator"
                aria-orientation="vertical"
                aria-label={
                  isZh ? "拖动调整对话与工作区宽度" : "Resize chat and stage panes"
                }
                aria-valuemin={PRECISION_CHAT_COLUMN_MIN_WIDTH}
                aria-valuenow={chatSplitWidth}
                tabIndex={0}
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
                className="group relative z-10 -mx-1 flex w-2 shrink-0 cursor-col-resize touch-none select-none items-center justify-center focus:outline-none"
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    "h-full transition-colors",
                    resizingSplit
                      ? "w-[2px] bg-brand"
                      : "w-px bg-border-outline group-hover:w-[2px] group-hover:bg-brand/60 group-focus-visible:w-[2px] group-focus-visible:bg-brand",
                  )}
                />
              </div>
            ) : null}

            {stageOpen ? (
              <section
                className={cn(
                  "flex min-h-0 min-w-0 flex-col overflow-hidden bg-background-secondary",
                  commandGridMode !== "single" && !stageMaximized
                    ? "w-[380px] shrink-0 border-l border-border-outline"
                    : "flex-1",
                )}
                aria-label="Live stage"
                data-testid="precision-live-stage"
              >
                <div
                  className="box-border flex h-[52px] shrink-0 items-center justify-between gap-3 border-b border-border-outline bg-surface pr-3 pl-4"
                  style={dragRegionStyle}
                  data-tauri-drag-region={tauriDesktop ? true : undefined}
                >
                  <Tabs
                    value={shownStageTab}
                    onValueChange={(val) =>
                      handleSelectStageTab(val as PrecisionStageTab)
                    }
                    style={noDragRegionStyle}
                  >
                    <TabsList
                      size="sm"
                      aria-label="Live stage views"
                      style={noDragRegionStyle}
                    >
                      {(() => {
                        const tabCounts = getStageTabCounts?.({
                          activeThread,
                          activeAgent,
                        });
                        return visibleStageTabs(
                          shownStageTab,
                          hasStageProfile,
                          hideStageTerminal,
                          tabCounts?.task,
                        ).map((id) => {
                          const count = id === "task" ? (tabCounts?.task ?? 0) : 0;
                          return (
                            <TabsTab
                              key={id}
                              value={id}
                              style={noDragRegionStyle}
                              data-testid={`precision-stage-tab-${id}`}
                              className="h-7 gap-1.5 px-2.5 text-[12.5px]"
                            >
                              <span>{stageTabLabel(id, isZh)}</span>
                              {count > 0 ? (
                                <span
                                  data-testid={`precision-stage-tab-count-${id}`}
                                  className="inline-flex h-[16px] min-w-[16px] items-center justify-center rounded-full bg-foreground/[0.08] px-1 font-mono text-[10.5px] font-medium leading-none text-foreground-secondary"
                                >
                                  {count > 99 ? "99+" : count}
                                </span>
                              ) : null}
                            </TabsTab>
                          );
                        });
                      })()}
                    </TabsList>
                  </Tabs>
                  <div
                    className="inline-flex shrink-0 items-center gap-1"
                    style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
                  >
                    <IconButton
                      variant="ghost"
                      size="icon-sm"
                      onClick={() => setStageMaximized((prev) => !prev)}
                      aria-label={
                        stageMaximized
                          ? isZh
                            ? "还原分屏"
                            : "Restore split"
                          : isZh
                            ? "放大至全宽"
                            : "Expand to full width"
                      }
                      title={
                        stageMaximized
                          ? isZh
                            ? "还原分屏"
                            : "Restore split"
                          : isZh
                            ? "放大至全宽"
                            : "Expand to full width"
                      }
                      data-testid="precision-stage-maximize"
                    >
                      {stageMaximized ? (
                        <Minimize2 size={14} strokeWidth={1.8} />
                      ) : (
                        <Maximize2 size={14} strokeWidth={1.8} />
                      )}
                    </IconButton>
                    <IconButton
                      variant="ghost"
                      size="icon-sm"
                      onClick={handleToggleStage}
                      aria-label={isZh ? "收起侧面板" : "Close side panel"}
                      title={isZh ? "收起侧面板" : "Close side panel"}
                      data-testid="precision-stage-collapse"
                    >
                      <X size={17} strokeWidth={1.8} />
                    </IconButton>
                  </div>
                </div>

                <div
                  className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-surface"
                  role="tabpanel"
                  data-testid={`precision-stage-panel-${shownStageTab}`}
                >
                  {renderStageContent()}
                </div>
              </section>
            ) : (
              chatAside
            )}
          </div>
        ) : (
          <div
            className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
            data-testid={`precision-view-${activeNav}`}
          >
            {activeNav === "tasks" ? (
              renderMultiList ? (
                renderMultiList({
                  activeThread,
                  onOpenThread: handleOpenThreadById,
                })
              ) : (
                <div className={SLOT_EMPTY_CLASS}>{t("nav.tasks")}</div>
              )
            ) : activeNav === "docs" ? (
              renderTaskDoc ? (
                renderTaskDoc({ mode: "doc", activeThread, surface: "nav" })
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
      </main>

      {/* Coss UI Command Palette (⌘K) */}
      <PrecisionCommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        agents={agents}
        threads={sortedThreads}
        tasks={paletteTasks}
        onSelectAgent={isFeishuMode ? handleFeishuSelectAgent : handleSelectAgentClick}
        onSelectThread={handleSelectThread}
        onNewChat={() => onNewChat?.()}
        onNewTask={onNewTask}
        onSelectNav={handleSelectNav}
      />

      <CreateBotGroupDialog
        open={createBotGroupOpen}
        onOpenChange={setCreateBotGroupOpen}
        agents={scopedAgents.length > 0 ? scopedAgents : agents}
        spaceId={activeGroupSpaceId}
        onCreated={(created) => {
          setSelectedBotGroupId(created.id);
          setAgentViewMode("group");
          const targetNav = isFeishuMode ? "chat" : "bots";
          if (controlledNav === undefined) {
            setInternalState((prev) => selectPrecisionNav(prev, targetNav));
          }
          onSelectNav?.(targetNav);
        }}
      />
    </div>
  );
}
