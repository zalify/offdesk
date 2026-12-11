import React, {
  useCallback,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import {
  Check,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Copy,
  FileText,
  Folder,
  FolderTree,
  GitBranch,
  List,
  Maximize2,
  MessageSquare,
  Minimize2,
  Moon,
  Palette,
  PanelRightClose,
  Pencil,
  Plus,
  Settings,
  SlidersHorizontal,
  Sun,
  Trash2,
  UserPlus,
} from "lucide-react";
import type {
  LocalAgentTaskRecord,
  LocalAgentTaskStatus,
} from "@offdesk/shared";
import { useI18n, type MessageKey } from "@/lib/i18n";
import {
  ACCENT_DEFINITIONS,
  ACCENT_PRESETS,
  DEFAULT_ACCENT_PRESET,
  type AccentPreset,
} from "@/lib/themes";
import {
  localTaskRefStore,
  type LocalTaskRefStore,
} from "@/lib/localTaskRefs";
import { detectOS, isTauri, isTauriMobile } from "@/lib/platform";
import { cn } from "@/lib/cn";
import { Logo } from "./Primitives.web";
import {
  ConversationAgentLogo,
  cleanConversationTitle,
  resolveConversationAgent,
} from "./PrecisionAgentIcon.web";
import { PrecisionCommandPalette } from "./PrecisionCommandPalette.web";
import {
  Button,
  Dialog,
  DialogBody,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
} from "./ui";

export const PRECISION_SIDEBAR_WIDTH = 236;
export const PRECISION_CHAT_COLUMN_WIDTH = 468;

export type PrecisionNavItemId = "chat" | "tasks" | "docs" | "files";
export type PrecisionPrimaryView = PrecisionNavItemId | "settings";
export type PrecisionStageTab =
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
  isManager?: boolean;
  status: "working" | "waiting" | "idle" | "offline";
  unread?: boolean;
  cwd?: string | null;
}
export type PrecisionRelayMode =
  | "direct"
  | "encrypted"
  | "autoSwitch"
  | "remoteApproval"
  | "offline";

export interface PrecisionRelayStatus {
  machineName: string;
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
  { id: "tasks", labelKey: "nav.tasks" },
  { id: "docs", labelKey: "nav.docsCanvas" },
  { id: "files", labelKey: "nav.files" },
] as const;

export const PRECISION_STAGE_TABS: readonly {
  id: PrecisionStageTab;
  labelKey: MessageKey;
}[] = [
  { id: "canvas", labelKey: "stage.canvas" },
  { id: "doc", labelKey: "stage.doc" },
  { id: "task", labelKey: "stage.task" },
  { id: "files", labelKey: "stage.files" },
  { id: "terminal", labelKey: "stage.terminal" },
] as const;

export function createPrecisionShellState(
  initial?: Partial<PrecisionDesktopShellState>,
): PrecisionDesktopShellState {
  return {
    activeNav: initial?.activeNav ?? "chat",
    activeStageTab: initial?.activeStageTab ?? "canvas",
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
  return activeNav === "chat";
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
    case "not-started":
    default:
      return "idle";
  }
}

export function formatThreadDisplayRef(record: LocalAgentTaskRecord): string {
  return record.cloudBinding?.cloudRef ?? record.ref;
}

const STATUS_SORT_WEIGHT: Record<LocalAgentTaskStatus, number> = {
  "in-progress": 0,
  "in-review": 1,
  "not-started": 2,
  done: 3,
};

