import { useHubPref } from "@/lib/useHubPref";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  FlaskConical,
  MessageSquarePlus,
  Sparkles,
  SquareTerminal,
  Users,
} from "lucide-react";
import type { LocalAgentTaskRecord, SpaceInfo } from "@offdesk/shared";
import type { BotGroupSummary } from "@/lib/botGroupsApi";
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
  BOT_GROUP_ORDER_PREF_KEY,
  parseBotGroupOrderMap,
} from "@/lib/botSidebarGrouping";
import { spaceSwitcherCopy } from "@/lib/orgLayer";
import { cn } from "@/lib/cn";
import { useOdkUiStore } from "@/lib/odkUiStore";
import {
  resolvePinnedThreadEntries,
  summarizeAttentionTargets,
} from "@/lib/pinnedUnreadFocus";
import type { ThreadLiveActivity } from "@/lib/threadLiveActivity";
import {
  type ThreadForkMap,
} from "@/lib/threadForks";
import { useVisualViewport } from "@/lib/hooks";
import { useI18n } from "@/lib/i18n";
import { clampListPaneWidth, useListPaneWidth } from "@/lib/listPaneResize";
import { useDockInset } from "@/lib/useDockInset";
import { nativePadsSafeArea, usePhoneKeyboardOpen } from "@/lib/usePhoneKeyboardOpen";
import { isIosWebKit } from "@/lib/iosFocusZoom";
import {
  calculateHingeSafeSplit,
  resolveMobileFormFactor,
} from "@/lib/mobileFormFactor";
import {
  MOBILE_RECENT_STORAGE_KEY,
  readStoredRecentEntries,
  recordRecentMobileEntry,
} from "@/lib/mobilePullDown";
import { PrecisionMobilePullDown } from "./PrecisionMobilePullDownTray.web";
import {
  canSwipeBack,
  swipeBack,
  useMobileBackHandler,
  useMobileBackNavigation,
  type MobileShellModalKind,
} from "@/lib/mobileBackNavigation";
import { isTauriIos } from "@/lib/platform";
import {
  resolveStableActiveThread,
  resolveThreadAgent,
} from "@/lib/precisionThreadGrouping";
import {
  sortActiveThreads,
  type PrecisionAgentMember,
  type PrecisionPrimaryView,
  type PrecisionRelayStatus,
  type PrecisionStageTab,
  effectiveStageTab,
  stageTabLabel,
  visibleStageTabs,
} from "./PrecisionDesktopShell.web";
import {
  DetailBar,
  DetailPane,
  DetailTabs,
  EdgeBack,
  ListPane,
  type DetailPlace,
  type PageFrame,
  Sheet,
  SheetPopup,
  PageFrameProvider,
} from "@/components/odk-ui";
import { collectAgentThreads, resolveAgentPrimaryThread } from "@/lib/agentThreads";
import {
  PrecisionAgentOpsPane,
  PrecisionAgentPage,
  PrecisionBotFatherPane,
} from "./PrecisionAgentPage.web";
import type { BotFatherLaunchRequest } from "./PrecisionBotFatherStudio.web";
import type { TeamOpsTab } from "./PrecisionTeamOpsDashboard.web";
import type { CloudTeamMember } from "@/lib/cloudClient";
import { PrecisionAccountMenu } from "./PrecisionAccountMenu.web";
import {
  PrecisionWorkspaceEditDialogs,
  type WorkspaceEditTarget,
} from "./PrecisionWorkspaceEditDialogs.web";
import { MAIN_NAV_ITEMS, MainNavButton, isMainNavActive } from "./PrecisionMainNav.web";
import {
  PrecisionMessageColumn,
  useInboxAgentsLayoutChoice,
  useMessageSearch,
  type CreateChoice,
} from "./PrecisionMessageColumn.web";
import {
  CreateBotGroupDialog,
  PrecisionBotGroupChat,
} from "./PrecisionBotGroupChat.web";

