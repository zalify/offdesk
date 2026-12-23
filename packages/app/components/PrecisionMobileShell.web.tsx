import { useHubPref } from "@/lib/useHubPref";
import { AgentPortrait } from "./AgentPortrait.web";
import React, { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  CheckSquare,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Folder,
  FolderTree,
  GitBranch,
  Hash,
  List,
  Menu,
  MessageSquare,
  MoreHorizontal,
  Terminal,
  Pencil,
  Monitor,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Shapes,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  UserCheck,
  UserPlus,
  X,
  CornerLeftUp,
} from "lucide-react";
import type { ChatReloadAvailability } from "@/lib/chatReload";
import type { LocalAgentTaskRecord, SpaceInfo } from "@offdesk/shared";
import type { CloudTeamMember } from "@/lib/cloudClient";
import {
  ORG_OVERVIEW_SCOPE_ID,
  filterAgentsByUnifiedScope,
  filterThreadsByUnifiedScope,
  type UnifiedSpace,
} from "@/lib/unifiedSpaces";
import {
  BOT_GROUP_COLLAPSED_PREF_KEY,
  BOT_GROUP_ORDER_PREF_KEY,
  BOT_QUICK_FILTER_THRESHOLD,
  filterAgentsByQuery,
  groupAgentsForSidebar,
  hasAnyBotGroup,
  parseBotGroupCollapsedMap,
  parseBotGroupOrderMap,
  setBotGroupCollapsedInJson,
} from "@/lib/botSidebarGrouping";
import { spaceSwitcherCopy, spaceTriggerCaption } from "@/lib/orgLayer";
import { cn } from "@/lib/cn";
import { useOdkUiStore } from "@/lib/odkUiStore";
import { useCloudInvitations } from "@/lib/cloudInvitations";
import type { ThreadLiveActivity } from "@/lib/threadLiveActivity";
import {
  EMPTY_THREAD_FORKS,
  canBranch,
  derivedThreadCount,
  flatThreadList,
  hiddenDoneThreads,
  formatFoldedDoneToggle,
  resolveThreadOrigins,
  type ThreadForkMap,
  type ThreadListEntry,
} from "@/lib/threadForks";
import {
  DerivedStatusBadge,
  SubtaskGroupRows,
  ThreadOriginIcon,
  ThreadOriginLine,
} from "./PrecisionThreadLineage.web";
import { SidebarThreadMetaRow } from "./PrecisionThreadActivity.web";
import { FeedbackEntryButton } from "./PrecisionFeedback.web";
import { useVisualViewport } from "@/lib/hooks";
import { useI18n } from "@/lib/i18n";
import { useUiUpdateAction } from "@/lib/useUiUpdateAction";
import { useDockInset } from "@/lib/useDockInset";
import { usePhoneKeyboardOpen } from "@/lib/usePhoneKeyboardOpen";
import { isIosWebKit } from "@/lib/iosFocusZoom";
import { isTauriMobile } from "@/lib/platform";
import {
  calculateHingeSafeSplit,
  FOLDABLE_RAIL_WIDTH,
  resolveMobileFormFactor,
} from "@/lib/mobileFormFactor";
import {
  useMobileBackNavigation,
  type MobileShellModalKind,
} from "@/lib/mobileBackNavigation";
import {
  formatThreadActivityAge,
  resolveStableActiveThread,
  resolveThreadAgent,
  SIDEBAR_THREAD_SORT_STORAGE_KEY,
  sortThreadsByMode,
  type SidebarThreadSortMode,
} from "@/lib/precisionThreadGrouping";
import {
  formatThreadDisplayRef,
  groupThreadsByProject,
  resolveThreadDotVariant,
  SIDEBAR_THREAD_VIEW_STORAGE_KEY,
  sortActiveThreads,
  type PrecisionAgentMember,
  type PrecisionPrimaryView,
  type PrecisionRelayStatus,
  type PrecisionStageTab,
  type SidebarThreadViewMode,
  effectiveStageTab,
  visibleStageTabs,
} from "./PrecisionDesktopShell.web";
import {
  ActionChip,
  Badge,
  Button,
  Dialog,
  DialogBody,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  IconButton,
  Input,
  Menu as DropdownMenu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
  NavRow,
  Logo,
  Popover,
  PopoverPopup,
  PopoverTrigger,
  Separator,
  Sheet,
  SheetPopup,
  StatusDot,
  Tabs,
  TabsList,
  TabsTab,
  UnstyledAction,
} from "@/components/odk-ui";
import {
  ConversationAgentLogo,
  cleanConversationTitle,
  resolveConversationAgent,
} from "./PrecisionAgentIcon.web";
import {
  PrecisionPixelOffice,
  collectAgentThreads,
  resolveAgentPrimaryThread,
} from "./PrecisionPixelOffice.web";
import { AgentAvatarBadge } from "./PrecisionAgentDialogs.web";
import { ChatMenuItems } from "./PrecisionChatMenuItems.web";
import {
  WorkspaceLogoPicker,
  WorkspaceSquareLogo,
} from "./PrecisionWorkspaceLogo.web";

export interface PrecisionMobileShellProps {
  /** On top of the phone's dock (a row of its own) or in the foldable's side rail; it takes up room, so it covers nothing. */
  dockAccessory?: ReactNode;
  viewportWidth: number;
  viewportHeight: number;
  threads: readonly LocalAgentTaskRecord[];
  activeThreadId: string | null;
  onSelectThread: (record: LocalAgentTaskRecord) => void;
  onNewChat?: () => void;
  onNewChatInCwd?: (cwd: string) => void;
  onNewTask?: () => void;
  onNewAgent?: () => void;
  agents?: readonly PrecisionAgentMember[];
  threadLiveActivityById?: ReadonlyMap<string, ThreadLiveActivity>;
  /** Temporary engine-switch links (child → parent) used to nest chats. */
  threadForks?: ThreadForkMap;
  spaces?: readonly SpaceInfo[];
  unifiedSpaces?: readonly UnifiedSpace[];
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
  onCreateSpace?: (input: { name: string; color?: string }) => Promise<SpaceInfo | void>;
  onMoveAgentToSpace?: (agentId: string, spaceId: string | null) => Promise<void>;
  onSetAgentGroup?: (agentId: string, group: string | null) => Promise<void>;
  onUpdateBotGroupOrder?: (spaceId: string, order: string[]) => Promise<void>;
  cloudSignedIn?: boolean;
  onPromoteSpaceToCloud?: (space: UnifiedSpace) => Promise<unknown>;
  cloudTeamMembers?: readonly CloudTeamMember[];
  onSelectAgent?: (agent: PrecisionAgentMember) => void;
  onAdoptThread?: (record: LocalAgentTaskRecord) => void;
  /** 支线对话: branch a conversation into a side chat nested under it. */
  onBranchThread?: (record: LocalAgentTaskRecord) => void;
  /** 转为主对话: move a nested conversation back to the top level. */
  onUnnestThread?: (record: LocalAgentTaskRecord) => void;
  onHandoffThread?: (record: LocalAgentTaskRecord) => void;
  onSwitchThreadRuntime?: (record: LocalAgentTaskRecord) => void;
  /** 重载对话: restart the agent on the same session (OFF-197). */
  onReloadThread?: (record: LocalAgentTaskRecord) => void;
  reloadAvailabilityFor?: (record: LocalAgentTaskRecord) => ChatReloadAvailability;
  onDeleteThread?: (record: LocalAgentTaskRecord) => void;
  relay?: PrecisionRelayStatus;
  onRelayClick?: () => void;
  renderChat?: (ctx: {
    activeThread: LocalAgentTaskRecord | null;
    activeStageTab: PrecisionStageTab;
    onSelectStageTab: (tab: PrecisionStageTab) => void;
    stageOpen: boolean;
    onToggleStage: () => void;
    hideHeader?: boolean;
  }) => ReactNode;
  renderAgentDossier?: (ctx: {
    agent: PrecisionAgentMember;
    activeThread: LocalAgentTaskRecord | null;
  }) => ReactNode;
  /** 1:N AI Member Workspace (Sessions / Tasks / Dossier / Artifacts) for foldable & phone. */
  renderAgentWorkspace?: (ctx: {
    agent: PrecisionAgentMember;
    initialTab?: "sessions" | "tasks" | "dossier" | "artifacts";
    onBack?: () => void;
    onOpenThread: (record: LocalAgentTaskRecord) => void;
    onEnterThreadMode: () => void;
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
    /** Given only by the nav page (电脑); opens a thread in chat. */
    onOpenThread?: (threadId: string) => void;
  }) => ReactNode;
  renderTerminal?: (ctx: { activeThread: LocalAgentTaskRecord | null }) => ReactNode;
  renderMultiList?: (ctx: {
    activeThread: LocalAgentTaskRecord | null;
    onOpenThread: (threadId: string) => void;
  }) => ReactNode;
  renderSettings?: (ctx: { onClose: () => void }) => ReactNode;
  /** Imperative one-shot request to switch the active mobile primary view (e.g., jumping to Tasks after creating a task). */
  focusNavRequest?: { nav: PrecisionPrimaryView; seq: number } | null;
}

/**
 * Live Coss UI mobile & foldable shell wired to real Hub Agents, Chats,
 * Docs & Canvas, Tasks, Files, and Terminal.
 * - `< 680px` (phone): Safe-area top bar + slide-over Agents/Chats drawer + full chat + 4-tab bottom bar + bottom stage sheet.
 * - `680px–1024px` (foldable unfolded): 56px thumb rail + hinge-safe dual-pane split (Chat | Stage).
 */
const NO_HIDDEN_THREADS: ReadonlySet<string> = new Set();