export function sortActiveThreads(
  records: readonly LocalAgentTaskRecord[],
): LocalAgentTaskRecord[] {
  return [...records].sort((a, b) => {
    const statusDiff =
      STATUS_SORT_WEIGHT[a.status] - STATUS_SORT_WEIGHT[b.status];
    if (statusDiff !== 0) return statusDiff;
    if (a.updatedAt !== b.updatedAt) return b.updatedAt - a.updatedAt;
    return a.ref.localeCompare(b.ref);
  });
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

export const SIDEBAR_THREAD_VIEW_STORAGE_KEY = "offdesk:sidebar-thread-view";
export type SidebarThreadViewMode = "recent" | "project";

export interface ThreadWorktreeBucket {
  key: string;
  name: string | null;
  cwd: string;
  threads: LocalAgentTaskRecord[];
}

export interface ThreadProjectGroup {
  key: string;
  name: string;
  cwd: string;
  worktrees: ThreadWorktreeBucket[];
  totalCount: number;
}

function parseProjectAndWorktree(rawCwd?: string | null): {
  projectKey: string;
  projectName: string;
  projectCwd: string;
  worktreeName: string | null;
  worktreeCwd: string;
} {
  const trimmed = (rawCwd ?? "").trim();
  if (!trimmed || trimmed === "~") {
    return {
      projectKey: "~",
      projectName: "~",
      projectCwd: "~",
      worktreeName: null,
      worktreeCwd: "~",
    };
  }
  const normalized =
    trimmed.length > 1 ? trimmed.replace(/[\\/]+$/, "") : trimmed;

  // Match nested worktree paths: <project>/.worktrees/<branch> or <project>/worktrees/<branch>
  const worktreeMatch = normalized.match(
    /^(.+?)[\\/](?:\.worktrees|worktrees)[\\/](.+)$/,
  );
  if (worktreeMatch) {
    const projectCwd = worktreeMatch[1] || "~";
    const worktreeName = worktreeMatch[2] || "worktree";
    const parts = projectCwd.split(/[\\/]/).filter(Boolean);
    const projectName = parts[parts.length - 1] ?? projectCwd;
    return {
      projectKey: projectCwd,
      projectName,
      projectCwd,
      worktreeName,
      worktreeCwd: normalized,
    };
  }

  const parts = normalized.split(/[\\/]/).filter(Boolean);
  const projectName = parts[parts.length - 1] ?? normalized;
  return {
    projectKey: normalized,
    projectName,
    projectCwd: normalized,
    worktreeName: null,
    worktreeCwd: normalized,
  };
}

/**
 * Group threads into collapsible `Project -> Worktree -> Session` buckets while
 * preserving the input recency order of projects, worktrees, and threads.
 */
export function groupThreadsByProject(
  threads: readonly LocalAgentTaskRecord[],
): ThreadProjectGroup[] {
  const projectMap = new Map<string, ThreadProjectGroup>();
  const groups: ThreadProjectGroup[] = [];

  for (const record of threads) {
    const parsed = parseProjectAndWorktree(record.cwd);
    let group = projectMap.get(parsed.projectKey);
    if (!group) {
      group = {
        key: parsed.projectKey,
        name: parsed.projectName,
        cwd: parsed.projectCwd,
        worktrees: [],
        totalCount: 0,
      };
      projectMap.set(parsed.projectKey, group);
      groups.push(group);
    }

    const wtKey = parsed.worktreeName
      ? `${parsed.projectKey}::${parsed.worktreeName}`
      : `${parsed.projectKey}::__main__`;
    let bucket = group.worktrees.find((w) => w.key === wtKey);
    if (!bucket) {
      bucket = {
        key: wtKey,
        name: parsed.worktreeName,
        cwd: parsed.worktreeCwd,
        threads: [],
      };
      group.worktrees.push(bucket);
    }
    bucket.threads.push(record);
    group.totalCount += 1;
  }

  return groups;
}

export function resolveActiveThread(
  threads: readonly LocalAgentTaskRecord[],
  activeThreadId: string | null,
): LocalAgentTaskRecord | null {
  if (threads.length === 0) return null;
  if (activeThreadId) {
    const matched = threads.find(
      (rec) => rec.id === activeThreadId || rec.ref === activeThreadId,
    );
    if (matched) return matched;
  }
  return threads[0] ?? null;
}

export interface PrecisionDesktopShellProps {
  /** Controlled active nav item; omit for uncontrolled internal state. */
  activeNav?: PrecisionPrimaryView;
  defaultNav?: PrecisionPrimaryView;
  onSelectNav?: (nav: PrecisionPrimaryView) => void;

  /** Controlled active right-stage tab when in chat split view. */
  activeStageTab?: PrecisionStageTab;
  defaultStageTab?: PrecisionStageTab;
  onSelectStageTab?: (tab: PrecisionStageTab) => void;
  /** Whether the right-side supplementary stage is open by default. Defaults to `false`. */
  defaultStageOpen?: boolean;

  /** Controlled active thread id or ODK ref. */
  activeThreadId?: string | null;
  defaultThreadId?: string | null;
  onSelectThread?: (record: LocalAgentTaskRecord) => void;
  /** Called when the user deletes a conversation from the sidebar context menu. */
  onDeleteThread?: (record: LocalAgentTaskRecord) => void;
  /** Called when the user renames a conversation title. */
  onRenameThread?: (record: LocalAgentTaskRecord, nextTitle: string) => void;
  /** Called when the user clicks "+ New chat" in the left sidebar. */
  onNewChat?: () => void;
  /** Called when the user clicks the per-project/worktree `+` button in grouped view. */
  onNewChatInCwd?: (cwd: string) => void;
  /** Called when the user clicks the circular `+` button at the end of the Agents strip. */
  onNewAgent?: () => void;

  /** Slack-style AI Members (Hub TerminalBots) displayed above regular threads. */
  agents?: readonly PrecisionAgentMember[];
  /** Called when the user selects an AI Member to open its direct chat. */
  onSelectAgent?: (agent: PrecisionAgentMember) => void;
  /** Called when the user promotes a regular conversation into an AI Member. */
  onAdoptThread?: (record: LocalAgentTaskRecord) => void;
  /** Called when the user archives an AI Member from its context menu. */
  onArchiveAgent?: (agent: PrecisionAgentMember) => void;
  /** Render-prop for the AI Member dossier (Soul / Rules / Memory) stage. */
  renderAgentDossier?: (ctx: {
    agent: PrecisionAgentMember;
    activeThread: LocalAgentTaskRecord | null;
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

  /** Command palette (`⌘K`) trigger callback. */
  onOpenCommandPalette?: () => void;

  /** Render-prop slots */
  renderChat?: (ctx: {
    activeThread: LocalAgentTaskRecord | null;
    activeStageTab: PrecisionStageTab;
    onSelectStageTab: (tab: PrecisionStageTab) => void;
    stageOpen: boolean;
    onToggleStage: () => void;
  }) => ReactNode;
  renderCanvas?: (ctx: { activeThread: LocalAgentTaskRecord | null }) => ReactNode;
  renderTaskDoc?: (ctx: {
    mode: "doc" | "task";
    activeThread: LocalAgentTaskRecord | null;
    surface?: "stage" | "nav";
  }) => ReactNode;
  renderFiles?: (ctx: {
    activeThread: LocalAgentTaskRecord | null;
    surface: "stage" | "nav";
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

const NAV_ICONS: Record<
  PrecisionNavItemId,
  React.ComponentType<{ size?: number; strokeWidth?: number; className?: string }>
> = {
  chat: MessageSquare,
  tasks: CheckSquare,
  docs: FileText,
  files: Folder,
};

const DOT_VARIANT_CLASSES: Record<PrecisionDotVariant, string> = {
  idle: "bg-foreground-muted/70",
  run: "bg-brand",
  wa: "bg-amber-600 dark:bg-amber-500",
  ok: "bg-green-600 dark:bg-green-500",
  err: "bg-danger",
};

function dotClass(variant: PrecisionDotVariant): string {
  return cn(
    "inline-block h-1.5 w-1.5 shrink-0 rounded-full",
    DOT_VARIANT_CLASSES[variant],
  );
}

const AGENT_PRESENCE_CLASSES: Record<PrecisionAgentMember["status"], string> = {
  working: "bg-brand",
  idle: "bg-success",
  waiting: "bg-warning",
  offline: "bg-foreground-muted",
};

const SLOT_EMPTY_CLASS =
  "flex flex-1 items-center justify-center p-6 font-mono text-xs text-foreground-muted";

export function PrecisionDesktopShell({
  activeNav: controlledNav,
  defaultNav = "chat",
  onSelectNav,
  activeStageTab: controlledStageTab,
  defaultStageTab = "canvas",
  onSelectStageTab,
  defaultStageOpen = false,
  activeThreadId: controlledThreadId,
  defaultThreadId = null,
  onSelectThread,
  onDeleteThread,
  onRenameThread,
  onNewChat,
  onNewChatInCwd,
  onNewAgent,
  agents = [],
  onSelectAgent,
  onAdoptThread,
  onArchiveAgent,
  renderAgentDossier,
  threads: providedThreads,
  taskRefStore = localTaskRefStore,
  relay = DEFAULT_RELAY_STATUS,
  onRelayClick,
  resolvedTheme = "light",
  onToggleTheme,
  accent = DEFAULT_ACCENT_PRESET,
  onSelectAccent,
  onOpenCommandPalette,
  renderChat,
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
  const [accentMenuOpen, setAccentMenuOpen] = useState(false);

  const [stageOpen, setStageOpen] = useState<boolean>(defaultStageOpen);
  const [stageMaximized, setStageMaximized] = useState<boolean>(false);
  const [paletteOpen, setPaletteOpen] = useState<boolean>(false);
  const [threadViewMode, setThreadViewMode] = useState<SidebarThreadViewMode>(
    () => {
      if (typeof window === "undefined") return "recent";
      try {
        const saved = window.localStorage.getItem(
          SIDEBAR_THREAD_VIEW_STORAGE_KEY,
        );
        return saved === "project" ? "project" : "recent";
      } catch {
        return "recent";
      }
    },
  );
  const [collapsedProjects, setCollapsedProjects] = useState<
    Record<string, boolean>
  >({});
  const handleChangeThreadViewMode = useCallback(
    (mode: SidebarThreadViewMode) => {
      setThreadViewMode(mode);
      try {
        window.localStorage.setItem(SIDEBAR_THREAD_VIEW_STORAGE_KEY, mode);
      } catch {
        // Ignore storage errors in private / SSR contexts.
      }
    },
    [],
  );
  const toggleProjectCollapsed = useCallback((projectKey: string) => {
    setCollapsedProjects((prev) => ({
      ...prev,
      [projectKey]: !prev[projectKey],
    }));
  }, []);
  const [contextMenu, setContextMenu] = useState<
    | { kind: "thread"; x: number; y: number; record: LocalAgentTaskRecord }
    | { kind: "agent"; x: number; y: number; agent: PrecisionAgentMember }
    | null
  >(null);
  const [renameTarget, setRenameTarget] =
    useState<LocalAgentTaskRecord | null>(null);
  const [renameDraft, setRenameDraft] = useState("");

  useEffect(() => {
    const onGlobalKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (onOpenCommandPalette) {
          onOpenCommandPalette();
        } else {
          setPaletteOpen((prev) => !prev);
        }
      }
    };
    window.addEventListener("keydown", onGlobalKeyDown);
    return () => window.removeEventListener("keydown", onGlobalKeyDown);
  }, [onOpenCommandPalette]);

  useEffect(() => {
    if (!contextMenu) return;
    const close = () => setContextMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("click", close);
    window.addEventListener("contextmenu", close);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("click", close);
      window.removeEventListener("contextmenu", close);
      window.removeEventListener("keydown", onKey);
    };
  }, [contextMenu]);

  const [internalState, setInternalState] = useState<PrecisionDesktopShellState>(
    () =>
      createPrecisionShellState({
        activeNav: defaultNav,
        activeStageTab: defaultStageTab,
        activeThreadId: defaultThreadId,
      }),
  );

  const activeNav = controlledNav ?? internalState.activeNav;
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

  const agentTerminalIds = useMemo(
    () => new Set(agents.map((a) => a.terminalId)),
    [agents],
  );

  const regularThreads = useMemo(
    () => sortedThreads.filter((rec) => !agentTerminalIds.has(rec.id)),
    [agentTerminalIds, sortedThreads],
  );

  const activeThread = useMemo(
    () => resolveActiveThread(sortedThreads, activeThreadId),
    [sortedThreads, activeThreadId],
  );

  const activeAgent = useMemo(
    () =>
      activeThread
        ? (agents.find((a) => a.terminalId === activeThread.id) ?? null)
        : null,
    [activeThread, agents],
  );

  const handleSelectNav = useCallback(
    (nav: PrecisionPrimaryView) => {
      if (controlledNav === undefined) {
        setInternalState((prev) => selectPrecisionNav(prev, nav));
      }
      onSelectNav?.(nav);
    },
    [controlledNav, onSelectNav],
  );

  const handleSelectStageTab = useCallback(
    (tab: PrecisionStageTab) => {
      setStageOpen(true);
      if (controlledStageTab === undefined) {
        setInternalState((prev) => selectPrecisionStageTab(prev, tab));
      }
      onSelectStageTab?.(tab);
    },
    [controlledStageTab, onSelectStageTab],
  );

  const handleToggleStage = useCallback(() => {
    setStageOpen((prev) => {
      if (prev) setStageMaximized(false);
      return !prev;
    });
  }, []);

  const handleSelectThread = useCallback(
    (record: LocalAgentTaskRecord) => {
      if (controlledThreadId === undefined || controlledNav === undefined) {
        setInternalState((prev) => selectPrecisionThread(prev, record.id));
      }
      if (controlledNav !== "chat") {
        onSelectNav?.("chat");
      }
      onSelectThread?.(record);
    },
    [controlledNav, controlledThreadId, onSelectNav, onSelectThread],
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

  const relayLabel = formatRelayStatusLabel(relay, t);
  const relayDotVariant = getRelayDotVariant(relay.mode);
  const splitMode = isSplitChatLayout(activeNav);
  const tauriDesktop = isTauri() && !isTauriMobile();
  const isMacTauri = tauriDesktop && detectOS() === "macos";

  const renderStageContent = () => {
    switch (activeStageTab) {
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

  const dragRegionStyle = tauriDesktop
    ? ({ WebkitAppRegion: "drag" } as React.CSSProperties)
    : undefined;
  const noDragRegionStyle = tauriDesktop
    ? ({ WebkitAppRegion: "no-drag" } as React.CSSProperties)
    : undefined;

  return (
    <div
      className={cn(
        "box-border flex h-full min-h-0 w-full overflow-hidden bg-background py-2 pr-2 pl-0 font-sans text-foreground",
        className,
      )}
      data-testid="precision-desktop-shell"
      data-active-nav={activeNav}
      data-active-stage={activeStageTab}
    >
      {/* 236px Inset Sidebar */}
      <aside
        className="box-border flex min-h-0 w-[236px] shrink-0 select-none flex-col gap-2.5 pt-2 pr-2.5 pb-1 pl-3"
        aria-label="Primary navigation"
        data-testid="precision-sidebar"
      >
        {isMacTauri ? (
          <div
            className="-mt-1 -mr-2.5 -mb-1 -ml-3 h-[18px] shrink-0"
            style={{ WebkitAppRegion: "drag" } as React.CSSProperties}
            data-tauri-drag-region
            aria-hidden="true"
          />
        ) : null}

        <div
          className="flex min-h-8 items-center justify-between gap-2 px-1"
          style={dragRegionStyle}
          data-tauri-drag-region={tauriDesktop ? true : undefined}
        >
          <div className="inline-flex min-w-0 items-center gap-2">
            <Logo size={22} title="ODK" />
            <span className="whitespace-nowrap font-sans text-[15px] font-semibold tracking-[0.02em] text-foreground">
              ODK
            </span>
          </div>
          <Button
            variant="outline"
            size="xs"
            className="h-[26px] gap-1 rounded-[7px] px-2 text-xs text-foreground-muted hover:border-border hover:bg-surface hover:text-foreground"
            style={noDragRegionStyle}
            onClick={() => {
              if (onOpenCommandPalette) {
                onOpenCommandPalette();
              } else {
                setPaletteOpen(true);
              }
            }}
            aria-label={t("nav.searchPlaceholder")}
            title={t("nav.searchPlaceholder")}
            data-testid="precision-cmdk-trigger"
          >
            ⌘K
          </Button>
        </div>

        {agents.length > 0 || onNewAgent ? (
          <div
            className="flex shrink-0 flex-col gap-1.5 pt-0.5 pb-1.5"
            data-testid="precision-agents-list"
          >
            <div className="px-1 font-sans text-[11.5px] font-medium text-foreground-muted">
              {`Bots (${agents.length})`}
            </div>
            <div
              className="flex items-start gap-2 overflow-x-auto px-0.5 pt-0.5 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
              role="list"
              aria-label="Bots"
            >
              {agents.map((agent) => {
                const isActive = activeThread?.id === agent.terminalId;
                const initial = (agent.name.trim()[0] ?? "A").toUpperCase();
                return (
                  <button
                    key={agent.id}
                    type="button"
                    role="listitem"
                    className={cn(
                      "box-border flex w-[52px] shrink-0 cursor-pointer flex-col items-center gap-1 rounded-[10px] border-0 bg-transparent px-0.5 py-1 font-sans transition-colors duration-150 hover:bg-surface-hover/50 hover:text-foreground",
                      isActive ? "text-foreground" : "text-foreground-muted",
                    )}
                    data-active={isActive ? "true" : "false"}
                    data-testid={`precision-agent-${agent.id}`}
                    onClick={() => {
                      if (onSelectAgent) {
                        onSelectAgent(agent);
                      } else {
                        handleOpenThreadById(agent.terminalId);
                      }
                      if (controlledNav === undefined) {
                        setInternalState((prev) => selectPrecisionNav(prev, "chat"));
                      }
                      onSelectNav?.("chat");
                    }}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setContextMenu({
                        kind: "agent",
                        x: e.clientX,
                        y: e.clientY,
                        agent,
                      });
                    }}
                    title={agent.role ? `${agent.name} · ${agent.role}` : agent.name}
                  >
                    <span
                      className={cn(
                        "relative inline-flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-full border text-[13.5px] font-semibold shadow-sm transition-all duration-150",
                        isActive
                          ? "border-brand bg-brand-soft text-brand ring-2 ring-foreground/[0.08]"
                          : "border-border-outline bg-surface text-foreground",
                      )}
                      aria-hidden="true"
                    >
                      {initial}
                      <span
                        className={cn(
                          "absolute -right-px -bottom-px h-[9px] w-[9px] rounded-full border-2 border-background",
                          AGENT_PRESENCE_CLASSES[agent.status],
                        )}
                        data-state={agent.status}
                      />
                      {agent.unread ? (
                        <span
                          className="absolute -top-px -right-px h-2 w-2 rounded-full border-[1.5px] border-background bg-brand"
                          aria-label="Unread"
                        />
                      ) : null}
                    </span>
                    <span className="w-full truncate text-center text-[11px] font-medium leading-[1.2]">
                      {agent.name}
                    </span>
                  </button>
                );
              })}
              {onNewAgent ? (
                <button
                  type="button"
                  role="listitem"
                  data-testid="precision-add-agent-btn"
                  onClick={onNewAgent}
                  title={isZh ? "新建 Bot" : "New Bot"}
                  aria-label={isZh ? "新建 Bot" : "New Bot"}
                  className="box-border flex w-[52px] shrink-0 cursor-pointer flex-col items-center gap-1 rounded-[10px] border-0 bg-transparent px-0.5 py-1 font-sans text-foreground-muted transition-colors duration-150 hover:bg-surface-hover/50 hover:text-foreground"
                >
                  <span
                    className="inline-flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-full border border-dashed border-border-outline bg-surface/60 text-foreground-muted transition-colors hover:border-foreground/30 hover:text-foreground"
                    aria-hidden="true"
                  >
                    <Plus size={15} strokeWidth={2} />
                  </span>
                  <span className="w-full truncate text-center text-[11px] font-medium leading-[1.2]">
                    {isZh ? "添加" : "Add"}
                  </span>
                </button>
              ) : null}
            </div>
          </div>
        ) : null}

        {onNewChat ? (
          <Button
            variant="default"
            size="sm"
            className="w-full"
            data-testid="precision-new-session-btn"
            onClick={() => {
              onNewChat();
              handleSelectNav("chat");
            }}
            title={isZh ? "发起新对话" : "Start a new chat"}
          >
            <Plus size={15} strokeWidth={2} />
            <span>{isZh ? "新对话" : "New chat"}</span>
          </Button>
        ) : null}

        <nav className="flex shrink-0 flex-col gap-0.5" aria-label="Workflow">
          {PRECISION_NAV_ITEMS.map(({ id, labelKey }) => {
            const Icon = NAV_ICONS[id];
            const isCurrent = activeNav === id;
            return (
              <button
                key={id}
                type="button"
                className={cn(
                  "box-border flex h-[34px] w-full cursor-pointer items-center gap-[9px] rounded-lg border px-2.5 text-left font-sans text-sm font-medium transition-all duration-150",
                  isCurrent
                    ? "border-border-outline bg-surface text-foreground shadow-sm"
                    : "border-transparent bg-transparent text-foreground-muted hover:bg-surface-hover/60 hover:text-foreground",
                )}
                aria-current={isCurrent ? "page" : undefined}
                data-testid={`precision-nav-${id}`}
                onClick={() => handleSelectNav(id)}
              >
                <Icon
                  size={15}
                  strokeWidth={1.8}
                  className={cn(
                    "shrink-0",
                    isCurrent ? "text-brand" : "text-foreground-muted",
                  )}
                />
                <span>{t(labelKey)}</span>
              </button>
            );
          })}
        </nav>

        {activeNav === "tasks" && renderTasksSidebar ? (
          <div
            className="-ml-3 -mr-2.5 flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto border-t border-border-outline pt-2.5 pr-2.5 pl-3"
            aria-label={isZh ? "任务清单" : "Task lists"}
            data-testid="precision-tasks-sidebar"
          >
            {renderTasksSidebar()}
          </div>
        ) : (
        <div
          className="-ml-3 -mr-2.5 flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto border-t border-border-outline pt-2.5 pr-2.5 pl-3"
          role="list"
          aria-label="Active threads"
          data-testid="precision-threads-list"
          data-thread-view={threadViewMode}
        >
          <div className="flex items-center justify-between gap-1 px-2.5 pb-1">
            <span className="font-sans text-xs font-medium text-foreground-muted">
              {isZh
                ? `对话 (${regularThreads.length})`
                : `Chats (${regularThreads.length})`}
            </span>
            <div
              className="inline-flex items-center rounded-md border border-border-outline bg-background-secondary/70 p-0.5"
              role="group"
              aria-label={isZh ? "对话分组方式" : "Chat grouping"}
            >
              <button
                type="button"
                data-testid="precision-threads-view-recent"
                aria-pressed={threadViewMode === "recent"}
                title={isZh ? "按最近平铺" : "Recent list"}
                onClick={() => handleChangeThreadViewMode("recent")}
                className={cn(
                  "inline-flex h-5 w-5 cursor-pointer items-center justify-center rounded-[5px] border-0 transition-colors",
                  threadViewMode === "recent"
                    ? "bg-surface text-foreground shadow-xs"
                    : "bg-transparent text-foreground-muted hover:text-foreground",
                )}
              >
                <List size={12} strokeWidth={2} />
              </button>
              <button
                type="button"
                data-testid="precision-threads-view-project"
                aria-pressed={threadViewMode === "project"}
                title={isZh ? "按项目与工作区分组" : "Group by project & worktree"}
                onClick={() => handleChangeThreadViewMode("project")}
                className={cn(
                  "inline-flex h-5 w-5 cursor-pointer items-center justify-center rounded-[5px] border-0 transition-colors",
                  threadViewMode === "project"
                    ? "bg-surface text-foreground shadow-xs"
                    : "bg-transparent text-foreground-muted hover:text-foreground",
                )}
              >
                <FolderTree size={12} strokeWidth={2} />
              </button>
            </div>
          </div>

          {threadViewMode === "project"
            ? groupThreadsByProject(regularThreads).map((group) => {
                const isCollapsed = Boolean(collapsedProjects[group.key]);
                const hasMultipleOrNamedWorktrees =
                  group.worktrees.length > 1 ||
                  group.worktrees.some((wt) => wt.name !== null);

                return (
                  <div
                    key={group.key}
                    className="mb-1 flex flex-col gap-0.5"
                    data-testid={`precision-project-group-${group.name}`}
                  >
                    <div className="group/proj flex items-center gap-1 rounded-md px-1.5 py-1 hover:bg-surface-hover/50">
                      <button
                        type="button"
                        onClick={() => toggleProjectCollapsed(group.key)}
                        className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 border-0 bg-transparent p-0 text-left font-sans text-xs font-medium text-foreground-secondary hover:text-foreground"
                        title={group.cwd}
                      >
                        {isCollapsed ? (
                          <ChevronRight
                            size={12}
                            strokeWidth={2}
                            className="shrink-0 text-foreground-muted"
                          />
                        ) : (
                          <ChevronDown
                            size={12}
                            strokeWidth={2}
                            className="shrink-0 text-foreground-muted"
                          />
                        )}
                        <Folder
                          size={12}
                          strokeWidth={1.8}
                          className="shrink-0 text-foreground-muted"
                        />
                        <span className="min-w-0 flex-1 truncate">
                          {group.name}
                        </span>
                        <span className="shrink-0 font-mono text-[10px] text-foreground-muted">
                          {group.totalCount}
                        </span>
                      </button>
                      {onNewChatInCwd ? (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onNewChatInCwd(group.cwd);
                            handleSelectNav("chat");
                          }}
                          title={
                            isZh
                              ? `在 ${group.name} 新建对话`
                              : `New chat in ${group.name}`
                          }
                          aria-label={
                            isZh
                              ? `在 ${group.name} 新建对话`
                              : `New chat in ${group.name}`
                          }
                          data-testid={`precision-project-new-${group.name}`}
                          className="inline-flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded border-0 bg-transparent text-foreground-muted opacity-0 transition-opacity hover:bg-surface hover:text-foreground group-hover/proj:opacity-100 focus-visible:opacity-100"
                        >
                          <Plus size={12} strokeWidth={2} />
                        </button>
                      ) : null}
                    </div>

                    {!isCollapsed ? (
                      <div className="flex flex-col gap-0.5 pl-2">
                        {group.worktrees.map((wt) => (
                          <div key={wt.key} className="flex flex-col gap-0.5">
                            {hasMultipleOrNamedWorktrees ? (
                              <div className="group/wt flex items-center justify-between gap-1 px-2 pt-1 pb-0.5">
                                <span
                                  className="inline-flex min-w-0 items-center gap-1 font-mono text-[10.5px] font-medium text-foreground-muted"
                                  title={wt.cwd}
                                >
                                  <GitBranch
                                    size={11}
                                    strokeWidth={1.8}
                                    className="shrink-0"
                                  />
                                  <span className="truncate">
                                    {wt.name ?? (isZh ? "主工作区" : "main")}
                                  </span>
                                </span>
                                {onNewChatInCwd ? (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      onNewChatInCwd(wt.cwd);
                                      handleSelectNav("chat");
                                    }}
                                    title={
                                      isZh
                                        ? `在 ${wt.name ?? "主工作区"} 新建对话`
                                        : `New chat in ${wt.name ?? "main"}`
                                    }
                                    className="inline-flex h-4 w-4 shrink-0 cursor-pointer items-center justify-center rounded border-0 bg-transparent text-foreground-muted opacity-0 transition-opacity hover:bg-surface hover:text-foreground group-hover/wt:opacity-100 focus-visible:opacity-100"
                                  >
                                    <Plus size={11} strokeWidth={2} />
                                  </button>
                                ) : null}
                              </div>
                            ) : null}

                            {wt.threads.map((record) => {
                              const isActive = activeThread?.id === record.id;
                              const displayRef = formatThreadDisplayRef(record);
                              const agentBrand = resolveConversationAgent(record);
                              const cleanTitle = cleanConversationTitle(record.title);
                              return (
                                <button
                                  key={record.id}
                                  type="button"
                                  role="listitem"
                                  className={cn(
                                    "box-border flex min-h-8 w-full cursor-pointer items-center gap-2 rounded-lg border px-2 py-1.5 text-left font-sans text-[13px] transition-all duration-150",
                                    isActive
                                      ? "border-border-outline bg-surface text-foreground shadow-sm"
                                      : "border-transparent bg-transparent text-foreground-muted hover:bg-surface-hover/60 hover:text-foreground",
                                  )}
                                  data-active={isActive ? "true" : "false"}
                                  data-testid={`precision-thread-${record.ref}`}
                                  onClick={() => handleSelectThread(record)}
                                  onContextMenu={(e) => {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    setContextMenu({
                                      kind: "thread",
                                      x: e.clientX,
                                      y: e.clientY,
                                      record,
                                    });
                                  }}
                                  title={`${displayRef} · ${cleanTitle}`}
                                >
                                  <ConversationAgentLogo agent={agentBrand} size={14} />
                                  <span
                                    className={cn(
                                      "shrink-0 font-mono text-[11px] font-medium",
                                      isActive
                                        ? "text-brand"
                                        : "text-foreground-muted",
                                    )}
                                  >
                                    {displayRef}
                                  </span>
                                  <span className="min-w-0 flex-1 truncate">
                                    {cleanTitle}
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        ))}
                      </div>
                    ) : null}
                  </div>
                );
              })
            : regularThreads.map((record) => {
                const isActive = activeThread?.id === record.id;
                const displayRef = formatThreadDisplayRef(record);
                const agentBrand = resolveConversationAgent(record);
                const cleanTitle = cleanConversationTitle(record.title);
                return (
                  <button
                    key={record.id}
                    type="button"
                    role="listitem"
                    className={cn(
                      "box-border flex min-h-8 w-full cursor-pointer items-center gap-2 rounded-lg border px-2.5 py-1.5 text-left font-sans text-[13px] transition-all duration-150",
                      isActive
                        ? "border-border-outline bg-surface text-foreground shadow-sm"
                        : "border-transparent bg-transparent text-foreground-muted hover:bg-surface-hover/60 hover:text-foreground",
                    )}
                    data-active={isActive ? "true" : "false"}
                    data-testid={`precision-thread-${record.ref}`}
                    onClick={() => handleSelectThread(record)}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setContextMenu({
                        kind: "thread",
                        x: e.clientX,
                        y: e.clientY,
                        record,
                      });
                    }}
                    title={`${displayRef} · ${cleanTitle}`}
                  >
                    <ConversationAgentLogo agent={agentBrand} size={14} />
                    <span
                      className={cn(
                        "shrink-0 font-mono text-[11px] font-medium",
                        isActive ? "text-brand" : "text-foreground-muted",
                      )}
                    >
                      {displayRef}
                    </span>
                    <span className="min-w-0 flex-1 truncate">{cleanTitle}</span>
                  </button>
                );
              })}
        </div>
        )}

        <div className="relative flex shrink-0 items-center gap-1 border-t border-border-outline pt-2">
          <button
            type="button"
            className="box-border inline-flex h-[30px] min-w-0 flex-1 cursor-pointer items-center gap-[7px] rounded-full border border-border-outline bg-surface px-2.5 text-left font-mono text-[11px] font-medium text-foreground-secondary transition-colors duration-150 hover:border-border hover:bg-background-secondary"
            onClick={onRelayClick}
            title={relayLabel}
            data-testid="precision-relay-pill"
          >
            <span className={dotClass(relayDotVariant)} aria-hidden="true" />
            <span className="min-w-0 truncate">{relayLabel}</span>
          </button>

          {onToggleTheme ? (
            <Button
              variant="ghost"
              size="icon-xs"
              className="h-[30px] w-[28px] shrink-0 rounded-[7px] border border-transparent text-foreground-muted hover:bg-surface-hover/60 hover:text-foreground"
              aria-label={
                resolvedTheme === "dark"
                  ? isZh
                    ? "切换为浅色模式"
                    : "Switch to light mode"
                  : isZh
                    ? "切换为深色模式"
                    : "Switch to dark mode"
              }
              title={
                resolvedTheme === "dark"
                  ? isZh
                    ? "切换浅色模式"
                    : "Light mode"
                  : isZh
                    ? "切换深色模式"
                    : "Dark mode"
              }
              data-testid="precision-theme-toggle"
              onClick={onToggleTheme}
            >
              {resolvedTheme === "dark" ? (
                <Sun size={14} strokeWidth={1.8} />
              ) : (
                <Moon size={14} strokeWidth={1.8} />
              )}
            </Button>
          ) : null}

          {onSelectAccent ? (
            <Button
              variant="ghost"
              size="icon-xs"
              className={cn(
                "h-[30px] w-[28px] shrink-0 rounded-[7px] border",
                accentMenuOpen
                  ? "border-border-outline bg-surface text-foreground"
                  : "border-transparent text-foreground-muted hover:bg-surface-hover/60 hover:text-foreground",
              )}
              aria-label={isZh ? "切换主题配色" : "Switch accent color"}
              title={isZh ? "切换主题配色" : "Accent color"}
              aria-expanded={accentMenuOpen}
              data-testid="precision-accent-picker-trigger"
              onClick={() => setAccentMenuOpen((prev) => !prev)}
            >
              <Palette size={14} strokeWidth={1.8} />
            </Button>
          ) : null}

          <Button
            variant="ghost"
            size="icon-xs"
            className={cn(
              "h-[30px] w-[28px] shrink-0 rounded-[7px] border",
              activeNav === "settings"
                ? "border-border-outline bg-surface text-brand hover:bg-surface hover:text-brand"
                : "border-transparent text-foreground-muted hover:bg-surface-hover/60 hover:text-foreground",
            )}
            aria-label={t("nav.settings")}
            title={t("nav.settings")}
            aria-current={activeNav === "settings" ? "page" : undefined}
            data-testid="precision-nav-settings"
            onClick={() => {
              setAccentMenuOpen(false);
              handleSelectNav("settings");
            }}
          >
            <Settings size={14} strokeWidth={1.8} />
          </Button>

          {accentMenuOpen ? (
            <>
              <div
                className="fixed inset-0 z-[998]"
                onClick={() => setAccentMenuOpen(false)}
              />
              <div
                role="dialog"
                aria-label={isZh ? "选择主题配色" : "Choose accent color"}
                data-testid="precision-accent-popover"
                className="absolute right-0 bottom-10 z-[999] w-[212px] rounded-xl border border-border-outline bg-surface p-2.5 shadow-xl"
              >
                <div className="mb-2 flex items-center justify-between px-0.5">
                  <span className="text-[11px] font-semibold text-foreground-muted">
                    {isZh ? "主题配色" : "Accent Color"}
                  </span>
                  <span className="font-mono text-[10.5px] text-foreground-muted">
                    {t(`settings.accent.${accent}` as MessageKey)}
                  </span>
                </div>
                <div className="grid grid-cols-6 gap-1.5">
                  {ACCENT_PRESETS.map((presetId) => {
                    const def = ACCENT_DEFINITIONS[presetId];
                    const selected = accent === presetId;
                    const swatchColor =
                      resolvedTheme === "dark" ? def.dark : def.light;
                    const checkColor =
                      resolvedTheme === "dark" ? def.onDark : def.onLight;
                    return (
                      <button
                        key={presetId}
                        type="button"
                        onClick={() => {
                          onSelectAccent?.(presetId);
                          setAccentMenuOpen(false);
                        }}
                        title={t(`settings.accent.${presetId}` as MessageKey)}
                        aria-label={t(
                          `settings.accent.${presetId}` as MessageKey,
                        )}
                        aria-pressed={selected}
                        data-testid={`precision-accent-swatch-${presetId}`}
                        className={cn(
                          "inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-full border transition-transform hover:scale-110",
                          selected
                            ? "border-foreground ring-2 ring-foreground/20"
                            : "border-border-outline",
                        )}
                        style={{
                          background:
                            presetId === "monochrome"
                              ? "linear-gradient(135deg, #111318 50%, #F2F4F8 50%)"
                              : swatchColor,
                        }}
                      >
                        {selected ? (
                          <Check
                            size={12}
                            strokeWidth={2.8}
                            style={{
                              color:
                                presetId === "monochrome"
                                  ? resolvedTheme === "dark"
                                    ? "#111318"
                                    : "#FFFFFF"
                                  : checkColor,
                            }}
                          />
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              </div>
            </>
          ) : null}
        </div>
      </aside>

      {/* Rounded Main Panel (Coss UI surface elevation: distinct from recessed sidebar) */}
      <main
        className="box-border flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-2xl border border-border-outline bg-background-secondary bg-clip-padding shadow-sm"
        data-testid="precision-main-panel"
      >
        {splitMode ? (
          <div
            className="flex min-h-0 min-w-0 flex-1"
            data-testid="precision-chat-split"
          >
            <section
              className={cn(
                "box-border flex min-h-0 flex-col overflow-hidden bg-background-secondary",
                stageOpen && stageMaximized
                  ? "hidden"
                  : stageOpen
                    ? "w-[468px] shrink-0 border-r border-border-outline"
                    : "odk-shell-chat--expanded w-auto flex-1 border-r-0",
              )}
              aria-label={t("nav.chat")}
              data-testid="precision-chat-column"
            >
              {renderChat ? (
                renderChat({
                  activeThread,
                  activeStageTab,
                  onSelectStageTab: handleSelectStageTab,
                  stageOpen,
                  onToggleStage: handleToggleStage,
                })
              ) : (
                <div className={SLOT_EMPTY_CLASS}>{t("nav.chat")}</div>
              )}
            </section>

            {stageOpen ? (
              <section
                className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background-secondary"
                aria-label="Live stage"
                data-testid="precision-live-stage"
              >
                <div
                  className="box-border flex h-12 shrink-0 items-center justify-between gap-3 bg-transparent px-4"
                  style={dragRegionStyle}
                  data-tauri-drag-region={tauriDesktop ? true : undefined}
                >
                  <div
                    className="inline-flex items-center gap-0.5 rounded-lg bg-surface-hover/70 p-0.5"
                    style={noDragRegionStyle}
                    role="tablist"
                    aria-label="Live stage views"
                  >
                    {activeAgent && renderAgentDossier ? (
                      <button
                        key="agent"
                        type="button"
                        role="tab"
                        aria-selected={activeStageTab === "agent"}
                        className={cn(
                          "box-border inline-flex h-7 cursor-pointer items-center justify-center whitespace-nowrap rounded-md border px-[11px] font-sans text-[13px] font-medium transition-all duration-150",
                          activeStageTab === "agent"
                            ? "border-border-outline bg-surface text-foreground shadow-sm"
                            : "border-transparent bg-transparent text-foreground-muted hover:text-foreground",
                        )}
                        style={noDragRegionStyle}
                        data-testid="precision-stage-tab-agent"
                        onClick={() => handleSelectStageTab("agent")}
                      >
                        {isZh ? "调教" : "Profile"}
                      </button>
                    ) : null}
                    {PRECISION_STAGE_TABS.map(({ id, labelKey }) => {
                      const selected = activeStageTab === id;
                      return (
                        <button
                          key={id}
                          type="button"
                          role="tab"
                          aria-selected={selected}
                          className={cn(
                            "box-border inline-flex h-7 cursor-pointer items-center justify-center whitespace-nowrap rounded-md border px-[11px] font-sans text-[13px] font-medium transition-all duration-150",
                            selected
                              ? "border-border-outline bg-surface text-foreground shadow-sm"
                              : "border-transparent bg-transparent text-foreground-muted hover:text-foreground",
                          )}
                          style={noDragRegionStyle}
                          data-testid={`precision-stage-tab-${id}`}
                          onClick={() => handleSelectStageTab(id)}
                        >
                          {t(labelKey)}
                        </button>
                      );
                    })}
                  </div>
                  <div
                    className="inline-flex min-w-0 items-center gap-2"
                    style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
                  >
                    {activeThread ? (
                      <span
                        className="truncate font-mono text-xs text-foreground-muted"
                        data-testid="precision-stage-thread-ref"
                      >
                        {formatThreadDisplayRef(activeThread)}
                      </span>
                    ) : null}
                    <Button
                      variant="ghost"
                      size="icon-xs"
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
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      onClick={handleToggleStage}
                      aria-label="Collapse stage"
                      title="Collapse stage"
                      data-testid="precision-stage-collapse"
                    >
                      <PanelRightClose size={15} strokeWidth={1.75} />
                    </Button>
                  </div>
                </div>

                <div
                  className="-mx-px -mb-px flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-t-xl border-t border-border-outline bg-surface bg-clip-padding shadow-[0_-1px_2px_rgb(0_0_0/0.02)]"
                  role="tabpanel"
                  data-testid={`precision-stage-panel-${activeStageTab}`}
                >
                  {renderStageContent()}
                </div>
              </section>
            ) : null}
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
                renderFiles({ activeThread, surface: "nav" })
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

      {/* Coss UI Right-Click Context Menu for Sidebar Agents & Conversations */}
      {contextMenu ? (
        <div
          role="menu"
          data-testid="precision-thread-context-menu"
          onClick={(e) => e.stopPropagation()}
          onContextMenu={(e) => e.preventDefault()}
          className="fixed z-[1000] flex min-w-[188px] flex-col gap-0.5 rounded-xl border border-border-outline bg-surface p-1 font-sans shadow-xl"
          style={{
            left: Math.min(contextMenu.x, typeof window !== "undefined" ? window.innerWidth - 204 : contextMenu.x),
            top: Math.min(contextMenu.y, typeof window !== "undefined" ? window.innerHeight - 150 : contextMenu.y),
          }}
        >
          {contextMenu.kind === "agent" ? (
            <>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  const target = contextMenu.agent;
                  setContextMenu(null);
                  if (onSelectAgent) onSelectAgent(target);
                  else handleOpenThreadById(target.terminalId);
                  handleSelectStageTab("agent");
                }}
                className="flex w-full cursor-pointer items-center gap-2 rounded-lg border-0 bg-transparent px-2.5 py-[7px] text-left font-sans text-[13px] font-medium text-foreground transition-colors hover:bg-surface-hover/60"
              >
                <SlidersHorizontal size={14} strokeWidth={1.75} className="text-foreground-secondary" />
                <span>{isZh ? "调教与记忆" : "Profile & Memory"}</span>
              </button>

              {onArchiveAgent ? (
                <>
                  <div className="mx-1.5 my-0.5 h-px bg-border-outline" />
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      const target = contextMenu.agent;
                      setContextMenu(null);
                      onArchiveAgent(target);
                    }}
                    className="flex w-full cursor-pointer items-center gap-2 rounded-lg border-0 bg-transparent px-2.5 py-[7px] text-left font-sans text-[13px] font-medium text-danger transition-colors hover:bg-danger/10"
                  >
                    <Trash2 size={14} strokeWidth={1.75} />
                    <span>{isZh ? "移出 Bots" : "Archive Bot"}</span>
                  </button>
                </>
              ) : null}
            </>
          ) : (
            <>
              {onRenameThread ? (
                <button
                  type="button"
                  role="menuitem"
                  data-testid="precision-context-rename-thread"
                  onClick={() => {
                    const target = contextMenu.record;
                    setContextMenu(null);
                    setRenameTarget(target);
                    setRenameDraft(target.title);
                  }}
                  className="flex w-full cursor-pointer items-center gap-2 rounded-lg border-0 bg-transparent px-2.5 py-[7px] text-left font-sans text-[13px] font-medium text-foreground transition-colors hover:bg-surface-hover/60"
                >
                  <Pencil size={14} strokeWidth={1.75} className="text-foreground-secondary" />
                  <span>{isZh ? "修改标题" : "Rename"}</span>
                </button>
              ) : null}

              {onAdoptThread ? (
                <button
                  type="button"
                  role="menuitem"
                  data-testid="precision-context-adopt-thread"
                  onClick={() => {
                    const target = contextMenu.record;
                    setContextMenu(null);
                    onAdoptThread(target);
                  }}
                  className="flex w-full cursor-pointer items-center gap-2 rounded-lg border-0 bg-transparent px-2.5 py-[7px] text-left font-sans text-[13px] font-medium text-foreground transition-colors hover:bg-surface-hover/60"
                >
                  <UserPlus size={14} strokeWidth={1.75} className="text-brand" />
                  <span>{isZh ? "升格为 Bot" : "Promote to Bot"}</span>
                </button>
              ) : null}

              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  const refText = formatThreadDisplayRef(contextMenu.record);
                  void navigator.clipboard?.writeText(refText).catch(() => {});
                  setContextMenu(null);
                }}
                className="flex w-full cursor-pointer items-center gap-2 rounded-lg border-0 bg-transparent px-2.5 py-[7px] text-left font-sans text-[13px] font-medium text-foreground transition-colors hover:bg-surface-hover/60"
              >
                <Copy size={14} strokeWidth={1.75} className="text-foreground-secondary" />
                <span>
                  {isZh
                    ? `复制编号 (${formatThreadDisplayRef(contextMenu.record)})`
                    : `Copy ref (${formatThreadDisplayRef(contextMenu.record)})`}
                </span>
              </button>

              <div className="mx-1.5 my-0.5 h-px bg-border-outline" />

              <button
                type="button"
                role="menuitem"
                data-testid="precision-context-delete-thread"
                onClick={() => {
                  const target = contextMenu.record;
                  setContextMenu(null);
                  if (onDeleteThread) {
                    onDeleteThread(target);
                  } else {
                    taskRefStore.remove(target.id);
                  }
                }}
                className="flex w-full cursor-pointer items-center gap-2 rounded-lg border-0 bg-transparent px-2.5 py-[7px] text-left font-sans text-[13px] font-medium text-danger transition-colors hover:bg-danger/10"
              >
                <Trash2 size={14} strokeWidth={1.75} />
                <span>{isZh ? "删除对话" : "Delete conversation"}</span>
              </button>
            </>
          )}
        </div>
      ) : null}
      {/* Coss UI Command Palette (⌘K) */}
      <Dialog
        open={Boolean(renameTarget)}
        onOpenChange={(open) => {
          if (!open) setRenameTarget(null);
        }}
        className="max-w-[400px]"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!renameTarget || !onRenameThread) return;
            const next = renameDraft.trim();
            if (!next) return;
            onRenameThread(renameTarget, next);
            setRenameTarget(null);
          }}
        >
          <DialogHeader>
            <DialogTitle>
              {isZh ? "修改对话标题" : "Rename conversation"}
            </DialogTitle>
          </DialogHeader>
          <DialogBody>
            <Input
              value={renameDraft}
              onChange={(e) => setRenameDraft(e.target.value)}
              placeholder={isZh ? "输入新标题…" : "Enter new title…"}
              autoFocus
              data-testid="precision-rename-dialog-input"
            />
          </DialogBody>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setRenameTarget(null)}
            >
              {isZh ? "取消" : "Cancel"}
            </Button>
            <Button
              type="submit"
              variant="default"
              size="sm"
              disabled={!renameDraft.trim()}
            >
              {isZh ? "保存" : "Save"}
            </Button>
          </DialogFooter>
        </form>
      </Dialog>

      <PrecisionCommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        agents={agents}
        threads={sortedThreads}
        onSelectAgent={(agent) => {
          if (onSelectAgent) onSelectAgent(agent);
          else handleOpenThreadById(agent.terminalId);
        }}
        onSelectThread={handleSelectThread}
        onNewChat={() => onNewChat?.()}
        onSelectNav={handleSelectNav}
      />
    </div>
  );
}
