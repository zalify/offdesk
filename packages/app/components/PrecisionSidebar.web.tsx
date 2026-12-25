import { useHubPref } from "@/lib/useHubPref";
import { AgentPortrait } from "./AgentPortrait.web";
import { BotDueStatusLine } from "./BotDueStatusLine.web";
import { buildBotSidebarTooltip } from "@/lib/botDueStatus";
import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { isImeComposingEvent } from "@/lib/imeGuard";
import {
  canHoverSwitch,
  createHoverDwellController,
  isFineMousePointer,
  useSidebarHoverPreferences,
  type HoverDwellController,
} from "@/lib/sidebarHoverPreferences";
import { useUiUpdateAction } from "@/lib/useUiUpdateAction";
import { useCloudInvitations } from "@/lib/cloudInvitations";
import {
  Archive,
  ArrowDown,
  ArrowUp,
  Check,
  CheckCheck,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  Crown,
  FileText,
  Folder,
  FolderInput,
  Monitor,
  FolderPlus,
  FolderTree,
  GitBranch,
  Hash,
  LayoutTemplate,
  Lightbulb,
  List,
  Loader2,
  MessageSquare,
  MessageSquarePlus,
  Moon,
  Palette,
  Pencil,
  Pin,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Shapes,
  SlidersHorizontal,
  Settings2,
  Sparkles,
  SquareTerminal,
  Sun,
  Table2,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
  X,
  CornerLeftUp,
} from "lucide-react";
import type { LocalAgentTaskRecord, SpaceInfo } from "@offdesk/shared";
import type { BotGroupSummary } from "@/lib/botGroupsApi";
import { useI18n, type MessageKey } from "@/lib/i18n";
import {
  ACCENT_DEFINITIONS,
  ACCENT_PRESETS,
  type AccentPreset,
} from "@/lib/themes";
import {
  formatThreadActivityAge,
  groupThreadsByProject,
  SIDEBAR_THREAD_SORT_STORAGE_KEY,
  SIDEBAR_THREAD_VIEW_STORAGE_KEY,
  sortThreadsByMode,
  type SidebarThreadSortMode,
  type SidebarThreadViewMode,
} from "@/lib/precisionThreadGrouping";
import { cn } from "@/lib/cn";
import { COMMAND_GRID_DRAG_MIME } from "@/lib/commandGrid";
import {
  ConversationAgentLogo,
  cleanConversationTitle,
  resolveConversationAgent,
} from "./PrecisionAgentIcon.web";
import type { ThreadLiveActivity } from "@/lib/threadLiveActivity";
import {
  EMPTY_THREAD_FORKS,
  canBranch,
  collectAgentArchivedEntries,
  collectAgentSidebarEntries,
  derivedThreadCount,
  flatThreadList,
  formatAgentArchivedToggle,
  hiddenDoneThreads,
  formatFoldedDoneToggle,
  resolveThreadOrigins,
  type AgentSidebarThreadEntry,
  type ThreadListEntry,
  type ThreadForkMap,
} from "@/lib/threadForks";
import { useOdkUiStore } from "@/lib/odkUiStore";
import {
  DerivedStatusBadge,
  SubtaskGroupRows,
  ThreadOriginIcon,
  ThreadOriginLine,
} from "./PrecisionThreadLineage.web";
import { SidebarThreadMetaRow } from "./PrecisionThreadActivity.web";
import { FeedbackEntryButton } from "./PrecisionFeedback.web";
import {
  ActionChip,
  Badge,
  Button,
  Logo,
  Dialog,
  DialogBody,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FloatingMenuItem,
  FloatingMenuSurface,
  IconButton,
  Input,
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuShortcut,
  MenuTrigger,
  NavRow,
  Popover,
  PopoverPopup,
  PopoverTrigger,
  Separator,
  StatusDot,
  UnstyledAction,
  type StatusDotTone,
} from "@/components/odk-ui";
import {
  ORG_OVERVIEW_SCOPE_ID,
  type UnifiedSpace,
} from "@/lib/unifiedSpaces";
import {
  filterAgentsForFocusMode,
  isAgentPinned,
} from "@/lib/pinnedUnreadFocus";
import {
  BOT_GROUP_COLLAPSED_PREF_KEY,
  BOT_GROUP_ORDER_PREF_KEY,
  BOT_QUICK_FILTER_THRESHOLD,
  collectDistinctBotGroups,
  filterAgentsByQuery,
  groupAgentsForSidebar,
  hasAnyBotGroup,
  moveBotGroupInOrder,
  parseBotGroupCollapsedMap,
  parseBotGroupOrderMap,
  setBotGroupCollapsedInJson,
  setBotGroupOrderInJson,
} from "@/lib/botSidebarGrouping";
import { spaceSwitcherCopy, spaceTriggerCaption } from "@/lib/orgLayer";
import { collectAgentThreads } from "./PrecisionPixelOffice.web";
import type {
  PrecisionAgentMember,
  PrecisionDotVariant,
  PrecisionNavItemId,
  PrecisionPrimaryView,
} from "./PrecisionDesktopShell.web";
import type { ArtifactsWorkspaceMode } from "./PrecisionDocsCanvasWorkspace.web";
import {
  WorkspaceLogoPicker,
  WorkspaceSquareLogo,
} from "./PrecisionWorkspaceLogo.web";
import { PrecisionSidebarInbox } from "./PrecisionSidebarInbox.web";
import { PrecisionArchiveBotDialog } from "./PrecisionArchiveBotDialog.web";

const SIDEBAR_IM_MODE_STORAGE_KEY = "odk:sidebar-im-mode:v1";

const NAV_ICONS: Record<
  PrecisionNavItemId,
  React.ComponentType<{ size?: number; strokeWidth?: number; className?: string }>
> = {
  chat: MessageSquare,
  bots: Sparkles,
  tasks: CheckSquare,
  docs: Shapes,
  files: Monitor,
};

const AGENT_PRESENCE_TONES: Record<
  PrecisionAgentMember["status"],
  StatusDotTone
> = {
  working: "run",
  idle: "ok",
  waiting: "wa",
  offline: "offline",
};

export interface PrecisionSidebarProps {
  tauriDesktop: boolean;
  isMacTauri: boolean;
  dragRegionStyle?: React.CSSProperties;
  noDragRegionStyle?: React.CSSProperties;

  navItems: readonly { id: PrecisionNavItemId; labelKey: MessageKey }[];
  activeNav: PrecisionPrimaryView;
  onSelectNav: (nav: PrecisionPrimaryView) => void;

  /** Top-level Org display name (e.g. "Zalify" or custom HQ name) + Unified Spaces. */
  orgName?: string;
  /**
   * Show the org layer (组织 heading, editing the org). Only for someone in two or more
   * Cloud orgs (see orgLayer.ts); otherwise `orgName` is the person's own name.
   */
  orgLayer?: boolean;
  orgLogo?: string | null;
  cloudSignedIn?: boolean;
  onRenameOrg?: (name: string) => void;
  onUploadOrgLogo?: (file: File) => Promise<void>;
  onRemoveOrgLogo?: () => Promise<void>;
  onUploadSpaceLogo?: (space: UnifiedSpace, file: File) => Promise<void>;
  onRemoveSpaceLogo?: (space: UnifiedSpace) => Promise<void>;
  unifiedSpaces?: readonly UnifiedSpace[];
  activeSpaceId?: string;
  onSelectSpace?: (spaceId: string) => void;
  onCreateSpace?: (input: { name: string; color?: string }) => Promise<SpaceInfo | void>;
  onOpenSpaceMembers?: (space: { id: string; name: string }) => void;

  agents: readonly PrecisionAgentMember[];
  /** Unscoped Agents across all Spaces, used for cross-Space unread badges on the Space rail. */
  allAgents?: readonly PrecisionAgentMember[];
  hubLoading?: boolean;
  onMarkAllAgentsRead?: (agentIds: readonly string[]) => void;
  selectedAgentId?: string | null;
  isPixelOfficeOpen?: boolean;
  onOpenPixelOffice?: () => void;
  botGroups?: readonly BotGroupSummary[];
  selectedBotGroupId?: string | null;
  onSelectBotGroup?: (group: BotGroupSummary) => void;
  onNewBotGroup?: () => void;
  agentByTerminalId?: ReadonlyMap<string, PrecisionAgentMember>;
  threadLiveActivityById?: ReadonlyMap<string, ThreadLiveActivity>;
  /** Where derived conversations came from (child → parent): side chats, subtasks, engine switches. */
  threadForks?: ThreadForkMap;
  activeThread: LocalAgentTaskRecord | null;
  /** Optional controlled pinned thread IDs (defaults to `useOdkUiStore`). */
  pinnedThreadIds?: readonly string[];
  /** Optional Pin/Unpin callback (defaults to `useOdkUiStore`'s `togglePinThread`). */
  onTogglePinThread?: (threadId: string) => void;
  /** Initial Bots sidebar view mode ("inbox" = Feishu stream, "tree" = classic team tree). */
  defaultAgentsListMode?: "inbox" | "tree";
  regularThreads: readonly LocalAgentTaskRecord[];
  /** Every conversation, outside this space too: names the one a derived conversation came from. */
  allThreads?: readonly LocalAgentTaskRecord[];
  formatThreadRef: (record: LocalAgentTaskRecord) => string;

  onTriggerCommandPalette: () => void;
  onSelectAgent: (agent: PrecisionAgentMember) => void;
  onSelectAgentThread?: (
    agent: PrecisionAgentMember,
    record: LocalAgentTaskRecord,
  ) => void;
  onStartAgentThread?: (agent: PrecisionAgentMember) => Promise<void> | void;
  onOpenAgentProfile: (agent: PrecisionAgentMember) => void;
  onNewAgent?: () => void;
  onArchiveAgent?: (
    agent: PrecisionAgentMember,
    options?: { force?: boolean },
  ) => Promise<unknown> | void;
  onForkThreadToBot?: (
    record: LocalAgentTaskRecord,
    sourceAgent: PrecisionAgentMember,
  ) => void;
  onSetAgentGroup?: (agentId: string, group: string | null) => Promise<void> | void;
  onUpdateBotGroupOrder?: (spaceId: string, order: string[]) => Promise<void> | void;

  onNewChat?: () => void;
  /** OFF-194: open a plain shell terminal (no agent) as a new conversation. */
  onNewTerminal?: () => void;
  onNewChatInCwd?: (cwd: string) => void;
  onNewTask?: () => void;
  onNewMemo?: () => void;
  onNewDoc?: () => void;
  onNewTable?: () => void;
  artifactsMode?: ArtifactsWorkspaceMode;
  onSelectThread: (record: LocalAgentTaskRecord) => void;
  onRenameThread?: (record: LocalAgentTaskRecord, nextTitle: string) => void;
  onAdoptThread?: (record: LocalAgentTaskRecord) => void;
  /** 支线对话: branch a conversation into a side chat nested under it. */
  onBranchThread?: (record: LocalAgentTaskRecord) => void;
  /** 转为主对话: move a nested conversation back to the top level. */
  onUnnestThread?: (record: LocalAgentTaskRecord) => void;
  onHandoffThread?: (record: LocalAgentTaskRecord) => void;
  onDeleteThread: (record: LocalAgentTaskRecord) => void;

  renderTasksSidebar?: () => ReactNode;

  relayLabel: string;
  relayDotVariant: PrecisionDotVariant;
  onRelayClick?: () => void;
  /** One row above the footer (the first run's "Connect your phone"). */
  footerNotice?: React.ReactNode;
  /** Switch back from Classic desktop shell to Feishu 3-column layout. */
  onSwitchToFeishu?: () => void;

  resolvedTheme: "light" | "dark";
  onToggleTheme?: () => void;
  accent: AccentPreset;
  onSelectAccent?: (accent: AccentPreset) => void;
}

const NO_HIDDEN_THREADS: ReadonlySet<string> = new Set();

/**
 * Clamp a right-click context menu inside the viewport, preferring to flip
 * above the cursor when triggered near the bottom edge so items are never cut off.
 */
export function clampContextMenuPosition(
  cursor: { x: number; y: number },
  menu: { width: number; height: number },
  viewport: { width: number; height: number },
  padding = 8,
): { left: number; top: number } {
  let left = cursor.x;
  if (left + menu.width + padding > viewport.width) {
    left = viewport.width - menu.width - padding;
  }
  left = Math.max(padding, left);

  let top = cursor.y;
  if (top + menu.height + padding > viewport.height) {
    const flipped = cursor.y - menu.height;
    top = flipped >= padding ? flipped : viewport.height - menu.height - padding;
  }
  top = Math.max(padding, top);

  return { left, top };
}

