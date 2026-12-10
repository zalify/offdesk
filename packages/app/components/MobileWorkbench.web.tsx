import { AppearanceSheet } from "./AppearanceSheet.web";
import { HubPickerPanel } from "./HubPickerPanel";
import { isSecureConnection } from "../lib/secureTransport";
import { isTauriMobile } from "../lib/platform";
import { useMobileHubSwitch } from "../lib/useMobileHubSwitch";
import { MobileTerminalAttention, MobileWaitingCard } from "./MobileTerminalAttention.web";
import { AgentBrowserMobileSurface } from "./AgentBrowserMobileSurface.web";
import { MobileNeedsYouPanel } from "./MobileNeedsYouPanel.web";
import { MobileTeamPanel } from "./MobileTeamPanel.web";
import { BotAvatar } from "./BotAvatar.web";
import { botForTerminal, openBotDialog, useTerminalBots } from "@/lib/botsStore";
import { ownerAttention } from "@/lib/botsModel";
import { requestTerminalViewMode } from "@/lib/terminalViewMode";
import { useNeedsYou } from "@/lib/useNeedsYou";
// Mobile workbench shell (P1). Rendered when the viewport is below 768px.
// Permanent chrome is exactly two elements: the session title bar on top and
// the extended key bar at the bottom (the key bar renders inside
// TerminalCard); the active terminal fills everything between them. The old
// 3-tab bottom nav (Hosts/Terminals/Stats), the app bar, the FAB and the
// card-list landing are gone — the app opens straight into the last-active
// terminal. Host switching, control toggling, reconnect and settings live
// in the host sheet (reached through the monitor icon); the title opens sessions. Per-session
// actions live in the long-press sheet. See SPEC-PHASE3.md and the design doc §4.

import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
  useState,
} from "react";
import type {
  AgentRunInfo,
  AgentBrowserInfo,
  MachineInfo,
  ResourceStats,
  SpaceInfo,
  TerminalInfo,
} from "@offdesk/shared";
import {
  ArrowLeft,
  CheckSquare,
  ChevronRight,
  CircuitBoard,
  Eye,
  FileText,
  FolderTree,
  FolderOpen,
  Globe,
  ChevronsUpDown,
  Keyboard as KeyboardIcon,
  Lock,
  LockOpen,
  Monitor,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  RefreshCw,
  Settings as SettingsIcon,
  Terminal as TerminalIcon,
  X,
  Bot,
  Inbox,
  Ellipsis,
  History,
  MessageCircle,
} from "lucide-react";
import { MAX_PANES_PER_TAB } from "@offdesk/shared";
import { colors, colorAlpha } from "@/lib/colors";
import { pickSelectedBrowserId } from "@/lib/agentBrowserOverlay";
import { displayTerminalTitle } from "@/lib/displayTerminalTitle";
import { terminalOpenerDescription } from "@/lib/terminalOpener";
import {
  activityAge,
  groupWaitingCount,
  readSessionOrder,
  sessionState,
  writeSessionOrder,
  type SessionOrder,
} from "@/lib/sessionList";
import { useLongPress } from "@/lib/longPress";
import {
  buildMobileSessionGroups,
  recentMobileSessionPanes,
  type MobileSessionPane,
} from "@/lib/mobileSessionSwitcher";
import { diskTooltip, loadReadout } from "@/lib/resourceStats";
import type { WorkspaceGroup } from "@/lib/terminalWorkspaceLayout";
import { SessionRowEnd } from "./SessionsSidebar.web";
import { TodoCountBadge } from "./todos/TodoCountBadge.web";
import { LoadGlyph, loadLabel } from "./MachineLoad.web";
import { anyNodeBehind, copyNodeUpdateCommand, nodeUpdateChip, nodeVersionLabel, NODE_UPDATE_COMMAND, useSheetVersions } from "@/lib/machineVersions";
import { Button, Chip, TextButton, fontDisplay, fontProse } from "./Primitives.web";
import { rem } from "@/lib/rem";

// The title bar's [f] [b] [m]: 40px squares, so five fit beside the
// session title on a 320px phone.
const titleBarButton = { width: 40, height: 40, minWidth: 40, minHeight: 40, fontSize: rem(13) } as const;

interface MobileWorkbenchProps {
  machines: MachineInfo[];
  activeMachineId: string | null;
  controlLeases: Record<string, string>;
  deviceId: string | null;
  machineStats: Record<string, ResourceStats>;
  rttMs: number | null;
  // All terminals across machines (the title bar scopes them to the active
  // machine via `groups`; the host sheet needs the full list for counts).
  terminals: TerminalInfo[];
  // Session order: persistent groups by sort_order, then cwd fallback groups
  // (same grouping the desktop TabBar renders).
  groups: WorkspaceGroup[];
  spaces?: SpaceInfo[];
  activeSpaceId?: string | null;
  onSelectSpace?: (spaceId: string | null) => void;
  onOpenSpaceModal?: (space?: SpaceInfo | null) => void;
  onMoveGroupToSpace?: (group: WorkspaceGroup, spaceId: string | null) => void;
  activeTerminalId: string | null;
  // The active machine's agent browsers. They are machine-wide, not sessions:
  // the title bar's Globe button opens a full-screen surface for them.
  browsers: AgentBrowserInfo[];
  /** Agent runs; those waiting on a person show in the attention strip, answerable there. */
  agentRuns?: AgentRunInfo[];
  browserButton?: { count: number; needsPerson: boolean; open: boolean };
  browserSurfaceOpen: boolean;
  /** The tab the person last picked on the active machine; may be gone. */
  selectedBrowserId: string | null;
  onToggleBrowser: () => void;
  onOpenBrowser: (id: string) => void;
  onSelectBrowser: (id: string) => void;
  onCloseBrowserSurface: () => void;
  /** The file browser: a title-bar button and a full-screen surface. */
  filesButton?: { open: boolean };
  onToggleFiles?: () => void;
  filesSurface?: React.ReactNode;
  /** Back to the 助理 home (the list of the dispatcher and Bots). */
  onOpenAssistant?: () => void;
  onOpenTodos?: () => void;
  todosTodayCount?: number;
  todosOverdueCount?: number;
  onOpenDrafts?: () => void;
  draftsCount?: number;
  canCreateTerminal: boolean;
  canSendAttention: (machineId: string) => boolean;
  /** "Picked up where you left off": shown in the subtitle line for a moment. */
  resumeNotice?: React.ReactNode;
  onPickTerminal: (id: string) => void;
  onSelectGroup: (groupId: string) => void;
  // null group = machine home directory (empty state / no active group).
  onNewTerminal: (group: WorkspaceGroup | null, options?: { cwd?: string }) => void;
  onCloseTerminal: (terminal: TerminalInfo) => void;
  onRenameTerminal?: (terminal: TerminalInfo, title: string) => void;
  onNewGroup: () => void;
  onRenameGroup: (group: WorkspaceGroup) => void;
  onDeleteGroup: (group: WorkspaceGroup) => void;
  onReorderGroups: (
    sourceGroupId: string,
    targetGroupId: string,
    placement: "before" | "after",
  ) => void;
  onMoveTerminal: (terminal: TerminalInfo, targetGroup: WorkspaceGroup) => void;
  onSelectMachine: (id: string) => void;
  onAddMachine: () => void;
  onRemoveHost: (machineId: string) => void;
  onRequestControl: (machineId: string) => void;
  viewOnlyLocked: boolean;
  onEngageViewOnly: (machineId: string) => void;
  onDisengageViewOnly: () => void;
  onOpenSettings: () => void;
  // The inline TerminalWorkspace (null while the machine has no terminals).
  children: React.ReactNode;
}

// 助理 and Todos are on the title bar at every width; Notes (390px) and Files (400px) give way below.
const TITLE_BAR_NOTES_MIN_WIDTH = 390;
const TITLE_BAR_FILES_BUTTON_MIN_WIDTH = 400;

function getGroupSpaceId(group: WorkspaceGroup): string | null {
  return group.spaceId ?? null;
}

function useMinViewportWidth(minWidth: number): boolean {
  const query = `(min-width: ${minWidth}px)`;
  return useSyncExternalStore(
    (notify) => {
      const mql = window.matchMedia(query);
      mql.addEventListener("change", notify);
      return () => mql.removeEventListener("change", notify);
    },
    () => window.matchMedia(query).matches,
    () => true,
  );
}

