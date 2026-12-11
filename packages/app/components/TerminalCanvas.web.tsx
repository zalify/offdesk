import { openSocket } from "@/lib/secureTransport";
import {
  lazy,
  memo,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from "react";
import type { ComponentProps, CSSProperties } from "react";
import type {
  AgentBrowserInfo,
  CreateSpaceRequest,
  DraftInfo,
  SpaceInfo,
  TerminalInfo,
  Bookmark,
  UpdateSpaceRequest,
  WorkspaceGroupInfo,
  WorkspaceLayoutInfo,
  WorkspaceLayoutNode,
} from "@offdesk/shared";
import { AppTitleBar, type TitleTabsProps } from "./AppTitleBar.web";
import { ArtifactStage } from "./ArtifactStage.web";
import { BotDialogHost } from "./BotDialogHost.web";
import {
  applyBotSleepStateChanged,
  closeTeamList,
  refreshBots,
  requestTeamReveal,
  toggleTeamList,
  useTerminalBots,
} from "@/lib/botsStore";
import { AssistantPage } from "./AssistantPage.web";
import { readStoredPage, writeStoredPage, type AppPage } from "@/lib/assistantModel";
import { extractStageArtifact } from "@/lib/artifactStage";
import { draftDisplayTitle } from "@/lib/draftTags";
import {
  EMPTY_ARTIFACT_TABS,
  MAX_ARTIFACT_TABS,
  activateArtifactTab,
  closeArtifactTab,
  openArtifactTab,
  showBasePage,
  updateArtifactTabDraft,
  type ArtifactTabsState,
  type PageId,
} from "@/lib/titleTabs";
import { requestTerminalViewMode } from "@/lib/terminalViewMode";
import { wakeBot, type TerminalBot } from "@/lib/terminalBotsApi";
import { DraftsDrawer } from "./DraftsDrawer.web";
import { LedgerPanel } from "./LedgerPanel.web";
import { TodoDrawer } from "./TodoDrawer.web";
import {
  emitDraftSyncEvent,
  isDraftSyncEvent,
  subscribeDraftSyncEvents,
} from "@/lib/draftEvents";
import { emitTodoSyncEvent, isTodoSyncEvent } from "@/lib/todoEvents";
import { emitBotSyncEvent, isBotSyncEvent } from "@/lib/botEvents";
import type { TodoCounts } from "@offdesk/shared";
import { TeamList } from "./TeamList.web";
import { SpaceModal } from "./SpaceModal.web";
import { TabBar } from "./TabBar.web";
import {
  CommandPalette,
  type PaletteFilter,
  type PaletteRow,
} from "./CommandPalette.web";
import { TerminalWorkspace, type WorkspaceCommandChannel } from "./TerminalWorkspace.web";
import { MobileWorkbench } from "./MobileWorkbench.web";
import { HandoffBanner } from "./HandoffBanner";
import { MachineOnboardingDialog, MobileAppDialog } from "./OnboardingView.web";
import { Terminal as TerminalIcon } from "lucide-react";
import {
  createSpace,
  createTerminal,
  createWorkspaceGroup,
  deleteMachine,
  deleteSpace,
  deleteWorkspaceGroup,
  destroyTerminal,
  checkForegroundProcess,
  assignTerminalWorkspaceGroup,
  eventsWsUrl,
  getBootstrap,
  listBookmarks,
  listWorkspaceGroups,
  putFocus,
  requestControl,
  reorderWorkspaceGroups,
  releaseControl,
  renameTerminal,
  renameWorkspaceGroup,
  saveWorkspaceLayout,
  terminalWsUrl,
  updateSpace,
  updateWorkspaceGroup,
} from "@/lib/api";
import { readActiveSpaceId, writeActiveSpaceId } from "@/lib/spaces";
import {
  estimateInitialTerminalDimensions,
  estimateMobileInitialTerminalDimensions,
} from "@/lib/terminalViewModel";
import {
  applyBootstrapSnapshot,
  applyBrowserEventEnvelope,
  EMPTY_BROWSER_SESSION_STATE,
  shouldResyncForEnvelope,
} from "@/lib/bootstrapState";
import { getPersistentDeviceId } from "@/lib/deviceId";
import { colors } from "@/lib/colors";
import { isTauri, isTauriMobile } from "@/lib/platform";
import { useDisplayMode, useVisualViewport } from "@/lib/hooks";
import { KeyBarSlotProvider, WorkspaceKeyBarSlot } from "@/lib/keyBarSlot";
import { ViewOnlyUnlockContext } from "@/lib/viewOnlyUnlock";
import {
  formatPrefixBinding,
  isEditableShortcutTarget,
  loadPrefixBindings,
  type PrefixActionId,
} from "@/lib/prefixKey";
import { PrefixKeyProvider, usePrefixKey } from "@/lib/prefixKeyContext";
import { CheatSheetOverlay } from "./CheatSheetOverlay.web";
import { UpdateNotification } from "./UpdateNotification";
import { subscribeOpenSettings } from "@/lib/openSettings";
import { useAuth } from "@/lib/auth";
import { showWorkspaceToast } from "@/lib/workspaceToast";
import { WorkspaceStatusLine } from "./WorkspaceStatusLine.web";
import { Button, TextButton } from "./Primitives.web";
import { reclaimNoticeText } from "@/lib/useAgentBrowserReclaimNotice";
import {
  browserLabel,
  browserNeedsPerson,
  browserOverlayModeForFiles,
  type BrowserOverlayMode,
  findNewHandoffs,
  handoffToastText,
  browserOwnerLabel,
  findNewReclaims,
  pickBrowserToOpen,
} from "@/lib/agentBrowserOverlay";
import { isExternalNavigableUrl, openExternalUrl } from "@/lib/openExternalUrl";
import { AgentBrowserOverlay, MINI_BOTTOM, MINI_TOTAL_HEIGHT } from "./AgentBrowserOverlay.web";
import { FileBrowserOverlay } from "./FileBrowserOverlay.web";
import { FileBrowserMobileSurface } from "./FileBrowserMobileSurface.web";
import { OpenDirectoryContext } from "./OpenDirectoryContext";
import { resolveStartPath } from "@/lib/fileBrowser";
import { displayTerminalTitle } from "@/lib/displayTerminalTitle";
import {
  MAX_PANES_PER_TAB,
  buildReorderPersistentGroupIds,
  collectGroupPaneTerminalIds,
  collectPaneTerminalIds,
  createTerminalWorkspace,
  labelFromCwd,
  pickWorkspaceTerminal,
  planNewTerminalPlacement,
  type WorkspaceGroup,
  type WorkspaceSplitIntent,
} from "@/lib/terminalWorkspaceLayout";
import {
  createInitialMainLayout,
  mainLayoutReducer,
} from "@/lib/mainLayoutReducer";
import {
  storePendingControlRelease,
  takePendingControlRelease,
} from "@/lib/unloadControlRelease";
import { TerminalPreviewMuxProvider } from "@/lib/terminalPreviewMuxReact";
import { createTerminalReconnectController } from "@/lib/terminalReconnect";
import { readViewOnlyLock, writeViewOnlyLock } from "@/lib/viewOnlyLock";
import { lazyWithReload } from "@/lib/lazyWithReload";
import { LazyLoadingFallback } from "./LazyLoadingFallback";
import { claimSamePagePops } from "@/lib/samePagePops";
import { BootScreen } from "./BootScreen.web";
import { ConfirmDialog } from "./ConfirmDialog";
import { rem } from "@/lib/rem";
import { readSidebarShown, useSidebarFits, writeSidebarShown } from "@/lib/sessionList";
import {
  deleteLiveMachineStat,
  recordLiveRttSample,
  setLiveMachineStat,
  setLiveMachineStatsSnapshot,
  useLiveMachineStats,
  useLiveMachineStatsPresence,
  useLiveRttMs,
} from "@/lib/liveMetricsStore";
import {
  closedPinIds,
  readPinnedTerminals,
  refreshPinnedTerminals,
  unpinTerminals,
  usePinnedTerminals,
} from "@/lib/pinnedTerminals";
import { SessionsSidebar } from "./SessionsSidebar.web";

const EmptyMachinesView = lazy(() =>
  lazyWithReload(() =>
    import("./EmptyMachinesView.web").then((module) => ({
      default: module.EmptyMachinesView,
    })),
  ),
);
const SettingsPage = lazy(() =>
  lazyWithReload(() =>
    import("./SettingsPage").then((module) => ({ default: module.SettingsPage })),
  ),
);
const RenameGroupDialog = lazy(() =>
  lazyWithReload(() =>
    import("./RenameGroupDialog").then((module) => ({
      default: module.RenameGroupDialog,
    })),
  ),
);

// Prefix actions owned by TerminalCanvas (workspace-owned actions are
// registered by TerminalWorkspace).
const CANVAS_PREFIX_ACTIONS: PrefixActionId[] = [
  "newTerminal",
  "cheatSheet",
  "sessionSwitcher",
  "switchHost",
  "commandPalette",
  "copyMode",
];

interface CreateTerminalOptions {
  selectWorkpath?: boolean;
  workspaceGroupId?: string | null;
}

interface DestroyTerminalOptions {
  keepWorkspaceOpen?: boolean;
  afterAccepted?: () => void;
}

type DestroyTerminalRequestResult = "accepted" | "pending";

const NO_AGENT_BROWSERS: AgentBrowserInfo[] = [];
const EMPTY_PALETTE_ROWS: PaletteRow[] = [];
const LAST_FOCUS_PUT_KEY = "offdesk:last-focus-put";
const SAME_SESSION_FOCUS_WINDOW_MS = 2 * 60_000;

function recordLastFocusPut(terminalId: string): void {
  try {
    window.sessionStorage.setItem(
      LAST_FOCUS_PUT_KEY,
      JSON.stringify({ terminalId, atMs: Date.now() }),
    );
  } catch {
    /* ignore unavailable browser storage */
  }
}

function wasRecentlyFocusedByThisSession(terminalId: string): boolean {
  try {
    const raw = window.sessionStorage.getItem(LAST_FOCUS_PUT_KEY);
    if (!raw) return false;
    const record = JSON.parse(raw) as { terminalId?: unknown; atMs?: unknown };
    return (
      record.terminalId === terminalId &&
      typeof record.atMs === "number" &&
      Date.now() - record.atMs >= 0 &&
      Date.now() - record.atMs < SAME_SESSION_FOCUS_WINDOW_MS
    );
  } catch {
    return false;
  }
}

// This screen's history entries (#/t/<id>, or its bare path when unzoomed)
// all sit on Expo Router's one entry for the page, so they carry its state
// (the id it finds the entry by) rather than wiping it.
function pushScreenHistory(url: string): void {
  window.history.pushState(window.history.state, "", url);
}

function replaceScreenHistory(url: string): void {
  window.history.replaceState(window.history.state, "", url);
}

function upsertTerminalInfo(
  terminals: TerminalInfo[],
  terminal: TerminalInfo,
): TerminalInfo[] {
  const index = terminals.findIndex((item) => item.id === terminal.id);
  if (index === -1) return [...terminals, terminal];
  const next = terminals.slice();
  next[index] = terminal;
  return next;
}

function replaceMachineWorkspaceGroups(
  groups: WorkspaceGroupInfo[],
  machineId: string,
  nextGroups: WorkspaceGroupInfo[],
): WorkspaceGroupInfo[] {
  const otherGroups = groups.filter((group) => group.machine_id !== machineId);
  return [...otherGroups, ...nextGroups].sort(
    (a, b) =>
      a.machine_id.localeCompare(b.machine_id) ||
      a.sort_order - b.sort_order ||
      a.name.localeCompare(b.name),
  );
}

function upsertWorkspaceLayoutInfo(
  layouts: WorkspaceLayoutInfo[],
  layout: WorkspaceLayoutInfo,
): WorkspaceLayoutInfo[] {
  const index = layouts.findIndex(
    (item) =>
      item.machine_id === layout.machine_id && item.group_key === layout.group_key,
  );
  const next =
    index === -1
      ? [...layouts, layout]
      : layouts.map((item) =>
          item.machine_id === layout.machine_id &&
          item.group_key === layout.group_key
            ? layout
            : item,
        );
  return next.sort(
    (a, b) =>
      a.machine_id.localeCompare(b.machine_id) ||
      a.group_key.localeCompare(b.group_key),
  );
}

export function TerminalCanvas({ embedded = false }: { embedded?: boolean } = {}) {
  return (
    <PrefixKeyProvider>
      <TerminalCanvasInner embedded={embedded} />
    </PrefixKeyProvider>
  );
}

/** Renders nothing: once the Bots have loaded, a device with no saved page opens 助理 when the Space has any. */
function AssistantFirstLaunch({
  enabled,
  activeSpaceId,
  onOpenAssistant,
}: {
  enabled: boolean;
  activeSpaceId: string | null;
  onOpenAssistant: () => void;
}) {
  const { bots, loaded } = useTerminalBots();
  const has = bots.some((b) => !b.archived_at && (b.space_id ?? null) === activeSpaceId);
  const decided = useRef(false);
  useEffect(() => {
    // Once: a Bot created later, while the owner works in the workbench, must not pull them away.
    if (!enabled || !loaded || decided.current) return;
    decided.current = true;
    if (has) onOpenAssistant();
  }, [enabled, loaded, has, onOpenAssistant]);
  return null;
}

function TerminalCanvasInner({ embedded = false }: { embedded?: boolean }) {
  const [browserState, setBrowserState] = useState(EMPTY_BROWSER_SESSION_STATE);
  const [layout, dispatchLayout] = useReducer(
    mainLayoutReducer,
    undefined,
    createInitialMainLayout,
  );
  const { isCompact, isTouch } = useDisplayMode();
  // The desktop sessions sidebar, pinned at the window's left edge in place of
  // the tab bar when the window fits; shown or hidden per device.
  const sidebarFits = useSidebarFits() && !isTouch;
  const [sidebarShown, setSidebarShown] = useState(readSidebarShown);
  const toggleSidebar = useCallback(() => {
    setSidebarShown((shown) => {
      writeSidebarShown(!shown);
      return !shown;
    });
  }, []);
  const sessionsSidebar = useMemo(
    () => (sidebarFits ? { shown: sidebarShown, onToggle: toggleSidebar } : undefined),
    [sidebarFits, sidebarShown, toggleSidebar],
  );
  // 助理 is its own page beside the workbench: the workbench stays mounted (and keeps its size)
  // underneath. A device remembers its last page; one that never chose opens 助理 when the active
  // Space has a dispatcher or Bots (decided once, see AssistantFirstLaunch).
  const [storedPage, setStoredPage] = useState<AppPage | null>(readStoredPage);
  const [autoPage, setAutoPage] = useState<AppPage | null>(null);
  // On the phone 助理 is the home: list, thread, back. It covers the whole workbench (title bar too).
  const basePage: AppPage = storedPage ?? autoPage ?? "workbench";
  // An Artifact's own tab is a third kind of page on top of the base page. The stored page keeps
  // what it was while one shows, so closing the tab goes back to the page it was opened from.
  const [artifactTabs, setArtifactTabs] = useState<ArtifactTabsState>(EMPTY_ARTIFACT_TABS);
  // The Artifact docked as a right rail beside the workbench (「并排」), if any.
  const [dock, setDock] = useState<{ id: string; open: boolean } | null>(null);
  const dockRef = useRef(dock);
  dockRef.current = dock;
  const page: PageId =
    !isCompact && artifactTabs.activeId ? { artifact: artifactTabs.activeId } : basePage;
  const selectPage = useCallback((next: AppPage) => {
    setArtifactTabs(showBasePage);
    setStoredPage(next);
    writeStoredPage(next);
  }, []);
  const viewport = useVisualViewport();
  const viewportHeight = viewport?.height ?? null;
  const rootHeight: string =
    viewport !== null ? `${viewport.height * viewport.scale}px` : "100dvh";
  const { logout } = useAuth();

  const [deviceId, setDeviceId] = useState<string | null>(null);
  const [bootstrapReady, setBootstrapReady] = useState(false);
  // Whether the Hub has answered the first bootstrap at all. Until then the
  // empty machine list means "not loaded", not "no machines", so the screen
  // keeps the loading view rather than flashing the empty-Hub screen.
  const [firstBootstrapSettled, setFirstBootstrapSettled] = useState(false);
  // On the phone the loading screen stays over the terminal area (the title
  // bar and its menus already usable) until the first terminal has drawn,
  // then lifts off it: "shown" -> "leaving" -> "gone", once per mount.
  const [bootCover, setBootCover] = useState<"shown" | "leaving" | "gone">("shown");
  const liftBootCover = useCallback(() => {
    setBootCover((state) => (state === "shown" ? "leaving" : state));
  }, []);
  const [eventsReconnecting, setEventsReconnecting] = useState(false);
  const [viewOnlyLocked, setViewOnlyLocked] = useState(() =>
    typeof window === "undefined"
      ? false
      : readViewOnlyLock(window.localStorage),
  );
  const [showHandoffBanner, setShowHandoffBanner] = useState(false);
  const [reconnectGeneration, setReconnectGeneration] = useState(0);
  const [activeMachineId, setActiveMachineId] = useState<string | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [addMachineOpen, setAddMachineOpen] = useState(false);
  const [phoneOpen, setPhoneOpen] = useState(false);

  useEffect(() => {
    if (!isTauri() || isTauriMobile()) return;
    const openSettings = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key === "," && !event.altKey && !event.shiftKey) {
        event.preventDefault();
        event.stopPropagation();
        setShowSettings(true);
      }
    };
    window.addEventListener("keydown", openSettings, true);
    return () => window.removeEventListener("keydown", openSettings, true);
  }, []);

  // The update card, the status line and the phone panel ask for Settings
  // at a section (lib/openSettings.ts).
  useEffect(() => subscribeOpenSettings(() => {
    setPhoneOpen(false);
    setShowSettings(true);
  }), []);

  // The menu bar item on the hub machine opens the window and says what it
  // wants shown; see packages/desktop/src-tauri/src/tray.rs.
  useEffect(() => {
    if (!isTauri() || isTauriMobile()) return;
    let disposed = false;
    const unlisteners: Array<() => void> = [];
    void import("@tauri-apps/api/event").then(({ listen }) => {
      if (disposed) return;
      void listen("offdesk://show-phone-code", () => setPhoneOpen(true)).then((un) => unlisteners.push(un));
      void listen("offdesk://add-machine", () => setAddMachineOpen(true)).then((un) => unlisteners.push(un));
      void listen("offdesk://settings", () => setShowSettings(true)).then((un) => unlisteners.push(un));
    });
    return () => {
      disposed = true;
      unlisteners.forEach((un) => un());
    };
  }, []);
  // A one-time nudge on the desk: the phone is the point of the product,
  // and nothing on this screen said where it was.
  const PHONE_HINT_KEY = "offdesk:phone-hint-dismissed";
  const [phoneHintDismissed, setPhoneHintDismissed] = useState(() => {
    try {
      return window.localStorage.getItem(PHONE_HINT_KEY) === "1";
    } catch {
      return true;
    }
  });
  const dismissPhoneHint = useCallback(() => {
    setPhoneHintDismissed(true);
    try {
      window.localStorage.setItem(PHONE_HINT_KEY, "1");
    } catch {
      /* no storage, no memory of it */
    }
  }, []);
  const [bookmarks, setBookmarks] = useState<Bookmark[]>([]);
  const lastSeqRef = useRef(0);
  const keepWorkspaceOpenDestroyedTerminalIdsRef = useRef(new Set<string>());
  const [workspaceAnchorTerminal, setWorkspaceAnchorTerminal] =
    useState<TerminalInfo | null>(null);
  const handoffLandingHandledRef = useRef(false);
  const lastSentFocusTerminalIdRef = useRef<string | null>(null);

  const [closeConfirmation, setCloseConfirmation] = useState<
    | {
        terminal: TerminalInfo;
        processName: string;
        options?: DestroyTerminalOptions;
      }
    | null
  >(null);
  const [groupDeleteConfirmation, setGroupDeleteConfirmation] =
    useState<WorkspaceGroup | null>(null);
  const [groupRenameTarget, setGroupRenameTarget] =
    useState<WorkspaceGroup | null>(null);
  const [hostRemoveTarget, setHostRemoveTarget] = useState<{
    machineId: string;
    name: string;
    online: boolean;
  } | null>(null);

  const machines = browserState.machines;
  const terminals = browserState.terminals;
  const spaces = browserState.spaces;
  const workspaceGroups = browserState.workspaceGroups;
  const workspaceLayouts = browserState.workspaceLayouts;
  const machineStatsPresence = useLiveMachineStatsPresence();
  const controlLeases = browserState.controlLeases;
  const [activeSpaceId, setActiveSpaceIdState] = useState<string | null>(readActiveSpaceId);
  const [spaceModalState, setSpaceModalState] = useState<{
    open: boolean;
    space: SpaceInfo | null;
  }>({ open: false, space: null });
  const setActiveSpaceId = useCallback((spaceId: string | null) => {
    setActiveSpaceIdState(spaceId);
    writeActiveSpaceId(spaceId);
  }, []);
  const activeSpace = useMemo(
    () => (activeSpaceId ? spaces.find((s) => s.id === activeSpaceId) ?? null : null),
    [activeSpaceId, spaces],
  );
  useEffect(() => {
    if (!activeSpaceId) return;
    if (browserState.lastSeq === 0 && spaces.length === 0) return;
    if (!spaces.some((s) => s.id === activeSpaceId)) {
      setActiveSpaceId(null);
    }
  }, [activeSpaceId, spaces, browserState.lastSeq, setActiveSpaceId]);
  const workspaceLayoutsRef = useRef(workspaceLayouts);
  useEffect(() => {
    workspaceLayoutsRef.current = workspaceLayouts;
  }, [workspaceLayouts]);

  const lastControlledMachinesRef = useRef<Set<string>>(new Set());
  const isMachineController = useCallback(
    (machineId: string) => {
      if (deviceId === null) return false;
      const controller = controlLeases[machineId];
      if (controller === deviceId) {
        lastControlledMachinesRef.current.add(machineId);
        return true;
      }
      if (controller && controller !== deviceId) {
        lastControlledMachinesRef.current.delete(machineId);
        return false;
      }
      if (eventsReconnecting && lastControlledMachinesRef.current.has(machineId)) {
        return true;
      }
      lastControlledMachinesRef.current.delete(machineId);
      return false;
    },
    [controlLeases, deviceId, eventsReconnecting],
  );
  const canTypeOnMachine = useCallback(
    (machineId: string) =>
      isMachineController(machineId) || !viewOnlyLocked,
    [isMachineController, viewOnlyLocked],
  );
  const updateViewOnlyLock = useCallback((locked: boolean) => {
    setViewOnlyLocked(locked);
    writeViewOnlyLock(window.localStorage, locked);
  }, []);
  const hideHandoffBanner = useCallback(() => {
    setShowHandoffBanner(false);
  }, []);
  const isActiveController = activeMachineId
    ? isMachineController(activeMachineId)
    : false;

  const machineOnlineRef = useRef<Record<string, boolean>>({});
  const machineOnline = useMemo(() => {
    const next: Record<string, boolean> = {};
    for (const machine of machines) {
      next[machine.id] =
        Boolean(machineStatsPresence[machine.id]) ||
        terminals.some(
          (terminal) => terminal.machine_id === machine.id && terminal.reachable,
        );
    }
    const prev = machineOnlineRef.current;
    const prevKeys = Object.keys(prev);
    const nextKeys = Object.keys(next);
    if (
      prevKeys.length === nextKeys.length &&
      nextKeys.every((key) => prev[key] === next[key])
    ) {
      return prev;
    }
    machineOnlineRef.current = next;
    return next;
  }, [machines, machineStatsPresence, terminals]);
  const handleRemoveHost = useCallback(
    (machineId: string) => {
      const machine = machines.find((item) => item.id === machineId);
      setHostRemoveTarget({
        machineId,
        name: machine?.name ?? machineId,
        online: Boolean(machineOnline[machineId]),
      });
    },
    [machineOnline, machines],
  );
  const confirmRemoveHost = useCallback(() => {
    const target = hostRemoveTarget;
    setHostRemoveTarget(null);
    if (!target) return;
    void (async () => {
      try {
        await deleteMachine(target.machineId);
      } catch (error) {
        console.error("Failed to remove host", error);
        showWorkspaceToast(
          error instanceof Error ? error.message : "Failed to remove host",
        );
      }
    })();
  }, [hostRemoveTarget]);

  // ---- device id, bootstrap, events WS ----

  useEffect(() => {
    let cancelled = false;
    void getPersistentDeviceId().then((id) => {
      if (!cancelled) setDeviceId(id);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    lastSeqRef.current = browserState.lastSeq;
  }, [browserState.lastSeq]);

  useEffect(() => {
    if (machines.length === 0) {
      if (activeMachineId !== null) setActiveMachineId(null);
      return;
    }
    const stillExists =
      activeMachineId && machines.some((m) => m.id === activeMachineId);
    if (!stillExists) setActiveMachineId(machines[0].id);
  }, [machines, activeMachineId]);

  // Load bookmarks per machine, with a synthetic ~ fallback so the rail is
  // never empty when the server returns no workpaths. Matches the prior
  // behaviour in WorkpathPanel.
  useEffect(() => {
    if (machines.length === 0) {
      setBookmarks([]);
      return;
    }
    let cancelled = false;
    void Promise.all(
      machines.map((m) => {
        const fallback: Bookmark[] = [
          {
            id: "local-home",
            machine_id: m.id,
            path: m.home_dir || "/",
            label: "~",
            sort_order: 0,
          },
        ];
        return listBookmarks(m.id)
          .then((bms) => (bms.length > 0 ? bms : fallback))
          .catch(() => fallback);
      }),
    ).then((all) => {
      if (!cancelled) setBookmarks(all.flat());
    });
    return () => {
      cancelled = true;
    };
  }, [machines]);

  // URL hash <-> zoom-state sync.
  useEffect(() => {
    const hash = window.location.hash;
    if (hash.startsWith("#/t/")) {
      const id = hash.slice(4);
      if (id) dispatchLayout({ type: "ZOOM_TERMINAL", terminalId: id });
    }
  }, []);
  // Back/forward between this screen's own #/t/<id> entries (Android's back
  // button included) is ours alone: left to Expo Router, it remounts this
  // whole screen (a spinner, the empty-Hub screen while machines reload,
  // every terminal reattaching). See samePagePops.
  useEffect(
    () =>
      claimSamePagePops(() => {
        const hash = window.location.hash;
        if (hash.startsWith("#/t/")) {
          dispatchLayout({ type: "ZOOM_TERMINAL", terminalId: hash.slice(4) });
        } else {
          dispatchLayout({ type: "UNZOOM" });
        }
      }),
    [],
  );

  useEffect(() => {
    if (!deviceId) return;

    let cancelled = false;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    setBootstrapReady(false);

    // Only pins that predate the request can be judged by its answer.
    const pinsBeforeRequest = readPinnedTerminals();
    getBootstrap(deviceId)
      .then((snapshot) => {
        if (cancelled) return;
        lastSeqRef.current = snapshot.snapshot_seq;
        const applied = applyBootstrapSnapshot(snapshot);
        unpinTerminals(closedPinIds(pinsBeforeRequest, applied.terminals));
        setLiveMachineStatsSnapshot(applied.machineStats);
        setBrowserState(applied);
        setBootstrapReady(true);
        setFirstBootstrapSettled(true);
      })
      .catch(() => {
        if (cancelled) return;
        // Unreachable: show the empty-Hub screen, which carries the ways to
        // recover (Hub setup on a desktop, connection settings).
        setFirstBootstrapSettled(true);
        retryTimer = setTimeout(() => {
          setReconnectGeneration((value) => value + 1);
        }, 1000);
      });

    return () => {
      cancelled = true;
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, [deviceId, reconnectGeneration]);

  // Re-request control after a same-tab reload clears pending releases.
  useEffect(() => {
    if (!deviceId) return;
    const pending = takePendingControlRelease(window.sessionStorage);
    if (viewOnlyLocked) return;
    if (pending.length === 0) return;
    let cancelled = false;
    void Promise.allSettled(
      pending.map((machineId) => requestControl(machineId, deviceId)),
    ).finally(() => {
      if (!cancelled) setReconnectGeneration((value) => value + 1);
    });
    return () => {
      cancelled = true;
    };
  }, [deviceId, viewOnlyLocked]);

  useEffect(() => {
    if (!deviceId) return;
    // Just remember which machines the user was controlling so the next boot
    // can re-assert via `requestControl` as a belt-and-suspenders. Do NOT
    // send `releaseControlKeepalive` here: the hub already auto-releases on
    // WS disconnect (after a 10s grace period — see
    // `DEVICE_DISCONNECT_GRACE_PERIOD` in crates/hub/src/ws.rs) and restores
    // the lease when the same device reconnects. A beacon-fired release
    // races the reconnect and can wipe `released_leases` before restore
    // runs, leaving the user stuck in "viewing" after a reload.
    const stashControlled = () => {
      const ids = Object.entries(controlLeases)
        .filter(([, cid]) => cid === deviceId)
        .map(([machineId]) => machineId);
      storePendingControlRelease(window.sessionStorage, ids);
    };
    const onPageHide = (event: PageTransitionEvent) => {
      if (event.persisted) return;
      stashControlled();
    };
    window.addEventListener("beforeunload", stashControlled);
    window.addEventListener("pagehide", onPageHide);
    return () => {
      window.removeEventListener("beforeunload", stashControlled);
      window.removeEventListener("pagehide", onPageHide);
    };
  }, [controlLeases, deviceId]);

  const zoomedTerminalIdRef = useRef<string | null>(layout.zoomedTerminalId);
  useEffect(() => {
    zoomedTerminalIdRef.current = layout.zoomedTerminalId;
  }, [layout.zoomedTerminalId]);

  useEffect(() => {
    if (!bootstrapReady || !deviceId) return;
    const ws = openSocket(eventsWsUrl(deviceId, lastSeqRef.current));
    let disposed = false;
    // Track receipt synchronously: React may defer or replay state updaters.
    let receivedSeq = lastSeqRef.current;
    let resyncRequested = false;
    let pingTimer: ReturnType<typeof window.setInterval> | null = null;

    const clearPingTimer = () => {
      if (pingTimer !== null) {
        window.clearInterval(pingTimer);
        pingTimer = null;
      }
    };

    const sendPing = () => {
      if (ws.readyState !== WebSocket.OPEN) return;
      ws.send(JSON.stringify({ type: "ping", t: Math.round(performance.now()) }));
    };

    const reconnect = () => {
      if (disposed) return;
      setBootstrapReady(false);
      setReconnectGeneration((value) => value + 1);
    };

    const reconnectController = createTerminalReconnectController<
      ReturnType<typeof setTimeout>
    >({
      delayMs: 1000,
      resumeDelayMs: 0,
      openReadyState: WebSocket.OPEN,
      onReconnect: reconnect,
      schedule: (callback, delayMs) => window.setTimeout(callback, delayMs),
      cancel: (timerId) => window.clearTimeout(timerId),
    });

    ws.onmessage = (event) => {
      try {
        const envelope = JSON.parse(event.data);
        if (envelope?.type === "pong" && typeof envelope.t === "number") {
          const sample = performance.now() - envelope.t;
          if (Number.isFinite(sample) && sample >= 0) {
            recordLiveRttSample(sample);
          }
          return;
        }
        if (disposed || resyncRequested) return;
        if (!Number.isSafeInteger(envelope.seq) || !envelope.event) return;
        if (shouldResyncForEnvelope({ lastSeq: receivedSeq }, envelope)) {
          // A missed event can contain an attention update. Do not wait for
          // another message or a user reload to recover the snapshot.
          resyncRequested = true;
          ws.close();
          reconnect();
          return;
        }
        if (envelope.seq <= receivedSeq) return;
        receivedSeq = envelope.seq;
        lastSeqRef.current = envelope.seq;
        if (envelope.event.type === "machine_stats") {
          setLiveMachineStat(envelope.event.machine_id, envelope.event.stats);
          return;
        }
        if (
          envelope.event.type === "machine_offline" ||
          envelope.event.type === "machine_removed"
        ) {
          deleteLiveMachineStat(envelope.event.machine_id);
        }
        if (isDraftSyncEvent(envelope.event)) {
          emitDraftSyncEvent(envelope.event);
        }
        if (isTodoSyncEvent(envelope.event)) {
          emitTodoSyncEvent(envelope.event);
        }
        if (isBotSyncEvent(envelope.event)) {
          emitBotSyncEvent(envelope.event);
        }
        if (envelope.event.type === "bot_sleep_state_changed") {
          applyBotSleepStateChanged(envelope.event);
        }
        setBrowserState((prev) =>
          applyBrowserEventEnvelope(prev, envelope, { skipGapCheck: true }),
        );
        if (envelope.event?.type === "terminal_destroyed") {
          unpinTerminals([envelope.event.terminal_id]);
          const keepWorkspaceOpen =
            keepWorkspaceOpenDestroyedTerminalIdsRef.current.delete(
              envelope.event.terminal_id,
            );
          if (!keepWorkspaceOpen) {
            dispatchLayout({
              type: "TERMINAL_DESTROYED",
              terminalId: envelope.event.terminal_id,
            });
            // Closed without asking to keep its workspace (e.g. from another
            // device): stop anchoring on it so the next terminal takes over.
            const destroyedId = envelope.event.terminal_id;
            setWorkspaceAnchorTerminal((anchor) =>
              anchor?.id === destroyedId ? null : anchor,
            );
          }
          if (zoomedTerminalIdRef.current === envelope.event.terminal_id) {
            replaceScreenHistory(window.location.pathname);
          }
        }
      } catch {
        /* ignore malformed events */
      }
    };

    ws.onopen = () => {
      reconnectController.handleSocketOpen();
      setEventsReconnecting(false);
      clearPingTimer();
      sendPing();
      pingTimer = window.setInterval(sendPing, 5000);
    };

    ws.onclose = () => {
      if (disposed) return;
      clearPingTimer();
      setEventsReconnecting(true);
      reconnectController.scheduleReconnect();
    };

    const onVisibility = () => {
      reconnectController.handleVisibilityChange(
        document.visibilityState,
        ws.readyState,
      );
      setEventsReconnecting(reconnectController.hasPendingReconnect());
    };
    const onPageShow = () => {
      reconnectController.handleVisibilityChange("visible", ws.readyState);
      setEventsReconnecting(reconnectController.hasPendingReconnect());
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pageshow", onPageShow);

    return () => {
      disposed = true;
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pageshow", onPageShow);
      clearPingTimer();
      reconnectController.cancelReconnect();
      ws.onclose = null;
      ws.close();
    };
  }, [bootstrapReady, deviceId]);

  // ---- handlers ----

  const activeMachine = activeMachineId
    ? machines.find((m) => m.id === activeMachineId) ?? null
    : machines[0] ?? null;

  const scopeBookmark =
    layout.selectedWorkpathId === "all" || !activeMachine
      ? null
      : bookmarks.find(
          (b) =>
            b.id === layout.selectedWorkpathId &&
            b.machine_id === activeMachine.id,
        ) ?? null;

  useEffect(() => {
    if (layout.selectedWorkpathId === "all" || !activeMachine) return;
    const selectedExistsOnActiveMachine = bookmarks.some(
      (bookmark) =>
        bookmark.id === layout.selectedWorkpathId &&
        bookmark.machine_id === activeMachine.id,
    );
    if (!selectedExistsOnActiveMachine) {
      dispatchLayout({ type: "SELECT_WORKPATH", workpathId: "all" });
    }
  }, [activeMachine, bookmarks, layout.selectedWorkpathId]);

  const scopedTerminals = useMemo<TerminalInfo[]>(() => {
    if (!activeMachine) return [];
    return terminals.filter((t) => t.machine_id === activeMachine.id);
  }, [terminals, activeMachine]);

  // Agent browsers of the active machine. They are machine-global, not part of
  // the terminal tabs: desktop shows them in the top-bar overlay, the phone in
  // a full-screen surface opened from the title bar.
  const scopedAgentBrowsers = useMemo<AgentBrowserInfo[]>(() => {
    if (!activeMachine) return NO_AGENT_BROWSERS;
    const own = browserState.agentBrowsers.filter(
      (browser) => browser.machine_id === activeMachine.id,
    );
    return own.length > 0 ? own : NO_AGENT_BROWSERS;
  }, [browserState.agentBrowsers, activeMachine]);

  const activeMachineWorkspaceGroups = useMemo<WorkspaceGroupInfo[]>(() => {
    if (!activeMachine) return [];
    return workspaceGroups.filter((group) => group.machine_id === activeMachine.id);
  }, [workspaceGroups, activeMachine]);

  const activeMachineWorkspaceLayouts = useMemo<WorkspaceLayoutInfo[]>(() => {
    if (!activeMachine) return [];
    return workspaceLayouts.filter(
      (layout) => layout.machine_id === activeMachine.id,
    );
  }, [workspaceLayouts, activeMachine]);

  // ---- desktop TabBar / command palette state (Phase 2) ----
  // Same grouping the workspace computes (persistent groups + cwd fallback),
  // derived here so the TabBar can render above the workspace.
  const scopedTerminalsById = useMemo(
    () => new Map(scopedTerminals.map((t) => [t.id, t])),
    [scopedTerminals],
  );
  const tabGroups = useMemo(
    () =>
      createTerminalWorkspace(
        scopedTerminals,
        null,
        activeMachineWorkspaceGroups,
        activeMachineWorkspaceLayouts,
      ).groups,
    [
      scopedTerminals,
      activeMachineWorkspaceGroups,
      activeMachineWorkspaceLayouts,
    ],
  );
  const [activeGroupId, setActiveGroupId] = useState<string | null>(null);
  const workspaceCommandsRef = useRef<WorkspaceCommandChannel>({});
  // Showing or hiding the sidebar resizes the panes without a window resize.
  const sidebarInLayout = Boolean(sessionsSidebar?.shown);
  const sidebarInLayoutRef = useRef(sidebarInLayout);
  useEffect(() => {
    if (sidebarInLayoutRef.current === sidebarInLayout) return;
    sidebarInLayoutRef.current = sidebarInLayout;
    workspaceCommandsRef.current.fitVisiblePanes?.();
  }, [sidebarInLayout]);
  // The docked ledger column resizes the panes too: re-fit through the same path.
  const ledgerDockShownRef = useRef(false);
  const handleLedgerDockedChange = useCallback((shown: boolean) => {
    if (ledgerDockShownRef.current === shown) return;
    ledgerDockShownRef.current = shown;
    workspaceCommandsRef.current.fitVisiblePanes?.();
  }, []);
  const activeSpaceIdRef = useRef(activeSpaceId);
  useEffect(() => {
    if (activeSpaceIdRef.current === activeSpaceId) return;
    activeSpaceIdRef.current = activeSpaceId;
    if (!isCompact) {
      workspaceCommandsRef.current.fitVisiblePanes?.();
    }
  }, [activeSpaceId, isCompact]);
  const [paletteState, setPaletteState] = useState<{
    open: boolean;
    filter: PaletteFilter;
  }>({ open: false, filter: "all" });
  const openPalette = useCallback(
    (filter: PaletteFilter = "all") => setPaletteState({ open: true, filter }),
    [],
  );

  const expandedTerminal = layout.zoomedTerminalId
    ? terminals.find((t) => t.id === layout.zoomedTerminalId) ?? null
    : null;
  const workspaceTerminal = useMemo(() => {
    const machineId = activeMachine?.id ?? null;
    if (expandedTerminal?.machine_id === machineId) return expandedTerminal;
    if (workspaceAnchorTerminal?.machine_id === machineId)
      return workspaceAnchorTerminal;
    // A zoom left over from another machine: open this machine's first tab.
    if (expandedTerminal)
      return pickWorkspaceTerminal(expandedTerminal, machineId, tabGroups, scopedTerminals);
    return scopedTerminals[0] ?? null;
  }, [
    expandedTerminal,
    workspaceAnchorTerminal,
    activeMachine,
    tabGroups,
    scopedTerminals,
  ]);

  useEffect(() => {
    if (!bootstrapReady || handoffLandingHandledRef.current) return;
    handoffLandingHandledRef.current = true;

    if (window.location.hash.startsWith("#/t/")) {
      // A shortcut may point to another machine. Restore that machine too;
      // otherwise reloading leaves the selected pane outside the active tab list.
      const linked = terminals.find(t => t.id === window.location.hash.slice(4));
      if (linked) setActiveMachineId(linked.machine_id);
      return;
    }
    const terminalId = browserState.lastFocusedTerminalId;
    if (!terminalId) return;
    const terminal = terminals.find((item) => item.id === terminalId);
    if (!terminal) return;

    if (activeMachineId !== terminal.machine_id) {
      setActiveMachineId(terminal.machine_id);
    }
    dispatchLayout({ type: "ZOOM_TERMINAL", terminalId });
    replaceScreenHistory(`#/t/${terminalId}`);
    if (!wasRecentlyFocusedByThisSession(terminalId)) {
      setShowHandoffBanner(true);
    }
  }, [
    activeMachineId,
    bootstrapReady,
    browserState.lastFocusedTerminalId,
    terminals,
  ]);

  // The loading screen covers the phone's terminal area only while there is
  // a terminal on its way to the screen. Read at render: whether the landing
  // above has had its say (it may switch machine or terminal first).
  const bootLandingDone = handoffLandingHandledRef.current;
  const bootCoverVisible =
    bootCover !== "gone" &&
    firstBootstrapSettled &&
    isCompact &&
    !showSettings &&
    machines.length > 0 &&
    scopedTerminals.length > 0 &&
    workspaceTerminal?.machine_id === activeMachine?.id &&
    workspaceTerminal?.reachable === true;
  useEffect(() => {
    // Landed with nothing to draw: the cover is done for good, so a terminal
    // created or reconnected later never brings it back.
    if (bootCover === "shown" && bootLandingDone && !bootCoverVisible) {
      setBootCover("gone");
    }
  }, [bootCover, bootCoverVisible, bootLandingDone]);

  useEffect(() => {
    if (!bootstrapReady || !deviceId || !workspaceTerminal) return;
    if (lastSentFocusTerminalIdRef.current === workspaceTerminal.id) return;

    const terminalId = workspaceTerminal.id;
    const machineId = workspaceTerminal.machine_id;
    const timer = window.setTimeout(() => {
      recordLastFocusPut(terminalId);
      lastSentFocusTerminalIdRef.current = terminalId;
      void putFocus(terminalId, machineId).catch(() => {
        if (lastSentFocusTerminalIdRef.current === terminalId) {
          lastSentFocusTerminalIdRef.current = null;
        }
      });
    }, 900);

    return () => window.clearTimeout(timer);
  }, [bootstrapReady, deviceId, workspaceTerminal]);

  useEffect(() => {
    if (expandedTerminal) {
      setWorkspaceAnchorTerminal(expandedTerminal);
    }
  }, [expandedTerminal]);

  const handleCreateTerminal = useCallback(
    async (
      machineId: string,
      cwd: string,
      startupCommand?: string,
      options: CreateTerminalOptions = {},
    ) => {
      if (!deviceId) return null;
      if (!isMachineController(machineId)) return null;
      // Estimate initial cols/rows from the current viewport so the tmux
      // session is born at roughly the size it will be displayed at.
      // Without this the server defaults to 80x24 and TUIs (notably Claude
      // Code / Ink) paint their welcome banner narrow; a later manual fit
      // cannot repaint that static content.
      const viewportHeightPx = viewportHeight ?? window.innerHeight;
      const { cols, rows } = isCompact
        ? estimateMobileInitialTerminalDimensions(
            window.innerWidth,
            viewportHeightPx,
          )
        : estimateInitialTerminalDimensions(window.innerWidth, viewportHeightPx);
      const newTerminal = await createTerminal(
        machineId,
        cwd,
        deviceId,
        startupCommand,
        cols,
        rows,
        options.workspaceGroupId ?? null,
      );
      setBrowserState((prev) => ({
        ...prev,
        terminals: upsertTerminalInfo(prev.terminals, newTerminal),
      }));
      // A terminal created without a tab comes back in one the hub just made.
      // Its row also arrives as workspace_group_created, but that event can
      // trail this response — until it lands the strip would render the
      // terminal in a derived cwd tab, which then jumps as the real tab
      // appears. Pulling the tabs closes that window.
      if (!options.workspaceGroupId && newTerminal.workspace_group_id) {
        try {
          const groups = await listWorkspaceGroups(machineId);
          setBrowserState((prev) => ({
            ...prev,
            workspaceGroups: replaceMachineWorkspaceGroups(
              prev.workspaceGroups,
              machineId,
              groups,
            ),
          }));
        } catch {
          /* the workspace_group_created event still fills the tab in */
        }
      }
      if (options.selectWorkpath === false) {
        dispatchLayout({
          type: "ZOOM_TERMINAL",
          terminalId: newTerminal.id,
        });
      } else {
        dispatchLayout({
          type: "TERMINAL_CREATED",
          terminalId: newTerminal.id,
          workpathId:
            bookmarks.find((b) => b.machine_id === machineId && b.path === cwd)
              ?.id ?? layout.selectedWorkpathId,
        });
      }
      pushScreenHistory(`#/t/${newTerminal.id}`);
      return newTerminal;
    },
    [
      deviceId,
      isMachineController,
      bookmarks,
      isCompact,
      layout.selectedWorkpathId,
      viewportHeight,
    ],
  );

  const handleRequestControl = useCallback(
    async (machineId: string) => {
      if (!deviceId) return;
      const next = await requestControl(machineId, deviceId);
      setBrowserState((prev) => ({
        ...prev,
        controlLeases: next.controller_device_id
          ? {
              ...prev.controlLeases,
              [machineId]: next.controller_device_id,
            }
          : prev.controlLeases,
      }));
    },
    [deviceId],
  );

  const handleReleaseControl = useCallback(
    async (machineId: string) => {
      if (!deviceId) return;
      lastControlledMachinesRef.current.delete(machineId);
      const next = await releaseControl(machineId, deviceId);
      setBrowserState((prev) => ({
        ...prev,
        controlLeases: next.controller_device_id
          ? {
              ...prev.controlLeases,
              [machineId]: next.controller_device_id,
            }
          : Object.fromEntries(
              Object.entries(prev.controlLeases).filter(
                ([key]) => key !== machineId,
              ),
            ),
      }));
    },
    [deviceId],
  );

  const handleEngageViewOnly = useCallback(
    (machineId: string) => {
      updateViewOnlyLock(true);
      if (isMachineController(machineId)) {
        void handleReleaseControl(machineId);
      }
    },
    [handleReleaseControl, isMachineController, updateViewOnlyLock],
  );

  const handleDisengageViewOnly = useCallback(() => {
    updateViewOnlyLock(false);
  }, [updateViewOnlyLock]);

  const handleDestroyTerminal = useCallback(
    async (
      terminal: TerminalInfo,
      options: DestroyTerminalOptions = {},
    ): Promise<DestroyTerminalRequestResult> => {
      if (!deviceId) return "pending";
      if (!isMachineController(terminal.machine_id)) return "pending";
      try {
        const result = await checkForegroundProcess(
          terminal.machine_id,
          terminal.id,
        );
        if (result.has_foreground_process) {
          setCloseConfirmation({
            terminal,
            processName: result.process_name ?? "unknown",
            options,
          });
          return "pending";
        }
      } catch {
        /* fall through */
      }
      if (options.keepWorkspaceOpen) {
        keepWorkspaceOpenDestroyedTerminalIdsRef.current.add(terminal.id);
        setWorkspaceAnchorTerminal(terminal);
      }
      try {
        await destroyTerminal(terminal.machine_id, terminal.id, deviceId);
      } catch (error) {
        keepWorkspaceOpenDestroyedTerminalIdsRef.current.delete(terminal.id);
        throw error;
      }
      return "accepted";
    },
    [deviceId, isMachineController],
  );

  const confirmClosePending = useCallback(async () => {
    if (!closeConfirmation || !deviceId) return;
    const { terminal, options } = closeConfirmation;
    setCloseConfirmation(null);
    if (options?.keepWorkspaceOpen) {
      keepWorkspaceOpenDestroyedTerminalIdsRef.current.add(terminal.id);
      setWorkspaceAnchorTerminal(terminal);
    }
    try {
      await destroyTerminal(terminal.machine_id, terminal.id, deviceId);
    } catch (error) {
      keepWorkspaceOpenDestroyedTerminalIdsRef.current.delete(terminal.id);
      throw error;
    }
    options?.afterAccepted?.();
  }, [closeConfirmation, deviceId]);

  const handleZoomTerminal = useCallback((id: string) => {
    dispatchLayout({ type: "ZOOM_TERMINAL", terminalId: id });
    pushScreenHistory(`#/t/${id}`);
  }, []);
  // A row in the sessions sidebar or drawer: focus it the way a click on its
  // tab or pane does, which refits the panes it brings into view.
  const handleSelectSessionTerminal = useCallback(
    (id: string) => {
      if (workspaceCommandsRef.current.selectTerminal?.(id)) return;
      handleZoomTerminal(id);
    },
    [handleZoomTerminal],
  );

  // The agent browser overlay (desktop) / full-screen surface (phone), opened
  // from the top bar or title bar. Browsers are machine-global, so the last
  // picked tab is remembered per machine (memory only) and it shows the active
  // machine's.
  // Three states: hidden, a small read-only picture-in-picture window (desktop
  // only), or the full dialog. `browserOverlayOpen` means the full dialog (and
  // the phone surface); the mini counts as not open for banners and buttons.
  const [browserOverlayMode, setBrowserOverlayMode] =
    useState<BrowserOverlayMode>("closed");
  const browserOverlayOpen = browserOverlayMode === "expanded";
  const browserMini = browserOverlayMode === "mini" && !isCompact;
  // Touch layouts keep a taller strip at the bottom edge.
  const browserMiniBottom = isTouch ? MINI_BOTTOM + 46 : MINI_BOTTOM;
  const setBrowserOverlayOpen = useCallback(
    (open: boolean) => setBrowserOverlayMode(open ? "expanded" : "closed"),
    [],
  );
  const [rememberedBrowserIds, setRememberedBrowserIds] = useState<
    Record<string, string>
  >({});
  const overlayMachineId = activeMachine?.id ?? null;
  const browserNeedsYou = useMemo(
    () => scopedAgentBrowsers.some(browserNeedsPerson),
    [scopedAgentBrowsers],
  );
  const handleSelectOverlayBrowser = useCallback(
    (browserId: string) => {
      if (!overlayMachineId) return;
      setRememberedBrowserIds((prev) => ({ ...prev, [overlayMachineId]: browserId }));
    },
    [overlayMachineId],
  );
  const handleToggleBrowserOverlay = useCallback(() => {
    if (browserOverlayMode === "expanded") {
      setBrowserOverlayMode("closed");
      return;
    }
    if (overlayMachineId) {
      // A tab the agent needs you in comes first.
      const pick = pickBrowserToOpen(
        scopedAgentBrowsers,
        rememberedBrowserIds[overlayMachineId],
        // Expanding the mini keeps the tab it shows; only a fresh open
        // goes to the focused terminal's tab.
        browserOverlayMode === "mini" ? null : (workspaceTerminal?.id ?? null),
      );
      if (pick) handleSelectOverlayBrowser(pick);
    }
    setFilesState(null);
    setBrowserOverlayOpen(true);
  }, [
    overlayMachineId,
    browserOverlayMode,
    handleSelectOverlayBrowser,
    rememberedBrowserIds,
    scopedAgentBrowsers,
    workspaceTerminal?.id,
  ]);
  // A mini window with no tab left to show goes away (the agent closed its
  // browser); the full dialog stays for its empty state and address field.
  useEffect(() => {
    if (scopedAgentBrowsers.length > 0) return;
    setBrowserOverlayMode((mode) => (mode === "mini" ? "closed" : mode));
  }, [scopedAgentBrowsers]);
  // The overlay is for the machine it was opened on.
  useEffect(() => {
    setBrowserOverlayOpen(false);
  }, [overlayMachineId]);
  // The desktop overlay and the phone surface are different views of the
  // same state; resizing across the breakpoint starts closed.
  useEffect(() => {
    setBrowserOverlayOpen(false);
  }, [isCompact]);
  // A tab asked for from outside (the phone's attention bar): open on it.
  const handleOpenBrowserTab = useCallback(
    (browserId: string) => {
      const active = document.activeElement;
      // Drop the terminal's soft keyboard; the browser view opens its own.
      if (active instanceof HTMLElement) active.blur();
      handleSelectOverlayBrowser(browserId);
      setFilesState(null);
      setBrowserOverlayOpen(true);
    },
    [handleSelectOverlayBrowser],
  );

  // Safety net inside Tauri Desktop/Mobile WebViews: intercept any unhandled
  // external <a href="http(s)://...|mailto:..."> click so it always opens in
  // the user's real external system browser (never the agent browser).
  useEffect(() => {
    if (!isTauri()) return;
    const onDocumentClick = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0) return;
      const target = event.target as HTMLElement | null;
      const anchor = target?.closest("a[href]") as HTMLAnchorElement | null;
      if (!anchor) return;
      const rawHref = anchor.getAttribute("href")?.trim() ?? "";
      if (!rawHref || rawHref.startsWith("#") || rawHref.startsWith("/")) return;
      if (!isExternalNavigableUrl(rawHref)) return;
      if (!rawHref.toLowerCase().startsWith("mailto:")) {
        try {
          if (new URL(rawHref).origin === window.location.origin) return;
        } catch {
          return;
        }
      }
      event.preventDefault();
      openExternalUrl(rawHref);
    };
    document.addEventListener("click", onDocumentClick);
    return () => document.removeEventListener("click", onDocumentClick);
  }, []);

  // The file browser: desktop overlay / phone surface for the active machine,
  // opened from the top bar, the palette, or a directory link in a terminal.
  const [filesState, setFilesState] = useState<{
    machineId: string;
    startPath: string;
  } | null>(null);
  const workspaceCwd = workspaceTerminal?.cwd;
  const handleOpenFiles = useCallback(
    (machineId: string, path?: string) => {
      // Phone: drop the terminal's soft keyboard. Desktop keeps focus so it
      // returns to the terminal when the overlay closes.
      const active = document.activeElement;
      if (isCompact && active instanceof HTMLElement) active.blur();
      setBrowserOverlayMode(browserOverlayModeForFiles);
      setFilesState({
        machineId,
        startPath: resolveStartPath({
          machineId,
          givenPath: path,
          cwd: workspaceCwd,
        }),
      });
    },
    [workspaceCwd, isCompact],
  );
  const handleOpenDirectory = useCallback(
    (machineId: string, path: string) => handleOpenFiles(machineId, path),
    [handleOpenFiles],
  );
  const handleToggleFiles = useCallback(() => {
    if (filesState) {
      setFilesState(null);
      return;
    }
    if (overlayMachineId) handleOpenFiles(overlayMachineId);
  }, [filesState, overlayMachineId, handleOpenFiles]);
  const handleCloseFiles = useCallback(() => setFilesState(null), []);
  useEffect(() => {
    setFilesState((current) =>
      current && current.machineId !== overlayMachineId ? null : current,
    );
  }, [overlayMachineId]);
  useEffect(() => {
    setFilesState(null);
  }, [isCompact]);
  const filesMachine = filesState
    ? machines.find((machine) => machine.id === filesState.machineId)
    : undefined;
  // Distinct working directories of the files machine's terminals, for the
  // file browser sidebar.
  const filesTerminalCwds = useMemo(() => {
    if (!filesMachine) return [];
    const cwds = terminals
      .filter((t) => t.machine_id === filesMachine.id && t.cwd)
      .map((t) => t.cwd);
    return [...new Set(cwds)];
  }, [terminals, filesMachine]);
  const activeMachineOnline = activeMachine
    ? Boolean(machineOnline[activeMachine.id])
    : false;
  const filesOpen = filesState !== null;
  const filesButtonProps = useMemo(
    () => (activeMachineOnline ? { open: filesOpen } : undefined),
    [activeMachineOnline, filesOpen],
  );
  const browserButtonProps = useMemo(
    () =>
      activeMachineOnline
        ? {
            count: scopedAgentBrowsers.length,
            needsPerson: browserNeedsYou,
            open: browserOverlayOpen,
          }
        : undefined,
    [
      activeMachineOnline,
      scopedAgentBrowsers.length,
      browserNeedsYou,
      browserOverlayOpen,
    ],
  );

  // A browser that starts asking for help while the overlay is closed is easy
  // to miss: say so (the top-bar button also shows a dot).
  const previousScopedBrowsersRef = useRef<{
    machineId: string | null;
    browsers: AgentBrowserInfo[];
  }>({ machineId: null, browsers: NO_AGENT_BROWSERS });
  useEffect(() => {
    const previous = previousScopedBrowsersRef.current;
    previousScopedBrowsersRef.current = {
      machineId: overlayMachineId,
      browsers: scopedAgentBrowsers,
    };
    if (browserOverlayOpen) return;
    if (previous.machineId !== overlayMachineId) return;
    const fresh = findNewHandoffs(previous.browsers, scopedAgentBrowsers);
    if (fresh.length > 0) {
      const first = fresh[0];
      showWorkspaceToast(handoffToastText(first, terminals), 6000);
      // The mini follows whoever needs the person now.
      if (browserMini) handleSelectOverlayBrowser(first.id);
    }
    // The agent took control from this device while its view is closed. The
    // phone surface shares `browserOverlayOpen`, so this covers it too.
    const lost = findNewReclaims(previous.browsers, scopedAgentBrowsers).find(
      (browser) => deviceId !== null && browser.reclaimed?.device_id === deviceId,
    );
    if (lost?.reclaimed) {
      showWorkspaceToast(
        reclaimNoticeText(lost.reclaimed.reason, true, browserOwnerLabel(lost, terminals)),
        6000,
      );
    }
  }, [
    overlayMachineId,
    browserOverlayOpen,
    browserMini,
    handleSelectOverlayBrowser,
    scopedAgentBrowsers,
    deviceId,
    terminals,
  ]);

  // Create a tab named after the cwd directory when available (falling back
  // to the first free "tab N" slot) and select it. The group also arrives via
  // workspace_group_created; selecting by the response id is safe either way.
  const createTab = useCallback(
    async (
      machineId: string,
      preferredCwd?: string | null,
      spaceIdOverride?: string | null,
    ) => {
      const taken = new Set(tabGroups.map((group) => group.label));
      const targetSpaceId =
        spaceIdOverride !== undefined ? spaceIdOverride : activeSpaceId;
      const effectiveCwd = preferredCwd ?? activeSpace?.default_cwd ?? null;
      const trimmedCwd = effectiveCwd?.trim().replace(/\/+$/, "") ?? "";
      const base =
        trimmedCwd && trimmedCwd !== "/" && trimmedCwd !== "~"
          ? trimmedCwd.slice(trimmedCwd.lastIndexOf("/") + 1)
          : "";
      let label: string;
      if (base) {
        label = base;
        let suffix = 2;
        while (taken.has(label)) {
          label = `${base} ${suffix}`;
          suffix += 1;
        }
      } else {
        let n = tabGroups.length + 1;
        while (taken.has(`tab ${n}`)) n += 1;
        label = `tab ${n}`;
      }
      const created = await createWorkspaceGroup(
        machineId,
        label,
        targetSpaceId ?? undefined,
      );
      workspaceCommandsRef.current.selectGroup?.(created.id);
      return created;
    },
    [activeSpace?.default_cwd, activeSpaceId, tabGroups],
  );

  // Which tab a new terminal is created in; null hands the choice to the hub,
  // which opens a fresh tab named after the cwd. A tab renders every one of its
  // terminals as a split pane on desktop, so a full target overflows into a
  // fresh tab instead of growing past MAX_PANES_PER_TAB. Creating a terminal
  // therefore never fails on a full tab (mobile has no split view and no
  // other way out); splits refuse instead — see TerminalWorkspace.handleSplit.
  const resolveNewTerminalGroupId = useCallback(
    async (machineId: string, cwd: string, tabId: string | null) => {
      const candidateGroups =
        tabId === null
          ? tabGroups.filter((group) => (group.spaceId ?? null) === (activeSpaceId ?? null))
          : tabGroups;
      const placement = planNewTerminalPlacement(candidateGroups, { tabId, cwd });
      if (!placement.needsNewTab) return placement.workspaceGroupId;
      const created = await createTab(machineId, cwd, activeSpaceId);
      return created.id;
    },
    [activeSpaceId, createTab, tabGroups],
  );

  const handleSplitWorkspacePane = useCallback(
    async (
      terminal: TerminalInfo,
      _direction: WorkspaceSplitIntent,
      workspaceGroupId: string | null,
    ) => {
      return handleCreateTerminal(terminal.machine_id, terminal.cwd, undefined, {
        selectWorkpath: false,
        workspaceGroupId,
      });
    },
    [handleCreateTerminal],
  );

  const handleCreateWorkspacePane = useCallback(
    async (input: {
      machineId: string;
      cwd: string;
      workspaceGroupId: string | null;
    }) => {
      return handleCreateTerminal(input.machineId, input.cwd, undefined, {
        selectWorkpath: false,
        workspaceGroupId: input.workspaceGroupId,
      });
    },
    [handleCreateTerminal],
  );

  // Mobile title-bar actions: ＋ / "New terminal here" create in the
  // group's cwd (machine home when there is no group); chip close goes
  // through the shared destroy flow (running-process confirm included).
  const handleMobileNewTerminal = useCallback(
    (group: WorkspaceGroup | null, options?: { cwd?: string }) => {
      if (!activeMachine) return;
      const machineId = activeMachine.id;
      const cwd =
        options?.cwd ||
        group?.cwd ||
        activeSpace?.default_cwd ||
        activeMachine.home_dir ||
        "~";
      void (async () => {
        // Mobile shows one terminal at a time, so it never splits — but its
        // terminals are panes of the same tab on desktop. A full tab overflows
        // into a new one, which keeps the desktop grid at four panes without
        // ever refusing a mobile "＋".
        const workspaceGroupId = await resolveNewTerminalGroupId(
          machineId,
          cwd,
          group?.id ?? null,
        );
        await handleCreateWorkspacePane({ machineId, cwd, workspaceGroupId });
      })().catch((error) => {
        console.error("Failed to create terminal", error);
      });
    },
    [activeMachine, activeSpace?.default_cwd, handleCreateWorkspacePane, resolveNewTerminalGroupId],
  );

  const handleMobileCloseTerminal = useCallback(
    (target: TerminalInfo) => {
      // Closing the active terminal moves to its strip-order neighbor so the
      // shell doesn't land on an empty-group view. `wasActive` is captured
      // synchronously: the terminal_destroyed event may clear the zoom
      // before the destroy promise settles, which must not suppress the
      // fallback pick.
      const wasActive = zoomedTerminalIdRef.current === target.id;
      const ids = collectGroupPaneTerminalIds(tabGroups).filter((id) =>
        scopedTerminalsById.has(id),
      );
      const index = ids.indexOf(target.id);
      const nextId =
        index === -1 ? null : (ids[index + 1] ?? ids[index - 1] ?? null);
      const pickFallback = () => {
        if (!wasActive || !nextId) return;
        handleZoomTerminal(nextId);
      };
      void (async () => {
        try {
          const result = await handleDestroyTerminal(target, {
            afterAccepted: pickFallback,
          });
          if (result === "accepted") pickFallback();
        } catch (error) {
          console.error("Failed to close terminal", error);
        }
      })();
    },
    [
      handleDestroyTerminal,
      handleZoomTerminal,
      scopedTerminalsById,
      tabGroups,
    ],
  );

  const handleReorderWorkspaceGroups = useCallback(
    async (machineId: string, groupIds: string[]) => {
      const groups = await reorderWorkspaceGroups(machineId, groupIds);
      setBrowserState((prev) => ({
        ...prev,
        workspaceGroups: replaceMachineWorkspaceGroups(
          prev.workspaceGroups,
          machineId,
          groups,
        ),
      }));
      return groups;
    },
    [],
  );

  const handleRequestWorkspaceGroupReorder = useCallback(
    (
      sourceGroupId: string,
      targetGroupId: string,
      placement: "before" | "after",
    ) => {
      const workspaceHandler = workspaceCommandsRef.current.reorderGroups;
      if (workspaceHandler) {
        workspaceHandler(sourceGroupId, targetGroupId, placement);
        return;
      }
      // With no mounted TerminalWorkspace every visible group is an empty,
      // persistent row, so the manager can still reorder them directly.
      if (!activeMachineId) return;
      const groupIds = buildReorderPersistentGroupIds(
        tabGroups,
        sourceGroupId,
        targetGroupId,
        placement,
      );
      if (!groupIds) return;
      void handleReorderWorkspaceGroups(activeMachineId, groupIds);
    },
    [activeMachineId, handleReorderWorkspaceGroups, tabGroups],
  );

  const handleRequestReorderPane = useCallback(
    (
      groupId: string,
      sourceTerminalId: string,
      targetTerminalId: string,
      placement: "before" | "after",
    ) => {
      workspaceCommandsRef.current.reorderPane?.(
        groupId,
        sourceTerminalId,
        targetTerminalId,
        placement,
      );
    },
    [],
  );

  const handleSaveWorkspaceLayout = useCallback(
    async (
      machineId: string,
      groupKey: string,
      root: WorkspaceLayoutNode | null,
    ) => {
      const baseUpdatedAt =
        workspaceLayoutsRef.current.find(
          (layout) =>
            layout.machine_id === machineId && layout.group_key === groupKey,
        )?.updated_at ?? null;
      const saved = await saveWorkspaceLayout(
        machineId,
        groupKey,
        root,
        baseUpdatedAt,
      );
      setBrowserState((prev) => ({
        ...prev,
        workspaceLayouts: (() => {
          const next = upsertWorkspaceLayoutInfo(prev.workspaceLayouts, saved);
          workspaceLayoutsRef.current = next;
          return next;
        })(),
      }));
      return saved;
    },
    [],
  );

  const handleAssignWorkspaceGroup = useCallback(
    async (terminal: TerminalInfo, workspaceGroupId: string | null) => {
      try {
        const updated = await assignTerminalWorkspaceGroup(
          terminal.machine_id,
          terminal.id,
          workspaceGroupId,
        );
        setBrowserState((prev) => ({
          ...prev,
          terminals: upsertTerminalInfo(prev.terminals, updated),
        }));
      } catch (error) {
        // The hub refuses a move into a tab already at the pane cap. The menu
        // greys those tabs out, so this is the stale-view case (another device
        // filled the tab first) — it must not fail silently.
        console.error("Failed to move pane to tab", error);
        const message = String(error);
        showWorkspaceToast(
          message.includes("409")
            ? `That tab is full (${MAX_PANES_PER_TAB} panes max).`
            : "Couldn't move the pane to that tab.",
        );
      }
    },
    [],
  );

  const handleMoveTerminalToWorkspace = useCallback(
    (terminal: TerminalInfo, targetGroup: WorkspaceGroup) => {
      if (!targetGroup.workspaceGroupId) return;
      void handleAssignWorkspaceGroup(terminal, targetGroup.workspaceGroupId);
    },
    [handleAssignWorkspaceGroup],
  );

  // Promote a cwd fallback tab to a persistent group: create the
  // workspace_groups row named after the fallback label, then move the tab's
  // terminals into it (same state-upsert pattern as
  // handleAssignWorkspaceGroup). The created group row itself arrives via
  // workspace_group_created.
  const handlePromoteWorkspaceGroup = useCallback(
    async (
      machineId: string,
      name: string,
      terminalIds: string[],
    ): Promise<WorkspaceGroupInfo | null> => {
      const created = await createWorkspaceGroup(machineId, name);
      for (const terminalId of terminalIds) {
        const updated = await assignTerminalWorkspaceGroup(
          machineId,
          terminalId,
          created.id,
        );
        setBrowserState((prev) => ({
          ...prev,
          terminals: upsertTerminalInfo(prev.terminals, updated),
        }));
      }
      return created;
    },
    [],
  );

  const handleNewTerminalFromHeader = useCallback(async () => {
    if (!activeMachine || !deviceId) return;
    if (!isMachineController(activeMachine.id)) return;
    const cwd =
      activeSpace?.default_cwd ||
      (layout.selectedWorkpathId === "all" || !scopeBookmark
        ? activeMachine.home_dir || "~"
        : scopeBookmark.path);
    // No tab in mind: the hub gives the terminal a fresh tab named after its
    // cwd, appended to the end of the strip.
    const workspaceGroupId = await resolveNewTerminalGroupId(
      activeMachine.id,
      cwd,
      null,
    );
    await handleCreateTerminal(activeMachine.id, cwd, undefined, {
      workspaceGroupId,
    });
    // Fit the newly created desktop terminal to its actual pane container once
    // mounted (initial dimensions are a rough full-window estimate before
    // sidebar/chrome and user font metrics are measured). Retry at 450ms as
    // well to cover 0 -> 1 transitions where TerminalWorkspace mounts after
    // the terminal_created event arrives over WAN.
    if (!isCompact) {
      window.setTimeout(() => {
        workspaceCommandsRef.current.fitVisiblePanes?.();
      }, 150);
      window.setTimeout(() => {
        workspaceCommandsRef.current.fitVisiblePanes?.();
      }, 450);
    }
  }, [
    activeMachine,
    activeSpace?.default_cwd,
    deviceId,
    isCompact,
    isMachineController,
    handleCreateTerminal,
    layout.selectedWorkpathId,
    resolveNewTerminalGroupId,
    scopeBookmark,
  ]);

  const handleNewGroup = useCallback(async () => {
    if (!activeMachineId || !isActiveController) return;
    await createTab(activeMachineId);
  }, [activeMachineId, createTab, isActiveController]);

  const performDeleteGroup = useCallback(
    async (group: WorkspaceGroup) => {
      if (!activeMachineId || !group.workspaceGroupId) return;
      await deleteWorkspaceGroup(activeMachineId, group.workspaceGroupId);
      // Panes fall back to their cwd groups server-side; nothing to do here.
    },
    [activeMachineId],
  );

  // The other answer to "close this workspace": end its terminals. The
  // person chose this in a dialog that named the count, so no per-terminal
  // foreground-process prompt on top; then the empty group goes too.
  const performCloseGroupTerminals = useCallback(
    async (group: WorkspaceGroup) => {
      if (!activeMachineId || !deviceId) return;
      const ids = new Set(collectGroupPaneTerminalIds([group]));
      const doomed = terminals.filter(
        (terminal) => terminal.machine_id === activeMachineId && ids.has(terminal.id),
      );
      await Promise.allSettled(
        doomed.map((terminal) => destroyTerminal(terminal.machine_id, terminal.id, deviceId)),
      );
      if (group.workspaceGroupId) {
        await deleteWorkspaceGroup(activeMachineId, group.workspaceGroupId).catch(() => {
          /* an auto group deletes itself once empty */
        });
      }
    },
    [activeMachineId, deviceId, terminals],
  );

  const performRenameGroup = useCallback(
    async (group: WorkspaceGroup, name: string) => {
      if (!activeMachineId || !group.workspaceGroupId) return;
      await renameWorkspaceGroup(activeMachineId, group.workspaceGroupId, name);
      // The renamed group arrives via workspace_group_updated; nothing to do
      // here.
    },
    [activeMachineId],
  );

  const handleNewGroupClick = useCallback(() => {
    void handleNewGroup();
  }, [handleNewGroup]);

  const handleDeleteGroup = useCallback(
    (group: WorkspaceGroup) => {
      if (!isActiveController) return;
      if (group.paneCount > 0) {
        setGroupDeleteConfirmation(group);
        return;
      }
      void performDeleteGroup(group);
    },
    [isActiveController, performDeleteGroup],
  );

  const handleRenameGroup = useCallback(
    (group: WorkspaceGroup) => {
      if (!isActiveController || !group.persistent) return;
      setGroupRenameTarget(group);
    },
    [isActiveController],
  );

  const handleOpenSpaceModal = useCallback((space?: SpaceInfo | null) => {
    setSpaceModalState({ open: true, space: space ?? null });
  }, []);

  const handleCreateSpace = useCallback(
    async (payload: CreateSpaceRequest) => {
      const created = await createSpace(payload);
      setBrowserState((prev) => ({
        ...prev,
        spaces: prev.spaces.some((s) => s.id === created.id)
          ? prev.spaces.map((s) => (s.id === created.id ? created : s))
          : [...prev.spaces, created],
      }));
      setActiveSpaceId(created.id);
    },
    [setActiveSpaceId],
  );

  const handleUpdateSpace = useCallback(
    async (spaceId: string, patch: UpdateSpaceRequest) => {
      const updated = await updateSpace(spaceId, patch);
      setBrowserState((prev) => ({
        ...prev,
        spaces: prev.spaces.map((s) => (s.id === updated.id ? updated : s)),
      }));
    },
    [],
  );

  const handleDeleteSpace = useCallback(
    async (spaceId: string) => {
      await deleteSpace(spaceId);
      setBrowserState((prev) => ({
        ...prev,
        spaces: prev.spaces.filter((s) => s.id !== spaceId),
        workspaceGroups: prev.workspaceGroups.map((g) =>
          g.space_id === spaceId ? { ...g, space_id: null } : g,
        ),
      }));
      if (activeSpaceId === spaceId) {
        setActiveSpaceId(null);
      }
    },
    [activeSpaceId, setActiveSpaceId],
  );

  const handleMoveGroupToSpace = useCallback(
    async (group: WorkspaceGroup, spaceId: string | null) => {
      if (!activeMachineId || !group.workspaceGroupId) return;
      try {
        const updated = await updateWorkspaceGroup(
          activeMachineId,
          group.workspaceGroupId,
          { space_id: spaceId },
        );
        setBrowserState((prev) => ({
          ...prev,
          workspaceGroups: prev.workspaceGroups.map((g) =>
            g.id === updated.id ? updated : g,
          ),
        }));
      } catch (err) {
        showWorkspaceToast(
          `Could not move tab to space: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    },
    [],
  );

  const handleRenameTerminal = useCallback(
    async (terminal: TerminalInfo, title: string) => {
      const nextCustom = title.trim() || null;
      // Optimistically update local state so the sidebar feels instant.
      setBrowserState((prev) => ({
        ...prev,
        terminals: prev.terminals.map((item) =>
          item.id === terminal.id ? { ...item, custom_title: nextCustom } : item,
        ),
      }));
      try {
        const updated = await renameTerminal(terminal.machine_id, terminal.id, title);
        setBrowserState((prev) => ({
          ...prev,
          terminals: prev.terminals.map((item) =>
            item.id === updated.id ? { ...item, ...updated } : item,
          ),
        }));
      } catch (err) {
        showWorkspaceToast(
          `Could not rename terminal: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    },
    [],
  );

  // ---- prefix-key shortcut engine (⌃B) ----
  // The engine singleton lives in PrefixKeyProvider; this window listener is
  // the only place keydowns enter it. Workspace-owned actions (splits, pane
  // focus, group tabs, zoom/close pane, literal ⌃B) are registered by
  // TerminalWorkspace into the same dispatcher.
  const prefixKey = usePrefixKey();
  const prefixKeyRef = useRef(prefixKey);
  useEffect(() => {
    prefixKeyRef.current = prefixKey;
  }, [prefixKey]);
  const [cheatSheetOpen, setCheatSheetOpen] = useState(false);
  const [draftsOpen, setDraftsOpen] = useState(false);
  const [draftsFocusComposerNonce, setDraftsFocusComposerNonce] = useState(0);
  const [openDraftRequest, setOpenDraftRequest] = useState<{ id: string; nonce: number } | null>(null);
  const [artifactOpen, setArtifactOpen] = useState(false);
  const [activeArtifact, setActiveArtifact] = useState<DraftInfo | null>(null);
  const [todosOpen, setTodosOpen] = useState(false);
  const [todosDocked, setTodosDocked] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem("offdesk:todos-docked") === "true";
    } catch {
      return false;
    }
  });
  const todosDockedRef = useRef(todosDocked);
  todosDockedRef.current = todosDocked;

  // Live Artifact Stage sync: auto-open on `present: true` events and hot-reload
  // any currently displayed artifact in-place when its draft updates.
  const isCompactRef = useRef(isCompact);
  isCompactRef.current = isCompact;
  const openDesktopArtifactRef = useRef<(draft: DraftInfo) => void>(() => undefined);
  useEffect(() => {
    return subscribeDraftSyncEvents((ev) => {
      if (ev.type === "draft_deleted") {
        setActiveArtifact((cur) => {
          if (cur?.id === ev.draft_id) {
            setArtifactOpen(false);
            return null;
          }
          return cur;
        });
        setArtifactTabs((cur) => closeArtifactTab(cur, ev.draft_id));
        setDock((cur) => (cur?.id === ev.draft_id ? null : cur));
        return;
      }
      if (ev.present) {
        if (isCompactRef.current) {
          setActiveArtifact(ev.draft);
          setArtifactOpen(true);
          setDraftsOpen(false);
          if (todosDockedRef.current) {
            setTodosOpen(false);
          }
        } else {
          openDesktopArtifactRef.current(ev.draft);
        }
        return;
      }
      setActiveArtifact((cur) => (cur?.id === ev.draft.id ? ev.draft : cur));
      setArtifactTabs((cur) => updateArtifactTabDraft(cur, ev.draft));
    });
  }, []);
  // Desktop: every Artifact opens as its own title-bar tab (re-opening one activates its tab).
  const openDesktopArtifact = useCallback((draft: DraftInfo) => {
    setArtifactTabs((cur) =>
      openArtifactTab(cur, draft, MAX_ARTIFACT_TABS, dockRef.current ? [dockRef.current.id] : []),
    );
    // A docked Artifact opened again returns to its tab.
    setDock((cur) => (cur?.id === draft.id ? null : cur));
    setDraftsOpen(false);
  }, []);
  openDesktopArtifactRef.current = openDesktopArtifact;
  const handleOpenArtifactStage = useCallback(
    (draft: DraftInfo) => {
      if (!isCompact) {
        openDesktopArtifact(draft);
        return;
      }
      setActiveArtifact(draft);
      setArtifactOpen(true);
      setDraftsOpen(false);
      if (todosDockedRef.current) {
        setTodosOpen(false);
      }
    },
    [isCompact, openDesktopArtifact],
  );
  const handleSelectArtifactTab = useCallback((id: string) => {
    setDock((cur) => (cur?.id === id ? null : cur));
    setArtifactTabs((cur) => activateArtifactTab(cur, id));
  }, []);
  const handleCloseArtifactTab = useCallback((id: string) => {
    setArtifactTabs((cur) => closeArtifactTab(cur, id));
    setDock((cur) => (cur?.id === id ? null : cur));
  }, []);
  // 并排: the Artifact docks beside the workbench, on the 终端 tab.
  const handleDockArtifact = useCallback(
    (id: string) => {
      setDock({ id, open: true });
      if (todosDockedRef.current) setTodosOpen(false);
      selectPage("workbench");
    },
    [selectPage],
  );
  // 单独打开: back to its own tab.
  const handleUndockArtifact = useCallback((id: string) => {
    setDock((cur) => (cur?.id === id ? null : cur));
    setArtifactTabs((cur) => activateArtifactTab(cur, id));
  }, []);
  const recentArtifact = useMemo(
    () => artifactTabs.tabs.find((t) => t.id === artifactTabs.recentId) ?? null,
    [artifactTabs.tabs, artifactTabs.recentId],
  );
  const pinned = usePinnedTerminals();
  // Keyed on terminals alone: reacting to the pins too would let two windows with different
  // views of a title rewrite each other forever.
  useEffect(() => {
    refreshPinnedTerminals(terminals);
  }, [terminals]);
  // The jump is defined further down, with the shelf and workspace handlers it needs.
  const jumpToPinnedRef = useRef<(terminalId: string) => void>(() => undefined);
  const handleJumpToPinned = useCallback((id: string) => jumpToPinnedRef.current(id), []);
  const handleUnpin = useCallback((id: string) => unpinTerminals([id]), []);
  // The terminal the workbench has focused (declared above as workspaceTerminal).
  const focusedPinId =
    workspaceTerminal && workspaceTerminal.machine_id === activeMachine?.id ? workspaceTerminal.id : null;
  const titlePins = useMemo(
    () => ({
      items: pinned.map((pin) => ({ pin, terminal: terminals.find((t) => t.id === pin.id) ?? null })),
      focusedId: focusedPinId,
      onJump: handleJumpToPinned,
      onUnpin: handleUnpin,
    }),
    [pinned, terminals, focusedPinId, handleJumpToPinned, handleUnpin],
  );
  const titleTabs = useMemo<TitleTabsProps>(
    () => ({
      pins: titlePins,
      page: !isCompact && artifactTabs.activeId ? { artifact: artifactTabs.activeId } : basePage,
      artifacts: artifactTabs.tabs.map((draft) => ({
        id: draft.id,
        title: draftDisplayTitle(draft),
        kind: extractStageArtifact(draft.content).kind,
        docked: dock?.id === draft.id,
      })),
      onSelectPage: selectPage,
      onSelectArtifact: handleSelectArtifactTab,
      onCloseArtifact: handleCloseArtifactTab,
    }),
    [titlePins, isCompact, artifactTabs, basePage, dock?.id, selectPage, handleSelectArtifactTab, handleCloseArtifactTab],
  );
  const dockedArtifact = useMemo(
    () => (dock ? (artifactTabs.tabs.find((t) => t.id === dock.id) ?? null) : null),
    [dock, artifactTabs.tabs],
  );
  // Tabs shown as their own page (a docked one lives in the rail instead).
  const artifactPages = useMemo(
    () => artifactTabs.tabs.filter((t) => t.id !== dock?.id),
    [artifactTabs.tabs, dock?.id],
  );
  // Status line / palette entry: the most recent Artifact's tab (or its docked rail, toggled).
  const handleToggleArtifactStage = useCallback(() => {
    if (!isCompact) {
      const id = artifactTabs.recentId;
      if (!id) return;
      if (dockRef.current?.id === id) {
        const opening = !dockRef.current.open;
        setDock({ id, open: opening });
        if (opening) {
          setArtifactTabs(showBasePage);
          if (todosDockedRef.current) setTodosOpen(false);
        }
        return;
      }
      setArtifactTabs((cur) => activateArtifactTab(cur, id));
      setDraftsOpen(false);
      return;
    }
    setArtifactOpen((open) => {
      const next = !open;
      if (next) {
        setDraftsOpen(false);
        if (todosDockedRef.current) setTodosOpen(false);
      }
      return next;
    });
  }, [isCompact, artifactTabs.recentId]);
  const handleArtifactDraftUpdated = useCallback((updated: DraftInfo) => {
    setActiveArtifact((cur) => (cur?.id === updated.id ? updated : cur));
    setArtifactTabs((cur) => updateArtifactTabDraft(cur, updated));
  }, []);
  const [todosFocusAddNonce, setTodosFocusAddNonce] = useState(0);
  const [todoCounts, setTodoCounts] = useState<TodoCounts>({
    inbox: 0,
    today: 0,
    overdue: 0,
    upcoming: 0,
    open: 0,
    done_today: 0,
  });
  const [draftsCount, setDraftsCount] = useState(0);
  const [shelvedIds, setShelvedIds] = useState<Set<string>>(() => {
    try {
      const raw = window.localStorage.getItem("offdesk:shelf");
      const arr = raw ? (JSON.parse(raw) as string[]) : [];
      return new Set(Array.isArray(arr) ? arr : []);
    } catch {
      return new Set();
    }
  });
  const persistShelf = useCallback((next: Set<string>) => {
    try {
      window.localStorage.setItem("offdesk:shelf", JSON.stringify(Array.from(next)));
    } catch {
      /* ignore */
    }
  }, []);
  const handleShelfTerminal = useCallback(
    (terminal: TerminalInfo) => {
      setShelvedIds((prev) => {
        const next = new Set(prev);
        next.add(terminal.id);
        persistShelf(next);
        return next;
      });
    },
    [persistShelf],
  );
  const handleUnshelfTerminal = useCallback(
    (terminalId: string) => {
      setShelvedIds((prev) => {
        if (!prev.has(terminalId)) return prev;
        const next = new Set(prev);
        next.delete(terminalId);
        persistShelf(next);
        return next;
      });
      handleZoomTerminal(terminalId);
    },
    [persistShelf, handleZoomTerminal],
  );
  const handleRestoreAllShelf = useCallback(() => {
    setShelvedIds(() => {
      const empty = new Set<string>();
      persistShelf(empty);
      return empty;
    });
  }, [persistShelf]);

  const applyStagePreset = useCallback(
    (preset: "focus" | "split" | "grid") => {
      if (!activeMachine || !workspaceTerminal) return;
      const activeGroup = tabGroups.find((g) =>
        collectPaneTerminalIds(g.root).includes(workspaceTerminal.id),
      );
      if (!activeGroup) return;
      const ids = collectPaneTerminalIds(activeGroup.root);
      if (ids.length === 0) return;
      let root: WorkspaceLayoutNode;
      if (preset === "focus" || ids.length === 1) {
        root = { type: "leaf", terminalId: workspaceTerminal.id };
      } else if (preset === "split" || ids.length === 2) {
        const other = ids.find((id) => id !== workspaceTerminal.id) ?? ids[0];
        root = {
          type: "split",
          direction: "horizontal",
          ratio: 0.5,
          first: { type: "leaf", terminalId: workspaceTerminal.id },
          second: { type: "leaf", terminalId: other },
        };
      } else {
        const ordered = [
          workspaceTerminal.id,
          ...ids.filter((id) => id !== workspaceTerminal.id),
        ].slice(0, 4);
        const top: WorkspaceLayoutNode = {
          type: "split",
          direction: "horizontal",
          ratio: 0.5,
          first: { type: "leaf", terminalId: ordered[0] },
          second: { type: "leaf", terminalId: ordered[1] },
        };
        const bottom: WorkspaceLayoutNode =
          ordered.length >= 4
            ? {
                type: "split",
                direction: "horizontal",
                ratio: 0.5,
                first: { type: "leaf", terminalId: ordered[2] },
                second: { type: "leaf", terminalId: ordered[3] },
              }
            : { type: "leaf", terminalId: ordered[2] };
        root = {
          type: "split",
          direction: "vertical",
          ratio: 0.5,
          first: top,
          second: bottom,
        };
      }
      void handleSaveWorkspaceLayout(activeMachine.id, activeGroup.id, root);
    },
    [activeMachine, workspaceTerminal, tabGroups, handleSaveWorkspaceLayout],
  );

  const handleSendDraftToTerminal = useCallback(
    (content: string) => {
      if (!workspaceTerminal || !deviceId || !content) return;
      const ws = openSocket(
        terminalWsUrl(workspaceTerminal.machine_id, workspaceTerminal.id, deviceId),
      );
      ws.binaryType = "arraybuffer";
      let sent = false;
      const closeSoon = window.setTimeout(() => ws.close(), 6000);
      ws.onmessage = (event) => {
        if (typeof event.data === "string" || sent) return;
        sent = true;
        try {
          ws.send(JSON.stringify({ type: "command_input", data: content }));
        } catch {
          /* ignore */
        }
        window.setTimeout(() => {
          window.clearTimeout(closeSoon);
          ws.close();
        }, 250);
      };
      ws.onerror = () => {
        window.clearTimeout(closeSoon);
        ws.close();
      };
    },
    [workspaceTerminal, deviceId],
  );

  const canvasPrefixActionsRef = useRef<
    Partial<Record<PrefixActionId, () => void>>
  >({});
  canvasPrefixActionsRef.current = {
    newTerminal: isActiveController
      ? () => void handleNewTerminalFromHeader()
      : undefined,
    cheatSheet: () => setCheatSheetOpen((open) => !open),
    // ⌃B w opens the palette pre-filtered to tab rows, ⌃B s to host rows,
    // ⌃B k to the full palette.
    sessionSwitcher: () => openPalette("tabs"),
    switchHost: () => openPalette("hosts"),
    commandPalette: () => openPalette("all"),
    // TODO(phase 3+): copy mode. Registered as a no-op so armed + key is
    // swallowed, not typed.
    copyMode: () => {},
  };

  useEffect(() => {
    for (const action of CANVAS_PREFIX_ACTIONS) {
      prefixKeyRef.current.setActionHandler(action, () =>
        canvasPrefixActionsRef.current[action]?.(),
      );
    }
    return () => {
      for (const action of CANVAS_PREFIX_ACTIONS) {
        prefixKeyRef.current.clearActionHandler(action);
      }
    };
  }, []);

  // Track MRU terminal & machine visit history for instant back-and-forth
  // switching (Cmd+J / Ctrl+Shift+J), MRU ordering in the Quick Switcher,
  // and cross-machine keep-alive.
  const mruTerminalIdsRef = useRef<string[]>([]);
  const lastTrackedTerminalIdRef = useRef<string | null>(null);
  if (
    workspaceTerminal?.id &&
    workspaceTerminal.id !== lastTrackedTerminalIdRef.current
  ) {
    lastTrackedTerminalIdRef.current = workspaceTerminal.id;
    mruTerminalIdsRef.current = [
      workspaceTerminal.id,
      ...mruTerminalIdsRef.current.filter((id) => id !== workspaceTerminal.id),
    ].slice(0, 64);
  }
  const recentMachineIdsRef = useRef<string[]>([]);
  const lastTrackedMachineIdRef = useRef<string | null>(null);
  if (
    activeMachine?.id &&
    activeMachine.id !== lastTrackedMachineIdRef.current
  ) {
    lastTrackedMachineIdRef.current = activeMachine.id;
    recentMachineIdsRef.current = [
      activeMachine.id,
      ...recentMachineIdsRef.current.filter((id) => id !== activeMachine.id),
    ].slice(0, 2);
  }
  const mountedDesktopMachineIds = useMemo(() => {
    if (isCompact || !activeMachine?.id) return [];
    const ids: string[] = [];
    for (const id of [activeMachine.id, ...recentMachineIdsRef.current]) {
      if (ids.length >= 2) break;
      if (ids.includes(id)) continue;
      if (terminals.some((t) => t.machine_id === id)) {
        ids.push(id);
      }
    }
    return ids;
  }, [isCompact, activeMachine?.id, terminals]);

  const handleSwitchToTerminal = useCallback(
    (target: TerminalInfo) => {
      if (target.machine_id !== activeMachine?.id) {
        setActiveMachineId(target.machine_id);
        handleZoomTerminal(target.id);
      } else {
        const handled = workspaceCommandsRef.current.selectTerminal?.(target.id);
        if (!handled) {
          handleZoomTerminal(target.id);
        }
      }
    },
    [activeMachine?.id, handleZoomTerminal],
  );

  const handleLastTerminal = useCallback(() => {
    const currentId = workspaceTerminal?.id ?? null;
    const prevId = mruTerminalIdsRef.current.find(
      (id) => id !== currentId && terminals.some((t) => t.id === id),
    );
    if (!prevId) return;
    const target = terminals.find((t) => t.id === prevId);
    if (target) handleSwitchToTerminal(target);
  }, [workspaceTerminal?.id, terminals, handleSwitchToTerminal]);

  const handleNextWaitingTerminal = useCallback(() => {
    const waiting = terminals
      .filter((t) => t.reachable && Boolean(t.attention))
      .sort((a, b) => a.id.localeCompare(b.id));
    if (waiting.length === 0) return;
    const currentId = workspaceTerminal?.id ?? null;
    const idx = waiting.findIndex((t) => t.id === currentId);
    const next = waiting[(idx + 1) % waiting.length];
    if (next) handleSwitchToTerminal(next);
  }, [terminals, workspaceTerminal?.id, handleSwitchToTerminal]);

  useEffect(() => {
    if (isCompact) return;
    const onKeydown = (event: KeyboardEvent) => {
      const key = event.key.toLowerCase();
      // Direct power-user shortcuts that never collide with terminal Ctrl+K / Ctrl+J / Ctrl+A:
      // - Cmd+K (macOS) or Ctrl+Shift+K: Quick Switcher / Command Palette
      // - Cmd+J (macOS) or Ctrl+Shift+J: Last terminal (MRU back-and-forth)
      // - Cmd+Shift+A (macOS) or Ctrl+Shift+A: Next waiting agent terminal
      const isCmdOnly = event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey;
      const isCtrlShift = event.ctrlKey && event.shiftKey && !event.metaKey && !event.altKey;
      const isCmdShift = event.metaKey && event.shiftKey && !event.ctrlKey && !event.altKey;
      if ((isCmdOnly || isCtrlShift) && key === "k") {
        event.preventDefault();
        event.stopPropagation();
        setPaletteState((current) =>
          current.open ? { ...current, open: false } : { open: true, filter: "all" },
        );
        return;
      }
      if ((isCmdOnly || isCtrlShift) && key === "j") {
        event.preventDefault();
        event.stopPropagation();
        handleLastTerminal();
        return;
      }
      if ((isCmdShift || isCtrlShift) && key === "a") {
        event.preventDefault();
        event.stopPropagation();
        handleNextWaitingTerminal();
        return;
      }
      if ((isCmdShift || isCtrlShift) && key === "d") {
        event.preventDefault();
        event.stopPropagation();
        setDraftsOpen(true);
        setDraftsFocusComposerNonce((n) => n + 1);
        return;
      }
      if ((isCmdShift || isCtrlShift) && key === "l") {
        event.preventDefault();
        event.stopPropagation();
        setTodosOpen(true);
        setTodosFocusAddNonce((n) => n + 1);
        return;
      }
      const insideTerminal =
        event.target instanceof Element &&
        Boolean(event.target.closest("[data-testid='native-terminal-view']"));
      if (!insideTerminal && isEditableShortcutTarget(event.target)) return;
      const result = prefixKeyRef.current.handleKeydown(event);
      if (result.type === "pass") return;
      event.preventDefault();
      event.stopPropagation();
    };
    window.addEventListener("keydown", onKeydown);
    return () => window.removeEventListener("keydown", onKeydown);
  }, [isCompact, handleLastTerminal, handleNextWaitingTerminal]);

  // Esc unzooms the expanded view, unless focus is inside xterm (which needs
  // Esc for its own bindings — the expanded overlay handles that case).
  // Compact chrome has no overlay to dismiss.
  useEffect(() => {
    if (isCompact || !layout.zoomedTerminalId) return;
    const onKey = (e: KeyboardEvent) => {
      if (
        e.key === "Escape" &&
        !e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey
      ) {
        const target = e.target as HTMLElement | null;
        if (target?.closest("[data-testid='native-terminal-view']")) return;
        dispatchLayout({ type: "UNZOOM" });
        pushScreenHistory(window.location.pathname);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isCompact, layout.zoomedTerminalId]);

  // ---- render ----

  const scopeLabel = useMemo(() => {
    if (layout.selectedWorkpathId === "all" || !activeMachine) return "All";
    return (
      bookmarks.find(
        (b) =>
          b.id === layout.selectedWorkpathId && b.machine_id === activeMachine.id,
      )?.label ?? "All"
    );
  }, [layout.selectedWorkpathId, activeMachine, bookmarks]);

  // Command palette rows, in the spec's fixed order. Workspace-owned actions
  // (splits, tab selection) go through the workspace command channel.
  const paletteRows = useMemo<PaletteRow[]>(() => {
    if (!paletteState.open) return EMPTY_PALETTE_ROWS;
    const bindings = loadPrefixBindings();
    const otherOnlineMachines = machines.filter(
      (machine) =>
        machine.id !== activeMachine?.id && Boolean(machineOnline[machine.id]),
    );
    const machinesById = new Map(machines.map((m) => [m.id, m]));
    const groupByTerminalId = new Map<string, string>();
    for (const group of tabGroups) {
      for (const id of collectPaneTerminalIds(group.root)) {
        groupByTerminalId.set(id, group.id);
      }
    }
    const mruRank = new Map(
      mruTerminalIdsRef.current.map((id, index) => [id, index]),
    );
    const sortedTerminals = [...terminals].sort((a, b) => {
      const aWait = a.reachable && Boolean(a.attention) ? 1 : 0;
      const bWait = b.reachable && Boolean(b.attention) ? 1 : 0;
      if (aWait !== bWait) return bWait - aWait;
      const aRank = mruRank.get(a.id) ?? Number.MAX_SAFE_INTEGER;
      const bRank = mruRank.get(b.id) ?? Number.MAX_SAFE_INTEGER;
      if (aRank !== bRank) return aRank - bRank;
      return (b.last_activity_ms ?? 0) - (a.last_activity_ms ?? 0);
    });
    const waitingCount = terminals.filter(
      (t) => t.reachable && Boolean(t.attention),
    ).length;
    const hasPreviousTerminal = mruTerminalIdsRef.current.some(
      (id) => id !== workspaceTerminal?.id && terminals.some((t) => t.id === id),
    );
    return [
      {
        id: "last-terminal",
        section: "actions",
        label: "last terminal",
        keywords: "previous back mru switch toggle",
        hint: "⌘J / ⌃⇧J",
        disabled: !hasPreviousTerminal,
        action: () => handleLastTerminal(),
      },
      {
        id: "next-waiting-agent",
        section: "actions",
        label: "next waiting agent",
        keywords: "attention confirmation approval agent jump",
        meta: waitingCount > 0 ? `${waitingCount} waiting` : undefined,
        waiting: waitingCount > 0,
        hint: "⌘⇧A / ⌃⇧A",
        disabled: waitingCount === 0,
        action: () => handleNextWaitingTerminal(),
      },
      ...sortedTerminals.map((term): PaletteRow => {
        const machineName = machinesById.get(term.machine_id)?.name ?? "";
        const folder = labelFromCwd(term.cwd);
        const groupId =
          term.machine_id === activeMachine?.id
            ? groupByTerminalId.get(term.id)
            : undefined;
        return {
          id: `terminal-${term.id}`,
          section: "terminals",
          label: displayTerminalTitle(term),
          meta:
            machines.length > 1 && machineName
              ? `${folder} · ${machineName}`
              : folder,
          opener:
            term.opened_by?.label ?? (term.opened_by ? "" : undefined),
          waiting: Boolean(term.reachable && term.attention),
          keywords: `${term.cwd} ${machineName} ${term.opened_by?.label ?? ""} ${term.attention ? "waiting attention" : ""}`,
          onHighlight: groupId
            ? () => workspaceCommandsRef.current.prewarmGroup?.(groupId)
            : undefined,
          action: () => handleSwitchToTerminal(term),
        };
      }),
      {
        id: "new-terminal",
        section: "actions",
        label: "new terminal",
        hint: formatPrefixBinding("newTerminal", bindings),
        disabled: !isActiveController,
        action: () => void handleNewTerminalFromHeader(),
      },
      {
        id: "new-tab",
        section: "actions",
        label: "new tab",
        keywords: "group workspace tab",
        disabled: !isActiveController,
        action: () => void handleNewGroup(),
      },
      {
        id: "split-right",
        section: "actions",
        label: "split right",
        hint: formatPrefixBinding("splitRight", bindings),
        disabled: !isActiveController,
        action: () =>
          workspaceCommandsRef.current.runPrefixAction?.("splitRight"),
      },
      {
        id: "split-down",
        section: "actions",
        label: "split down",
        hint: formatPrefixBinding("splitDown", bindings),
        disabled: !isActiveController,
        action: () =>
          workspaceCommandsRef.current.runPrefixAction?.("splitDown"),
      },
      {
        id: "rotate-layout",
        section: "actions",
        label: "rotate layout",
        hint: formatPrefixBinding("rotateLayout", bindings),
        disabled: !isActiveController,
        action: () =>
          workspaceCommandsRef.current.runPrefixAction?.("rotateLayout"),
      },
      {
        id: "tile-panes",
        section: "actions",
        label: "tile panes",
        hint: formatPrefixBinding("tilePanes", bindings),
        disabled: !isActiveController,
        action: () =>
          workspaceCommandsRef.current.runPrefixAction?.("tilePanes"),
      },
      ...tabGroups.map((group, index): PaletteRow => {
        const tabAction = `selectTab${index + 1}` as PrefixActionId;
        const panes = collectPaneTerminalIds(group.root)
          .map((id) => scopedTerminalsById.get(id))
          .filter((t): t is TerminalInfo => Boolean(t));
        return {
          id: `tab-${group.id}`,
          section: "tabs",
          label: `${index}:${group.label}`,
          meta: [...new Set(panes.map(displayTerminalTitle))].join(" · ") || undefined,
          opener: panes.find((t) => t.opened_by)?.opened_by?.label ?? (panes.some((t) => t.opened_by) ? "" : undefined),
          keywords: `${group.label} ${group.cwd}`,
          hint:
            index < 9 ? formatPrefixBinding(tabAction, bindings) : undefined,
          onHighlight: () =>
            workspaceCommandsRef.current.prewarmGroup?.(group.id),
          action: () => workspaceCommandsRef.current.selectGroup?.(group.id),
        };
      }),
      ...otherOnlineMachines.map(
        (machine): PaletteRow => ({
          id: `host-${machine.id}`,
          section: "hosts",
          label: machine.name,
          meta: machine.os,
          online: true,
          keywords: machine.os,
          action: () => setActiveMachineId(machine.id),
        }),
      ),
      {
        id: "open-todos",
        section: "actions",
        label: "open todos (today)",
        keywords: "todos tasks today inbox checklist",
        meta: todoCounts.today > 0 ? `${todoCounts.today}` : undefined,
        action: () => setTodosOpen(true),
      },
      {
        id: "add-todo",
        section: "actions",
        label: "add todo",
        keywords: "todo task new add quick",
        hint: "⌘⇧L / ⌃⇧L",
        action: () => {
          setTodosOpen(true);
          setTodosFocusAddNonce((n) => n + 1);
        },
      },
      {
        id: "open-drafts",
        section: "actions",
        label: "open notes",
        keywords: "notes drafts memos flomo scratchpad",
        meta: draftsCount > 0 ? `${draftsCount}` : undefined,
        action: () => setDraftsOpen(true),
      },
      ...((isCompact ? activeArtifact : recentArtifact)
        ? [
            {
              id: "open-artifact-stage",
              section: "actions" as const,
              label: isCompact
                ? artifactOpen
                  ? "close artifact stage"
                  : "open artifact stage"
                : "open artifact tab",
              keywords: "artifact stage wireframe preview html svg mermaid",
              meta: (isCompact ? activeArtifact : recentArtifact)?.title || undefined,
              action: handleToggleArtifactStage,
            },
          ]
        : []),
      {
        id: "quick-memo",
        section: "actions",
        label: "quick memo",
        keywords: "draft memo note capture flomo write",
        hint: "⌘⇧D / ⌃⇧D",
        action: () => {
          setDraftsOpen(true);
          setDraftsFocusComposerNonce((n) => n + 1);
        },
      },
      {
        id: "browse-files",
        section: "actions",
        label: "browse files",
        keywords: "files browse download fetch",
        disabled: !activeMachine || !machineOnline[activeMachine.id],
        action: () => {
          if (activeMachine) handleOpenFiles(activeMachine.id);
        },
      },
      {
        id: "add-host",
        section: "actions",
        label: "add a machine",
        action: () => setAddMachineOpen(true),
      },
      {
        id: "reconnect",
        section: "actions",
        label: "reconnect",
        action: () => window.location.reload(),
      },
      {
        id: "settings",
        section: "actions",
        label: "settings",
        action: () => setShowSettings(true),
      },
      {
        id: "sign-out",
        section: "actions",
        label: "sign out",
        action: () => void logout(),
      },
    ];
  }, [
    paletteState.open,
    machines,
    activeMachine,
    terminals,
    tabGroups,
    isActiveController,
    handleNewTerminalFromHeader,
    handleNewGroup,
    handleOpenFiles,
    handleLastTerminal,
    handleNextWaitingTerminal,
    handleSwitchToTerminal,
    workspaceTerminal?.id,
    draftsCount,
    activeArtifact,
    recentArtifact,
    artifactOpen,
    handleToggleArtifactStage,
    isCompact,
    todoCounts.today,
    machineOnline,
    logout,
  ]);

  const handleOpenAddMachine = useCallback(() => setAddMachineOpen(true), []);
  const handleOpenPhone = useCallback(() => setPhoneOpen(true), []);
  // 「Bots」 reveals the sidebar Team section (opening the sidebar if hidden); the popover is
  // only the fallback where the sidebar can't be shown.
  const sidebarFitsRef = useRef(sidebarFits);
  sidebarFitsRef.current = sidebarFits;
  const sidebarShownRef = useRef(sidebarShown);
  sidebarShownRef.current = sidebarShown;
  const handleOpenChat = useCallback(() => {
    if (!sidebarFitsRef.current) {
      toggleTeamList();
      return;
    }
    closeTeamList();
    if (!sidebarShownRef.current) toggleSidebar();
    requestTeamReveal();
  }, [toggleSidebar]);

  // A Bot is a terminal: go to its tab, in chat view (a mounted pane is told through an event).
  const handleOpenBotTerminal = useCallback(
    (target: { id: string; machine_id: string }) => {
      requestTerminalViewMode(target.id, "chat");
      if (target.machine_id !== activeMachine?.id) setActiveMachineId(target.machine_id);
      if (target.machine_id === activeMachine?.id && workspaceCommandsRef.current.selectTerminal?.(target.id)) {
        return;
      }
      handleZoomTerminal(target.id);
    },
    [activeMachine?.id, handleZoomTerminal],
  );
  const handleOpenTeamBot = useCallback(
    (bot: TerminalBot) => {
      if (
        (bot.sleep_state === "hibernated" || bot.sleep_state === "wake_failed") &&
        bot.machine_online !== false
      ) {
        void wakeBot(bot.id)
          .then(() => refreshBots())
          .catch(() => undefined);
      }
      handleOpenBotTerminal({ id: bot.terminal_id, machine_id: bot.machine_id });
    },
    [handleOpenBotTerminal],
  );
  // 助理 › 查看终端: the workbench on this Bot's terminal, in raw terminal mode.
  const handleOpenBotTerminalRaw = useCallback(
    (bot: TerminalBot) => {
      selectPage("workbench");
      requestTerminalViewMode(bot.terminal_id, "terminal");
      if (bot.machine_id !== activeMachine?.id) setActiveMachineId(bot.machine_id);
      if (
        bot.machine_id === activeMachine?.id &&
        workspaceCommandsRef.current.selectTerminal?.(bot.terminal_id)
      ) {
        return;
      }
      handleZoomTerminal(bot.terminal_id);
    },
    [activeMachine?.id, handleZoomTerminal, selectPage],
  );
  // Create dialog: take the lease, then bring the freshly started terminal and its tab in.
  const handleEnsureBotControl = useCallback(
    async (machineId: string) => {
      if (!isMachineController(machineId)) await handleRequestControl(machineId);
    },
    [isMachineController, handleRequestControl],
  );
  const handleBotTerminalStarted = useCallback(
    async (terminal: TerminalInfo) => {
      setBrowserState((prev) => ({
        ...prev,
        terminals: upsertTerminalInfo(prev.terminals, terminal),
      }));
      try {
        const groups = await listWorkspaceGroups(terminal.machine_id);
        setBrowserState((prev) => ({
          ...prev,
          workspaceGroups: replaceMachineWorkspaceGroups(
            prev.workspaceGroups,
            terminal.machine_id,
            groups,
          ),
        }));
      } catch {
        /* the workspace_group_created event still fills the tab in */
      }
    },
    [],
  );
  const handleOpenSettings = useCallback(() => setShowSettings(true), []);
  const handleOpenDrafts = useCallback(() => setDraftsOpen(true), []);
  const handleOpenTodos = useCallback(() => {
    setTodosOpen(true);
    if (todosDockedRef.current) {
      setArtifactOpen(false);
      setDock((cur) => (cur ? { ...cur, open: false } : cur));
    }
  }, []);
  const handleOpenArtifactInNotes = useCallback((draftId: string) => {
    setOpenDraftRequest({ id: draftId, nonce: Date.now() });
    setDraftsOpen(true);
  }, []);
  const handleToggleTodosDock = useCallback(() => {
    setTodosDocked((cur) => {
      const next = !cur;
      if (next) {
        setArtifactOpen(false);
        setDock((d) => (d ? { ...d, open: false } : d));
      }
      try {
        window.localStorage.setItem("offdesk:todos-docked", String(next));
      } catch {
        // ignore
      }
      return next;
    });
  }, []);
  const handleOpenLinkedDraft = useCallback((draftId: string) => {
    setOpenDraftRequest({ id: draftId, nonce: Date.now() });
    setDraftsOpen(true);
    setTodosOpen((open) => (todosDocked ? open : false));
  }, [todosDocked]);
  const handleCloseBrowserSurface = useCallback(
    () => setBrowserOverlayOpen(false),
    [setBrowserOverlayOpen],
  );
  const handleSelectGroupFromChrome = useCallback(
    (groupId: string) => workspaceCommandsRef.current.selectGroup?.(groupId),
    [],
  );
  const shelvedIdsRef = useRef(shelvedIds);
  shelvedIdsRef.current = shelvedIds;
  const handleSelectSidebarTerminal = useCallback(
    (id: string) => {
      if (shelvedIdsRef.current.has(id)) {
        handleUnshelfTerminal(id);
      } else {
        handleSelectSessionTerminal(id);
      }
    },
    [handleUnshelfTerminal, handleSelectSessionTerminal],
  );
  // A pinned title-bar terminal: workbench page, its machine, its tab's Space, then the pane.
  const [pinJump, setPinJump] = useState<{ terminalId: string } | null>(null);
  jumpToPinnedRef.current = (id) => {
    const target = terminals.find((t) => t.id === id);
    // Its machine is not loaded: the pin is shown dimmed and there is nowhere to go yet.
    if (!target) return;
    selectPage("workbench");
    // Same rule as the tab strip: a tab's Space, or Default for a terminal without a tab.
    // TerminalWorkspace holds every tab of the machine, so the Space never limits the select.
    const spaceId =
      workspaceGroups.find(
        (g) => g.id === target.workspace_group_id && g.machine_id === target.machine_id,
      )?.space_id ?? null;
    if (spaceId !== activeSpaceId) setActiveSpaceId(spaceId);
    const otherMachine = target.machine_id !== activeMachine?.id;
    if (otherMachine) setActiveMachineId(target.machine_id);
    if (shelvedIdsRef.current.has(id)) handleUnshelfTerminal(id);
    else if (otherMachine) handleZoomTerminal(id);
    else if (workspaceTerminal?.id !== id) handleSelectSessionTerminal(id);
    setPinJump({ terminalId: id });
  };
  // Runs after the commit that switched page / machine, when the target machine's workspace owns
  // the command channel (child effects run first).
  useEffect(() => {
    if (pinJump) workspaceCommandsRef.current.focusTerminal?.(pinJump.terminalId);
  }, [pinJump]);
  // The Artifact page's rail: picking a terminal there goes to the workbench on it.
  const handleSelectArtifactRailTerminal = useCallback(
    (id: string) => {
      handleSelectSidebarTerminal(id);
      selectPage("workbench");
    },
    [handleSelectSidebarTerminal, selectPage],
  );
  const sidebarMachineProps = useMemo(
    () => ({
      machines,
      activeMachineId,
      controlLeases,
      deviceId,
      terminals,
      onSelectMachine: setActiveMachineId,
      onAddMachine: handleOpenAddMachine,
      onRemoveHost: handleRemoveHost,
    }),
    [
      machines,
      activeMachineId,
      controlLeases,
      deviceId,
      terminals,
      handleOpenAddMachine,
      handleRemoveHost,
    ],
  );
  const sidebarPanelsProps = useMemo(
    () => ({
      filesButton: filesButtonProps,
      onToggleFiles: handleToggleFiles,
      browserButton: browserButtonProps,
      onToggleBrowser: handleToggleBrowserOverlay,
      onOpenPhone: handleOpenPhone,
      onOpenChat: handleOpenChat,
      onOpenTodos: handleOpenTodos,
      todosTodayCount: todoCounts.today,
      todosOpen,
      onOpenSettings: handleOpenSettings,
    }),
    [
      filesButtonProps,
      handleToggleFiles,
      browserButtonProps,
      handleToggleBrowserOverlay,
      handleOpenPhone,
      handleOpenChat,
      handleOpenTodos,
      todoCounts.today,
      todosOpen,
      handleOpenSettings,
    ],
  );
  const mountedDesktopMachineSlices = useMemo(() => {
    if (mountedDesktopMachineIds.length <= 1) return [];
    return mountedDesktopMachineIds.map((machineId) => {
      const isCurrent = machineId === activeMachine?.id;
      const mTerminals = isCurrent
        ? scopedTerminals
        : terminals.filter((t) => t.machine_id === machineId);
      const mGroups = isCurrent
        ? activeMachineWorkspaceGroups
        : workspaceGroups.filter((g) => g.machine_id === machineId);
      const mLayouts = isCurrent
        ? activeMachineWorkspaceLayouts
        : workspaceLayouts.filter((l) => l.machine_id === machineId);
      return { machineId, isCurrent, mTerminals, mGroups, mLayouts };
    });
  }, [
    mountedDesktopMachineIds,
    activeMachine?.id,
    scopedTerminals,
    terminals,
    activeMachineWorkspaceGroups,
    workspaceGroups,
    activeMachineWorkspaceLayouts,
    workspaceLayouts,
  ]);

  return (
    <OpenDirectoryContext.Provider value={handleOpenDirectory}>
    <ViewOnlyUnlockContext.Provider value={handleDisengageViewOnly}>
    <div
      data-testid="terminal-canvas"
      style={
        embedded
          ? {
              position: "relative",
              display: "flex",
              flexDirection: "column",
              height: "100%",
              width: "100%",
              minWidth: 0,
              minHeight: 0,
              overflow: "hidden",
              background: colors.bg0,
            }
          : {
              // iOS can pan the visual viewport while focusing ANY field. Anchor
              // the app chrome to its visible top, not the scrolled document. Keep
              // deliberate pinch zoom independent of keyboard layout changes.
              position: "fixed",
              top: viewport && Math.abs(viewport.scale - 1) < 0.01 ? viewport.offsetTop : 0,
              left: 0,
              display: "flex",
              flexDirection: "column",
              height: rootHeight,
              width: "100vw",
              overflow: "hidden",
              background: colors.bg0,
            }
      }
    >
      {!embedded && (
        <AppTitleBar
          isMobile={isCompact}
          onOpenSettings={machines.length === 0 ? () => setShowSettings(true) : undefined}
          tabs={!isCompact && !showSettings && firstBootstrapSettled && machines.length > 0 ? titleTabs : undefined}
        />
      )}

      <TerminalPreviewMuxProvider deviceId={deviceId}>
        <div
          style={{
            display: "flex",
            flex: 1,
            overflow: "hidden",
            position: "relative",
          }}
        >
          {showSettings ? (
            <Suspense fallback={<LazyLoadingFallback />}>
              <SettingsPage onClose={() => setShowSettings(false)} />
            </Suspense>
          ) : !firstBootstrapSettled ? (
            <BootScreen step="hub" />
          ) : machines.length === 0 ? (
            <Suspense fallback={<LazyLoadingFallback />}>
              <EmptyMachinesView onOpenSettings={() => setShowSettings(true)} />
            </Suspense>
          ) : isCompact ? (
            <>
            <AssistantFirstLaunch
              enabled={storedPage === null && autoPage === null}
              activeSpaceId={activeSpaceId}
              onOpenAssistant={() => setAutoPage("assistant")}
            />
            <LiveMobileWorkbench
              onOpenAssistant={() => selectPage("assistant")}
              resumeNotice={showHandoffBanner ? <HandoffBanner isMobile inline onDone={hideHandoffBanner} /> : null}
              machines={machines}
              activeMachineId={activeMachineId}
              controlLeases={controlLeases}
              deviceId={deviceId}
              terminals={terminals}
              groups={tabGroups}
              activeTerminalId={workspaceTerminal?.id ?? null}
              browsers={scopedAgentBrowsers}
              agentRuns={browserState.agentRuns}
              browserButton={browserButtonProps}
              browserSurfaceOpen={browserOverlayOpen}
              selectedBrowserId={
                activeMachine
                  ? (rememberedBrowserIds[activeMachine.id] ?? null)
                  : null
              }
              onToggleBrowser={handleToggleBrowserOverlay}
              onOpenBrowser={handleOpenBrowserTab}
              onSelectBrowser={handleSelectOverlayBrowser}
              onCloseBrowserSurface={handleCloseBrowserSurface}
              filesButton={filesButtonProps}
              onToggleFiles={handleToggleFiles}
              onOpenTodos={handleOpenTodos}
              todosTodayCount={todoCounts.today}
              todosOverdueCount={todoCounts.overdue}
              onOpenDrafts={handleOpenDrafts}
              draftsCount={draftsCount}
              filesSurface={
                filesState && filesMachine ? (
                  <FileBrowserMobileSurface
                    machineId={filesMachine.id}
                    machineName={filesMachine.name}
                    homeDir={filesMachine.home_dir}
                    startPath={filesState.startPath}
                    canEdit={!viewOnlyLocked}
                    terminalCwds={filesTerminalCwds}
                    onOpenTerminal={
                      isMachineController(filesMachine.id)
                        ? (cwd) => {
                            void handleCreateTerminal(filesMachine.id, cwd).catch((err) => {
                              showWorkspaceToast(
                                `Could not open a terminal: ${err instanceof Error ? err.message : String(err)}`,
                              );
                            });
                          }
                        : undefined
                    }
                    onClose={handleCloseFiles}
                  />
                ) : null
              }
              canCreateTerminal={isActiveController}
              canSendAttention={(machineId) => !eventsReconnecting && canTypeOnMachine(machineId)}
              onPickTerminal={handleZoomTerminal}
              onSelectGroup={(groupId) =>
                workspaceCommandsRef.current.selectGroup?.(groupId)
              }
              onNewTerminal={handleMobileNewTerminal}
              onCloseTerminal={handleMobileCloseTerminal}
              onRenameTerminal={handleRenameTerminal}
              onNewGroup={handleNewGroupClick}
              onRenameGroup={handleRenameGroup}
              onDeleteGroup={handleDeleteGroup}
              onReorderGroups={handleRequestWorkspaceGroupReorder}
              onMoveTerminal={handleMoveTerminalToWorkspace}
              spaces={spaces}
              activeSpaceId={activeSpaceId}
              onSelectSpace={setActiveSpaceId}
              onOpenSpaceModal={handleOpenSpaceModal}
              onMoveGroupToSpace={handleMoveGroupToSpace}
              onSelectMachine={setActiveMachineId}
              onAddMachine={() => setAddMachineOpen(true)}
              onRemoveHost={handleRemoveHost}
              onRequestControl={handleRequestControl}
              viewOnlyLocked={viewOnlyLocked}
              onEngageViewOnly={handleEngageViewOnly}
              onDisengageViewOnly={handleDisengageViewOnly}
              onOpenSettings={() => setShowSettings(true)}
            >
              {scopedTerminals.length > 0 && workspaceTerminal?.machine_id === activeMachine?.id && workspaceTerminal ? (
                <TerminalWorkspace
                  key={workspaceTerminal.machine_id}
                  terminal={workspaceTerminal}
                  siblings={scopedTerminals}
                  workspaceGroups={activeMachineWorkspaceGroups}
                  workspaceLayouts={activeMachineWorkspaceLayouts}
                  isController={isMachineController(workspaceTerminal.machine_id)}
                  canType={canTypeOnMachine(workspaceTerminal.machine_id)}
                  eventsReconnecting={eventsReconnecting}
                  deviceId={deviceId ?? ""}
                  isCompact
                  isTouch={isTouch}
                  onPick={handleZoomTerminal}
                  onDestroy={handleDestroyTerminal}
                  onSplit={handleSplitWorkspacePane}
                  onCreatePane={handleCreateWorkspacePane}
                  onReorderGroups={handleReorderWorkspaceGroups}
                  onSaveWorkspaceLayout={handleSaveWorkspaceLayout}
                  onAssignGroup={handleAssignWorkspaceGroup}
                  onPromoteGroup={handlePromoteWorkspaceGroup}
                  onRequestControl={handleRequestControl}
                  onReleaseControl={handleReleaseControl}
                  commandsRef={workspaceCommandsRef}
                  onActiveGroupChange={setActiveGroupId}
                  onActivePaneReady={liftBootCover}
                  compactCover={
                    bootCoverVisible ? (
                      <BootScreen
                        step="terminal"
                        overlay
                        leaving={bootCover === "leaving"}
                        onLeft={() => setBootCover("gone")}
                      />
                    ) : null
                  }
                />
              ) : null}
            </LiveMobileWorkbench>
            {page === "assistant" && (
              <div
                data-testid="assistant-surface"
                style={{ position: "absolute", inset: 0, zIndex: 45, display: "flex", background: colors.bg0 }}
              >
                <AssistantPage
                  phone
                  onOpenTodos={handleOpenTodos}
                  todosCount={todoCounts.today}
                  todosOverdue={todoCounts.overdue > 0}
                  spaces={spaces}
                  activeSpaceId={activeSpaceId}
                  onSelectSpace={setActiveSpaceId}
                  terminals={terminals}
                  deviceId={deviceId}
                  machineIds={[
                    ...machines.filter((m) => m.id === activeMachine?.id && machineOnline[m.id]),
                    ...machines.filter((m) => m.id !== activeMachine?.id && machineOnline[m.id]),
                  ].map((m) => m.id)}
                  machineNames={Object.fromEntries(machines.map((m) => [m.id, m.name]))}
                  ensureControl={handleEnsureBotControl}
                  onOpenTerminal={handleOpenBotTerminalRaw}
                  onOpenWorkbench={() => selectPage("workbench")}
                  onOpenSettings={handleOpenSettings}
                />
              </div>
            )}
            </>
          ) : (
            <KeyBarSlotProvider>
              <div style={{ flex: 1, display: "flex", minWidth: 0, minHeight: 0, position: "relative" }}>
              <AssistantFirstLaunch
                enabled={storedPage === null && autoPage === null && !isCompact}
                activeSpaceId={activeSpaceId}
                onOpenAssistant={() => setAutoPage("assistant")}
              />
              {/* While 助理 or an Artifact page is up the workbench keeps its size underneath but takes no focus or keys. */}
              <div
                inert={page !== "workbench" ? true : undefined}
                style={{ display: "contents" }}
              >
              {sessionsSidebar?.shown && (
                <SessionsSidebar
                  placement="sidebar"
                  machineName={activeMachine?.name ?? ""}
                  groups={tabGroups}
                  terminalsById={scopedTerminalsById}
                  activeTerminalId={workspaceTerminal?.id ?? null}
                  canManage={isActiveController}
                  machine={sidebarMachineProps}
                  panels={sidebarPanelsProps}
                  onHide={toggleSidebar}
                  onSelectTerminal={handleSelectSidebarTerminal}
                  onNewGroup={handleNewGroupClick}
                  onNewTerminal={handleMobileNewTerminal}
                  onRenameGroup={handleRenameGroup}
                  onDeleteGroup={handleDeleteGroup}
                  onReorderGroups={handleRequestWorkspaceGroupReorder}
                  onReorderTerminal={handleRequestReorderPane}
                  onMoveTerminal={handleMoveTerminalToWorkspace}
                  onCloseTerminal={handleMobileCloseTerminal}
                  onRenameTerminal={handleRenameTerminal}
                  shelvedTerminalIds={shelvedIds}
                  onShelfTerminal={handleShelfTerminal}
                  spaces={spaces}
                  activeSpaceId={activeSpaceId}
                  onSelectSpace={setActiveSpaceId}
                  onOpenSpaceModal={handleOpenSpaceModal}
                  onMoveGroupToSpace={handleMoveGroupToSpace}
                  onOpenTeamBot={handleOpenTeamBot}
                />
              )}
              <main
                style={{
                  flex: 1,
                  display: "flex",
                  flexDirection: "column",
                  minWidth: 0,
                  background: colors.bg0,
                  // With no tab bar above them, the pane headers are the top
                  // row, as tall as the sidebar's.
                  ...(sessionsSidebar?.shown
                    ? ({ "--pane-header-height": "40px" } as CSSProperties)
                    : null),
                }}
              >
              {!sessionsSidebar?.shown && (
              <LiveTabBar
                groups={tabGroups}
                activeGroupId={activeGroupId}
                activeTerminalId={workspaceTerminal?.id ?? null}
                terminalsById={scopedTerminalsById}
                terminals={terminals}
                machines={machines}
                activeMachineId={activeMachineId}
                controlLeases={controlLeases}
                deviceId={deviceId}
                isController={isActiveController}
                isTouch={isTouch}
                onSelectGroup={handleSelectGroupFromChrome}
                onSelectTerminal={handleSelectSessionTerminal}
                onNewGroup={handleNewGroupClick}
                onNewTerminal={handleMobileNewTerminal}
                onCloseTerminal={handleMobileCloseTerminal}
                onMoveTerminal={handleMoveTerminalToWorkspace}
                onRenameGroup={handleRenameGroup}
                onDeleteGroup={handleDeleteGroup}
                onReorderGroups={handleRequestWorkspaceGroupReorder}
                onSelectMachine={setActiveMachineId}
                onAddMachine={handleOpenAddMachine}
                onOpenPhone={handleOpenPhone}
                onOpenSettings={handleOpenSettings}
                browserButton={browserButtonProps}
                onToggleBrowser={handleToggleBrowserOverlay}
                filesButton={filesButtonProps}
                onToggleFiles={handleToggleFiles}
                onRemoveHost={handleRemoveHost}
                sessionsSidebar={sessionsSidebar}
              />
              )}
              {!phoneHintDismissed && machines.length > 0 && (
                <div
                  data-testid="phone-hint"
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 12,
                    padding: "8px 16px",
                    borderBottom: `1px solid ${colors.lineSoft}`,
                    background: colors.bg0,
                    color: colors.fg2,
                    fontFamily: "var(--font-sans)",
                    fontSize: rem(13),
                    flexShrink: 0,
                  }}
                >
                  <span style={{ flex: 1 }}>
                    Your phone can open these same terminals. Scan a code,
                    nothing to type.
                  </span>
                  <Button kind="secondary" size="xs" onClick={() => setPhoneOpen(true)}>
                    show me
                  </Button>
                  <TextButton label="Dismiss" onClick={dismissPhoneHint}>
                    [x]
                  </TextButton>
                </div>
              )}

              <div style={{ flex: 1, minWidth: 0, minHeight: 0, display: "flex", flexDirection: "column", position: "relative" }}>
              {scopedTerminals.length === 0 ? (
                <EmptyState
                  scopeLabel={scopeLabel}
                  canCreate={isActiveController}
                  onTakeControl={activeMachine ? async () => {
                    await handleRequestControl(activeMachine.id);
                    updateViewOnlyLock(false);
                  } : undefined}
                  onNewTerminal={handleNewTerminalFromHeader}
                />
              ) : mountedDesktopMachineIds.length <= 1 ? (
                <TerminalWorkspace
                  key={workspaceTerminal!.machine_id}
                  terminal={workspaceTerminal!}
                  siblings={scopedTerminals}
                  workspaceGroups={activeMachineWorkspaceGroups}
                  workspaceLayouts={activeMachineWorkspaceLayouts}
                  isController={isMachineController(workspaceTerminal!.machine_id)}
                  canType={canTypeOnMachine(workspaceTerminal!.machine_id)}
                  eventsReconnecting={eventsReconnecting}
                  deviceId={deviceId ?? ""}
                  isCompact={isCompact}
                  isTouch={isTouch}
                  onPick={handleZoomTerminal}
                  onDestroy={handleDestroyTerminal}
                  onSplit={handleSplitWorkspacePane}
                  onCreatePane={handleCreateWorkspacePane}
                  onReorderGroups={handleReorderWorkspaceGroups}
                  onSaveWorkspaceLayout={handleSaveWorkspaceLayout}
                  onAssignGroup={handleAssignWorkspaceGroup}
                  onPromoteGroup={handlePromoteWorkspaceGroup}
                  onRequestControl={handleRequestControl}
                  onReleaseControl={handleReleaseControl}
                  commandsRef={workspaceCommandsRef}
                  onActiveGroupChange={setActiveGroupId}
                />
              ) : (
                mountedDesktopMachineSlices.map(({ machineId, isCurrent, mTerminals, mGroups, mLayouts }) => {
                  const mTerminal = isCurrent
                    ? workspaceTerminal!
                    : mTerminals[0];
                  if (!mTerminal) return null;
                  return (
                    <div
                      key={machineId}
                      inert={!isCurrent ? true : undefined}
                      aria-hidden={!isCurrent ? true : undefined}
                      style={{
                        position: "absolute",
                        inset: 0,
                        display: "flex",
                        flexDirection: "column",
                        visibility: isCurrent ? "visible" : "hidden",
                        pointerEvents: isCurrent ? "auto" : "none",
                        zIndex: isCurrent ? 1 : 0,
                      }}
                    >
                      <TerminalWorkspace
                        key={machineId}
                        terminal={mTerminal}
                        siblings={mTerminals}
                        workspaceGroups={mGroups}
                        workspaceLayouts={mLayouts}
                        isController={isMachineController(machineId)}
                        canType={canTypeOnMachine(machineId)}
                        eventsReconnecting={eventsReconnecting}
                        deviceId={deviceId ?? ""}
                        isCompact={isCompact}
                        isTouch={isTouch}
                        onPick={handleZoomTerminal}
                        onDestroy={handleDestroyTerminal}
                        onSplit={handleSplitWorkspacePane}
                        onCreatePane={handleCreateWorkspacePane}
                        onReorderGroups={handleReorderWorkspaceGroups}
                        onSaveWorkspaceLayout={handleSaveWorkspaceLayout}
                        onAssignGroup={handleAssignWorkspaceGroup}
                        onPromoteGroup={handlePromoteWorkspaceGroup}
                        onRequestControl={handleRequestControl}
                        onReleaseControl={handleReleaseControl}
                        commandsRef={isCurrent ? workspaceCommandsRef : undefined}
                        onActiveGroupChange={isCurrent ? setActiveGroupId : undefined}
                        isWorkspaceVisible={isCurrent}
                      />
                    </div>
                  );
                })
              )}
              </div>
              {/* Auto-hidden Background Shelf + 1-click Stage Layout Presets */}
              {(() => {
                const shelved = terminals
                  .filter((t) => shelvedIds.has(t.id) && (!activeMachine || t.machine_id === activeMachine.id))
                  .sort((a, b) => (a.attention === "confirmation" ? -1 : b.attention === "confirmation" ? 1 : 0));
                if (shelved.length === 0 && !workspaceTerminal) return null;
                return (
                  <div
                    data-testid="background-shelf-bar"
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 6,
                      padding: "4px 10px",
                      borderTop: "1px solid rgb(var(--color-border))",
                      background: "rgb(var(--color-bg-1))",
                      fontSize: 11.5,
                      overflowX: "auto",
                      flexShrink: 0,
                    }}
                  >
                    {workspaceTerminal && (
                      <div
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          gap: 4,
                          flexShrink: 0,
                          opacity: isActiveController ? 1 : 0.45,
                        }}
                      >
                        <span style={{ color: "rgb(var(--color-fg-3))", fontSize: 11 }}>stage</span>
                        {(
                          [
                            { id: "focus", label: "▢ Focus" },
                            { id: "split", label: "◫ Split" },
                            { id: "grid", label: "⊞ 2×2" },
                          ] as const
                        ).map((p) => (
                          <button
                            key={p.id}
                            type="button"
                            disabled={!isActiveController}
                            onClick={() => {
                              if (isActiveController) applyStagePreset(p.id);
                            }}
                            style={{
                              border: "1px solid rgb(var(--color-border))",
                              background: "transparent",
                              color: "rgb(var(--color-fg-2))",
                              borderRadius: 5,
                              padding: "1px 6px",
                              fontSize: 11,
                              cursor: isActiveController ? "pointer" : "default",
                            }}
                          >
                            {p.label}
                          </button>
                        ))}
                        <button
                          type="button"
                          disabled={!isActiveController}
                          onClick={() => {
                            if (isActiveController) handleShelfTerminal(workspaceTerminal);
                          }}
                          title="Minimize active terminal to background shelf (without killing)"
                          style={{
                            border: "1px solid rgb(var(--color-border))",
                            background: "transparent",
                            color: "rgb(var(--color-fg-2))",
                            borderRadius: 5,
                            padding: "1px 7px",
                            fontSize: 11,
                            cursor: isActiveController ? "pointer" : "default",
                          }}
                        >
                          — Shelf
                        </button>
                      </div>
                    )}
                    {shelved.length > 0 && (
                      <>
                        <span style={{ color: "rgb(var(--color-fg-3))", marginLeft: 4, flexShrink: 0 }}>
                          shelf ({shelved.length}):
                        </span>
                        {shelved.map((t) => {
                          const isWaiting = t.attention === "confirmation";
                          return (
                            <button
                              key={t.id}
                              type="button"
                              onClick={() => handleUnshelfTerminal(t.id)}
                              style={{
                                display: "inline-flex",
                                alignItems: "center",
                                gap: 5,
                                border: `1px solid ${isWaiting ? "#f59e0b" : "rgb(var(--color-border))"}`,
                                background: isWaiting ? "rgba(245,158,11,0.14)" : "rgb(var(--color-bg-0))",
                                color: isWaiting ? "#fbbf24" : "rgb(var(--color-fg-1))",
                                borderRadius: 999,
                                padding: "2px 9px",
                                fontSize: 11,
                                cursor: "pointer",
                                flexShrink: 0,
                              }}
                            >
                              {isWaiting && <span>●</span>}
                              <span>{displayTerminalTitle(t)}</span>
                            </button>
                          );
                        })}
                        <button
                          type="button"
                          onClick={handleRestoreAllShelf}
                          style={{
                            marginLeft: "auto",
                            border: "none",
                            background: "transparent",
                            color: "rgb(var(--color-fg-3))",
                            fontSize: 11,
                            cursor: "pointer",
                            flexShrink: 0,
                          }}
                        >
                          restore all
                        </button>
                      </>
                    )}
                  </div>
                );
              })()}
              <WorkspaceKeyBarSlot />
              <LiveWorkspaceStatusLine
                terminals={terminals}
                machines={machines}
                activeMachine={activeMachine ?? null}
                machineOnline={machineOnline}
                groups={tabGroups}
                isController={isActiveController}
                controllerDeviceId={activeMachine ? controlLeases[activeMachine.id] ?? null : null}
                viewOnlyLocked={viewOnlyLocked}
                prefixArmed={prefixKey.armed}
                deviceId={deviceId}
                canSend={(machineId) => !eventsReconnecting && canTypeOnMachine(machineId)}
                onOpenTerminal={(terminal) => {
                  setActiveMachineId(terminal.machine_id);
                  handleZoomTerminal(terminal.id);
                }}
                onRequestControl={() => {
                  if (activeMachine) void handleRequestControl(activeMachine.id);
                }}
                onEngageViewOnly={() => {
                  if (activeMachine) handleEngageViewOnly(activeMachine.id);
                }}
                onDisengageViewOnly={handleDisengageViewOnly}
                onOpenCommandPalette={() =>
                  setPaletteState({ open: true, filter: "all" })
                }
                onOpenTodos={handleOpenTodos}
                todosTodayCount={todoCounts.today}
                todosOverdueCount={todoCounts.overdue}
                onOpenArtifact={recentArtifact ? handleToggleArtifactStage : undefined}
                artifactOpen={
                  recentArtifact
                    ? dock?.id === recentArtifact.id
                      ? dock.open
                      : artifactTabs.activeId === recentArtifact.id
                    : false
                }
                artifactTitle={recentArtifact ? draftDisplayTitle(recentArtifact) : null}
                onOpenDrafts={() => setDraftsOpen(true)}
                draftsCount={draftsCount}
                browserWaiting={(() => {
                  const browser = scopedAgentBrowsers.find(browserNeedsPerson);
                  return browser && !browserOverlayOpen
                    ? { label: browserLabel(browser), reason: browser.handoff?.reason ?? "", open: () => handleOpenBrowserTab(browser.id) }
                    : null;
                })()}
                rttShownElsewhere={Boolean(sessionsSidebar?.shown)}
                floatNotices={draftsOpen || (todosOpen && !todosDocked)}
                activeSpaceId={activeSpaceId}
              />
              </main>
              <TodoDrawer
                open={todosOpen}
                docked={todosDocked}
                isCompact={false}
                defaultProjectGroup={
                  workspaceTerminal?.cwd
                    ?.replace(/\/+$/, "")
                    .split("/")
                    .filter(Boolean)
                    .slice(-1)[0] || "~"
                }
                spaces={spaces}
                activeSpaceId={activeSpaceId}
                focusQuickAddNonce={todosFocusAddNonce}
                onClose={() => setTodosOpen(false)}
                onToggleDock={handleToggleTodosDock}
                onOpenDraft={handleOpenLinkedDraft}
                onSendToTerminal={
                  workspaceTerminal && canTypeOnMachine(workspaceTerminal.machine_id)
                    ? handleSendDraftToTerminal
                    : undefined
                }
                onCountsChange={setTodoCounts}
              />
              <LedgerPanel
                placement="dock"
                spaces={spaces}
                activeSpaceId={activeSpaceId}
                onDockedChange={handleLedgerDockedChange}
                forceOverlay={page !== "workbench"}
              />
              {dockedArtifact && (
                <ArtifactStage
                  presentation="docked"
                  open={dock?.open ?? false}
                  draft={dockedArtifact}
                  isCompact={false}
                  activeMachineId={activeMachine?.id ?? null}
                  activeTerminalLabel={
                    workspaceTerminal ? displayTerminalTitle(workspaceTerminal) : null
                  }
                  onClose={() => setDock((cur) => (cur ? { ...cur, open: false } : cur))}
                  onUndock={() => handleUndockArtifact(dockedArtifact.id)}
                  onOpenInNotes={handleOpenArtifactInNotes}
                  onSendToTerminal={
                    workspaceTerminal && canTypeOnMachine(workspaceTerminal.machine_id)
                      ? handleSendDraftToTerminal
                      : undefined
                  }
                  onDraftUpdated={handleArtifactDraftUpdated}
                />
              )}
              </div>
              {/* Artifact pages: one overlay over the content area, like 助理. Every open Artifact
                  stays mounted (hidden when not current) so its preview keeps its state. */}
              {artifactPages.length > 0 && (
                <div
                  data-testid="artifact-surface"
                  data-active={artifactTabs.activeId && !isCompact ? "true" : "false"}
                  style={{
                    position: "absolute",
                    inset: 0,
                    zIndex: 20,
                    display: artifactTabs.activeId && !isCompact ? "flex" : "none",
                    background: colors.bg0,
                  }}
                >
                  {artifactTabs.activeId && (
                    <SessionsSidebar
                      placement="sidebar"
                      railOnly
                      machineName={activeMachine?.name ?? ""}
                      groups={tabGroups}
                      terminalsById={scopedTerminalsById}
                      activeTerminalId={workspaceTerminal?.id ?? null}
                      canManage={isActiveController}
                      panels={sidebarPanelsProps}
                      onHide={toggleSidebar}
                      onSelectTerminal={handleSelectArtifactRailTerminal}
                      onNewGroup={handleNewGroupClick}
                      onNewTerminal={handleMobileNewTerminal}
                      onRenameGroup={handleRenameGroup}
                      onDeleteGroup={handleDeleteGroup}
                      onReorderGroups={handleRequestWorkspaceGroupReorder}
                      onMoveTerminal={handleMoveTerminalToWorkspace}
                      onCloseTerminal={handleMobileCloseTerminal}
                      spaces={spaces}
                      activeSpaceId={activeSpaceId}
                      onSelectSpace={setActiveSpaceId}
                      onOpenSpaceModal={handleOpenSpaceModal}
                    />
                  )}
                  <div style={{ position: "relative", flex: 1, minWidth: 0, minHeight: 0 }}>
                    {artifactPages.map((draft) => (
                      <div
                        key={draft.id}
                        data-testid={`artifact-page-${draft.id}`}
                        data-current={artifactTabs.activeId === draft.id ? "true" : "false"}
                        style={{
                          position: "absolute",
                          inset: 0,
                          display: artifactTabs.activeId === draft.id ? "flex" : "none",
                          flexDirection: "column",
                        }}
                      >
                        <ArtifactStage
                          presentation="page"
                          open
                          draft={draft}
                          isCompact={false}
                          activeMachineId={activeMachine?.id ?? null}
                          activeTerminalLabel={
                            workspaceTerminal ? displayTerminalTitle(workspaceTerminal) : null
                          }
                          onClose={() => handleCloseArtifactTab(draft.id)}
                          onDock={() => handleDockArtifact(draft.id)}
                          onOpenInNotes={handleOpenArtifactInNotes}
                          onSendToTerminal={
                            workspaceTerminal && canTypeOnMachine(workspaceTerminal.machine_id)
                              ? handleSendDraftToTerminal
                              : undefined
                          }
                          onDraftUpdated={handleArtifactDraftUpdated}
                        />
                      </div>
                    ))}
                  </div>
                </div>
              )}
              {page === "assistant" && (
                <div
                  data-testid="assistant-surface"
                  style={{
                    position: "absolute",
                    inset: 0,
                    zIndex: 20,
                    display: "flex",
                    background: colors.bg0,
                  }}
                >
                  <SessionsSidebar
                    placement="sidebar"
                    railOnly
                    machineName={activeMachine?.name ?? ""}
                    groups={tabGroups}
                    terminalsById={scopedTerminalsById}
                    activeTerminalId={workspaceTerminal?.id ?? null}
                    canManage={isActiveController}
                    panels={sidebarPanelsProps}
                    onHide={toggleSidebar}
                    onSelectTerminal={handleSelectSidebarTerminal}
                    onNewGroup={handleNewGroupClick}
                    onNewTerminal={handleMobileNewTerminal}
                    onRenameGroup={handleRenameGroup}
                    onDeleteGroup={handleDeleteGroup}
                    onReorderGroups={handleRequestWorkspaceGroupReorder}
                    onMoveTerminal={handleMoveTerminalToWorkspace}
                    onCloseTerminal={handleMobileCloseTerminal}
                    spaces={spaces}
                    activeSpaceId={activeSpaceId}
                    onSelectSpace={setActiveSpaceId}
                    onOpenSpaceModal={handleOpenSpaceModal}
                  />
                  <AssistantPage
                    spaces={spaces}
                    activeSpaceId={activeSpaceId}
                    onSelectSpace={setActiveSpaceId}
                    terminals={terminals}
                    deviceId={deviceId}
                    machineIds={[
                      ...machines.filter((m) => m.id === activeMachine?.id && machineOnline[m.id]),
                      ...machines.filter((m) => m.id !== activeMachine?.id && machineOnline[m.id]),
                    ].map((m) => m.id)}
                    machineNames={Object.fromEntries(machines.map((m) => [m.id, m.name]))}
                    ensureControl={handleEnsureBotControl}
                    onOpenTerminal={handleOpenBotTerminalRaw}
                    onOpenWorkbench={() => selectPage("workbench")}
                    onOpenSettings={handleOpenSettings}
                  />
                </div>
              )}
              </div>
            </KeyBarSlotProvider>
          )}
          {/* The resume notice is about terminals; settings, files and the
              agent browser cover them, so it waits for the terminals. */}
          {showHandoffBanner && !isCompact && !showSettings && !filesState && !browserOverlayOpen && (
            <HandoffBanner
              isMobile={false}
              onDone={hideHandoffBanner}
            />
          )}
        </div>

        {!isCompact && (
          // Tauri updater toast — floating bottom-right mount, replaces the
          // deleted StatusBar's slot. Renders nothing outside Tauri.
          <div style={{
              position: "fixed",
              right: 16,
              // Sits above the mini browser window while that is shown.
              bottom: browserMini
                ? browserMiniBottom + MINI_TOTAL_HEIGHT + 8
                : isTouch
                  ? 96
                  : 50,
              zIndex: 55,
            }}>
            <UpdateNotification />
          </div>
        )}

        {addMachineOpen && (
          <MachineOnboardingDialog onClose={() => setAddMachineOpen(false)} />
        )}

        {phoneOpen && <MobileAppDialog onClose={() => setPhoneOpen(false)} />}

        {!isCompact && browserOverlayMode !== "closed" && activeMachine && (
          <AgentBrowserOverlay
            machineId={activeMachine.id}
            machineName={activeMachine.name}
            browsers={scopedAgentBrowsers}
            selectedId={rememberedBrowserIds[activeMachine.id] ?? null}
            deviceId={deviceId}
            terminals={terminals}
            activeTerminalId={workspaceTerminal?.id ?? null}
            onSelect={handleSelectOverlayBrowser}
            onClose={() => setBrowserOverlayMode("closed")}
            mini={browserMini}
            miniBottom={browserMiniBottom}
            onMinimize={() => setBrowserOverlayMode("mini")}
            onExpand={() => setBrowserOverlayMode("expanded")}
          />
        )}

        {!isCompact && filesState && filesMachine && (
          <FileBrowserOverlay
            machineId={filesMachine.id}
            machineName={filesMachine.name}
            homeDir={filesMachine.home_dir}
            startPath={filesState.startPath}
            canEdit={!viewOnlyLocked}
            terminalCwds={filesTerminalCwds}
            onOpenTerminal={
              isMachineController(filesMachine.id)
                ? (cwd) => {
                    void handleCreateTerminal(filesMachine.id, cwd).catch((err) => {
                      showWorkspaceToast(
                        `Could not open a terminal: ${err instanceof Error ? err.message : String(err)}`,
                      );
                    });
                  }
                : undefined
            }
            onClose={handleCloseFiles}
          />
        )}

        {!isCompact && paletteState.open && (
          <CommandPalette
            rows={paletteRows}
            filter={paletteState.filter}
            onClose={() =>
              setPaletteState((current) => ({ ...current, open: false }))
            }
          />
        )}


        {cheatSheetOpen && (
          <CheatSheetOverlay onClose={() => setCheatSheetOpen(false)} />
        )}

        <BotDialogHost
          spaces={spaces}
          terminals={terminals}
          workspaceGroups={workspaceGroups}
          agentRuns={browserState.agentRuns}
          create={{
            activeSpaceId,
            machines,
            machineOnline,
            activeMachineId: activeMachine?.id ?? null,
            deviceId,
            ensureControl: handleEnsureBotControl,
            onTerminalStarted: handleBotTerminalStarted,
            onOpenTerminal: handleOpenBotTerminal,
          }}
        />
        <TeamList spaces={spaces} activeSpaceId={activeSpaceId} onOpenBot={handleOpenTeamBot} />
        <LedgerPanel spaces={spaces} activeSpaceId={activeSpaceId} forceOverlay={page !== "workbench"} />

        <DraftsDrawer
          open={draftsOpen}
          isCompact={isCompact}
          focusComposerNonce={draftsFocusComposerNonce}
          openDraftRequest={openDraftRequest}
          activeMachineId={activeMachine?.id ?? null}
          defaultProjectGroup={
            workspaceTerminal?.cwd
              ?.replace(/\/+$/, "")
              .split("/")
              .filter(Boolean)
              .slice(-1)[0] || "~"
          }
          activeTerminalLabel={
            workspaceTerminal ? displayTerminalTitle(workspaceTerminal) : null
          }
          spaces={spaces}
          activeSpaceId={activeSpaceId}
          onClose={() => setDraftsOpen(false)}
          onSwitchToTodos={() => {
            setDraftsOpen(false);
            setTodosOpen(true);
            if (todosDockedRef.current) {
              setArtifactOpen(false);
              setDock((d) => (d ? { ...d, open: false } : d));
            }
          }}
          onOpenStage={handleOpenArtifactStage}
          onSendToTerminal={
            workspaceTerminal && canTypeOnMachine(workspaceTerminal.machine_id)
              ? handleSendDraftToTerminal
              : undefined
          }
          onCountChange={setDraftsCount}
        />

        {isCompact && (
          <ArtifactStage
            open={artifactOpen}
            draft={activeArtifact}
            isCompact
            activeMachineId={activeMachine?.id ?? null}
            activeTerminalLabel={
              workspaceTerminal ? displayTerminalTitle(workspaceTerminal) : null
            }
            onClose={() => setArtifactOpen(false)}
            onOpenInNotes={handleOpenArtifactInNotes}
            onSendToTerminal={
              workspaceTerminal && canTypeOnMachine(workspaceTerminal.machine_id)
                ? handleSendDraftToTerminal
                : undefined
            }
            onDraftUpdated={(updated) => setActiveArtifact(updated)}
          />
        )}

        {isCompact && (
          <TodoDrawer
            open={todosOpen}
            docked={false}
            isCompact
            defaultProjectGroup={
              workspaceTerminal?.cwd
                ?.replace(/\/+$/, "")
                .split("/")
                .filter(Boolean)
                .slice(-1)[0] || "~"
            }
            spaces={spaces}
            activeSpaceId={activeSpaceId}
            focusQuickAddNonce={todosFocusAddNonce}
            onClose={() => setTodosOpen(false)}
            onSwitchToDrafts={() => {
              setTodosOpen(false);
              setDraftsOpen(true);
            }}
            onOpenDraft={handleOpenLinkedDraft}
            onSendToTerminal={
              workspaceTerminal && canTypeOnMachine(workspaceTerminal.machine_id)
                ? handleSendDraftToTerminal
                : undefined
            }
            onCountsChange={setTodoCounts}
          />
        )}

        <SpaceModal
          open={spaceModalState.open}
          space={spaceModalState.space}
          onCreate={handleCreateSpace}
          onUpdate={handleUpdateSpace}
          onDelete={handleDeleteSpace}
          onClose={() => setSpaceModalState({ open: false, space: null })}
        />

        {hostRemoveTarget && (
          <ConfirmDialog
            open
            title={`Remove ${hostRemoveTarget.name}?`}
            message={
              hostRemoveTarget.online
                ? `"${hostRemoveTarget.name}" is connected. Removing it disconnects the machine and it will not reconnect until registered again. Tabs and terminals for this machine leave offdesk.`
                : `"${hostRemoveTarget.name}" is offline. Removing it forgets the machine and its tabs and terminals. Re-register to add it back.`
            }
            confirmLabel="Remove machine"
            variant="danger"
            onConfirm={confirmRemoveHost}
            onCancel={() => setHostRemoveTarget(null)}
          />
        )}

        {groupDeleteConfirmation && (
          <ConfirmDialog
            open
            title={`Close tab "${groupDeleteConfirmation.label}"?`}
            message={`It has ${groupDeleteConfirmation.paneCount} terminal${groupDeleteConfirmation.paneCount === 1 ? "" : "s"}. Ungroup keeps them running and moves them to the tab for their directory. Close ends them.`}
            confirmLabel={`Close ${groupDeleteConfirmation.paneCount} terminal${groupDeleteConfirmation.paneCount === 1 ? "" : "s"}`}
            variant="danger"
            secondaryLabel="Ungroup"
            onSecondary={() => {
              const group = groupDeleteConfirmation;
              setGroupDeleteConfirmation(null);
              void performDeleteGroup(group);
            }}
            onConfirm={() => {
              const group = groupDeleteConfirmation;
              setGroupDeleteConfirmation(null);
              void performCloseGroupTerminals(group);
            }}
            onCancel={() => setGroupDeleteConfirmation(null)}
          />
        )}

        {groupRenameTarget && (
          <Suspense fallback={<LazyLoadingFallback />}>
            <RenameGroupDialog
              open
              initialName={groupRenameTarget.label}
              onSubmit={(name) => {
                const group = groupRenameTarget;
                setGroupRenameTarget(null);
                void performRenameGroup(group, name);
              }}
              onCancel={() => setGroupRenameTarget(null)}
            />
          </Suspense>
        )}

        {closeConfirmation && (
          <ConfirmDialog
            open
            title="Close terminal?"
            message={`"${closeConfirmation.processName}" is still running in this terminal. Closing the terminal will terminate it.`}
            confirmLabel="Close terminal"
            cancelLabel="Cancel"
            variant="danger"
            onConfirm={confirmClosePending}
            onCancel={() => setCloseConfirmation(null)}
          />
        )}
      </TerminalPreviewMuxProvider>
    </div>
    </ViewOnlyUnlockContext.Provider>
    </OpenDirectoryContext.Provider>
  );
}