export function PrecisionMobileShell({
  dockAccessory,
  viewportWidth,
  viewportHeight,
  threads,
  activeThreadId,
  onSelectThread,
  onNewChat,
  onNewChatInCwd,
  onNewTask,
  onNewAgent,
  agents = [],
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
  onMoveAgentToSpace,
  onSetAgentGroup: _onSetAgentGroup,
  onUpdateBotGroupOrder: _onUpdateBotGroupOrder,
  cloudSignedIn = false,
  onPromoteSpaceToCloud,
  cloudTeamMembers = [],
  onSelectAgent,
  onAdoptThread,
  onBranchThread,
  onUnnestThread,
  onHandoffThread,
  onSwitchThreadRuntime,
  onReloadThread,
  reloadAvailabilityFor,
  onDeleteThread,
  relay,
  onRelayClick,
  renderChat,
  renderAgentDossier,
  renderAgentWorkspace,
  renderCanvas,
  renderTaskDoc,
  renderFiles,
  renderTerminal,
  renderMultiList,
  renderSettings,
  focusNavRequest,
}: PrecisionMobileShellProps) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const uiUpdate = useUiUpdateAction(isZh);
  const formFactor = resolveMobileFormFactor(viewportWidth, viewportHeight);
  const isFoldable = formFactor === "foldable";

  // Unified navigation, stage, and selected-agent state in Zustand (`useOdkUiStore`)
  const activeNav = useOdkUiStore((s) => s.activeNav);
  // Space invitations waiting: a dot on Settings
  const settingsAttention = useCloudInvitations().length > 0;
  const setActiveNav = useOdkUiStore((s) => s.setActiveNav);
  const activeStageTab = useOdkUiStore((s) => s.activeStageTab);
  const setActiveStageTab = useOdkUiStore((s) => s.setActiveStageTab);
  const foldableStageOpen = useOdkUiStore((s) => s.stageOpen);
  const setFoldableStageOpen = useOdkUiStore((s) => s.setStageOpen);
  const selectedAgentId = useOdkUiStore((s) => s.selectedAgentId);
  const setSelectedAgentId = useOdkUiStore((s) => s.setSelectedAgentId);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [threadActionTarget, setThreadActionTarget] =
    useState<LocalAgentTaskRecord | null>(null);
  const [deleteConfirmThread, setDeleteConfirmThread] =
    useState<LocalAgentTaskRecord | null>(null);
  const longPressTimerRef = useRef<number | null>(null);
  const longPressOriginRef = useRef<{ x: number; y: number } | null>(null);
  const longPressFiredRef = useRef(false);

  const clearLongPress = useCallback(() => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    longPressOriginRef.current = null;
  }, []);

  useEffect(() => clearLongPress, [clearLongPress]);

  const startThreadLongPress = useCallback(
    (rec: LocalAgentTaskRecord, e: React.PointerEvent) => {
      if (!onDeleteThread && !onHandoffThread && !onAdoptThread && !onBranchThread) return;
      if (e.pointerType === "mouse" && e.button !== 0) return;
      clearLongPress();
      longPressFiredRef.current = false;
      longPressOriginRef.current = { x: e.clientX, y: e.clientY };
      longPressTimerRef.current = window.setTimeout(() => {
        longPressTimerRef.current = null;
        longPressFiredRef.current = true;
        setThreadActionTarget(rec);
      }, 480);
    },
    [clearLongPress, onAdoptThread, onBranchThread, onDeleteThread, onHandoffThread],
  );

  const moveThreadLongPress = useCallback(
    (e: React.PointerEvent) => {
      const origin = longPressOriginRef.current;
      if (!origin) return;
      if (
        Math.abs(e.clientX - origin.x) > 8 ||
        Math.abs(e.clientY - origin.y) > 8
      ) {
        clearLongPress();
      }
    },
    [clearLongPress],
  );
  const [stageSheetOpen, setStageSheetOpen] = useState(false);

  useEffect(() => {
    if (!focusNavRequest?.seq) return;
    setActiveNav(focusNavRequest.nav);
    setDrawerOpen(false);
    setStageSheetOpen(false);
  }, [focusNavRequest?.nav, focusNavRequest?.seq, setActiveNav]);
  const [botChatOpen, setBotChatOpen] = useState(false);
  const [internalSpaceId, setInternalSpaceId] = useState<string>(
    ORG_OVERVIEW_SCOPE_ID,
  );
  const [drawerSpaceSwitcherOpen, setDrawerSpaceSwitcherOpen] = useState(false);
  const [editOrgOpen, setEditOrgOpen] = useState(false);
  const [orgNameDraft, setOrgNameDraft] = useState("");
  const [editingSpaceId, setEditingSpaceId] = useState<string | null>(null);
  const editingSpace = useMemo(
    () =>
      editingSpaceId
        ? (unifiedSpaces.find((sp) => sp.id === editingSpaceId) ?? null)
        : null,
    [editingSpaceId, unifiedSpaces],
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
  const resolvedOrgName = orgName?.trim() || (isZh ? "我的总部" : "My HQ");
  const orgInitial = Array.from(resolvedOrgName)[0]?.toUpperCase() || "O";
  const switcherCopy = spaceSwitcherCopy(orgLayer, isZh);
  const activeSpaceObj = useMemo(
    () =>
      activeOfficeSpaceId === ORG_OVERVIEW_SCOPE_ID
        ? null
        : (unifiedSpaces.find((sp) => sp.id === activeOfficeSpaceId) ?? null),
    [activeOfficeSpaceId, unifiedSpaces],
  );
  const visualViewport = useVisualViewport();

  // Both are preferences in the Hub's settings: the same on every device
  const [savedThreadViewMode, saveThreadViewMode] = useHubPref(SIDEBAR_THREAD_VIEW_STORAGE_KEY);
  const [savedThreadSortMode, saveThreadSortMode] = useHubPref(SIDEBAR_THREAD_SORT_STORAGE_KEY);
  const [savedBotGroupsCollapsed, saveBotGroupsCollapsed] = useHubPref(
    BOT_GROUP_COLLAPSED_PREF_KEY,
  );
  const [savedBotGroupOrder] = useHubPref(BOT_GROUP_ORDER_PREF_KEY);
  const [mobileAgentQuery, setMobileAgentQuery] = useState("");
  useEffect(() => {
    setMobileAgentQuery("");
  }, [activeOfficeSpaceId]);
  const threadViewMode: SidebarThreadViewMode =
    savedThreadViewMode === "project" ? "project" : "recent";
  const threadSortMode: SidebarThreadSortMode = savedThreadSortMode === "ref" ? "ref" : "recent";
  const [collapsedProjects, setCollapsedProjects] = useState<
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
  const handleChangeThreadViewMode = useCallback(
    (mode: SidebarThreadViewMode) => saveThreadViewMode(mode),
    [saveThreadViewMode],
  );
  const handleToggleThreadSortMode = useCallback(() => {
    saveThreadSortMode(threadSortMode === "recent" ? "ref" : "recent");
  }, [saveThreadSortMode, threadSortMode]);
  const toggleProjectCollapsed = useCallback((projectKey: string) => {
    setCollapsedProjects((prev) => ({
      ...prev,
      [projectKey]: !prev[projectKey],
    }));
  }, []);

  // Android Tauri MainActivity already pads the content View by systemBars/cutout/IME.
  // Adding CSS env(safe-area-inset-*) on top would double-pad the top & bottom bars.
  const nativeSafeAreaHandled =
    isTauriMobile() &&
    typeof navigator !== "undefined" &&
    /Android/i.test(navigator.userAgent);

  const [agentWorkspaceOpen, setAgentWorkspaceOpen] = useState(false);
  const [threadScopeFilter, setThreadScopeFilter] = useState<
    "all" | "agent" | "adhoc"
  >("all");

  const sortedThreads = useMemo(() => sortActiveThreads(threads), [threads]);
  const agentByTerminalId = useMemo(() => {
    const map = new Map<string, PrecisionAgentMember>();
    for (const a of agents) {
      if (a.terminalId) map.set(a.terminalId, a);
      for (const sid of a.sessionIds ?? []) {
        if (sid) map.set(sid, a);
      }
    }
    return map;
  }, [agents]);
  const scopedAgents = useMemo(
    () => filterAgentsByUnifiedScope(agents, activeOfficeSpaceId, unifiedSpaces),
    [activeOfficeSpaceId, agents, unifiedSpaces],
  );
  const mobileBotScopeKey = activeOfficeSpaceId || ORG_OVERVIEW_SCOPE_ID;
  const mobileCollapsedBotGroups = useMemo(
    () =>
      parseBotGroupCollapsedMap(savedBotGroupsCollapsed)[mobileBotScopeKey] ??
      {},
    [savedBotGroupsCollapsed, mobileBotScopeKey],
  );
  const mobileBotGroupOrder = useMemo(() => {
    if (
      activeSpaceObj?.botGroupOrder &&
      activeSpaceObj.botGroupOrder.length > 0
    ) {
      return activeSpaceObj.botGroupOrder;
    }
    return parseBotGroupOrderMap(savedBotGroupOrder)[mobileBotScopeKey] ?? [];
  }, [activeSpaceObj?.botGroupOrder, savedBotGroupOrder, mobileBotScopeKey]);
  const mobileIsGroupedBotList = useMemo(
    () => hasAnyBotGroup(scopedAgents),
    [scopedAgents],
  );
  const mobileShowAgentQuickFilter =
    scopedAgents.length > BOT_QUICK_FILTER_THRESHOLD ||
    mobileAgentQuery.trim().length > 0;
  const mobileFilteredAgents = useMemo(
    () => filterAgentsByQuery(scopedAgents, mobileAgentQuery),
    [scopedAgents, mobileAgentQuery],
  );
  const mobileBotGroups = useMemo(
    () =>
      mobileIsGroupedBotList
        ? groupAgentsForSidebar(mobileFilteredAgents, {
            groupOrder: mobileBotGroupOrder,
            isZh,
          })
        : [],
    [mobileIsGroupedBotList, mobileFilteredAgents, mobileBotGroupOrder, isZh],
  );
  const toggleMobileBotGroupCollapsed = useCallback(
    (groupId: string) => {
      const nextCollapsed = !Boolean(mobileCollapsedBotGroups[groupId]);
      saveBotGroupsCollapsed(
        setBotGroupCollapsedInJson(
          savedBotGroupsCollapsed,
          mobileBotScopeKey,
          groupId,
          nextCollapsed,
        ),
      );
    },
    [
      mobileBotScopeKey,
      mobileCollapsedBotGroups,
      saveBotGroupsCollapsed,
      savedBotGroupsCollapsed,
    ],
  );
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
  const scopedThreads = useMemo(() => {
    if (threadScopeFilter === "all") return regularThreads;
    if (threadScopeFilter === "agent") {
      return regularThreads.filter((r) => agentByTerminalId.has(r.id));
    }
    return regularThreads.filter((r) => !agentByTerminalId.has(r.id));
  }, [agentByTerminalId, regularThreads, threadScopeFilter]);
  const orderedFlatThreads = useMemo(
    () => sortThreadsByMode(scopedThreads, threadSortMode),
    [scopedThreads, threadSortMode],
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
      activeNav === "bots" && botChatOpen && selectedAgentRecord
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
  }, [activeNav, activeThreadId, botChatOpen, selectedAgentRecord, sortedThreads]);

  const threadOrigins = useMemo(
    () => resolveThreadOrigins(sortedThreads, threadForks ?? EMPTY_THREAD_FORKS),
    [sortedThreads, threadForks],
  );
  // A derived conversation names the one it came from, even when that one isn't listed here
  const threadTitleById = useMemo(
    () => new Map(sortedThreads.map((t) => [t.id, cleanConversationTitle(t.title)] as const)),
    [sortedThreads],
  );
  // Done side chats and subtasks drop out of the list, unless one is the one open; a
  // subtask that just finished stays a while, and the 已收起 row brings them all back
  const foldedDoneThreadIds = useMemo(
    () => hiddenDoneThreads(threadForks ?? EMPTY_THREAD_FORKS, activeThreadId, nowMs),
    [threadForks, activeThreadId, nowMs],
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

  const openThreadFromList = (rec: LocalAgentTaskRecord) => {
    if (longPressFiredRef.current) {
      longPressFiredRef.current = false;
      return;
    }
    onSelectThread(rec);
    setActiveNav("chat");
    setDrawerOpen(false);
  };
  const openThreadActions = (rec: LocalAgentTaskRecord, e: React.MouseEvent) => {
    if (!onDeleteThread && !onHandoffThread && !onAdoptThread && !onBranchThread) return;
    e.preventDefault();
    clearLongPress();
    setThreadActionTarget(rec);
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
            onSelectThread={openThreadFromList}
            onThreadContextMenu={openThreadActions}
            liveActivityById={threadLiveActivityById}
            ageLabel={formatThreadActivityAge(group.latest.updatedAt, nowMs, isZh)}
            isZh={isZh}
            className={cn("w-full min-w-0 min-h-[42px]", rowClassName)}
          />
        );
      }
      const { record: rec } = entry;
      const active = activeThread?.id === rec.id;
      const linkedRef = rec.cloudBinding?.cloudRef ?? null;
      const cleanTitle = cleanConversationTitle(rec.title);
      const origin = threadOrigins.get(rec.id) ?? null;
      const sideChat = origin?.link?.kind === "branch" ? origin.link : null;
      const ownerAgent = agentByTerminalId.get(rec.id) ?? null;
      const liveActivity = threadLiveActivityById?.get(rec.id) ?? null;
      const derivedCount = derivedThreadCount(rec.id, threadOrigins);
      const ageLabel = formatThreadActivityAge(rec.updatedAt, nowMs, isZh);
      return (
        <NavRow
          key={rec.id}
          active={active}
          data-testid={`precision-mobile-thread-${rec.ref}`}
          leading={<ThreadOriginIcon record={rec} origin={origin} />}
          trailing={
            sideChat?.state === "review" ? (
              <Badge variant="warning" className="shrink-0" data-testid="precision-side-chat-needs-you">
                {isZh ? "等你" : "You"}
              </Badge>
            ) : sideChat?.state === "done" ? (
              <DerivedStatusBadge status="done" isZh={isZh} />
            ) : ageLabel ? (
              <span className="shrink-0 font-mono text-[11px] tabular-nums text-foreground-muted">
                {ageLabel}
              </span>
            ) : undefined
          }
          onPointerDown={(e) => startThreadLongPress(rec, e)}
          onPointerMove={moveThreadLongPress}
          onPointerUp={clearLongPress}
          onPointerCancel={clearLongPress}
          onContextMenu={(e) => openThreadActions(rec, e)}
          onClick={() => openThreadFromList(rec)}
          className={cn(
            "w-full min-w-0 text-[13px]",
            rowClassName,
            ownerAgent || liveActivity || origin || derivedCount > 0
              ? "h-auto min-h-[42px] py-1.5"
              : "min-h-[38px]",
          )}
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
                <span className="shrink-0 font-mono text-[11px] font-semibold text-foreground-muted">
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
              testId={`precision-mobile-thread-agent-${rec.ref}`}
            />
          </span>
        </NavRow>
      );
    });


  const activeAgent = useMemo(
    () =>
      resolveThreadAgent(activeThread, agentByTerminalId, agents, selectedAgentId),
    [activeThread, agentByTerminalId, agents, selectedAgentId],
  );

  const workspaceAgent = useMemo(() => {
    if (selectedAgentId) {
      const found = agents.find((a) => a.id === selectedAgentId);
      if (found) return found;
    }
    return activeAgent ?? agents[0] ?? null;
  }, [activeAgent, agents, selectedAgentId]);

  // Phone lists scroll under the floating dock; a conversation or a Bot's
  // workspace keeps its composer above it, so the dock stays in the flow there.
  const phoneMainRef = useRef<HTMLElement | null>(null);
  const dockRef = useRef<HTMLElement | null>(null);
  const phoneShowsComposer =
    activeNav === "chat" ||
    (activeNav === "bots" &&
      (botChatOpen || (agentWorkspaceOpen && Boolean(workspaceAgent && renderAgentWorkspace))));
  // A view that wants the whole screen (a doc's canvas) hides the dock
  const phoneDockHidden = useOdkUiStore((s) => s.phoneDockHiders > 0);
  // On iOS the keyboard covers the home indicator: the dock steps aside so the
  // composer sits right on the keyboard (OFF-196). Android pads for the IME natively.
  const keyboardOpen = usePhoneKeyboardOpen(
    !isFoldable && !nativeSafeAreaHandled && isIosWebKit(),
  );
  const dockFloats =
    !isFoldable && !phoneShowsComposer && !phoneDockHidden && !keyboardOpen;
  useDockInset(phoneMainRef, dockRef, dockFloats);

  useEffect(() => {
    if (!selectedAgentId) return;
    if (!agents.some((a) => a.id === selectedAgentId)) {
      setSelectedAgentId(null);
      setAgentWorkspaceOpen(false);
      setBotChatOpen(false);
    }
  }, [agents, selectedAgentId]);

  const handleOpenStageTab = (tab: PrecisionStageTab) => {
    setActiveStageTab(tab);
    if (isFoldable) {
      setFoldableStageOpen(true);
    } else {
      setStageSheetOpen(true);
    }
  };

  const hasStageProfile = Boolean(activeAgent && renderAgentDossier);
  const shownStageTab = effectiveStageTab(activeStageTab, hasStageProfile, false);

  const renderStageBody = () => {
    switch (shownStageTab) {
      case "agent":
        return activeAgent && renderAgentDossier
          ? renderAgentDossier({ agent: activeAgent, activeThread })
          : null;
      case "canvas":
        return renderCanvas?.({ activeThread }) ?? null;
      case "doc":
        return renderTaskDoc?.({ mode: "doc", activeThread, surface: "stage" }) ?? null;
      case "task":
        return renderTaskDoc?.({ mode: "task", activeThread, surface: "stage" }) ?? null;
      case "files":
        return renderFiles?.({ activeThread, surface: "stage" }) ?? null;
      case "terminal":
        return renderTerminal?.({ activeThread }) ?? null;
    }
  };

  const stageTabLabels: Partial<Record<PrecisionStageTab, string>> = {
    doc: isZh ? "产物" : "Artifacts",
    files: isZh ? "文件" : "Files",
    task: isZh ? "任务" : "Tasks",
    agent: isZh ? "档案" : "Profile",
    terminal: isZh ? "终端" : "Terminal",
  };
  const stageTabs = visibleStageTabs(shownStageTab, hasStageProfile, false).map(
    (id) => ({ id, label: stageTabLabels[id] ?? id }),
  );

  const handleSelectNav = useCallback(
    (nav: PrecisionPrimaryView) => {
      setActiveNav(nav);
      if (nav === "bots") {
        // Tapping the Bots tab opens the 2D Pixel Office (with Space isolation)
        // on both foldable and phone; tapping an agent inside opens Workspace or Chat.
        setBotChatOpen(false);
        setAgentWorkspaceOpen(false);
      } else {
        setBotChatOpen(false);
        setAgentWorkspaceOpen(false);
      }
    },
    [activeAgent, agents, isFoldable, selectedAgentId],
  );

  const openThreadFromNav = (id: string) => {
    const matched = sortedThreads.find((r) => r.id === id || r.ref === id);
    if (matched) onSelectThread(matched);
    setActiveNav("chat");
  };

  const navItems: {
    id: "chat" | "bots" | "tasks" | "docs" | "files";
    label: string;
    icon: React.ComponentType<{ size?: number; strokeWidth?: number }>;
  }[] = [
    { id: "chat", label: isZh ? "对话" : "Chat", icon: MessageSquare },
    { id: "bots", label: isZh ? "智能体" : "Agents", icon: Sparkles },
    { id: "tasks", label: isZh ? "任务" : "Tasks", icon: CheckSquare },
    { id: "docs", label: isZh ? "产出" : "Artifacts", icon: Shapes },
    { id: "files", label: isZh ? "电脑" : "Computer", icon: Monitor },
  ];

  // Unified Android/mobile Back button & edge-swipe priority stack.
  const openShellModal: MobileShellModalKind | null = editOrgOpen
    ? "edit_org"
    : editingSpaceId !== null
      ? "edit_space"
      : deleteConfirmThread !== null
        ? "delete_confirm"
        : threadActionTarget !== null
          ? "thread_action"
          : drawerSpaceSwitcherOpen
            ? "drawer_space_switcher"
            : null;

  const handleCloseShellModal = useCallback((modal: MobileShellModalKind) => {
    switch (modal) {
      case "edit_org":
        setEditOrgOpen(false);
        break;
      case "edit_space":
        setEditingSpaceId(null);
        break;
      case "delete_confirm":
        setDeleteConfirmThread(null);
        break;
      case "thread_action":
        setThreadActionTarget(null);
        break;
      case "drawer_space_switcher":
        setDrawerSpaceSwitcherOpen(false);
        break;
    }
  }, []);

  const { exitHintVisible } = useMobileBackNavigation({
    openShellModal,
    onCloseShellModal: handleCloseShellModal,
    drawerOpen,
    onCloseDrawer: () => setDrawerOpen(false),
    stageOpen: isFoldable ? foldableStageOpen : stageSheetOpen,
    onCloseStage: () => {
      if (isFoldable) {
        setFoldableStageOpen(false);
      } else {
        setStageSheetOpen(false);
      }
    },
    activeNav,
    onSelectNav: handleSelectNav,
    botChatOpen,
    agentWorkspaceOpen,
    onExitBotChat: () => {
      setBotChatOpen(false);
      setAgentWorkspaceOpen(false);
    },
    homeNav: "chat",
  });

  const exitHintToast = exitHintVisible ? (
    <div
      role="status"
      aria-live="polite"
      data-testid="precision-mobile-exit-hint"
      className={cn(
        "pointer-events-none fixed inset-x-0 z-50 flex justify-center px-4",
        isFoldable
          ? "bottom-6"
          : nativeSafeAreaHandled
            ? "bottom-20"
            : "bottom-[calc(5.25rem+env(safe-area-inset-bottom))]",
      )}
    >
      <div className="rounded-full border border-border-outline bg-popover/95 px-4 py-2 text-xs font-medium text-foreground shadow-lg backdrop-blur-md">
        {isZh ? "再按一次返回退出 Offdesk" : "Press back again to exit Offdesk"}
      </div>
    </div>
  ) : null;

  // Slide-over drawer backed by official Coss UI Sheet (native slide motion + Esc + backdrop blur)
  const drawerOverlay = (
    <>
    <Sheet open={drawerOpen} onOpenChange={setDrawerOpen}>
      <SheetPopup
        side="left"
        showCloseButton={false}
        data-testid="precision-mobile-drawer"
        className="w-[min(82vw,300px)] max-w-[300px] border-r border-border-outline bg-sidebar p-0"
      >
        <aside
          className={cn(
            "flex h-full w-full flex-col gap-3 bg-sidebar p-3 font-sans text-foreground",
            !nativeSafeAreaHandled &&
              "pt-[max(12px,env(safe-area-inset-top))] pb-[max(12px,env(safe-area-inset-bottom))]",
          )}
        >
        <div className="flex items-center justify-between px-1">
          <span className="inline-flex items-center gap-2">
            <Logo size={20} title="Offdesk" />
            <span className="text-[15px] font-semibold tracking-[-0.015em]">Offdesk</span>
          </span>
          <div className="flex items-center gap-1">
            <IconButton
              variant="ghost"
              size="icon-sm"
              data-testid="precision-mobile-drawer-ota"
              disabled={uiUpdate.inProgress}
              onClick={uiUpdate.trigger}
              aria-label={uiUpdate.title}
              title={uiUpdate.title}
              className={cn(
                "relative",
                uiUpdate.readyToApply
                  ? "text-brand"
                  : uiUpdate.hasError
                    ? "text-danger"
                    : undefined,
              )}
            >
              <RefreshCw
                size={16}
                strokeWidth={1.8}
                className={uiUpdate.inProgress ? "animate-spin" : undefined}
              />
              {uiUpdate.readyToApply ? (
                <span
                  aria-hidden="true"
                  className="absolute right-1 top-1 size-1.5 rounded-full bg-brand"
                />
              ) : null}
            </IconButton>
            <FeedbackEntryButton
              isZh={isZh}
              size="icon-sm"
              iconSize={16}
              hintSide="bottom"
              onOpened={() => setDrawerOpen(false)}
            />
            <IconButton
              variant="ghost"
              size="icon-sm"
              data-testid="precision-nav-settings"
              onClick={() => {
                setActiveNav("settings");
                setDrawerOpen(false);
              }}
              aria-label={isZh ? "设置" : "Settings"}
            >
              <Settings size={16} strokeWidth={1.8} />
            {settingsAttention ? (
              <span
                aria-hidden="true"
                data-testid="precision-nav-settings-dot"
                className="pointer-events-none absolute right-1 top-1 size-1.5 rounded-full bg-brand"
              />
            ) : null}
            </IconButton>
            <IconButton
              variant="ghost"
              size="icon-sm"
              onClick={() => setDrawerOpen(false)}
              aria-label={isZh ? "关闭" : "Close"}
            >
              <X size={16} strokeWidth={1.8} />
            </IconButton>
          </div>
        </div>

        {/* Mobile Org → Space global switcher (matches Desktop Sidebar Popover) */}
        <div data-testid="precision-mobile-drawer-space-switcher">
          <Popover
            open={drawerSpaceSwitcherOpen}
            onOpenChange={setDrawerSpaceSwitcherOpen}
          >
            <PopoverTrigger
              className="flex w-full cursor-pointer items-center gap-2 rounded-xl border border-border-outline bg-surface px-2.5 py-2 text-left shadow-xs transition-colors hover:bg-surface-hover"
              data-testid="precision-mobile-drawer-space-trigger"
            >
              <WorkspaceSquareLogo
                kind={activeSpaceObj ? "space" : "org"}
                name={activeSpaceObj ? activeSpaceObj.name : resolvedOrgName}
                logo={activeSpaceObj ? activeSpaceObj.logo : orgLogo}
                color={activeSpaceObj?.color}
                size="md"
              />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-[10.5px] leading-tight text-foreground-muted">
                  {!activeSpaceObj
                    ? switcherCopy.overviewCaption
                    : spaceTriggerCaption({
                        orgLayer,
                        topName: resolvedOrgName,
                        kind: activeSpaceObj.kind,
                        isZh,
                      })}
                </span>
                <span className="truncate text-[13px] font-semibold leading-tight text-foreground">
                  {activeSpaceObj ? activeSpaceObj.name : resolvedOrgName}
                </span>
              </span>
              <ChevronDown
                size={13}
                strokeWidth={2}
                className={cn(
                  "shrink-0 text-foreground-muted transition-transform duration-150",
                  drawerSpaceSwitcherOpen && "rotate-180",
                )}
              />
            </PopoverTrigger>
            <PopoverPopup
              side="bottom"
              align="start"
              sideOffset={4}
              className="w-[248px] flex-col rounded-xl p-0 [&_[data-slot=popover-viewport]]:p-1.5 [&_[data-slot=popover-viewport]]:[--viewport-inline-padding:0.375rem]"
            >
              {switcherCopy.orgHeading ? (
                <div className="flex items-center justify-between px-2 py-1">
                  <span className="text-[11px] font-medium text-foreground-muted">
                    {switcherCopy.orgHeading}
                  </span>
                  {onRenameOrg || onUploadOrgLogo ? (
                    <Button
                      variant="link"
                      size="xs"
                      className="h-auto p-0 text-[11px] font-medium text-brand"
                      onClick={() => {
                        setDrawerSpaceSwitcherOpen(false);
                        setOrgNameDraft(resolvedOrgName);
                        setEditOrgOpen(true);
                      }}
                    >
                      {isZh ? "编辑" : "Edit"}
                    </Button>
                  ) : null}
                </div>
              ) : null}
              <UnstyledAction
                onClick={() => {
                  handleSelectOfficeSpace(ORG_OVERVIEW_SCOPE_ID);
                  setDrawerSpaceSwitcherOpen(false);
                }}
                className={cn(
                  "flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left transition-colors",
                  !activeSpaceObj
                    ? "bg-brand/10 text-brand"
                    : "text-foreground hover:bg-surface-hover",
                )}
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
                  {switcherCopy.overviewBadge}
                </span>
              </UnstyledAction>

              <Separator className="my-1" />

              <div className="px-2 py-1 text-[11px] font-medium text-foreground-muted">
                {switcherCopy.spacesHeading}
              </div>
              {unifiedSpaces.length > 0 ? (
                <div className="flex flex-col gap-0.5">
                  {unifiedSpaces.map((sp) => {
                    const isSelected = activeOfficeSpaceId === sp.id;
                    return (
                      <div key={sp.id} className="flex w-full items-center gap-1">
                        <UnstyledAction
                          onClick={() => {
                            handleSelectOfficeSpace(sp.id);
                            setDrawerSpaceSwitcherOpen(false);
                          }}
                          className={cn(
                            "flex min-w-0 flex-1 items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-[13px] transition-colors",
                            isSelected
                              ? "bg-brand/10 font-medium text-brand"
                              : "text-foreground hover:bg-surface-hover",
                          )}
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
                            variant={sp.kind === "local" ? "secondary" : "brand"}
                            size="sm"
                            className="shrink-0"
                          >
                            {sp.kind === "local"
                              ? isZh
                                ? "本地"
                                : "Local"
                              : isZh
                                ? "云端"
                                : "Cloud"}
                          </Badge>
                        </UnstyledAction>
                        {onUploadSpaceLogo ? (
                          <IconButton
                            variant="ghost"
                            size="icon-xs"
                            aria-label={isZh ? `编辑 ${sp.name} Logo` : `Edit ${sp.name} logo`}
                            onClick={(e) => {
                              e.stopPropagation();
                              setDrawerSpaceSwitcherOpen(false);
                              setEditingSpaceId(sp.id);
                            }}
                            className="size-7 shrink-0 text-foreground-muted hover:text-foreground"
                          >
                            <Pencil size={12} />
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
            </PopoverPopup>
          </Popover>
        </div>

        {activeNav === "bots" && onNewAgent ? (
          <Button
            variant="default"
            size="sm"
            className="w-full"
            data-testid="precision-mobile-add-agent-btn"
            onClick={() => {
              setDrawerOpen(false);
              onNewAgent();
              setActiveNav("bots");
            }}
          >
            <Plus size={15} strokeWidth={2} />
            <span>{isZh ? "新建智能体" : "New Agent"}</span>
          </Button>
        ) : activeNav === "chat" && onNewChat ? (
          <Button
            variant="default"
            size="sm"
            className="w-full"
            onClick={() => {
              setDrawerOpen(false);
              onNewChat();
              setActiveNav("chat");
            }}
          >
            <Plus size={15} strokeWidth={2} />
            <span>{isZh ? "新对话" : "New chat"}</span>
          </Button>
        ) : null}

        {activeNav === "bots" ? (
          <div
            className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto border-t border-border-outline pt-2"
            role="list"
            aria-label={isZh ? "智能体" : "Agents"}
            data-testid="precision-mobile-agents-list"
          >
            <div className="px-2 pb-1 text-xs font-medium text-foreground-muted">
              {isZh
                ? `智能体 (${scopedAgents.length})`
                : `Agents (${scopedAgents.length})`}
            </div>
            {mobileShowAgentQuickFilter ? (
              <div className="relative px-1.5 pb-1.5">
                <Search
                  size={12}
                  className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-foreground-muted"
                  aria-hidden="true"
                />
                <Input
                  size="sm"
                  value={mobileAgentQuery}
                  onChange={(e) => setMobileAgentQuery(e.target.value)}
                  placeholder={
                    isZh ? "筛选名字 / @handle / 角色…" : "Filter name / @handle…"
                  }
                  aria-label={isZh ? "快速筛选智能体" : "Quick filter Agents"}
                  data-testid="precision-mobile-agents-quick-filter"
                  className="pl-6 pr-6 text-xs"
                />
                {mobileAgentQuery ? (
                  <IconButton
                    variant="ghost"
                    size="icon-xs"
                    onClick={() => setMobileAgentQuery("")}
                    aria-label={isZh ? "清空筛选" : "Clear filter"}
                    className="absolute top-1/2 right-2.5 h-5 w-5 -translate-y-1/2 text-foreground-muted hover:text-foreground"
                  >
                    <X size={11} />
                  </IconButton>
                ) : null}
              </div>
            ) : null}
            {scopedAgents.length === 0 ? (
              <div className="px-2 py-4 text-xs leading-relaxed text-foreground-muted">
                {isZh
                  ? "当前空间暂无智能体。点击上方「新建智能体」或切换其他空间。"
                  : "No Agents in this Space yet."}
              </div>
            ) : mobileFilteredAgents.length === 0 ? (
              <div className="px-2 py-4 text-xs leading-relaxed text-foreground-muted">
                {isZh ? "没有匹配的智能体。" : "No matching Agents."}
              </div>
            ) : (() => {
              const renderMobileAgentRow = (agent: PrecisionAgentMember) => {
                const active = selectedAgentId
                  ? selectedAgentId === agent.id
                  : activeThread?.id === agent.terminalId;
                return (
                  <NavRow
                    key={agent.id}
                    role="listitem"
                    active={active}
                    className="h-auto min-h-[44px] shrink-0 items-center gap-2.5 py-1.5"
                    onClick={() => {
                      setSelectedAgentId(agent.id);
                      setActiveNav("bots");
                      const matched =
                        resolveAgentPrimaryThread(agent, sortedThreads);
                      if (matched) {
                        onSelectThread(matched);
                        setAgentWorkspaceOpen(false);
                        setBotChatOpen(true);
                      } else if (renderAgentWorkspace) {
                        setAgentWorkspaceOpen(true);
                        setBotChatOpen(false);
                      } else {
                        onSelectAgent?.(agent);
                        setBotChatOpen(true);
                      }
                      setDrawerOpen(false);
                    }}
                    leading={
                      <span className="relative inline-flex h-7 w-7 shrink-0">
                        <span className="size-full overflow-hidden rounded-full">
                          <AgentPortrait agent={agent} />
                        </span>
                        <StatusDot
                          tone={
                            agent.status === "working"
                              ? "run"
                              : agent.status === "idle"
                                ? "ok"
                                : agent.status === "waiting"
                                  ? "wa"
                                  : "offline"
                          }
                          size="sm"
                          className="absolute -right-0.5 -bottom-0.5 h-[8px] w-[8px] border-[1.5px] border-sidebar"
                        />
                      </span>
                    }
                    trailing={
                      (agent.waitingCount ?? 0) > 0 ? (
                        <Badge
                          variant="warning"
                          size="sm"
                          className="shrink-0 font-mono text-[10px]"
                        >
                          {agent.waitingCount}
                        </Badge>
                      ) : agent.unread ? (
                        <span className="h-2 w-2 shrink-0 rounded-full bg-brand ring-2 ring-brand/20" />
                      ) : undefined
                    }
                  >
                    <span className="flex min-w-0 flex-col">
                      <span
                        className={cn(
                          "truncate text-[13px]",
                          agent.unread
                            ? "font-semibold text-foreground"
                            : "font-medium text-foreground",
                        )}
                      >
                        {agent.name}
                      </span>
                      {agent.role ? (
                        <span className="truncate text-[11px] text-foreground-muted">
                          {agent.role}
                        </span>
                      ) : null}
                    </span>
                  </NavRow>
                );
              };

              if (!mobileIsGroupedBotList) {
                return mobileFilteredAgents.map(renderMobileAgentRow);
              }

              return mobileBotGroups.map((group) => {
                const isCollapsed =
                  !mobileAgentQuery.trim() &&
                  Boolean(mobileCollapsedBotGroups[group.id]);
                return (
                  <div
                    key={group.id}
                    className="mb-1 flex flex-col gap-0.5"
                    data-testid={`precision-mobile-bot-group-${group.id}`}
                  >
                    <UnstyledAction
                      onClick={() => toggleMobileBotGroupCollapsed(group.id)}
                      aria-expanded={!isCollapsed}
                      data-testid={`precision-mobile-bot-group-toggle-${group.id}`}
                      className="flex min-h-[30px] w-full items-center gap-1.5 rounded-md px-2 py-1 text-left text-xs font-medium text-foreground-secondary transition-colors hover:bg-surface-hover/60 hover:text-foreground"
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
                      {isCollapsed &&
                      (group.waitingCount > 0 || group.waitingAgentCount > 0) ? (
                        <span
                          data-testid={`precision-mobile-bot-group-waiting-${group.id}`}
                          className="inline-flex h-[16px] min-w-[16px] shrink-0 items-center justify-center gap-0.5 rounded-full bg-amber-500/15 px-1 font-mono text-[10px] font-semibold text-amber-600 dark:text-amber-400"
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
                          data-testid={`precision-mobile-bot-group-unread-${group.id}`}
                          className="inline-flex h-[16px] min-w-[16px] shrink-0 items-center justify-center rounded-full bg-brand px-1 font-mono text-[10px] font-semibold leading-none text-white"
                        >
                          {group.unreadCount > 99 ? "99+" : group.unreadCount}
                        </span>
                      ) : null}
                      <span className="shrink-0 font-mono text-[10.5px] text-foreground-muted">
                        ({group.totalCount})
                      </span>
                    </UnstyledAction>
                    {!isCollapsed ? (
                      <div className="flex flex-col gap-0.5">
                        {group.agents.map(renderMobileAgentRow)}
                      </div>
                    ) : null}
                  </div>
                );
              });
            })()}
          </div>
        ) : activeNav === "chat" ? (
          /* Chats list */
          <div
            className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-x-hidden overflow-y-auto border-t border-border-outline pt-2"
            data-thread-view={threadViewMode}
          >
          <div className="flex items-center justify-between gap-1 px-2 pb-1">
            <span className="text-xs font-medium text-foreground-muted">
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
                    aria-label={
                      threadSortMode === "recent"
                        ? isZh
                          ? "按最近交互排序（点击切换按编号）"
                          : "Sorted by recent activity (tap for issue ID)"
                        : isZh
                          ? "按编号倒序（点击切换按最近交互）"
                          : "Sorted by issue ID (tap for recent activity)"
                    }
                    title={
                      threadSortMode === "recent"
                        ? isZh
                          ? "按最近交互排序"
                          : "Recent activity"
                        : isZh
                          ? "按编号倒序"
                          : "Issue ID"
                    }
                    onClick={handleToggleThreadSortMode}
                    className="h-6 w-6 rounded-[5px] bg-surface text-foreground shadow-xs"
                  >
                    {threadSortMode === "recent" ? (
                      <Clock size={13} strokeWidth={2} />
                    ) : (
                      <Hash size={13} strokeWidth={2} />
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
                aria-pressed={threadViewMode === "recent"}
                aria-label={isZh ? "按最近平铺" : "Recent list"}
                title={isZh ? "按最近平铺" : "Recent list"}
                onClick={() => handleChangeThreadViewMode("recent")}
                className={cn(
                  "h-6 w-6 rounded-[5px]",
                  threadViewMode === "recent"
                    ? "bg-surface text-foreground shadow-xs"
                    : "text-foreground-muted",
                )}
              >
                <List size={13} strokeWidth={2} />
              </IconButton>
              <IconButton
                variant="ghost"
                size="icon-xs"
                active={threadViewMode === "project"}
                aria-pressed={threadViewMode === "project"}
                aria-label={isZh ? "按项目与工作区分组" : "Group by project & worktree"}
                title={isZh ? "按项目与工作区分组" : "Group by project & worktree"}
                onClick={() => handleChangeThreadViewMode("project")}
                className={cn(
                  "h-6 w-6 rounded-[5px]",
                  threadViewMode === "project"
                    ? "bg-surface text-foreground shadow-xs"
                    : "text-foreground-muted",
                )}
              >
                <FolderTree size={13} strokeWidth={2} />
              </IconButton>
            </div>
            </div>
          </div>

          {agents.length > 0 ? (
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
                  className="h-6 px-2.5 text-[11px]"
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
                  <div key={group.key} className="mb-1 flex flex-col gap-0.5">
                    <div className="flex items-center gap-1 rounded-md px-1.5 py-1">
                      <UnstyledAction
                        onClick={() => toggleProjectCollapsed(group.key)}
                        className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-xs font-medium text-foreground-secondary"
                      >
                        {isCollapsed ? (
                          <ChevronRight
                            size={13}
                            strokeWidth={2}
                            className="shrink-0 text-foreground-muted"
                          />
                        ) : (
                          <ChevronDown
                            size={13}
                            strokeWidth={2}
                            className="shrink-0 text-foreground-muted"
                          />
                        )}
                        <Folder
                          size={13}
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
                            setDrawerOpen(false);
                            onNewChatInCwd(group.cwd);
                            setActiveNav("chat");
                          }}
                          aria-label={
                            isZh
                              ? `在 ${group.name} 新建对话`
                              : `New chat in ${group.name}`
                          }
                          className="h-6 w-6 shrink-0 text-foreground-muted"
                        >
                          <Plus size={13} strokeWidth={2} />
                        </IconButton>
                      ) : null}
                    </div>

                    {!isCollapsed ? (
                      <div className="flex flex-col gap-0.5 pl-2">
                        {group.worktrees.map((wt) => (
                          <div key={wt.key} className="flex flex-col gap-0.5">
                            {hasMultipleOrNamedWorktrees ? (
                              <div className="flex items-center justify-between gap-1 px-2 pt-1 pb-0.5">
                                <span className="inline-flex min-w-0 items-center gap-1 font-mono text-[10.5px] font-medium text-foreground-muted">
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
                                      setDrawerOpen(false);
                                      onNewChatInCwd(wt.cwd);
                                      setActiveNav("chat");
                                    }}
                                    aria-label={
                                      isZh
                                        ? `在 ${wt.name ?? "主工作区"} 新建对话`
                                        : `New chat in ${wt.name ?? "main"}`
                                    }
                                    className="h-5 w-5 shrink-0 text-foreground-muted"
                                  >
                                    <Plus size={12} strokeWidth={2} />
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
                className="mx-2 mt-2 justify-center text-[12.5px] text-foreground-muted"
                data-testid="precision-mobile-folded-done-toggle"
                onClick={() => setFoldedDoneThreadsShown(!foldedDoneThreadsShown)}
              >
                {formatFoldedDoneToggle(foldedDoneThreadIds.size, foldedDoneThreadsShown, isZh)}
              </Button>
            ) : null}
          </div>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col gap-1 border-t border-border-outline pt-2">
            {navItems.map(({ id, label, icon: Icon }) => {
              const current = activeNav === id;
              return (
                <NavRow
                  key={id}
                  active={current}
                  leading={<Icon size={15} strokeWidth={1.8} />}
                  onClick={() => {
                    handleSelectNav(id);
                    setDrawerOpen(false);
                  }}
                  className="min-h-[38px] text-[13.5px] font-medium"
                >
                  <span>{label}</span>
                </NavRow>
              );
            })}
          </div>
        )}

        {/* Relay status footer — shows live WLAN Direct vs Cloud Relay & opens switcher */}
        {relay ? (
          <ActionChip
            onClick={() => {
              setDrawerOpen(false);
              onRelayClick?.();
            }}
            className="flex h-10 w-full shrink-0 justify-between gap-2 rounded-lg px-2.5 text-xs shadow-xs"
          >
            <span className="inline-flex min-w-0 items-center gap-2">
              <StatusDot
                tone={relay.mode === "offline" ? "err" : "ok"}
                size="sm"
              />
              <span className="truncate font-medium text-foreground">
                {relay.machineName}
              </span>
            </span>
            <span className="shrink-0 rounded-md bg-background px-1.5 py-0.5 text-[10.5px] font-medium text-foreground-muted">
              {relay.mode === "offline"
                ? isZh
                  ? "离线"
                  : "Offline"
                : relay.mode === "direct"
                  ? isZh
                    ? "WLAN 直连"
                    : "LAN"
                  : isZh
                    ? "云端中继"
                    : "Relay"}
            </span>
          </ActionChip>
        ) : null}
        </aside>
      </SheetPopup>
    </Sheet>

    {/* Long-press / context action sheet for mobile sidebar threads (prevents accidental delete) */}
    <Sheet
      open={Boolean(threadActionTarget)}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) setThreadActionTarget(null);
      }}
    >
      <SheetPopup
        side="bottom"
        showCloseButton={false}
        data-testid="precision-mobile-thread-actions-sheet"
        className={cn(
          "flex w-full flex-col gap-2 rounded-t-2xl border-t border-border-outline bg-background p-4",
          !nativeSafeAreaHandled &&
            "pb-[max(16px,env(safe-area-inset-bottom))]",
        )}
      >
        {threadActionTarget ? (() => {
          const targetOwner = agentByTerminalId.get(threadActionTarget.id) ?? null;
          const targetTitle = cleanConversationTitle(threadActionTarget.title);
          return (
            <>
              <div className="flex items-center justify-between gap-2 pb-1">
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-semibold text-foreground">
                    {targetTitle}
                  </div>
                  <div className="truncate font-mono text-[11px] text-foreground-muted">
                    {threadActionTarget.ref}
                  </div>
                </div>
                <IconButton
                  variant="ghost"
                  size="icon-xs"
                  onClick={() => setThreadActionTarget(null)}
                  aria-label={isZh ? "关闭" : "Close"}
                >
                  <X size={15} />
                </IconButton>
              </div>

              <div className="flex flex-col gap-1.5">
                {onBranchThread && canBranch(threadActionTarget) ? (
                  <Button
                    variant="outline"
                    size="sm"
                    data-testid="precision-mobile-sheet-branch-thread-btn"
                    className="h-10 w-full justify-start gap-2.5"
                    onClick={() => {
                      const target = threadActionTarget;
                      setThreadActionTarget(null);
                      setDrawerOpen(false);
                      onBranchThread(target);
                    }}
                  >
                    <GitBranch size={15} strokeWidth={1.8} />
                    <span>{isZh ? "开支线对话" : "Open side chat"}</span>
                  </Button>
                ) : null}

                {onUnnestThread && threadForks?.has(threadActionTarget.id) && !threadForks.get(threadActionTarget.id)?.fromRun ? (
                  <Button
                    variant="outline"
                    size="sm"
                    data-testid="precision-mobile-sheet-unnest-thread-btn"
                    className="h-10 w-full justify-start gap-2.5"
                    onClick={() => {
                      const target = threadActionTarget;
                      setThreadActionTarget(null);
                      onUnnestThread(target);
                    }}
                  >
                    <CornerLeftUp size={15} strokeWidth={1.8} />
                    <span>{isZh ? "转为主对话" : "Move to main list"}</span>
                  </Button>
                ) : null}

                {!targetOwner && onAdoptThread ? (
                  <Button
                    variant="outline"
                    size="sm"
                    data-testid="precision-mobile-sheet-adopt-thread-btn"
                    className="h-10 w-full justify-start gap-2.5"
                    onClick={() => {
                      const target = threadActionTarget;
                      setThreadActionTarget(null);
                      setDrawerOpen(false);
                      onAdoptThread(target);
                    }}
                  >
                    <UserPlus size={15} strokeWidth={1.8} />
                    <span>{isZh ? "升格为智能体" : "Promote to Agent"}</span>
                  </Button>
                ) : null}

                {!targetOwner && onHandoffThread ? (
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-10 w-full justify-start gap-2.5"
                    onClick={() => {
                      const target = threadActionTarget;
                      setThreadActionTarget(null);
                      setDrawerOpen(false);
                      onHandoffThread(target);
                    }}
                  >
                    <UserCheck size={15} strokeWidth={1.8} />
                    <span>{isZh ? "交给 Agent 接管" : "Hand off to Agent"}</span>
                  </Button>
                ) : null}

                {onDeleteThread ? (
                  <Button
                    variant="outline"
                    size="sm"
                    data-testid="precision-mobile-sheet-delete-thread-btn"
                    className="h-10 w-full justify-start gap-2.5 border-danger/30 text-danger hover:bg-danger/10"
                    onClick={() => {
                      const target = threadActionTarget;
                      setThreadActionTarget(null);
                      setDeleteConfirmThread(target);
                    }}
                  >
                    <Trash2 size={15} strokeWidth={1.8} />
                    <span>
                      {isZh ? "关闭并删除对话" : "Close & delete conversation"}
                    </span>
                  </Button>
                ) : null}

                <Button
                  variant="ghost"
                  size="sm"
                  className="h-10 w-full"
                  onClick={() => setThreadActionTarget(null)}
                >
                  {isZh ? "取消" : "Cancel"}
                </Button>
              </div>
            </>
          );
        })() : null}
      </SheetPopup>
    </Sheet>

    <Dialog
      open={Boolean(deleteConfirmThread)}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) setDeleteConfirmThread(null);
      }}
      maxWidth="sm"
      data-testid="precision-mobile-delete-thread-dialog"
    >
      {deleteConfirmThread ? (
        <>
          <DialogHeader>
            <DialogTitle>
              {isZh ? "关闭并删除对话？" : "Close & delete conversation?"}
            </DialogTitle>
          </DialogHeader>
          <DialogBody className="flex flex-col gap-2 text-sm text-foreground-secondary">
            <p className="font-medium text-foreground">
              {cleanConversationTitle(
                deleteConfirmThread.title,
                formatThreadDisplayRef(deleteConfirmThread),
              )}
            </p>
            <p className="text-xs text-foreground-muted">
              {isZh
                ? "将终止该对话对应的后台会话并从列表中移除，此操作无法撤销。"
                : "This will terminate the background session and remove the conversation from your list."}
            </p>
          </DialogBody>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setDeleteConfirmThread(null)}
            >
              {isZh ? "取消" : "Cancel"}
            </Button>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              data-testid="precision-mobile-confirm-delete-thread"
              onClick={() => {
                const target = deleteConfirmThread;
                setDeleteConfirmThread(null);
                onDeleteThread?.(target);
              }}
            >
              {isZh ? "关闭并删除" : "Close & delete"}
            </Button>
          </DialogFooter>
        </>
      ) : null}
    </Dialog>

    <Dialog
      open={editOrgOpen}
      onOpenChange={(open) => {
        if (!open) setEditOrgOpen(false);
      }}
      className="max-w-[420px]"
    >
      <form
        className="flex min-h-0 flex-1 flex-col"
        onSubmit={(e) => {
          e.preventDefault();
          const next = orgNameDraft.trim();
          if (next && onRenameOrg) onRenameOrg(next);
          setEditOrgOpen(false);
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
              name={orgNameDraft.trim() || resolvedOrgName}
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
                placeholder={isZh ? "例如：Zalify / 我的总部" : "e.g. Zalify / My HQ"}
              />
            </div>
          ) : null}
        </DialogBody>
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setEditOrgOpen(false)}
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
    </>
  );

  // ── Foldable unfolded layout (680px–1024px): 56px rail + unified desktop-parity Frame Card ──
  if (isFoldable) {
    const split = calculateHingeSafeSplit(viewportWidth, {
      railWidth: FOLDABLE_RAIL_WIDTH,
      hingeWidth: 1,
    });
    const foldableShowingConversation =
      activeNav === "chat" || (activeNav === "bots" && botChatOpen);
    const showFoldableSplitStage =
      foldableShowingConversation && foldableStageOpen;

    return (
      <div
        data-testid="precision-mobile-foldable"
        data-active-nav={activeNav}
        className={cn(
          "box-border flex h-[100dvh] w-screen overflow-hidden bg-sidebar py-2 pr-2 pl-0 font-sans text-foreground",
          !nativeSafeAreaHandled &&
            "pt-[max(8px,env(safe-area-inset-top))] pb-[max(8px,env(safe-area-inset-bottom))]",
        )}
      >
        {/* 56px thumb rail on recessed sidebar chrome (matches PrecisionDesktopShell) */}
        <aside
          style={{ width: split.railWidth }}
          className="flex shrink-0 flex-col items-center justify-between bg-sidebar py-1"
        >
          <div className="flex flex-col items-center gap-2">
            <IconButton
              variant="ghost"
              size="icon-sm"
              onClick={() => setDrawerOpen(true)}
              aria-label="Open drawer"
            >
              <Menu size={18} strokeWidth={1.8} />
            </IconButton>
            {onNewChat ? (
              <IconButton
                variant="primary"
                size="icon-sm"
                onClick={onNewChat}
                aria-label={isZh ? "新对话" : "New chat"}
              >
                <Plus size={16} strokeWidth={2} />
              </IconButton>
            ) : null}
            <div className="my-1 h-px w-6 bg-border-outline" />
            {navItems.map(({ id, label, icon: Icon }) => {
              const current = activeNav === id;
              return (
                <IconButton
                  key={id}
                  variant="ghost"
                  size="icon-lg"
                  active={current}
                  data-testid={`precision-nav-${id}`}
                  onClick={() => handleSelectNav(id)}
                  aria-label={label}
                  title={label}
                  className={cn(
                    "h-10 w-10 rounded-xl border",
                    current
                      ? "border-border-outline bg-surface text-brand shadow-xs"
                      : "border-transparent text-foreground-muted",
                  )}
                >
                  <Icon size={18} strokeWidth={1.8} />
                </IconButton>
              );
            })}
          </div>
          <div className="flex flex-col items-center gap-1">
            {dockAccessory}
            <FeedbackEntryButton
              isZh={isZh}
              size="icon-lg"
              iconSize={17}
              className="h-10 w-10 rounded-xl border border-transparent text-foreground-muted"
            />
            <IconButton
              variant="ghost"
              size="icon-lg"
              active={activeNav === "settings"}
              data-testid="precision-nav-settings"
              onClick={() => setActiveNav("settings")}
              aria-label={isZh ? "设置" : "Settings"}
              title={isZh ? "设置" : "Settings"}
              className={cn(
                "h-10 w-10 rounded-xl border",
                activeNav === "settings"
                  ? "border-border-outline bg-surface text-brand shadow-xs"
                  : "border-transparent text-foreground-muted",
              )}
            >
              <Settings size={17} strokeWidth={1.8} />
              {settingsAttention ? (
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute right-1.5 top-1.5 size-1.5 rounded-full bg-brand"
                />
              ) : null}
            </IconButton>
          </div>
        </aside>

        {/* Unified single rounded Frame Card across every nav tab (matches PrecisionDesktopShell) */}
        <main
          data-testid="precision-main-panel"
          className="box-border flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-2xl border border-border-outline bg-background-secondary bg-clip-padding shadow-sm"
        >
          {activeNav === "bots" && !botChatOpen && !agentWorkspaceOpen ? (
            <PrecisionPixelOffice
              agents={agents}
              spaces={spaces}
              unifiedSpaces={unifiedSpaces}
              orgName={orgName}
              onRenameOrg={onRenameOrg}
              threads={threads}
              selectedSpaceId={activeOfficeSpaceId}
              onSelectSpace={handleSelectOfficeSpace}
              onCreateSpace={onCreateSpace}
              onMoveAgentToSpace={onMoveAgentToSpace}
              cloudSignedIn={cloudSignedIn}
              onPromoteSpaceToCloud={onPromoteSpaceToCloud}
              cloudTeamMembers={cloudTeamMembers}
              selectedAgentId={selectedAgentId}
              renderDirectChat={
                renderChat
                  ? ({ agent, threads: agentThreads }) => {
                      const resolvedThread =
                        (activeThread &&
                        agentThreads.some((t) => t.id === activeThread.id)
                          ? activeThread
                          : agentThreads[0]) ?? null;
                      return (
                        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background-secondary">
                          {agentThreads.length > 1 ? (
                            <div
                              data-testid="foldable-agent-thread-strip"
                              className="flex shrink-0 items-center gap-1.5 overflow-x-auto border-b border-border-outline bg-surface/80 px-2.5 py-1.5"
                            >
                              {agentThreads.map((rec) => {
                                const isActive = resolvedThread?.id === rec.id;
                                const label = cleanConversationTitle(
                                  rec.title,
                                  formatThreadDisplayRef(rec),
                                );
                                return (
                                  <ActionChip
                                    key={rec.id}
                                    active={isActive}
                                    onClick={() => {
                                      setSelectedAgentId(agent.id);
                                      onSelectThread(rec);
                                    }}
                                    className="h-7 max-w-[180px] shrink-0 rounded-md px-2 text-xs"
                                  >
                                    <span className="truncate">{label}</span>
                                  </ActionChip>
                                );
                              })}
                            </div>
                          ) : null}
                          <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
                            {renderChat({
                              activeThread: resolvedThread,
                              activeStageTab: shownStageTab,
                              onSelectStageTab: (tab) => {
                                if (resolvedThread) onSelectThread(resolvedThread);
                                setActiveStageTab(tab);
                                setFoldableStageOpen(true);
                                setBotChatOpen(true);
                              },
                              stageOpen: false,
                              onToggleStage: () => {
                                if (resolvedThread) onSelectThread(resolvedThread);
                                setFoldableStageOpen(true);
                                setBotChatOpen(true);
                              },
                            })}
                          </div>
                        </div>
                      );
                    }
                  : undefined
              }
              renderAgentWorkspace={renderAgentWorkspace}
              onSelectAgent={(agent) => {
                setSelectedAgentId(agent.id);
                const matched = collectAgentThreads(agent, sortedThreads)[0];
                if (matched) {
                  onSelectThread(matched);
                } else {
                  onSelectAgent?.(agent);
                }
              }}
              onOpenThread={(record) => {
                const owner = agentByTerminalId.get(record.id);
                if (owner) setSelectedAgentId(owner.id);
                onSelectThread(record);
                setAgentWorkspaceOpen(false);
                setBotChatOpen(true);
              }}
              onEnterThreadMode={() => {
                setAgentWorkspaceOpen(false);
                setBotChatOpen(true);
              }}
              onOpenAgentWorkspace={(agent) => {
                setSelectedAgentId(agent.id);
                const matched = collectAgentThreads(agent, sortedThreads)[0];
                if (matched) {
                  onSelectThread(matched);
                  setAgentWorkspaceOpen(false);
                  setBotChatOpen(true);
                } else if (renderAgentWorkspace) {
                  setAgentWorkspaceOpen(true);
                  setBotChatOpen(false);
                } else {
                  onSelectAgent?.(agent);
                  setBotChatOpen(true);
                }
              }}
              onOpenAgentChat={(agent) => {
                setSelectedAgentId(agent.id);
                const matched = sortedThreads.find(
                  (t) =>
                    t.id === agent.terminalId ||
                    agent.sessionIds?.includes(t.id),
                );
                if (matched) {
                  onSelectThread(matched);
                } else {
                  onSelectAgent?.(agent);
                }
                setAgentWorkspaceOpen(false);
                setBotChatOpen(true);
              }}
              onNewAgent={onNewAgent}
              onNewTask={onNewTask}
            />
          ) : activeNav === "bots" &&
          !botChatOpen &&
          agentWorkspaceOpen &&
          workspaceAgent &&
          renderAgentWorkspace ? (
            <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
              <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border-outline bg-surface/90 px-3 py-2">
                <Button
                  variant="ghost"
                  size="xs"
                  onClick={() => setAgentWorkspaceOpen(false)}
                  className="gap-1 px-1.5 font-semibold text-foreground-secondary hover:text-foreground"
                >
                  <ChevronLeft size={14} />
                  <span>{isZh ? "智能体团队" : "AI Team"}</span>
                </Button>
                <span className="truncate text-xs font-medium text-foreground-muted">
                  {workspaceAgent.name}
                </span>
              </div>
              <div className="min-h-0 flex-1 overflow-hidden">
                {renderAgentWorkspace({
                  agent: workspaceAgent,
                  onOpenThread: (record) => {
                    onSelectThread(record);
                    setBotChatOpen(true);
                  },
                  onEnterThreadMode: () => setBotChatOpen(true),
                })}
              </div>
            </div>
          ) : foldableShowingConversation ? (
            <div
              className="flex min-h-0 min-w-0 flex-1 overflow-hidden"
              data-testid="precision-chat-split"
            >
              <section
                style={
                  showFoldableSplitStage
                    ? { width: split.leftPaneWidth }
                    : undefined
                }
                className={cn(
                  "box-border flex min-h-0 flex-col overflow-hidden bg-background-secondary",
                  showFoldableSplitStage
                    ? "shrink-0 border-r border-border-outline"
                    : "min-w-0 flex-1",
                )}
              >
                {(() => {
                  const breadcrumbAgent =
                    (activeThread && agentByTerminalId.get(activeThread.id)) ??
                    workspaceAgent;
                  if (
                    !(
                      activeNav === "bots" &&
                      botChatOpen &&
                      breadcrumbAgent &&
                      renderAgentWorkspace
                    )
                  ) {
                    return null;
                  }
                  const chatCount = collectAgentThreads(
                    breadcrumbAgent,
                    sortedThreads,
                  ).length;
                  return (
                    <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border-outline bg-surface/90 px-3 py-2">
                      <Button
                        variant="ghost"
                        size="xs"
                        onClick={() => {
                          setSelectedAgentId(breadcrumbAgent.id);
                          setBotChatOpen(false);
                        }}
                        className="gap-1 px-1.5 font-semibold text-foreground-secondary hover:text-foreground"
                      >
                        <ChevronLeft size={14} />
                        <span>{breadcrumbAgent.name}</span>
                      </Button>
                      <Button
                        variant="outline"
                        size="xs"
                        onClick={() => {
                          setSelectedAgentId(breadcrumbAgent.id);
                          setBotChatOpen(false);
                        }}
                      >
                        {isZh
                          ? `全部对话 (${chatCount})`
                          : `All chats (${chatCount})`}
                      </Button>
                    </div>
                  );
                })()}
                {renderChat?.({
                  activeThread,
                  activeStageTab: shownStageTab,
                  onSelectStageTab: handleOpenStageTab,
                  stageOpen: foldableStageOpen,
                  onToggleStage: () => setFoldableStageOpen((prev) => !prev),
                })}
              </section>
              {showFoldableSplitStage ? (
                <section
                  className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background-secondary"
                  aria-label="Live stage"
                  data-testid="precision-live-stage"
                >
                  <div className="box-border flex h-12 shrink-0 items-center justify-between gap-1 bg-transparent px-3">
                    <Tabs
                      value={shownStageTab}
                      onValueChange={(val) =>
                        setActiveStageTab(val as PrecisionStageTab)
                      }
                      className="min-w-0"
                    >
                      <TabsList size="sm" className="max-w-full overflow-x-auto">
                        {stageTabs.map((tab) => (
                          <TabsTab
                            key={tab.id}
                            value={tab.id}
                            className="h-7 px-2.5 text-xs"
                          >
                            {tab.label}
                          </TabsTab>
                        ))}
                      </TabsList>
                    </Tabs>
                    <IconButton
                      variant="ghost"
                      size="icon-xs"
                      onClick={() => setFoldableStageOpen(false)}
                      aria-label={isZh ? "收起右侧面板" : "Collapse stage"}
                    >
                      <X size={14} strokeWidth={1.8} />
                    </IconButton>
                  </div>
                  <div className="-mx-px -mb-px flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-t-xl border-t border-border-outline bg-surface bg-clip-padding shadow-[0_-1px_2px_rgb(0_0_0/0.02)]">
                    {renderStageBody()}
                  </div>
                </section>
              ) : null}
            </div>
          ) : (
            <div
              className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
              data-testid={`precision-view-${activeNav}`}
            >
              {activeNav === "tasks"
                ? renderMultiList?.({
                    activeThread,
                    onOpenThread: (id) => {
                      const matched = sortedThreads.find(
                        (r) => r.id === id || r.ref === id,
                      );
                      if (matched) onSelectThread(matched);
                      setActiveNav("chat");
                    },
                  })
                : activeNav === "docs"
                  ? renderTaskDoc?.({ mode: "doc", activeThread, surface: "nav" })
                  : activeNav === "files"
                    ? renderFiles?.({
                        activeThread,
                        surface: "nav",
                        onOpenThread: openThreadFromNav,
                      })
                    : renderSettings?.({ onClose: () => setActiveNav("chat") })}
            </div>
          )}
        </main>

        {drawerOverlay}
        {exitHintToast}
      </div>
    );
  }

  // ── Phone layout (< 680px): Top bar + active view + 5-tab bottom bar ─────
  const showingBotsWorkspace =
    activeNav === "bots" &&
    agentWorkspaceOpen &&
    !botChatOpen &&
    Boolean(workspaceAgent && renderAgentWorkspace);
  const showingBotsRoster =
    activeNav === "bots" && !botChatOpen && !showingBotsWorkspace;
  const showingConversation =
    activeNav === "chat" || (activeNav === "bots" && botChatOpen);
  // Tasks and Artifacts each own their own compact 2-row Coss header on phone
  // (mode/list switcher + actions, then search/controls), so omit the redundant
  // outer "☰ 任务 / 产出" top bar.
  // An Agent's page owns its header too (back button, name, profile actions).
  const hidePhoneTopBar =
    activeNav === "tasks" ||
    activeNav === "docs" ||
    showingBotsWorkspace ||
    // An artifact preview in full screen, which has its own toolbar
    (showingConversation && phoneDockHidden);

  // On iOS WKWebView / mobile Safari, `100dvh` does not shrink when the soft
  // keyboard opens; instead iOS pans the visual viewport, pushing the header
  // behind the status bar. Binding the shell to `visualViewport` keeps the
  // header pinned under the status bar and the composer flush above the keyboard.
  const phoneViewportStyle =
    !nativeSafeAreaHandled && visualViewport && visualViewport.height > 0
      ? ({
          position: "fixed",
          left: 0,
          right: 0,
          top: visualViewport.offsetTop,
          height: visualViewport.height,
        } as const)
      : undefined;

  return (
    <div
      data-testid="precision-mobile-phone"
      data-keyboard-open={keyboardOpen ? "" : undefined}
      style={phoneViewportStyle}
      className="relative flex h-[100dvh] w-screen flex-col overflow-hidden bg-surface font-sans text-foreground"
    >
      {/* Safe-area top bar (hidden on Tasks where CloudMultiListView owns the top chrome) */}
      {!hidePhoneTopBar ? (
      <header
        className={cn(
          "box-border flex shrink-0 items-center justify-between gap-2 border-b border-border-outline bg-background px-3 py-2",
          !nativeSafeAreaHandled && "pt-[max(8px,env(safe-area-inset-top))]",
        )}
      >
        <div className="flex min-w-0 items-center gap-2">
          {activeNav === "bots" && (botChatOpen || showingBotsWorkspace) ? (
            <IconButton
              variant="ghost"
              size="icon-sm"
              onClick={() => {
                setBotChatOpen(false);
                setAgentWorkspaceOpen(false);
              }}
              aria-label={isZh ? "返回智能体列表" : "Back to Agents"}
              data-testid="precision-mobile-bots-back-btn"
            >
              <ChevronLeft size={19} strokeWidth={2} />
            </IconButton>
          ) : (
            <IconButton
              variant="ghost"
              size="icon-sm"
              onClick={() => setDrawerOpen(true)}
              aria-label={isZh ? "打开侧边栏" : "Open menu"}
              data-testid="precision-mobile-menu-btn"
            >
              <Menu size={18} strokeWidth={1.8} />
            </IconButton>
          )}
          <div className="flex min-w-0 items-center gap-2">
            {showingConversation && activeAgent ? (
              <AgentAvatarBadge agent={activeAgent} size="xs" />
            ) : showingBotsWorkspace && workspaceAgent ? (
              <AgentAvatarBadge agent={workspaceAgent} size="xs" />
            ) : null}
            {(() => {
              const mobileThreadTitle = activeThread
                ? cleanConversationTitle(
                    activeThread.title,
                    formatThreadDisplayRef(activeThread),
                  )
                : "";
              const mobileHasDistinctTitle = Boolean(
                showingConversation &&
                  activeAgent &&
                  mobileThreadTitle &&
                  mobileThreadTitle.trim().toLowerCase() !==
                    activeAgent.name.trim().toLowerCase(),
              );
              // A side chat: its short title, and where it came from underneath
              const sideChatLink =
                showingConversation && activeThread
                  ? threadForks?.get(activeThread.id)
                  : undefined;
              if (sideChatLink?.kind === "branch") {
                const parent = sortedThreads.find((r) => r.id === sideChatLink.parentId);
                const parentTitle = parent
                  ? cleanConversationTitle(parent.title, formatThreadDisplayRef(parent))
                  : "";
                return (
                  <div className="flex min-w-0 flex-col justify-center">
                    <span
                      data-testid="precision-mobile-header-thread-title"
                      className="truncate text-[13.5px] font-semibold leading-tight text-foreground"
                    >
                      {mobileThreadTitle}
                    </span>
                    <span
                      data-testid="precision-mobile-header-side-chat-origin"
                      className="truncate text-[11px] leading-tight text-foreground-muted"
                    >
                      {isZh ? "支线" : "Side chat"}
                      {parentTitle ? ` · ${isZh ? "来自" : "from"} ${parentTitle}` : ""}
                    </span>
                  </div>
                );
              }
              if (showingConversation && activeAgent && mobileHasDistinctTitle) {
                return (
                  <div className="flex min-w-0 flex-col justify-center">
                    <span
                      data-testid="precision-mobile-header-thread-title"
                      className="truncate text-[13.5px] font-semibold leading-tight text-foreground"
                    >
                      {mobileThreadTitle}
                    </span>
                    <span
                      data-testid="precision-mobile-header-agent-name"
                      className="truncate text-[11px] leading-tight text-foreground-muted"
                    >
                      {activeAgent.name}
                    </span>
                  </div>
                );
              }
              return (
                <span className="truncate text-sm font-semibold text-foreground">
                  {showingBotsRoster
                    ? `${isZh ? "智能体" : "Agents"}${scopedAgents.length > 0 ? ` (${scopedAgents.length})` : ""}`
                    : showingBotsWorkspace
                      ? workspaceAgent?.name ?? (isZh ? "智能体" : "Agent")
                      : showingConversation
                        ? activeAgent?.name ??
                          (mobileThreadTitle || "Offdesk")
                        : activeNav === "files"
                          ? isZh
                            ? "电脑"
                            : "Computer"
                          : isZh
                            ? "设置"
                            : "Settings"}
                </span>
              );
            })()}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {/* One button on phones, so the title keeps its room: every action is in the menu */}
          {showingConversation ? (
            <DropdownMenu>
              <MenuTrigger
                render={
                  <IconButton
                    variant="outline"
                    size="icon-sm"
                    aria-label={isZh ? "更多对话操作" : "More chat actions"}
                    title={isZh ? "更多对话操作" : "More chat actions"}
                    data-testid="precision-mobile-header-more-menu"
                  />
                }
              >
                <MoreHorizontal size={16} strokeWidth={1.85} />
              </MenuTrigger>
              <MenuPopup align="end">
                <MenuItem
                  data-testid="precision-mobile-header-terminal-item"
                  onClick={() => handleOpenStageTab("terminal")}
                >
                  <Terminal size={14} />
                  <span>{isZh ? "打开终端" : "Open terminal"}</span>
                </MenuItem>
                {activeAgent && renderAgentDossier ? (
                  <MenuItem
                    data-testid="precision-mobile-header-profile-item"
                    onClick={() => handleOpenStageTab("agent")}
                  >
                    <SlidersHorizontal size={14} />
                    <span>{isZh ? "档案与记忆" : "Profile"}</span>
                  </MenuItem>
                ) : null}
                {activeThread ? (
                  <>
                    <ChatMenuItems
                      thread={activeThread}
                      isZh={isZh}
                      onSwitchThreadRuntime={onSwitchThreadRuntime}
                      onReloadThread={onReloadThread}
                      reloadAvailabilityFor={reloadAvailabilityFor}
                      onBranchThread={onBranchThread}
                    />
                    {onUnnestThread && threadForks?.has(activeThread.id) && !threadForks.get(activeThread.id)?.fromRun ? (
                      <MenuItem
                        data-testid="precision-mobile-header-unnest-thread"
                        onClick={() => onUnnestThread(activeThread)}
                      >
                        <CornerLeftUp size={14} />
                        <span>{isZh ? "转为主对话" : "Move to main list"}</span>
                      </MenuItem>
                    ) : null}
                    {!activeAgent && onAdoptThread ? (
                      <MenuItem
                        data-testid="precision-mobile-header-adopt-thread"
                        onClick={() => onAdoptThread(activeThread)}
                      >
                        <UserPlus size={14} />
                        <span>{isZh ? "升格为智能体" : "Promote to Agent"}</span>
                      </MenuItem>
                    ) : null}
                    {!activeAgent && onHandoffThread ? (
                      <MenuItem onClick={() => onHandoffThread(activeThread)}>
                        <UserCheck size={14} />
                        <span>{isZh ? "交给 Agent 接管" : "Hand off to Agent"}</span>
                      </MenuItem>
                    ) : null}
                    {onDeleteThread ? (
                      <>
                        <MenuSeparator />
                        <MenuItem
                          variant="destructive"
                          onClick={() => setDeleteConfirmThread(activeThread)}
                        >
                          <Trash2 size={14} />
                          <span>{isZh ? "关闭并删除对话" : "Close & delete chat"}</span>
                        </MenuItem>
                      </>
                    ) : null}
                  </>
                ) : null}
              </MenuPopup>
            </DropdownMenu>
          ) : null}
        </div>
      </header>
      ) : null}

      {/* Main view */}
      <main
        ref={phoneMainRef}
        className={cn(
          "flex min-h-0 flex-1 flex-col overflow-hidden",
          // Without the dock, the view keeps the home indicator clear itself
          phoneDockHidden &&
            !keyboardOpen &&
            !nativeSafeAreaHandled &&
            "pb-[env(safe-area-inset-bottom)]",
          hidePhoneTopBar && "bg-background-secondary",
          hidePhoneTopBar &&
            !nativeSafeAreaHandled &&
            "pt-[max(8px,env(safe-area-inset-top))]",
        )}
      >
        {showingBotsWorkspace && workspaceAgent && renderAgentWorkspace ? (
          renderAgentWorkspace({
            agent: workspaceAgent,
            onBack: () => {
              setBotChatOpen(false);
              setAgentWorkspaceOpen(false);
            },
            onOpenThread: (record) => {
              onSelectThread(record);
              setBotChatOpen(true);
            },
            onEnterThreadMode: () => setBotChatOpen(true),
          })
        ) : showingBotsRoster ? (
          <div
            className="flex min-h-0 flex-1 flex-col overflow-hidden bg-surface"
            data-testid="precision-mobile-bots-page"
          >
            <PrecisionPixelOffice
              compact
              agents={agents}
              spaces={spaces}
              unifiedSpaces={unifiedSpaces}
              orgName={orgName}
              onRenameOrg={onRenameOrg}
              threads={threads}
              selectedSpaceId={activeOfficeSpaceId}
              onSelectSpace={handleSelectOfficeSpace}
              onCreateSpace={onCreateSpace}
              onMoveAgentToSpace={onMoveAgentToSpace}
              cloudSignedIn={cloudSignedIn}
              onPromoteSpaceToCloud={onPromoteSpaceToCloud}
              cloudTeamMembers={cloudTeamMembers}
              onOpenAgentWorkspace={(agent) => {
                setSelectedAgentId(agent.id);
                const matched = collectAgentThreads(agent, sortedThreads)[0];
                if (matched) {
                  onSelectThread(matched);
                  setAgentWorkspaceOpen(false);
                  setBotChatOpen(true);
                } else if (renderAgentWorkspace) {
                  setAgentWorkspaceOpen(true);
                  setBotChatOpen(false);
                } else {
                  onSelectAgent?.(agent);
                  setBotChatOpen(true);
                }
              }}
              onOpenAgentChat={(agent) => {
                setSelectedAgentId(agent.id);
                const matched = sortedThreads.find(
                  (t) =>
                    t.id === agent.terminalId ||
                    agent.sessionIds?.includes(t.id),
                );
                if (matched) {
                  onSelectThread(matched);
                } else {
                  onSelectAgent?.(agent);
                }
                setAgentWorkspaceOpen(false);
                setBotChatOpen(true);
              }}
              onNewAgent={onNewAgent}
              onNewTask={onNewTask}
            />
          </div>
        ) : showingConversation
          ? renderChat?.({
              activeThread,
              activeStageTab: shownStageTab,
              onSelectStageTab: handleOpenStageTab,
              stageOpen: false,
              onToggleStage: () => setStageSheetOpen(true),
              hideHeader: true,
            })
          : activeNav === "tasks"
            ? renderMultiList?.({
                activeThread,
                onOpenThread: (id) => {
                  const matched = sortedThreads.find((r) => r.id === id || r.ref === id);
                  if (matched) onSelectThread(matched);
                  setActiveNav("chat");
                },
              })
            : activeNav === "docs"
              ? renderTaskDoc?.({ mode: "doc", activeThread, surface: "nav" })
              : activeNav === "files"
                ? renderFiles?.({
                    activeThread,
                    surface: "stage",
                    onOpenThread: openThreadFromNav,
                  })
                : renderSettings?.({ onClose: () => setActiveNav("chat") })}
      </main>

      {/* Floating 5-tab dock (a doc's canvas and the iOS keyboard hide it) */}
      {!phoneDockHidden && !keyboardOpen ? (
        <nav
          ref={dockRef}
          aria-label="Mobile navigation"
          data-testid="precision-mobile-dock"
          data-floating={dockFloats ? "" : undefined}
          className={cn(
            "shrink-0 px-3 pt-1.5",
            dockFloats && "pointer-events-none absolute inset-x-0 bottom-0 z-20",
            nativeSafeAreaHandled
              ? "pb-2.5"
              : "pb-[max(10px,env(safe-area-inset-bottom))]",
          )}
        >
          {dockAccessory ? (
            <div className="pointer-events-auto mx-auto flex max-w-md justify-end pb-1.5">
              {dockAccessory}
            </div>
          ) : null}
          <div className="pointer-events-auto mx-auto grid max-w-md grid-cols-5 gap-0.5 rounded-full border bg-popover/88 p-1 not-dark:bg-clip-padding shadow-lg/5 backdrop-blur-xl dark:bg-input/32">
            {navItems.map(({ id, label, icon: Icon }) => {
              const active = activeNav === id;
              return (
                <UnstyledAction
                  key={id}
                  data-testid={`precision-nav-${id}`}
                  data-active={active ? "" : undefined}
                  aria-current={active ? "page" : undefined}
                  onClick={() => handleSelectNav(id)}
                  className={cn(
                    "flex h-12 min-w-0 flex-col items-center justify-center gap-1 rounded-full text-[11px] leading-none font-medium transition-colors",
                    active
                      ? "bg-accent text-foreground"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  <span
                    className={cn("flex size-5 items-center justify-center", active && "text-primary")}
                  >
                    <Icon size={19} strokeWidth={active ? 2 : 1.75} />
                  </span>
                  <span className="max-w-full truncate px-1">{label}</span>
                </UnstyledAction>
              );
            })}
          </div>
        </nav>
      ) : null}

      {/* Phone Stage Bottom Sheet backed by official Coss UI Sheet */}
      <Sheet open={stageSheetOpen} onOpenChange={setStageSheetOpen}>
        <SheetPopup
          side="bottom"
          showCloseButton={false}
          data-testid="precision-mobile-stage-sheet"
          className={cn(
            "flex h-[82vh] w-full flex-col overflow-hidden rounded-t-2xl border-t border-border-outline bg-background p-0",
            !nativeSafeAreaHandled && "pb-[env(safe-area-inset-bottom)]",
          )}
        >
            <div className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-border-outline px-3">
              <Tabs
                value={shownStageTab}
                onValueChange={(val) =>
                  setActiveStageTab(val as PrecisionStageTab)
                }
                className="min-w-0"
              >
                <TabsList size="sm" className="max-w-full overflow-x-auto">
                  {stageTabs.map((tab) => (
                    <TabsTab
                      key={tab.id}
                      value={tab.id}
                      className="h-7 px-2.5 text-xs"
                    >
                      {tab.label}
                    </TabsTab>
                  ))}
                </TabsList>
              </Tabs>
              <IconButton
                variant="ghost"
                size="icon-xs"
                onClick={() => setStageSheetOpen(false)}
                aria-label={isZh ? "关闭" : "Close"}
              >
                <X size={15} />
              </IconButton>
            </div>
            <div className="min-h-0 flex-1 overflow-hidden bg-surface">
              {renderStageBody()}
            </div>
        </SheetPopup>
      </Sheet>

      {drawerOverlay}
      {exitHintToast}
    </div>
  );
}

export default PrecisionMobileShell;