function MobileWorkbenchComponent(props: MobileWorkbenchProps) {
  const {
    machines,
    activeMachineId,
    controlLeases,
    deviceId,
    machineStats,
    rttMs,
    terminals,
    groups,
    spaces = [],
    activeSpaceId = null,
    onSelectSpace,
    onOpenSpaceModal,
    onMoveGroupToSpace,
    activeTerminalId,
    browsers,
    agentRuns,
    browserButton,
    browserSurfaceOpen,
    selectedBrowserId,
    onToggleBrowser,
    onOpenBrowser,
    onSelectBrowser,
    onCloseBrowserSurface,
    filesButton,
    onToggleFiles,
    filesSurface,
    onOpenTodos,
    todosTodayCount = 0,
    todosOverdueCount = 0,
    onOpenDrafts,
    draftsCount = 0,
    canCreateTerminal,
    canSendAttention,
    resumeNotice,
    onPickTerminal,
    onSelectGroup,
    onNewTerminal,
    onCloseTerminal,
    onRenameTerminal,
    onNewGroup,
    onRenameGroup,
    onDeleteGroup,
    onReorderGroups,
    onMoveTerminal,
    onSelectMachine,
    onAddMachine,
    onRemoveHost,
    onRequestControl,
    viewOnlyLocked,
    onEngageViewOnly,
    onDisengageViewOnly,
    onOpenSettings,
    onOpenAssistant,
    children,
  } = props;

  const [hostSheetOpen, setHostSheetOpen] = useState(false);
  const [needsYouOpen, setNeedsYouOpen] = useState(false);
  const [teamOpen, setTeamOpen] = useState(false);
  // Needs-you badge: everything waiting on the owner in the current Space. The panel runs its
  // own instance (it has a Space toggle); this one only counts.
  const { items: needsYouItems } = useNeedsYou({ terminals, deviceId, activeSpaceId });
  const { bots: terminalBots } = useTerminalBots();
  // Title-bar 助理 badge: Bots across every Space that need the owner, else a dot for unread.
  const botAttention = useMemo(() => ownerAttention(terminalBots), [terminalBots]);
  const [appearanceOpen, setAppearanceOpen] = useState(false);
  // P03: node and hub versions, asked when the sheet opens. Null on hubs from
  // before 0.23, and then the sheet looks as it always did.
  const { versions: sheetVersions, hubName } = useSheetVersions(hostSheetOpen);
  const [updateCopy, setUpdateCopy] = useState<"copied" | "failed" | null>(null);
  useEffect(() => { if (!hostSheetOpen) setUpdateCopy(null); }, [hostSheetOpen]);
  // 助理 and Todos are on the title bar at every width. Notes needs 390px and Files 400px,
  // so the terminal label keeps some room; the Machines sheet offers both always.
  const showTitleBarNotes = useMinViewportWidth(TITLE_BAR_NOTES_MIN_WIDTH);
  const showTitleBarFiles = useMinViewportWidth(TITLE_BAR_FILES_BUTTON_MIN_WIDTH);
  const isFoldableWide = () => {
    if (typeof window === "undefined") return false;
    if (window.innerWidth < 680) return false;
    // Unfolded foldables / tablets keep their left sidebar even when the soft
    // keyboard shrinks window.innerHeight (Android adjustResize); regular
    // phones in landscape have a short physical minor screen dimension (< 500).
    const minScreenDim =
      typeof window.screen !== "undefined"
        ? Math.min(window.screen.width, window.screen.height)
        : 0;
    return window.innerHeight >= 450 || minScreenDim >= 500;
  };
  const [showFoldableRail, setShowFoldableRail] = useState<boolean>(isFoldableWide);
  useEffect(() => {
    if (typeof window === "undefined") return;
    const update = () => setShowFoldableRail(isFoldableWide());
    window.addEventListener("resize", update);
    window.visualViewport?.addEventListener("resize", update);
    return () => {
      window.removeEventListener("resize", update);
      window.visualViewport?.removeEventListener("resize", update);
    };
  }, []);
  const [railCollapsed, setRailCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem("offdesk:mobile-foldable-rail-collapsed") === "1";
    } catch {
      return false;
    }
  });
  const toggleRailCollapsed = useCallback(() => {
    setRailCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem("offdesk:mobile-foldable-rail-collapsed", next ? "1" : "0");
      } catch {
        /* ignore */
      }
      return next;
    });
  }, []);
  const [hubPickerOpen, setHubPickerOpen] = useState(false);
  const { switchHub, switching: switchingHub, error: switchHubError } = useMobileHubSwitch();
  const [sessionSwitcherOpen, setSessionSwitcherOpen] = useState(false);
  const [chipSheet, setChipSheet] = useState<MobileSessionPane | null>(null);
  const [renameTarget, setRenameTarget] = useState<TerminalInfo | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  // A tab's actions, from its header in the session switcher.
  const [groupSheet, setGroupSheet] = useState<WorkspaceGroup | null>(null);
  const [moveGroupSpaceTarget, setMoveGroupSpaceTarget] = useState<WorkspaceGroup | null>(null);
  const sessionSwitcherScrollRef = useRef<HTMLDivElement | null>(null);

  // Center the active terminal's row when the switcher opens: with a dozen
  // terminals across several tabs the highlighted row is usually off-screen
  // and the user had to scroll hunting for it. Scroll the sheet's own list
  // instead of scrollIntoView: the panel is still translated 16px by its
  // slide-up animation, and centering through the browser also scrolled the
  // overflow-hidden workbench, shifting the whole app.
  useEffect(() => {
    if (!sessionSwitcherOpen) return;
    const container = sessionSwitcherScrollRef.current;
    const row = container?.querySelector<HTMLElement>('[aria-current="true"]');
    if (!container || !row) return;
    const containerRect = container.getBoundingClientRect();
    const rowRect = row.getBoundingClientRect();
    container.scrollTop +=
      rowRect.top -
      containerRect.top -
      (container.clientHeight - rowRect.height) / 2;
  }, [sessionSwitcherOpen]);

  const activeMachine =
    machines.find((m) => m.id === activeMachineId) ?? machines[0] ?? null;
  const activeStats = activeMachine ? machineStats[activeMachine.id] : undefined;
  const isController =
    activeMachine !== null &&
    deviceId !== null &&
    controlLeases[activeMachine.id] === deviceId;
  // In control is the usual state and shows nothing; the others are a word
  // on the subtitle line (view only also takes over the key bar).
  const controlNote = !activeMachine || isController ? null : viewOnlyLocked ? "view only" : "watching";

  // Sessions only cover the active machine; the empty state keys off the
  // same scoped list the canvas uses to decide whether to mount the
  // workspace.
  const scopedTerminals = useMemo(() => {
    if (!activeMachine) return [];
    return terminals.filter((t) => t.machine_id === activeMachine.id);
  }, [terminals, activeMachine]);
  const scopedTerminalsById = useMemo(
    () => new Map(scopedTerminals.map((terminal) => [terminal.id, terminal])),
    [scopedTerminals],
  );

  const sortedSpaces = useMemo(
    () => [...spaces].sort((a, b) => a.sort_order - b.sort_order || a.created_at - b.created_at),
    [spaces],
  );
  const activeSpace = useMemo(
    () => (activeSpaceId ? sortedSpaces.find((space) => space.id === activeSpaceId) ?? null : null),
    [sortedSpaces, activeSpaceId],
  );

  const allSessionGroups = useMemo(
    () => buildMobileSessionGroups(groups, terminals),
    [groups, terminals],
  );
  const allChips = useMemo(
    () => allSessionGroups.flatMap((sessionGroup) => sessionGroup.panes),
    [allSessionGroups],
  );

  const spaceGroups = useMemo(
    () => groups.filter((group) => getGroupSpaceId(group) === (activeSpaceId ?? null)),
    [groups, activeSpaceId],
  );
  const sessionGroups = useMemo(
    () =>
      allSessionGroups.filter(({ group }) => getGroupSpaceId(group) === (activeSpaceId ?? null)),
    [allSessionGroups, activeSpaceId],
  );
  const chips = useMemo(
    () => sessionGroups.flatMap((sessionGroup) => sessionGroup.panes),
    [sessionGroups],
  );
  const groupLabels = useMemo(
    () => new Map(allChips.map(({ terminal, group }) => [terminal.id, group.label])),
    [allChips],
  );

  // The sheet's order: under each tab, or flat with the latest output first.
  // The same choice as the desktop sidebar's, kept per device.
  const [sessionOrder, setSessionOrder] = useState<SessionOrder>(readSessionOrder);
  const [sessionFilter, setSessionFilter] = useState<"all" | "waiting" | "working">("all");
  const toggleSessionOrder = useCallback(() => {
    setSessionOrder((prev) => {
      const next = prev === "recent" ? "tabs" : "recent";
      writeSessionOrder(next);
      return next;
    });
  }, []);
  const recentPanes = useMemo(
    () => (sessionOrder === "recent" ? recentMobileSessionPanes(sessionGroups) : []),
    [sessionOrder, sessionGroups],
  );
  const otherWaitingTerminal = useMemo(
    () =>
      terminals.find(
        (t) =>
          t.reachable &&
          t.attention === "confirmation" &&
          t.id !== activeTerminalId &&
          machines.some((m) => m.id === t.machine_id),
      ) ?? null,
    [terminals, activeTerminalId, machines],
  );

  // Resolve the active chip from allChips so switching Spaces in the sidebar/sheet
  // does not blank out the currently displayed terminal's title bar.
  const activeChip =
    allChips.find((chip) => chip.terminal.id === activeTerminalId) ?? null;
  const activeGroup = activeChip?.group ?? null;

  // The Team list is now an on-demand view (the host sheet's 「Bots」 row). The phone's home is 助理
  // (TerminalCanvas), which replaced the old auto-opening Team home.
  const dismissTeamHome = useCallback(() => setTeamOpen(false), []);
  const teamHomeVisible = teamOpen;
  // Picking another terminal (switcher, title-bar swipe) leaves the Team list.
  const prevActiveTerminalRef = useRef<string | null>(activeTerminalId);
  useEffect(() => {
    const prev = prevActiveTerminalRef.current;
    prevActiveTerminalRef.current = activeTerminalId;
    if (prev && activeTerminalId && prev !== activeTerminalId) dismissTeamHome();
  }, [activeTerminalId, dismissTeamHome]);
  const activePosition = activeChip
    ? allChips.findIndex((chip) => chip.terminal.id === activeChip.terminal.id) + 1
    : 0;
  const scopedActivePosition = activeChip
    ? chips.findIndex((chip) => chip.terminal.id === activeChip.terminal.id) + 1
    : 0;

  const handleNewTerminalInActiveSpace = useCallback(() => {
    const targetSpace = activeSpaceId ?? null;
    const targetGroup =
      activeGroup && getGroupSpaceId(activeGroup) === targetSpace
        ? activeGroup
        : (spaceGroups[0] ?? null);
    const options = activeSpace?.default_cwd
      ? { cwd: activeSpace.default_cwd }
      : undefined;
    onNewTerminal(targetGroup, options);
  }, [activeSpaceId, activeSpace, activeGroup, spaceGroups, onNewTerminal]);

  const showSpaceStrip = Boolean(onSelectSpace || onOpenSpaceModal || sortedSpaces.length > 0);
  const handlePickSessionRow = useCallback(
    (terminalId: string) => {
      onPickTerminal(terminalId);
      setSessionSwitcherOpen(false);
    },
    [onPickTerminal],
  );

  // Prev/next in strip order; no wraparound at either end.
  const switchTerminalByOffset = useCallback(
    (offset: number) => {
      const scopedIds = chips.map((chip) => chip.terminal.id);
      const ids =
        activeTerminalId && scopedIds.includes(activeTerminalId)
          ? scopedIds
          : allChips.map((chip) => chip.terminal.id);
      const index = ids.indexOf(activeTerminalId ?? "");
      if (index === -1) return;
      const next = ids[index + offset];
      if (next) onPickTerminal(next);
    },
    [chips, allChips, activeTerminalId, onPickTerminal],
  );

  const titleBarTimerRef = useRef<number | null>(null);
  const titleBarTouchRef = useRef<{
    x: number;
    y: number;
    allowSwipe: boolean;
  } | null>(null);
  const suppressTitleBarClickRef = useRef(false);
  const cancelTitleBarTimer = useCallback(() => {
    if (titleBarTimerRef.current !== null) {
      window.clearTimeout(titleBarTimerRef.current);
      titleBarTimerRef.current = null;
    }
  }, []);
  useEffect(() => cancelTitleBarTimer, [cancelTitleBarTimer]);

  const handleTitleBarTouchStart = useCallback(
    (event: React.TouchEvent<HTMLDivElement>) => {
      const touch = event.touches[0];
      suppressTitleBarClickRef.current = false;
      cancelTitleBarTimer();
      titleBarTouchRef.current = touch
        ? {
            x: touch.clientX,
            y: touch.clientY,
            allowSwipe:
              !(event.target instanceof Element) ||
              !event.target.closest("[data-title-bar-swipe='ignore']"),
          }
        : null;
      if (!activeChip) return;
      titleBarTimerRef.current = window.setTimeout(() => {
        titleBarTimerRef.current = null;
        suppressTitleBarClickRef.current = true;
        setChipSheet(activeChip);
      }, 500);
    },
    [activeChip, cancelTitleBarTimer],
  );

  const handleTitleBarTouchMove = useCallback(
    (event: React.TouchEvent<HTMLDivElement>) => {
      const start = titleBarTouchRef.current;
      const touch = event.touches[0];
      if (!start || !touch) return;
      if (
        Math.abs(touch.clientX - start.x) > 10 ||
        Math.abs(touch.clientY - start.y) > 10
      ) {
        cancelTitleBarTimer();
      }
    },
    [cancelTitleBarTimer],
  );

  const handleTitleBarTouchEnd = useCallback(
    (event: React.TouchEvent<HTMLDivElement>) => {
      cancelTitleBarTimer();
      const start = titleBarTouchRef.current;
      titleBarTouchRef.current = null;
      const touch = event.changedTouches[0];
      if (!start || !touch || suppressTitleBarClickRef.current) return;
      const dx = touch.clientX - start.x;
      const dy = touch.clientY - start.y;
      if (
        start.allowSwipe &&
        Math.abs(dx) >= 48 &&
        Math.abs(dx) > Math.abs(dy)
      ) {
        suppressTitleBarClickRef.current = true;
        switchTerminalByOffset(dx < 0 ? 1 : -1);
      }
    },
    [cancelTitleBarTimer, switchTerminalByOffset],
  );

  // Edge swipe: a horizontal swipe that STARTS within 24px of the left/right
  // screen edge switches to the prev/next terminal in strip order. Touches
  // starting anywhere else are ignored entirely — no preventDefault, no
  // capture — so terminal scroll and mouse-tracking apps keep working.
  const terminalAreaRef = useRef<HTMLDivElement>(null);
  const edgeSwipeRef = useRef<{
    x: number;
    y: number;
    edge: "left" | "right";
  } | null>(null);
  useEffect(() => {
    const node = terminalAreaRef.current;
    if (!node) return;
    const EDGE_PX = 24;
    const MIN_SWIPE_PX = 48;
    const onTouchStart = (event: TouchEvent) => {
      if (event.touches.length !== 1) {
        edgeSwipeRef.current = null;
        return;
      }
      const touch = event.touches[0];
      if (touch.clientX <= EDGE_PX) {
        edgeSwipeRef.current = { x: touch.clientX, y: touch.clientY, edge: "left" };
      } else if (touch.clientX >= window.innerWidth - EDGE_PX) {
        edgeSwipeRef.current = { x: touch.clientX, y: touch.clientY, edge: "right" };
      } else {
        edgeSwipeRef.current = null;
      }
    };
    const onTouchEnd = (event: TouchEvent) => {
      const start = edgeSwipeRef.current;
      edgeSwipeRef.current = null;
      if (!start) return;
      const touch = event.changedTouches[0];
      if (!touch) return;
      const dx = touch.clientX - start.x;
      const dy = touch.clientY - start.y;
      // Mostly-vertical gestures are terminal scrolls, not pane switches.
      if (Math.abs(dy) >= Math.abs(dx)) return;
      if (start.edge === "left" && dx >= MIN_SWIPE_PX) {
        switchTerminalByOffset(-1);
      } else if (start.edge === "right" && dx <= -MIN_SWIPE_PX) {
        switchTerminalByOffset(1);
      }
    };
    const onTouchCancel = () => {
      edgeSwipeRef.current = null;
    };
    // Capture phase: xterm stops touch propagation inside the terminal, so
    // bubble-phase listeners here would never see edge touches.
    node.addEventListener("touchstart", onTouchStart, {
      capture: true,
      passive: true,
    });
    node.addEventListener("touchend", onTouchEnd, {
      capture: true,
      passive: true,
    });
    node.addEventListener("touchcancel", onTouchCancel, {
      capture: true,
      passive: true,
    });
    return () => {
      node.removeEventListener("touchstart", onTouchStart, true);
      node.removeEventListener("touchend", onTouchEnd, true);
      node.removeEventListener("touchcancel", onTouchCancel, true);
    };
  }, [switchTerminalByOffset]);

  const machineOnline = (machine: MachineInfo) =>
    Boolean(machineStats[machine.id]) ||
    terminals.some((t) => t.machine_id === machine.id && t.reachable);

  return (
    <div
      data-testid="mobile-workbench"
      style={{
        height: "100%",
        flex: 1,
        minWidth: 0,
        display: "flex",
        flexDirection: "column",
        background: colors.bg0,
        color: colors.fg1,
        overflow: "hidden",
        position: "relative",
      }}
    >
      {/* Mobile V1 session title bar */}
      <div
        data-testid="mobile-title-bar"
        onTouchStart={handleTitleBarTouchStart}
        onTouchMove={handleTitleBarTouchMove}
        onTouchEnd={handleTitleBarTouchEnd}
        onTouchCancel={() => {
          cancelTitleBarTimer();
          titleBarTouchRef.current = null;
        }}
        onContextMenu={(event) => event.preventDefault()}
        style={{
          // 44px, the compact strip's height in DESIGN.md: taller than that and
          // a desktop-sized terminal no longer fits a phone at scale 1.
          minHeight: 44,
          flexShrink: 0,
          display: "flex",
          alignItems: "center",
          gap: 4,
          padding: "0 4px 0 8px",
          background: colors.bg0,
          borderBottom: `1px solid ${colors.lineSoft}`,
          cursor: "pointer",
          userSelect: "none",
          WebkitUserSelect: "none",
        }}
      >
        <button
          type="button"
          data-testid="mobile-title-bar-label"
          aria-label="Open terminal switcher"
          aria-description={[
            `Session ${activePosition} of ${allChips.length}`,
            activeChip && terminalOpenerDescription(activeChip.terminal),
          ].filter(Boolean).join(". ")}
          aria-expanded={sessionSwitcherOpen}
          onClick={() => {
            if (suppressTitleBarClickRef.current) { suppressTitleBarClickRef.current = false; return; }
            setSessionSwitcherOpen(true);
          }}
          // A picker field (wireframe B, "Phone title bar" canvas): the boxed
          // title and ⇕ say "tap to switch or add a session".
          style={{
            boxSizing: "border-box", minHeight: 36, padding: "3px 8px 3px 10px",
            background: colors.bg2, border: `1px solid ${colors.line}`, borderRadius: 4,
            textAlign: "left", cursor: "pointer",
            flex: 1,
            minWidth: 0,
            display: "flex",
            alignItems: "center",
            gap: 8,
            overflow: "hidden",
            whiteSpace: "nowrap",
            color: colors.fg0,
            fontFamily: fontDisplay,
          }}
        >
          <span style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", justifyContent: "center", gap: 1, overflow: "hidden" }}>
          {activeChip ? (
            <>
              {(() => {
                const bot = botForTerminal(terminalBots, activeChip.terminal.id);
                return (
                  <span
                    data-testid={bot ? "mobile-title-bar-bot" : undefined}
                    style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0, fontSize: rem(14), fontWeight: 600, lineHeight: 1.1 }}
                  >
                    {bot ? <BotAvatar name={bot.name} size={16} /> : null}
                    <span style={{ overflow: "hidden", textOverflow: "ellipsis", minWidth: 0 }}>
                      {bot ? bot.name : displayTerminalTitle(activeChip.terminal)}
                    </span>
                  </span>
                );
              })()}
              <span
                style={{
                  display: "flex",
                  alignItems: "center",
                  minWidth: 0,
                  overflow: "hidden",
                  whiteSpace: "nowrap",
                  color: colors.fg3,
                  fontSize: rem(10.5),
                  lineHeight: 1.15,
                }}
              >
                {resumeNotice ?? (<>
                  <span style={{ overflow: "hidden", textOverflow: "ellipsis", minWidth: 0 }}>
                    {activeChip.group.label} ·{" "}
                    <span
                      data-testid="mobile-title-bar-dot"
                      role="img"
                      aria-label={activeMachine && machineOnline(activeMachine) ? "Online" : "Offline"}
                      style={{ color: activeMachine && machineOnline(activeMachine) ? colors.ok : colors.fg3 }}
                    >
                      {activeMachine && machineOnline(activeMachine) ? "●" : "○"}
                    </span>{" "}
                    {activeMachine?.name ?? ""}
                  </span>
                  {/* Kept whole: the machine name gives way first. */}
                  {controlNote && <span data-testid="mobile-title-bar-control" style={{ flexShrink: 0, whiteSpace: "pre" }}> · {controlNote}</span>}
                </>)}
              </span>
            </>
          ) : (
            <span style={{ display: "flex", flexDirection: "column", gap: 1 }}>
              <span style={{ color: colors.fg2, fontSize: rem(14), fontWeight: 600, lineHeight: 1.1, textTransform: "lowercase" }}>No terminal</span>
              <span style={{ color: colors.fg3, fontSize: rem(10.5), lineHeight: 1.15 }}>
                <span
                  data-testid="mobile-title-bar-dot"
                  role="img"
                  aria-label={activeMachine && machineOnline(activeMachine) ? "Online" : "Offline"}
                  style={{ color: activeMachine && machineOnline(activeMachine) ? colors.ok : colors.fg3 }}
                >
                  {activeMachine && machineOnline(activeMachine) ? "●" : "○"}
                </span>{" "}
                {activeMachine?.name ?? ""}
              </span>
            </span>
          )}
          </span>
          <ChevronsUpDown aria-hidden size={16} style={{ flexShrink: 0, color: colors.fg1 }} />
        </button>


        {otherWaitingTerminal && (
          <button
            type="button"
            data-testid="mobile-title-bar-waiting"
            data-title-bar-swipe="ignore"
            aria-label={`Jump to waiting terminal ${displayTerminalTitle(otherWaitingTerminal)}`}
            title={`Jump to waiting: ${displayTerminalTitle(otherWaitingTerminal)}`}
            onClick={(event) => {
              event.stopPropagation();
              onSelectMachine(otherWaitingTerminal.machine_id);
              onPickTerminal(otherWaitingTerminal.id);
            }}
            onTouchStart={(event) => event.stopPropagation()}
            onTouchEnd={(event) => event.stopPropagation()}
            style={{
              flexShrink: 0,
              height: 28,
              padding: "0 8px",
              borderRadius: 999,
              border: `1px solid ${colors.err}`,
              background: "rgb(var(--color-err) / 0.14)",
              color: colors.err,
              fontFamily: fontDisplay,
              fontSize: rem(11),
              fontWeight: 600,
              cursor: "pointer",
              display: "inline-flex",
              alignItems: "center",
              gap: 4,
            }}
          >
            <span aria-hidden="true">●</span>
            <span>waiting</span>
          </button>
        )}

        {onOpenAssistant && (
          <span
            onClick={(event) => event.stopPropagation()}
            onTouchStart={(event) => event.stopPropagation()}
            onTouchMove={(event) => event.stopPropagation()}
            onTouchEnd={(event) => event.stopPropagation()}
            data-title-bar-swipe="ignore"
            style={{ display: "flex", flexShrink: 0, position: "relative" }}
          >
            <button
              type="button"
              className="odk-text-btn odk-text-btn--square"
              data-testid="mobile-title-bar-assistant"
              aria-label={
                botAttention.waiting > 0
                  ? `助理（${botAttention.waiting} 等你）`
                  : botAttention.unread > 0
                    ? "助理（有新消息）"
                    : "助理"
              }
              title="助理"
              onClick={onOpenAssistant}
              style={titleBarButton}
            >
              <Bot size={17} aria-hidden />
            </button>
            {botAttention.waiting > 0 ? (
              <TodoCountBadge testId="mobile-title-bar-assistant-badge" count={botAttention.waiting} overdue />
            ) : botAttention.unread > 0 ? (
              <span
                data-testid="mobile-title-bar-assistant-badge"
                data-kind="unread"
                aria-hidden="true"
                style={{
                  position: "absolute",
                  top: 7,
                  right: 6,
                  width: 8,
                  height: 8,
                  borderRadius: 999,
                  background: colors.accent,
                  pointerEvents: "none",
                }}
              />
            ) : null}
          </span>
        )}

        {onOpenTodos && (
          <span
            onClick={(event) => event.stopPropagation()}
            onTouchStart={(event) => event.stopPropagation()}
            onTouchMove={(event) => event.stopPropagation()}
            onTouchEnd={(event) => event.stopPropagation()}
            data-title-bar-swipe="ignore"
            style={{ display: "flex", flexShrink: 0, position: "relative" }}
          >
            <button
              type="button"
              className="odk-text-btn odk-text-btn--square"
              data-testid="mobile-title-bar-todos"
              aria-label={todosTodayCount > 0 ? `待办（${todosTodayCount}）` : "待办"}
              title="待办"
              onClick={onOpenTodos}
              style={titleBarButton}
            >
              <CheckSquare size={17} aria-hidden />
            </button>
            <TodoCountBadge
              testId="mobile-title-bar-todos-badge"
              count={todosTodayCount}
              overdue={todosOverdueCount > 0}
            />
          </span>
        )}

        {onOpenDrafts && showTitleBarNotes && (
          <span
            onClick={(event) => event.stopPropagation()}
            onTouchStart={(event) => event.stopPropagation()}
            onTouchMove={(event) => event.stopPropagation()}
            onTouchEnd={(event) => event.stopPropagation()}
            style={{ display: "flex", flexShrink: 0, position: "relative" }}
          >
            <TextButton
              square
              testId="mobile-title-bar-drafts"
              label="Notes"
              onClick={onOpenDrafts}
              style={titleBarButton}
            >
              <FileText size={17} aria-hidden />
            </TextButton>
            {draftsCount > 0 && (
              <span
                aria-hidden
                style={{
                  position: "absolute",
                  top: 6,
                  right: 6,
                  width: 7,
                  height: 7,
                  borderRadius: 999,
                  background: colors.accent,
                  pointerEvents: "none",
                }}
              />
            )}
          </span>
        )}

        {filesButton && onToggleFiles && showTitleBarFiles && (
          <span
            onClick={(event) => event.stopPropagation()}
            onTouchStart={(event) => event.stopPropagation()}
            onTouchMove={(event) => event.stopPropagation()}
            onTouchEnd={(event) => event.stopPropagation()}
            style={{ display: "flex", flexShrink: 0 }}
          >
            <TextButton
              square
              testId="mobile-title-bar-files"
              open={filesButton.open}
              label="Files"
              pressed={filesButton.open}
              onClick={onToggleFiles}
              style={titleBarButton}
            >
              <FolderOpen size={17} aria-hidden />
            </TextButton>
          </span>
        )}

        {browserButton && (
          <span
            onClick={(event) => event.stopPropagation()}
            onTouchStart={(event) => event.stopPropagation()}
            onTouchMove={(event) => event.stopPropagation()}
            onTouchEnd={(event) => event.stopPropagation()}
            style={{ display: "flex", flexShrink: 0 }}
          >
            <button
              type="button"
              className="odk-text-btn odk-text-btn--square"
              data-testid="mobile-title-bar-browser"
              data-open={browserButton.open ? "true" : "false"}
              aria-label="Browser"
              aria-pressed={browserButton.open}
              title={browserButton.needsPerson ? "The agent needs you" : "Browser"}
              onClick={onToggleBrowser}
              style={{ ...titleBarButton, position: "relative" }}
            >
              <Globe size={17} aria-hidden />
              {browserButton.count > 0 && (
                <span
                  data-testid="mobile-title-bar-browser-count"
                  aria-hidden="true"
                  style={{ fontSize: rem(9.5), color: colors.fg2, marginLeft: 2 }}
                >
                  {browserButton.count}
                </span>
              )}
              {browserButton.needsPerson && (
                <span
                  role="img"
                  aria-label="The agent needs you"
                  data-testid="mobile-title-bar-browser-attention"
                  style={{ color: colors.err, fontWeight: 700, marginLeft: 1 }}
                >
                  !
                </span>
              )}
            </button>
          </span>
        )}

        <span
          onClick={(event) => event.stopPropagation()}
          onTouchStart={(event) => event.stopPropagation()}
          onTouchMove={(event) => event.stopPropagation()}
          onTouchEnd={(event) => event.stopPropagation()}
          data-title-bar-swipe="ignore"
          style={{ display: "flex", flexShrink: 0, position: "relative" }}
        >
          <button
            type="button"
            className="odk-text-btn odk-text-btn--square"
            data-testid="mobile-needs-you-open"
            aria-label={needsYouItems.length > 0 ? `需要你（${needsYouItems.length}）` : "需要你"}
            aria-expanded={needsYouOpen}
            title="需要你"
            onClick={() => setNeedsYouOpen(true)}
            style={titleBarButton}
          >
            <Inbox size={17} aria-hidden />
          </button>
          {needsYouItems.length > 0 && (
            <span
              data-testid="mobile-needs-you-badge"
              aria-hidden="true"
              style={{
                position: "absolute",
                top: 2,
                right: 0,
                minWidth: 16,
                height: 16,
                padding: "0 4px",
                boxSizing: "border-box",
                borderRadius: 999,
                background: colors.warn,
                color: colors.bg0,
                fontSize: rem(10),
                fontWeight: 700,
                lineHeight: "16px",
                textAlign: "center",
                pointerEvents: "none",
              }}
            >
              {needsYouItems.length > 99 ? "99+" : needsYouItems.length}
            </span>
          )}
        </span>

        <button
          type="button"
          aria-label="Open Machines and Hub menu"
          title="Machines & Hub"
          aria-expanded={hostSheetOpen}
          data-testid="mobile-title-bar-machines"
          data-title-bar-swipe="ignore"
          className="odk-text-btn odk-text-btn--square"
          onClick={(event) => { event.stopPropagation(); setHostSheetOpen(true); }}
          onTouchStart={event => event.stopPropagation()}
          onTouchEnd={event => event.stopPropagation()}
          style={titleBarButton}
        >
          <Monitor size={17} aria-hidden />
        </button>
      </div>

      {/* Terminal area (edge swipes switch terminals in strip order) */}
      <MobileTerminalAttention terminals={terminals} machines={machines}
        deviceId={deviceId} canSend={canSendAttention}
        activeTerminalId={activeTerminalId}
        browsers={browsers}
        runs={agentRuns}
        activeBrowserId={
          browserSurfaceOpen
            ? pickSelectedBrowserId(browsers, selectedBrowserId, null, activeTerminalId)
            : null
        }
        onPickBrowser={onOpenBrowser}
        groupLabels={groupLabels}
        onPick={(id) => {
          const terminal = terminals.find(t => t.id === id);
          if (!terminal) return;
          onSelectMachine(terminal.machine_id);
          onPickTerminal(id);
        }} />
      <div
        style={{
          flex: 1,
          minHeight: 0,
          minWidth: 0,
          display: "flex",
          flexDirection: "row",
          overflow: "hidden",
        }}
      >
        {/* Foldable / tablet unfolded left session navigation sidebar */}
        {showFoldableRail &&
          (railCollapsed ? (
            <div
              data-testid="mobile-foldable-sidebar-collapsed"
              style={{
                width: 30,
                flexShrink: 0,
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                paddingTop: 8,
                background: colors.bg1,
                borderRight: `1px solid ${colors.lineSoft}`,
              }}
            >
              <button
                type="button"
                data-testid="mobile-foldable-sidebar-expand"
                aria-label="Show sessions sidebar"
                title="Show sessions sidebar"
                onClick={toggleRailCollapsed}
                className="odk-text-btn odk-text-btn--square"
                style={{ width: 26, height: 34, color: colors.fg2 }}
              >
                <PanelLeftOpen size={16} aria-hidden />
              </button>
            </div>
          ) : (
            <aside
              aria-label="Sessions navigation"
              data-testid="mobile-foldable-sidebar"
              style={{
                width: 216,
                flexShrink: 0,
                display: "flex",
                flexDirection: "column",
                minHeight: 0,
                background: colors.bg1,
                borderRight: `1px solid ${colors.lineSoft}`,
                fontFamily: fontDisplay,
                overflow: "hidden",
                transition: "width 180ms cubic-bezier(0.16, 1, 0.3, 1)",
              }}
            >
              <div
                style={{
                  flexShrink: 0,
                  display: "flex",
                  alignItems: "center",
                  gap: 4,
                  padding: "6px 6px 4px 10px",
                  borderBottom: `1px solid ${colors.lineSoft}`,
                }}
              >
                <span style={{ fontSize: rem(12.5), fontWeight: 600, color: colors.fg0 }}>
                  sessions
                </span>
                <span style={{ fontSize: rem(11), color: colors.fg3 }}>{chips.length}</span>
                <span style={{ flex: 1 }} />
                <button
                  type="button"
                  aria-label="Latest output first"
                  aria-pressed={sessionOrder === "recent"}
                  title={sessionOrder === "recent" ? "Latest output first (on)" : "Latest output first"}
                  onClick={toggleSessionOrder}
                  className="odk-sessions-icon"
                  style={{ width: 28, height: 28 }}
                >
                  <History size={14} aria-hidden />
                </button>
                <button
                  type="button"
                  data-testid="mobile-foldable-sidebar-collapse"
                  aria-label="Hide sessions sidebar"
                  title="Hide sessions sidebar"
                  onClick={toggleRailCollapsed}
                  className="odk-text-btn odk-text-btn--square"
                  style={{ width: 28, height: 28, color: colors.fg2 }}
                >
                  <PanelLeftClose size={15} aria-hidden />
                </button>
              </div>
              <MobileSessionPanel
                variant="rail"
                showSpaceStrip={showSpaceStrip}
                sortedSpaces={sortedSpaces}
                activeSpaceId={activeSpaceId}
                activeSpace={activeSpace}
                allSessionGroups={allSessionGroups}
                sessionGroups={sessionGroups}
                chips={chips}
                recentPanes={recentPanes}
                scopedTerminalsById={scopedTerminalsById}
                activeTerminalId={activeTerminalId}
                sessionOrder={sessionOrder}
                sessionFilter={sessionFilter}
                onSelectSpace={onSelectSpace}
                onOpenSpaceModal={onOpenSpaceModal}
                onSetSessionFilter={setSessionFilter}
                onPickTerminal={handlePickSessionRow}
                onOpenChipSheet={setChipSheet}
                onOpenGroupSheet={setGroupSheet}
              />
              <div
                style={{
                  flexShrink: 0,
                  display: "flex",
                  alignItems: "center",
                  gap: 6,
                  padding: "6px 8px",
                  borderTop: `1px solid ${colors.lineSoft}`,
                }}
              >
                <button
                  type="button"
                  onClick={() => setHostSheetOpen(true)}
                  className="odk-text-btn"
                  style={{
                    flex: 1,
                    minWidth: 0,
                    height: 32,
                    padding: "0 6px",
                    justifyContent: "flex-start",
                    gap: 6,
                    fontSize: rem(11.5),
                    color: colors.fg1,
                  }}
                >
                  <span style={{ color: activeMachine && machineOnline(activeMachine) ? colors.ok : colors.fg3 }}>
                    {activeMachine && machineOnline(activeMachine) ? "●" : "○"}
                  </span>
                  <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {activeMachine?.name ?? "machines"}
                  </span>
                </button>
                <button
                  type="button"
                  aria-label="New terminal"
                  title={activeSpace?.default_cwd ? `New terminal in ${activeSpace.default_cwd}` : "New terminal"}
                  disabled={!canCreateTerminal}
                  onClick={handleNewTerminalInActiveSpace}
                  className="odk-btn odk-btn--primary"
                  style={{
                    width: 32,
                    height: 32,
                    padding: 0,
                    display: "inline-flex",
                    alignItems: "center",
                    justifyContent: "center",
                    flexShrink: 0,
                  }}
                >
                  <Plus size={15} aria-hidden />
                </button>
              </div>
            </aside>
          ))}
        <div
          ref={terminalAreaRef}
          data-testid="mobile-terminal-area"
          style={{
            flex: 1,
            minHeight: 0,
            minWidth: 0,
            display: "flex",
            flexDirection: "column",
            position: "relative",
          }}
        >
        {scopedTerminals.length === 0 ? (
          <div
            style={{
              flex: 1,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              color: colors.fg3,
              fontSize: rem(14),
            }}
          >
            <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 14, textAlign: "center", fontFamily: fontDisplay }}>
              <div style={{ fontSize: rem(13) }}>
                <span aria-hidden="true" style={{ color: colors.accent }}>~</span>
                <span aria-hidden="true"> $ </span>
                <span style={{ textTransform: "lowercase" }}>No terminals yet</span>
                <span aria-hidden="true" className="odk-cursor" />
              </div>
              {canCreateTerminal && (
                <Button
                  testId="empty-new-terminal"
                  onClick={() =>
                    onNewTerminal(null, activeSpace?.default_cwd ? { cwd: activeSpace.default_cwd } : undefined)
                  }
                  ariaLabel="Start terminal"
                  style={{ height: 44 }}
                >
                  start terminal
                </Button>
              )}
            </div>
          </div>
        ) : children}
        {activeChip && activeMachine && activeChip.terminal.reachable && activeChip.terminal.attention === "confirmation"
          && !browserSurfaceOpen && !(filesButton?.open) && (
          <MobileWaitingCard
            terminal={activeChip.terminal}
            deviceId={deviceId}
            canSend={canSendAttention(activeChip.terminal.machine_id)}
            isController={deviceId !== null && controlLeases[activeMachine.id] === deviceId}
            onTakeControl={() => onRequestControl(activeMachine.id)}
          />
        )}
        {filesSurface}
        {needsYouOpen && (
          <MobileNeedsYouPanel
            terminals={terminals}
            deviceId={deviceId}
            spaces={spaces}
            activeSpaceId={activeSpaceId}
            onClose={() => setNeedsYouOpen(false)}
            onOpenTerminal={(terminal) => {
              onSelectMachine(terminal.machine_id);
              onPickTerminal(terminal.id);
            }}
          />
        )}
        {teamHomeVisible && (
          <MobileTeamPanel
            home
            spaces={spaces}
            activeSpaceId={activeSpaceId}
            onClose={dismissTeamHome}
            onNewBot={() => openBotDialog({ kind: "create", isManager: false })}
            onImportTerminal={() => openBotDialog({ kind: "import", defaultSpaceId: activeSpaceId })}
            onOpenBot={(bot) => {
              // A Bot is a terminal: its card, in chat view (a mounted card is told by event).
              requestTerminalViewMode(bot.terminal_id, "chat");
              onSelectMachine(bot.machine_id);
              onPickTerminal(bot.terminal_id);
            }}
          />
        )}
        {browserSurfaceOpen && activeMachine && (
          // Over the terminal workspace, which stays mounted underneath so
          // its terminals keep their connections and size.
          <AgentBrowserMobileSurface
            machineId={activeMachine.id}
            browsers={browsers}
            selectedId={selectedBrowserId}
            deviceId={deviceId}
            terminals={terminals}
            activeTerminalId={activeTerminalId}
            onSelect={onSelectBrowser}
            onClose={onCloseBrowserSurface}
          />
        )}
        </div>
      </div>

      {/* Session switcher sheet (wireframe R05): the desktop sidebar's
          one-line rows at touch height. Holding a row (or right-clicking
          it) opens its actions, the title bar's sheet; a tab's header opens
          the tab's. */}
      {sessionSwitcherOpen && (
        <Sheet
          header={
            <div
              data-testid="mobile-session-header"
              style={{ flexShrink: 0, display: "flex", alignItems: "center", gap: 8, minWidth: 0, padding: "0 8px 4px 20px", fontFamily: fontDisplay }}
            >
              <h2 style={{ margin: 0, fontSize: rem(17), fontWeight: 600, letterSpacing: "-0.02em", color: colors.fg0 }}>sessions</h2>
              <span data-testid="mobile-session-position" style={{ fontSize: rem(11.5), color: colors.fg3 }}>
                {scopedActivePosition}/{chips.length}
              </span>
              <button
                type="button"
                data-testid="mobile-session-order"
                aria-label="Latest output first"
                aria-pressed={sessionOrder === "recent"}
                title={sessionOrder === "recent" ? "Latest output first (on)" : "Latest output first"}
                onClick={toggleSessionOrder}
                className="odk-sessions-icon odk-sessions-touch-order"
              >
                <History size={17} aria-hidden />
              </button>
              <span style={{ flex: 1 }} />
              <button
                type="button"
                data-testid="mobile-host-button"
                aria-label={`Open machines (${activeMachine?.name ?? "no machine"})`}
                disabled={!activeMachine}
                onClick={() => {
                  setSessionSwitcherOpen(false);
                  setHostSheetOpen(true);
                }}
                className="odk-text-btn odk-text-btn--strong"
                style={{ minHeight: 44, minWidth: 0, maxWidth: "62%", gap: 8, padding: "0 8px", fontSize: rem(13), fontWeight: 500 }}
              >
                {activeMachine && !machineOnline(activeMachine) && (
                  <span role="img" aria-label="Offline" style={{ color: colors.fg3 }}>○</span>
                )}
                <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {activeMachine?.name ?? "no machine"}
                </span>
                <span aria-hidden="true" style={{ color: colors.fg3 }}>▾</span>
                {activeMachine && machineOnline(activeMachine) && (
                  <span role="img" aria-label={loadLabel(activeStats)} style={{ display: "inline-flex" }}>
                    <LoadGlyph stats={activeStats} />
                  </span>
                )}
                <span data-testid="mobile-session-header-rtt" style={{ fontSize: rem(11.5), fontWeight: 400, color: colors.fg3 }}>
                  {rttMs === null ? "—" : `${Math.round(rttMs)}ms`}
                </span>
              </button>
            </div>
          }
          footer={
            <div style={{ display: "flex", alignItems: "center", gap: 10, margin: "0 12px", paddingTop: 10, borderTop: `1px solid ${colors.lineSoft}` }}>
              <span style={{ flex: 1, minWidth: 0, paddingLeft: 8, fontFamily: fontProse, fontSize: rem(12), lineHeight: 1.4, color: colors.fg3 }}>
                {sessionOrder === "recent"
                  ? "Hold a row to move or close it. Latest output first."
                  : "Hold a row to move or close it. Tap a tab for its actions."}
              </span>
              <Button
                kind="primary"
                testId="mobile-session-switcher-new-terminal"
                ariaLabel="New terminal"
                disabled={!canCreateTerminal}
                onClick={() => {
                  setSessionSwitcherOpen(false);
                  handleNewTerminalInActiveSpace();
                }}
                style={{ height: 44, flexShrink: 0 }}
              >
                new terminal
              </Button>
            </div>
          }
          testid="mobile-session-switcher"
          scrollRef={sessionSwitcherScrollRef}
          onClose={() => setSessionSwitcherOpen(false)}
        >
          <MobileSessionPanel
            variant="sheet"
            showSpaceStrip={showSpaceStrip}
            sortedSpaces={sortedSpaces}
            activeSpaceId={activeSpaceId}
            activeSpace={activeSpace}
            allSessionGroups={allSessionGroups}
            sessionGroups={sessionGroups}
            chips={chips}
            recentPanes={recentPanes}
            scopedTerminalsById={scopedTerminalsById}
            activeTerminalId={activeTerminalId}
            sessionOrder={sessionOrder}
            sessionFilter={sessionFilter}
            onSelectSpace={onSelectSpace}
            onOpenSpaceModal={onOpenSpaceModal}
            onSetSessionFilter={setSessionFilter}
            onPickTerminal={handlePickSessionRow}
            onOpenChipSheet={setChipSheet}
            onOpenGroupSheet={setGroupSheet}
          />
        </Sheet>
      )}

      {/* A tab's actions: what the old tab tree sheet did, one tab at a time. */}
      {groupSheet && (() => {
        const index = groups.findIndex((group) => group.id === groupSheet.id);
        const close = () => setGroupSheet(null);
        return (
          <Sheet title={groupSheet.label} testid="mobile-group-sheet" onClose={close}>
            <MenuRow
              label="New terminal here"
              testid="mobile-group-new-terminal"
              disabled={!canCreateTerminal || groupSheet.paneCount >= MAX_PANES_PER_TAB}
              onClick={() => {
                close();
                setSessionSwitcherOpen(false);
                onNewTerminal(groupSheet);
              }}
            />
            <MenuRow
              label="New tab"
              testid="mobile-group-new-tab"
              disabled={!isController}
              onClick={() => {
                close();
                onNewGroup();
              }}
            />
            <MenuRow
              label="Rename tab"
              testid="mobile-group-rename"
              // cwd fallback groups have no persisted row to rename or close.
              disabled={!isController || !groupSheet.persistent}
              onClick={() => {
                close();
                setSessionSwitcherOpen(false);
                onRenameGroup(groupSheet);
              }}
            />
            {onMoveGroupToSpace && (
              <MenuRow
                label={(() => {
                  const currentSid = getGroupSpaceId(groupSheet);
                  const currentSpace = currentSid
                    ? sortedSpaces.find((space) => space.id === currentSid)
                    : null;
                  return currentSpace
                    ? `Move to Space (${currentSpace.name})`
                    : "Move to Space";
                })()}
                testid="mobile-group-move-space"
                disabled={!isController || !groupSheet.persistent}
                onClick={() => {
                  const target = groupSheet;
                  close();
                  setMoveGroupSpaceTarget(target);
                }}
              />
            )}
            <MenuRow
              label="Move up"
              testid="mobile-group-up"
              disabled={!isController || index <= 0}
              onClick={() => {
                close();
                onReorderGroups(groupSheet.id, groups[index - 1].id, "before");
              }}
            />
            <MenuRow
              label="Move down"
              testid="mobile-group-down"
              disabled={!isController || index < 0 || index >= groups.length - 1}
              onClick={() => {
                close();
                onReorderGroups(groupSheet.id, groups[index + 1].id, "after");
              }}
            />
            <MenuRow
              label="Close tab"
              danger
              testid="mobile-group-close"
              disabled={!isController || !groupSheet.persistent}
              onClick={() => {
                close();
                setSessionSwitcherOpen(false);
                onDeleteGroup(groupSheet);
              }}
            />
          </Sheet>
        );
      })()}

      {moveGroupSpaceTarget && onMoveGroupToSpace && (() => {
        const currentSid = getGroupSpaceId(moveGroupSpaceTarget);
        const close = () => setMoveGroupSpaceTarget(null);
        return (
          <Sheet
            title={`Move ${moveGroupSpaceTarget.label} to Space`}
            backLabel="Back to tab actions"
            onBack={() => {
              const target = moveGroupSpaceTarget;
              close();
              setGroupSheet(target);
            }}
            testid="mobile-group-space-sheet"
            onClose={close}
          >
            <MenuRow
              label={currentSid === null ? "Default (current)" : "Default"}
              testid="mobile-group-space-none"
              disabled={!isController}
              onClick={() => {
                onMoveGroupToSpace(moveGroupSpaceTarget, null);
                close();
              }}
            />
            {sortedSpaces.map((space) => {
              const isCurrent = currentSid === space.id;
              return (
                <MenuRow
                  key={space.id}
                  label={
                    isCurrent
                      ? `${space.icon ? `${space.icon} ` : ""}${space.name} (current)`
                      : `${space.icon ? `${space.icon} ` : ""}${space.name}`
                  }
                  testid={`mobile-group-space-${space.id}`}
                  disabled={!isController}
                  onClick={() => {
                    onMoveGroupToSpace(moveGroupSpaceTarget, space.id);
                    close();
                  }}
                />
              );
            })}
            {onOpenSpaceModal && (
              <MenuRow
                icon={<Plus size={17} />}
                label="New space..."
                testid="mobile-group-space-create"
                onClick={() => {
                  close();
                  onOpenSpaceModal(null);
                }}
              />
            )}
          </Sheet>
        );
      })()}

      {hubPickerOpen && <Sheet title="Hubs & connections" backLabel="Back to Machines" onBack={() => { setHubPickerOpen(false); setHostSheetOpen(true); }} onClose={() => setHubPickerOpen(false)}><HubPickerPanel /></Sheet>}

      {/* Host sheet */}
      {hostSheetOpen && (
        <Sheet
          title="Machines"
          header={sheetVersions && hubName ? (
            <div style={{ flexShrink: 0, padding: "4px 16px 10px", display: "flex", alignItems: "center", gap: 8 }}>
              <span style={{ flex: "1 0 auto", fontSize: rem(20), fontWeight: 600, letterSpacing: "-0.02em", color: colors.fg0 }}>Machines</span>
              <span data-testid="mobile-host-hub-version" style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontSize: rem(12.5), fontWeight: 500, color: colors.fg2 }}>
                hub {hubName} · {sheetVersions.hub.hub}
              </span>
            </div>
          ) : undefined}
          onClose={() => setHostSheetOpen(false)}
        >
          {(isSecureConnection() || isTauriMobile()) && <MenuRow
            icon={<ChevronRight size={18} />}
            label={isSecureConnection() ? "Hub & connection" : switchingHub ? "Opening setup…" : "Switch Hub"}
            onClick={() => {
              if (isSecureConnection()) { setHostSheetOpen(false); setHubPickerOpen(true); }
              else void switchHub();
            }}
          />}
          {switchHubError && <p role="alert" style={{ color: colors.err, padding: 16 }}>{switchHubError}</p>}
          {/* The machines as one bordered list (wireframe P06): ● name,
              os · terminals, `current` on the one you are on, [x] to remove. */}
          <div style={{ margin: "0 16px 12px", border: `1px solid ${colors.lineSoft}`, borderRadius: 6, overflow: "hidden" }}>
          {machines.map((m, index) => {
            const isActive = m.id === activeMachine?.id;
            const online = machineOnline(m);
            const controlling =
              deviceId !== null && controlLeases[m.id] === deviceId;
            const count = terminals.filter((t) => t.machine_id === m.id).length;
            const node = sheetVersions?.machines[m.id];
            const nodeLabel = online ? nodeVersionLabel(node) : null;
            const chip = online ? nodeUpdateChip(node, sheetVersions?.hub.latest ?? null) : null;
            return (
              <div
                key={m.id}
                style={{
                  display: "grid",
                  gridTemplateColumns: "1fr auto",
                  alignItems: "center",
                  background: isActive ? colors.bg3 : "transparent",
                  borderLeft: `2px solid ${isActive ? colors.accent : "transparent"}`,
                  borderTop: index === 0 ? "none" : `1px solid ${colors.lineSoft}`,
                }}
              >
              <button
                type="button"
                data-testid={`mobile-host-row-${m.id}`}
                aria-current={isActive ? "true" : undefined}
                onClick={() => {
                  onSelectMachine(m.id);
                  setHostSheetOpen(false);
                }}
                style={{
                  display: "grid",
                  gridTemplateColumns: "auto 1fr auto",
                  gap: 10,
                  alignItems: "center",
                  width: "100%",
                  minHeight: 56,
                  textAlign: "left",
                  padding: "10px 12px",
                  background: "transparent",
                  border: "none",
                  cursor: "pointer",
                  color: colors.fg0,
                  fontFamily: fontDisplay,
                }}
              >
                <span
                  role="img"
                  aria-label={online ? (controlling ? "Online, you are in control" : "Online") : "Offline"}
                  style={{ color: online ? colors.ok : colors.fg3 }}
                >
                  {online ? "●" : "○"}
                </span>
                <span style={{ minWidth: 0, display: "flex", flexDirection: "column", gap: 3 }}>
                  <span style={{ fontSize: rem(14), fontWeight: isActive ? 600 : 400, color: online ? colors.fg0 : colors.fg2, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {m.name}
                  </span>
                  <span style={{ fontSize: rem(12), color: online ? colors.fg2 : colors.fg3 }}>
                    {online ? `${m.os} · ${count} ${count === 1 ? "terminal" : "terminals"}` : "offline"}
                    {nodeLabel && node?.version ? ` · ${nodeLabel}` : null}
                  </span>
                  {nodeLabel && !node?.version ? (
                    <span style={{ fontSize: rem(12), color: colors.fg3 }}>{nodeLabel}</span>
                  ) : null}
                  {/* The load the desktop shows beside its switcher, as words:
                      the phone has no hover for the bars' numbers. */}
                  {online && loadReadout(machineStats[m.id]) ? (
                    <span
                      data-testid={`mobile-host-load-${m.id}`}
                      title={diskTooltip(machineStats[m.id])}
                      style={{ display: "flex", alignItems: "center", gap: 6, fontSize: rem(12), color: colors.fg2, fontVariantNumeric: "tabular-nums" }}
                    >
                      <LoadGlyph stats={machineStats[m.id]} />
                      <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                        {loadReadout(machineStats[m.id])}
                      </span>
                    </span>
                  ) : null}
                </span>
                <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  {chip ? (
                    <Chip testId={`mobile-host-update-${m.id}`} title={`${sheetVersions?.hub.latest} is out`} style={{ flexShrink: 0, color: colors.accent }}>
                      {chip}
                    </Chip>
                  ) : null}
                  {/* With a chip there is no room for both on a phone; the
                      accent edge and aria-current still mark this one (P03). */}
                  {isActive && !chip ? <span style={{ flexShrink: 0, whiteSpace: "nowrap", fontSize: rem(11.5), fontWeight: 500, color: colors.accent }}>current</span> : null}
                </span>
              </button>
              <button
                type="button"
                data-testid={`mobile-host-remove-${m.id}`}
                title={`Remove ${m.name}`}
                aria-label={`Remove ${m.name}`}
                className="odk-text-btn"
                onClick={() => {
                  setHostSheetOpen(false);
                  onRemoveHost(m.id);
                }}
                style={{ width: 44, height: 44, fontSize: rem(12) }}
              >
                [x]
              </button>
              </div>
            );
          })}
          </div>
          {anyNodeBehind(sheetVersions) && (
            <div
              data-testid="mobile-node-update-card"
              style={{ margin: "0 16px 12px", padding: "12px 14px", display: "flex", flexDirection: "column", gap: 6, background: colors.bg1, border: `1px solid ${colors.lineSoft}`, borderRadius: 6 }}
            >
              <span style={{ fontSize: rem(13), fontWeight: 600, color: colors.fg0 }}>updates happen on each Mac</span>
              <span style={{ fontFamily: fontProse, fontSize: rem(13), lineHeight: rem(20), color: colors.fg2 }}>
                The phone can't update a Mac. Open Offdesk Dev there, or run the command it shows.
              </span>
              {updateCopy === "failed" ? (
                <code role="alert" style={{ fontFamily: "var(--font-mono)", fontSize: rem(12), color: colors.fg1, overflowWrap: "anywhere" }}>
                  {NODE_UPDATE_COMMAND}
                </code>
              ) : null}
              <Button
                kind="secondary"
                size="sm"
                testId="mobile-copy-node-update"
                onClick={() => {
                  void copyNodeUpdateCommand()
                    .then(() => setUpdateCopy("copied"))
                    .catch(() => setUpdateCopy("failed"));
                }}
                style={{ alignSelf: "flex-start", flexShrink: 0, whiteSpace: "nowrap" }}
              >
                {updateCopy === "copied" ? "copied" : "copy update command"}
              </Button>
            </div>
          )}
          {onOpenAssistant && (
            <MenuRow
              icon={<MessageCircle size={17} />}
              label="助理"
              testid="mobile-menu-assistant"
              onClick={() => {
                setHostSheetOpen(false);
                onOpenAssistant();
              }}
            />
          )}
          <MenuRow
            icon={<Bot size={17} />}
            label="Bots"
            testid="mobile-menu-bot-chat"
            onClick={() => {
              setHostSheetOpen(false);
              setTeamOpen(true);
            }}
          />
          {onOpenTodos && (
            <MenuRow
              icon={<CheckSquare size={17} />}
              label={todosTodayCount > 0 ? `Todos (${todosTodayCount})` : "Todos"}
              testid="mobile-menu-todos"
              onClick={() => {
                setHostSheetOpen(false);
                onOpenTodos();
              }}
            />
          )}
          {onOpenDrafts && (
            <MenuRow
              icon={<FileText size={17} />}
              label={draftsCount > 0 ? `Notes (${draftsCount})` : "Notes"}
              testid="mobile-menu-drafts"
              onClick={() => {
                setHostSheetOpen(false);
                onOpenDrafts();
              }}
            />
          )}
          {filesButton && onToggleFiles && (
            <MenuRow
              icon={<FolderOpen size={17} />}
              label="Browse files"
              testid="mobile-menu-files"
              onClick={() => {
                setHostSheetOpen(false);
                onToggleFiles();
              }}
            />
          )}
          <MenuRow
            icon={<Plus size={17} />}
            label="Add a machine"
            onClick={() => {
              setHostSheetOpen(false);
              onAddMachine();
            }}
          />
          {activeMachine &&
            (viewOnlyLocked ? (
              <MenuRow
                icon={<LockOpen size={17} />}
                label="Unlock view only"
                testid="mobile-control-toggle"
                onClick={() => {
                  setHostSheetOpen(false);
                  onDisengageViewOnly();
                }}
              />
            ) : isController ? (
              <MenuRow
                icon={<Lock size={17} />}
                label="View only"
                testid="mobile-control-toggle"
                onClick={() => {
                  setHostSheetOpen(false);
                  onEngageViewOnly(activeMachine.id);
                }}
              />
            ) : (
              <MenuRow
                icon={<CircuitBoard size={17} />}
                label="Take control"
                testid="mobile-control-toggle"
                onClick={() => {
                  setHostSheetOpen(false);
                  onRequestControl(activeMachine.id);
                }}
              />
            ))}
          <MenuRow
            icon={<RefreshCw size={17} />}
            label="Reconnect"
            onClick={() => window.location.reload()}
          />
          <MenuRow
            label="Appearance"
            testid="mobile-menu-appearance"
            onClick={() => {
              setHostSheetOpen(false);
              setAppearanceOpen(true);
            }}
          />
          <MenuRow
            icon={<SettingsIcon size={17} />}
            label="Settings"
            onClick={() => {
              setHostSheetOpen(false);
              onOpenSettings();
            }}
          />
        </Sheet>
      )}

      {appearanceOpen && <AppearanceSheet onClose={() => setAppearanceOpen(false)} />}

      {/* Chip long-press sheet */}
      {chipSheet && (() => {
        const chipBot = botForTerminal(terminalBots, chipSheet.terminal.id);
        return (
        <Sheet
          title={`${chipSheet.group.label} · ${displayTerminalTitle(chipSheet.terminal)}`}
          onClose={() => setChipSheet(null)}
        >
          {chipBot ? (
            <>
              <MenuRow
                icon={<Bot size={17} />}
                label="编辑 Bot…"
                testid="mobile-chip-edit-bot"
                onClick={() => {
                  setChipSheet(null);
                  openBotDialog({ kind: "edit", bot: chipBot });
                }}
              />
              <MenuRow
                icon={<FileText size={17} />}
                label="档案"
                testid="mobile-chip-bot-dossier"
                onClick={() => {
                  setChipSheet(null);
                  openBotDialog({ kind: "dossier", bot: chipBot });
                }}
              />
              <MenuRow
                icon={<Bot size={17} />}
                label="取消 Bot"
                danger
                testid="mobile-chip-archive-bot"
                onClick={() => {
                  setChipSheet(null);
                  openBotDialog({ kind: "archive", bot: chipBot });
                }}
              />
            </>
          ) : (
            <MenuRow
              icon={<Bot size={17} />}
              label="设为 Bot…"
              testid="mobile-chip-adopt-bot"
              onClick={() => {
                const { terminal, group } = chipSheet;
                setChipSheet(null);
                openBotDialog({
                  kind: "adopt",
                  terminalId: terminal.id,
                  defaultName: displayTerminalTitle(terminal),
                  defaultSpaceId: group.spaceId ?? null,
                });
              }}
            />
          )}
          {onRenameTerminal && (
            <MenuRow
              label="Rename terminal"
              testid="mobile-chip-rename-terminal"
              onClick={() => {
                const { terminal } = chipSheet;
                setChipSheet(null);
                setRenameTarget(terminal);
                setRenameDraft(terminal.custom_title?.trim() || displayTerminalTitle(terminal));
              }}
            />
          )}
          <MenuRow
            icon={<X size={17} />}
            label="Close terminal"
            danger
            disabled={!canCreateTerminal}
            testid="mobile-chip-close-terminal"
            onClick={() => {
              const { terminal } = chipSheet;
              setChipSheet(null);
              onCloseTerminal(terminal);
            }}
          />
          <MenuRow
            icon={<Plus size={17} />}
            label="New terminal here"
            disabled={!canCreateTerminal}
            testid="mobile-chip-new-terminal"
            onClick={() => {
              const { group } = chipSheet;
              setChipSheet(null);
              onNewTerminal(group);
            }}
          />
          {groups
            .filter(
              (group) =>
                group.id !== chipSheet.group.id &&
                group.persistent &&
                group.workspaceGroupId !== null &&
                group.paneCount < MAX_PANES_PER_TAB,
            )
            .map((group) => (
              <MenuRow
                key={group.id}
                label={`Move to ${group.label}`}
                disabled={!isController}
                testid={`mobile-chip-move-${group.id}`}
                onClick={() => {
                  const { terminal } = chipSheet;
                  setChipSheet(null);
                  onMoveTerminal(terminal, group);
                }}
              />
            ))}
        </Sheet>
        );
      })()}

      {renameTarget && (
        <Sheet
          title="Rename terminal"
          testid="mobile-rename-terminal-sheet"
          onClose={() => setRenameTarget(null)}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              onRenameTerminal?.(renameTarget, renameDraft.trim());
              setRenameTarget(null);
            }}
            style={{ padding: "4px 16px 12px", display: "flex", flexDirection: "column", gap: 10 }}
          >
            <input
              type="text"
              autoFocus
              value={renameDraft}
              onChange={(e) => setRenameDraft(e.target.value)}
              placeholder="Leave empty to use auto title"
              style={{
                width: "100%",
                boxSizing: "border-box",
                height: 44,
                padding: "0 12px",
                borderRadius: 6,
                border: `1px solid ${colors.line}`,
                background: colors.bg0,
                color: colors.fg0,
                fontSize: rem(14),
                outline: "none",
              }}
            />
            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
              {renameTarget.custom_title && (
                <Button
                  kind="secondary"
                  onClick={() => {
                    onRenameTerminal?.(renameTarget, "");
                    setRenameTarget(null);
                  }}
                >
                  reset auto
                </Button>
              )}
              <Button kind="primary" type="submit">
                save
              </Button>
            </div>
          </form>
        </Sheet>
      )}
    </div>
  );
}

