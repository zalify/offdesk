import React, { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  ArrowLeftRight,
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
  PanelRight,
  Pencil,
  Monitor,
  Plus,
  RefreshCw,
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
import type { LocalAgentTaskRecord, SpaceInfo } from "@offdesk/shared";
import type { CloudTeamMember } from "@/lib/cloudClient";
import {
  ORG_OVERVIEW_SCOPE_ID,
  filterAgentsByUnifiedScope,
  filterThreadsByUnifiedScope,
  type UnifiedSpace,
} from "@/lib/unifiedSpaces";
import { formatRuntimeDisplayName } from "@/lib/conversationRuntimeSwitch";
import { cn } from "@/lib/cn";
import { useOdkUiStore } from "@/lib/odkUiStore";
import { useCloudInvitations } from "@/lib/cloudInvitations";
import type { ThreadLiveActivity } from "@/lib/threadLiveActivity";
import {
  EMPTY_THREAD_FORKS,
  canBranch,
  FORK_GROUP_GAP_CLASS,
  foldedSideChats,
  forkChildRowClass,
  formatForkRowLabel,
  nestForkedThreads,
  resolveThreadParents,
  type ThreadForkMap,
} from "@/lib/threadForks";
import { SidebarThreadMetaRow } from "./PrecisionThreadActivity.web";
import { useVisualViewport } from "@/lib/hooks";
import { useI18n } from "@/lib/i18n";
import { useUiUpdateAction } from "@/lib/useUiUpdateAction";
import { useNativeIosTabBar, type NativeIosTabItem } from "@/lib/iosTabBar";
import { useDockInset } from "@/lib/useDockInset";
import { isTauriMobile } from "@/lib/platform";
import { useTheme } from "@/lib/theme";
import { ACCENT_DEFINITIONS } from "@/lib/themes";
import {
  calculateHingeSafeSplit,
  FOLDABLE_RAIL_WIDTH,
  resolveMobileFormFactor,
} from "@/lib/mobileFormFactor";
import {
  formatThreadActivityAge,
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
import { PrecisionPixelOffice } from "./PrecisionPixelOffice.web";
import { AgentAvatarBadge } from "./PrecisionAgentDialogs.web";
import {
  WorkspaceLogoPicker,
  WorkspaceSquareLogo,
} from "./PrecisionWorkspaceLogo.web";

export interface PrecisionMobileShellProps {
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
  /** 支线对话: branch a conversation into a side chat nested under it. */
  onBranchThread?: (record: LocalAgentTaskRecord) => void;
  /** 转为主对话: move a nested conversation back to the top level. */
  onUnnestThread?: (record: LocalAgentTaskRecord) => void;
  onHandoffThread?: (record: LocalAgentTaskRecord) => void;
  onSwitchThreadRuntime?: (record: LocalAgentTaskRecord) => void;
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
export function PrecisionMobileShell({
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
  onBranchThread,
  onUnnestThread,
  onHandoffThread,
  onSwitchThreadRuntime,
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
  const { resolvedTheme, accent } = useTheme();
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
  const activeSpaceObj = useMemo(
    () =>
      activeOfficeSpaceId === ORG_OVERVIEW_SCOPE_ID
        ? null
        : (unifiedSpaces.find((sp) => sp.id === activeOfficeSpaceId) ?? null),
    [activeOfficeSpaceId, unifiedSpaces],
  );
  const visualViewport = useVisualViewport();

  const iosTabItems = useMemo<NativeIosTabItem[]>(
    () => [
      { id: "chat", title: isZh ? "对话" : "Chat", icon: "chat" },
      { id: "bots", title: isZh ? "智能体" : "Agents", icon: "bots" },
      { id: "tasks", title: isZh ? "任务" : "Tasks", icon: "tasks" },
      { id: "docs", title: isZh ? "产出" : "Artifacts", icon: "shapes" },
      { id: "files", title: isZh ? "电脑" : "Computer", icon: "files" },
    ],
    [isZh],
  );
  const iosThemeMode = resolvedTheme === "light" ? "light" : "dark";
  const iosTintHex = ACCENT_DEFINITIONS[accent]?.[iosThemeMode];
  const iosTabBar = useNativeIosTabBar({
    visible: !isFoldable && !drawerOpen && !stageSheetOpen,
    activeId: activeNav,
    items: iosTabItems,
    theme: iosThemeMode,
    tintHex: iosTintHex,
    onSelect: (id) => handleSelectNav(id),
  });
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
  const [threadSortMode, setThreadSortMode] = useState<SidebarThreadSortMode>(
    () => {
      if (typeof window === "undefined") return "recent";
      try {
        const saved = window.localStorage.getItem(
          SIDEBAR_THREAD_SORT_STORAGE_KEY,
        );
        return saved === "ref" ? "ref" : "recent";
      } catch {
        return "recent";
      }
    },
  );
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
    (mode: SidebarThreadViewMode) => {
      setThreadViewMode(mode);
      try {
        window.localStorage.setItem(SIDEBAR_THREAD_VIEW_STORAGE_KEY, mode);
      } catch {
        // Ignore storage errors.
      }
    },
    [],
  );
  const handleToggleThreadSortMode = useCallback(() => {
    setThreadSortMode((prev) => {
      const next: SidebarThreadSortMode = prev === "recent" ? "ref" : "recent";
      try {
        window.localStorage.setItem(SIDEBAR_THREAD_SORT_STORAGE_KEY, next);
      } catch {
        // Ignore storage errors.
      }
      return next;
    });
  }, []);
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
  const threadParentById = useMemo(
    () => resolveThreadParents(regularThreads, threadForks ?? EMPTY_THREAD_FORKS),
    [regularThreads, threadForks],
  );
  // Done side chats fold away unless their conversation is the one open
  const foldedThreadIds = useMemo(
    () => foldedSideChats(threadForks ?? EMPTY_THREAD_FORKS, threadParentById, activeThreadId),
    [threadForks, threadParentById, activeThreadId],
  );
  const flatThreadEntries = useMemo(
    () => nestForkedThreads(orderedFlatThreads, threadParentById, foldedThreadIds),
    [orderedFlatThreads, threadParentById, foldedThreadIds],
  );

  const activeThread = useMemo(() => {
    if (sortedThreads.length === 0) return null;
    if (activeThreadId) {
      const found = sortedThreads.find(
        (r) => r.id === activeThreadId || r.ref === activeThreadId,
      );
      if (found) return found;
    }
    return sortedThreads[0] ?? null;
  }, [activeThreadId, sortedThreads]);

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
  const dockFloats = !isFoldable && !iosTabBar.nativeActive && !phoneShowsComposer;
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

  const renderStageBody = () => {
    switch (activeStageTab) {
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

  const stageTabs: { id: PrecisionStageTab; label: string }[] = [
    ...(activeAgent && renderAgentDossier
      ? [{ id: "agent" as const, label: isZh ? "档案" : "Profile" }]
      : []),
    { id: "task", label: isZh ? "任务" : "Task" },
    { id: "doc", label: isZh ? "产出" : "Artifacts" },
    { id: "files", label: isZh ? "文件" : "Files" },
    { id: "terminal", label: isZh ? "终端" : "Terminal" },
  ];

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
                    ? isZh
                      ? "Org · 总览"
                      : "Org · Overview"
                    : `${resolvedOrgName} · ${
                        activeSpaceObj.kind === "local"
                          ? isZh
                            ? "本地空间"
                            : "Local Space"
                          : isZh
                            ? "云端空间"
                            : "Cloud Space"
                      }`}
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
              <div className="flex items-center justify-between px-2 py-1">
                <span className="text-[11px] font-medium text-foreground-muted">
                  {isZh ? "组织（Org）" : "Organization (Org)"}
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
                  {isZh ? "Org 总览" : "Overview"}
                </span>
              </UnstyledAction>

              <Separator className="my-1" />

              <div className="px-2 py-1 text-[11px] font-medium text-foreground-muted">
                {isZh ? "旗下空间（Spaces）" : "Spaces"}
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
            {scopedAgents.length === 0 ? (
              <div className="px-2 py-4 text-xs leading-relaxed text-foreground-muted">
                {isZh
                  ? "当前空间暂无智能体。点击上方「新建智能体」或切换其他空间。"
                  : "No Agents in this Space yet."}
              </div>
            ) : (
              scopedAgents.map((agent) => {
                const active = selectedAgentId
                  ? selectedAgentId === agent.id
                  : activeThread?.id === agent.terminalId;
                const initial = (agent.name.trim()[0] ?? "B").toUpperCase();
                return (
                  <NavRow
                    key={agent.id}
                    role="listitem"
                    active={active}
                    className="h-auto min-h-[44px] shrink-0 items-center gap-2.5 py-1.5"
                    onClick={() => {
                      setSelectedAgentId(agent.id);
                      setActiveNav("bots");
                      if (renderAgentWorkspace) {
                        setAgentWorkspaceOpen(true);
                        setBotChatOpen(false);
                      } else {
                        onSelectAgent?.(agent);
                        setBotChatOpen(true);
                      }
                      setDrawerOpen(false);
                    }}
                    leading={
                      <span className="relative inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-border-outline bg-surface text-xs font-semibold text-foreground">
                        {initial}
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
                      agent.unread ? (
                        <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-brand" />
                      ) : undefined
                    }
                  >
                    <span className="flex min-w-0 flex-col">
                      <span className="truncate text-[13px] font-medium text-foreground">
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
              })
            )}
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

                            {nestForkedThreads(wt.threads, threadParentById, foldedThreadIds).map(({ record: rec, depth, isLastChild, gapBefore }) => {
                              const active = activeThread?.id === rec.id;
                              const linkedRef = rec.cloudBinding?.cloudRef ?? null;
                              const agentBrand = resolveConversationAgent(rec);
                              const cleanTitle = cleanConversationTitle(rec.title);
                              const isFork = depth === 1;
                              const forkLink = isFork ? threadForks?.get(rec.id) : undefined;
                              // A side chat shows its own short title; its type is the icon
                              const sideChat = forkLink?.kind === "branch" ? forkLink : null;
                              const forkLabel = isFork && !sideChat ? formatForkRowLabel(rec, isZh, forkLink) : null;
                              const ownerAgent = agentByTerminalId.get(rec.id) ?? null;
                              const liveActivity =
                                threadLiveActivityById?.get(rec.id) ?? null;
                              const ageLabel = formatThreadActivityAge(
                                rec.updatedAt,
                                nowMs,
                                isZh,
                              );
                              return (
                                <NavRow
                                  key={rec.id}
                                  active={active}
                                  leading={
                                    sideChat ? (<GitBranch size={14} strokeWidth={1.8} className="shrink-0 text-foreground-muted" />) : (<ConversationAgentLogo
                                      agent={agentBrand}
                                      size={14}
                                    />)
                                  }
                                  trailing={
                                    sideChat?.state === "review" ? (
<Badge variant="warning" className="shrink-0" data-testid="precision-side-chat-needs-you">{isZh ? "等你" : "You"}</Badge>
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
                                  onContextMenu={(e) => {
                                    if (!onDeleteThread && !onHandoffThread && !onAdoptThread && !onBranchThread) return;
                                    e.preventDefault();
                                    clearLongPress();
                                    setThreadActionTarget(rec);
                                  }}
                                  onClick={() => {
                                    if (longPressFiredRef.current) {
                                      longPressFiredRef.current = false;
                                      return;
                                    }
                                    onSelectThread(rec);
                                    setActiveNav("chat");
                                    setDrawerOpen(false);
                                  }}
                                  className={cn(
                                    "w-full min-w-0 px-2 text-[13px]",
                                    ownerAgent || liveActivity
                                      ? "h-auto min-h-[42px] py-1.5"
                                      : "min-h-[38px]",
                                    isFork ? forkChildRowClass(isLastChild, active) : gapBefore && FORK_GROUP_GAP_CLASS,
                                  )}
                                >
                                  <span className="flex min-w-0 flex-1 flex-col">
                                    <span className="flex min-w-0 items-center gap-1.5">
                                      {!isFork &&
                                      linkedRef &&
                                      !cleanTitle
                                        .toUpperCase()
                                        .startsWith(linkedRef.toUpperCase()) ? (
                                        <span className="shrink-0 font-mono text-[11px] font-semibold text-foreground-muted">
                                          {linkedRef}
                                        </span>
                                      ) : null}
                                      <span className="min-w-0 flex-1 truncate">
                                        {forkLabel ?? cleanTitle}
                                      </span>
                                    </span>
                                    <SidebarThreadMetaRow
                                      ownerAgent={isFork ? null : ownerAgent}
                                      liveActivity={liveActivity}
                                      testId={`precision-mobile-thread-agent-${rec.ref}`}
                                    />
                                  </span>
                                </NavRow>
                              );
                            })}
                          </div>
                        ))}
                      </div>
                    ) : null}
                  </div>
                );
              })
            : flatThreadEntries.map(({ record: rec, depth, isLastChild, gapBefore }) => {
                const active = activeThread?.id === rec.id;
                const linkedRef = rec.cloudBinding?.cloudRef ?? null;
                const agentBrand = resolveConversationAgent(rec);
                const cleanTitle = cleanConversationTitle(rec.title);
                const isFork = depth === 1;
                const forkLink = isFork ? threadForks?.get(rec.id) : undefined;
                // A side chat shows its own short title; its type is the icon
                const sideChat = forkLink?.kind === "branch" ? forkLink : null;
                const forkLabel = isFork && !sideChat ? formatForkRowLabel(rec, isZh, forkLink) : null;
                const ownerAgent = agentByTerminalId.get(rec.id) ?? null;
                const liveActivity =
                  threadLiveActivityById?.get(rec.id) ?? null;
                const ageLabel = formatThreadActivityAge(
                  rec.updatedAt,
                  nowMs,
                  isZh,
                );
                return (
                  <NavRow
                    key={rec.id}
                    active={active}
                    leading={
                      sideChat ? (<GitBranch size={14} strokeWidth={1.8} className="shrink-0 text-foreground-muted" />) : (<ConversationAgentLogo agent={agentBrand} size={14} />)
                    }
                    trailing={
                      sideChat?.state === "review" ? (
<Badge variant="warning" className="shrink-0" data-testid="precision-side-chat-needs-you">{isZh ? "等你" : "You"}</Badge>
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
                    onContextMenu={(e) => {
                      if (!onDeleteThread && !onHandoffThread && !onAdoptThread && !onBranchThread) return;
                      e.preventDefault();
                      clearLongPress();
                      setThreadActionTarget(rec);
                    }}
                    onClick={() => {
                      if (longPressFiredRef.current) {
                        longPressFiredRef.current = false;
                        return;
                      }
                      onSelectThread(rec);
                      setActiveNav("chat");
                      setDrawerOpen(false);
                    }}
                    className={cn(
                      "w-full min-w-0 text-[13px]",
                      ownerAgent || liveActivity
                        ? "h-auto min-h-[42px] py-1.5"
                        : "min-h-[38px]",
                      isFork ? forkChildRowClass(isLastChild, active) : gapBefore && FORK_GROUP_GAP_CLASS,
                    )}
                  >
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="flex min-w-0 items-center gap-1.5">
                        {!isFork &&
                        linkedRef &&
                        !cleanTitle
                          .toUpperCase()
                          .startsWith(linkedRef.toUpperCase()) ? (
                          <span className="shrink-0 font-mono text-[11px] font-semibold text-foreground-muted">
                            {linkedRef}
                          </span>
                        ) : null}
                        <span className="min-w-0 flex-1 truncate">
                          {forkLabel ?? cleanTitle}
                        </span>
                      </span>
                      <SidebarThreadMetaRow
                        ownerAgent={isFork ? null : ownerAgent}
                        liveActivity={liveActivity}
                        testId={`precision-mobile-thread-agent-${rec.ref}`}
                      />
                    </span>
                  </NavRow>
                );
              })}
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

                {onUnnestThread && threadForks?.has(threadActionTarget.id) ? (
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
              renderAgentWorkspace={renderAgentWorkspace}
              onSelectAgent={(agent) => {
                setSelectedAgentId(agent.id);
                onSelectAgent?.(agent);
              }}
              onOpenThread={(record) => {
                onSelectThread(record);
                setAgentWorkspaceOpen(false);
                setBotChatOpen(true);
              }}
              onOpenAgentWorkspace={(agent) => {
                setSelectedAgentId(agent.id);
                onSelectAgent?.(agent);
                if (renderAgentWorkspace) {
                  setAgentWorkspaceOpen(true);
                  setBotChatOpen(false);
                } else {
                  setBotChatOpen(true);
                }
              }}
              onOpenAgentChat={(agent) => {
                setSelectedAgentId(agent.id);
                onSelectAgent?.(agent);
                const matched = sortedThreads.find(
                  (t) =>
                    t.id === agent.terminalId ||
                    agent.sessionIds?.includes(t.id),
                );
                if (matched) onSelectThread(matched);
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
                {activeNav === "bots" &&
                botChatOpen &&
                workspaceAgent &&
                renderAgentWorkspace ? (
                  <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border-outline bg-surface/90 px-3 py-2">
                    <Button
                      variant="ghost"
                      size="xs"
                      onClick={() => setBotChatOpen(false)}
                      className="gap-1 px-1.5 font-semibold text-foreground-secondary hover:text-foreground"
                    >
                      <ChevronLeft size={14} />
                      <span>{workspaceAgent.name}</span>
                    </Button>
                    <Button
                      variant="outline"
                      size="xs"
                      onClick={() => setBotChatOpen(false)}
                    >
                      {isZh
                        ? `全部对话 (${workspaceAgent.sessionIds?.length ?? 1})`
                        : `All chats (${workspaceAgent.sessionIds?.length ?? 1})`}
                    </Button>
                  </div>
                ) : null}
                {renderChat?.({
                  activeThread,
                  activeStageTab,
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
                      value={activeStageTab}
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
  const hidePhoneTopBar = activeNav === "tasks" || activeNav === "docs";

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
                if (botChatOpen && renderAgentWorkspace) {
                  setBotChatOpen(false);
                  setAgentWorkspaceOpen(true);
                } else {
                  setBotChatOpen(false);
                  setAgentWorkspaceOpen(false);
                }
              }}
              aria-label={
                botChatOpen && renderAgentWorkspace
                  ? isZh
                    ? "返回智能体主页"
                    : "Back to Agent home"
                  : isZh
                    ? "返回智能体列表"
                    : "Back to Agents"
              }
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
          {showingConversation && activeAgent && renderAgentDossier ? (
            <IconButton
              variant="outline"
              size="icon-sm"
              onClick={() => handleOpenStageTab("agent")}
              aria-label={isZh ? "档案与记忆" : "Profile"}
            >
              <SlidersHorizontal size={15} strokeWidth={1.8} />
            </IconButton>
          ) : null}
          {showingConversation &&
          activeThread &&
          (onSwitchThreadRuntime ||
            onBranchThread ||
            (!activeAgent && (onAdoptThread || onHandoffThread)) ||
            onDeleteThread) ? (
            <DropdownMenu>
              <MenuTrigger
                aria-label={isZh ? "更多对话操作" : "More chat actions"}
                data-testid="precision-mobile-header-more-menu"
                className="inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-border-outline bg-surface text-foreground-muted transition-colors hover:text-foreground"
              >
                <MoreHorizontal size={16} strokeWidth={1.85} />
              </MenuTrigger>
              <MenuPopup align="end">
                {onSwitchThreadRuntime ? (
                  <MenuItem
                    data-testid="precision-mobile-switch-runtime-item"
                    onClick={() => onSwitchThreadRuntime(activeThread)}
                  >
                    <ArrowLeftRight size={14} />
                    <span className="flex-1">
                      {isZh ? "切换当前对话引擎" : "Switch chat runtime"}
                    </span>
                    {activeThread.agentKind &&
                    activeThread.agentKind !== "terminal" ? (
                      <span className="text-[11px] text-foreground-muted">
                        {formatRuntimeDisplayName(activeThread.agentKind)}
                      </span>
                    ) : null}
                  </MenuItem>
                ) : null}
                {onBranchThread && canBranch(activeThread) ? (
                  <MenuItem
                    data-testid="precision-mobile-header-branch-thread"
                    onClick={() => onBranchThread(activeThread)}
                  >
                    <GitBranch size={14} />
                    <span>{isZh ? "开支线对话" : "Open side chat"}</span>
                  </MenuItem>
                ) : null}
                {onUnnestThread && threadForks?.has(activeThread.id) ? (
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
                  <MenuItem
                    variant="destructive"
                    onClick={() => setDeleteConfirmThread(activeThread)}
                  >
                    <Trash2 size={14} />
                    <span>{isZh ? "关闭并删除对话" : "Close & delete chat"}</span>
                  </MenuItem>
                ) : null}
              </MenuPopup>
            </DropdownMenu>
          ) : null}
          {showingConversation ? (
            <IconButton
              variant="outline"
              size="icon-sm"
              onClick={() => setStageSheetOpen(true)}
              aria-label={isZh ? "打开工具抽屉" : "Open stage"}
            >
              <PanelRight size={15} strokeWidth={1.8} />
            </IconButton>
          ) : null}
        </div>
      </header>
      ) : null}

      {/* Main view */}
      <main
        ref={phoneMainRef}
        className={cn(
          "flex min-h-0 flex-1 flex-col overflow-hidden",
          hidePhoneTopBar && "bg-background-secondary",
          hidePhoneTopBar &&
            !nativeSafeAreaHandled &&
            "pt-[max(8px,env(safe-area-inset-top))]",
        )}
        style={
          iosTabBar.nativeActive && iosTabBar.tabBarHeight > 0
            ? { paddingBottom: iosTabBar.tabBarHeight }
            : undefined
        }
      >
        {showingBotsWorkspace && workspaceAgent && renderAgentWorkspace ? (
          renderAgentWorkspace({
            agent: workspaceAgent,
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
                onSelectAgent?.(agent);
                if (renderAgentWorkspace) {
                  setAgentWorkspaceOpen(true);
                  setBotChatOpen(false);
                } else {
                  setBotChatOpen(true);
                }
              }}
              onOpenAgentChat={(agent) => {
                setSelectedAgentId(agent.id);
                onSelectAgent?.(agent);
                const matched = sortedThreads.find(
                  (t) =>
                    t.id === agent.terminalId ||
                    agent.sessionIds?.includes(t.id),
                );
                if (matched) onSelectThread(matched);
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
              activeStageTab,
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

      {/* Floating 5-tab dock (hidden on iOS only when an old native UITabBar is active) */}
      {!iosTabBar.nativeActive ? (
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
          <div className="pointer-events-auto mx-auto grid max-w-md grid-cols-5 gap-0.5 rounded-full border bg-sidebar/90 px-1 py-1 not-dark:bg-clip-padding shadow-lg/5 backdrop-blur-xl">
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
                    "flex h-[52px] min-w-0 flex-col items-center justify-center gap-1 text-[11px] leading-none font-medium transition-colors",
                    active ? "text-foreground" : "text-foreground-muted hover:text-foreground",
                  )}
                >
                  {/* Same chip as the foldable rail: only the icon is lifted. */}
                  <span
                    className={cn(
                      "flex h-8 w-11 items-center justify-center rounded-xl border transition-colors",
                      active
                        ? "border-border-outline bg-surface text-brand shadow-xs"
                        : "border-transparent",
                    )}
                  >
                    <Icon size={18} strokeWidth={1.8} />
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
                value={activeStageTab}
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
    </div>
  );
}

export default PrecisionMobileShell;