export function PrecisionSidebar({
  tauriDesktop,
  isMacTauri,
  dragRegionStyle,
  noDragRegionStyle,
  navItems,
  activeNav,
  onSelectNav,
  orgName,
  orgLayer = false,
  orgLogo,
  cloudSignedIn = false,
  onRenameOrg,
  onUploadOrgLogo,
  onRemoveOrgLogo,
  onUploadSpaceLogo,
  onRemoveSpaceLogo,
  unifiedSpaces = [],
  activeSpaceId = ORG_OVERVIEW_SCOPE_ID,
  onSelectSpace,
  onCreateSpace,
  onOpenSpaceMembers,
  agents,
  allAgents,
  hubLoading = false,
  onMarkAllAgentsRead,
  selectedAgentId,
  isPixelOfficeOpen = false,
  onOpenPixelOffice,
  botGroups = [],
  selectedBotGroupId = null,
  onSelectBotGroup,
  onNewBotGroup,
  agentByTerminalId,
  threadLiveActivityById,
  threadForks,
  activeThread,
  pinnedThreadIds: controlledPinnedThreadIds,
  onTogglePinThread: controlledTogglePinThread,
  defaultAgentsListMode,
  regularThreads,
  allThreads,
  formatThreadRef,
  onTriggerCommandPalette,
  onSelectAgent,
  onSelectAgentThread,
  onStartAgentThread,
  onOpenAgentProfile,
  onNewAgent,
  onArchiveAgent,
  onForkThreadToBot,
  onSetAgentGroup,
  onUpdateBotGroupOrder,
  onNewChat,
  onNewTerminal,
  onNewChatInCwd,
  onNewTask,
  onNewMemo,
  onNewDoc,
  onNewTable,
  artifactsMode = "docs",
  onSelectThread,
  onRenameThread,
  onAdoptThread,
  onBranchThread,
  onUnnestThread,
  onHandoffThread,
  onDeleteThread,
  renderTasksSidebar,
  relayLabel,
  relayDotVariant,
  onRelayClick,
  footerNotice,
  onSwitchToFeishu,
  resolvedTheme,
  onToggleTheme,
  accent,
  onSelectAccent,
}: PrecisionSidebarProps) {
  const { locale, t } = useI18n();
  const isZh = locale === "zh-CN";
  // Space invitations waiting: a dot on Settings
  const settingsAttention = useCloudInvitations().length > 0;

  const [accentMenuOpen, setAccentMenuOpen] = useState(false);
  const [agentsListMode, setAgentsListMode] = useState<"inbox" | "tree">(() => {
    if (defaultAgentsListMode) return defaultAgentsListMode;
    if (typeof window !== "undefined") {
      try {
        const stored = window.localStorage.getItem(SIDEBAR_IM_MODE_STORAGE_KEY);
        if (stored === "tree" || stored === "inbox") return stored;
      } catch {
        // Ignore storage errors in restricted WebViews
      }
      return "inbox";
    }
    return "tree";
  });
  const handleChangeAgentsListMode = useCallback((next: "inbox" | "tree") => {
    setAgentsListMode(next);
    if (typeof window !== "undefined") {
      try {
        window.localStorage.setItem(SIDEBAR_IM_MODE_STORAGE_KEY, next);
      } catch {
        // Ignore storage errors in restricted WebViews
      }
    }
  }, []);
  const [createMenuOpen, setCreateMenuOpen] = useState(false);
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [agentsUnreadOnly, setAgentsUnreadOnly] = useState(false);
  const [agentQuery, setAgentQuery] = useState("");
  const [assignGroupTarget, setAssignGroupTarget] =
    useState<PrecisionAgentMember | null>(null);
  const [assignGroupDraft, setAssignGroupDraft] = useState("");
  const [savedBotGroupsCollapsed, saveBotGroupsCollapsed] = useHubPref(
    BOT_GROUP_COLLAPSED_PREF_KEY,
  );
  const [savedBotGroupOrder, saveBotGroupOrder] = useHubPref(
    BOT_GROUP_ORDER_PREF_KEY,
  );
  useEffect(() => {
    setAgentQuery("");
  }, [activeSpaceId]);
  const spaceOpenTimerRef = useRef<number | null>(null);
  const spaceCloseTimerRef = useRef<number | null>(null);
  const spaceWheelAtRef = useRef<number>(0);
  const spaceHoverDwellRef = useRef<HoverDwellController | null>(null);
  if (!spaceHoverDwellRef.current) {
    spaceHoverDwellRef.current = createHoverDwellController();
  }

  const clearSpaceMenuTimers = useCallback(() => {
    if (spaceOpenTimerRef.current !== null) {
      window.clearTimeout(spaceOpenTimerRef.current);
      spaceOpenTimerRef.current = null;
    }
    if (spaceCloseTimerRef.current !== null) {
      window.clearTimeout(spaceCloseTimerRef.current);
      spaceCloseTimerRef.current = null;
    }
  }, []);

  const cancelSpaceHoverSwitch = useCallback(() => {
    spaceHoverDwellRef.current?.cancel();
  }, []);

  useEffect(() => {
    return () => {
      clearSpaceMenuTimers();
      spaceHoverDwellRef.current?.cancel();
    };
  }, [clearSpaceMenuTimers]);

  const handleSpaceTriggerPointerEnter = useCallback(() => {
    if (!canHoverSwitch()) return;
    if (spaceCloseTimerRef.current !== null) {
      window.clearTimeout(spaceCloseTimerRef.current);
      spaceCloseTimerRef.current = null;
    }
    if (!switcherOpen && spaceOpenTimerRef.current === null) {
      spaceOpenTimerRef.current = window.setTimeout(() => {
        spaceOpenTimerRef.current = null;
        setSwitcherOpen(true);
      }, 80);
    }
  }, [switcherOpen]);

  const handleSpacePopoverPointerEnter = useCallback(() => {
    if (!canHoverSwitch()) return;
    if (spaceCloseTimerRef.current !== null) {
      window.clearTimeout(spaceCloseTimerRef.current);
      spaceCloseTimerRef.current = null;
    }
  }, []);

  const handleSpaceAreaPointerLeave = useCallback(() => {
    if (!canHoverSwitch()) return;
    if (spaceOpenTimerRef.current !== null) {
      window.clearTimeout(spaceOpenTimerRef.current);
      spaceOpenTimerRef.current = null;
    }
    cancelSpaceHoverSwitch();
    if (spaceCloseTimerRef.current !== null) {
      window.clearTimeout(spaceCloseTimerRef.current);
    }
    spaceCloseTimerRef.current = window.setTimeout(() => {
      spaceCloseTimerRef.current = null;
      setSwitcherOpen(false);
    }, 180);
  }, [cancelSpaceHoverSwitch]);

  const scheduleHoverSelectSpace = useCallback(
    (spaceId: string) => {
      if (!onSelectSpace) return;
      if (spaceId === activeSpaceId) {
        cancelSpaceHoverSwitch();
        return;
      }
      spaceHoverDwellRef.current?.schedule(() => {
        onSelectSpace(spaceId);
      });
    },
    [activeSpaceId, cancelSpaceHoverSwitch, onSelectSpace],
  );

  const handleSpaceTriggerWheel = useCallback(
    (e: React.WheelEvent) => {
      if (!canHoverSwitch()) return;
      if (!onSelectSpace || unifiedSpaces.length === 0) return;
      const delta = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
      if (Math.abs(delta) < 4) return;
      const now = Date.now();
      if (now - spaceWheelAtRef.current < 140) return;
      spaceWheelAtRef.current = now;
      const order = [ORG_OVERVIEW_SCOPE_ID, ...unifiedSpaces.map((sp) => sp.id)];
      const curIdx = Math.max(0, order.indexOf(activeSpaceId));
      const step = delta > 0 ? 1 : -1;
      const nextId = order[(curIdx + step + order.length) % order.length];
      if (nextId && nextId !== activeSpaceId) {
        onSelectSpace(nextId);
      }
    },
    [activeSpaceId, onSelectSpace, unifiedSpaces],
  );
  const [renameOrgOpen, setRenameOrgOpen] = useState(false);
  const [orgNameDraft, setOrgNameDraft] = useState("");
  const [editingSpaceId, setEditingSpaceId] = useState<string | null>(null);
  const editingSpace = useMemo(
    () =>
      editingSpaceId
        ? (unifiedSpaces.find((sp) => sp.id === editingSpaceId) ?? null)
        : null,
    [editingSpaceId, unifiedSpaces],
  );
  const [newSpaceOpen, setNewSpaceOpen] = useState(false);
  const [newSpaceName, setNewSpaceName] = useState("");
  const [newSpaceColor, setNewSpaceColor] = useState("#2563eb");
  const [creatingSpace, setCreatingSpace] = useState(false);
  const [newSpaceError, setNewSpaceError] = useState<string | null>(null);
  // Both are preferences in the Hub's settings: the same on every device
  const [savedThreadViewMode, saveThreadViewMode] = useHubPref(SIDEBAR_THREAD_VIEW_STORAGE_KEY);
  const [savedThreadSortMode, saveThreadSortMode] = useHubPref(SIDEBAR_THREAD_SORT_STORAGE_KEY);
  const threadViewMode: SidebarThreadViewMode =
    savedThreadViewMode === "project" ? "project" : "recent";
  const threadSortMode: SidebarThreadSortMode = savedThreadSortMode === "ref" ? "ref" : "recent";
  const [collapsedProjects, setCollapsedProjects] = useState<
    Record<string, boolean>
  >({});
  const [expandedAgentIds, setExpandedAgentIds] = useState<
    Record<string, boolean>
  >({});
  const [expandedAgentShowAll, setExpandedAgentShowAll] = useState<
    Record<string, boolean>
  >({});
  const [expandedAgentArchivedIds, setExpandedAgentArchivedIds] = useState<
    Record<string, boolean>
  >({});
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const refreshNow = () => setNowMs(Date.now());
    const id = window.setInterval(refreshNow, 30_000);
    const onVisibility = () => {
      if (typeof document === "undefined" || !document.hidden) refreshNow();
    };
    window.addEventListener("focus", refreshNow);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.clearInterval(id);
      window.removeEventListener("focus", refreshNow);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);
  const [contextMenu, setContextMenu] = useState<
    | { kind: "thread"; x: number; y: number; record: LocalAgentTaskRecord }
    | { kind: "agent"; x: number; y: number; agent: PrecisionAgentMember }
    | null
  >(null);
  const [threadScopeFilter, setThreadScopeFilter] = useState<
    "all" | "agent" | "adhoc"
  >("all");
  const [renameTarget, setRenameTarget] =
    useState<LocalAgentTaskRecord | null>(null);
  const [deleteTarget, setDeleteTarget] =
    useState<LocalAgentTaskRecord | null>(null);
  const [archiveAgentTarget, setArchiveAgentTarget] =
    useState<PrecisionAgentMember | null>(null);
  const [renameDraft, setRenameDraft] = useState("");

  const {
    inProgress: otaInProgress,
    readyToApply: otaReadyToApply,
    hasError: otaHasError,
    title: otaTitle,
    trigger: handleSidebarOtaClick,
  } = useUiUpdateAction(isZh);

  const handleChangeThreadViewMode = useCallback(
    (mode: SidebarThreadViewMode) => saveThreadViewMode(mode),
    [saveThreadViewMode],
  );

  const handleToggleThreadSortMode = useCallback(() => {
    saveThreadSortMode(threadSortMode === "recent" ? "ref" : "recent");
  }, [saveThreadSortMode, threadSortMode]);

  const scopedThreads = useMemo(() => {
    if (threadScopeFilter === "all" || !agentByTerminalId) return regularThreads;
    if (threadScopeFilter === "agent") {
      return regularThreads.filter((r) => agentByTerminalId.has(r.id));
    }
    return regularThreads.filter((r) => !agentByTerminalId.has(r.id));
  }, [agentByTerminalId, regularThreads, threadScopeFilter]);

  const orderedFlatThreads = useMemo(
    () => sortThreadsByMode(scopedThreads, threadSortMode),
    [scopedThreads, threadSortMode],
  );
  const threadOrigins = useMemo(
    () => resolveThreadOrigins(allThreads ?? regularThreads, threadForks ?? EMPTY_THREAD_FORKS),
    [allThreads, regularThreads, threadForks],
  );
  // A derived conversation names the one it came from, even when that one isn't listed here
  const threadTitleById = useMemo(
    () => new Map((allThreads ?? regularThreads).map((t) => [t.id, cleanConversationTitle(t.title)] as const)),
    [allThreads, regularThreads],
  );
  // Done side chats and subtasks drop out of the list, unless one is the one open; a
  // subtask that just finished stays a while, and the 已收起 row brings them all back
  const foldedDoneThreadIds = useMemo(
    () => hiddenDoneThreads(threadForks ?? EMPTY_THREAD_FORKS, activeThread?.id, nowMs),
    [threadForks, activeThread?.id, nowMs],
  );
  const foldedDoneThreadsShown = useOdkUiStore((s) => s.foldedDoneThreadsShown);
  const setFoldedDoneThreadsShown = useOdkUiStore((s) => s.setFoldedDoneThreadsShown);
  const hiddenThreadIds = foldedDoneThreadsShown ? NO_HIDDEN_THREADS : foldedDoneThreadIds;
  const flatThreadEntries = useMemo(
    () => flatThreadList(orderedFlatThreads, threadOrigins, hiddenThreadIds),
    [orderedFlatThreads, threadOrigins, hiddenThreadIds],
  );
  const subtaskGroupsExpanded = useOdkUiStore((s) => s.subtaskGroupsExpanded);
  const setSubtaskGroupExpanded = useOdkUiStore((s) => s.setSubtaskGroupExpanded);

  const toggleProjectCollapsed = useCallback((projectKey: string) => {
    setCollapsedProjects((prev) => ({
      ...prev,
      [projectKey]: !prev[projectKey],
    }));
  }, []);

  const { hoverSwitch } = useSidebarHoverPreferences();
  const hoverBlocked =
    !hoverSwitch ||
    Boolean(
      contextMenu ||
        renameTarget ||
        deleteTarget ||
        assignGroupTarget ||
        switcherOpen ||
        createMenuOpen ||
        accentMenuOpen ||
        newSpaceOpen ||
        editingSpaceId ||
        renameOrgOpen,
    );
  const hoverBlockedRef = useRef(hoverBlocked);
  hoverBlockedRef.current = hoverBlocked;
  const hoverDwellRef = useRef<HoverDwellController | null>(null);
  if (!hoverDwellRef.current) {
    hoverDwellRef.current = createHoverDwellController({
      canSwitch: () => !hoverBlockedRef.current && isFineMousePointer(),
    });
  }
  const scheduleHoverSwitch = useCallback(
    (action: () => void, buttons: number) => {
      hoverDwellRef.current?.schedule(action, { buttons });
    },
    [],
  );
  const cancelHoverSwitch = useCallback(() => {
    hoverDwellRef.current?.cancel();
  }, []);
  const holdHoverSwitch = useCallback(() => {
    hoverDwellRef.current?.hold();
  }, []);
  const releaseHoverHold = useCallback(() => {
    if (hoverDwellRef.current?.isHeld()) {
      hoverDwellRef.current.releaseHold();
    }
  }, []);

  useEffect(() => {
    if (hoverBlocked) {
      hoverDwellRef.current?.cancel();
    }
  }, [hoverBlocked]);

  useEffect(() => () => hoverDwellRef.current?.cancel(), []);

  // If threads or agents reorder, appear, or vanish under a stationary pointer
  // (e.g. a background thread bubbles to the top of Recent or gets deleted),
  // hold hover-switching until the user actually moves the pointer again.
  const prevThreadOrderRef = useRef<string[]>(
    orderedFlatThreads.map((r) => r.id),
  );
  useLayoutEffect(() => {
    const nextIds = orderedFlatThreads.map((r) => r.id);
    const prev = prevThreadOrderRef.current;
    const changed =
      nextIds.length !== prev.length ||
      nextIds.some((id, idx) => id !== prev[idx]);
    prevThreadOrderRef.current = nextIds;
    if (changed) holdHoverSwitch();
  }, [orderedFlatThreads, holdHoverSwitch]);

  const prevAgentOrderRef = useRef<string[]>(agents.map((a) => a.id));
  useLayoutEffect(() => {
    const nextIds = agents.map((a) => a.id);
    const prev = prevAgentOrderRef.current;
    const changed =
      nextIds.length !== prev.length ||
      nextIds.some((id, idx) => id !== prev[idx]);
    prevAgentOrderRef.current = nextIds;
    if (changed) holdHoverSwitch();
  }, [agents, holdHoverSwitch]);

  const contextMenuRef = useRef<HTMLDivElement | null>(null);
  const [contextMenuSize, setContextMenuSize] = useState<{
    width: number;
    height: number;
  } | null>(null);

  useLayoutEffect(() => {
    if (!contextMenu) {
      setContextMenuSize(null);
      return;
    }
    const el = contextMenuRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      setContextMenuSize({
        width: Math.ceil(rect.width),
        height: Math.ceil(rect.height),
      });
    }
  }, [contextMenu]);

  useEffect(() => {
    if (!contextMenu) return;
    const close = () => {
      holdHoverSwitch();
      setContextMenu(null);
    };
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
  }, [contextMenu, holdHoverSwitch]);

  const openThreadContextMenu = (record: LocalAgentTaskRecord, e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setContextMenu({ kind: "thread", x: e.clientX, y: e.clientY, record });
  };

  // Every conversation is a top-level row; a derived one says where it came from above its title
  const renderThreadEntries = (entries: readonly ThreadListEntry[], rowClassName?: string) =>
    entries.map((entry) => {
      if (entry.type === "subtasks") {
        const { group } = entry;
        const expanded =
          subtaskGroupsExpanded[group.parentId] ??
          group.records.some((r) => r.id === activeThread?.id);
        return (
          <SubtaskGroupRows
            key={`subtasks:${group.parentId}`}
            group={group}
            origins={threadOrigins}
            parentTitle={threadTitleById.get(group.parentId)}
            expanded={expanded}
            onToggle={() => setSubtaskGroupExpanded(group.parentId, !expanded)}
            activeThreadId={activeThread?.id}
            onSelectThread={onSelectThread}
            onThreadContextMenu={openThreadContextMenu}
            liveActivityById={threadLiveActivityById}
            ageLabel={formatThreadActivityAge(group.latest.updatedAt, nowMs, isZh)}
            isZh={isZh}
            className={rowClassName}
          />
        );
      }
      const { record } = entry;
      const isActive = activeThread?.id === record.id;
      const linkedRef = record.cloudBinding?.cloudRef ?? null;
      const cleanTitle = cleanConversationTitle(record.title);
      const origin = threadOrigins.get(record.id) ?? null;
      const sideChat = origin?.link?.kind === "branch" ? origin.link : null;
      const ownerAgent = agentByTerminalId?.get(record.id) ?? null;
      const liveActivity = threadLiveActivityById?.get(record.id) ?? null;
      const derivedCount = derivedThreadCount(record.id, threadOrigins);
      const ageLabel = formatThreadActivityAge(record.updatedAt, nowMs, isZh);
      return (
        <NavRow
          key={record.id}
          role="listitem"
          active={isActive}
          className={cn(
            "text-[13px]",
            rowClassName,
            (ownerAgent || liveActivity || origin || derivedCount > 0) && "h-auto py-1.5",
          )}
          data-active={isActive ? "true" : "false"}
          data-testid={`precision-thread-${record.ref}`}
          draggable
          onDragStart={(e) => {
            e.dataTransfer.setData(COMMAND_GRID_DRAG_MIME, record.id);
            e.dataTransfer.effectAllowed = "copyMove";
          }}
          onClick={() => onSelectThread(record)}
          onMouseEnter={(e) => {
            if (!isActive) {
              scheduleHoverSwitch(() => onSelectThread(record), e.buttons);
            }
          }}
          onMouseLeave={cancelHoverSwitch}
          onContextMenu={(e) => openThreadContextMenu(record, e)}
          title={
            ownerAgent
              ? `${ownerAgent.name} · ${cleanTitle}`
              : linkedRef
                ? `${linkedRef} · ${cleanTitle}`
                : cleanTitle
          }
          leading={<ThreadOriginIcon record={record} origin={origin} />}
          trailing={
            sideChat?.state === "review" ? (
              <Badge variant="warning" className="shrink-0" data-testid="precision-side-chat-needs-you">
                {isZh ? "等你" : "You"}
              </Badge>
            ) : sideChat?.state === "done" ? (
              <DerivedStatusBadge status="done" isZh={isZh} />
            ) : ageLabel ? (
              <span className="shrink-0 font-mono text-[10.5px] tabular-nums text-foreground-muted">
                {ageLabel}
              </span>
            ) : undefined
          }
        >
          <span className="flex min-w-0 flex-1 flex-col">
            {origin ? (
              <ThreadOriginLine
                origin={origin}
                parentTitle={threadTitleById.get(origin.parentId)}
                isZh={isZh}
              />
            ) : null}
            <span className="flex min-w-0 items-center gap-1.5">
              {linkedRef && !cleanTitle.toUpperCase().startsWith(linkedRef.toUpperCase()) ? (
                <span
                  className={cn(
                    "shrink-0 font-mono text-[11px] font-medium",
                    isActive ? "text-brand" : "text-foreground-muted",
                  )}
                >
                  {linkedRef}
                </span>
              ) : null}
              <span className="min-w-0 flex-1 truncate">{cleanTitle}</span>
            </span>
            <SidebarThreadMetaRow
              ownerAgent={ownerAgent}
              liveActivity={liveActivity}
              derivedCount={derivedCount}
              isZh={isZh}
              testId={`precision-thread-agent-${record.ref}`}
            />
          </span>
        </NavRow>
      );
    });

  const resolvedOrgName = orgName?.trim() || (isZh ? "我的总部" : "My HQ");
  const activeSpace =
    activeSpaceId === ORG_OVERVIEW_SCOPE_ID
      ? null
      : (unifiedSpaces.find((sp) => sp.id === activeSpaceId) ?? null);
  const isOrgOverview = !activeSpace;
  const spaceCopy = spaceSwitcherCopy(orgLayer, isZh);
  const storePinnedThreadIds = useOdkUiStore((s) => s.pinnedThreadIds);
  const storeTogglePinThread = useOdkUiStore((s) => s.togglePinThread);
  const effectivePinnedThreadIds =
    controlledPinnedThreadIds ?? storePinnedThreadIds;
  const effectiveTogglePinThread =
    controlledTogglePinThread ?? storeTogglePinThread;
  const pinnedThreadIdSet = useMemo(
    () => new Set(effectivePinnedThreadIds),
    [effectivePinnedThreadIds],
  );
  const unreadAgentsInScope = agents.filter((a) => a.unread);
  const unreadAgentCount = unreadAgentsInScope.length;
  const pinnedAgentCount = useMemo(
    () => agents.filter((a) => isAgentPinned(a, pinnedThreadIdSet)).length,
    [agents, pinnedThreadIdSet],
  );
  const canToggleFocusFilter = unreadAgentCount > 0 || pinnedAgentCount > 0;
  const effectiveUnreadOnly = agentsUnreadOnly && canToggleFocusFilter;
  const visibleSidebarAgents = useMemo(
    () =>
      effectiveUnreadOnly
        ? filterAgentsForFocusMode({
            agents,
            pinnedThreadIds: effectivePinnedThreadIds,
          })
        : agents,
    [agents, effectiveUnreadOnly, effectivePinnedThreadIds],
  );
  const botScopeKey = activeSpaceId || ORG_OVERVIEW_SCOPE_ID;
  const collapsedBotGroupsForSpace = useMemo(
    () => parseBotGroupCollapsedMap(savedBotGroupsCollapsed)[botScopeKey] ?? {},
    [savedBotGroupsCollapsed, botScopeKey],
  );
  const effectiveBotGroupOrder = useMemo(() => {
    if (activeSpace?.botGroupOrder && activeSpace.botGroupOrder.length > 0) {
      return activeSpace.botGroupOrder;
    }
    return parseBotGroupOrderMap(savedBotGroupOrder)[botScopeKey] ?? [];
  }, [activeSpace?.botGroupOrder, savedBotGroupOrder, botScopeKey]);
  const isGroupedBotList = useMemo(() => hasAnyBotGroup(agents), [agents]);
  const namedBotGroups = useMemo(
    () => collectDistinctBotGroups(agents, effectiveBotGroupOrder),
    [agents, effectiveBotGroupOrder],
  );
  const showAgentQuickFilter =
    agents.length > BOT_QUICK_FILTER_THRESHOLD || agentQuery.trim().length > 0;
  const filteredSidebarAgents = useMemo(
    () => filterAgentsByQuery(visibleSidebarAgents, agentQuery),
    [visibleSidebarAgents, agentQuery],
  );
  const sidebarBotGroups = useMemo(
    () =>
      isGroupedBotList
        ? groupAgentsForSidebar(filteredSidebarAgents, {
            groupOrder: effectiveBotGroupOrder,
            isZh,
          })
        : [],
    [isGroupedBotList, filteredSidebarAgents, effectiveBotGroupOrder, isZh],
  );
  const toggleBotGroupCollapsed = useCallback(
    (groupId: string) => {
      const nextCollapsed = !Boolean(collapsedBotGroupsForSpace[groupId]);
      saveBotGroupsCollapsed(
        setBotGroupCollapsedInJson(
          savedBotGroupsCollapsed,
          botScopeKey,
          groupId,
          nextCollapsed,
        ),
      );
    },
    [
      botScopeKey,
      collapsedBotGroupsForSpace,
      saveBotGroupsCollapsed,
      savedBotGroupsCollapsed,
    ],
  );
  const handleReorderBotGroup = useCallback(
    (groupName: string, direction: "up" | "down") => {
      const nextOrder = moveBotGroupInOrder(
        namedBotGroups,
        groupName,
        direction,
      );
      saveBotGroupOrder(
        setBotGroupOrderInJson(savedBotGroupOrder, botScopeKey, nextOrder),
      );
      if (onUpdateBotGroupOrder && activeSpace?.localSpaceId) {
        void onUpdateBotGroupOrder(activeSpace.localSpaceId, nextOrder);
      }
    },
    [
      activeSpace?.localSpaceId,
      botScopeKey,
      namedBotGroups,
      onUpdateBotGroupOrder,
      saveBotGroupOrder,
      savedBotGroupOrder,
    ],
  );

  const botsArchivedMeta = useMemo(() => {
    const sourceThreads = allThreads ?? regularThreads;
    const seen = new Set<string>();
    const agentIdsWithArchived: string[] = [];
    for (const agent of filteredSidebarAgents) {
      const aThreads = collectAgentThreads(agent, sourceThreads);
      const archived = collectAgentArchivedEntries(
        aThreads,
        sourceThreads,
        threadOrigins,
        foldedDoneThreadIds,
      );
      if (archived.length > 0) {
        agentIdsWithArchived.push(agent.id);
        for (const e of archived) seen.add(e.record.id);
      }
    }
    return {
      count: seen.size,
      agentIdsWithArchived,
    };
  }, [
    allThreads,
    filteredSidebarAgents,
    foldedDoneThreadIds,
    regularThreads,
    threadOrigins,
  ]);

  const renderSidebarAgentRow = (agent: PrecisionAgentMember) => {
    const isPinnedAgent = isAgentPinned(agent, pinnedThreadIdSet);
    const isActive = selectedAgentId
      ? selectedAgentId === agent.id
      : activeThread?.id === agent.terminalId;
    const runningCount = agent.runningCount ?? 0;
    const sourceThreads = allThreads ?? regularThreads;
    const agentThreads = collectAgentThreads(agent, sourceThreads);
    const nestedEntries = collectAgentSidebarEntries(
      agentThreads,
      sourceThreads,
      threadOrigins,
      hiddenThreadIds,
    );
    const archivedEntries = collectAgentArchivedEntries(
      agentThreads,
      sourceThreads,
      threadOrigins,
      foldedDoneThreadIds,
    );
    const hasNestedEntries = nestedEntries.length > 0;
    const hasArchivedEntries = archivedEntries.length > 0;
    const hasExpandableEntries = hasNestedEntries || hasArchivedEntries;
    const derivedCountForAgent = nestedEntries.filter(
      (e) => e.origin !== null,
    ).length;
    const hasVisibleSideChats = derivedCountForAgent > 0;
    const isOnPrimaryThread = Boolean(
      activeThread &&
        (activeThread.id === agent.terminalId ||
          (agentThreads.length === 1 && activeThread.id === agentThreads[0]?.id)),
    );
    const isActiveNestedChild = Boolean(
      activeThread &&
        !isOnPrimaryThread &&
        (nestedEntries.some((e) => e.record.id === activeThread.id) ||
          archivedEntries.some((e) => e.record.id === activeThread.id)),
    );
    // Counts stay in the tooltip: the row's width belongs to the name,
    // and the portrait's dot already says whether the Agent is working.
    const threadSummary = isZh
      ? `${agentThreads.length} 个会话${derivedCountForAgent > 0 ? ` · ${derivedCountForAgent} 个支线` : ""}${hasArchivedEntries ? ` · ${archivedEntries.length} 个已结单` : ""}${runningCount > 0 ? `，${runningCount} 个运行中` : ""}`
      : `${agentThreads.length} threads${derivedCountForAgent > 0 ? ` · ${derivedCountForAgent} side chats` : ""}${hasArchivedEntries ? ` · ${archivedEntries.length} archived` : ""}${runningCount > 0 ? `, ${runningCount} running` : ""}`;
    const defaultExpanded =
      hasVisibleSideChats ||
      (isActive && (hasNestedEntries || (foldedDoneThreadsShown && hasArchivedEntries)));
    const isExpanded =
      hasExpandableEntries &&
      (expandedAgentIds[agent.id] !== undefined
        ? expandedAgentIds[agent.id]
        : defaultExpanded);
    const showArchivedForAgent = Boolean(expandedAgentArchivedIds[agent.id]);
    const showAll = expandedAgentShowAll[agent.id] === true;
    const INITIAL_VISIBLE_THREADS = 8;
    const visibleNestedEntries = (() => {
      if (showAll || nestedEntries.length <= INITIAL_VISIBLE_THREADS) {
        return nestedEntries;
      }
      const head = nestedEntries.slice(0, INITIAL_VISIBLE_THREADS);
      if (
        activeThread &&
        !head.some((e) => e.record.id === activeThread.id)
      ) {
        const activeInList = nestedEntries.find(
          (e) => e.record.id === activeThread.id,
        );
        if (activeInList) {
          return [...head.slice(0, INITIAL_VISIBLE_THREADS - 1), activeInList];
        }
      }
      return head;
    })();
    const hiddenThreadCount =
      nestedEntries.length - visibleNestedEntries.length;

    const renderAgentChildEntry = (
      entry: AgentSidebarThreadEntry,
      opts?: { archived?: boolean },
    ) => {
      const thread = entry.record;
      const isDerived = entry.origin !== null;
      const sideChat =
        entry.origin?.link?.kind === "branch" ? entry.origin.link : null;
      const isThreadActive = activeThread?.id === thread.id;
      const isPrimarySession =
        !isDerived && agentThreads.length > 1 && thread.id === agent.terminalId;
      const taskRef = agent.sessionTaskRefs?.[thread.id];
      const live = threadLiveActivityById?.get(thread.id);
      const dotTone: StatusDotTone =
        live?.state === "waiting"
          ? "wa"
          : live?.state === "working"
            ? "run"
            : live?.state === "error"
              ? "err"
              : thread.status === "in-review"
                ? "wa"
                : thread.status === "done"
                  ? "ok"
                  : "idle";
      const fallbackTitle =
        thread.id === agent.terminalId
          ? isZh
            ? `${agent.name} 主会话`
            : `${agent.name} main`
          : taskRef || formatThreadRef(thread);
      const fullThreadTitle =
        cleanConversationTitle(thread.title) || fallbackTitle;
      const agentPrefix = `${agent.name} · `;
      const displayTitle =
        isDerived &&
        fullThreadTitle.startsWith(agentPrefix) &&
        fullThreadTitle.length > agentPrefix.length
          ? fullThreadTitle.slice(agentPrefix.length)
          : fullThreadTitle;
      const isTaskSession =
        !isDerived &&
        !isPrimarySession &&
        (Boolean(taskRef) || /^(?:#\d+|[A-Z][A-Z0-9]*-\d+)\b/.test(displayTitle));
      const sessionRole = isDerived
        ? "side-chat"
        : isPrimarySession
          ? "main"
          : isTaskSession
            ? "task"
            : "thread";
      const ageLabel = formatThreadActivityAge(thread.updatedAt, nowMs, isZh);
      const extraIndent =
        !opts?.archived && agentThreads.length > 1 && entry.depth > 0;
      const rowTitle =
        sideChat?.summary && sideChat.summary.trim()
          ? `${fullThreadTitle}\n${sideChat.summary.trim()}`
          : fullThreadTitle;
      const openThisThread = () => {
        if (onSelectAgentThread) {
          onSelectAgentThread(agent, thread);
        } else {
          onSelectThread(thread);
        }
      };
      return (
        <NavRow
          key={thread.id}
          role="listitem"
          active={isThreadActive}
          className={cn(
            "group/agent-thread h-[30px] items-center gap-2 rounded-md px-2 py-0 text-[12px]",
            extraIndent && "pl-4",
            opts?.archived && !isThreadActive && "opacity-75 hover:opacity-100",
          )}
          data-active={isThreadActive ? "true" : "false"}
          data-side-chat={isDerived ? "true" : undefined}
          data-session-role={sessionRole}
          data-archived-entry={opts?.archived ? "true" : undefined}
          data-testid={`precision-agent-thread-${thread.id}`}
          draggable
          onDragStart={(e) => {
            e.dataTransfer.setData(COMMAND_GRID_DRAG_MIME, thread.id);
            e.dataTransfer.effectAllowed = "copyMove";
          }}
          onClick={openThisThread}
          onMouseEnter={(e) => {
            if (!isThreadActive) {
              scheduleHoverSwitch(openThisThread, e.buttons);
            }
          }}
          onMouseLeave={cancelHoverSwitch}
          onContextMenu={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setContextMenu({
              kind: "thread",
              x: e.clientX,
              y: e.clientY,
              record: thread,
            });
          }}
          title={rowTitle}
          leading={
            isDerived ? (
              <GitBranch
                size={11.5}
                strokeWidth={2}
                className={cn(
                  "shrink-0",
                  sideChat?.state === "review"
                    ? "text-amber-500"
                    : isThreadActive
                      ? "text-brand"
                      : "text-foreground-muted",
                )}
              />
            ) : isTaskSession ? (
              <Hash
                size={11.5}
                strokeWidth={2}
                className={cn(
                  "shrink-0",
                  isThreadActive ? "text-brand" : "text-foreground-muted",
                )}
              />
            ) : (
              <StatusDot tone={dotTone} size="xs" className="shrink-0" />
            )
          }
          trailing={
            <span className="flex shrink-0 items-center gap-0.5">
              <span className="inline-flex items-center gap-1 group-hover/agent-thread:hidden">
                {isDerived && sideChat?.state === "review" ? (
                  <Badge
                    variant="warning"
                    size="sm"
                    className="shrink-0"
                    data-testid="precision-agent-side-chat-needs-you"
                  >
                    {isZh ? "等你" : "You"}
                  </Badge>
                ) : isDerived && sideChat?.state === "done" ? (
                  <DerivedStatusBadge status="done" isZh={isZh} />
                ) : isDerived && live?.state === "working" ? (
                  <StatusDot tone="run" size="xs" className="shrink-0" />
                ) : (
                  <span className="font-mono text-[10px] text-foreground-muted">
                    {ageLabel}
                  </span>
                )}
              </span>
              <span
                className="hidden items-center gap-0.5 group-hover/agent-thread:inline-flex"
                onMouseEnter={cancelHoverSwitch}
              >
                {onRenameThread ? (
                  <IconButton
                    variant="ghost"
                    size="icon-xs"
                    onClick={(e) => {
                      e.stopPropagation();
                      setRenameTarget(thread);
                      setRenameDraft(fullThreadTitle);
                    }}
                    aria-label={isZh ? "重命名会话" : "Rename thread"}
                    title={isZh ? "重命名" : "Rename"}
                    className="h-5 w-5 rounded-[4px] text-foreground-muted hover:text-foreground"
                  >
                    <Pencil size={11} />
                  </IconButton>
                ) : null}
                <IconButton
                  variant="ghost"
                  size="icon-xs"
                  onClick={(e) => {
                    e.stopPropagation();
                    setDeleteTarget(thread);
                  }}
                  aria-label={isZh ? "删除会话" : "Delete thread"}
                  title={isZh ? "删除" : "Delete"}
                  className="h-5 w-5 rounded-[4px] text-foreground-muted hover:text-destructive"
                >
                  <Trash2 size={11} />
                </IconButton>
              </span>
            </span>
          }
        >
          <span className="flex min-w-0 items-center gap-1.5">
            <span className="min-w-0 truncate font-normal text-foreground">
              {displayTitle}
            </span>
            {isPrimarySession ? (
              <span
                data-testid={`precision-agent-main-badge-${agent.id}`}
                className="shrink-0 rounded bg-surface-hover px-1 py-0.5 text-[9.5px] font-medium leading-none text-foreground-muted"
              >
                {isZh ? "主会话" : "Main"}
              </span>
            ) : null}
          </span>
        </NavRow>
      );
    };

    return (
      <div
        key={agent.id}
        className="flex flex-col"
        data-testid={`precision-agent-group-${agent.id}`}
      >
        <NavRow
          role="listitem"
          active={isActive && !isActiveNestedChild}
          className="group/agent h-auto min-h-[42px] items-center gap-2 py-1.5"
          data-active={isActive ? "true" : "false"}
          data-testid={`precision-agent-${agent.id}`}
          draggable={Boolean(agent.terminalId)}
          onDragStart={(e) => {
            if (!agent.terminalId) return;
            e.dataTransfer.setData(COMMAND_GRID_DRAG_MIME, agent.terminalId);
            e.dataTransfer.effectAllowed = "copyMove";
          }}
          onClick={() => {
            if (isActive && isOnPrimaryThread && hasExpandableEntries) {
              setExpandedAgentIds((prev) => ({
                ...prev,
                [agent.id]: !(prev[agent.id] ?? defaultExpanded),
              }));
              return;
            }
            if (hasExpandableEntries) {
              setExpandedAgentIds((prev) => ({
                ...prev,
                [agent.id]: true,
              }));
            }
            onSelectAgent(agent);
          }}
          onMouseEnter={(e) => {
            if (!isActive) {
              scheduleHoverSwitch(() => onSelectAgent(agent), e.buttons);
            }
          }}
          onMouseLeave={cancelHoverSwitch}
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
          title={buildBotSidebarTooltip(agent, isZh)}
          leading={
            <span className="relative inline-flex h-7 w-7 shrink-0">
              <span className="size-full overflow-hidden rounded-full">
                <AgentPortrait agent={agent} />
              </span>
              <StatusDot
                tone={AGENT_PRESENCE_TONES[agent.status]}
                size="sm"
                className="absolute -right-0.5 -bottom-0.5 h-[8px] w-[8px] border-[1.5px] border-sidebar"
                data-state={agent.status}
              />
            </span>
          }
          trailing={
            <span className="flex shrink-0 items-center gap-1">
              {onStartAgentThread ? (
                <IconButton
                  variant="ghost"
                  size="icon-xs"
                  onClick={(e) => {
                    e.stopPropagation();
                    setExpandedAgentIds((prev) => ({
                      ...prev,
                      [agent.id]: true,
                    }));
                    void onStartAgentThread(agent);
                  }}
                  aria-label={
                    isZh
                      ? `与 ${agent.name} 新建会话`
                      : `New thread with ${agent.name}`
                  }
                  title={isZh ? "新建会话" : "New thread"}
                  className="h-5 w-5 rounded-[5px] text-foreground-muted opacity-0 transition-opacity hover:text-foreground group-hover/agent:opacity-100 focus-visible:opacity-100"
                  data-testid={`precision-agent-new-thread-${agent.id}`}
                >
                  <Plus size={12} strokeWidth={2} />
                </IconButton>
              ) : null}
              {(agent.waitingCount ?? 0) > 0 ? (
                <Badge
                  variant="warning"
                  size="sm"
                  className="shrink-0 font-mono text-[10px]"
                >
                  {isZh
                    ? `${agent.waitingCount} 待决策`
                    : `${agent.waitingCount} waiting`}
                </Badge>
              ) : agent.unread ? (
                <span
                  data-testid={`precision-agent-unread-${agent.id}`}
                  className="h-2 w-2 shrink-0 rounded-full bg-brand ring-2 ring-brand/20"
                  title={isZh ? "有未读消息" : "Unread message"}
                  aria-label={isZh ? "有未读消息" : "Unread"}
                />
              ) : null}
              {hasExpandableEntries ? (
                <UnstyledAction
                  onClick={(e) => {
                    e.stopPropagation();
                    setExpandedAgentIds((prev) => ({
                      ...prev,
                      [agent.id]: !(prev[agent.id] ?? defaultExpanded),
                    }));
                  }}
                  aria-label={
                    isExpanded
                      ? isZh
                        ? `收起 ${agent.name} 的会话`
                        : `Collapse ${agent.name} threads`
                      : isZh
                        ? `展开 ${agent.name} 的会话`
                        : `Expand ${agent.name} threads`
                  }
                  title={threadSummary}
                  data-testid={`precision-agent-expand-${agent.id}`}
                  className="inline-flex h-5 w-5 items-center justify-center rounded text-foreground-muted transition-colors hover:bg-surface-hover hover:text-foreground"
                >
                  {isExpanded ? (
                    <ChevronDown size={11} strokeWidth={2} />
                  ) : (
                    <ChevronRight size={11} strokeWidth={2} />
                  )}
                </UnstyledAction>
              ) : null}
            </span>
          }
        >
          <span className="flex min-w-0 flex-col">
            <span className="flex min-w-0 items-center gap-1">
              <span
                className={cn(
                  "truncate text-[13px]",
                  agent.unread
                    ? "font-semibold text-foreground"
                    : "font-medium text-foreground/85",
                )}
              >
                {agent.name}
              </span>
              {isPinnedAgent ? (
                <Pin
                  size={10}
                  strokeWidth={2.1}
                  className="shrink-0 text-brand/80"
                  data-testid={`precision-agent-pinned-${agent.id}`}
                  aria-label={isZh ? "已置顶主线" : "Pinned main line"}
                />
              ) : null}
              {agent.isManager ? (
                <Crown
                  size={11}
                  className="shrink-0 text-amber-500"
                  aria-label="Manager"
                />
              ) : null}
            </span>
            <BotDueStatusLine
              bot={agent}
              isZh={isZh}
              testIdPrefix={`precision-agent-${agent.id}`}
            />
          </span>
        </NavRow>

        {isExpanded ? (
          <div
            className="ml-4 mt-0.5 mb-1.5 flex flex-col gap-0.5 border-l border-border-outline/75 pl-2"
            role="group"
            aria-label={
              isZh ? `${agent.name} 的会话` : `${agent.name} threads`
            }
            data-testid={`precision-agent-threads-${agent.id}`}
          >
            {visibleNestedEntries.map((entry) => renderAgentChildEntry(entry))}

            {hiddenThreadCount > 0 ? (
              <UnstyledAction
                onClick={() =>
                  setExpandedAgentShowAll((prev) => ({
                    ...prev,
                    [agent.id]: true,
                  }))
                }
                className="flex h-6 items-center gap-1 rounded-md px-2 text-[11px] font-medium text-foreground-muted transition-colors hover:bg-surface-hover hover:text-foreground"
                data-testid={`precision-agent-threads-more-${agent.id}`}
              >
                <span>
                  {isZh
                    ? `展开其余 ${hiddenThreadCount} 个会话`
                    : `Show ${hiddenThreadCount} more threads`}
                </span>
              </UnstyledAction>
            ) : null}

            {!foldedDoneThreadsShown && hasArchivedEntries ? (
              <div
                className="mt-0.5 flex flex-col gap-0.5"
                data-testid={`precision-agent-archived-section-${agent.id}`}
              >
                <UnstyledAction
                  onClick={() =>
                    setExpandedAgentArchivedIds((prev) => ({
                      ...prev,
                      [agent.id]: !prev[agent.id],
                    }))
                  }
                  aria-expanded={showArchivedForAgent}
                  className="flex h-6 items-center gap-1.5 rounded-md px-2 text-[11px] font-medium text-foreground-muted transition-colors hover:bg-surface-hover hover:text-foreground"
                  data-testid={`precision-agent-archived-toggle-${agent.id}`}
                >
                  {showArchivedForAgent ? (
                    <ChevronDown size={11} strokeWidth={2} className="shrink-0" />
                  ) : (
                    <ChevronRight size={11} strokeWidth={2} className="shrink-0" />
                  )}
                  <Archive size={10.5} strokeWidth={2} className="shrink-0" />
                  <span className="truncate">
                    {formatAgentArchivedToggle(
                      archivedEntries.length,
                      showArchivedForAgent,
                      isZh,
                    )}
                  </span>
                </UnstyledAction>
                {showArchivedForAgent ? (
                  <div
                    className="flex flex-col gap-0.5"
                    data-testid={`precision-agent-archived-list-${agent.id}`}
                  >
                    {archivedEntries.map((entry) =>
                      renderAgentChildEntry(entry, { archived: true }),
                    )}
                  </div>
                ) : null}
              </div>
            ) : null}

            {onStartAgentThread && agentThreads.length > 1 ? (
              <UnstyledAction
                onClick={() => void onStartAgentThread(agent)}
                className="flex h-6 items-center gap-1.5 rounded-md px-2 text-[11px] font-medium text-foreground-muted transition-colors hover:bg-surface-hover hover:text-foreground"
                data-testid={`precision-agent-threads-add-${agent.id}`}
              >
                <MessageSquarePlus size={11} />
                <span>{isZh ? "新建会话" : "New thread"}</span>
              </UnstyledAction>
            ) : null}
          </div>
        ) : null}
      </div>
    );
  };

  return (
    <>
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
            <Logo size={22} title="Offdesk" />
            <span className="whitespace-nowrap font-sans text-[15px] font-semibold tracking-[-0.015em] text-foreground">
              Offdesk
            </span>
          </div>
          <Button
            variant="outline"
            size="xs"
            className="h-[26px] gap-1 rounded-[7px] px-2 text-xs text-foreground-muted hover:border-border hover:bg-surface hover:text-foreground"
            style={noDragRegionStyle}
            onClick={onTriggerCommandPalette}
            aria-label={t("nav.searchPlaceholder")}
            title={t("nav.searchPlaceholder")}
            data-testid="precision-cmdk-trigger"
          >
            ⌘K
          </Button>
        </div>

        {/* Linear/Slack-style Org → Space global switcher (matches Org → Space wireframe) */}
        {onSelectSpace ? (() => {
          const copy = spaceCopy;
          const triggerCaption = isOrgOverview
            ? copy.overviewCaption
            : spaceTriggerCaption({
                orgLayer,
                topName: resolvedOrgName,
                kind: activeSpace.kind,
                isZh,
              });
          const triggerTitle = isOrgOverview
            ? resolvedOrgName
            : activeSpace.name;
          return (
            <div
              className="flex items-center gap-1"
              style={noDragRegionStyle}
              data-testid="precision-org-space-switcher"
            >
              <Popover
                open={switcherOpen}
                onOpenChange={(next) => {
                  clearSpaceMenuTimers();
                  cancelSpaceHoverSwitch();
                  setSwitcherOpen(next);
                }}
              >
                <PopoverTrigger
                  className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-xl border border-border-outline bg-surface px-2 py-1.5 text-left shadow-xs transition-colors hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  data-testid="precision-org-space-trigger"
                  onMouseEnter={handleSpaceTriggerPointerEnter}
                  onMouseLeave={handleSpaceAreaPointerLeave}
                  onWheel={handleSpaceTriggerWheel}
                >
                  <WorkspaceSquareLogo
                    kind={isOrgOverview ? "org" : "space"}
                    name={triggerTitle}
                    logo={isOrgOverview ? orgLogo : activeSpace?.logo}
                    color={activeSpace?.color}
                    size="md"
                  />
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate text-[10.5px] leading-tight text-foreground-muted">
                      {triggerCaption}
                    </span>
                    <span className="truncate text-[13px] font-semibold leading-tight text-foreground">
                      {triggerTitle}
                    </span>
                  </span>
                  <ChevronDown
                    size={13}
                    strokeWidth={2}
                    className={cn(
                      "shrink-0 text-foreground-muted transition-transform duration-150",
                      switcherOpen && "rotate-180",
                    )}
                  />
                </PopoverTrigger>
                <PopoverPopup
                  side="bottom"
                  align="start"
                  sideOffset={4}
                  className="w-[212px] flex-col rounded-xl p-0 [&_[data-slot=popover-viewport]]:p-1.5 [&_[data-slot=popover-viewport]]:[--viewport-inline-padding:0.375rem]"
                  data-testid="precision-org-space-popover"
                  onMouseEnter={handleSpacePopoverPointerEnter}
                  onMouseLeave={handleSpaceAreaPointerLeave}
                >
                  {/* Section 1: Organization (Org), only in two or more orgs */}
                  {copy.orgHeading ? (
                    <div className="flex items-center justify-between px-2 py-1">
                      <span className="text-[11px] font-medium text-foreground-muted">
                        {copy.orgHeading}
                      </span>
                      {onRenameOrg || onUploadOrgLogo ? (
                        <Button
                          variant="link"
                          size="xs"
                          className="h-auto p-0 text-[11px] font-medium text-brand"
                          data-testid="precision-org-edit-btn"
                          onClick={() => {
                            setSwitcherOpen(false);
                            setOrgNameDraft(resolvedOrgName);
                            setRenameOrgOpen(true);
                          }}
                        >
                          {isZh ? "编辑" : "Edit"}
                        </Button>
                      ) : null}
                    </div>
                  ) : null}
                  <UnstyledAction
                    onClick={() => {
                      cancelSpaceHoverSwitch();
                      onSelectSpace(ORG_OVERVIEW_SCOPE_ID);
                      setSwitcherOpen(false);
                    }}
                    onMouseEnter={() =>
                      scheduleHoverSelectSpace(ORG_OVERVIEW_SCOPE_ID)
                    }
                    onMouseLeave={cancelSpaceHoverSwitch}
                    className={cn(
                      "flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left transition-colors",
                      isOrgOverview
                        ? "bg-brand/10 text-brand"
                        : "text-foreground hover:bg-surface-hover",
                    )}
                    data-testid="precision-org-overview-option"
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <WorkspaceSquareLogo
                        kind="org"
                        name={resolvedOrgName}
                        logo={orgLogo}
                        size="xs"
                      />
                      <span className="truncate text-[13px] font-semibold">
                        {resolvedOrgName}
                      </span>
                    </span>
                    <span className="shrink-0 rounded-full bg-foreground px-2 py-0.5 text-[10px] font-semibold text-background">
                      {copy.overviewBadge}
                    </span>
                  </UnstyledAction>

                  <Separator className="my-1" />

                  {/* Section 2: Spaces */}
                  <div className="px-2 py-1 text-[11px] font-medium text-foreground-muted">
                    {copy.spacesHeading}
                  </div>
                  {unifiedSpaces.length > 0 ? (
                    <div className="flex flex-col gap-0.5">
                      {unifiedSpaces.map((sp) => {
                        const isSelected = activeSpaceId === sp.id;
                        return (
                          <div
                            key={sp.id}
                            className="group/space flex w-full items-center gap-1"
                          >
                            <UnstyledAction
                              onClick={() => {
                                cancelSpaceHoverSwitch();
                                onSelectSpace(sp.id);
                                setSwitcherOpen(false);
                              }}
                              onMouseEnter={() => scheduleHoverSelectSpace(sp.id)}
                              onMouseLeave={cancelSpaceHoverSwitch}
                              className={cn(
                                "flex min-w-0 flex-1 items-center justify-between gap-2 rounded-lg px-2 py-1 text-left text-[13px] transition-colors",
                                isSelected
                                  ? "bg-brand/10 font-medium text-brand"
                                  : "text-foreground hover:bg-surface-hover",
                              )}
                              data-testid={`precision-space-option-${sp.id}`}
                            >
                              <span className="flex min-w-0 items-center gap-2">
                                <WorkspaceSquareLogo
                                  kind="space"
                                  name={sp.name}
                                  logo={sp.logo}
                                  color={sp.color}
                                  size="xs"
                                />
                                <span className="truncate">{sp.name}</span>
                              </span>
                              <Badge
                                variant={
                                  sp.role === "member"
                                    ? "brand"
                                    : sp.kind === "local"
                                      ? "secondary"
                                      : "brand"
                                }
                                size="sm"
                                className="shrink-0"
                              >
                                {sp.role === "member"
                                  ? isZh
                                    ? "受邀"
                                    : "Shared"
                                  : sp.memberCount && sp.memberCount > 0
                                    ? isZh
                                      ? `共享·${sp.memberCount}`
                                      : `${sp.memberCount}m`
                                    : sp.kind === "local"
                                      ? isZh
                                        ? "本地"
                                        : "Local"
                                      : isZh
                                        ? "云端"
                                        : "Cloud"}
                              </Badge>
                            </UnstyledAction>
                            {onOpenSpaceMembers && sp.localSpaceId ? (
                              <IconButton
                                variant="ghost"
                                size="icon-xs"
                                data-testid={`precision-space-members-${sp.id}`}
                                aria-label={
                                  isZh
                                    ? `管理 ${sp.name} 成员与邀请`
                                    : `Manage ${sp.name} members & invites`
                                }
                                title={isZh ? "成员 / 邀请" : "Members & Invites"}
                                onMouseEnter={cancelSpaceHoverSwitch}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setSwitcherOpen(false);
                                  onOpenSpaceMembers({
                                    id: sp.localSpaceId!,
                                    name: sp.name,
                                  });
                                }}
                                className="size-6 shrink-0 text-foreground-muted opacity-70 transition-opacity hover:text-foreground group-hover/space:opacity-100 focus-visible:opacity-100"
                              >
                                <Users size={11.5} />
                              </IconButton>
                            ) : null}
                            {onUploadSpaceLogo ? (
                              <IconButton
                                variant="ghost"
                                size="icon-xs"
                                data-testid={`precision-space-edit-${sp.id}`}
                                aria-label={isZh ? `编辑 ${sp.name} Logo` : `Edit ${sp.name} logo`}
                                title={isZh ? "上传/更换 Logo" : "Edit logo"}
                                onMouseEnter={cancelSpaceHoverSwitch}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setSwitcherOpen(false);
                                  setEditingSpaceId(sp.id);
                                }}
                                className="size-6 shrink-0 text-foreground-muted opacity-0 transition-opacity hover:text-foreground group-hover/space:opacity-100 focus-visible:opacity-100"
                              >
                                <Pencil size={11.5} />
                              </IconButton>
                            ) : null}
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="px-2 py-1 text-xs text-foreground-muted">
                      {isZh ? "暂无空间" : "No spaces yet"}
                    </div>
                  )}

                  {onCreateSpace ? (
                    <>
                      <Separator className="my-1" />
                      <UnstyledAction
                        onClick={() => {
                          setSwitcherOpen(false);
                          setNewSpaceName("");
                          setNewSpaceColor("#2563eb");
                          setNewSpaceError(null);
                          setNewSpaceOpen(true);
                        }}
                        className="flex w-full items-center gap-1.5 rounded-lg px-2 py-1 text-left text-[12.5px] font-medium text-foreground-secondary transition-colors hover:bg-surface-hover hover:text-foreground"
                        data-testid="precision-switcher-new-space"
                      >
                        <Plus size={13} strokeWidth={2} />
                        <span>
                          {isZh ? "新建空间（Space）" : "New Space"}
                        </span>
                      </UnstyledAction>
                    </>
                  ) : null}
                </PopoverPopup>
              </Popover>
              {activeSpace?.localSpaceId && onOpenSpaceMembers ? (
                <IconButton
                  variant="ghost"
                  size="icon-xs"
                  data-testid="precision-active-space-members-btn"
                  aria-label={
                    isZh
                      ? `管理 ${activeSpace.name} 成员与邀请`
                      : `Manage ${activeSpace.name} members & invites`
                  }
                  title={
                    activeSpace.memberCount && activeSpace.memberCount > 0
                      ? isZh
                        ? `成员与邀请（${activeSpace.memberCount} 人）`
                        : `Members & Invites (${activeSpace.memberCount})`
                      : isZh
                        ? "成员 / 邀请"
                        : "Members & Invites"
                  }
                  onMouseEnter={cancelSpaceHoverSwitch}
                  onClick={() => {
                    setSwitcherOpen(false);
                    onOpenSpaceMembers({
                      id: activeSpace.localSpaceId!,
                      name: activeSpace.name,
                    });
                  }}
                  className="h-[42px] w-8 shrink-0 rounded-xl border border-border-outline bg-surface text-foreground-muted shadow-xs transition-colors hover:bg-surface-hover hover:text-foreground"
                >
                  <Users size={13.5} strokeWidth={1.85} />
                </IconButton>
              ) : null}
            </div>
          );
        })() : null}

        {/* Persistent global Split Create Button (contextual default + Feishu-style full create menu) */}
        {(() => {
          const openNewSpaceDialog = () => {
            setNewSpaceName("");
            setNewSpaceColor("#2563eb");
            setNewSpaceError(null);
            setNewSpaceOpen(true);
          };

          const triggerNewChat = onNewChat
            ? () => {
                onNewChat();
                onSelectNav("chat");
              }
            : undefined;

          const primaryAction: {
            label: string;
            title: string;
            onClick: () => void;
          } | null = (() => {
            if (activeNav === "tasks" && onNewTask) {
              return {
                label: isZh ? "新建任务" : "New Task",
                title: isZh ? "新建任务 (⌘T)" : "New Task (⌘T)",
                onClick: onNewTask,
              };
            }
            if (activeNav === "bots" && onNewAgent) {
              return {
                label: isZh ? "新建智能体" : "New Agent",
                title: isZh ? "新建智能体" : "New Agent",
                onClick: onNewAgent,
              };
            }
            if (activeNav === "docs") {
              if (artifactsMode === "notes" && onNewMemo) {
                return {
                  label: isZh ? "记闪念" : "New Memo",
                  title: isZh ? "记一条闪念" : "Capture a memo",
                  onClick: onNewMemo,
                };
              }
              if (artifactsMode === "tables" && onNewTable) {
                return {
                  label: isZh ? "新建表格" : "New Table",
                  title: isZh ? "新建表格" : "New Table",
                  onClick: onNewTable,
                };
              }
              if (onNewDoc) {
                return {
                  label: isZh ? "新建文档" : "New Doc",
                  title: isZh ? "新建文档" : "New Doc",
                  onClick: onNewDoc,
                };
              }
            }
            if (triggerNewChat) {
              return {
                label: isZh ? "新对话" : "New Chat",
                title: isZh ? "发起新对话 (⌘N)" : "Start a new chat (⌘N)",
                onClick: triggerNewChat,
              };
            }
            if (onNewTask) {
              return {
                label: isZh ? "新建任务" : "New Task",
                title: isZh ? "新建任务 (⌘T)" : "New Task (⌘T)",
                onClick: onNewTask,
              };
            }
            if (onNewDoc) {
              return {
                label: isZh ? "新建文档" : "New Doc",
                title: isZh ? "新建文档" : "New Doc",
                onClick: onNewDoc,
              };
            }
            if (onNewAgent) {
              return {
                label: isZh ? "新建智能体" : "New Agent",
                title: isZh ? "新建智能体" : "New Agent",
                onClick: onNewAgent,
              };
            }
            if (onCreateSpace) {
              return {
                label: isZh ? "新建空间" : "New Space",
                title: isZh ? "新建空间" : "New Space",
                onClick: openNewSpaceDialog,
              };
            }
            return null;
          })();

          if (!primaryAction) return null;

          const hasSecondarySection = Boolean(onNewAgent || onCreateSpace);
          const hasPrimarySection = Boolean(
            triggerNewChat || onNewTask || onNewMemo || onNewDoc || onNewTable,
          );

          return (
            <div
              className="flex w-full shrink-0 items-stretch"
              style={noDragRegionStyle}
              data-testid="precision-global-create-split"
            >
              <Button
                variant="primary"
                size="sm"
                className="h-8 min-w-0 flex-1 justify-center gap-1.5 rounded-r-none px-2.5 text-[13px] font-medium"
                data-testid="precision-global-create-btn"
                onClick={primaryAction.onClick}
                title={primaryAction.title}
              >
                <Plus size={14.5} strokeWidth={2.1} className="shrink-0" />
                <span className="truncate">{primaryAction.label}</span>
              </Button>
              <Menu open={createMenuOpen} onOpenChange={setCreateMenuOpen}>
                <MenuTrigger
                  render={
                    <IconButton
                      variant="primary"
                      size="icon-sm"
                      data-testid="precision-global-create-menu-trigger"
                      aria-label={isZh ? "更多新建选项" : "More create options"}
                      title={isZh ? "更多新建选项" : "More create options"}
                      className="h-8 w-8 shrink-0 rounded-l-none border-l border-primary-foreground/20"
                    />
                  }
                >
                  <ChevronDown
                    size={13.5}
                    strokeWidth={2.1}
                    className={cn(
                      "transition-transform duration-150",
                      createMenuOpen && "rotate-180",
                    )}
                  />
                </MenuTrigger>
                <MenuPopup
                  side="right"
                  align="start"
                  sideOffset={6}
                  data-testid="precision-global-create-menu"
                  className="w-52"
                >
                  {triggerNewChat ? (
                    <MenuItem
                      data-testid="precision-create-menu-chat"
                      onClick={triggerNewChat}
                    >
                      <MessageSquarePlus size={14} />
                      <span>{isZh ? "新建对话" : "New Chat"}</span>
                      <MenuShortcut>⌘N</MenuShortcut>
                    </MenuItem>
                  ) : null}
                  {onNewTerminal ? (
                    <MenuItem
                      data-testid="precision-create-menu-terminal"
                      onClick={() => {
                        onNewTerminal();
                        onSelectNav("chat");
                      }}
                    >
                      <SquareTerminal size={14} />
                      <span>{isZh ? "新建终端" : "New Terminal"}</span>
                    </MenuItem>
                  ) : null}
                  {onNewTask ? (
                    <MenuItem
                      data-testid="precision-create-menu-task"
                      onClick={onNewTask}
                    >
                      <CheckSquare size={14} />
                      <span>{isZh ? "新建任务" : "New Task"}</span>
                      <MenuShortcut>⌘T</MenuShortcut>
                    </MenuItem>
                  ) : null}
                  {onNewMemo ? (
                    <MenuItem
                      data-testid="precision-create-menu-memo"
                      onClick={onNewMemo}
                    >
                      <Lightbulb size={14} />
                      <span>{isZh ? "记一条闪念" : "New Memo"}</span>
                    </MenuItem>
                  ) : null}
                  {onNewDoc ? (
                    <MenuItem
                      data-testid="precision-create-menu-doc"
                      onClick={onNewDoc}
                    >
                      <FileText size={14} />
                      <span>{isZh ? "新建文档" : "New Doc"}</span>
                    </MenuItem>
                  ) : null}
                  {onNewTable ? (
                    <MenuItem
                      data-testid="precision-create-menu-table"
                      onClick={onNewTable}
                    >
                      <Table2 size={14} />
                      <span>{isZh ? "新建表格" : "New Table"}</span>
                    </MenuItem>
                  ) : null}
                  {hasPrimarySection && hasSecondarySection ? (
                    <MenuSeparator />
                  ) : null}
                  {onNewAgent ? (
                    <MenuItem
                      data-testid="precision-create-menu-agent"
                      onClick={onNewAgent}
                    >
                      <Sparkles size={14} />
                      <span>{isZh ? "新建智能体" : "New Agent"}</span>
                    </MenuItem>
                  ) : null}
                  {onCreateSpace ? (
                    <MenuItem
                      data-testid="precision-create-menu-space"
                      onClick={openNewSpaceDialog}
                    >
                      <FolderPlus size={14} />
                      <span>{isZh ? "新建空间" : "New Space"}</span>
                    </MenuItem>
                  ) : null}
                </MenuPopup>
              </Menu>
            </div>
          );
        })()}

        <nav className="flex shrink-0 flex-col gap-0.5" aria-label="Workflow">
          {navItems.map(({ id, labelKey }) => {
            const Icon = NAV_ICONS[id];
            const isCurrent = activeNav === id;
            const hasUnreadBot =
              id === "bots" && agents.some((agent) => agent.unread);
            return (
              <NavRow
                key={id}
                active={isCurrent}
                className="h-[34px] gap-[9px] text-sm font-medium"
                aria-current={isCurrent ? "page" : undefined}
                data-testid={`precision-nav-${id}`}
                onClick={() => onSelectNav(id)}
                leading={
                  <Icon
                    size={15}
                    strokeWidth={1.8}
                    className={cn(
                      "shrink-0",
                      isCurrent ? "text-brand" : "text-foreground-muted",
                    )}
                  />
                }
                trailing={
                  id === "bots" && agents.length > 0 ? (
                    <span className="inline-flex items-center gap-1.5">
                      {unreadAgentCount > 0 ? (
                        <span
                          data-testid="precision-nav-bots-unread-count"
                          className="inline-flex h-[17px] min-w-[17px] items-center justify-center rounded-full bg-red-500 px-1 font-mono text-[10px] font-semibold leading-none text-white"
                          title={
                            isZh
                              ? `${unreadAgentCount} 个智能体有未读消息`
                              : `${unreadAgentCount} agents have unread messages`
                          }
                        >
                          {unreadAgentCount > 99 ? "99+" : unreadAgentCount}
                        </span>
                      ) : null}
                      <span className="font-mono text-[11px] text-foreground-muted">
                        {agents.length}
                      </span>
                    </span>
                  ) : undefined
                }
              >
                <span>{t(labelKey)}</span>
              </NavRow>
            );
          })}
        </nav>

        {activeNav === "bots" ? (
          <div
            className="-ml-3 -mr-2.5 flex min-h-0 flex-1 flex-col gap-0.5 overflow-x-hidden overflow-y-auto border-t border-border-outline pt-2 pr-2.5 pl-3"
            role="list"
            aria-label={isZh ? "智能体" : "Agents"}
            data-testid="precision-agents-list"
            data-agents-list-mode={agentsListMode}
            onPointerMove={releaseHoverHold}
            onMouseLeave={cancelHoverSwitch}
          >
            {/* 2-segment toggle: Feishu Unified Message Stream vs Classic Team Tree */}
            <div
              className="mb-1.5 grid shrink-0 grid-cols-2 gap-0.5 rounded-lg border border-border-outline bg-background-secondary/70 p-0.5"
              role="group"
              aria-label={isZh ? "视图模式" : "List mode"}
            >
              <UnstyledAction
                onClick={() => handleChangeAgentsListMode("inbox")}
                aria-pressed={agentsListMode === "inbox"}
                data-testid="precision-sidebar-mode-inbox"
                className={cn(
                  "flex h-6 items-center justify-center rounded-md text-[11.5px] font-medium transition-colors",
                  agentsListMode === "inbox"
                    ? "bg-card text-foreground shadow-xs"
                    : "text-foreground-muted hover:text-foreground",
                )}
              >
                {isZh ? "消息流" : "Inbox"}
              </UnstyledAction>
              <UnstyledAction
                onClick={() => handleChangeAgentsListMode("tree")}
                aria-pressed={agentsListMode === "tree"}
                data-testid="precision-sidebar-mode-tree"
                className={cn(
                  "flex h-6 items-center justify-center rounded-md text-[11.5px] font-medium transition-colors",
                  agentsListMode === "tree"
                    ? "bg-card text-foreground shadow-xs"
                    : "text-foreground-muted hover:text-foreground",
                )}
              >
                {isZh ? "团队树" : "Team"}
              </UnstyledAction>
            </div>

            {agentsListMode === "inbox" ? (
              <div className="flex min-h-0 flex-1 flex-col">
                <PrecisionSidebarInbox
                  threads={regularThreads}
                  agents={agents}
                  botGroups={botGroups}
                  pinnedThreadIds={effectivePinnedThreadIds}
                  onTogglePinThread={effectiveTogglePinThread}
                  threadLiveActivityById={threadLiveActivityById}
                  activeThreadId={activeThread?.id ?? null}
                  activeBotGroupId={selectedBotGroupId}
                  selectedAgentId={selectedAgentId}
                  onSelectThread={onSelectThread}
                  onSelectAgent={onSelectAgent}
                  onSelectAgentThread={onSelectAgentThread}
                  onSelectBotGroup={onSelectBotGroup}
                  onStartAgentThread={onStartAgentThread}
                  onOpenAgentProfile={onOpenAgentProfile}
                  onForkThreadToBot={onForkThreadToBot}
                  onRenameThread={onRenameThread}
                  onHandoffThread={onHandoffThread}
                  onAdoptThread={onAdoptThread}
                  onDeleteThread={onDeleteThread}
                  onHoverRow={(row, buttons) => {
                    if (row.kind === "group" && row.group && onSelectBotGroup) {
                      const targetGroup = row.group;
                      scheduleHoverSwitch(() => onSelectBotGroup(targetGroup), buttons);
                    } else if (row.agent && row.thread) {
                      const targetAgent = row.agent;
                      const targetThread = row.thread;
                      scheduleHoverSwitch(() => {
                        if (onSelectAgentThread) {
                          onSelectAgentThread(targetAgent, targetThread);
                        } else if (targetThread.id === targetAgent.terminalId) {
                          onSelectAgent(targetAgent);
                        } else {
                          onSelectThread(targetThread);
                        }
                      }, buttons);
                    } else if (row.thread) {
                      const targetThread = row.thread;
                      scheduleHoverSwitch(() => onSelectThread(targetThread), buttons);
                    } else if (row.agent) {
                      const targetAgent = row.agent;
                      scheduleHoverSwitch(() => onSelectAgent(targetAgent), buttons);
                    }
                  }}
                  onHoverLeave={cancelHoverSwitch}
                  nowMs={nowMs}
                />
                {onOpenPixelOffice || onNewBotGroup ? (
                  <div className="mt-1.5 flex shrink-0 items-center gap-1 border-t border-border-outline/70 pt-1.5">
                    {onOpenPixelOffice ? (
                      <Button
                        variant="ghost"
                        size="xs"
                        className={cn(
                          "h-7 flex-1 justify-center gap-1 text-[11.5px] text-foreground-muted hover:text-foreground",
                          isPixelOfficeOpen && "bg-accent text-foreground",
                        )}
                        data-testid="precision-pixel-office-nav"
                        onClick={onOpenPixelOffice}
                      >
                        <Settings2 size={12.5} strokeWidth={1.85} className="shrink-0" />
                        <span className="truncate">
                          {isZh ? "管理智能体" : "Manage"}
                        </span>
                      </Button>
                    ) : null}
                    {onNewBotGroup ? (
                      <Button
                        variant="ghost"
                        size="xs"
                        className="h-7 shrink-0 justify-center gap-1 px-2 text-[11.5px] text-foreground-muted hover:text-foreground"
                        data-testid="precision-bot-groups-new"
                        onClick={onNewBotGroup}
                      >
                        <Plus size={12} strokeWidth={2} className="shrink-0" />
                        <span>{isZh ? "建群" : "Group"}</span>
                      </Button>
                    ) : null}
                  </div>
                ) : null}
              </div>
            ) : (
              <>
            {onOpenPixelOffice ? (
              <NavRow
                role="listitem"
                active={isPixelOfficeOpen}
                className="mb-1 h-[34px] gap-2 text-xs font-medium"
                data-testid="precision-pixel-office-nav"
                onClick={onOpenPixelOffice}
                leading={
                  <Settings2
                    size={14}
                    strokeWidth={1.85}
                    className="shrink-0 text-foreground-muted"
                  />
                }
              >
                <span>{isZh ? "管理智能体" : "Manage Agents"}</span>
              </NavRow>
            ) : null}

            {(() => {
              const safeBotGroups: readonly BotGroupSummary[] = Array.isArray(
                botGroups,
              )
                ? botGroups
                : [];
              if (!onNewBotGroup && safeBotGroups.length === 0) return null;
              return (
              <div
                className="mb-2 flex flex-col gap-0.5 border-b border-border-outline/70 pb-2"
                data-testid="precision-bot-groups-section"
              >
                <div className="flex items-center justify-between gap-1 px-2.5 pb-0.5">
                  <span className="inline-flex min-w-0 items-center gap-1.5 font-sans text-xs font-medium text-foreground-muted">
                    <span className="truncate">
                      {isZh
                        ? `群聊 (${safeBotGroups.length})`
                        : `Groups (${safeBotGroups.length})`}
                    </span>
                  </span>
                  {onNewBotGroup ? (
                    <IconButton
                      variant="ghost"
                      size="icon-xs"
                      onClick={onNewBotGroup}
                      aria-label={isZh ? "新建群聊" : "New Group"}
                      title={isZh ? "新建群聊" : "New Group"}
                      data-testid="precision-bot-groups-new"
                      className="h-5 w-5 rounded-[5px] text-foreground-muted hover:text-foreground"
                    >
                      <Plus size={12} strokeWidth={2} />
                    </IconButton>
                  ) : null}
                </div>
                {safeBotGroups.length === 0 ? (
                  onNewBotGroup ? (
                    <NavRow
                      role="listitem"
                      density="compact"
                      className="text-xs text-foreground-muted"
                      data-testid="precision-bot-groups-create-empty"
                      onClick={onNewBotGroup}
                      leading={
                        <Users
                          size={13}
                          strokeWidth={1.85}
                          className="shrink-0 text-foreground-muted"
                        />
                      }
                    >
                      <span>{isZh ? "+ 新建群聊" : "+ New Group"}</span>
                    </NavRow>
                  ) : null
                ) : (
                  safeBotGroups.map((group) => {
                    const isGroupActive = selectedBotGroupId === group.id;
                    const members = Array.isArray(group.members) ? group.members : [];
                    const isStopped =
                      group.stopped_through_seq > 0 &&
                      group.stopped_through_seq >= group.latest_seq &&
                      group.latest_seq > 0;
                    const lastPreview = group.last_message
                      ? `${group.last_message.author_name}: ${group.last_message.text}`
                      : members.map((m) => `@${m.bot_handle}`).join(" · ");
                    return (
                      <NavRow
                        key={group.id}
                        role="listitem"
                        active={isGroupActive}
                        className="h-auto py-1.5 text-[13px]"
                        data-active={isGroupActive ? "true" : "false"}
                        data-testid={`precision-bot-group-room-${group.id}`}
                        onClick={() => onSelectBotGroup?.(group)}
                        leading={
                          <span
                            className={cn(
                              "inline-flex size-6 shrink-0 items-center justify-center rounded-md border",
                              isGroupActive
                                ? "border-brand/30 bg-brand/10 text-brand"
                                : "border-border-outline bg-surface text-foreground-muted",
                            )}
                          >
                            <Users size={12.5} strokeWidth={1.9} />
                          </span>
                        }
                        trailing={
                          isStopped ? (
                            <Badge variant="danger" size="sm">
                              {isZh ? "停" : "Stop"}
                            </Badge>
                          ) : (
                            <span className="shrink-0 font-mono text-[10.5px] text-foreground-muted">
                              {members.length}
                            </span>
                          )
                        }
                      >
                        <span className="flex min-w-0 flex-1 flex-col">
                          <span className="truncate font-medium text-foreground">
                            {group.name}
                          </span>
                          {lastPreview ? (
                            <span className="truncate text-[11px] text-foreground-muted">
                              {lastPreview}
                            </span>
                          ) : null}
                        </span>
                      </NavRow>
                    );
                  })
                )}
              </div>
              );
            })()}

            <div className="flex items-center justify-between gap-1 px-2.5 pb-1">
              <span className="inline-flex min-w-0 items-center gap-1.5 font-sans text-xs font-medium text-foreground-muted">
                <span className="truncate">
                  {hubLoading && agents.length === 0
                    ? isZh
                      ? "智能体"
                      : "Agents"
                    : isZh
                      ? `智能体 (${agents.length})`
                      : `Agents (${agents.length})`}
                </span>
                {hubLoading && agents.length === 0 ? (
                  <Loader2
                    size={11}
                    className="animate-spin text-foreground-muted"
                    aria-hidden="true"
                  />
                ) : null}
                {canToggleFocusFilter ? (
                  <UnstyledAction
                    onClick={() => setAgentsUnreadOnly((prev) => !prev)}
                    aria-pressed={effectiveUnreadOnly}
                    data-testid="precision-agents-unread-filter"
                    title={
                      effectiveUnreadOnly
                        ? isZh
                          ? "显示全部智能体"
                          : "Show all Agents"
                        : effectivePinnedThreadIds.length > 0 &&
                            unreadAgentCount > 0
                          ? isZh
                            ? `聚焦置顶主线与 ${unreadAgentCount} 个未读智能体`
                            : `Focus pinned main lines & ${unreadAgentCount} unread Agents`
                          : unreadAgentCount === 0 && pinnedAgentCount > 0
                            ? isZh
                              ? `仅看 ${pinnedAgentCount} 个置顶主线智能体`
                              : `Filter to ${pinnedAgentCount} pinned Agents`
                            : isZh
                              ? `仅看 ${unreadAgentCount} 个有未读消息的智能体`
                              : `Filter to ${unreadAgentCount} unread Agents`
                    }
                    className={cn(
                      "inline-flex h-[18px] shrink-0 items-center gap-1 rounded-full px-1.5 font-mono text-[10px] font-semibold transition-colors",
                      effectiveUnreadOnly
                        ? "bg-brand text-white"
                        : "bg-brand/15 text-brand hover:bg-brand/25",
                    )}
                  >
                    <span>
                      {effectivePinnedThreadIds.length > 0 &&
                      unreadAgentCount > 0
                        ? isZh
                          ? `聚焦 ${unreadAgentCount}`
                          : `Focus ${unreadAgentCount}`
                        : unreadAgentCount === 0 && pinnedAgentCount > 0
                          ? isZh
                            ? `置顶 ${pinnedAgentCount}`
                            : `Pinned ${pinnedAgentCount}`
                          : isZh
                            ? `未读 ${unreadAgentCount}`
                            : `${unreadAgentCount} unread`}
                    </span>
                  </UnstyledAction>
                ) : null}
              </span>
              <span className="inline-flex shrink-0 items-center gap-0.5">
                {unreadAgentCount > 0 && onMarkAllAgentsRead ? (
                  <IconButton
                    variant="ghost"
                    size="icon-xs"
                    onClick={() => {
                      setAgentsUnreadOnly(false);
                      onMarkAllAgentsRead(unreadAgentsInScope.map((a) => a.id));
                    }}
                    aria-label={isZh ? "全部标为已读" : "Mark all as read"}
                    title={isZh ? "全部标为已读" : "Mark all as read"}
                    data-testid="precision-agents-mark-all-read"
                    className="h-5 w-5 rounded-[5px] text-foreground-muted hover:text-foreground"
                  >
                    <CheckCheck size={12} strokeWidth={2} />
                  </IconButton>
                ) : null}
                {onNewAgent ? (
                  <IconButton
                    variant="ghost"
                    size="icon-xs"
                    onClick={onNewAgent}
                    aria-label={isZh ? "新建智能体" : "New Agent"}
                    title={isZh ? "新建智能体" : "New Agent"}
                    className="h-5 w-5 rounded-[5px] text-foreground-muted hover:text-foreground"
                  >
                    <Plus size={12} strokeWidth={2} />
                  </IconButton>
                ) : null}
              </span>
            </div>

            {showAgentQuickFilter ? (
              <div className="relative px-1.5 pb-1.5">
                <Search
                  size={12}
                  className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-foreground-muted"
                  aria-hidden="true"
                />
                <Input
                  size="sm"
                  value={agentQuery}
                  onChange={(e) => setAgentQuery(e.target.value)}
                  placeholder={
                    isZh ? "筛选名字 / @handle / 角色…" : "Filter name / @handle…"
                  }
                  aria-label={isZh ? "快速筛选智能体" : "Quick filter Agents"}
                  data-testid="precision-agents-quick-filter"
                  className="pl-6 pr-6 text-xs"
                />
                {agentQuery ? (
                  <IconButton
                    variant="ghost"
                    size="icon-xs"
                    onClick={() => setAgentQuery("")}
                    aria-label={isZh ? "清空筛选" : "Clear filter"}
                    className="absolute top-1/2 right-2.5 h-5 w-5 -translate-y-1/2 text-foreground-muted hover:text-foreground"
                  >
                    <X size={11} />
                  </IconButton>
                ) : null}
              </div>
            ) : null}

            {agents.length === 0 ? (
              hubLoading ? (
                <div
                  className="flex flex-col gap-1.5 px-2.5 py-2"
                  data-testid="precision-sidebar-agents-loading"
                >
                  {[0, 1, 2].map((idx) => (
                    <div
                      key={idx}
                      className="flex h-10 items-center gap-2.5 rounded-lg px-1.5"
                    >
                      <span className="h-7 w-7 shrink-0 animate-pulse rounded-full bg-surface-hover" />
                      <span className="flex min-w-0 flex-1 flex-col gap-1.5">
                        <span className="h-2.5 w-24 animate-pulse rounded bg-surface-hover" />
                        <span className="h-2 w-16 animate-pulse rounded bg-surface-hover/70" />
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="px-2.5 py-4 text-xs leading-relaxed text-foreground-muted">
                  {isZh
                    ? "还没有智能体。点击上方「新建智能体」，或在临时对话上右键选择「升格为智能体」。"
                    : "No Agents yet. Click New above, or right-click a chat to promote it."}
                </div>
              )
            ) : filteredSidebarAgents.length === 0 ? (
              <div className="px-2.5 py-4 text-xs leading-relaxed text-foreground-muted">
                {isZh ? "没有匹配的智能体。" : "No matching Agents."}
              </div>
            ) : !isGroupedBotList ? (
              filteredSidebarAgents.map(renderSidebarAgentRow)
            ) : (
              sidebarBotGroups.map((group) => {
                const isCollapsed =
                  !agentQuery.trim() &&
                  !effectiveUnreadOnly &&
                  Boolean(collapsedBotGroupsForSpace[group.id]);
                const namedIdx = group.isUngrouped
                  ? -1
                  : namedBotGroups.indexOf(group.id);
                const canMoveUp = namedIdx > 0;
                const canMoveDown =
                  namedIdx >= 0 && namedIdx < namedBotGroups.length - 1;
                return (
                  <div
                    key={group.id}
                    className="mb-1 flex flex-col gap-0.5"
                    data-testid={`precision-bot-group-${group.id}`}
                  >
                    <div className="group/botgrp flex items-center gap-0.5 rounded-md px-1.5 py-1 hover:bg-surface-hover/50">
                      <UnstyledAction
                        onClick={() => toggleBotGroupCollapsed(group.id)}
                        aria-expanded={!isCollapsed}
                        data-testid={`precision-bot-group-toggle-${group.id}`}
                        className="flex min-w-0 flex-1 items-center gap-1.5 text-left font-sans text-xs font-medium text-foreground-secondary hover:text-foreground"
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
                        <span className="min-w-0 flex-1 truncate">
                          {group.label}
                        </span>
                        {isCollapsed && group.overdueCount > 0 ? (
                          <span
                            data-testid={`precision-bot-group-overdue-${group.id}`}
                            className="inline-flex h-[16px] shrink-0 items-center justify-center rounded-full border border-rose-500/25 bg-rose-500/12 px-1 font-sans text-[9.5px] font-medium leading-none text-rose-600 dark:text-rose-400"
                            title={
                              isZh
                                ? `${group.overdueCount} 个已逾期${group.soonCount > 0 ? ` · ${group.soonCount} 个 3 天内到期` : ""}`
                                : `${group.overdueCount} overdue${group.soonCount > 0 ? ` · ${group.soonCount} due within 3d` : ""}`
                            }
                          >
                            {isZh
                              ? `逾期 ${group.overdueCount}`
                              : `${group.overdueCount} late`}
                          </span>
                        ) : isCollapsed && group.soonCount > 0 ? (
                          <span
                            data-testid={`precision-bot-group-soon-${group.id}`}
                            className="inline-flex h-[16px] shrink-0 items-center justify-center rounded-full border border-amber-500/25 bg-amber-500/14 px-1 font-sans text-[9.5px] font-medium leading-none text-amber-700 dark:text-amber-300"
                            title={
                              isZh
                                ? `${group.soonCount} 个智能体 3 天内到期`
                                : `${group.soonCount} due within 3d`
                            }
                          >
                            {isZh
                              ? `临期 ${group.soonCount}`
                              : `${group.soonCount} soon`}
                          </span>
                        ) : null}
                        {isCollapsed &&
                        (group.waitingCount > 0 ||
                          group.waitingAgentCount > 0) ? (
                          <span
                            data-testid={`precision-bot-group-waiting-${group.id}`}
                            className="inline-flex h-[16px] min-w-[16px] shrink-0 items-center justify-center gap-0.5 rounded-full bg-amber-500/15 px-1 font-mono text-[10px] font-semibold text-amber-600 dark:text-amber-400"
                            title={
                              isZh
                                ? `${group.waitingCount > 0 ? group.waitingCount : group.waitingAgentCount} 项待决策`
                                : `${group.waitingCount > 0 ? group.waitingCount : group.waitingAgentCount} waiting`
                            }
                          >
                            <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
                            <span>
                              {group.waitingCount > 0
                                ? group.waitingCount
                                : group.waitingAgentCount}
                            </span>
                          </span>
                        ) : null}
                        {isCollapsed && group.unreadCount > 0 ? (
                          <span
                            data-testid={`precision-bot-group-unread-${group.id}`}
                            className="inline-flex h-[16px] min-w-[16px] shrink-0 items-center justify-center rounded-full bg-red-500 px-1 font-mono text-[10px] font-semibold leading-none text-white"
                            title={
                              isZh
                                ? `${group.unreadCount} 个智能体有未读消息`
                                : `${group.unreadCount} unread Agents`
                            }
                          >
                            {group.unreadCount > 99 ? "99+" : group.unreadCount}
                          </span>
                        ) : null}
                        <span className="shrink-0 font-mono text-[10.5px] text-foreground-muted">
                          ({group.totalCount})
                        </span>
                      </UnstyledAction>
                      {!group.isUngrouped && namedBotGroups.length > 1 ? (
                        <span className="hidden shrink-0 items-center group-hover/botgrp:inline-flex focus-within:inline-flex">
                          <IconButton
                            variant="ghost"
                            size="icon-xs"
                            disabled={!canMoveUp}
                            onClick={(e) => {
                              e.stopPropagation();
                              handleReorderBotGroup(group.id, "up");
                            }}
                            aria-label={isZh ? "上移分组" : "Move group up"}
                            title={isZh ? "上移分组" : "Move group up"}
                            className="h-4 w-4 rounded text-foreground-muted hover:text-foreground"
                          >
                            <ArrowUp size={10} strokeWidth={2} />
                          </IconButton>
                          <IconButton
                            variant="ghost"
                            size="icon-xs"
                            disabled={!canMoveDown}
                            onClick={(e) => {
                              e.stopPropagation();
                              handleReorderBotGroup(group.id, "down");
                            }}
                            aria-label={isZh ? "下移分组" : "Move group down"}
                            title={isZh ? "下移分组" : "Move group down"}
                            className="h-4 w-4 rounded text-foreground-muted hover:text-foreground"
                          >
                            <ArrowDown size={10} strokeWidth={2} />
                          </IconButton>
                        </span>
                      ) : null}
                    </div>
                    {!isCollapsed ? (
                      <div className="flex flex-col gap-0.5">
                        {group.agents.map(renderSidebarAgentRow)}
                      </div>
                    ) : null}
                  </div>
                );
              })
            )}
            {botsArchivedMeta.count > 0 ? (
              <Button
                variant="outline"
                size="xs"
                className="mx-2 mt-1.5 h-7 justify-center gap-1.5 text-[11.5px] text-foreground-muted"
                data-testid="precision-bots-folded-done-toggle"
                onClick={() => {
                  const next = !foldedDoneThreadsShown;
                  setFoldedDoneThreadsShown(next);
                  if (next) {
                    setExpandedAgentIds((prev) => {
                      const updated = { ...prev };
                      for (const aid of botsArchivedMeta.agentIdsWithArchived) {
                        updated[aid] = true;
                      }
                      return updated;
                    });
                  }
                }}
              >
                <Archive size={12} className="shrink-0" />
                <span>
                  {formatAgentArchivedToggle(
                    botsArchivedMeta.count,
                    foldedDoneThreadsShown,
                    isZh,
                  )}
                </span>
              </Button>
            ) : null}
              </>
            )}
          </div>
        ) : activeNav === "tasks" && renderTasksSidebar ? (
          <div
            className="-ml-3 -mr-2.5 flex min-h-0 flex-1 flex-col gap-0.5 overflow-x-hidden overflow-y-auto border-t border-border-outline pt-2.5 pr-2.5 pl-3"
            aria-label={isZh ? "任务清单" : "Task lists"}
            data-testid="precision-tasks-sidebar"
          >
            {renderTasksSidebar()}
          </div>
        ) : activeNav === "chat" ? (
          <div
            className="-ml-3 -mr-2.5 flex min-h-0 flex-1 flex-col gap-0.5 overflow-x-hidden overflow-y-auto border-t border-border-outline pt-2 pr-2.5 pl-3"
            role="list"
            aria-label="Active threads"
            data-testid="precision-threads-list"
            data-thread-view={threadViewMode}
            onPointerMove={releaseHoverHold}
            onMouseLeave={cancelHoverSwitch}
          >
            {/* 2-segment toggle: Feishu Unified Message Stream vs Classic Chat List */}
            <div
              className="mb-1.5 grid shrink-0 grid-cols-2 gap-0.5 rounded-lg border border-border-outline bg-background-secondary/70 p-0.5"
              role="group"
              aria-label={isZh ? "视图模式" : "List mode"}
            >
              <UnstyledAction
                onClick={() => handleChangeAgentsListMode("inbox")}
                aria-pressed={agentsListMode === "inbox"}
                data-testid="precision-sidebar-mode-inbox"
                className={cn(
                  "flex h-6 items-center justify-center rounded-md text-[11.5px] font-medium transition-colors",
                  agentsListMode === "inbox"
                    ? "bg-card text-foreground shadow-xs"
                    : "text-foreground-muted hover:text-foreground",
                )}
              >
                {isZh ? "消息流" : "Inbox"}
              </UnstyledAction>
              <UnstyledAction
                onClick={() => handleChangeAgentsListMode("tree")}
                aria-pressed={agentsListMode === "tree"}
                data-testid="precision-sidebar-mode-tree"
                className={cn(
                  "flex h-6 items-center justify-center rounded-md text-[11.5px] font-medium transition-colors",
                  agentsListMode === "tree"
                    ? "bg-card text-foreground shadow-xs"
                    : "text-foreground-muted hover:text-foreground",
                )}
              >
                {isZh ? "经典列表" : "Classic"}
              </UnstyledAction>
            </div>

            {agentsListMode === "inbox" ? (
              <div className="flex min-h-0 flex-1 flex-col">
                <PrecisionSidebarInbox
                  threads={regularThreads}
                  agents={agents}
                  botGroups={botGroups}
                  pinnedThreadIds={effectivePinnedThreadIds}
                  onTogglePinThread={effectiveTogglePinThread}
                  threadLiveActivityById={threadLiveActivityById}
                  activeThreadId={activeThread?.id ?? null}
                  activeBotGroupId={selectedBotGroupId}
                  selectedAgentId={selectedAgentId}
                  onSelectThread={onSelectThread}
                  onSelectAgent={onSelectAgent}
                  onSelectAgentThread={onSelectAgentThread}
                  onSelectBotGroup={onSelectBotGroup}
                  onStartAgentThread={onStartAgentThread}
                  onOpenAgentProfile={onOpenAgentProfile}
                  onForkThreadToBot={onForkThreadToBot}
                  onRenameThread={onRenameThread}
                  onHandoffThread={onHandoffThread}
                  onAdoptThread={onAdoptThread}
                  onDeleteThread={onDeleteThread}
                  onHoverRow={(row, buttons) => {
                    if (row.kind === "group" && row.group && onSelectBotGroup) {
                      const targetGroup = row.group;
                      scheduleHoverSwitch(() => onSelectBotGroup(targetGroup), buttons);
                    } else if (row.agent && row.thread) {
                      const targetAgent = row.agent;
                      const targetThread = row.thread;
                      scheduleHoverSwitch(() => {
                        if (onSelectAgentThread) {
                          onSelectAgentThread(targetAgent, targetThread);
                        } else {
                          onSelectThread(targetThread);
                        }
                      }, buttons);
                    } else if (row.thread) {
                      const targetThread = row.thread;
                      scheduleHoverSwitch(() => onSelectThread(targetThread), buttons);
                    } else if (row.agent && onSelectAgent) {
                      const targetAgent = row.agent;
                      scheduleHoverSwitch(() => onSelectAgent(targetAgent), buttons);
                    }
                  }}
                />
                {onNewBotGroup ? (
                  <div className="mt-1.5 flex shrink-0 items-center gap-1 border-t border-border-outline/70 pt-1.5">
                    <Button
                      variant="ghost"
                      size="xs"
                      data-testid="precision-sidebar-inbox-new-group"
                      onClick={onNewBotGroup}
                      className="h-7 flex-1 justify-center gap-1.5 text-[11.5px] text-foreground-muted hover:text-foreground"
                    >
                      <MessageSquarePlus size={12.5} />
                      <span>{isZh ? "建群协同" : "New Group"}</span>
                    </Button>
                  </div>
                ) : null}
              </div>
            ) : (
              <>
            <div className="flex items-center justify-between gap-1 px-2.5 pb-1">
              <span className="font-sans text-xs font-medium text-foreground-muted">
                {isZh
                  ? `对话 (${regularThreads.length})`
                  : `Chats (${regularThreads.length})`}
              </span>
              <div className="inline-flex items-center gap-1">
                {threadViewMode === "recent" ? (
                  <div
                    className="inline-flex items-center rounded-md border border-border-outline bg-background-secondary/70 p-0.5"
                    role="group"
                    aria-label={isZh ? "对话排序方式" : "Chat sort order"}
                  >
                    <IconButton
                      variant="ghost"
                      size="icon-xs"
                      active={threadSortMode === "recent"}
                      data-testid="precision-threads-sort-toggle"
                      aria-label={
                        threadSortMode === "recent"
                          ? isZh
                            ? "当前：按最近交互排序（点击切换为按编号倒序）"
                            : "Sorted by recent activity (click to sort by issue ID)"
                          : isZh
                            ? "当前：按编号倒序（点击切换为按最近交互排序）"
                            : "Sorted by issue ID (click to sort by recent activity)"
                      }
                      title={
                        threadSortMode === "recent"
                          ? isZh
                            ? "按最近交互排序 · 点击切换按编号"
                            : "Sort: Recent activity · Click for Issue ID"
                          : isZh
                            ? "按编号倒序 · 点击切换按最近交互"
                            : "Sort: Issue ID · Click for Recent activity"
                      }
                      onClick={handleToggleThreadSortMode}
                      className="h-5 w-5 rounded-[5px] bg-surface text-foreground shadow-xs"
                    >
                      {threadSortMode === "recent" ? (
                        <Clock size={12} strokeWidth={2} />
                      ) : (
                        <Hash size={12} strokeWidth={2} />
                      )}
                    </IconButton>
                  </div>
                ) : null}
                <div
                  className="inline-flex items-center rounded-md border border-border-outline bg-background-secondary/70 p-0.5"
                  role="group"
                  aria-label={isZh ? "对话分组方式" : "Chat grouping"}
                >
                <IconButton
                  variant="ghost"
                  size="icon-xs"
                  active={threadViewMode === "recent"}
                  data-testid="precision-threads-view-recent"
                  aria-pressed={threadViewMode === "recent"}
                  aria-label={isZh ? "按最近平铺" : "Recent list"}
                  title={isZh ? "按最近平铺" : "Recent list"}
                  onClick={() => handleChangeThreadViewMode("recent")}
                  className={cn(
                    "h-5 w-5 rounded-[5px]",
                    threadViewMode === "recent"
                      ? "bg-surface text-foreground shadow-xs"
                      : "text-foreground-muted hover:text-foreground",
                  )}
                >
                  <List size={12} strokeWidth={2} />
                </IconButton>
                <IconButton
                  variant="ghost"
                  size="icon-xs"
                  active={threadViewMode === "project"}
                  data-testid="precision-threads-view-project"
                  aria-pressed={threadViewMode === "project"}
                  aria-label={isZh ? "按项目与工作区分组" : "Group by project & worktree"}
                  title={isZh ? "按项目与工作区分组" : "Group by project & worktree"}
                  onClick={() => handleChangeThreadViewMode("project")}
                  className={cn(
                    "h-5 w-5 rounded-[5px]",
                    threadViewMode === "project"
                      ? "bg-surface text-foreground shadow-xs"
                      : "text-foreground-muted hover:text-foreground",
                  )}
                >
                  <FolderTree size={12} strokeWidth={2} />
                </IconButton>
              </div>
              </div>
            </div>

            {agents.length > 0 && agentByTerminalId ? (
              <div className="flex items-center gap-1 px-2 pb-1.5">
                {(
                  [
                    { id: "all", label: isZh ? "全部" : "All" },
                    { id: "agent", label: isZh ? "智能体" : "Agents" },
                    { id: "adhoc", label: isZh ? "临时" : "Ad-hoc" },
                  ] as const
                ).map((tab) => (
                  <ActionChip
                    key={tab.id}
                    active={threadScopeFilter === tab.id}
                    onClick={() => setThreadScopeFilter(tab.id)}
                    className="h-5 px-2 text-[11px]"
                  >
                    {tab.label}
                  </ActionChip>
                ))}
              </div>
            ) : null}

            {threadViewMode === "project"
              ? groupThreadsByProject(scopedThreads).map((group) => {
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
                        <UnstyledAction
                          onClick={() => toggleProjectCollapsed(group.key)}
                          className="flex min-w-0 flex-1 items-center gap-1.5 text-left font-sans text-xs font-medium text-foreground-secondary hover:text-foreground"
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
                        </UnstyledAction>
                        {onNewChatInCwd ? (
                          <IconButton
                            variant="ghost"
                            size="icon-xs"
                            onClick={(e) => {
                              e.stopPropagation();
                              onNewChatInCwd(group.cwd);
                              onSelectNav("chat");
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
                            className="h-5 w-5 shrink-0 rounded text-foreground-muted opacity-0 transition-opacity hover:bg-surface hover:text-foreground group-hover/proj:opacity-100 focus-visible:opacity-100"
                          >
                            <Plus size={12} strokeWidth={2} />
                          </IconButton>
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
                                    <IconButton
                                      variant="ghost"
                                      size="icon-xs"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        onNewChatInCwd(wt.cwd);
                                        onSelectNav("chat");
                                      }}
                                      aria-label={
                                        isZh
                                          ? `在 ${wt.name ?? "主工作区"} 新建对话`
                                          : `New chat in ${wt.name ?? "main"}`
                                      }
                                      title={
                                        isZh
                                          ? `在 ${wt.name ?? "主工作区"} 新建对话`
                                          : `New chat in ${wt.name ?? "main"}`
                                      }
                                      className="h-4 w-4 shrink-0 rounded text-foreground-muted opacity-0 transition-opacity hover:bg-surface hover:text-foreground group-hover/wt:opacity-100 focus-visible:opacity-100"
                                    >
                                      <Plus size={11} strokeWidth={2} />
                                    </IconButton>
                                  ) : null}
                                </div>
                              ) : null}

                              {renderThreadEntries(
                                flatThreadList(wt.threads, threadOrigins, hiddenThreadIds),
                                "px-2",
                              )}
                            </div>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  );
                })
              : renderThreadEntries(flatThreadEntries)}
            {foldedDoneThreadIds.size > 0 ? (
              <Button
                variant="outline"
                size="xs"
                className="mx-2 mt-1.5 h-7 justify-center text-[12px] text-foreground-muted"
                data-testid="precision-folded-done-toggle"
                onClick={() => setFoldedDoneThreadsShown(!foldedDoneThreadsShown)}
              >
                {formatFoldedDoneToggle(foldedDoneThreadIds.size, foldedDoneThreadsShown, isZh)}
              </Button>
            ) : null}
              </>
            )}
          </div>
        ) : (
          <div className="min-h-0 flex-1" />
        )}

        {footerNotice}
        <div className="relative flex shrink-0 items-center gap-1 border-t border-border-outline pt-2">
          <ActionChip
            className="box-border h-[30px] min-w-0 flex-1 gap-[7px] px-2.5 text-left font-mono text-[11px]"
            onClick={onRelayClick}
            title={relayLabel}
            data-testid="precision-relay-pill"
          >
            <StatusDot tone={relayDotVariant} size="xs" />
            <span className="min-w-0 truncate">{relayLabel}</span>
          </ActionChip>

          {/* One-click switch back to Feishu 3-column layout */}
          {onSwitchToFeishu ? (
            <IconButton
              variant="ghost"
              size="icon-xs"
              onClick={onSwitchToFeishu}
              className="h-[30px] w-[28px] shrink-0 rounded-[7px] border border-transparent text-foreground-muted hover:bg-surface-hover/60 hover:text-foreground"
              aria-label={isZh ? "切回飞书 3 栏布局" : "Switch to Feishu layout"}
              title={isZh ? "切回飞书 3 栏布局" : "Switch to Feishu layout"}
              data-testid="desktop-shell-mode-toggle"
            >
              <LayoutTemplate size={14} strokeWidth={1.8} />
            </IconButton>
          ) : null}

          {/* One-click OTA check / apply button */}
          <IconButton
            variant="ghost"
            size="icon-xs"
            disabled={otaInProgress}
            onClick={handleSidebarOtaClick}
            className={cn(
              "relative h-[30px] w-[28px] shrink-0 rounded-[7px] border border-transparent",
              otaReadyToApply
                ? "text-brand hover:bg-surface-hover/60"
                : otaHasError
                  ? "text-danger hover:bg-surface-hover/60"
                  : "text-foreground-muted hover:bg-surface-hover/60 hover:text-foreground",
            )}
            aria-label={otaTitle}
            title={otaTitle}
            data-testid="precision-sidebar-ota-check"
          >
            <RefreshCw
              size={14}
              strokeWidth={1.8}
              className={otaInProgress ? "animate-spin" : undefined}
            />
            {otaReadyToApply ? (
              <span
                aria-hidden="true"
                className="absolute right-1 top-1 size-1.5 rounded-full bg-brand"
              />
            ) : null}
          </IconButton>

          {/* Unified Appearance menu (Light/Dark mode + Accent color swatches) */}
          {onToggleTheme || onSelectAccent ? (
            <Menu open={accentMenuOpen} onOpenChange={setAccentMenuOpen}>
              <MenuTrigger
                render={
                  <IconButton
                    variant="ghost"
                    size="icon-xs"
                    active={accentMenuOpen}
                    className={cn(
                      "h-[30px] w-[28px] shrink-0 rounded-lg",
                      accentMenuOpen
                        ? "bg-surface-hover/80 text-foreground"
                        : "text-foreground-muted hover:bg-surface-hover/60 hover:text-foreground",
                    )}
                    aria-label={isZh ? "外观与配色" : "Appearance & accent"}
                    title={isZh ? "外观与配色" : "Appearance & accent"}
                    data-testid="precision-accent-picker-trigger"
                  />
                }
              >
                <Palette size={14} strokeWidth={1.8} />
              </MenuTrigger>
              <MenuPopup
                side="top"
                align="end"
                sideOffset={6}
                aria-label={isZh ? "外观与配色" : "Appearance & accent"}
                data-testid="precision-accent-popover"
                className="w-44"
              >
                {onToggleTheme ? (
                  <>
                    <MenuGroup>
                      <MenuGroupLabel>
                        {isZh ? "外观模式" : "Theme"}
                      </MenuGroupLabel>
                      <MenuItem
                        data-testid="precision-theme-toggle"
                        onClick={() => {
                          onToggleTheme();
                          setAccentMenuOpen(false);
                        }}
                      >
                        {resolvedTheme === "dark" ? (
                          <Sun size={14} strokeWidth={1.8} />
                        ) : (
                          <Moon size={14} strokeWidth={1.8} />
                        )}
                        <span>
                          {resolvedTheme === "dark"
                            ? isZh
                              ? "切换浅色模式"
                              : "Light mode"
                            : isZh
                              ? "切换深色模式"
                              : "Dark mode"}
                        </span>
                      </MenuItem>
                    </MenuGroup>
                    {onSelectAccent ? <MenuSeparator /> : null}
                  </>
                ) : null}
                {onSelectAccent ? (
                  <MenuGroup>
                    <MenuGroupLabel>
                      {isZh ? "主题配色" : "Accent Color"}
                    </MenuGroupLabel>
                    <MenuRadioGroup
                      value={accent}
                      onValueChange={(value) => {
                        onSelectAccent(value as AccentPreset);
                        setAccentMenuOpen(false);
                      }}
                    >
                      {ACCENT_PRESETS.map((presetId) => {
                        const def = ACCENT_DEFINITIONS[presetId];
                        const swatchColor =
                          resolvedTheme === "dark" ? def.dark : def.light;
                        const label = t(
                          `settings.accent.${presetId}` as MessageKey,
                        );
                        return (
                          <MenuRadioItem
                            key={presetId}
                            value={presetId}
                            data-testid={`precision-accent-swatch-${presetId}`}
                          >
                            <span className="inline-flex min-w-0 items-center gap-2">
                              <span
                                aria-hidden="true"
                                className="inline-block size-3 shrink-0 rounded-full ring-1 ring-inset ring-black/15 dark:ring-white/20"
                                style={{
                                  background:
                                    presetId === "monochrome"
                                      ? "linear-gradient(135deg, #111318 50%, #F2F4F8 50%)"
                                      : swatchColor,
                                }}
                              />
                              <span className="truncate">{label}</span>
                            </span>
                          </MenuRadioItem>
                        );
                      })}
                    </MenuRadioGroup>
                  </MenuGroup>
                ) : null}
              </MenuPopup>
            </Menu>
          ) : null}

          <FeedbackEntryButton
            isZh={isZh}
            className="h-[30px] w-[28px] shrink-0 rounded-[7px] border border-transparent text-foreground-muted hover:bg-surface-hover/60 hover:text-foreground"
            onOpened={() => setAccentMenuOpen(false)}
          />

          <IconButton
            variant="ghost"
            size="icon-xs"
            active={activeNav === "settings"}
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
              onSelectNav("settings");
            }}
          >
            <Settings size={14} strokeWidth={1.8} />
            {settingsAttention ? (
              <span
                aria-hidden="true"
                data-testid="precision-nav-settings-dot"
                className="pointer-events-none absolute right-1 top-1 size-1.5 rounded-full bg-brand"
              />
            ) : null}
          </IconButton>
        </div>
      </aside>

      {/* Official Coss UI Right-Click Context Menu (`coss.com/ui/r/menu.json`) */}
      {contextMenu ? (() => {
        const estimatedSize = contextMenuSize ?? {
          width: 210,
          height: contextMenu.kind === "agent" ? 96 : 310,
        };
        const menuPos =
          typeof window !== "undefined"
            ? clampContextMenuPosition(
                { x: contextMenu.x, y: contextMenu.y },
                estimatedSize,
                { width: window.innerWidth, height: window.innerHeight },
              )
            : { left: contextMenu.x, top: contextMenu.y };
        return (
        <FloatingMenuSurface
          ref={contextMenuRef}
          data-testid="precision-thread-context-menu"
          onClick={(e) => e.stopPropagation()}
          onContextMenu={(e) => e.preventDefault()}
          className="fixed z-[1000] max-h-[calc(100vh-16px)] min-w-[180px] overflow-y-auto"
          style={menuPos}
        >
          {contextMenu.kind === "agent" ? (
            <>
              <FloatingMenuItem
                onClick={() => {
                  const target = contextMenu.agent;
                  setContextMenu(null);
                  onOpenAgentProfile(target);
                }}
              >
                <SlidersHorizontal strokeWidth={1.75} />
                <span>{isZh ? "档案与记忆" : "Profile & Memory"}</span>
              </FloatingMenuItem>

              {onSetAgentGroup ? (
                <>
                  <MenuSeparator />
                  <div className="px-2 py-1 text-[11px] font-medium text-foreground-muted">
                    {isZh ? "移动到分组" : "Move to group"}
                  </div>
                  {namedBotGroups.map((groupName) => {
                    const isCurrentGroup =
                      (contextMenu.agent.group?.trim() ?? "") === groupName;
                    return (
                      <FloatingMenuItem
                        key={groupName}
                        data-testid={`precision-context-agent-group-${groupName}`}
                        onClick={() => {
                          const target = contextMenu.agent;
                          setContextMenu(null);
                          if (!isCurrentGroup) {
                            void onSetAgentGroup(target.id, groupName);
                          }
                        }}
                      >
                        <Check
                          size={13}
                          strokeWidth={2}
                          className={cn(
                            "shrink-0",
                            isCurrentGroup ? "opacity-100" : "opacity-0",
                          )}
                        />
                        <span className="truncate">{groupName}</span>
                      </FloatingMenuItem>
                    );
                  })}
                  <FloatingMenuItem
                    data-testid="precision-context-agent-new-group"
                    onClick={() => {
                      const target = contextMenu.agent;
                      setContextMenu(null);
                      setAssignGroupTarget(target);
                      setAssignGroupDraft(target.group?.trim() ?? "");
                    }}
                  >
                    <FolderInput strokeWidth={1.75} />
                    <span>{isZh ? "新建分组…" : "New group…"}</span>
                  </FloatingMenuItem>
                  {contextMenu.agent.group?.trim() ? (
                    <FloatingMenuItem
                      data-testid="precision-context-agent-clear-group"
                      onClick={() => {
                        const target = contextMenu.agent;
                        setContextMenu(null);
                        void onSetAgentGroup(target.id, null);
                      }}
                    >
                      <X strokeWidth={1.75} />
                      <span>{isZh ? "移出分组" : "Remove from group"}</span>
                    </FloatingMenuItem>
                  ) : null}
                </>
              ) : null}

              {onArchiveAgent ? (
                <>
                  <MenuSeparator />
                  <FloatingMenuItem
                    variant="destructive"
                    onClick={() => {
                      const target = contextMenu.agent;
                      setContextMenu(null);
                      setArchiveAgentTarget(target);
                    }}
                  >
                    <Trash2 strokeWidth={1.75} />
                    <span>{isZh ? "移出智能体" : "Archive Agent"}</span>
                  </FloatingMenuItem>
                </>
              ) : null}
            </>
          ) : (
            <>
              <FloatingMenuItem
                data-testid="precision-context-pin-thread"
                onClick={() => {
                  const target = contextMenu.record;
                  setContextMenu(null);
                  useOdkUiStore.getState().togglePinThread(target.id);
                }}
              >
                <Pin strokeWidth={1.75} />
                <span>
                  {useOdkUiStore
                    .getState()
                    .pinnedThreadIds.includes(contextMenu.record.id)
                    ? isZh
                      ? "取消顶部固定"
                      : "Unpin from top"
                    : isZh
                      ? "固定到顶部栏"
                      : "Pin to top bar"}
                </span>
              </FloatingMenuItem>

              {onRenameThread ? (
                <FloatingMenuItem
                  data-testid="precision-context-rename-thread"
                  onClick={() => {
                    const target = contextMenu.record;
                    setContextMenu(null);
                    setRenameTarget(target);
                    setRenameDraft(target.title);
                  }}
                >
                  <Pencil strokeWidth={1.75} />
                  <span>{isZh ? "修改标题" : "Rename"}</span>
                </FloatingMenuItem>
              ) : null}

              {onHandoffThread ? (
                <FloatingMenuItem
                  data-testid="precision-context-handoff-thread"
                  onClick={() => {
                    const target = contextMenu.record;
                    setContextMenu(null);
                    onHandoffThread(target);
                  }}
                >
                  <UserCheck strokeWidth={1.75} />
                  <span>
                    {isZh ? "交给智能体接管…" : "Hand off to Agent…"}
                  </span>
                </FloatingMenuItem>
              ) : null}

              {onAdoptThread ? (
                <FloatingMenuItem
                  data-testid="precision-context-adopt-thread"
                  onClick={() => {
                    const target = contextMenu.record;
                    setContextMenu(null);
                    onAdoptThread(target);
                  }}
                >
                  <UserPlus strokeWidth={1.75} />
                  <span>{isZh ? "升格为智能体" : "Promote to Agent"}</span>
                </FloatingMenuItem>
              ) : null}

              {onBranchThread && canBranch(contextMenu.record) ? (
                <FloatingMenuItem
                  data-testid="precision-context-branch-thread"
                  onClick={() => {
                    const target = contextMenu.record;
                    setContextMenu(null);
                    onBranchThread(target);
                  }}
                >
                  <GitBranch strokeWidth={1.75} />
                  <span>{isZh ? "开支线对话" : "Open side chat"}</span>
                </FloatingMenuItem>
              ) : null}

              {onUnnestThread && threadForks?.has(contextMenu.record.id) && !threadForks.get(contextMenu.record.id)?.fromRun ? (
                <FloatingMenuItem
                  data-testid="precision-context-unnest-thread"
                  onClick={() => {
                    const target = contextMenu.record;
                    setContextMenu(null);
                    onUnnestThread(target);
                  }}
                >
                  <CornerLeftUp strokeWidth={1.75} />
                  <span>{isZh ? "转为主对话" : "Move to main list"}</span>
                </FloatingMenuItem>
              ) : null}

              <FloatingMenuItem
                onClick={() => {
                  const refText = formatThreadRef(contextMenu.record);
                  void navigator.clipboard?.writeText(refText).catch(() => {});
                  setContextMenu(null);
                }}
              >
                <Copy strokeWidth={1.75} />
                <span>
                  {isZh
                    ? `复制编号 (${formatThreadRef(contextMenu.record)})`
                    : `Copy ref (${formatThreadRef(contextMenu.record)})`}
                </span>
              </FloatingMenuItem>

              <MenuSeparator />

              <FloatingMenuItem
                variant="destructive"
                data-testid="precision-context-delete-thread"
                onClick={() => {
                  const target = contextMenu.record;
                  setContextMenu(null);
                  setDeleteTarget(target);
                }}
              >
                <Trash2 strokeWidth={1.75} />
                <span>{isZh ? "删除对话" : "Delete conversation"}</span>
              </FloatingMenuItem>
            </>
          )}
        </FloatingMenuSurface>
        );
      })() : null}

      <Dialog
        open={Boolean(assignGroupTarget)}
        onOpenChange={(open) => {
          if (!open) setAssignGroupTarget(null);
        }}
        className="max-w-[400px]"
      >
        <form
          className="flex min-h-0 flex-1 flex-col"
          onSubmit={(e) => {
            e.preventDefault();
            if (!assignGroupTarget || !onSetAgentGroup) return;
            const next = assignGroupDraft.trim();
            void onSetAgentGroup(assignGroupTarget.id, next ? next : null);
            setAssignGroupTarget(null);
          }}
        >
          <DialogHeader>
            <DialogTitle>
              {isZh
                ? `设置分组 · ${assignGroupTarget?.name ?? ""}`
                : `Set group · ${assignGroupTarget?.name ?? ""}`}
            </DialogTitle>
          </DialogHeader>
          <DialogBody className="flex flex-col gap-3">
            <Input
              value={assignGroupDraft}
              onChange={(e) => setAssignGroupDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && isImeComposingEvent(e)) {
                  e.preventDefault();
                }
              }}
              placeholder={
                isZh
                  ? "输入分组名，例如：核心中台（留空则移出分组）"
                  : "Enter group name (blank removes group)"
              }
              autoFocus
              data-testid="precision-assign-group-input"
            />
            {namedBotGroups.length > 0 ? (
              <div className="flex flex-wrap items-center gap-1">
                {namedBotGroups.map((g) => (
                  <Button
                    key={g}
                    type="button"
                    size="xs"
                    variant={assignGroupDraft.trim() === g ? "default" : "outline"}
                    onClick={() => setAssignGroupDraft(g)}
                    className="h-6 px-2 text-[11px]"
                  >
                    {g}
                  </Button>
                ))}
              </div>
            ) : null}
          </DialogBody>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setAssignGroupTarget(null)}
            >
              {isZh ? "取消" : "Cancel"}
            </Button>
            <Button type="submit" variant="default" size="sm">
              {isZh ? "保存" : "Save"}
            </Button>
          </DialogFooter>
        </form>
      </Dialog>

      <Dialog
        open={Boolean(renameTarget)}
        onOpenChange={(open) => {
          if (!open) setRenameTarget(null);
        }}
        className="max-w-[400px]"
      >
        <form
          className="flex min-h-0 flex-1 flex-col"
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
              onKeyDown={(e) => {
                if (e.key === "Enter" && isImeComposingEvent(e)) {
                  e.preventDefault();
                }
              }}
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

      <Dialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
        className="max-w-[400px]"
        data-testid="precision-delete-thread-dialog"
      >
        <DialogHeader>
          <DialogTitle>
            {isZh ? "删除会话" : "Delete conversation"}
          </DialogTitle>
          <DialogDescription>
            {isZh
              ? `确定要删除「${cleanConversationTitle(deleteTarget?.title ?? "") || deleteTarget?.ref || ""}」吗？删除后将结束并移除此会话，无法撤销。`
              : `Delete "${cleanConversationTitle(deleteTarget?.title ?? "") || deleteTarget?.ref || ""}"? This ends and removes the conversation and cannot be undone.`}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setDeleteTarget(null)}
          >
            {isZh ? "取消" : "Cancel"}
          </Button>
          <Button
            type="button"
            variant="destructive"
            size="sm"
            autoFocus
            data-testid="precision-delete-thread-confirm"
            onClick={() => {
              if (!deleteTarget) return;
              const target = deleteTarget;
              setDeleteTarget(null);
              onDeleteThread(target);
            }}
          >
            {isZh ? "确认删除" : "Delete"}
          </Button>
        </DialogFooter>
      </Dialog>

      <Dialog
        open={renameOrgOpen}
        onOpenChange={(open) => {
          if (!open) setRenameOrgOpen(false);
        }}
        className="max-w-[420px]"
      >
        <form
          className="flex min-h-0 flex-1 flex-col"
          onSubmit={(e) => {
            e.preventDefault();
            const next = orgNameDraft.trim();
            if (next && onRenameOrg) {
              onRenameOrg(next);
            }
            setRenameOrgOpen(false);
          }}
        >
          <DialogHeader>
            <DialogTitle>
              {isZh ? "编辑组织（Org）" : "Edit Organization"}
            </DialogTitle>
          </DialogHeader>
          <DialogBody className="flex flex-col gap-4">
            {onUploadOrgLogo ? (
              <WorkspaceLogoPicker
                kind="org"
                name={orgNameDraft.trim() || orgName?.trim() || (isZh ? "我的总部" : "My HQ")}
                logo={orgLogo}
                cloudSynced={cloudSignedIn}
                onUpload={onUploadOrgLogo}
                onRemove={onRemoveOrgLogo}
              />
            ) : null}
            {onRenameOrg ? (
              <div className="flex flex-col gap-1.5">
                <label className="text-xs font-medium text-foreground-secondary">
                  {isZh ? "组织名称" : "Organization name"}
                </label>
                <Input
                  value={orgNameDraft}
                  onChange={(e) => setOrgNameDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && isImeComposingEvent(e)) {
                      e.preventDefault();
                    }
                  }}
                  placeholder={isZh ? "例如：Zalify / 我的总部" : "e.g. Zalify / My HQ"}
                  data-testid="precision-rename-org-input"
                />
              </div>
            ) : null}
          </DialogBody>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setRenameOrgOpen(false)}
            >
              {isZh ? "关闭" : "Close"}
            </Button>
            {onRenameOrg ? (
              <Button
                type="submit"
                variant="default"
                size="sm"
                disabled={!orgNameDraft.trim()}
              >
                {isZh ? "保存" : "Save"}
              </Button>
            ) : null}
          </DialogFooter>
        </form>
      </Dialog>

      <Dialog
        open={editingSpace !== null}
        onOpenChange={(open) => {
          if (!open) setEditingSpaceId(null);
        }}
        className="max-w-[420px]"
      >
        {editingSpace ? (
          <div className="flex min-h-0 flex-1 flex-col">
            <DialogHeader>
              <DialogTitle>
                {isZh ? `编辑空间 Logo · ${editingSpace.name}` : `Edit Space Logo · ${editingSpace.name}`}
              </DialogTitle>
            </DialogHeader>
            <DialogBody className="flex flex-col gap-3">
              {onUploadSpaceLogo ? (
                <WorkspaceLogoPicker
                  kind="space"
                  name={editingSpace.name}
                  logo={editingSpace.logo}
                  color={editingSpace.color}
                  cloudSynced={Boolean(cloudSignedIn && editingSpace.cloudListId)}
                  onUpload={(file) => onUploadSpaceLogo(editingSpace, file)}
                  onRemove={
                    onRemoveSpaceLogo
                      ? () => onRemoveSpaceLogo(editingSpace)
                      : undefined
                  }
                />
              ) : null}
            </DialogBody>
            <DialogFooter>
              <Button
                type="button"
                variant="default"
                size="sm"
                onClick={() => setEditingSpaceId(null)}
              >
                {isZh ? "完成" : "Done"}
              </Button>
            </DialogFooter>
          </div>
        ) : null}
      </Dialog>

      <Dialog
        open={newSpaceOpen}
        onOpenChange={(open) => {
          if (!open) setNewSpaceOpen(false);
        }}
        className="max-w-[400px]"
      >
        <form
          className="flex min-h-0 flex-1 flex-col"
          onSubmit={async (e) => {
            e.preventDefault();
            const trimmed = newSpaceName.trim();
            if (!trimmed || !onCreateSpace || creatingSpace) return;
            setCreatingSpace(true);
            setNewSpaceError(null);
            try {
              const created = await onCreateSpace({
                name: trimmed,
                color: newSpaceColor,
              });
              setNewSpaceOpen(false);
              if (created && created.id && onSelectSpace) {
                onSelectSpace(created.id);
              }
            } catch (err) {
              setNewSpaceError(
                err instanceof Error
                  ? err.message
                  : isZh
                    ? "创建空间失败"
                    : "Failed to create space",
              );
            } finally {
              setCreatingSpace(false);
            }
          }}
        >
          <DialogHeader>
            <DialogTitle>
              {isZh ? "新建空间（Space）" : "Create Space"}
            </DialogTitle>
          </DialogHeader>
          <DialogBody className="flex flex-col gap-3">
            <Input
              value={newSpaceName}
              onChange={(e) => setNewSpaceName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && isImeComposingEvent(e)) {
                  e.preventDefault();
                }
              }}
              placeholder={isZh ? "例如：Offdesk / 独立站增长" : "e.g. Offdesk / Growth"}
              autoFocus
              data-testid="precision-new-space-input"
            />
            <div className="flex items-center gap-2">
              {["#2563eb", "#059669", "#7c3aed", "#d97706", "#e11d48", "#0891b2"].map(
                (color) => (
                  <UnstyledAction
                    key={color}
                    onClick={() => setNewSpaceColor(color)}
                    aria-label={color}
                    className={cn(
                      "flex size-6 items-center justify-center rounded-full border-2 transition-transform",
                      newSpaceColor === color
                        ? "scale-110 border-foreground"
                        : "border-transparent",
                    )}
                  >
                    <span
                      className="size-4 rounded-full"
                      style={{ backgroundColor: color }}
                    />
                  </UnstyledAction>
                ),
              )}
            </div>
            {newSpaceError ? (
              <p className="text-xs text-danger">{newSpaceError}</p>
            ) : null}
          </DialogBody>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setNewSpaceOpen(false)}
              disabled={creatingSpace}
            >
              {isZh ? "取消" : "Cancel"}
            </Button>
            <Button
              type="submit"
              variant="default"
              size="sm"
              disabled={!newSpaceName.trim() || creatingSpace}
            >
              {creatingSpace
                ? isZh
                  ? "创建中…"
                  : "Creating…"
                : isZh
                  ? "创建"
                  : "Create"}
            </Button>
          </DialogFooter>
        </form>
      </Dialog>

      {onArchiveAgent ? (
        <PrecisionArchiveBotDialog
          open={Boolean(archiveAgentTarget)}
          onOpenChange={(open) => {
            if (!open) setArchiveAgentTarget(null);
          }}
          agent={archiveAgentTarget}
          onConfirmArchive={onArchiveAgent}
        />
      ) : null}
    </>
  );
}
