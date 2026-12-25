import { useHubPref } from "@/lib/useHubPref";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  ChevronLeft,
  ChevronRight,
  CopyPlus,
  Folder,
  GitFork,
  MoreHorizontal,
  Maximize2,
  Minimize2,
  Terminal,
  Pin,
  PinOff,
  Plus,
  Search,
  SlidersHorizontal,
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
  canBranch,
  canUnnest,
  type ThreadForkMap,
} from "@/lib/threadForks";
import { useVisualViewport } from "@/lib/hooks";
import { useI18n } from "@/lib/i18n";
import { useDockInset } from "@/lib/useDockInset";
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
  resolveStableActiveThread,
  resolveThreadAgent,
} from "@/lib/precisionThreadGrouping";
import {
  formatThreadDisplayRef,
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
  ActionSheet,
  ActionSheetItem,
  Button,
  Dialog,
  DialogBody,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  IconButton,
  Menu as DropdownMenu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
  Sheet,
  SheetPopup,
  Tabs,
  TabsList,
  TabsTab,
  SearchInput,
  PageFrameProvider,
} from "@/components/odk-ui";
import {
  cleanConversationTitle,
} from "./PrecisionAgentIcon.web";
import {
  collectAgentThreads,
  resolveAgentPrimaryThread,
} from "./PrecisionPixelOffice.web";
import { PhoneChatBack } from "./PrecisionChatTitle.web";
import { AgentAvatarBadge } from "./PrecisionAgentDialogs.web";
import { ChatMenuItems } from "./PrecisionChatMenuItems.web";
import { PrecisionAccountMenu } from "./PrecisionAccountMenu.web";
import {
  PrecisionWorkspaceEditDialogs,
  type WorkspaceEditTarget,
} from "./PrecisionWorkspaceEditDialogs.web";
import { PrecisionAgentList } from "./PrecisionAgentList.web";
import { InboxSegments } from "./PrecisionInboxParts.web";
import { MAIN_NAV_ITEMS, MainNavButton, isMainNavActive } from "./PrecisionMainNav.web";
import {
  PrecisionMobileInbox,
  type MobileInboxRowActions,
} from "./PrecisionMobileInbox.web";