function EmptyState({
  scopeLabel,
  canCreate,
  onTakeControl,
  onNewTerminal,
}: {
  scopeLabel: string;
  canCreate: boolean;
  onTakeControl?: () => Promise<void>;
  onNewTerminal: () => void;
}) {
  const [requesting, setRequesting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const takeControl = async () => {
    setRequesting(true);
    setError(null);
    try { await onTakeControl?.(); }
    catch { setError("Could not take control. Check the connection and try again."); }
    finally { setRequesting(false); }
  };
  return (
    <div
      style={{
        flex: 1,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        color: colors.fg2,
        fontSize: rem(13),
      }}
    >
      <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 12, textAlign: "center" }}>
        <div style={{ fontSize: rem(13), color: colors.fg3 }}>
          <span aria-hidden="true" style={{ color: colors.accent }}>~</span>
          <span aria-hidden="true"> $ </span>
          <span style={{ textTransform: "lowercase" }}>
            {scopeLabel === "All" ? "No terminals yet" : `No terminals in ${scopeLabel}`}
          </span>
          <span aria-hidden="true" className="odk-cursor" />
        </div>
        {!canCreate && onTakeControl && (
          <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 10 }}>
            <p style={{ margin: 0, fontFamily: "var(--font-sans)", fontSize: rem(14), color: colors.fg2 }}>You’re viewing this machine. Take control to create a terminal.</p>
            <Button
              testId="empty-take-control"
              disabled={requesting}
              onClick={() => void takeControl()}
              ariaLabel={requesting ? "Taking control…" : "Take control"}
            >
              {requesting ? "taking control…" : "take control"}
            </Button>
            {error && <p role="alert" style={{ margin: 0, color: colors.err, fontSize: rem(12) }}>{error}</p>}
          </div>
        )}
        {canCreate && (
          <Button testId="empty-new-terminal" onClick={onNewTerminal} ariaLabel="Start terminal">
            start terminal
          </Button>
        )}
      </div>
    </div>
  );
}

const LiveMobileWorkbench = memo(function LiveMobileWorkbench(
  props: Omit<ComponentProps<typeof MobileWorkbench>, "machineStats" | "rttMs">,
) {
  const machineStats = useLiveMachineStats();
  const rttMs = useLiveRttMs();
  return <MobileWorkbench {...props} machineStats={machineStats} rttMs={rttMs} />;
});

const LiveTabBar = memo(function LiveTabBar(
  props: Omit<ComponentProps<typeof TabBar>, "machineStats" | "stats">,
) {
  const machineStats = useLiveMachineStats();
  const statsMachineId = props.activeMachineId ?? props.machines[0]?.id ?? null;
  const stats = statsMachineId ? machineStats[statsMachineId] : undefined;
  return <TabBar {...props} machineStats={machineStats} stats={stats} />;
});

const LiveWorkspaceStatusLine = memo(function LiveWorkspaceStatusLine(
  props: Omit<ComponentProps<typeof WorkspaceStatusLine>, "rttMs">,
) {
  const rttMs = useLiveRttMs(!props.rttShownElsewhere);
  return <WorkspaceStatusLine {...props} rttMs={rttMs} />;
});