export const MobileWorkbench = memo(MobileWorkbenchComponent);

interface MobileSessionPanelProps {
  variant: "rail" | "sheet";
  showSpaceStrip: boolean;
  sortedSpaces: SpaceInfo[];
  activeSpaceId: string | null;
  activeSpace: SpaceInfo | null;
  allSessionGroups: ReturnType<typeof buildMobileSessionGroups>;
  sessionGroups: ReturnType<typeof buildMobileSessionGroups>;
  chips: MobileSessionPane[];
  recentPanes: MobileSessionPane[];
  scopedTerminalsById: Map<string, TerminalInfo>;
  activeTerminalId: string | null;
  sessionOrder: SessionOrder;
  sessionFilter: "all" | "waiting" | "working";
  onSelectSpace?: (spaceId: string | null) => void;
  onOpenSpaceModal?: (space?: SpaceInfo | null) => void;
  onSetSessionFilter: (filter: "all" | "waiting" | "working") => void;
  onPickTerminal: (id: string) => void;
  onOpenChipSheet: (pane: MobileSessionPane) => void;
  onOpenGroupSheet: (group: WorkspaceGroup) => void;
}

// Isolated from MobileWorkbench so the 15s relative-age/working ticker only
// re-renders the visible session list (foldable rail or switcher sheet), never
// the active terminal container or title bar.
const MobileSessionPanel = memo(function MobileSessionPanel({
  variant,
  showSpaceStrip,
  sortedSpaces,
  activeSpaceId,
  activeSpace,
  allSessionGroups,
  sessionGroups,
  chips,
  recentPanes,
  scopedTerminalsById,
  activeTerminalId,
  sessionOrder,
  sessionFilter,
  onSelectSpace,
  onOpenSpaceModal,
  onSetSessionFilter,
  onPickTerminal,
  onOpenChipSheet,
  onOpenGroupSheet,
}: MobileSessionPanelProps) {
  const compact = variant === "rail";
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 15_000);
    return () => window.clearInterval(timer);
  }, []);

  // Holding a switcher row opens its actions (iOS fires no contextmenu); the
  // click that ends the hold must not also pick the row.
  const pendingRowRef = useRef<MobileSessionPane | null>(null);
  const suppressRowClickRef = useRef(false);
  const rowLongPress = useLongPress(() => {
    const pane = pendingRowRef.current;
    if (!pane) return;
    suppressRowClickRef.current = true;
    onOpenChipSheet(pane);
  }, variant === "sheet");

  const spaceWaitingCounts = useMemo(() => {
    const counts = new Map<string | null, number>();
    for (const { group, panes } of allSessionGroups) {
      const sid = getGroupSpaceId(group);
      let waiting = 0;
      for (const { terminal } of panes) {
        if (sessionState(terminal, now) === "waiting") waiting += 1;
      }
      if (waiting > 0) {
        counts.set(sid, (counts.get(sid) ?? 0) + waiting);
      }
    }
    return counts;
  }, [allSessionGroups, now]);

  const mobileWaitingTotal = useMemo(
    () => chips.filter(({ terminal }) => sessionState(terminal, now) === "waiting").length,
    [chips, now],
  );
  const mobileWorkingTotal = useMemo(
    () => chips.filter(({ terminal }) => sessionState(terminal, now) === "working").length,
    [chips, now],
  );
  const matchesMobileFilter = useCallback(
    (terminal: TerminalInfo) => {
      if (sessionFilter === "all") return true;
      return sessionState(terminal, now) === sessionFilter;
    },
    [sessionFilter, now],
  );
  const filteredRecentPanes = useMemo(
    () => (sessionFilter === "all" ? recentPanes : recentPanes.filter(({ terminal }) => matchesMobileFilter(terminal))),
    [sessionFilter, matchesMobileFilter, recentPanes],
  );
  const visibleSessionGroups = useMemo(
    () =>
      sessionGroups
        .map(({ group, panes }) => ({
          group,
          panes: sessionFilter === "all" ? panes : panes.filter(({ terminal }) => matchesMobileFilter(terminal)),
        }))
        .filter(({ panes }) => sessionFilter === "all" || panes.length > 0),
    [sessionFilter, matchesMobileFilter, sessionGroups],
  );

  const spaceTestIdPrefix = compact ? "mobile-rail" : "mobile-switcher";
  const rowTestIdPrefix = compact ? "mobile-rail" : "mobile-session";
  const pillHeight = compact ? 24 : 30;
  const pillFontSize = compact ? rem(11) : rem(12);

  const spaceStrip = showSpaceStrip ? (
    <div
      data-testid={`${spaceTestIdPrefix}-space-strip`}
      role="tablist"
      aria-label="Filter by space"
      style={{
        flexShrink: 0,
        display: "flex",
        flexWrap: "wrap",
        alignItems: "center",
        gap: compact ? 4 : 6,
        padding: compact ? "6px 8px 5px" : "2px 0 8px",
        borderBottom: compact ? `1px solid ${colors.lineSoft}` : undefined,
      }}
    >
      <button
        type="button"
        role="tab"
        aria-selected={activeSpaceId === null}
        data-testid={`${spaceTestIdPrefix}-space-all`}
        onClick={() => onSelectSpace?.(null)}
        style={{
          flexShrink: 0,
          height: pillHeight,
          padding: compact ? "0 8px" : "0 10px",
          borderRadius: 999,
          border: `1px solid ${activeSpaceId === null ? colors.accent : colors.lineSoft}`,
          background: activeSpaceId === null ? colorAlpha.accentSoft : colors.bg2,
          color: activeSpaceId === null ? colors.fg0 : colors.fg2,
          fontFamily: fontDisplay,
          fontSize: pillFontSize,
          fontWeight: 500,
          cursor: "pointer",
          display: "inline-flex",
          alignItems: "center",
          gap: 5,
          whiteSpace: "nowrap",
        }}
      >
        <span>Default</span>
        {activeSpaceId !== null && (spaceWaitingCounts.get(null) ?? 0) > 0 && (
          <span
            data-testid={`${spaceTestIdPrefix}-space-all-waiting`}
            style={{
              minWidth: 15,
              height: 15,
              padding: "0 4px",
              borderRadius: 999,
              background: colors.accent,
              color: colors.bg0,
              fontSize: rem(10),
              fontWeight: 700,
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              lineHeight: 1,
            }}
          >
            {spaceWaitingCounts.get(null)}
          </span>
        )}
      </button>
      {sortedSpaces.map((space) => {
        const selected = activeSpaceId === space.id;
        const waitingCount = spaceWaitingCounts.get(space.id) ?? 0;
        const dotColor = space.color || colors.accent;
        return (
          <button
            key={space.id}
            type="button"
            role="tab"
            aria-selected={selected}
            data-testid={`${spaceTestIdPrefix}-space-${space.id}`}
            title={space.default_cwd ? `${space.name} (${space.default_cwd})` : space.name}
            onClick={() => onSelectSpace?.(space.id)}
            onContextMenu={(event) => {
              if (!onOpenSpaceModal) return;
              event.preventDefault();
              onOpenSpaceModal(space);
            }}
            style={{
              flexShrink: 0,
              height: pillHeight,
              padding: compact ? "0 8px" : "0 10px",
              borderRadius: 999,
              border: `1px solid ${selected ? dotColor : colors.lineSoft}`,
              background: selected ? colors.bg3 : colors.bg2,
              color: selected ? colors.fg0 : colors.fg2,
              fontFamily: fontDisplay,
              fontSize: pillFontSize,
              fontWeight: 500,
              cursor: "pointer",
              display: "inline-flex",
              alignItems: "center",
              gap: 5,
              maxWidth: compact ? 120 : 160,
              whiteSpace: "nowrap",
            }}
          >
            <span
              aria-hidden="true"
              style={{
                width: 7,
                height: 7,
                borderRadius: 999,
                background: dotColor,
                flexShrink: 0,
              }}
            />
            {space.icon && <span aria-hidden="true">{space.icon}</span>}
            <span style={{ overflow: "hidden", textOverflow: "ellipsis", minWidth: 0 }}>
              {space.name}
            </span>
            {waitingCount > 0 && (
              <span
                data-testid={`${spaceTestIdPrefix}-space-waiting-${space.id}`}
                aria-label={`${waitingCount} waiting`}
                style={{
                  flexShrink: 0,
                  minWidth: 15,
                  height: 15,
                  padding: "0 4px",
                  borderRadius: 999,
                  background: "rgb(var(--color-err) / 0.18)",
                  color: colors.err,
                  fontSize: rem(10),
                  fontWeight: 700,
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                  lineHeight: 1,
                }}
              >
                {waitingCount}
              </span>
            )}
          </button>
        );
      })}
      {onOpenSpaceModal && (
        <button
          type="button"
          data-testid={`${spaceTestIdPrefix}-space-add`}
          aria-label="Manage or create space"
          title="New space"
          onClick={() => onOpenSpaceModal(null)}
          style={{
            flexShrink: 0,
            width: pillHeight,
            height: pillHeight,
            padding: 0,
            borderRadius: 999,
            border: `1px dashed ${colors.line}`,
            background: "transparent",
            color: colors.fg2,
            cursor: "pointer",
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Plus size={compact ? 12 : 14} aria-hidden />
        </button>
      )}
    </div>
  ) : null;

  const renderSessionRow = (pane: MobileSessionPane, showTab: boolean) => {
    const { terminal } = pane;
    const state = sessionState(terminal, now);
    const opener = terminalOpenerDescription(terminal);
    const current = terminal.id === activeTerminalId;
    return (
      <div
        key={terminal.id}
        data-state={state}
        data-current={current ? "true" : undefined}
        className="odk-sessions-row"
      >
        <button
          type="button"
          data-testid={`${rowTestIdPrefix}-row-${terminal.id}`}
          aria-current={current ? "true" : undefined}
          title={terminal.cwd}
          className="odk-sessions-row-main"
          onPointerDown={(event) => {
            pendingRowRef.current = pane;
            suppressRowClickRef.current = false;
            rowLongPress.onPointerDown(event);
          }}
          onPointerMove={rowLongPress.onPointerMove}
          onPointerUp={rowLongPress.onPointerUp}
          onPointerCancel={rowLongPress.onPointerCancel}
          onContextMenu={(event) => {
            // Android's long-press, and a mouse's right click.
            event.preventDefault();
            onOpenChipSheet(pane);
          }}
          onClick={() => {
            if (suppressRowClickRef.current) {
              suppressRowClickRef.current = false;
              return;
            }
            onPickTerminal(terminal.id);
          }}
        >
          <span className="odk-sessions-title">
            {opener && (
              <span
                role="img"
                aria-label={opener}
                title={opener}
                data-testid={`${rowTestIdPrefix}-opener-${terminal.id}`}
                className="odk-sessions-bot"
              >
                <Bot size={13} strokeWidth={2} aria-hidden style={{ display: "block" }} />
              </span>
            )}
            <span className="odk-sessions-title-text">{displayTerminalTitle(terminal)}</span>
            {showTab && <span className="odk-sessions-tab">{pane.group.label}</span>}
          </span>
          <SessionRowEnd state={state} age={activityAge(terminal.last_activity_ms, now)} />
        </button>
      </div>
    );
  };

  if (compact) {
    return (
      <>
        {spaceStrip}
        {chips.length > 0 && (
          <div
            className="odk-sessions-filters"
            role="tablist"
            aria-label="Filter sidebar terminals"
            style={{ padding: "6px 8px 4px", gap: 4, flexShrink: 0 }}
          >
            {(
              [
                { id: "all", label: "All", count: chips.length },
                { id: "waiting", label: "Wait", count: mobileWaitingTotal },
                { id: "working", label: "Work", count: mobileWorkingTotal },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={sessionFilter === item.id}
                data-alert={item.id === "waiting" && item.count > 0 ? "true" : undefined}
                className="odk-sessions-filter-pill"
                style={{ height: 26, fontSize: rem(11), padding: "0 7px" }}
                onClick={() => onSetSessionFilter(item.id)}
              >
                <span>{item.label}</span>
                {item.count > 0 && item.id !== "all" && (
                  <span className="odk-sessions-filter-count">{item.count}</span>
                )}
              </button>
            ))}
          </div>
        )}
        <div
          className="odk-sessions-touch"
          style={{ flex: 1, minHeight: 0, overflowY: "auto", padding: "4px 4px 8px" }}
        >
          {activeSpace && chips.length === 0 ? (
            <div className="odk-sessions-empty" style={{ padding: "16px 10px" }}>
              <span>No sessions in {activeSpace.name}.</span>
              <Button kind="secondary" size="xs" onClick={() => onSelectSpace?.(null)}>
                switch to Default
              </Button>
            </div>
          ) : sessionOrder === "recent" ? (
            <section aria-label="Latest output first" className="odk-sessions-section">
              {filteredRecentPanes.map((pane) => renderSessionRow(pane, true))}
            </section>
          ) : (
            visibleSessionGroups.map(({ group, panes }) => {
              const waiting = groupWaitingCount(group, scopedTerminalsById);
              return (
                <section key={group.id} aria-label={group.label} className="odk-sessions-section">
                  <button
                    type="button"
                    onClick={() => onOpenGroupSheet(group)}
                    className="odk-sessions-touch-group"
                    style={{
                      minHeight: 30,
                      padding: "2px 6px",
                      opacity: panes.length === 0 ? 0.52 : 1,
                    }}
                  >
                    <span className="odk-sessions-touch-group-label">{group.label}</span>
                    <span className="odk-sessions-group-count">{panes.length}</span>
                    <span className="odk-sessions-group-end">
                      {waiting > 0 && <span className="odk-sessions-group-waiting">{waiting}</span>}
                    </span>
                  </button>
                  {panes.map((pane) => renderSessionRow(pane, false))}
                </section>
              );
            })
          )}
        </div>
      </>
    );
  }

  return (
    <div className="odk-sessions-touch">
      {spaceStrip}
      {chips.length > 0 && (
        <div
          className="odk-sessions-filters"
          role="tablist"
          aria-label="Filter terminals"
          data-testid="mobile-sessions-filter-bar"
          style={{ margin: "2px 0 8px" }}
        >
          {(
            [
              { id: "all", label: "All", count: chips.length },
              { id: "waiting", label: "Waiting", count: mobileWaitingTotal },
              { id: "working", label: "Working", count: mobileWorkingTotal },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={sessionFilter === item.id}
              data-testid={`mobile-sessions-filter-${item.id}`}
              data-alert={item.id === "waiting" && item.count > 0 ? "true" : undefined}
              className="odk-sessions-filter-pill"
              style={{ height: 30, fontSize: rem(12) }}
              onClick={() => onSetSessionFilter(item.id)}
            >
              <span>{item.label}</span>
              {item.count > 0 && item.id !== "all" && (
                <span className="odk-sessions-filter-count">{item.count}</span>
              )}
            </button>
          ))}
        </div>
      )}
      {activeSpace && chips.length === 0 ? (
        <div className="odk-sessions-empty">
          <span>No sessions in {activeSpace.name}.</span>
          <Button kind="secondary" size="xs" onClick={() => onSelectSpace?.(null)}>
            switch to Default
          </Button>
        </div>
      ) : sessionFilter !== "all" &&
      ((sessionOrder === "recent" && filteredRecentPanes.length === 0) ||
        (sessionOrder !== "recent" && visibleSessionGroups.length === 0)) ? (
        <div className="odk-sessions-empty">
          <span>No {sessionFilter} terminals right now.</span>
          <Button kind="secondary" size="xs" onClick={() => onSetSessionFilter("all")}>
            show all
          </Button>
        </div>
      ) : sessionOrder === "recent" ? (
        <section data-testid="mobile-session-recent" aria-label="Latest output first" className="odk-sessions-section">
          {filteredRecentPanes.map((pane) => renderSessionRow(pane, true))}
        </section>
      ) : visibleSessionGroups.map(({ group, panes }) => {
        const waiting = groupWaitingCount(group, scopedTerminalsById);
        return (
          <section key={group.id} aria-label={group.label} className="odk-sessions-section">
            <button
              type="button"
              data-testid={`mobile-session-group-${group.id}`}
              aria-haspopup="dialog"
              title="Tab actions"
              onClick={() => onOpenGroupSheet(group)}
              className="odk-sessions-touch-group"
              style={panes.length === 0 ? { opacity: 0.52 } : undefined}
            >
              <span className="odk-sessions-touch-group-label">{group.label}</span>
              <span className="odk-sessions-group-count">{panes.length}</span>
              <span className="odk-sessions-group-end">
                {waiting > 0 && <span className="odk-sessions-group-waiting">{waiting} waiting</span>}
                <Ellipsis size={15} aria-hidden />
              </span>
            </button>
            {panes.map((pane) => renderSessionRow(pane, false))}
          </section>
        );
      })}
    </div>
  );
});