export interface PrecisionMobileShellProps {
  /** On top of the phone's dock (a row of its own) or in the foldable's side rail; it takes up room, so it covers nothing. */
  dockAccessory?: ReactNode;
  viewportWidth: number;
  viewportHeight: number;
  threads: readonly LocalAgentTaskRecord[];
  activeThreadId: string | null;
  onSelectThread: (record: LocalAgentTaskRecord) => void;
  onNewChat?: () => void;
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
  threadLiveActivityById?: ReadonlyMap<string, ThreadLiveActivity>;
  /** Temporary engine-switch links (child → parent) used to nest chats. */
  threadForks?: ThreadForkMap;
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
  cloudSignedIn?: boolean;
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

export function PrecisionMobileShell({
  dockAccessory,
  viewportWidth,
  viewportHeight,
  threads,
  activeThreadId,
  onSelectThread,
  onNewChat,
  onNewTask,
  onNewAgent,
  onStartAgentThread,
  agents = [],
  botGroups = [],
  activeBotGroupId = null,
  onSelectBotGroup,
  threadLiveActivityById,
  threadForks,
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
  cloudSignedIn = false,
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
  const pinnedThreadSet = useMemo(
    () => new Set(pinnedThreadIds),
    [pinnedThreadIds],
  );
  const [phoneSpaceSwitcherOpen, setPhoneSpaceSwitcherOpen] = useState(false);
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
  // Foldable focus-mode collapse state: false = [Left List | Right Chat], true = full-width Chat
  const [foldableListCollapsed, setFoldableListCollapsed] = useState(false);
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
        setBotChatOpen(true);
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
  const openInboxRowActionSheet = useCallback((actions: MobileInboxRowActions) => {
    setPickingFolder(false);
    setInboxRowActions(actions);
    setThreadActionTarget(actions.thread);
  }, []);
  const closeThreadActionSheet = useCallback(() => {
    setThreadActionTarget(null);
    setInboxRowActions(null);
  }, []);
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

  // A derived conversation names the one it came from, even when that one isn't listed here
  // Done side chats and subtasks drop out of the list, unless one is the one open; a
  // subtask that just finished stays a while, and the 已收起 row brings them all back

  const handleSelectInboxThread = useCallback(
    (rec: LocalAgentTaskRecord) => {
      const owner = agentByTerminalId.get(rec.id) ?? null;
      setSelectedAgentId(owner ? owner.id : null);
      onSelectThread(rec);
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
      setAgentWorkspaceOpen(false);
      setBotChatOpen(false);
      setPhoneInboxChatOpen(true);
    },
    [onSelectAgent, onSelectThread, setSelectedAgentId, sortedThreads],
  );

  const handleSelectInboxBotGroup = useCallback(
    (group: BotGroupSummary) => {
      onSelectBotGroup?.(group);
      setAgentWorkspaceOpen(false);
      setBotChatOpen(false);
      setPhoneInboxChatOpen(true);
    },
    [onSelectBotGroup],
  );

  // Every conversation is a top-level row; a derived one says where it came from above its title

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
    hasPhoneInboxEntries &&
    !phoneInboxChatOpen;
  const showingPhoneInboxChat =
    !isFoldable &&
    activeNav === "chat" &&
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
      if (nav === "chat" && activeNav === "chat") {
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
    [activeNav, closeListSearch, jumpToNextUnread, phoneInboxChatOpen, setActiveNav],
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
        : deleteConfirmThread !== null
          ? "delete_confirm"
          : threadActionsOpen
            ? "thread_action"
            : phoneSpaceSwitcherOpen
              ? "space_switcher"
              : null;

  const handleCloseShellModal = useCallback((modal: MobileShellModalKind) => {
    switch (modal) {
      case "edit_org":
      case "edit_space":
        setEditingWorkspace(null);
        break;
      case "delete_confirm":
        setDeleteConfirmThread(null);
        break;
      case "thread_action":
        closeThreadActionSheet();
        break;
      case "space_switcher":
        setPhoneSpaceSwitcherOpen(false);
        break;
    }
  }, []);

  // Phone IM inbox conversation: pressing Android Back pops 1 level back to the Inbox list
  // (after an open stage sheet is dismissed first).
  useMobileBackHandler(
    showingPhoneInboxChat && !stageSheetOpen,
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

  // What any row or menu can open over the page
  const pageOverlays = (
    <>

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
          {threadActionTarget && onUnnestThread && canUnnest(threadForks, threadActionTarget.id) ? (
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
          ? () => setEditingWorkspace({ kind: "org" })
          : undefined
      }
      onEditSpace={
        onUploadSpaceLogo
          ? (space) => setEditingWorkspace({ kind: "space", id: space.id })
          : undefined
      }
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
      foldableShowingConversation && foldableStageOpen;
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
        {pageOverlays}
        {agentActionSheet}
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
    showingPhoneInbox || showingBotsRoster || (activeNav === "chat" && !hasPhoneInboxEntries);
  /** A conversation opened from a list has the screen to itself, with a back button. */
  const phoneChatFillsScreen =
    showingPhoneInboxChat || showingBotsWorkspace || (activeNav === "bots" && botChatOpen);
  // Its `ListHeader` is the top of the screen
  const pageHasOwnHeader =
    activeNav === "tasks" || activeNav === "docs" || activeNav === "files";
  const hidePhoneTopBar =
    pageHasOwnHeader ||
    // An agent's page has a header with its own back button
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
          ) : (
            <IconButton
              variant="ghost"
              size="icon-sm"
              onClick={() => handleSelectNav("chat")}
              aria-label={isZh ? "返回消息列表" : "Back to messages"}
              data-testid="precision-mobile-settings-back-btn"
            >
              <ChevronLeft size={19} strokeWidth={2} />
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
                {showingBotsWorkspace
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
                      onUnnestThread={
                        canUnnest(threadForks, activeThread.id) ? onUnnestThread : undefined
                      }
                    />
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
        ) : showingPhoneInbox || showingBotsRoster ? (
          listBody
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

      {pageOverlays}
      {agentActionSheet}
      {exitHintToast}
    </div>
  );
}

export default PrecisionMobileShell;