export interface PrecisionMobileShellProps {
  /** On top of the phone's dock (a row of its own) or in the foldable's side rail; it takes up room, so it covers nothing. */
  dockAccessory?: ReactNode;
  viewportWidth: number;
  viewportHeight: number;
  threads: readonly LocalAgentTaskRecord[];
  activeThreadId: string | null;
  onSelectThread: (record: LocalAgentTaskRecord) => void;
  onNewChat?: () => void;
  onNewTerminal?: () => void;
  onToggleQuickTerminal?: () => void;
  onNewTask?: () => void;
  onNewAgent?: () => void;
  /** Start a new session for a specific Agent directly from the foldable/phone Agent tree. */
  onStartAgentThread?: (
    agent: PrecisionAgentMember,
  ) => Promise<LocalAgentTaskRecord | null | void> | void;
  agents?: readonly PrecisionAgentMember[];
  hubLoading?: boolean;
  /** The first load isn't in yet: 消息 and the agents say so, not the half there is. */
  listLoading?: boolean;
  spaces?: readonly SpaceInfo[];
  botGroups?: readonly BotGroupSummary[];
  activeBotGroupId?: string | null;
  onSelectBotGroup?: (group: BotGroupSummary) => void;
  onClearBotGroup?: () => void;
  onCreateBotGroup?: () => void;
  onPeekThread?: (threadId: string, fallbackAgentId?: string) => void;
  threadLiveActivityById?: ReadonlyMap<string, ThreadLiveActivity>;
  /** Temporary engine-switch links (child → parent) used to nest chats. */
  threadForks?: ThreadForkMap;
  unifiedSpaces?: readonly UnifiedSpace[];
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
  onCreateSpace?: (input: { name: string; color?: string }) => Promise<SpaceInfo | void>;
  onMoveAgentToSpace?: (agentId: string, spaceId: string | null) => Promise<void>;
  cloudSignedIn?: boolean;
  onPromoteSpaceToCloud?: (space: UnifiedSpace) => Promise<unknown>;
  cloudTeamMembers?: readonly CloudTeamMember[];
  onSelectAgent?: (agent: PrecisionAgentMember) => void;
  onAdoptThread?: (record: LocalAgentTaskRecord) => void;
  onRenameThread?: (record: LocalAgentTaskRecord, nextTitle: string) => void;
  onSetAgentGroup?: (agentId: string, group: string | null) => Promise<void>;
  /** Saves the order of a space's agent groups. */
  onUpdateBotGroupOrder?: (spaceId: string, order: string[]) => Promise<void>;
  onArchiveAgent?: (
    agent: PrecisionAgentMember,
    options?: { force?: boolean },
  ) => Promise<unknown> | void;
  archivedAgents?: readonly PrecisionAgentMember[];
  onLoadArchivedAgents?: () => Promise<void> | void;
  onRestoreAgent?: (agentId: string) => Promise<unknown> | void;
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
  onDeleteThread?: (record: LocalAgentTaskRecord) => void;
  onDeleteThreads?: (records: readonly LocalAgentTaskRecord[]) => void;
  relay?: PrecisionRelayStatus;
  onRelayClick?: () => void;
  renderChat?: (ctx: {
    activeThread: LocalAgentTaskRecord | null;
    activeStageTab: PrecisionStageTab;
    onSelectStageTab: (tab: PrecisionStageTab) => void;
    stageOpen: boolean;
    onToggleStage: () => void;
    hideHeader?: boolean;
    /** Where the chat stands: the way back, expanding over the list. */
    place?: DetailPlace;
  }) => ReactNode;
  /** The 新对话 page, in place of the chat while `newChatOpen` (`useOdkUiStore`). */
  renderNewChat?: (ctx: { place: DetailPlace }) => ReactNode;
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
  /** Imperative one-shot request to switch the active mobile primary view (e.g., jumping to Tasks after creating a task). */
  focusNavRequest?: { nav: PrecisionPrimaryView; seq: number } | null;
  /** Optional imperative launch request to open @botfather Studio with target bot/mode/context. */
  botFatherLaunch?: BotFatherLaunchRequest | null;
}

