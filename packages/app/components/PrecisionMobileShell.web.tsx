import { useHubPref } from "@/lib/useHubPref";
import { AgentPortrait } from "./AgentPortrait.web";
import { BotDueStatusLine } from "./BotDueStatusLine.web";
import { buildBotSidebarTooltip } from "@/lib/botDueStatus";
import React, { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  ArrowRight,
  CheckSquare,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  CopyPlus,
  Folder,
  FolderTree,
  GitBranch,
  GitFork,
  Hash,
  Inbox,
  List,
  Menu,
  MessageSquare,
  MoreHorizontal,
  Maximize2,
  Minimize2,
  PanelLeftClose,
  PanelLeftOpen,
  Terminal,
  Pencil,
  Pin,
  PinOff,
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
  Check,
  FolderInput,
  FolderMinus,
  FolderPlus,
} from "lucide-react";
import type { ChatReloadAvailability } from "@/lib/chatReload";
import type { LocalAgentTaskRecord, SpaceInfo } from "@offdesk/shared";
import type { BotGroupSummary } from "@/lib/botGroupsApi";
import type { CloudTeamMember } from "@/lib/cloudClient";
import {
  buildImInboxRows,
  computeImInboxCounts,
} from "@/lib/imInboxModel";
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
import {
  filterAgentsForFocusMode,
  isAgentPinned,
  pickNextAttentionThread,
  resolvePinnedThreadEntries,
  summarizeAttentionTargets,
  type ResolvedPinnedThreadEntry,
} from "@/lib/pinnedUnreadFocus";
import { useCloudInvitations } from "@/lib/cloudInvitations";
import type { ThreadLiveActivity } from "@/lib/threadLiveActivity";
import {
  EMPTY_THREAD_FORKS,
  canBranch,
  derivedThreadCount,
  derivedThreadTree,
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
import { useLongPress } from "@/lib/useLongPress";
import { nativePadsSafeArea, usePhoneKeyboardOpen } from "@/lib/usePhoneKeyboardOpen";
import { isIosWebKit } from "@/lib/iosFocusZoom";
import {
  calculateHingeSafeSplit,
  resolveMobileFormFactor,
} from "@/lib/mobileFormFactor";
import {
  useMobileBackHandler,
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
  stageTabLabel,
  visibleStageTabs,
} from "./PrecisionDesktopShell.web";
import {
  ActionChip,
  ActionSheet,
  ActionSheetItem,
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
  SearchInput,
  PageFrameProvider,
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
import { PhoneChatBack } from "./PrecisionChatTitle.web";
import { AgentAvatarBadge } from "./PrecisionAgentDialogs.web";
import { ChatMenuItems } from "./PrecisionChatMenuItems.web";
import {
  WorkspaceLogoPicker,
  WorkspaceSquareLogo,
} from "./PrecisionWorkspaceLogo.web";
import { PrecisionAccountMenu } from "./PrecisionAccountMenu.web";
import { PrecisionAgentList } from "./PrecisionAgentList.web";
import { InboxSegments } from "./PrecisionInboxParts.web";
import { MAIN_NAV_ITEMS, MainNavButton, isMainNavActive } from "./PrecisionMainNav.web";
import {
  PrecisionMobileInbox,
  type MobileInboxRowActions,
} from "./PrecisionMobileInbox.web";

type MobileImMode = "inbox" | "classic";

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
  /** Start a new session for a specific Agent directly from the foldable/phone Agent tree. */
  onStartAgentThread?: (
    agent: PrecisionAgentMember,
  ) => Promise<LocalAgentTaskRecord | null | void> | void;
  agents?: readonly PrecisionAgentMember[];
  botGroups?: readonly BotGroupSummary[];
  activeBotGroupId?: string | null;
  onSelectBotGroup?: (group: BotGroupSummary) => void;
  /** "classic" is the view before the redesign; nothing in the app opens it any more. */
  defaultImMode?: MobileImMode;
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
  /** Fork a Bot's clone session into a brand-new independent Agent (Bot). */
  onForkThreadToBot?: (
    record: LocalAgentTaskRecord,
    sourceAgent: PrecisionAgentMember,
  ) => void;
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
    /** Expands the chat over the list, on a foldable. */
    expandControl?: ReactNode;
  }) => ReactNode;
  /** The open conversation's title for the phone's top bar. */
  renderChatTitle?: (ctx: {
    activeThread: LocalAgentTaskRecord;
    onShowSummary: () => void;
  }) => ReactNode;
  /** The side panel's 摘要 tab. */
  renderChatSummary?: (ctx: { activeThread: LocalAgentTaskRecord }) => ReactNode;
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
    onNewTask?: () => void;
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
  onStartAgentThread,
  agents = [],
  botGroups = [],
  activeBotGroupId = null,
  onSelectBotGroup,
  defaultImMode,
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
  onForkThreadToBot,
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
  renderChatTitle,
  renderChatSummary,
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
  const pinnedThreadIds = useOdkUiStore((s) => s.pinnedThreadIds);
  const togglePinThread = useOdkUiStore((s) => s.togglePinThread);
  const pinnedThreadSet = useMemo(
    () => new Set(pinnedThreadIds),
    [pinnedThreadIds],
  );
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [phoneSpaceSwitcherOpen, setPhoneSpaceSwitcherOpen] = useState(false);
  const mobileImMode: MobileImMode = defaultImMode ?? "inbox";
  const [phoneInboxChatOpen, setPhoneInboxChatOpen] = useState(false);
  // The search field over the message or agent list
  const [listSearchOpen, setListSearchOpen] = useState(false);
  const [agentQuery, setAgentQuery] = useState("");
  const closeListSearch = useCallback(() => {
    setListSearchOpen(false);
    setAgentQuery("");
  }, []);
  /** An agent long-pressed in 智能体: what can be done with it. */
  const [agentActionTarget, setAgentActionTarget] = useState<PrecisionAgentMember | null>(null);
  const jumpToNextUnread = useOdkUiStore((s) => s.jumpToNextUnread);
  const [mobileAgentsFocusOnly, setMobileAgentsFocusOnly] = useState(false);
  const [phoneBotsSearchOpen, setPhoneBotsSearchOpen] = useState(false);
  useEffect(() => {
    if (activeNav !== "bots") {
      setPhoneBotsSearchOpen(false);
    }
  }, [activeNav]);
  // Foldable focus-mode collapse state: false = [Left List | Right Chat], true = full-width Chat
  const [foldableListCollapsed, setFoldableListCollapsed] = useState(false);
  // Per-Agent expandable session tree state (matches PC sidebar tree on Foldable & Phone)
  const [expandedAgentIds, setExpandedAgentIds] = useState<
    Record<string, boolean>
  >({});
  const foldableArtifactSplitOpen = useOdkUiStore(
    (s) => s.foldableArtifactSplitCount > 0,
  );

  const handleStartAgentSession = useCallback(
    async (agent: PrecisionAgentMember) => {
      if (!onStartAgentThread) return;
      setSelectedAgentId(agent.id);
      setExpandedAgentIds((prev) => ({ ...prev, [agent.id]: true }));
      const created = await onStartAgentThread(agent);
      if (created) {
        onSelectThread(created);
        setAgentWorkspaceOpen(false);
        setBotChatOpen(true);
        setDrawerOpen(false);
      }
    },
    [onSelectThread, onStartAgentThread, setSelectedAgentId],
  );
  const [threadActionTarget, setThreadActionTarget] =
    useState<LocalAgentTaskRecord | null>(null);
  const [deleteConfirmThread, setDeleteConfirmThread] =
    useState<LocalAgentTaskRecord | null>(null);
  /** Set along with the target when an inbox row was long-pressed */
  const [inboxRowActions, setInboxRowActions] =
    useState<MobileInboxRowActions | null>(null);
  const [pickingFolder, setPickingFolder] = useState(false);
  const threadActionsOpen = threadActionTarget !== null || inboxRowActions !== null;
  const openThreadActionSheet = useCallback((rec: LocalAgentTaskRecord) => {
    setPickingFolder(false);
    setInboxRowActions(null);
    setThreadActionTarget(rec);
  }, []);
  const openInboxRowActionSheet = useCallback((actions: MobileInboxRowActions) => {
    setPickingFolder(false);
    setInboxRowActions(actions);
    setThreadActionTarget(actions.thread);
  }, []);
  const closeThreadActionSheet = useCallback(() => {
    setThreadActionTarget(null);
    setInboxRowActions(null);
  }, []);
  const bindThreadPress = useLongPress(openThreadActionSheet);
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

  const nativeSafeAreaHandled = nativePadsSafeArea();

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
  const unreadAgentCount = useMemo(
    () =>
      scopedAgents.reduce(
        (sum, a) => sum + (a.unread || (a.waitingCount ?? 0) > 0 ? 1 : 0),
        0,
      ),
    [scopedAgents],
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
  const canShowAgentsFocusFilter =
    pinnedEntries.length > 0 || unreadAgentCount > 0;
  const effectiveAgentsFocusOnly =
    mobileAgentsFocusOnly && canShowAgentsFocusFilter;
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
  const mobileVisibleAgents = useMemo(
    () =>
      effectiveAgentsFocusOnly
        ? filterAgentsForFocusMode({
            agents: mobileFilteredAgents,
            pinnedThreadIds,
          })
        : mobileFilteredAgents,
    [effectiveAgentsFocusOnly, mobileFilteredAgents, pinnedThreadIds],
  );
  const mobileBotGroups = useMemo(
    () =>
      mobileIsGroupedBotList && !effectiveAgentsFocusOnly
        ? groupAgentsForSidebar(mobileVisibleAgents, {
            groupOrder: mobileBotGroupOrder,
            isZh,
          })
        : [],
    [
      mobileIsGroupedBotList,
      effectiveAgentsFocusOnly,
      mobileVisibleAgents,
      mobileBotGroupOrder,
      isZh,
    ],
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
  const scopedBotGroups = useMemo(() => {
    if (!activeSpaceObj) return botGroups;
    const allowedIds = new Set<string>(
      [
        activeSpaceObj.id,
        activeSpaceObj.localSpaceId,
        activeSpaceObj.cloudListId,
      ].filter((v): v is string => Boolean(v)),
    );
    return botGroups.filter((g) => !g.space_id || allowedIds.has(g.space_id));
  }, [activeSpaceObj, botGroups]);
  const imInboxRows = useMemo(
    () =>
      buildImInboxRows({
        threads: regularThreads,
        agents: scopedAgents,
        botGroups: scopedBotGroups,
        pinnedThreadIds,
        threadLiveActivityById,
        isZh,
      }),
    [
      regularThreads,
      scopedAgents,
      scopedBotGroups,
      pinnedThreadIds,
      threadLiveActivityById,
      isZh,
    ],
  );
  const imInboxCounts = useMemo(() => computeImInboxCounts(imInboxRows), [imInboxRows]);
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
  const threadActionOwner = threadActionTarget
    ? (agentByTerminalId.get(threadActionTarget.id) ?? null)
    : null;
  const threadActionPinId = threadActionTarget?.id ?? inboxRowActions?.pinId ?? null;
  const threadActionFolders = inboxRowActions?.folders ?? null;
  const threadActionFolderName = threadActionFolders?.items.find(
    (f) => f.id === threadActionFolders.assignedId,
  )?.name;

  const attentionSummary = useMemo(
    () =>
      summarizeAttentionTargets({
        pinnedEntries,
        agents: scopedAgents,
        threads: regularThreads,
        threadLiveActivityById,
      }),
    [pinnedEntries, scopedAgents, regularThreads, threadLiveActivityById],
  );
  const nextAttention = useMemo(
    () =>
      pickNextAttentionThread({
        pinnedEntries,
        agents: scopedAgents,
        threads: regularThreads,
        threadLiveActivityById,
        activeThreadId: activeThread?.id ?? null,
      }),
    [
      pinnedEntries,
      scopedAgents,
      regularThreads,
      threadLiveActivityById,
      activeThread?.id,
    ],
  );

  const handleOpenThreadTarget = useCallback(
    (
      thread: LocalAgentTaskRecord,
      ownerAgent?: PrecisionAgentMember | null,
    ) => {
      const resolvedOwner =
        ownerAgent ?? agentByTerminalId.get(thread.id) ?? null;
      setSelectedAgentId(resolvedOwner ? resolvedOwner.id : null);
      onSelectThread(thread);
      setDrawerOpen(false);
      setAgentWorkspaceOpen(false);
      if (isFoldable) {
        setBotChatOpen(false);
        if (activeNav !== "chat" && activeNav !== "bots") {
          setActiveNav("chat");
        }
      } else if (activeNav === "bots" && resolvedOwner) {
        setBotChatOpen(true);
      } else {
        setActiveNav("chat");
        setBotChatOpen(false);
        setPhoneInboxChatOpen(true);
      }
    },
    [
      activeNav,
      agentByTerminalId,
      isFoldable,
      onSelectThread,
      setActiveNav,
      setSelectedAgentId,
    ],
  );

  const handleOpenPinnedEntry = useCallback(
    (entry: ResolvedPinnedThreadEntry) => {
      handleOpenThreadTarget(entry.thread, entry.ownerAgent);
    },
    [handleOpenThreadTarget],
  );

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

  const handleSelectInboxThread = useCallback(
    (rec: LocalAgentTaskRecord) => {
      const owner = agentByTerminalId.get(rec.id) ?? null;
      setSelectedAgentId(owner ? owner.id : null);
      onSelectThread(rec);
      setDrawerOpen(false);
      setAgentWorkspaceOpen(false);
      setBotChatOpen(false);
      setPhoneInboxChatOpen(true);
    },
    [agentByTerminalId, onSelectThread, setSelectedAgentId],
  );

  const handleSelectInboxAgent = useCallback(
    (agent: PrecisionAgentMember) => {
      setSelectedAgentId(agent.id);
      const matched = resolveAgentPrimaryThread(agent, sortedThreads);
      if (matched) {
        onSelectThread(matched);
      } else {
        onSelectAgent?.(agent);
      }
      setDrawerOpen(false);
      setAgentWorkspaceOpen(false);
      setBotChatOpen(false);
      setPhoneInboxChatOpen(true);
    },
    [onSelectAgent, onSelectThread, setSelectedAgentId, sortedThreads],
  );

  const handleSelectInboxBotGroup = useCallback(
    (group: BotGroupSummary) => {
      onSelectBotGroup?.(group);
      setDrawerOpen(false);
      setAgentWorkspaceOpen(false);
      setBotChatOpen(false);
      setPhoneInboxChatOpen(true);
    },
    [onSelectBotGroup],
  );

  const openThreadFromList = (rec: LocalAgentTaskRecord) => {
    onSelectThread(rec);
    setActiveNav("chat");
    setPhoneInboxChatOpen(true);
    setDrawerOpen(false);
  };
  const openThreadActions = (rec: LocalAgentTaskRecord, e: React.MouseEvent) => {
    e.preventDefault();
    openThreadActionSheet(rec);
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
          {...bindThreadPress(rec, () => openThreadFromList(rec))}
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
  const hasPhoneInboxEntries =
    sortedThreads.length > 0 || agents.length > 0 || scopedBotGroups.length > 0;
  const showingPhoneInbox =
    !isFoldable &&
    activeNav === "chat" &&
    mobileImMode === "inbox" &&
    hasPhoneInboxEntries &&
    !phoneInboxChatOpen;
  const showingPhoneInboxChat =
    !isFoldable &&
    activeNav === "chat" &&
    mobileImMode === "inbox" &&
    hasPhoneInboxEntries &&
    phoneInboxChatOpen;
  const phoneShowsComposer =
    (activeNav === "chat" && !showingPhoneInbox) ||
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

  // An output opens over the chat, so the phone's panel makes way for it
  const artifactRequest = useOdkUiStore((s) => s.chatArtifactRequest);
  useEffect(() => {
    if (artifactRequest) setStageSheetOpen(false);
  }, [artifactRequest]);

  const hasStageProfile = Boolean(activeAgent && renderAgentDossier);
  const shownStageTab = effectiveStageTab(activeStageTab, hasStageProfile, false);

  const renderStageBody = () => {
    switch (shownStageTab) {
      case "summary":
        return activeThread ? (renderChatSummary?.({ activeThread }) ?? null) : null;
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

  const stageTabs = visibleStageTabs(shownStageTab, hasStageProfile, false).map(
    (id) => ({ id, label: stageTabLabel(id, isZh) }),
  );

  const handleSelectNav = useCallback(
    (nav: PrecisionPrimaryView) => {
      if (nav === "chat" && activeNav === "chat" && phoneInboxChatOpen) {
        setPhoneInboxChatOpen(false);
        return;
      }
      if (nav === "chat" && activeNav === "chat" && mobileImMode === "inbox") {
        jumpToNextUnread();
        return;
      }
      closeListSearch();
      setActiveNav(nav);
      setPhoneInboxChatOpen(false);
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
    [
      activeNav,
      closeListSearch,
      jumpToNextUnread,
      mobileImMode,
      phoneInboxChatOpen,
      setActiveNav,
    ],
  );

  const handleSelectListSegment = (next: "chat" | "bots") => {
    if (next === activeNav) return;
    handleSelectNav(next);
  };

  const openThreadFromNav = (id: string) => {
    const matched = sortedThreads.find((r) => r.id === id || r.ref === id);
    if (matched) onSelectThread(matched);
    setActiveNav("chat");
    setPhoneInboxChatOpen(true);
  };

  const chatAttentionCount = Math.max(
    imInboxCounts.totalAttention,
    attentionSummary.total,
  );

  // What the back button of an open conversation says is waiting in the list
  const otherAttentionCount = useMemo(
    () => computeImInboxCounts(imInboxRows.filter((r) => r.id !== activeThread?.id)).totalAttention,
    [activeThread?.id, imInboxRows],
  );

  const navItems: {
    id: "chat" | "bots" | "tasks" | "docs" | "files";
    label: string;
    icon: React.ComponentType<{ size?: number; strokeWidth?: number }>;
    attentionCount?: number;
  }[] = [
    {
      id: "chat",
      label: isZh ? "消息" : "Messages",
      icon: MessageSquare,
      attentionCount: chatAttentionCount > 0 ? chatAttentionCount : undefined,
    },
    { id: "bots", label: isZh ? "团队" : "Team", icon: Sparkles },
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
        : threadActionsOpen
          ? "thread_action"
          : drawerSpaceSwitcherOpen || phoneSpaceSwitcherOpen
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
        closeThreadActionSheet();
        break;
      case "drawer_space_switcher":
        setDrawerSpaceSwitcherOpen(false);
        setPhoneSpaceSwitcherOpen(false);
        break;
    }
  }, []);

  // Phone IM inbox conversation: pressing Android Back pops 1 level back to the Inbox list
  // (after any open drawer or stage sheet is dismissed first).
  useMobileBackHandler(
    showingPhoneInboxChat && !drawerOpen && !stageSheetOpen,
    () => setPhoneInboxChatOpen(false),
  );

  useMobileBackHandler(agentActionTarget !== null, () => setAgentActionTarget(null));
  useMobileBackHandler(
    listSearchOpen && agentActionTarget === null && !showingPhoneInboxChat && !botChatOpen,
    closeListSearch,
  );

  // Foldable focus mode: pressing Android Back restores the left conversation/agent list
  // before popping tabs or exiting.
  useMobileBackHandler(
    isFoldable &&
      foldableListCollapsed &&
      !foldableStageOpen &&
      (activeNav === "chat" || activeNav === "bots"),
    () => setFoldableListCollapsed(false),
  );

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
        nativeSafeAreaHandled
          ? "bottom-20"
          : "bottom-[calc(5.25rem+env(safe-area-inset-bottom))]",
      )}
    >
      <div className="rounded-full border border-border-outline bg-popover/95 px-4 py-2 text-xs font-medium text-foreground shadow-lg backdrop-blur-md">
        {isZh ? "再按一次返回退出 Offdesk" : "Press back again to exit Offdesk"}
      </div>
    </div>
  ) : null;

  const renderPinnedFocusStrip = (
    placement: "master" | "detail" | "phone-roster" | "drawer",
  ) => {
    if (pinnedEntries.length === 0 && attentionSummary.total === 0) return null;
    const isTight = placement === "master" || placement === "drawer";
    return (
      <div
        data-testid="mobile-pinned-threads-bar"
        data-placement={placement}
        className={cn(
          "flex shrink-0 items-center gap-1.5 bg-surface/90",
          placement === "master" &&
            "mb-1 border-y border-border-outline/70 bg-background-secondary/50 px-2.5 py-1.5",
          placement === "detail" &&
            "border-b border-border-outline/70 px-2.5 py-1.5",
          placement === "phone-roster" &&
            "border-b border-border-outline/70 px-3 py-1.5",
          placement === "drawer" &&
            "rounded-lg border border-border-outline/70 bg-surface px-2 py-1.5",
        )}
      >
        {pinnedEntries.length > 0 ? (
          <Pin
            size={12}
            strokeWidth={2}
            aria-hidden="true"
            className="shrink-0 text-foreground-muted"
          />
        ) : null}
        <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {pinnedEntries.length > 0 ? (
            pinnedEntries.map((entry) => {
              const isCurrent = activeThread?.id === entry.thread.id;
              const needsAttention = entry.waiting || entry.unread;
              return (
                <UnstyledAction
                  key={entry.thread.id}
                  data-testid={`mobile-pinned-tab-${entry.thread.id}`}
                  data-active={isCurrent ? "" : undefined}
                  title={entry.label}
                  onClick={() => handleOpenPinnedEntry(entry)}
                  className={cn(
                    "inline-flex h-6 shrink-0 items-center gap-1.5 rounded-full border px-2 text-[11px] leading-none transition-colors",
                    isTight ? "max-w-[144px]" : "max-w-[168px]",
                    isCurrent
                      ? "border-brand/55 bg-brand/12 font-semibold text-foreground"
                      : needsAttention
                        ? "border-brand/50 bg-brand/8 font-medium text-foreground hover:bg-brand/14"
                        : "border-border-outline/80 bg-background/80 text-foreground-secondary hover:bg-surface-hover hover:text-foreground",
                  )}
                >
                  <StatusDot tone={entry.dotTone} size="xs" />
                  <span className="min-w-0 truncate">{entry.label}</span>
                  {needsAttention ? (
                    <span
                      aria-hidden="true"
                      data-testid={`mobile-pinned-unread-${entry.thread.id}`}
                      className="size-1.5 shrink-0 rounded-full bg-brand"
                    />
                  ) : null}
                </UnstyledAction>
              );
            })
          ) : (
            <span className="truncate text-[11px] font-medium text-foreground-muted">
              {isZh
                ? `${attentionSummary.total} 条未读 / 待处理`
                : `${attentionSummary.total} unread / waiting`}
            </span>
          )}
        </div>
        {nextAttention ? (
          <UnstyledAction
            data-testid="mobile-next-attention-btn"
            title={
              isZh
                ? `跳转到：${nextAttention.label}`
                : `Jump to: ${nextAttention.label}`
            }
            onClick={() => handleOpenThreadTarget(nextAttention.thread)}
            className="inline-flex h-6 shrink-0 items-center gap-1 rounded-full border border-brand/40 bg-brand/10 px-2 text-[11px] font-semibold leading-none text-brand transition-colors hover:bg-brand/18"
          >
            <span>
              {isZh
                ? `下一条 (${attentionSummary.total})`
                : `Next (${attentionSummary.total})`}
            </span>
            <ArrowRight size={11} strokeWidth={2.2} aria-hidden="true" />
          </UnstyledAction>
        ) : null}
      </div>
    );
  };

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
              setPhoneInboxChatOpen(true);
            }}
          >
            <Plus size={15} strokeWidth={2} />
            <span>{isZh ? "新对话" : "New chat"}</span>
          </Button>
        ) : null}

        {activeNav === "bots" || activeNav === "chat"
          ? renderPinnedFocusStrip("drawer")
          : null}

        {activeNav === "bots" ? (
          <div
            className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto border-t border-border-outline pt-2"
            role="list"
            aria-label={isZh ? "智能体" : "Agents"}
            data-testid="precision-mobile-agents-list"
          >
            <div className="flex items-center justify-between gap-1 px-2 pb-1">
              <span className="text-xs font-medium text-foreground-muted">
                {isZh
                  ? `智能体 (${scopedAgents.length})`
                  : `Agents (${scopedAgents.length})`}
              </span>
              {canShowAgentsFocusFilter ? (
                <ActionChip
                  active={effectiveAgentsFocusOnly}
                  data-testid="mobile-agents-focus-filter"
                  aria-pressed={effectiveAgentsFocusOnly}
                  onClick={() => setMobileAgentsFocusOnly((prev) => !prev)}
                  className="h-6 gap-1 px-2 text-[11px]"
                >
                  <Pin size={10} strokeWidth={2} />
                  <span>{isZh ? "聚焦" : "Focus"}</span>
                </ActionChip>
              ) : null}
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
            ) : mobileVisibleAgents.length === 0 ? (
              <div className="px-2 py-4 text-xs leading-relaxed text-foreground-muted">
                {effectiveAgentsFocusOnly
                  ? isZh
                    ? "没有置顶或未读的智能体。"
                    : "No pinned or unread Agents."
                  : isZh
                    ? "没有匹配的智能体。"
                    : "No matching Agents."}
              </div>
            ) : (() => {
              const renderMobileAgentRow = (agent: PrecisionAgentMember) => {
                const active = selectedAgentId
                  ? selectedAgentId === agent.id
                  : activeThread?.id === agent.terminalId;
                const agentPinned = isAgentPinned(agent, pinnedThreadSet);
                const agentThreads = collectAgentThreads(agent, sortedThreads);
                const hasMultipleSessions = agentThreads.length > 1;
                const defaultExpanded =
                  hasMultipleSessions &&
                  (active ||
                    Boolean(
                      activeThread &&
                        agentThreads.some((t) => t.id === activeThread.id),
                    ));
                const isExpanded =
                  hasMultipleSessions &&
                  (expandedAgentIds[agent.id] ?? defaultExpanded);
                return (
                  <div key={agent.id} className="flex flex-col gap-0.5">
                    <NavRow
                      role="listitem"
                      active={active && !isExpanded}
                      className="h-auto min-h-[44px] shrink-0 items-center gap-2.5 py-1.5"
                      onClick={() => {
                        setSelectedAgentId(agent.id);
                        setActiveNav("bots");
                        const matched = resolveAgentPrimaryThread(
                          agent,
                          sortedThreads,
                        );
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
                        <span className="flex shrink-0 items-center gap-1">
                          {(agent.waitingCount ?? 0) > 0 ? (
                            <Badge
                              variant="warning"
                              size="sm"
                              className="shrink-0 font-mono text-[10px]"
                            >
                              {agent.waitingCount}
                            </Badge>
                          ) : agent.unread ? (
                            <span className="h-2 w-2 shrink-0 rounded-full bg-brand ring-2 ring-brand/20" />
                          ) : null}
                          {hasMultipleSessions ? (
                            <UnstyledAction
                              aria-expanded={isExpanded}
                              aria-label={
                                isExpanded
                                  ? isZh
                                    ? `收起 ${agent.name} 的会话`
                                    : `Collapse ${agent.name} sessions`
                                  : isZh
                                    ? `展开 ${agent.name} 的 ${agentThreads.length} 个会话`
                                    : `Expand ${agentThreads.length} sessions`
                              }
                              onClick={(e) => {
                                e.stopPropagation();
                                setExpandedAgentIds((prev) => ({
                                  ...prev,
                                  [agent.id]: !(
                                    prev[agent.id] ?? defaultExpanded
                                  ),
                                }));
                              }}
                              className="inline-flex h-6 items-center gap-0.5 rounded-md px-1 text-[10.5px] font-medium text-foreground-muted hover:bg-surface-hover hover:text-foreground"
                            >
                              <span className="font-mono">
                                {agentThreads.length}
                              </span>
                              {isExpanded ? (
                                <ChevronDown size={12} strokeWidth={2} />
                              ) : (
                                <ChevronRight size={12} strokeWidth={2} />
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
                                : "font-medium text-foreground",
                            )}
                          >
                            {agent.name}
                          </span>
                          {agentPinned ? (
                            <Pin
                              size={11}
                              strokeWidth={2}
                              data-testid={`mobile-agent-pinned-icon-${agent.id}`}
                              aria-label={isZh ? "已置顶主线" : "Pinned"}
                              className="shrink-0 text-brand"
                            />
                          ) : null}
                        </span>
                        <BotDueStatusLine
                          bot={agent}
                          isZh={isZh}
                          testIdPrefix={`precision-mobile-agent-${agent.id}`}
                        />
                      </span>
                    </NavRow>
                    {isExpanded ? (
                      <div className="ml-5 flex flex-col gap-0.5 border-l border-border-outline/80 pl-2 pb-1">
                        {agentThreads.map((rec, idx) => {
                          const isPrimary =
                            rec.id === agent.terminalId || idx === 0;
                          const isRecActive = activeThread?.id === rec.id;
                          const rawTitle = cleanConversationTitle(
                            rec.title,
                            "",
                          );
                          const label =
                            rawTitle &&
                            !rawTitle.startsWith("~/") &&
                            !rawTitle.startsWith("/")
                              ? rawTitle
                              : isPrimary
                                ? isZh
                                  ? `${agent.name} 主会话`
                                  : `${agent.name} Main`
                                : formatThreadDisplayRef(rec) ||
                                  (isZh
                                    ? `会话 ${idx + 1}`
                                    : `Chat ${idx + 1}`);
                          return (
                            <UnstyledAction
                              key={rec.id}
                              onClick={() => {
                                setSelectedAgentId(agent.id);
                                setActiveNav("bots");
                                onSelectThread(rec);
                                setAgentWorkspaceOpen(false);
                                setBotChatOpen(true);
                                setDrawerOpen(false);
                              }}
                              className={cn(
                                "flex min-h-[34px] w-full items-center justify-between gap-1.5 rounded-lg px-2 py-1 text-left text-xs transition-colors",
                                isRecActive
                                  ? "bg-brand/10 font-medium text-brand"
                                  : "text-foreground-secondary hover:bg-surface-hover hover:text-foreground",
                              )}
                            >
                              <span className="flex min-w-0 flex-1 items-center gap-1">
                                <span className="min-w-0 flex-1 truncate">
                                  {label}
                                </span>
                                {pinnedThreadSet.has(rec.id) ? (
                                  <Pin
                                    size={10}
                                    strokeWidth={2}
                                    aria-hidden="true"
                                    className="shrink-0 text-brand"
                                  />
                                ) : null}
                              </span>
                              {isPrimary ? (
                                <span className="shrink-0 rounded bg-background-secondary px-1 py-0.5 text-[9.5px] text-foreground-muted">
                                  {isZh ? "主会话" : "Main"}
                                </span>
                              ) : null}
                            </UnstyledAction>
                          );
                        })}
                        {onStartAgentThread ? (
                          <UnstyledAction
                            onClick={() => void handleStartAgentSession(agent)}
                            className="flex min-h-[32px] w-full items-center gap-1.5 rounded-lg px-2 py-1 text-left text-xs font-medium text-foreground-muted hover:bg-surface-hover hover:text-foreground"
                          >
                            <Plus size={11} strokeWidth={2} />
                            <span>{isZh ? "新建会话" : "New chat"}</span>
                          </UnstyledAction>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                );
              };

              if (!mobileIsGroupedBotList || effectiveAgentsFocusOnly) {
                return mobileVisibleAgents.map(renderMobileAgentRow);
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
                      {isCollapsed && group.overdueCount > 0 ? (
                        <span
                          data-testid={`precision-mobile-bot-group-overdue-${group.id}`}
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
                          data-testid={`precision-mobile-bot-group-soon-${group.id}`}
                          className="inline-flex h-[16px] shrink-0 items-center justify-center rounded-full border border-amber-500/25 bg-amber-500/14 px-1 font-sans text-[9.5px] font-medium leading-none text-amber-700 dark:text-amber-300"
                        >
                          {isZh
                            ? `临期 ${group.soonCount}`
                            : `${group.soonCount} soon`}
                        </span>
                      ) : null}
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
                          className="inline-flex h-[16px] min-w-[16px] shrink-0 items-center justify-center rounded-full bg-red-500 px-1 font-mono text-[10px] font-semibold leading-none text-white"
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

    {/* Long-press / context action sheet for inbox rows and sidebar threads (prevents accidental delete) */}
    <ActionSheet
      open={threadActionsOpen}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) closeThreadActionSheet();
      }}
      safeArea={!nativeSafeAreaHandled}
      title={
        threadActionTarget
          ? cleanConversationTitle(threadActionTarget.title)
          : inboxRowActions?.title
      }
      description={
        pickingFolder
          ? isZh
            ? "移入哪个分组？"
            : "Move to which group?"
          : (threadActionOwner?.name ?? threadActionTarget?.ref)
      }
      data-testid="precision-mobile-thread-actions-sheet"
    >
      {pickingFolder && threadActionFolders ? (
        <div className="flex flex-col" data-testid="precision-mobile-sheet-folders">
          {threadActionFolders.items.map((folder) => {
            const chosen = folder.id === threadActionFolders.assignedId;
            return (
              <ActionSheetItem
                key={folder.id}
                aria-pressed={chosen}
                icon={<Folder strokeWidth={1.8} />}
                trailing={chosen ? <Check size={17} strokeWidth={2} /> : null}
                onClick={() => {
                  closeThreadActionSheet();
                  threadActionFolders.assign(folder.id);
                }}
              >
                {folder.name}
              </ActionSheetItem>
            );
          })}
          <ActionSheetItem
            icon={<FolderPlus strokeWidth={1.8} />}
            onClick={() => {
              closeThreadActionSheet();
              threadActionFolders.createAndAssign();
            }}
          >
            {isZh ? "新建分组" : "New group"}
          </ActionSheetItem>
          {threadActionFolders.assignedId ? (
            <ActionSheetItem
              icon={<FolderMinus strokeWidth={1.8} />}
              onClick={() => {
                closeThreadActionSheet();
                threadActionFolders.assign(null);
              }}
            >
              {isZh ? "移出当前分组" : "Remove from group"}
            </ActionSheetItem>
          ) : null}
          <ActionSheetItem
            icon={<ChevronLeft strokeWidth={1.8} />}
            onClick={() => setPickingFolder(false)}
            className="text-muted-foreground"
          >
            {isZh ? "返回" : "Back"}
          </ActionSheetItem>
        </div>
      ) : (
        <>
          {threadActionPinId ? (
            <ActionSheetItem
              data-testid="precision-mobile-sheet-pin-thread-btn"
              icon={
                pinnedThreadSet.has(threadActionPinId) ? (
                  <PinOff strokeWidth={1.8} />
                ) : (
                  <Pin strokeWidth={1.8} />
                )
              }
              onClick={() => {
                closeThreadActionSheet();
                togglePinThread(threadActionPinId);
              }}
            >
              {pinnedThreadSet.has(threadActionPinId)
                ? isZh
                  ? "取消置顶"
                  : "Unpin"
                : isZh
                  ? "置顶"
                  : "Pin"}
            </ActionSheetItem>
          ) : null}
          {threadActionFolders ? (
            <ActionSheetItem
              data-testid="precision-mobile-sheet-folder-btn"
              icon={<FolderInput strokeWidth={1.8} />}
              trailing={
                <>
                  {threadActionFolderName ? (
                    <span className="min-w-0 truncate">{threadActionFolderName}</span>
                  ) : null}
                  <ChevronRight size={16} strokeWidth={1.8} className="shrink-0" />
                </>
              }
              onClick={() => setPickingFolder(true)}
            >
              {isZh ? "移入分组" : "Move to group"}
            </ActionSheetItem>
          ) : null}
          {threadActionTarget &&
          ((threadActionOwner && onStartAgentThread) ||
            (onBranchThread && canBranch(threadActionTarget))) ? (
            <ActionSheetItem
              data-testid="precision-mobile-sheet-branch-thread-btn"
              icon={<CopyPlus strokeWidth={1.8} />}
              onClick={() => {
                closeThreadActionSheet();
                setDrawerOpen(false);
                if (threadActionOwner && onStartAgentThread) {
                  void handleStartAgentSession(threadActionOwner);
                } else if (onBranchThread) {
                  onBranchThread(threadActionTarget);
                }
              }}
            >
              {isZh ? "新建分身" : "New clone"}
            </ActionSheetItem>
          ) : null}
          {threadActionTarget &&
          onUnnestThread &&
          threadForks?.has(threadActionTarget.id) &&
          !threadForks.get(threadActionTarget.id)?.fromRun ? (
            <ActionSheetItem
              data-testid="precision-mobile-sheet-unnest-thread-btn"
              icon={<CornerLeftUp strokeWidth={1.8} />}
              onClick={() => {
                closeThreadActionSheet();
                onUnnestThread(threadActionTarget);
              }}
            >
              {isZh ? "转为主对话" : "Move to main list"}
            </ActionSheetItem>
          ) : null}
          {threadActionTarget && threadActionOwner && onForkThreadToBot ? (
            <ActionSheetItem
              data-testid="precision-mobile-sheet-fork-bot-btn"
              icon={<GitFork strokeWidth={1.8} />}
              onClick={() => {
                closeThreadActionSheet();
                setDrawerOpen(false);
                onForkThreadToBot(threadActionTarget, threadActionOwner);
              }}
            >
              {isZh ? "独立分叉为新智能体…" : "Fork into new Agent…"}
            </ActionSheetItem>
          ) : null}
          {threadActionTarget && !threadActionOwner && onAdoptThread ? (
            <ActionSheetItem
              data-testid="precision-mobile-sheet-adopt-thread-btn"
              icon={<UserPlus strokeWidth={1.8} />}
              onClick={() => {
                closeThreadActionSheet();
                setDrawerOpen(false);
                onAdoptThread(threadActionTarget);
              }}
            >
              {isZh ? "升格为智能体" : "Promote to Agent"}
            </ActionSheetItem>
          ) : null}
          {threadActionTarget && !threadActionOwner && onHandoffThread ? (
            <ActionSheetItem
              icon={<UserCheck strokeWidth={1.8} />}
              onClick={() => {
                closeThreadActionSheet();
                setDrawerOpen(false);
                onHandoffThread(threadActionTarget);
              }}
            >
              {isZh ? "交给智能体接管" : "Hand off to Agent"}
            </ActionSheetItem>
          ) : null}
          {threadActionTarget && onDeleteThread ? (
            <ActionSheetItem
              destructive
              data-testid="precision-mobile-sheet-delete-thread-btn"
              icon={<Trash2 strokeWidth={1.8} />}
              onClick={() => {
                closeThreadActionSheet();
                setDeleteConfirmThread(threadActionTarget);
              }}
            >
              {threadActionOwner
                ? isZh
                  ? "关闭此分身"
                  : "Close clone session"
                : isZh
                  ? "删除对话"
                  : "Delete chat"}
            </ActionSheetItem>
          ) : null}
        </>
      )}
    </ActionSheet>

    <Dialog
      open={Boolean(deleteConfirmThread)}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) setDeleteConfirmThread(null);
      }}
      maxWidth="sm"
      data-testid="precision-mobile-delete-thread-dialog"
    >
      {deleteConfirmThread ? (() => {
        const ownerAgent =
          agents?.find(
            (a) =>
              a.terminalId === deleteConfirmThread.id ||
              Boolean(a.sessionIds?.includes(deleteConfirmThread.id)),
          ) ?? null;
        return (
          <>
            <DialogHeader>
              <DialogTitle>
                {ownerAgent
                  ? isZh
                    ? "关闭此分身"
                    : "Close clone session"
                  : isZh
                    ? "关闭并删除对话？"
                    : "Close & delete conversation?"}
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
                {ownerAgent
                  ? isZh
                    ? `确定要关闭智能体「${ownerAgent.name}」的这个会话分身吗？仅关闭当前对话，智能体本体（记忆、规则与外部嵌入绑定）完全不受影响。`
                    : `Close this clone session for "${ownerAgent.name}"? Only this conversation will close — the Agent entity (memory, rules, and external embed bindings) remains completely intact.`
                  : isZh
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
                {ownerAgent
                  ? isZh
                    ? "确认关闭"
                    : "Close clone"
                  : isZh
                    ? "关闭并删除"
                    : "Close & delete"}
              </Button>
            </DialogFooter>
          </>
        );
      })() : null}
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

  // ── Shared by the phone and the foldable ──────────────────────────────────
  const connection = relay
    ? { machineName: relay.machineName, online: relay.mode !== "offline" }
    : null;

  const accountMenu = (
    <PrecisionAccountMenu
      variant={isFoldable ? "popover" : "sheet"}
      orgName={orgName}
      orgLogo={orgLogo}
      unifiedSpaces={unifiedSpaces}
      activeSpaceId={activeOfficeSpaceId}
      onSelectSpace={handleSelectOfficeSpace}
      onCreateSpace={onCreateSpace}
      onEditOrg={
        switcherCopy.orgHeading && (onRenameOrg || onUploadOrgLogo)
          ? () => {
              setOrgNameDraft(resolvedOrgName);
              setEditOrgOpen(true);
            }
          : undefined
      }
      onEditSpace={onUploadSpaceLogo ? (space) => setEditingSpaceId(space.id) : undefined}
      allAgents={agents}
      connection={connection}
      onOpenConnection={onRelayClick}
      onOpenSettings={() => handleSelectNav("settings")}
      open={phoneSpaceSwitcherOpen}
      onOpenChange={setPhoneSpaceSwitcherOpen}
      safeArea={!nativeSafeAreaHandled}
    />
  );

  const listSegment: "chat" | "bots" = activeNav === "bots" ? "bots" : "chat";
  const createFromList = listSegment === "bots" ? onNewAgent : onNewChat;
  /** Avatar, 消息 | 智能体, search and +: one row over both lists. */
  const listHeader = (
    <div
      data-testid="precision-list-header"
      className="box-border flex h-[52px] w-full shrink-0 items-center gap-1.5 pr-2 pl-3"
    >
      {accountMenu}
      <InboxSegments value={listSegment} onChange={handleSelectListSegment} />
      <span className="flex-1" />
      <IconButton
        variant="ghost"
        size="icon-lg"
        active={listSearchOpen}
        aria-pressed={listSearchOpen}
        aria-label={isZh ? "搜索" : "Search"}
        data-testid="precision-list-search-toggle"
        onClick={() => (listSearchOpen ? closeListSearch() : setListSearchOpen(true))}
      >
        <Search size={19} strokeWidth={1.8} />
      </IconButton>
      {createFromList ? (
        <IconButton
          variant="ghost"
          size="icon-lg"
          aria-label={
            listSegment === "bots"
              ? isZh
                ? "新建智能体"
                : "New agent"
              : isZh
                ? "新对话"
                : "New chat"
          }
          data-testid={
            listSegment === "bots" ? "phone-bots-new-agent" : "phone-inbox-new-chat-btn"
          }
          onClick={() => {
            createFromList();
            if (listSegment === "chat" && !isFoldable) setPhoneInboxChatOpen(true);
          }}
        >
          <Plus size={21} strokeWidth={1.8} />
        </IconButton>
      ) : null}
    </div>
  );

  const openAgentFromList = (agent: PrecisionAgentMember) => {
    setSelectedAgentId(agent.id);
    const matched = resolveAgentPrimaryThread(agent, sortedThreads);
    if (matched) onSelectThread(matched);
    else if (!isFoldable && renderAgentWorkspace) {
      setAgentWorkspaceOpen(true);
      setBotChatOpen(false);
      return;
    } else onSelectAgent?.(agent);
    setAgentWorkspaceOpen(false);
    setBotChatOpen(!isFoldable);
  };

  const listBody =
    listSegment === "bots" ? (
      <>
        {listSearchOpen ? (
          <div className="shrink-0 px-3.5 pt-0.5 pb-2">
            <SearchInput
              value={agentQuery}
              onChange={(e) => setAgentQuery(e.target.value)}
              placeholder={isZh ? "搜索智能体" : "Search agents"}
              aria-label={isZh ? "搜索智能体" : "Search agents"}
              autoFocus
              data-testid="precision-agent-list-search"
            />
          </div>
        ) : null}
        <PrecisionAgentList
          density="touch"
          agents={scopedAgents}
          threadLiveActivityById={threadLiveActivityById}
          selectedAgentId={isFoldable ? (activeAgent?.id ?? null) : null}
          groupOrder={mobileBotGroupOrder}
          query={agentQuery}
          onSelectAgent={openAgentFromList}
          onOpenActions={
            onStartAgentThread || renderAgentWorkspace || renderAgentDossier
              ? setAgentActionTarget
              : undefined
          }
          onNewAgent={onNewAgent}
        />
      </>
    ) : (
      <PrecisionMobileInbox
        threads={regularThreads}
        agents={scopedAgents}
        botGroups={scopedBotGroups}
        pinnedThreadIds={pinnedThreadIds}
        threadLiveActivityById={threadLiveActivityById}
        activeThreadId={isFoldable ? (activeThread?.id ?? null) : null}
        activeBotGroupId={isFoldable ? activeBotGroupId : null}
        onSelectThread={handleSelectInboxThread}
        onSelectAgent={handleSelectInboxAgent}
        onSelectBotGroup={onSelectBotGroup ? handleSelectInboxBotGroup : undefined}
        onOpenRowActions={openInboxRowActionSheet}
        searchOpen={listSearchOpen}
        safeArea={!nativeSafeAreaHandled}
        connection={connection}
        onOpenConnection={onRelayClick}
        nowMs={nowMs}
      />
    );

  const agentActionSheet = (
    <ActionSheet
      open={agentActionTarget !== null}
      onOpenChange={(open) => {
        if (!open) setAgentActionTarget(null);
      }}
      safeArea={!nativeSafeAreaHandled}
      title={agentActionTarget?.name}
      description={agentActionTarget?.role?.trim() || undefined}
      data-testid="precision-agent-action-sheet"
    >
      {onStartAgentThread ? (
        <ActionSheetItem
          data-testid="precision-agent-action-new-chat"
          icon={<Plus strokeWidth={1.8} />}
          onClick={() => {
            const target = agentActionTarget;
            setAgentActionTarget(null);
            if (target) void handleStartAgentSession(target);
          }}
        >
          {isZh ? "新对话" : "New chat"}
        </ActionSheetItem>
      ) : null}
      {(isFoldable ? renderAgentDossier : renderAgentWorkspace) ? (
        <ActionSheetItem
          data-testid="precision-agent-action-profile"
          icon={<SlidersHorizontal strokeWidth={1.8} />}
          onClick={() => {
            const target = agentActionTarget;
            setAgentActionTarget(null);
            if (!target) return;
            if (isFoldable) {
              openAgentFromList(target);
              handleOpenStageTab("agent");
            } else {
              setSelectedAgentId(target.id);
              setBotChatOpen(false);
              setAgentWorkspaceOpen(true);
            }
          }}
        >
          {isZh ? "档案与记忆" : "Profile and memory"}
        </ActionSheetItem>
      ) : null}
    </ActionSheet>
  );

  const mainNavButtons = (look: "dock" | "bar") =>
    MAIN_NAV_ITEMS.map((item) => (
      <MainNavButton
        key={item.id}
        item={item}
        active={isMainNavActive(item.id, activeNav)}
        badge={item.id === "chat" ? chatAttentionCount : 0}
        onSelect={handleSelectNav}
        look={look}
      />
    ));

  // ── Foldable unfolded layout (680px–1024px): Native Adaptive 2-Pane Architecture ──
  // First-principles foldable UX:
  // - Never shows 3 cramped columns and eliminates the 56px left rail + ☰ drawer.
  // - Default conversation view (`chat` / `bots`): [Left Unified List (252–288px) | Right Live Chat].
  // - Opening Stage (`档案`/`终端`/`产物`/`文件`/`任务`) or inline Artifact split auto-yields the
  //   left list so Chat and Stage/Artifact split cleanly 50/50 across the physical hinge.
  // - Primary navigation sits in a thumb-reachable bottom bar (hidden on fullscreen canvas/doc).
  if (isFoldable) {
    const foldableSplit = calculateHingeSafeSplit(viewportWidth, {
      railWidth: 0,
      hingeWidth: 1,
    });
    const foldableShowingConversation =
      activeNav === "chat" || activeNav === "bots";
    const showFoldableSplitStage =
      foldableShowingConversation && foldableStageOpen;
    const showFoldableMasterPane =
      foldableShowingConversation &&
      !showFoldableSplitStage &&
      !foldableArtifactSplitOpen &&
      !foldableListCollapsed;
    const foldableMasterMode: "bots" | "chat" =
      activeNav === "bots" ? "bots" : "chat";

    const waitingThreadCount = regularThreads.reduce(
      (sum, t) => sum + (threadForks?.get(t.id)?.state === "review" ? 1 : 0),
      0,
    );
    const totalAttentionCount = unreadAgentCount + waitingThreadCount;

    const activeAgentThreads = activeAgent
      ? collectAgentThreads(activeAgent, sortedThreads)
      : [];

    const foldableListToggleButton = (
      <IconButton
        variant="ghost"
        size="icon-sm"
        data-testid="foldable-toggle-list-btn"
        aria-label={
          showFoldableMasterPane
            ? isZh
              ? "展开对话"
              : "Expand chat"
            : isZh
              ? "显示列表"
              : "Show list"
        }
        title={
          showFoldableMasterPane
            ? isZh
              ? "展开对话"
              : "Expand chat"
            : isZh
              ? "显示列表"
              : "Show list"
        }
        onClick={() => {
          if (showFoldableSplitStage) {
            setFoldableStageOpen(false);
            setFoldableListCollapsed(false);
            return;
          }
          setFoldableListCollapsed((prev) => !prev);
        }}
        className="relative"
      >
        {showFoldableMasterPane ? (
          <Maximize2 size={16} strokeWidth={1.85} />
        ) : (
          <Minimize2 size={16} strokeWidth={1.85} />
        )}
        {!showFoldableMasterPane && totalAttentionCount > 0 ? (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute top-0 right-0 size-2 rounded-full bg-danger ring-2 ring-background"
          />
        ) : null}
      </IconButton>
    );

    const handleFoldableSelectAgent = (agent: PrecisionAgentMember) => {
      setSelectedAgentId(agent.id);
      const matched = resolveAgentPrimaryThread(agent, sortedThreads);
      if (matched) {
        onSelectThread(matched);
      } else {
        onSelectAgent?.(agent);
      }
      setAgentWorkspaceOpen(false);
      setBotChatOpen(false);
    };

    const renderFoldableAgentRow = (agent: PrecisionAgentMember) => {
      const isSelected = activeAgent
        ? activeAgent.id === agent.id
        : selectedAgentId === agent.id;
      const agentPinned = isAgentPinned(agent, pinnedThreadSet);
      const agentThreads = collectAgentThreads(agent, sortedThreads);
      const hasMultipleSessions = agentThreads.length > 1;
      const defaultExpanded = hasMultipleSessions && isSelected;
      const isExpanded =
        hasMultipleSessions &&
        (expandedAgentIds[agent.id] ?? defaultExpanded);
      const primaryThread = resolveAgentPrimaryThread(agent, sortedThreads);
      const isOnPrimaryThread = Boolean(
        primaryThread && activeThread?.id === primaryThread.id,
      );
      const rawSummary = primaryThread
        ? cleanConversationTitle(primaryThread.title, "")
        : "";
      const summaryDistinct =
        rawSummary &&
        !rawSummary.startsWith("~/") &&
        !rawSummary.startsWith("/") &&
        rawSummary.trim().toLowerCase() !== agent.name.trim().toLowerCase();
      const subtitle = summaryDistinct
        ? rawSummary
        : agent.role?.trim() ||
          ((agent.sleepState === "hibernated" ||
            agent.sleepState === "hibernating") &&
          agent.machineOnline !== false
            ? isZh
              ? "休眠待命 · 发消息唤醒"
              : "Sleeping · wakes on chat"
            : isZh
              ? "在线待命"
              : "Ready");
      const ageLabel =
        primaryThread && primaryThread.updatedAt > 0
          ? formatThreadActivityAge(primaryThread.updatedAt, nowMs, isZh)
          : "";

      return (
        <div
          key={agent.id}
          className="flex flex-col gap-0.5"
          data-testid={`foldable-agent-group-${agent.id}`}
        >
          <NavRow
            role="listitem"
            active={isSelected && (!isExpanded || isOnPrimaryThread)}
            data-testid={`foldable-agent-row-${agent.id}`}
            title={buildBotSidebarTooltip(agent, isZh)}
            className="h-auto min-h-[48px] shrink-0 items-center gap-2.5 rounded-xl px-2.5 py-2"
            onClick={() => {
              if (isSelected && isOnPrimaryThread && hasMultipleSessions) {
                setExpandedAgentIds((prev) => ({
                  ...prev,
                  [agent.id]: !(prev[agent.id] ?? defaultExpanded),
                }));
                return;
              }
              if (hasMultipleSessions) {
                setExpandedAgentIds((prev) => ({ ...prev, [agent.id]: true }));
              }
              handleFoldableSelectAgent(agent);
            }}
            leading={
              <span className="relative inline-flex h-8 w-8 shrink-0">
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
                  className="absolute -right-0.5 -bottom-0.5 h-[9px] w-[9px] border-[1.5px] border-surface"
                />
              </span>
            }
            trailing={
              <span className="flex shrink-0 items-center gap-1">
                {onStartAgentThread ? (
                  <IconButton
                    variant="ghost"
                    size="icon-xs"
                    data-testid={`foldable-agent-new-thread-${agent.id}`}
                    aria-label={
                      isZh
                        ? `与 ${agent.name} 新建会话`
                        : `New chat with ${agent.name}`
                    }
                    title={isZh ? "新建会话" : "New chat"}
                    onClick={(e) => {
                      e.stopPropagation();
                      void handleStartAgentSession(agent);
                    }}
                    className="h-6 w-6 rounded-md text-foreground-muted hover:text-foreground"
                  >
                    <Plus size={12} strokeWidth={2} />
                  </IconButton>
                ) : null}
                {(agent.waitingCount ?? 0) > 0 ? (
                  <Badge
                    variant="warning"
                    size="sm"
                    className="h-4 px-1.5 font-mono text-[10px]"
                  >
                    {agent.waitingCount}
                  </Badge>
                ) : agent.unread ? (
                  <span className="h-2 w-2 rounded-full bg-brand ring-2 ring-brand/20" />
                ) : null}
                {hasMultipleSessions ? (
                  <UnstyledAction
                    data-testid={`foldable-agent-tree-toggle-${agent.id}`}
                    aria-expanded={isExpanded}
                    aria-label={
                      isExpanded
                        ? isZh
                          ? `收起 ${agent.name} 的会话`
                          : `Collapse ${agent.name} threads`
                        : isZh
                          ? `展开 ${agent.name} 的 ${agentThreads.length} 个会话`
                          : `Expand ${agentThreads.length} threads`
                    }
                    onClick={(e) => {
                      e.stopPropagation();
                      setExpandedAgentIds((prev) => ({
                        ...prev,
                        [agent.id]: !(prev[agent.id] ?? defaultExpanded),
                      }));
                    }}
                    className="inline-flex h-6 items-center gap-0.5 rounded-md bg-background-secondary/80 px-1.5 text-[10.5px] font-medium text-foreground-muted transition-colors hover:text-foreground"
                  >
                    <span className="font-mono">{agentThreads.length}</span>
                    {isExpanded ? (
                      <ChevronDown size={11} strokeWidth={2} />
                    ) : (
                      <ChevronRight size={11} strokeWidth={2} />
                    )}
                  </UnstyledAction>
                ) : ageLabel ? (
                  <span className="font-mono text-[10px] tabular-nums text-foreground-muted">
                    {ageLabel}
                  </span>
                ) : null}
              </span>
            }
          >
            <span className="flex min-w-0 flex-col">
              <span className="flex min-w-0 items-center gap-1">
                <span
                  className={cn(
                    "truncate text-[13px] leading-snug",
                    agent.unread
                      ? "font-semibold text-foreground"
                      : "font-medium text-foreground",
                  )}
                >
                  {agent.name}
                </span>
                {agentPinned ? (
                  <Pin
                    size={11}
                    strokeWidth={2}
                    data-testid={`mobile-agent-pinned-icon-${agent.id}`}
                    aria-label={isZh ? "已置顶主线" : "Pinned"}
                    className="shrink-0 text-brand"
                  />
                ) : null}
              </span>
              <BotDueStatusLine
                bot={agent}
                isZh={isZh}
                fallbackText={subtitle}
                className="leading-snug"
                testIdPrefix={`foldable-agent-${agent.id}`}
              />
            </span>
          </NavRow>

          {isExpanded ? (
            <div
              data-testid={`foldable-agent-subthreads-${agent.id}`}
              className="ml-5 flex flex-col gap-0.5 border-l border-border-outline/80 pl-2.5 pb-1"
            >
              {agentThreads.map((rec, idx) => {
                const isPrimary = rec.id === agent.terminalId || idx === 0;
                const isRecActive = activeThread?.id === rec.id;
                const rawTitle = cleanConversationTitle(rec.title, "");
                const label =
                  rawTitle &&
                  !rawTitle.startsWith("~/") &&
                  !rawTitle.startsWith("/")
                    ? rawTitle
                    : isPrimary
                      ? isZh
                        ? `${agent.name} 主会话`
                        : `${agent.name} Main`
                      : formatThreadDisplayRef(rec) ||
                        (isZh ? `会话 ${idx + 1}` : `Chat ${idx + 1}`);
                const recAge =
                  rec.updatedAt > 0
                    ? formatThreadActivityAge(rec.updatedAt, nowMs, isZh)
                    : "";
                return (
                  <UnstyledAction
                    key={rec.id}
                    data-testid={`foldable-agent-subthread-${rec.id}`}
                    {...bindThreadPress(rec, () => {
                      setSelectedAgentId(agent.id);
                      onSelectThread(rec);
                    })}
                    className={cn(
                      "flex min-h-[34px] w-full items-center justify-between gap-1.5 rounded-lg px-2 py-1 text-left text-xs transition-colors",
                      isRecActive
                        ? "bg-brand/10 font-medium text-brand"
                        : "text-foreground-secondary hover:bg-surface-hover hover:text-foreground",
                    )}
                  >
                    <span className="flex min-w-0 flex-1 items-center gap-1.5">
                      <StatusDot
                        tone={resolveThreadDotVariant(rec.status)}
                        size="sm"
                        className="shrink-0"
                      />
                      <span className="min-w-0 flex-1 truncate">{label}</span>
                      {pinnedThreadSet.has(rec.id) ? (
                        <Pin
                          size={10}
                          strokeWidth={2}
                          aria-hidden="true"
                          className="shrink-0 text-brand"
                        />
                      ) : null}
                      {isPrimary ? (
                        <span className="shrink-0 rounded bg-background-secondary px-1 py-0.5 text-[9.5px] font-medium text-foreground-muted">
                          {isZh ? "主会话" : "Main"}
                        </span>
                      ) : null}
                    </span>
                    {recAge ? (
                      <span className="shrink-0 font-mono text-[10px] tabular-nums text-foreground-muted">
                        {recAge}
                      </span>
                    ) : null}
                  </UnstyledAction>
                );
              })}
              {onStartAgentThread ? (
                <UnstyledAction
                  data-testid={`foldable-agent-subthreads-new-${agent.id}`}
                  onClick={() => void handleStartAgentSession(agent)}
                  className="flex min-h-[32px] w-full items-center gap-1.5 rounded-lg px-2 py-1 text-left text-xs font-medium text-foreground-muted transition-colors hover:bg-surface-hover hover:text-foreground"
                >
                  <Plus size={11} strokeWidth={2} />
                  <span>{isZh ? "新建会话" : "New chat"}</span>
                </UnstyledAction>
              ) : null}
            </div>
          ) : null}
        </div>
      );
    };

    const foldableDetailPanes = (
      <>
        {/* Right Detail Pane: Single-header Live Chat (full-width in Focus Mode, 50% in Stage Split) */}
        <section
          data-testid="foldable-detail-pane"
          style={
            showFoldableSplitStage
              ? { width: foldableSplit.leftPaneWidth }
              : undefined
          }
          className={cn(
            "box-border flex min-h-0 flex-col overflow-hidden bg-background-secondary",
            showFoldableSplitStage
              ? "shrink-0 border-r border-border-outline"
              : "min-w-0 flex-1",
          )}
        >
          {/* Pinned main lines & unread attention strip when left Master pane is collapsed */}
          {!showFoldableMasterPane && mobileImMode === "classic"
            ? renderPinnedFocusStrip("detail")
            : null}

          <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
            {renderChat?.({
              activeThread,
              activeStageTab: shownStageTab,
              onSelectStageTab: handleOpenStageTab,
              stageOpen: foldableStageOpen,
              onToggleStage: () => setFoldableStageOpen((prev) => !prev),
              expandControl: foldableListToggleButton,
            })}
          </div>
        </section>

        {/* Right Half Stage Split (hinge-aligned 50/50; auto-yields left list) */}
        {showFoldableSplitStage ? (
          <section
            className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background-secondary"
            aria-label="Live stage"
            data-testid="precision-live-stage"
          >
            <div className="box-border flex h-[52px] shrink-0 items-center justify-between gap-1 border-b border-border-outline bg-surface px-3">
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
            <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-surface">
              {renderStageBody()}
            </div>
          </section>
        ) : null}
      </>
    );
    // The list and the pages it switches to stand on the left; the chat has the rest,
    // down to the bottom edge
    const leftWidth = "w-[clamp(300px,46%,420px)]";
    const navBar = (
      <nav
        aria-label={isZh ? "主导航" : "Main navigation"}
        data-testid="precision-foldable-dock"
        className={cn(
          "flex shrink-0 items-center px-1.5",
          !nativeSafeAreaHandled && "pb-[env(safe-area-inset-bottom)]",
        )}
      >
        {mainNavButtons("bar")}
      </nav>
    );
    // These pages have a list of their own on the left, with the navigation under it
    const pageHasNav =
      mobileImMode === "inbox" &&
      (activeNav === "tasks" || activeNav === "docs" || activeNav === "files");
    const pageNavigation = pageHasNav ? (
      <>
        {dockAccessory ? (
          <div className="flex shrink-0 justify-end px-3 pb-2">{dockAccessory}</div>
        ) : null}
        <div data-notice-avoid="" className="shrink-0 border-t border-border">
          {navBar}
        </div>
      </>
    ) : undefined;
    const foldablePage = (
      <PageFrameProvider
        frame={{
          density: "touch",
          split: true,
          account: accountMenu,
          navigation: pageNavigation,
          listWidthClassName: leftWidth,
        }}
      >
        <div
          // Pages share a Suspense boundary: without a key, the one just left stays in the
          // document, navigation included, while the next one loads
          key={activeNav}
          className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
          data-testid={`precision-view-${activeNav}`}
        >
          {activeNav === "tasks"
            ? renderMultiList?.({
                activeThread,
                onNewTask,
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
      </PageFrameProvider>
    );

    if (mobileImMode === "inbox") {
      return (
        <div
          data-testid="precision-mobile-foldable"
          data-active-nav={activeNav}
          className={cn(
            "box-border flex h-[100dvh] w-screen flex-col overflow-hidden bg-sidebar font-sans text-foreground",
            !nativeSafeAreaHandled && "pt-[env(safe-area-inset-top)]",
          )}
        >
          <main data-testid="precision-main-panel" className="flex min-h-0 min-w-0 flex-1 flex-col">
            {foldableShowingConversation ? (
              <div
                className="flex min-h-0 min-w-0 flex-1 overflow-hidden"
                data-testid="precision-chat-split"
              >
                {showFoldableMasterPane ? (
                  <aside
                    data-testid="foldable-master-pane"
                    className={cn(
                      "flex shrink-0 flex-col overflow-hidden border-r border-border bg-sidebar",
                      leftWidth,
                    )}
                  >
                    {listHeader}
                    {listBody}
                    {dockAccessory ? (
                      <div className="flex shrink-0 justify-end px-3 pb-2">{dockAccessory}</div>
                    ) : null}
                    <div data-notice-avoid="" className="shrink-0 border-t border-border">
                      {navBar}
                    </div>
                  </aside>
                ) : null}
                {foldableDetailPanes}
              </div>
            ) : (
              <>
                {foldablePage}
                {!phoneDockHidden && !pageHasNav ? (
                  <div data-notice-avoid="" className="flex shrink-0 items-center border-t border-border bg-sidebar">
                    <div className={cn("shrink-0", leftWidth)}>{navBar}</div>
                    <div className="flex min-w-0 flex-1 justify-end px-3">{dockAccessory}</div>
                  </div>
                ) : null}
              </>
            )}
          </main>
          {drawerOverlay}
          {agentActionSheet}
          {exitHintToast}
        </div>
      );
    }

    const foldableNavItems: {
      id: PrecisionPrimaryView;
      label: string;
      icon: React.ComponentType<{ size?: number; strokeWidth?: number }>;
      badgeCount?: number;
      attentionDot?: boolean;
    }[] = [
      {
        id: "chat",
        label: isZh ? "消息" : "Messages",
        icon: MessageSquare,
        badgeCount:
          chatAttentionCount > 0
            ? chatAttentionCount
            : waitingThreadCount > 0
              ? waitingThreadCount
              : undefined,
      },
      {
        id: "bots",
        label: isZh ? "团队" : "Team",
        icon: Sparkles,
        badgeCount: unreadAgentCount > 0 ? unreadAgentCount : undefined,
      },
      { id: "tasks", label: isZh ? "任务" : "Tasks", icon: CheckSquare },
      { id: "docs", label: isZh ? "产出" : "Artifacts", icon: Shapes },
      { id: "files", label: isZh ? "电脑" : "Computer", icon: Monitor },
      {
        id: "settings",
        label: isZh ? "设置" : "Settings",
        icon: Settings,
        attentionDot: settingsAttention,
      },
    ];

    return (
      <div
        data-testid="precision-mobile-foldable"
        data-active-nav={activeNav}
        className={cn(
          "box-border flex h-[100dvh] w-screen flex-col overflow-hidden bg-sidebar font-sans text-foreground",
          !nativeSafeAreaHandled && "pt-[max(6px,env(safe-area-inset-top))]",
        )}
      >
        {/* Main Frame Card — full width, zero wasted side rail */}
        <main
          data-testid="precision-main-panel"
          className={cn(
            "box-border mx-2 mt-1.5 flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-2xl border border-border-outline bg-background-secondary bg-clip-padding shadow-sm",
            phoneDockHidden && "mb-2",
          )}
        >
          {foldableShowingConversation ? (
            <div
              className="flex min-h-0 min-w-0 flex-1 overflow-hidden"
              data-testid="precision-chat-split"
            >
              {/* Left Master Pane: Unified Space Switcher + Agents / Chats List */}
              {showFoldableMasterPane ? (
                <aside
                  data-testid="foldable-master-pane"
                  className="flex w-[clamp(248px,32vw,292px)] shrink-0 flex-col overflow-hidden border-r border-border-outline bg-surface"
                >
                  {/* Flush 48px Space Switcher + Quick Create Header */}
                  <div className="box-border flex h-12 shrink-0 items-center justify-between gap-1.5 border-b border-border-outline/70 px-2.5">
                    <Popover
                      open={drawerSpaceSwitcherOpen}
                      onOpenChange={setDrawerSpaceSwitcherOpen}
                    >
                      <PopoverTrigger
                        data-testid="foldable-space-switcher-trigger"
                        className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-xl px-1.5 py-1.5 text-left transition-colors hover:bg-surface-hover"
                      >
                        <WorkspaceSquareLogo
                          kind={activeSpaceObj ? "space" : "org"}
                          name={
                            activeSpaceObj ? activeSpaceObj.name : resolvedOrgName
                          }
                          logo={activeSpaceObj ? activeSpaceObj.logo : orgLogo}
                          color={activeSpaceObj?.color}
                          size="sm"
                        />
                        <span className="flex min-w-0 flex-1 flex-col">
                          <span className="truncate text-[13px] font-semibold leading-tight text-foreground">
                            {activeSpaceObj
                              ? activeSpaceObj.name
                              : resolvedOrgName}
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
                            "flex w-full items-center justify-between gap-2 rounded-lg px-2 py-2 text-left transition-colors",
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
                          <div className="flex max-h-60 flex-col gap-0.5 overflow-y-auto">
                            {unifiedSpaces.map((sp) => {
                              const isSelected = activeOfficeSpaceId === sp.id;
                              return (
                                <div
                                  key={sp.id}
                                  className="flex w-full items-center gap-1"
                                >
                                  <UnstyledAction
                                    onClick={() => {
                                      handleSelectOfficeSpace(sp.id);
                                      setDrawerSpaceSwitcherOpen(false);
                                    }}
                                    className={cn(
                                      "flex min-w-0 flex-1 items-center justify-between gap-2 rounded-lg px-2 py-2 text-left text-[13px] transition-colors",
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
                                      variant={
                                        sp.kind === "local" ? "secondary" : "brand"
                                      }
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
                                      aria-label={
                                        isZh
                                          ? `编辑 ${sp.name} Logo`
                                          : `Edit ${sp.name} logo`
                                      }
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


                    {foldableMasterMode === "bots" && onNewAgent ? (
                      <IconButton
                        variant="primary"
                        size="icon-sm"
                        data-testid="foldable-new-agent-btn"
                        aria-label={isZh ? "新建智能体" : "New Agent"}
                        title={isZh ? "新建智能体" : "New Agent"}
                        onClick={onNewAgent}
                        className="h-8 w-8 shrink-0 rounded-lg"
                      >
                        <Plus size={15} strokeWidth={2.2} />
                      </IconButton>
                    ) : onNewChat ? (
                      <IconButton
                        variant="primary"
                        size="icon-sm"
                        data-testid="foldable-new-chat-btn"
                        aria-label={isZh ? "新对话" : "New chat"}
                        title={isZh ? "新对话" : "New chat"}
                        onClick={onNewChat}
                        className="h-8 w-8 shrink-0 rounded-lg"
                      >
                        <Plus size={15} strokeWidth={2.2} />
                      </IconButton>
                    ) : null}
                  </div>

                  {/* Unified Segment Toggle: Chats | Agents */}
                  <div className="shrink-0 px-2.5 pt-2 pb-1.5">
                    <div className="grid grid-cols-2 gap-1 rounded-xl bg-background-secondary p-1">
                      <UnstyledAction
                        data-testid="foldable-master-tab-chat"
                        onClick={() => handleSelectNav("chat")}
                        className={cn(
                          "flex h-8 items-center justify-center gap-1.5 rounded-lg text-xs font-medium transition-colors",
                          foldableMasterMode === "chat"
                            ? "bg-surface text-foreground shadow-xs"
                            : "text-foreground-muted hover:text-foreground",
                        )}
                      >
                        <span>{isZh ? "消息" : "Messages"}</span>
                        <span className="font-mono text-[10.5px] opacity-70">
                          {regularThreads.length}
                        </span>
                      </UnstyledAction>
                      <UnstyledAction
                        data-testid="foldable-master-tab-bots"
                        onClick={() => handleSelectNav("bots")}
                        className={cn(
                          "relative flex h-8 items-center justify-center gap-1.5 rounded-lg text-xs font-medium transition-colors",
                          foldableMasterMode === "bots"
                            ? "bg-surface text-foreground shadow-xs"
                            : "text-foreground-muted hover:text-foreground",
                        )}
                      >
                        <span>{isZh ? "团队" : "Team"}</span>
                        <span className="font-mono text-[10.5px] opacity-70">
                          {scopedAgents.length}
                        </span>
                        {unreadAgentCount > 0 ? (
                          <span className="size-1.5 rounded-full bg-brand" />
                        ) : null}
                      </UnstyledAction>
                    </div>
                  </div>

                  {/* Pinned main lines & unread attention strip (shown in classic tree/list modes) */}
                  {renderPinnedFocusStrip("master")}

                  {/* Master List Body */}
                  {foldableMasterMode === "bots" ? (
                    <div
                      className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-x-hidden overflow-y-auto px-2 pb-2"
                      role="list"
                      aria-label={isZh ? "智能体" : "Agents"}
                      data-testid="foldable-agents-list"
                    >
                      {canShowAgentsFocusFilter ? (
                        <div className="flex items-center justify-between gap-1 px-1 pb-1">
                          <span className="text-[11px] font-medium text-foreground-muted">
                            {effectiveAgentsFocusOnly
                              ? isZh
                                ? `置顶+未读 (${mobileVisibleAgents.length})`
                                : `Pinned & unread (${mobileVisibleAgents.length})`
                              : isZh
                                ? `全部 (${scopedAgents.length})`
                                : `All (${scopedAgents.length})`}
                          </span>
                          <ActionChip
                            active={effectiveAgentsFocusOnly}
                            data-testid="mobile-agents-focus-filter"
                            aria-pressed={effectiveAgentsFocusOnly}
                            onClick={() =>
                              setMobileAgentsFocusOnly((prev) => !prev)
                            }
                            className="h-6 gap-1 px-2 text-[11px]"
                          >
                            <Pin size={10} strokeWidth={2} />
                            <span>{isZh ? "聚焦" : "Focus"}</span>
                          </ActionChip>
                        </div>
                      ) : null}

                      {mobileShowAgentQuickFilter ? (
                        <div className="relative px-0.5 pb-1.5">
                          <Search
                            size={12}
                            className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-foreground-muted"
                            aria-hidden="true"
                          />
                          <Input
                            size="sm"
                            value={mobileAgentQuery}
                            onChange={(e) => setMobileAgentQuery(e.target.value)}
                            placeholder={
                              isZh ? "搜索智能体…" : "Filter agents…"
                            }
                            aria-label={isZh ? "筛选智能体" : "Filter agents"}
                            className="pl-7 pr-6 text-xs"
                          />
                          {mobileAgentQuery ? (
                            <IconButton
                              variant="ghost"
                              size="icon-xs"
                              onClick={() => setMobileAgentQuery("")}
                              aria-label={isZh ? "清空筛选" : "Clear filter"}
                              className="absolute top-1/2 right-1.5 h-5 w-5 -translate-y-1/2 text-foreground-muted"
                            >
                              <X size={11} />
                            </IconButton>
                          ) : null}
                        </div>
                      ) : null}

                      {scopedAgents.length === 0 ? (
                        <div className="px-2 py-6 text-center text-xs leading-relaxed text-foreground-muted">
                          {isZh
                            ? "当前空间暂无智能体，点右上角 + 新建。"
                            : "No Agents in this Space yet."}
                        </div>
                      ) : mobileVisibleAgents.length === 0 ? (
                        <div className="px-2 py-6 text-center text-xs text-foreground-muted">
                          {effectiveAgentsFocusOnly
                            ? isZh
                              ? "没有置顶或未读的智能体"
                              : "No pinned or unread Agents"
                            : isZh
                              ? "没有匹配的智能体"
                              : "No matching Agents"}
                        </div>
                      ) : !mobileIsGroupedBotList || effectiveAgentsFocusOnly ? (
                        mobileVisibleAgents.map(renderFoldableAgentRow)
                      ) : (
                        mobileBotGroups.map((group) => {
                          const isCollapsed =
                            !mobileAgentQuery.trim() &&
                            Boolean(mobileCollapsedBotGroups[group.id]);
                          return (
                            <div
                              key={group.id}
                              className="mb-1 flex flex-col gap-0.5"
                            >
                              <UnstyledAction
                                onClick={() =>
                                  toggleMobileBotGroupCollapsed(group.id)
                                }
                                aria-expanded={!isCollapsed}
                                className="flex min-h-[32px] w-full items-center gap-1.5 rounded-lg px-2 py-1 text-left text-xs font-medium text-foreground-secondary transition-colors hover:bg-surface-hover/60 hover:text-foreground"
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
                                    data-testid={`foldable-bot-group-overdue-${group.id}`}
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
                                    data-testid={`foldable-bot-group-soon-${group.id}`}
                                    className="inline-flex h-[16px] shrink-0 items-center justify-center rounded-full border border-amber-500/25 bg-amber-500/14 px-1 font-sans text-[9.5px] font-medium leading-none text-amber-700 dark:text-amber-300"
                                  >
                                    {isZh
                                      ? `临期 ${group.soonCount}`
                                      : `${group.soonCount} soon`}
                                  </span>
                                ) : null}
                                {isCollapsed &&
                                (group.waitingCount > 0 ||
                                  group.waitingAgentCount > 0) ? (
                                  <span className="inline-flex h-[16px] min-w-[16px] shrink-0 items-center justify-center rounded-full bg-amber-500/15 px-1 font-mono text-[10px] font-semibold text-amber-600 dark:text-amber-400">
                                    {group.waitingCount > 0
                                      ? group.waitingCount
                                      : group.waitingAgentCount}
                                  </span>
                                ) : null}
                                {isCollapsed && group.unreadCount > 0 ? (
                                  <span className="inline-flex h-[16px] min-w-[16px] shrink-0 items-center justify-center rounded-full bg-red-500 px-1 font-mono text-[10px] font-semibold leading-none text-white">
                                    {group.unreadCount > 99
                                      ? "99+"
                                      : group.unreadCount}
                                  </span>
                                ) : null}
                                <span className="shrink-0 font-mono text-[10.5px] text-foreground-muted">
                                  ({group.totalCount})
                                </span>
                              </UnstyledAction>
                              {!isCollapsed ? (
                                <div className="flex flex-col gap-0.5">
                                  {group.agents.map(renderFoldableAgentRow)}
                                </div>
                              ) : null}
                            </div>
                          );
                        })
                      )}
                    </div>
                  ) : (
                    <div
                      className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-x-hidden overflow-y-auto px-2 pb-2"
                      data-testid="foldable-chats-list"
                      data-thread-view={threadViewMode}
                    >
                      <div className="flex items-center justify-between gap-1 px-1 pb-1.5">
                        {agents.length > 0 ? (
                          <div className="flex min-w-0 items-center gap-1">
                            {(
                              [
                                { id: "all", label: isZh ? "全部" : "All" },
                                {
                                  id: "agent",
                                  label: isZh ? "智能体" : "Agents",
                                },
                                { id: "adhoc", label: isZh ? "临时" : "Ad-hoc" },
                              ] as const
                            ).map((tab) => (
                              <ActionChip
                                key={tab.id}
                                active={threadScopeFilter === tab.id}
                                onClick={() => setThreadScopeFilter(tab.id)}
                                className="h-6 px-2 text-[11px]"
                              >
                                {tab.label}
                              </ActionChip>
                            ))}
                          </div>
                        ) : (
                          <span className="text-[11px] font-medium text-foreground-muted">
                            {isZh ? "最近对话" : "Recent"}
                          </span>
                        )}
                        <div className="inline-flex shrink-0 items-center gap-0.5">
                          {threadViewMode === "recent" ? (
                            <IconButton
                              variant="ghost"
                              size="icon-xs"
                              onClick={handleToggleThreadSortMode}
                              aria-label={
                                threadSortMode === "recent"
                                  ? isZh
                                    ? "按最近交互排序"
                                    : "Recent activity"
                                  : isZh
                                    ? "按编号倒序"
                                    : "Issue ID"
                              }
                              className="h-6 w-6 rounded-md text-foreground-muted"
                            >
                              {threadSortMode === "recent" ? (
                                <Clock size={12} strokeWidth={2} />
                              ) : (
                                <Hash size={12} strokeWidth={2} />
                              )}
                            </IconButton>
                          ) : null}
                          <IconButton
                            variant="ghost"
                            size="icon-xs"
                            onClick={() =>
                              handleChangeThreadViewMode(
                                threadViewMode === "recent"
                                  ? "project"
                                  : "recent",
                              )
                            }
                            aria-label={
                              threadViewMode === "recent"
                                ? isZh
                                  ? "切换按项目分组"
                                  : "Group by project"
                                : isZh
                                  ? "切换平铺列表"
                                  : "Flat list"
                            }
                            className="h-6 w-6 rounded-md text-foreground-muted"
                          >
                            {threadViewMode === "recent" ? (
                              <FolderTree size={12} strokeWidth={2} />
                            ) : (
                              <List size={12} strokeWidth={2} />
                            )}
                          </IconButton>
                        </div>
                      </div>

                      {threadViewMode === "project"
                        ? groupThreadsByProject(scopedThreads).map((group) => {
                            const isCollapsed = Boolean(
                              collapsedProjects[group.key],
                            );
                            const hasMultipleOrNamedWorktrees =
                              group.worktrees.length > 1 ||
                              group.worktrees.some((wt) => wt.name !== null);
                            return (
                              <div
                                key={group.key}
                                className="mb-1 flex flex-col gap-0.5"
                              >
                                <UnstyledAction
                                  onClick={() =>
                                    toggleProjectCollapsed(group.key)
                                  }
                                  className="flex min-h-[30px] w-full items-center gap-1.5 rounded-md px-1.5 py-1 text-left text-xs font-medium text-foreground-secondary"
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
                                  <span className="shrink-0 font-mono text-[10.5px] text-foreground-muted">
                                    {group.totalCount}
                                  </span>
                                </UnstyledAction>
                                {!isCollapsed ? (
                                  <div className="flex flex-col gap-0.5 pl-2">
                                    {group.worktrees.map((wt) => (
                                      <div
                                        key={wt.key}
                                        className="flex flex-col gap-0.5"
                                      >
                                        {hasMultipleOrNamedWorktrees ? (
                                          <div className="flex items-center justify-between gap-1 px-2 pt-1 pb-0.5">
                                            <span className="inline-flex min-w-0 items-center gap-1 font-mono text-[10.5px] text-foreground-muted">
                                              <GitBranch
                                                size={11}
                                                strokeWidth={1.8}
                                                className="shrink-0"
                                              />
                                              <span className="truncate">
                                                {wt.name ??
                                                  (isZh ? "主工作区" : "main")}
                                              </span>
                                            </span>
                                          </div>
                                        ) : null}
                                        {renderThreadEntries(
                                          flatThreadList(
                                            wt.threads,
                                            threadOrigins,
                                            hiddenThreadIds,
                                          ),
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
                          className="mx-1 mt-2 justify-center text-xs text-foreground-muted"
                          onClick={() =>
                            setFoldedDoneThreadsShown(!foldedDoneThreadsShown)
                          }
                        >
                          {formatFoldedDoneToggle(
                            foldedDoneThreadIds.size,
                            foldedDoneThreadsShown,
                            isZh,
                          )}
                        </Button>
                      ) : null}
                    </div>
                  )}

                  {/* Compact Relay Status Footer */}
                  {relay ? (
                    <div className="shrink-0 border-t border-border-outline/70 p-2">
                      <ActionChip
                        onClick={() => onRelayClick?.()}
                        className="flex h-8 w-full justify-between gap-2 rounded-lg px-2 text-[11.5px]"
                      >
                        <span className="inline-flex min-w-0 items-center gap-1.5">
                          <StatusDot
                            tone={relay.mode === "offline" ? "err" : "ok"}
                            size="sm"
                          />
                          <span className="truncate font-medium text-foreground">
                            {relay.machineName}
                          </span>
                        </span>
                        <span className="shrink-0 text-[10.5px] text-foreground-muted">
                          {relay.mode === "offline"
                            ? isZh
                              ? "离线"
                              : "Offline"
                            : relay.mode === "direct"
                              ? isZh
                                ? "直连"
                                : "LAN"
                              : isZh
                                ? "中继"
                                : "Relay"}
                        </span>
                      </ActionChip>
                    </div>
                  ) : null}
                </aside>
              ) : null}

              {foldableDetailPanes}
            </div>
          ) : (
            foldablePage
          )}
        </main>

        {/* Thumb-Reachable Bottom Navigation Bar (eliminates top-left rail & hamburger reach) */}
        {!phoneDockHidden ? (
          <nav
            aria-label={isZh ? "折叠屏底部导航" : "Foldable navigation"}
            data-testid="precision-foldable-dock"
            className={cn(
              "flex shrink-0 items-center justify-between gap-2 px-3 pt-1.5",
              nativeSafeAreaHandled
                ? "pb-2"
                : "pb-[max(8px,env(safe-area-inset-bottom))]",
            )}
          >
            <div className="flex min-w-0 flex-1 items-center justify-center">
              <div className="inline-flex items-center gap-0.5 rounded-full border border-border-outline bg-popover/90 p-1 shadow-sm backdrop-blur-xl">
                {foldableNavItems.map(
                  ({ id, label, icon: Icon, badgeCount, attentionDot }) => {
                    const active = activeNav === id;
                    return (
                      <UnstyledAction
                        key={id}
                        data-testid={`precision-nav-${id}`}
                        data-active={active ? "" : undefined}
                        aria-current={active ? "page" : undefined}
                        onClick={() => {
                          if (
                            (id === "chat" || id === "bots") &&
                            activeNav === id
                          ) {
                            // Tapping active Messages/Agents tab toggles left list back open if hidden
                            setFoldableStageOpen(false);
                            setFoldableListCollapsed(false);
                            return;
                          }
                          handleSelectNav(id);
                        }}
                        className={cn(
                          "relative flex h-9 items-center gap-1.5 rounded-full px-3 text-xs font-medium transition-colors",
                          active
                            ? "bg-accent text-foreground shadow-2xs"
                            : "text-muted-foreground hover:text-foreground",
                        )}
                      >
                        <span
                          className={cn(
                            "flex shrink-0 items-center justify-center",
                            active && "text-primary",
                          )}
                        >
                          <Icon size={16} strokeWidth={active ? 2.1 : 1.8} />
                        </span>
                        <span className="whitespace-nowrap">{label}</span>
                        {badgeCount && badgeCount > 0 ? (
                          <span
                            className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-danger px-1 font-mono text-[10px] font-semibold leading-none text-white"
                          >
                            {badgeCount > 99 ? "99+" : badgeCount}
                          </span>
                        ) : attentionDot ? (
                          <span
                            aria-hidden="true"
                            className="size-1.5 rounded-full bg-brand"
                          />
                        ) : null}
                      </UnstyledAction>
                    );
                  },
                )}
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              {dockAccessory}
              <FeedbackEntryButton
                isZh={isZh}
                size="icon-sm"
                iconSize={16}
                className="h-9 w-9 rounded-full border border-border-outline bg-surface text-foreground-muted"
              />
            </div>
          </nav>
        ) : null}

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
    (activeNav === "chat" && !showingPhoneInbox) ||
    (activeNav === "bots" && botChatOpen);
  // Tasks and Artifacts each own their own compact 2-row Coss header on phone
  // (mode/list switcher + actions, then search/controls), so omit the redundant
  // outer "☰ 任务 / 产出" top bar.
  // An Agent's page owns its header too (back button, name, profile actions).
  // The message and agent lists, and a first run with nothing to list yet
  const showingListHeader =
    mobileImMode === "inbox" &&
    (showingPhoneInbox || showingBotsRoster || (activeNav === "chat" && !hasPhoneInboxEntries));
  /** A conversation opened from a list has the screen to itself, with a back button. */
  const phoneChatFillsScreen =
    mobileImMode === "inbox" &&
    (showingPhoneInboxChat || showingBotsWorkspace || (activeNav === "bots" && botChatOpen));
  // Its `ListHeader` is the top of the screen
  const pageHasOwnHeader =
    activeNav === "tasks" || activeNav === "docs" || activeNav === "files";
  const hidePhoneTopBar =
    pageHasOwnHeader ||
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
      {showingListHeader ? (
        <header
          className={cn("shrink-0", !nativeSafeAreaHandled && "pt-[env(safe-area-inset-top)]")}
        >
          {listHeader}
        </header>
      ) : null}
      {/* Safe-area top bar (hidden on Tasks where CloudMultiListView owns the top chrome) */}
      {!hidePhoneTopBar && !showingListHeader ? (
      <header
        className={cn(
          "box-border flex shrink-0 items-center justify-between gap-2 border-b border-border-outline bg-surface py-1",
          showingConversation ? "min-h-14 pr-3 pl-1.5" : "px-3 py-2",
          !nativeSafeAreaHandled &&
            (showingConversation
              ? "pt-[max(4px,env(safe-area-inset-top))]"
              : "pt-[max(8px,env(safe-area-inset-top))]"),
        )}
      >
        <div className={cn("flex min-w-0 items-center", showingConversation ? "gap-1.5" : "gap-2")}>
          {activeNav === "bots" && (botChatOpen || showingBotsWorkspace) ? (
            <PhoneChatBack
              count={showingConversation ? otherAttentionCount : 0}
              label={isZh ? "返回智能体列表" : "Back to agents"}
              isZh={isZh}
              data-testid="precision-mobile-bots-back-btn"
              onClick={() => {
                setBotChatOpen(false);
                setAgentWorkspaceOpen(false);
              }}
            />
          ) : showingPhoneInboxChat ? (
            <PhoneChatBack
              count={otherAttentionCount}
              label={isZh ? "返回消息列表" : "Back to messages"}
              isZh={isZh}
              data-testid="precision-mobile-inbox-back-btn"
              onClick={() => setPhoneInboxChatOpen(false)}
            />
          ) : mobileImMode === "inbox" && activeNav === "settings" ? (
            <IconButton
              variant="ghost"
              size="icon-sm"
              onClick={() => handleSelectNav("chat")}
              aria-label={isZh ? "返回消息列表" : "Back to messages"}
              data-testid="precision-mobile-settings-back-btn"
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
          {showingConversation && activeThread && renderChatTitle ? (
            renderChatTitle({
              activeThread,
              onShowSummary: () => handleOpenStageTab("summary"),
            })
          ) : (
            <div className="flex min-w-0 items-center gap-2">
              {showingBotsWorkspace && workspaceAgent ? (
                <AgentAvatarBadge agent={workspaceAgent} size="xs" />
              ) : null}
              <span className="truncate text-sm font-semibold text-foreground">
                {showingBotsRoster
                  ? `${isZh ? "智能体" : "Agents"}${scopedAgents.length > 0 ? ` (${scopedAgents.length})` : ""}`
                  : showingBotsWorkspace
                    ? (workspaceAgent?.name ?? (isZh ? "智能体" : "Agent"))
                    : showingConversation
                      ? isZh
                        ? "新建对话"
                        : "New chat"
                      : isZh
                        ? "设置"
                        : "Settings"}
              </span>
            </div>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {showingBotsRoster ? (
            <>
              <IconButton
                variant="ghost"
                size="icon-sm"
                active={phoneBotsSearchOpen}
                aria-pressed={phoneBotsSearchOpen}
                aria-label={isZh ? "搜索智能体" : "Search agents"}
                title={isZh ? "搜索智能体" : "Search agents"}
                data-testid="phone-bots-search-toggle"
                onClick={() => setPhoneBotsSearchOpen((prev) => !prev)}
              >
                <Search size={16} strokeWidth={1.9} />
              </IconButton>
              {onNewAgent ? (
                <Button
                  variant="primary"
                  size="xs"
                  data-testid="phone-bots-new-agent"
                  onClick={onNewAgent}
                  className="h-7 gap-1 rounded-lg px-2.5 text-xs font-medium"
                >
                  <Plus size={13} strokeWidth={2.2} />
                  <span>{isZh ? "新建" : "New"}</span>
                </Button>
              ) : null}
            </>
          ) : null}
          {/* One button on phones, so the title keeps its room: every action is in the menu */}
          {showingConversation ? (
            <DropdownMenu>
              <MenuTrigger
                render={
                  <IconButton
                    variant="ghost"
                    size="icon-sm"
                    aria-label={isZh ? "更多对话操作" : "More chat actions"}
                    title={isZh ? "更多对话操作" : "More chat actions"}
                    data-testid="precision-mobile-header-more-menu"
                  />
                }
              >
                <MoreHorizontal size={20} strokeWidth={1.85} />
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
                      onNewClone={
                        activeAgent && onStartAgentThread
                          ? () => {
                              void handleStartAgentSession(activeAgent);
                            }
                          : undefined
                      }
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
                    {activeAgent && onForkThreadToBot ? (
                      <MenuItem
                        data-testid="precision-mobile-header-fork-bot"
                        onClick={() => onForkThreadToBot(activeThread, activeAgent)}
                      >
                        <GitFork size={14} />
                        <span>
                          {isZh ? "独立分叉为新智能体…" : "Fork into new Agent…"}
                        </span>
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
                        <span>{isZh ? "交给智能体接管" : "Hand off to Agent"}</span>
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
                          <span>
                            {activeAgent
                              ? isZh
                                ? "关闭此分身"
                                : "Close clone session"
                              : isZh
                                ? "删除对话"
                                : "Delete chat"}
                          </span>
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
          (phoneDockHidden || phoneChatFillsScreen) &&
            !keyboardOpen &&
            !nativeSafeAreaHandled &&
            "pb-[env(safe-area-inset-bottom)]",
          hidePhoneTopBar && !pageHasOwnHeader && "bg-background-secondary",
          hidePhoneTopBar &&
            !nativeSafeAreaHandled &&
            (pageHasOwnHeader
              ? "pt-[env(safe-area-inset-top)]"
              : "pt-[max(8px,env(safe-area-inset-top))]"),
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
        ) : showingPhoneInbox || (showingBotsRoster && mobileImMode === "inbox") ? (
          listBody
        ) : showingBotsRoster ? (
          <div
            className="flex min-h-0 flex-1 flex-col overflow-hidden bg-surface"
            data-testid="precision-mobile-bots-page"
          >
            {renderPinnedFocusStrip("phone-roster")}
            <PrecisionPixelOffice
              compact
              compactSearchOpen={phoneBotsSearchOpen}
              onCompactSearchOpenChange={setPhoneBotsSearchOpen}
              hideCompactNewButton={Boolean(onNewAgent)}
              pinnedThreadIds={pinnedThreadIds}
              onTogglePinThread={togglePinThread}
              agents={agents}
              spaces={spaces}
              unifiedSpaces={unifiedSpaces}
              orgName={orgName}
              onRenameOrg={onRenameOrg}
              threads={threads}
              selectedSpaceId={activeOfficeSpaceId}
              selectedAgentId={selectedAgentId}
              activeThreadId={activeThread?.id ?? null}
              onSelectSpace={handleSelectOfficeSpace}
              onCreateSpace={onCreateSpace}
              onMoveAgentToSpace={onMoveAgentToSpace}
              cloudSignedIn={cloudSignedIn}
              onPromoteSpaceToCloud={onPromoteSpaceToCloud}
              cloudTeamMembers={cloudTeamMembers}
              onOpenThread={(record) => {
                const owner = agentByTerminalId.get(record.id);
                if (owner) setSelectedAgentId(owner.id);
                onSelectThread(record);
                setAgentWorkspaceOpen(false);
                setBotChatOpen(true);
              }}
              onStartAgentThread={
                onStartAgentThread ? handleStartAgentSession : undefined
              }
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
          : activeNav === "tasks" || activeNav === "docs" || activeNav === "files"
            ? (
                <PageFrameProvider frame={{ density: "touch", split: false, account: accountMenu }}>
                  {activeNav === "tasks"
                    ? renderMultiList?.({
                        activeThread,
                        onNewTask,
                        onOpenThread: (id) => {
                          const matched = sortedThreads.find((r) => r.id === id || r.ref === id);
                          if (matched) onSelectThread(matched);
                          setActiveNav("chat");
                          setPhoneInboxChatOpen(true);
                        },
                      })
                    : activeNav === "docs"
                      ? renderTaskDoc?.({ mode: "doc", activeThread, surface: "nav" })
                      : renderFiles?.({
                          activeThread,
                          surface: "stage",
                          onOpenThread: openThreadFromNav,
                        })}
                </PageFrameProvider>
              )
            : renderSettings?.({ onClose: () => setActiveNav("chat") })}
      </main>

      {/* Floating 5-tab dock (hidden inside WeChat-style open inbox chat, doc canvas, or iOS keyboard) */}
      {!phoneDockHidden && !keyboardOpen && !phoneChatFillsScreen ? (
        <nav
          ref={dockRef}
          aria-label="Mobile navigation"
          data-testid="precision-mobile-dock"
          data-notice-avoid=""
          data-floating={dockFloats ? "" : undefined}
          className={cn(
            "shrink-0 px-3 pt-1.5",
            // The list fades out behind it, so no row shows through or below
            dockFloats &&
              "pointer-events-none absolute inset-x-0 bottom-0 z-20 bg-linear-to-t from-surface from-55% to-transparent pt-7",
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
          <div className="pointer-events-auto mx-auto grid max-w-md grid-cols-4 gap-0.5 rounded-full border bg-popover p-1 not-dark:bg-clip-padding shadow-lg/5">
            {mainNavButtons("dock")}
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
      {agentActionSheet}
      {exitHintToast}
    </div>
  );
}

export default PrecisionMobileShell;