/* ---------- sheets ---------- */

function Sheet({
  title,
  header,
  backLabel,
  onBack,
  testid,
  onClose,
  scrollRef,
  footer,
  children,
}: {
  title?: string;
  header?: React.ReactNode;
  /** Stays below the scrolling list. */
  footer?: React.ReactNode;
  backLabel?: string;
  onBack?: () => void;
  testid?: string;
  onClose: () => void;
  scrollRef?: React.RefObject<HTMLDivElement | null>;
  children: React.ReactNode;
}) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [onClose]);
  return (
    <div
      data-testid={testid}
      onClick={onClose}
      style={{
        position: "absolute",
        inset: 0,
        zIndex: 30,
        background: "rgb(0 0 0 / 0.6)",
        display: "flex",
        alignItems: "flex-end",
        animation: "offdeskFadeIn 120ms ease-out",
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: "100%",
          background: colors.bg2,
          borderTop: `1px solid ${colors.line}`,
          borderTopLeftRadius: 16,
          borderTopRightRadius: 16,
          fontFamily: fontDisplay,
          maxHeight: "85%",
          display: "flex",
          flexDirection: "column",
          paddingBottom: "max(10px, env(safe-area-inset-bottom))",
          animation: "offdeskSlideUp 200ms cubic-bezier(0.16, 1, 0.3, 1)",
        }}
      >
        <div
          style={{
            display: "flex",
            justifyContent: "center",
            flexShrink: 0,
            padding: "10px 0 6px",
          }}
        >
          <span
            style={{
              width: 40,
              height: 4,
              borderRadius: 2,
              background: colors.line,
            }}
          />
        </div>
        {header ?? (title && (
          <div
            style={{
              flexShrink: 0,
              padding: "4px 16px 10px",
              fontFamily: fontDisplay,
              fontSize: rem(20),
              fontWeight: 600,
              letterSpacing: "-0.02em",
              color: colors.fg0,
              display: "flex",
              alignItems: "center",
              gap: 8,
            }}
          >
            {backLabel && <button type="button" aria-label={backLabel} onClick={onBack} style={{ border: 0, background: "none", color: "inherit", width: 44, height: 44, display: "grid", placeItems: "center", cursor: "pointer", font: "inherit", fontSize: rem(15) }}>←</button>}
            {title}
          </div>
        ))}
        <div ref={scrollRef} style={{ overflow: "auto", minHeight: 0, paddingBottom: 4 }}>{children}</div>
        {footer}
      </div>
    </div>
  );
}

function MenuRow({
  icon: _icon,
  label,
  disabled,
  danger,
  testid,
  onClick,
}: {
  icon?: React.ReactNode;
  label: string;
  disabled?: boolean;
  danger?: boolean;
  testid?: string;
  onClick: () => void;
}) {
  // `› browse files` (wireframe P06): the chevron is drawn by CSS and the
  // label lowercased on screen, so the text stays the action's name.
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      data-testid={testid}
      aria-label={label}
      className="odk-menu-row"
      style={{
        display: "flex",
        alignItems: "center",
        gap: 8,
        width: "calc(100% - 16px)",
        margin: "0 8px",
        minHeight: 48,
        padding: "0 12px",
        borderRadius: 4,
        color: danger ? colors.err : disabled ? colors.fg3 : colors.fg0,
        textAlign: "left",
        background: "none",
        border: "none",
        fontFamily: fontDisplay,
        fontSize: rem(14),
        textTransform: "lowercase",
        cursor: disabled ? "not-allowed" : "pointer",
        opacity: disabled ? 0.5 : 1,
      }}
    >
      {label}
    </button>
  );
}