export function PrecisionMobileShell({
  dockAccessory,
  viewportWidth,
  viewportHeight,
  threads,
  activeThreadId,
  onSelectThread,
  onNewChat,
  onNewTerminal,
  onToggleQuickTerminal,
  onNewTask,
  onNewAgent,
  onStartAgentThread,
  agents = [],
  hubLoading = false,
  listLoading = false,
  spaces = [],
  botGroups = [],
  activeBotGroupId: controlledBotGroupId,
  onSelectBotGroup,
  onClearBotGroup,
  onCreateBotGroup,
  onPeekThread,
  threadLiveActivityById,
  threadForks,
  unifiedSpaces = [],
  orgName,
  orgNameLoading,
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
  cloudSignedIn = false,
  onPromoteSpaceToCloud,
  cloudTeamMembers = [],
  onSelectAgent,
  onAdoptThread,
  onRenameThread,
  onSetAgentGroup,
  onUpdateBotGroupOrder,
  onArchiveAgent,
  archivedAgents,
  onLoadArchivedAgents,
  onRestoreAgent,
  onForkThreadToBot,
  onBranchThread,
  onUnnestThread,
  onHandoffThread,
  onDeleteThread,
  onDeleteThreads,
  relay,
  onRelayClick,
  renderChat,
  renderNewChat,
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
  botFatherLaunch,
}: PrecisionMobileShellProps) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const { width: foldableStoredListWidth } = useListPaneWidth("touch");
  const formFactor = resolveMobileFormFactor(viewportWidth, viewportHeight);
  const isFoldable = formFactor === "foldable";

  // Unified navigation, stage, and selected-agent state in Zustand (`useOdkUiStore`)
  const activeNav = useOdkUiStore((s) => s.activeNav);
  const setActiveNav = useOdkUiStore((s) => s.setActiveNav);
  const activeStageTab = useOdkUiStore((s) => s.activeStageTab);
  const setActiveStageTab = useOdkUiStore((s) => s.setActiveStageTab);
  const foldableStageOpen = useOdkUiStore((s) => s.stageOpen);
  const setFoldableStageOpen = useOdkUiStore((s) => s.setStageOpen);
  const selectedAgentId = useOdkUiStore((s) => s.selectedAgentId);
  const setSelectedAgentId = useOdkUiStore((s) => s.setSelectedAgentId);
  const pinnedThreadIds = useOdkUiStore((s) => s.pinnedThreadIds);
  const togglePinThread = useOdkUiStore((s) => s.togglePinThread);
  const reorderPinnedThreads = useOdkUiStore((s) => s.reorderPinnedThreads);
  const [phoneSpaceSwitcherOpen, setPhoneSpaceSwitcherOpen] = useState(false);
  const [phoneInboxChatOpen, setPhoneInboxChatOpen] = useState(false);
  const [internalBotGroupId, setInternalBotGroupId] = useState<string | null>(
    null,
  );
  const [internalCreateGroupOpen, setInternalCreateGroupOpen] = useState(false);
  const resolvedBotGroupId =
    controlledBotGroupId !== undefined
      ? controlledBotGroupId
      : internalBotGroupId;
  const activeBotGroupId = activeNav === "chat" ? resolvedBotGroupId : null;
  const clearBotGroup = useCallback(() => {
    if (controlledBotGroupId === undefined) {
      setInternalBotGroupId(null);
    }
    onClearBotGroup?.();
  }, [controlledBotGroupId, onClearBotGroup]);
  const handleOpenCreateBotGroup = useCallback(() => {
    if (onCreateBotGroup) {
      onCreateBotGroup();
    } else {
      setInternalCreateGroupOpen(true);
    }
  }, [onCreateBotGroup]);
  const newChatOpen = useOdkUiStore((s) => s.newChatOpen) && Boolean(renderNewChat);
  const setNewChatOpen = useOdkUiStore((s) => s.setNewChatOpen);
  // What is typed over the message and agent lists
  const messageSearch = useMessageSearch();
  const jumpToNextUnread = useOdkUiStore((s) => s.jumpToNextUnread);
  // Foldable focus-mode collapse state: false = [Left List | Right Chat], true = full-width Chat
  const [foldableListCollapsed, setFoldableListCollapsed] = useState(false);
  // Beside the list of agents: the page of the agent picked in it, or the Ops dashboard
  const [manageAgentsOpen, setManageAgentsOpen] = useState(false);
  const [managePane, setManagePane] = useState<string>("ops");
  const foldableArtifactSplitOpen = useOdkUiStore(
    (s) => s.foldableArtifactSplitCount > 0,
  );

  const handleStartAgentSession = useCallback(
    async (agent: PrecisionAgentMember) => {
      if (!onStartAgentThread) return;
      setSelectedAgentId(agent.id);
      const created = await onStartAgentThread(agent);
      if (created) {
        onSelectThread(created);
        setAgentWorkspaceOpen(false);
        if (activeNav === "chat") setPhoneInboxChatOpen(true);
        else setBotChatOpen(true);
      }
    },
    [activeNav, onSelectThread, onStartAgentThread, setSelectedAgentId],
  );
  const [stageSheetOpen, setStageSheetOpen] = useState(false);

  useEffect(() => {
    if (!focusNavRequest?.seq) return;
    setActiveNav(focusNavRequest.nav);
    setStageSheetOpen(false);
  }, [focusNavRequest?.nav, focusNavRequest?.seq, setActiveNav]);
  const [botChatOpen, setBotChatOpen] = useState(false);
  const [internalSpaceId, setInternalSpaceId] = useState<string>(
    ORG_OVERVIEW_SCOPE_ID,
  );
  const [editingWorkspace, setEditingWorkspace] = useState<WorkspaceEditTarget | null>(null);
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
  const switcherCopy = spaceSwitcherCopy(orgLayer, isZh);
  const activeSpaceObj = useMemo(
    () =>
      activeOfficeSpaceId === ORG_OVERVIEW_SCOPE_ID
        ? null
        : (unifiedSpaces.find((sp) => sp.id === activeOfficeSpaceId) ?? null),
    [activeOfficeSpaceId, unifiedSpaces],
  );
  const visualViewport = useVisualViewport();

  const [savedBotGroupOrder] = useHubPref(BOT_GROUP_ORDER_PREF_KEY);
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

  const nativeSafeAreaHandled = nativePadsSafeArea();

  const [agentWorkspaceOpen, setAgentWorkspaceOpen] = useState(false);

  const sortedThreads = useMemo(() => sortActiveThreads(threads), [threads]);
  const agentByTerminalId = useMemo(() => {
    const map = new Map<string, PrecisionAgentMember>();
    for (const a of agents) {
      if (a.structuredSessionId) map.set(a.structuredSessionId, a);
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
  const mobileBotScopeKey = activeOfficeSpaceId || ORG_OVERVIEW_SCOPE_ID;
  const mobileBotGroupOrder = useMemo(() => {
    if (
      activeSpaceObj?.botGroupOrder &&
      activeSpaceObj.botGroupOrder.length > 0
    ) {
      return activeSpaceObj.botGroupOrder;
    }
    return parseBotGroupOrderMap(savedBotGroupOrder)[mobileBotScopeKey] ?? [];
  }, [activeSpaceObj?.botGroupOrder, savedBotGroupOrder, mobileBotScopeKey]);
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

  const [recentSaved] = useHubPref(MOBILE_RECENT_STORAGE_KEY);
  const recentMobileEntries = useMemo(() => readStoredRecentEntries(), [recentSaved]);

  const handleSelectInboxThread = useCallback(
    (rec: LocalAgentTaskRecord) => {
      setNewChatOpen(false);
      const owner = agentByTerminalId.get(rec.id) ?? null;
      recordRecentMobileEntry(
        owner ? { kind: "agent", id: owner.id } : { kind: "thread", id: rec.id },
      );
      clearBotGroup();
      setSelectedAgentId(owner ? owner.id : null);
      onSelectThread(rec);
      setManageAgentsOpen(false);
      setAgentWorkspaceOpen(false);
      setBotChatOpen(false);
      setPhoneInboxChatOpen(true);
    },
    [agentByTerminalId, clearBotGroup, onSelectThread, setSelectedAgentId],
  );

  const handleSelectInboxAgent = useCallback(
    (agent: PrecisionAgentMember) => {
      setNewChatOpen(false);
      recordRecentMobileEntry({ kind: "agent", id: agent.id });
      clearBotGroup();
      setSelectedAgentId(agent.id);
      const matched = resolveAgentPrimaryThread(agent, sortedThreads);
      if (matched) {
        onSelectThread(matched);
      } else {
        onSelectAgent?.(agent);
      }
      setManageAgentsOpen(false);
      setAgentWorkspaceOpen(false);
      setBotChatOpen(false);
      setPhoneInboxChatOpen(true);
    },
    [clearBotGroup, onSelectAgent, onSelectThread, setSelectedAgentId, sortedThreads],
  );

  const handleSelectInboxBotGroup = useCallback(
    (group: BotGroupSummary) => {
      setNewChatOpen(false);
      if (controlledBotGroupId === undefined) {
        setInternalBotGroupId(group.id);
      }
      onSelectBotGroup?.(group);
      setManageAgentsOpen(false);
      setAgentWorkspaceOpen(false);
      setBotChatOpen(false);
      setPhoneInboxChatOpen(true);
    },
    [controlledBotGroupId, onSelectBotGroup],
  );

  const handleCloseBotGroup = useCallback(() => {
    clearBotGroup();
    setPhoneInboxChatOpen(false);
  }, [clearBotGroup]);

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
    sortedThreads.length > 0 ||
    agents.length > 0 ||
    scopedBotGroups.length > 0 ||
    Boolean(activeBotGroupId);
  const showingPhoneBotGroup =
    !isFoldable && activeNav === "chat" && Boolean(activeBotGroupId);
  const showingPhoneInbox =
    !isFoldable &&
    activeNav === "chat" &&
    hasPhoneInboxEntries &&
    !phoneInboxChatOpen &&
    !showingPhoneBotGroup;
  const showingPhoneInboxChat =
    !isFoldable &&
    activeNav === "chat" &&
    (hasPhoneInboxEntries || newChatOpen) &&
    (phoneInboxChatOpen || showingPhoneBotGroup);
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
  const stageBar = (
    <DetailBar>
      <DetailTabs
        label={isZh ? "侧面板" : "Side panel"}
        testId="precision-stage-tab"
        items={stageTabs}
        value={shownStageTab}
        onChange={setActiveStageTab}
      />
    </DetailBar>
  );

  const clearSearch = messageSearch.clear;
  const handleSelectNav = useCallback(
    (nav: PrecisionPrimaryView) => {
      if (
        nav === "chat" &&
        activeNav === "chat" &&
        (phoneInboxChatOpen || Boolean(activeBotGroupId))
      ) {
        clearBotGroup();
        setPhoneInboxChatOpen(false);
        return;
      }
      if (nav === "chat" && activeNav === "chat") {
        jumpToNextUnread();
        return;
      }
      clearSearch();
      clearBotGroup();
      setActiveNav(nav);
      setManageAgentsOpen(false);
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
      activeBotGroupId,
      activeNav,
      clearBotGroup,
      clearSearch,
      jumpToNextUnread,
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

  // Unified Android/mobile Back button & edge-swipe priority stack.
  const openShellModal: MobileShellModalKind | null =
    editingWorkspace?.kind === "org"
      ? "edit_org"
      : editingWorkspace
        ? "edit_space"
        : phoneSpaceSwitcherOpen
          ? "space_switcher"
          : null;

  const handleCloseShellModal = useCallback((modal: MobileShellModalKind) => {
    switch (modal) {
      case "edit_org":
      case "edit_space":
        setEditingWorkspace(null);
        break;
      case "space_switcher":
        setPhoneSpaceSwitcherOpen(false);
        break;
    }
  }, []);

  // Phone IM inbox conversation (or group chat): pressing Android Back pops 1 level back to the Inbox list
  // (after an open stage sheet is dismissed first).
  useMobileBackHandler(
    (showingPhoneInboxChat || showingPhoneBotGroup) && !stageSheetOpen,
    () => {
      if (activeBotGroupId) {
        handleCloseBotGroup();
      } else {
        setPhoneInboxChatOpen(false);
      }
    },
  );

  // Over the list, whose own search also takes the back button
  const exitBotChat = () => {
    setBotChatOpen(false);
    setAgentWorkspaceOpen(false);
  };
  useMobileBackHandler(
    !isFoldable &&
      activeNav === "bots" &&
      (botChatOpen || agentWorkspaceOpen) &&
      !stageSheetOpen,
    exitBotChat,
  );

  // Manage Agents (Team Ops / Debug / Improvements): Android Back closes back to the list.
  useMobileBackHandler(
    manageAgentsOpen && !stageSheetOpen && !foldableStageOpen,
    () => setManageAgentsOpen(false),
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
    onExitBotChat: exitBotChat,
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

  // What any row or menu can open over the page
  const pageOverlays = (
    <>
    {isTauriIos() ? <EdgeBack canGoBack={canSwipeBack} onBack={swipeBack} /> : null}


    <PrecisionWorkspaceEditDialogs
      target={editingWorkspace}
      onClose={() => setEditingWorkspace(null)}
      orgName={resolvedOrgName}
      orgLogo={orgLogo}
      unifiedSpaces={unifiedSpaces}
      cloudSignedIn={cloudSignedIn}
      onRenameOrg={onRenameOrg}
      onUploadOrgLogo={onUploadOrgLogo}
      onRemoveOrgLogo={onRemoveOrgLogo}
      onUploadSpaceLogo={onUploadSpaceLogo}
      onRemoveSpaceLogo={onRemoveSpaceLogo}
    />
    {onCreateBotGroup === undefined ? (
      <CreateBotGroupDialog
        open={internalCreateGroupOpen}
        onOpenChange={setInternalCreateGroupOpen}
        agents={scopedAgents.length > 0 ? scopedAgents : agents}
        spaceId={activeSpaceObj?.localSpaceId ?? null}
        onCreated={(created) => {
          setInternalBotGroupId(created.id);
          onSelectBotGroup?.(created);
          setActiveNav("chat");
          setPhoneInboxChatOpen(true);
        }}
      />
    ) : null}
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
      orgNameLoading={orgNameLoading}
      orgLogo={orgLogo}
      onEditOrg={
        switcherCopy.orgHeading && (onRenameOrg || onUploadOrgLogo)
          ? () => setEditingWorkspace({ kind: "org" })
          : undefined
      }
            connection={connection}
      onOpenConnection={onRelayClick}
      onOpenSettings={() => handleSelectNav("settings")}
      open={phoneSpaceSwitcherOpen}
      onOpenChange={setPhoneSpaceSwitcherOpen}
      safeArea={!nativeSafeAreaHandled}
    />
  );

  const [opsTabRequest, setOpsTabRequest] = useState<{
    tab: TeamOpsTab;
    seq: number;
  } | null>(null);
  const botFatherSeqRef = useRef(0);
  const lastExternalBotFatherSeqRef = useRef(0);
  const [localBotFatherLaunch, setLocalBotFatherLaunch] =
    useState<BotFatherLaunchRequest | null>(null);
  const listSegment: "chat" | "bots" = activeNav === "bots" ? "bots" : "chat";
  /** An agent's page, BotFather Studio, or the Ops dashboard, in place of a conversation. */
  const openManagePane = (pane: string) => {
    if (pane !== "ops" && pane !== "botfather") {
      recordRecentMobileEntry({ kind: "agent", id: pane });
    }
    clearBotGroup();
    setBotChatOpen(false);
    setAgentWorkspaceOpen(false);
    setPhoneInboxChatOpen(false);
    setFoldableStageOpen(false);
    setManagePane(pane);
    setManageAgentsOpen(true);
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
    setActiveNav("bots");
    openManagePane("botfather");
  };
  useEffect(() => {
    const seq = botFatherLaunch?.seq ?? 0;
    if (!seq || seq === lastExternalBotFatherSeqRef.current) return;
    lastExternalBotFatherSeqRef.current = seq;
    setLocalBotFatherLaunch(botFatherLaunch ?? null);
    setActiveNav("bots");
    clearBotGroup();
    setBotChatOpen(false);
    setAgentWorkspaceOpen(false);
    setPhoneInboxChatOpen(false);
    setFoldableStageOpen(false);
    setManagePane("botfather");
    setManageAgentsOpen(true);
  }, [botFatherLaunch, clearBotGroup, setActiveNav, setFoldableStageOpen]);
  const openAgentOpsDebug = () => {
    setOpsTabRequest((prev) => ({ tab: "debug", seq: (prev?.seq ?? 0) + 1 }));
    setActiveNav("bots");
    openManagePane("ops");
  };
  const openAgentFromList = (agent: PrecisionAgentMember) => {
    recordRecentMobileEntry({ kind: "agent", id: agent.id });
    setManageAgentsOpen(false);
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

  const openAgentProfile = (agent: PrecisionAgentMember) => {
    if (isFoldable) {
      openAgentFromList(agent);
      handleOpenStageTab("agent");
    } else {
      setSelectedAgentId(agent.id);
      setBotChatOpen(false);
      setPhoneInboxChatOpen(false);
      setActiveNav("bots");
      setAgentWorkspaceOpen(true);
    }
  };
  // Whatever asked for a new chat, it is on the messages page
  const newChatWasOpen = useRef(false);
  useEffect(() => {
    if (newChatOpen && !newChatWasOpen.current) {
      if (activeNav !== "chat") setActiveNav("chat");
      clearBotGroup();
      setManageAgentsOpen(false);
      setAgentWorkspaceOpen(false);
      setBotChatOpen(false);
      setPhoneInboxChatOpen(true);
    }
    newChatWasOpen.current = newChatOpen;
  }, [activeNav, clearBotGroup, newChatOpen, setActiveNav]);
  const canOpenProfile = Boolean(isFoldable ? renderAgentDossier : renderAgentWorkspace);
  const startAgentSession = onStartAgentThread
    ? (agent: PrecisionAgentMember) => void handleStartAgentSession(agent)
    : undefined;
  const createChoices: CreateChoice[] = [];
  if (listSegment === "chat" && onNewChat) {
    createChoices.push({
      id: "chat",
      icon: <MessageSquarePlus />,
      label: isZh ? "新对话" : "New chat",
      onSelect: onNewChat,
    });
  }
  if (listSegment === "chat") {
    createChoices.push({
      id: "group",
      icon: <Users />,
      label: isZh ? "新建群聊" : "New group chat",
      onSelect: handleOpenCreateBotGroup,
    });
  }
  if (onNewAgent) {
    createChoices.push({
      id: "agent",
      icon: <Sparkles />,
      label: isZh ? "新建智能体" : "New agent",
      onSelect: onNewAgent,
    });
  }
  if (listSegment === "chat") {
    createChoices.push({
      id: "botfather-create",
      icon: <Sparkles />,
      label: isZh ? "✨ 对话式起草 (@botfather)" : "✨ Draft with @botfather",
      onSelect: () => openBotFather({ mode: "create" }),
    });
  }
  if (onToggleQuickTerminal || onNewTerminal) {
    createChoices.push({
      id: "terminal",
      icon: <SquareTerminal />,
      label: isZh ? "随手终端" : "Quick terminal",
      apart: true,
      onSelect: () => {
        if (onToggleQuickTerminal) onToggleQuickTerminal();
        else onNewTerminal?.();
      },
    });
  }
  const agentsLayoutChoice = useInboxAgentsLayoutChoice({
    agentCount: scopedAgents.length,
    enabled: listSegment === "chat",
  });
  if (listSegment === "chat") {
    createChoices.push({
      id: "agent-debug",
      icon: <FlaskConical />,
      label: isZh ? "智能体调试" : "Agent debug",
      apart: !(onToggleQuickTerminal || onNewTerminal),
      onSelect: openAgentOpsDebug,
    });
    if (agentsLayoutChoice) {
      createChoices.push(agentsLayoutChoice);
    }
  }
  const messageColumn = (welcome?: ReactNode) => (
    <PrecisionMobilePullDown
      enabled={!welcome}
      tray={{
        agents: scopedAgents,
        threads: regularThreads,
        botGroups: scopedBotGroups,
        recentEntries: recentMobileEntries,
        unreadOnly: messageSearch.filter === "unread",
        onSelectAgent: handleSelectInboxAgent,
        onSelectThread: handleSelectInboxThread,
        onSelectBotGroup: handleSelectInboxBotGroup,
        onNewChat,
        onNewBotGroup: handleOpenCreateBotGroup,
        onNewAgent,
        onManageAgents: () => {
          clearBotGroup();
          setBotChatOpen(false);
          setAgentWorkspaceOpen(false);
          setPhoneInboxChatOpen(false);
          setFoldableStageOpen(false);
          setManageAgentsOpen(false);
          setActiveNav("bots");
        },
        onToggleUnreadOnly: () => {
          setActiveNav("chat");
          messageSearch.setFilter(
            messageSearch.filter === "unread" ? "all" : "unread",
          );
        },
        nativeSafeAreaHandled,
      }}
    >
      <PrecisionMessageColumn
        segment={listSegment}
        onSegmentChange={handleSelectListSegment}
        search={messageSearch}
        create={createChoices}
        welcome={welcome}
        messages={{
          loading: listLoading,
          threads: regularThreads,
          agents: scopedAgents,
          botGroups: scopedBotGroups,
          pinnedThreadIds,
          threadForks,
          threadLiveActivityById,
          activeThreadId: activeBotGroupId || newChatOpen ? null : (activeThread?.id ?? null),
          activeBotGroupId: newChatOpen ? null : activeBotGroupId,
          onSelectThread: handleSelectInboxThread,
          onSelectAgent: handleSelectInboxAgent,
          onSelectBotGroup: handleSelectInboxBotGroup,
          connection,
          onOpenConnection: onRelayClick,
          nowMs,
          onTogglePinThread: togglePinThread,
          onReorderPinnedThreads: reorderPinnedThreads,
          onRenameThread,
          onStartAgentThread: startAgentSession,
          onBranchThread,
          onOpenAgentProfile: canOpenProfile ? openAgentProfile : undefined,
          onNewAgent,
          onUnnestThread,
          onForkThreadToBot,
          onAdoptThread,
          onHandoffThread,
          onDeleteThread,
          onDeleteThreads,
        }}
        agents={{
          loading: listLoading,
          agents: scopedAgents,
          archivedAgents,
          threadLiveActivityById,
          selectedAgentId: manageAgentsOpen
            ? managePane === "ops" || managePane === "botfather"
              ? null
              : managePane
            : (activeAgent?.id ?? null),
          groupOrder: mobileBotGroupOrder,
          onSelectAgent: (agent) => openManagePane(agent.id),
          onNewAgent,
          onDraftAgentWithBotFather: () => openBotFather({ mode: "create" }),
          botfather: {
            active: manageAgentsOpen && managePane === "botfather",
            onOpen: () => openBotFather(),
          },
          ops: {
            active: manageAgentsOpen && managePane === "ops",
            onOpen: () => {
              setOpsTabRequest(null);
              openManagePane("ops");
            },
          },
          onStartAgentThread: startAgentSession,
          onOpenAgentProfile: canOpenProfile ? openAgentProfile : undefined,
          onSetAgentGroup,
          onReorderGroups:
            activeSpaceObj?.localSpaceId && onUpdateBotGroupOrder
              ? (order) => onUpdateBotGroupOrder(activeSpaceObj.id, order)
              : undefined,
          onArchiveAgent,
          onLoadArchivedAgents,
          onRestoreAgent,
        }}
      />
    </PrecisionMobilePullDown>
  );

  const pageAgent =
    managePane === "ops" || managePane === "botfather"
      ? null
      : (agents.find((agent) => agent.id === managePane) ?? null);
  const manageAgentsContent =
    managePane === "botfather" ? (
      <PrecisionBotFatherPane
        agents={agents}
        launch={localBotFatherLaunch}
        onOpenChat={openAgentFromList}
        onCreateFromDraft={onNewAgent ? () => onNewAgent() : undefined}
      />
    ) : managePane === "ops" ? (
      <PrecisionAgentOpsPane
        spaceId={activeSpaceObj ? (activeSpaceObj.localSpaceId ?? activeSpaceObj.id) : null}
        spaceName={activeSpaceObj?.name ?? resolvedOrgName}
        agents={scopedAgents}
        initialTab={opsTabRequest?.tab}
        requestedTab={opsTabRequest}
        onOpenChat={openAgentFromList}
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
        onOpenChat={openAgentFromList}
        onOpenThread={(record) => {
          setManageAgentsOpen(false);
          handleSelectInboxThread(record);
        }}
        onStartThread={startAgentSession}
        onOpenProfile={
          canOpenProfile
            ? (agent) => {
                setManageAgentsOpen(false);
                openAgentProfile(agent);
              }
            : undefined
        }
        onOpenBotFather={(opts) => openBotFather(opts)}
        onNewTask={onNewTask}
      />
    ) : null;
  const manageOpen = manageAgentsOpen && manageAgentsContent !== null;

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
  // - Never shows 3 cramped columns.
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
      foldableShowingConversation && foldableStageOpen && !newChatOpen;
    const showFoldableMasterPane =
      foldableShowingConversation &&
      !showFoldableSplitStage &&
      !foldableArtifactSplitOpen &&
      !foldableListCollapsed;

    const waitingThreadCount = regularThreads.reduce(
      (sum, t) => sum + (threadForks?.get(t.id)?.state === "review" ? 1 : 0),
      0,
    );
    const totalAttentionCount = unreadAgentCount + waitingThreadCount;

    const toggleFoldableList = () => {
      if (showFoldableSplitStage) {
        setFoldableStageOpen(false);
        setFoldableListCollapsed(false);
        return;
      }
      setFoldableListCollapsed((prev) => !prev);
    };

    const foldableDetailPanes = manageOpen ? (
      <section
        data-testid="foldable-detail-pane"
        className="box-border flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background-secondary"
      >
        <DetailPane
          density="touch"
          expanded={!showFoldableMasterPane}
          onToggleExpanded={toggleFoldableList}
          waiting={totalAttentionCount}
          onClose={() => setManageAgentsOpen(false)}
        >
          {manageAgentsContent}
        </DetailPane>
      </section>
    ) : activeBotGroupId ? (
      <section
        data-testid="foldable-detail-pane"
        className="box-border flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background-secondary"
      >
        <PrecisionBotGroupChat
          groupId={activeBotGroupId}
          agents={agents}
          compact
          onBack={
            foldableListCollapsed
              ? () => setFoldableListCollapsed(false)
              : undefined
          }
          onPeekThread={onPeekThread}
          onGroupDeleted={handleCloseBotGroup}
        />
      </section>
    ) : (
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

          <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
            {newChatOpen
              ? renderNewChat?.({
                  place: {
                    density: "touch",
                    expanded: !showFoldableMasterPane,
                    onToggleExpanded: toggleFoldableList,
                    waiting: totalAttentionCount,
                    onClose: () => setNewChatOpen(false),
                  },
                })
              : renderChat?.({
                  activeThread,
                  activeStageTab: shownStageTab,
                  onSelectStageTab: handleOpenStageTab,
                  stageOpen: foldableStageOpen,
                  onToggleStage: () => setFoldableStageOpen((prev) => !prev),
                  place: {
                    density: "touch",
                    expanded: !showFoldableMasterPane,
                    onToggleExpanded: toggleFoldableList,
                    waiting: totalAttentionCount,
                  },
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
            <DetailPane density="touch" onClose={() => setFoldableStageOpen(false)}>
              {stageBar}
            </DetailPane>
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
      (activeNav === "tasks" || activeNav === "docs" || activeNav === "files");
    const pageNavigation = (
      <>
        {dockAccessory ? (
          <div className="flex shrink-0 justify-end px-3 pb-2">{dockAccessory}</div>
        ) : null}
        <div data-notice-avoid="" className="shrink-0 border-t border-border">
          {navBar}
        </div>
      </>
    );
    const foldableFrame: PageFrame = {
      density: "touch",
      split: true,
      account: accountMenu,
      navigation: pageNavigation,
      listWidthClassName: leftWidth,
    };
    const foldablePage = (
      <PageFrameProvider frame={foldableFrame}>
        <div
          // Pages share a Suspense boundary: without a key, the one just left stays in the
          // document, navigation included, while the next one loads
          key={activeNav}
          className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
          data-testid={`precision-view-${activeNav}`}
        >
          {activeNav === "tasks"
            ? renderMultiList?.({
              onEditProject: onUploadSpaceLogo
                ? (id) => setEditingWorkspace({ kind: "space", id })
                : undefined,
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
              ? renderTaskDoc?.({
                    mode: "doc",
                    activeThread,
                    surface: "nav",
                    onOpenThread: openThreadFromNav,
                  })
              : activeNav === "files"
                ? renderFiles?.({
                    activeThread,
                    surface: "nav",
                    onOpenThread: openThreadFromNav,
                  })
                : (
                    <DetailPane density="touch">
                      {renderSettings?.({ onClose: () => setActiveNav("chat") })}
                    </DetailPane>
                  )}
        </div>
      </PageFrameProvider>
    );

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
              <PageFrameProvider frame={foldableFrame}>
                <ListPane
                  testId="foldable-master-pane"
                  label={isZh ? "消息列表" : "Messages"}
                  hidden={!showFoldableMasterPane}
                >
                  {messageColumn()}
                </ListPane>
              </PageFrameProvider>
              {foldableDetailPanes}
            </div>
          ) : (
            <>
              {foldablePage}
              {!phoneDockHidden && !pageHasNav ? (
                <div data-notice-avoid="" className="flex shrink-0 items-center border-t border-border bg-sidebar">
                  <div
                    className={cn(
                      "shrink-0",
                      foldableStoredListWidth === null && leftWidth,
                    )}
                    style={
                      foldableStoredListWidth !== null
                        ? {
                            width: `${clampListPaneWidth({
                              requested: foldableStoredListWidth,
                              containerWidth: viewportWidth,
                              density: "touch",
                            })}px`,
                          }
                        : undefined
                    }
                  >
                    {navBar}
                  </div>
                  <div className="flex min-w-0 flex-1 justify-end px-3">{dockAccessory}</div>
                </div>
              ) : null}
            </>
          )}
        </main>
        {pageOverlays}
        {exitHintToast}
      </div>
    );
  }

  // ── Phone layout (< 680px): top bar + active view + 4-tab bottom bar ─────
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
  // The message and agent lists, and a first run with nothing to list yet
  const showingListHeader =
    !manageAgentsOpen &&
    !showingPhoneBotGroup &&
    (showingPhoneInbox ||
      showingBotsRoster ||
      (activeNav === "chat" && !hasPhoneInboxEntries && !showingPhoneInboxChat));
  /** A conversation opened from a list has the screen to itself, with a back button. */
  const phoneChatFillsScreen =
    manageAgentsOpen ||
    showingPhoneInboxChat ||
    showingPhoneBotGroup ||
    showingBotsWorkspace ||
    (activeNav === "bots" && botChatOpen);
  // An artifact preview in full screen has its own toolbar in place of the chat's bar
  const chatInFullScreen = showingConversation && phoneDockHidden;
  // These two bring their own top; everything else has its bar right under the status bar
  const topIsPlain = showingBotsWorkspace || chatInFullScreen;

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

  const phoneFrame: PageFrame = { density: "touch", split: false, account: accountMenu };
  const phoneNewChat =
    newChatOpen && showingPhoneInboxChat
      ? renderNewChat?.({
          place: {
            density: "touch",
            waiting: otherAttentionCount,
            onBack: () => {
              setPhoneInboxChatOpen(false);
              setNewChatOpen(false);
            },
            backLabel: isZh ? "返回消息列表" : "Back to messages",
          },
        })
      : null;
  const phoneChat = phoneNewChat ?? renderChat?.({
    activeThread,
    activeStageTab: shownStageTab,
    onSelectStageTab: handleOpenStageTab,
    stageOpen: false,
    onToggleStage: () => setStageSheetOpen(true),
    // Under the list's own header while there is nothing to list yet
    hideHeader: showingListHeader || chatInFullScreen,
    place: {
      density: "touch",
      waiting: otherAttentionCount,
      ...(activeNav === "bots"
        ? { onBack: exitBotChat, backLabel: isZh ? "返回智能体列表" : "Back to agents" }
        : {
            onBack: () => setPhoneInboxChatOpen(false),
            backLabel: isZh ? "返回消息列表" : "Back to messages",
          }),
    },
  });

  return (
    <div
      data-testid="precision-mobile-phone"
      data-keyboard-open={keyboardOpen ? "" : undefined}
      style={phoneViewportStyle}
      className="relative flex h-[100dvh] w-screen flex-col overflow-hidden bg-surface font-sans text-foreground"
    >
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
          topIsPlain && "bg-background-secondary",
          !nativeSafeAreaHandled &&
            (topIsPlain
              ? "pt-[max(8px,env(safe-area-inset-top))]"
              : "pt-[env(safe-area-inset-top)]"),
        )}
      >
        {activeNav === "chat" || activeNav === "bots" ? (
          <PageFrameProvider frame={phoneFrame}>
            {/* Out of sight while a chat is open, so it comes back where it was */}
            <ListPane testId="precision-mobile-inbox" hidden={!showingListHeader}>
              {messageColumn(activeNav === "chat" && !hasPhoneInboxEntries ? phoneChat : undefined)}
            </ListPane>
          </PageFrameProvider>
        ) : null}
        {manageOpen ? (
          <div
            data-testid="phone-manage-agents"
            className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background-secondary"
          >
            <DetailPane
              density="touch"
              onBack={() => setManageAgentsOpen(false)}
              backLabel={isZh ? "返回智能体列表" : "Back to agents"}
            >
              {manageAgentsContent}
            </DetailPane>
          </div>
        ) : showingBotsWorkspace && workspaceAgent && renderAgentWorkspace ? (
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
        ) : showingListHeader ? null : showingPhoneBotGroup && activeBotGroupId ? (
          <PrecisionBotGroupChat
            groupId={activeBotGroupId}
            agents={agents}
            compact
            onBack={handleCloseBotGroup}
            onPeekThread={onPeekThread}
            onGroupDeleted={handleCloseBotGroup}
          />
        ) : showingConversation
          ? phoneChat
          : activeNav === "tasks" || activeNav === "docs" || activeNav === "files"
            ? (
                <PageFrameProvider frame={phoneFrame}>
                  {activeNav === "tasks"
                    ? renderMultiList?.({
                      onEditProject: onUploadSpaceLogo
                        ? (id) => setEditingWorkspace({ kind: "space", id })
                        : undefined,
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
                      ? renderTaskDoc?.({
                    mode: "doc",
                    activeThread,
                    surface: "nav",
                    onOpenThread: openThreadFromNav,
                  })
                      : renderFiles?.({
                          activeThread,
                          surface: "stage",
                          onOpenThread: openThreadFromNav,
                        })}
                </PageFrameProvider>
              )
            : (
                <DetailPane
                  density="touch"
                  onBack={() => handleSelectNav("chat")}
                  backLabel={isZh ? "返回消息列表" : "Back to messages"}
                >
                  {renderSettings?.({ onClose: () => setActiveNav("chat") })}
                </DetailPane>
              )}
      </main>

      {/* The four pages (hidden inside WeChat-style open inbox chat, doc canvas, or iOS keyboard) */}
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
            <DetailPane density="touch" onClose={() => setStageSheetOpen(false)}>
              {stageBar}
            </DetailPane>
            <div className="min-h-0 flex-1 overflow-hidden bg-surface">
              {renderStageBody()}
            </div>
        </SheetPopup>
      </Sheet>

      {pageOverlays}
      {exitHintToast}
    </div>
  );
}

export default PrecisionMobileShell;
