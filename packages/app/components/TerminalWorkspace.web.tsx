import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from "react";
import type {
  CSSProperties,
  MutableRefObject,
  ReactNode,
} from "react";
import type {
  TerminalInfo,
  WorkspaceGroupInfo,
  WorkspaceLayoutInfo,
  WorkspaceLayoutNode,
} from "@offdesk/shared";
import { Bot, Columns2, Maximize2, Minimize2, Pin, Plus, X } from "lucide-react";
import { botForTerminal, openBotDialog, useTerminalBots } from "@/lib/botsStore";
import { ContextMenu, type ContextMenuEntry } from "./ContextMenu";
import { AgentMarker, Button } from "./Primitives.web";
import { displayTerminalTitle, shortenCwd } from "@/lib/displayTerminalTitle";
import {
  TerminalCard,
  TerminalViewModeToggle,
  type TerminalCardRef,
} from "./TerminalCard.web";
import {
  loadTerminalViewMode,
  saveTerminalViewMode,
  VIEW_MODE_REQUEST_EVENT,
  type TerminalViewMode,
} from "@/lib/terminalViewMode";
import { colors, colorAlpha } from "@/lib/colors";
import {
  type CompactSwitchHold,
  type WorkspaceGroup,
  type WorkspacePaneFocusDirection,
  type WorkspacePaneNode,
  type WorkspaceSplitIntent,
  type TerminalWorkspace as TerminalWorkspaceState,
  MAX_PANES_PER_TAB,
  appendWorkspacePaneToGroup,
  buildReorderPersistentGroupIds,
  closeWorkspacePane,
  createTerminalWorkspace,
  tileWorkspaceLayout,
  findAdjacentWorkspacePane,
  flattenWorkspacePanes,
  getActiveWorkspaceGroup,
  isWorkspaceGroupFull,
  mountedCompactTerminalIds,
  mountedWorkspaceGroupIds,
  nextCompactSwitchHold,
  reconcileTerminalWorkspace,
  reorderWorkspacePane,
  rotateWorkspaceLayout,
  selectWorkspaceGroup,
  splitWorkspacePane,
} from "@/lib/terminalWorkspaceLayout";
import { formatPrefixBinding, type PrefixActionId } from "@/lib/prefixKey";
import { usePrefixKey } from "@/lib/prefixKeyContext";
import { useLongPress } from "@/lib/longPress";
import { showWorkspaceToast } from "@/lib/workspaceToast";
import { pinAction, usePinnedTerminals } from "@/lib/pinnedTerminals";
import { isTauriMobile } from "@/lib/platform";
import { rem } from "@/lib/rem";

interface TerminalWorkspaceProps {
  terminal: TerminalInfo;
  siblings: TerminalInfo[];
  workspaceGroups: WorkspaceGroupInfo[];
  workspaceLayouts: WorkspaceLayoutInfo[];
  isController: boolean;
  canType: boolean;
  eventsReconnecting: boolean;
  deviceId: string;
  isCompact: boolean;
  isTouch: boolean;
  onPick: (id: string) => void;
  onDestroy: (
    terminal: TerminalInfo,
    options?: WorkspaceDestroyOptions,
  ) => Promise<"accepted" | "pending">;
  onSplit: (
    terminal: TerminalInfo,
    direction: WorkspaceSplitIntent,
    workspaceGroupId: string | null,
  ) => Promise<TerminalInfo | null>;
  onCreatePane: (input: {
    machineId: string;
    cwd: string;
    workspaceGroupId: string | null;
  }) => Promise<TerminalInfo | null>;
  onReorderGroups: (
    machineId: string,
    groupIds: string[],
  ) => Promise<WorkspaceGroupInfo[] | null | void>;
  onSaveWorkspaceLayout: (
    machineId: string,
    groupKey: string,
    root: WorkspaceLayoutNode | null,
  ) => Promise<WorkspaceLayoutInfo | null | void>;
  onAssignGroup: (
    terminal: TerminalInfo,
    workspaceGroupId: string | null,
  ) => Promise<void>;
  // Promote a cwd fallback tab to a persistent group (create the
  // workspace_groups row and move the tab's terminals into it).
  onPromoteGroup: (
    machineId: string,
    name: string,
    terminalIds: string[],
  ) => Promise<WorkspaceGroupInfo | null>;
  onRequestControl?: (machineId: string) => void;
  onReleaseControl?: (machineId: string) => void;
  // Command channel for the desktop tab bar / command palette. The
  // workspace fills it with live handlers; the chrome calls them.
  commandsRef?: MutableRefObject<WorkspaceCommandChannel>;
  onActiveGroupChange?: (groupId: string | null) => void;
  /** Compact: the shown pane has drawn its first screen (or given up). */
  onActivePaneReady?: (terminalId: string) => void;
  /** Compact: drawn over the terminal area (the boot screen while it loads). */
  compactCover?: ReactNode;
  /** Desktop multi-machine keep-alive: false while this machine slice is hidden. */
  isWorkspaceVisible?: boolean;
}

// Handlers the desktop chrome (TabBar, CommandPalette) invokes on the
// workspace. Optional fields stay unset until the workspace mounts.
export interface WorkspaceCommandChannel {
  selectGroup?: (groupId: string) => void;
  /** Speculatively mount a desktop group in the keep-alive pool before selection. */
  prewarmGroup?: (groupId: string) => void;
  reorderGroups?: (
    sourceGroupId: string,
    targetGroupId: string,
    placement: GroupDropPlacement,
  ) => void;
  reorderPane?: (
    groupId: string,
    sourceTerminalId: string,
    targetTerminalId: string,
    placement: GroupDropPlacement,
  ) => void;
  runPrefixAction?: (action: PrefixActionId) => void;
  /** Focus a terminal as a click on its pane or tab would, refitting the
   *  panes it brings into view. False when the workspace doesn't hold it. */
  selectTerminal?: (terminalId: string) => boolean;
  /** Make a pane the focused one (if it is not already) and give it the keyboard. */
  focusTerminal?: (terminalId: string) => void;
  /** The workspace area changed size (the sidebar shown or hidden). */
  fitVisiblePanes?: () => void;
}

export type GroupDropPlacement = "before" | "after";

type PaneMenuEvent = {
  clientX: number;
  clientY: number;
  preventDefault: () => void;
};

// Stable no-op so TerminalCard's memo comparator doesn't see a fresh
// function identity on every parent render (panes never render tab strips).
const NOOP_SELECT_TAB = () => {};
const NOOP_ACTIVE_REF = () => {};
// The held pane of a compact switch fades out over this long once the
// incoming pane is ready.
const COMPACT_FADE_MS = 120;

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true
  );
}

// Prefix actions owned by this component (TerminalCanvas owns the rest).
const WORKSPACE_PREFIX_ACTIONS: PrefixActionId[] = [
  "splitRight",
  "splitDown",
  "rotateLayout",
  "tilePanes",
  "paneLeft",
  "paneRight",
  "paneUp",
  "paneDown",
  "zoomPane",
  "closePane",
  "nextTab",
  "prevTab",
  "selectTab1",
  "selectTab2",
  "selectTab3",
  "selectTab4",
  "selectTab5",
  "selectTab6",
  "selectTab7",
  "selectTab8",
  "selectTab9",
];

export interface WorkspaceFitRequest {
  terminalIds: string[];
  focusTerminalId: string | null;
  nonce: number;
}

interface WorkspaceDestroyOptions {
  keepWorkspaceOpen?: boolean;
  afterAccepted?: () => void;
}

function TerminalWorkspaceComponent({
  terminal,
  siblings,
  workspaceGroups,
  workspaceLayouts,
  isController,
  canType,
  eventsReconnecting,
  deviceId,
  isCompact,
  isTouch,
  onPick,
  onDestroy,
  onSplit,
  onCreatePane,
  onReorderGroups,
  onSaveWorkspaceLayout,
  onAssignGroup,
  onPromoteGroup,
  onRequestControl,
  onReleaseControl,
  commandsRef,
  onActiveGroupChange,
  onActivePaneReady,
  compactCover,
  isWorkspaceVisible = true,
}: TerminalWorkspaceProps) {
  const [workspace, setWorkspace] = useState(() =>
    createTerminalWorkspace(
      siblings,
      terminal.id,
      workspaceGroups,
      workspaceLayouts,
    ),
  );
  const workspaceRef = useRef(workspace);
  const commitWorkspace = useCallback((next: TerminalWorkspaceState) => {
    workspaceRef.current = next;
    setWorkspace(next);
    return next;
  }, []);
  const updateWorkspace = useCallback(
    (producer: (current: TerminalWorkspaceState) => TerminalWorkspaceState) =>
      commitWorkspace(producer(workspaceRef.current)),
    [commitWorkspace],
  );
  const activeCardRef = useRef<TerminalCardRef | null>(null);
  const handleActiveCardRef = useCallback((ref: TerminalCardRef | null) => {
    activeCardRef.current = ref;
  }, []);
  const pendingGroupSelectionRef = useRef<string | null>(null);
  const fitRequestCounterRef = useRef(0);
  const [fitRequest, setFitRequest] = useState<WorkspaceFitRequest | null>(
    null,
  );
  const [maximizedTerminalId, setMaximizedTerminalId] = useState<string | null>(
    null,
  );
  // Render-time mirror so callbacks can see the current zoom without
  // depending on the state value (which would churn their identities).
  const maximizedTerminalIdRef = useRef<string | null>(null);
  maximizedTerminalIdRef.current = maximizedTerminalId;
  const [paneMenu, setPaneMenu] = useState<{
    terminalId: string;
    x: number;
    y: number;
  } | null>(null);
  const pins = usePinnedTerminals();
  const terminalsById = useMemo(() => {
    const map = new Map<string, TerminalInfo>();
    for (const sibling of siblings) map.set(sibling.id, sibling);
    return map;
  }, [siblings]);

  // Set when reconcile reshapes the active group's root: a layout saved
  // elsewhere, or a pane that closed or opened without a local action (its
  // shell exited, another device closed it). The panes left then need the
  // same refit a local layout change gets.
  const reshapedLayoutGroupIdRef = useRef<string | null>(null);
  const layoutSaveQueuesRef = useRef(new Map<string, Promise<void>>());
  const previousTerminalIdRef = useRef(terminal.id);
  // Layout effect, not a passive one: the shell around the workspace (the
  // compact title bar) already shows the new terminal in this commit, and a
  // passive effect would let one frame paint that title over the old pane.
  useLayoutEffect(() => {
    const externalTerminalChanged = previousTerminalIdRef.current !== terminal.id;
    previousTerminalIdRef.current = terminal.id;
    setWorkspace((prev) => {
      let next = reconcileTerminalWorkspace(
        prev,
        siblings,
        externalTerminalChanged ? terminal.id : prev.activeTerminalId,
        workspaceGroups,
        workspaceLayouts,
        pendingLayoutSaveGroupIds(layoutSaveQueuesRef.current),
      );
      const prevActive = getActiveWorkspaceGroup(prev);
      const nextActive = getActiveWorkspaceGroup(next);
      if (
        prevActive &&
        nextActive?.id === prevActive.id &&
        nextActive.root !== prevActive.root
      ) {
        reshapedLayoutGroupIdRef.current = nextActive.id;
      }
      // Retry a pending selection: selectGroup may be issued from the
      // create-group HTTP response before the workspace_group_created
      // event lands here and reconciles the new group into local state.
      const pendingGroupId = pendingGroupSelectionRef.current;
      let resolvedPendingGroup = false;
      if (pendingGroupId) {
        const selected = selectWorkspaceGroup(next, pendingGroupId);
        if (selected !== next) {
          next = selected;
          pendingGroupSelectionRef.current = null;
          resolvedPendingGroup = true;
        }
      }
      const finalActive = getActiveWorkspaceGroup(next);
      if (
        finalActive &&
        (resolvedPendingGroup ||
          (externalTerminalChanged &&
            (finalActive.id !== prevActive?.id ||
              next.activeTerminalId !== prev.activeTerminalId)))
      ) {
        reshapedLayoutGroupIdRef.current = finalActive.id;
      }
      workspaceRef.current = next;
      return next;
    });
  }, [siblings, terminal.id, workspaceGroups, workspaceLayouts]);

  const activeGroup = getActiveWorkspaceGroup(workspace);
  // Keep-alive LRU (up to 4 groups within an 8-pane WebGL budget): recently
  // active groups stay mounted-but-hidden so flipping back is instant (no
  // xterm/WS/tmux rebuild). Refs update during render — same pattern as
  // maximizedTerminalIdRef — because switched-away groups must already appear
  // in THIS render's mounted list; an effect would run too late and unmount
  // them first.
  const renderedActiveGroupIdRef = useRef<string | null>(
    workspace.activeGroupId,
  );
  const recentGroupIdsRef = useRef<string[]>([]);
  // Desktop group switch hold, the compact switch hold's counterpart for
  // groups: switching to a group that isn't mounted builds every pane fresh
  // (xterm, socket, tmux attach), blank for a round trip. Hovering across
  // the tabs did that for each one. So the group on screen stays over the
  // incoming one until each reachable pane of the incoming group has drawn,
  // then they swap in one frame. During rapid switches the group that still
  // shows content stays the one held, and it is the one kept alive after.
  const groupReadyRef = useRef(new Set<string>());
  const groupHoldRef = useRef<CompactSwitchHold | null>(null);
  const groupWaiting = (groupId: string | null) =>
    collectIds(
      workspace.groups.find((group) => group.id === groupId)?.root ?? null,
    ).some(
      (id) =>
        terminalsById.get(id)?.reachable && !groupReadyRef.current.has(id),
    );
  if (workspace.activeGroupId !== renderedActiveGroupIdRef.current) {
    const shown =
      groupHoldRef.current?.from ?? renderedActiveGroupIdRef.current;
    groupHoldRef.current = nextCompactSwitchHold(
      groupHoldRef.current,
      renderedActiveGroupIdRef.current,
      workspace.activeGroupId,
      !isCompact && !isTouch && groupWaiting(workspace.activeGroupId),
    );
    if (shown) {
      recentGroupIdsRef.current = [
        shown,
        ...recentGroupIdsRef.current.filter(
          (id) => id !== shown && id !== workspace.activeGroupId,
        ),
      ].slice(0, 12);
    }
    renderedActiveGroupIdRef.current = workspace.activeGroupId;
  }
  if (groupHoldRef.current && !groupWaiting(groupHoldRef.current.to)) {
    groupHoldRef.current = null;
  }
  const heldGroupId = groupHoldRef.current?.from ?? null;
  const mountedGroups = mountedWorkspaceGroupIds(
    workspace,
    recentGroupIdsRef.current,
    isTouch,
  )
    .map((id) => workspace.groups.find((group) => group.id === id))
    .filter((group): group is WorkspaceGroup => Boolean(group));
  // A pane that leaves the mounted groups is built fresh when it returns.
  const mountedPaneIds = new Set(
    mountedGroups.flatMap((group) => collectIds(group.root)),
  );
  for (const id of groupReadyRef.current) {
    if (!mountedPaneIds.has(id)) groupReadyRef.current.delete(id);
  }
  // A terminal mid-move (optimistic split/assign racing reconcile) can
  // transiently sit in BOTH the active and the kept-alive group's tree.
  // Rendering both would mount two xterm + WS instances for one terminal, so
  // hidden trees skip every pane the active tree claims; the next reconcile
  // cleans the state up.
  const activePaneIds = useMemo(
    () => new Set(collectIds(activeGroup?.root ?? null)),
    [activeGroup?.root],
  );
  const hiddenTerminalsById = useMemo(() => {
    if (activePaneIds.size === 0) return terminalsById;
    const next = new Map<string, TerminalInfo>();
    for (const [id, item] of terminalsById) {
      if (!activePaneIds.has(id)) next.set(id, item);
    }
    return next;
  }, [terminalsById, activePaneIds]);
  const activeTerminal = workspace.activeTerminalId
    ? terminalsById.get(workspace.activeTerminalId) ?? null
    : null;
  const commandMachineId = activeTerminal?.machine_id ?? terminal.machine_id;

  // Compact switch hold: the phone shell shows one pane, and switching
  // mounts a fresh xterm with a new socket and tmux attach client — blank
  // for a round trip to the machine, which over a remote link can take
  // seconds. Keep the outgoing pane over the incoming one until the
  // incoming pane is ready (its first screen is up at its final size, or
  // its attach failed and it shows reconnecting). The title bar switches at
  // once; the held screen dims under a progress bar meanwhile. No timer: the
  // hold ends on what the pane reports, however slow the link is.
  // Render-time refs like the keep-alive above: the outgoing pane must still
  // be in THIS render's tree. During rapid switches the pane that still
  // shows content stays the one held.
  //
  // When the hold ends, the held pane fades out over the incoming one
  // rather than vanishing (instantly under reduced motion). A new switch
  // drops a fading pane at once.
  const [, rerenderAfterHold] = useReducer((count: number) => count + 1, 0);
  const groupHoldTargetId = groupHoldRef.current?.to ?? null;
  useEffect(() => {
    if (!groupHoldTargetId) return;
    // Safety net: never keep the previous desktop group stuck over the target
    // group if a pane's reconnect or first paint stalls.
    const timer = window.setTimeout(() => {
      if (groupHoldRef.current?.to === groupHoldTargetId) {
        groupHoldRef.current = null;
        rerenderAfterHold();
      }
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [groupHoldTargetId]);
  const markGroupPaneReady = useCallback((terminalId: string) => {
    groupReadyRef.current.add(terminalId);
    if (groupHoldRef.current) rerenderAfterHold();
  }, []);
  const compactHoldRef = useRef<CompactSwitchHold | null>(null);
  const compactFadingIdRef = useRef<string | null>(null);
  const recentCompactTerminalIdsRef = useRef<string[]>([]);
  const compactReadyRef = useRef(new Set<string>());
  const renderedCompactTerminalIdRef = useRef(workspace.activeTerminalId);
  if (workspace.activeTerminalId !== renderedCompactTerminalIdRef.current) {
    const prev = renderedCompactTerminalIdRef.current;
    const to = workspace.activeTerminalId;
    if (prev) {
      recentCompactTerminalIdsRef.current = [
        prev,
        ...recentCompactTerminalIdsRef.current.filter(
          (id) => id !== prev && id !== to,
        ),
      ].slice(0, 6);
    }
    // Back to a fading or already-warm keep-alive pane: still mounted and drawn,
    // so switch in 0ms without a hold cover.
    const backToFading = to !== null && to === compactFadingIdRef.current;
    const targetWarm = to !== null && compactReadyRef.current.has(to);
    compactFadingIdRef.current = null;
    compactHoldRef.current = nextCompactSwitchHold(
      compactHoldRef.current,
      prev,
      to,
      // An unreachable or already-warm terminal has nothing to wait for.
      isCompact &&
        !backToFading &&
        !targetWarm &&
        Boolean(to && terminalsById.get(to)?.reachable),
    );
    renderedCompactTerminalIdRef.current = to;
  }
  // An incoming terminal that went unreachable has no live view to report
  // ready; it shows its own waiting state instead.
  if (
    compactHoldRef.current &&
    !terminalsById.get(compactHoldRef.current.to)?.reachable
  ) {
    compactHoldRef.current = null;
  }
  const onActivePaneReadyRef = useRef(onActivePaneReady);
  onActivePaneReadyRef.current = onActivePaneReady;
  const releaseCompactHold = useCallback((terminalId: string) => {
    compactReadyRef.current.add(terminalId);
    onActivePaneReadyRef.current?.(terminalId);
    const hold = compactHoldRef.current;
    if (hold?.to !== terminalId) return;
    compactHoldRef.current = null;
    compactFadingIdRef.current = prefersReducedMotion() ? null : hold.from;
    rerenderAfterHold();
  }, []);
  const finishCompactFade = useCallback((terminalId: string) => {
    if (compactFadingIdRef.current !== terminalId) return;
    compactFadingIdRef.current = null;
    rerenderAfterHold();
  }, []);
  const compactHoldTargetId = compactHoldRef.current?.to ?? null;
  useEffect(() => {
    if (!compactHoldTargetId) return;
    // Safety net: if an idle/silent terminal or slow attach never fires onReady,
    // never leave the dimmed loading overlay stuck forever.
    const timer = window.setTimeout(() => {
      releaseCompactHold(compactHoldTargetId);
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [compactHoldTargetId, releaseCompactHold]);
  const compactHeldTerminal = compactHoldRef.current
    ? terminalsById.get(compactHoldRef.current.from) ?? null
    : null;
  const compactFadingTerminal =
    compactFadingIdRef.current &&
    compactFadingIdRef.current !== workspace.activeTerminalId
      ? terminalsById.get(compactFadingIdRef.current) ?? null
      : null;
  // The pane over the incoming one: held while it waits, then fading.
  const compactCoverTerminal = compactHeldTerminal ?? compactFadingTerminal;
  const mountedCompactIds = isCompact
    ? mountedCompactTerminalIds(
        activeTerminal?.id ?? null,
        compactCoverTerminal?.id ?? null,
        recentCompactTerminalIdsRef.current,
        new Set(terminalsById.keys()),
      )
    : [];
  if (isCompact) {
    const mountedCompactSet = new Set(mountedCompactIds);
    for (const id of compactReadyRef.current) {
      if (!mountedCompactSet.has(id)) compactReadyRef.current.delete(id);
    }
  }
  // Panes in the active group — a group with a single pane renders no
  // focused-pane accent border (a lone pane needs no focus indicator).
  const activeGroupPaneCount = activeGroup
    ? collectIds(activeGroup.root).length
    : 0;
  // Past MAX_PANES_PER_TAB the split grid is unusable, so a full tab refuses
  // further splits. Creating a terminal is not blocked the same way — that
  // path (TerminalCanvas) overflows into a new tab instead.
  const activeGroupFull = isWorkspaceGroupFull(activeGroup);

  const persistGroupLayout = useCallback(
    async (
      nextWorkspace: TerminalWorkspaceState,
      groupId: string | null,
      persistenceGroupId = groupId,
    ) => {
      if (!groupId || !persistenceGroupId) return;
      const group = nextWorkspace.groups.find(
        (candidate) => candidate.id === groupId,
      );
      if (!group) return;
      const queueKey = `${commandMachineId}\u0000${persistenceGroupId}`;
      const previous =
        layoutSaveQueuesRef.current.get(queueKey) ?? Promise.resolve();
      const save = previous
        .catch(() => undefined)
        .then(async () => {
          try {
            await onSaveWorkspaceLayout(
              commandMachineId,
              persistenceGroupId,
              group.root,
            );
          } catch (error) {
            console.error("Failed to save workspace pane layout", error);
          }
        });
      layoutSaveQueuesRef.current.set(queueKey, save);
      void save.finally(() => {
        if (layoutSaveQueuesRef.current.get(queueKey) === save) {
          layoutSaveQueuesRef.current.delete(queueKey);
        }
      });
      await save;
    },
    [commandMachineId, onSaveWorkspaceLayout],
  );

  const requestPaneFit = useCallback(
    (
      terminalIds: string | string[] | null,
      options: { focusTerminalId?: string | null; focus?: boolean } = {},
    ) => {
      const ids = Array.isArray(terminalIds)
        ? terminalIds
        : terminalIds
          ? [terminalIds]
          : [];
      const uniqueIds = [...new Set(ids)];
      if (uniqueIds.length === 0) return;
      fitRequestCounterRef.current += 1;
      setFitRequest({
        terminalIds: uniqueIds,
        focusTerminalId:
          options.focus === false
            ? null
            : (options.focusTerminalId ?? uniqueIds[0] ?? null),
        nonce: fitRequestCounterRef.current,
      });
    },
    [],
  );
  // A layout reshaped by reconcile resizes the panes without any local
  // action, so refit them the way the local layout handlers do.
  useEffect(() => {
    const groupId = reshapedLayoutGroupIdRef.current;
    if (!groupId) return;
    reshapedLayoutGroupIdRef.current = null;
    if (!isController || !isWorkspaceVisible || workspace.activeGroupId !== groupId) return;
    requestPaneFit(collectIds(getActiveWorkspaceGroup(workspace)?.root ?? null), {
      focusTerminalId: workspace.activeTerminalId,
    });
  }, [isController, isWorkspaceVisible, requestPaneFit, workspace]);

  // Desktop multi-machine keep-alive: refit visible panes when switching back
  // to a previously hidden machine slice.
  const wasWorkspaceVisibleRef = useRef(isWorkspaceVisible);
  useEffect(() => {
    const wasVisible = wasWorkspaceVisibleRef.current;
    wasWorkspaceVisibleRef.current = isWorkspaceVisible;
    if (!wasVisible && isWorkspaceVisible && !isCompact && isController) {
      const ids = collectIds(getActiveWorkspaceGroup(workspaceRef.current)?.root ?? null);
      if (ids.length > 0) {
        requestPaneFit(ids, { focus: false });
      }
    }
  }, [isCompact, isController, isWorkspaceVisible, requestPaneFit]);
  const handleFitRequestHandled = useCallback(
    (nonce: number, terminalId: string) => {
      setFitRequest((current) => {
        if (current?.nonce !== nonce) return current;
        const terminalIds = current.terminalIds.filter(
          (id) => id !== terminalId,
        );
        return terminalIds.length === 0
          ? null
          : {
              ...current,
              terminalIds,
            };
      });
    },
    [],
  );

  const activateTerminal = useCallback(
    (terminalId: string, options?: { skipSameGroupFit?: boolean }) => {
      const changedTerminal = terminalId !== workspaceRef.current.activeTerminalId;
      const targetGroup =
        workspaceRef.current.groups.find((candidate) =>
          containsTerminal(candidate.root, terminalId),
        ) ?? null;
      const changedGroup =
        targetGroup !== null &&
        targetGroup.id !== workspaceRef.current.activeGroupId;
      if (changedTerminal) setMaximizedTerminalId(null);
      updateWorkspace((prev) => {
        const group =
          prev.groups.find((candidate) =>
            containsTerminal(candidate.root, terminalId),
          ) ?? null;
        return {
          ...prev,
          activeGroupId: group?.id ?? prev.activeGroupId,
          activeTerminalId: terminalId,
        };
      });
      onPick(terminalId);
      if (!isCompact && isController && changedTerminal) {
        // Switching focus dropped any zoom overlay above; the previously
        // zoomed pane shrank back to its rect and needs a refit too (panes
        // no longer remount on zoom changes). A terminal in another tab (a
        // sidebar row) brings that tab's panes into view, sized while hidden,
        // so all of them get the refit a tab click gives. Hover-to-focus
        // skips same-group refit while explicit clicks still refit.
        const previouslyZoomed = maximizedTerminalIdRef.current;
        if (changedGroup) {
          requestPaneFit([terminalId, ...collectIds(targetGroup.root)], {
            focusTerminalId: terminalId,
          });
        } else if (previouslyZoomed && previouslyZoomed !== terminalId) {
          requestPaneFit([terminalId, previouslyZoomed], {
            focusTerminalId: terminalId,
          });
        } else if (!options?.skipSameGroupFit) {
          requestPaneFit(terminalId, { focusTerminalId: terminalId });
        }
      }
    },
    [
      isController,
      isCompact,
      onPick,
      requestPaneFit,
      updateWorkspace,
    ],
  );

  const activateGroup = useCallback(
    (groupId: string) => {
      setMaximizedTerminalId(null);
      const next = updateWorkspace((current) =>
        selectWorkspaceGroup(current, groupId),
      );
      // If the group is not in local state yet (e.g. selectGroup issued from
      // the create-group HTTP response before the workspace_group_created
      // event arrives), remember it and retry from the reconcile effect.
      if (next.activeGroupId !== groupId) {
        pendingGroupSelectionRef.current = groupId;
        return;
      }
      pendingGroupSelectionRef.current = null;
      if (next.activeTerminalId) onPick(next.activeTerminalId);
      if (!isCompact && isController) {
        requestPaneFit(collectIds(getActiveWorkspaceGroup(next)?.root ?? null), {
          focusTerminalId: next.activeTerminalId,
        });
      }
    },
    [isController, isCompact, onPick, requestPaneFit, updateWorkspace],
  );

  const handleSplit = useCallback(
    async (direction: WorkspaceSplitIntent) => {
      if (!isController) return;
      if (isWorkspaceGroupFull(activeGroup)) {
        // Reached from the shortcut too, where the menu's disabled state
        // isn't visible — say why nothing happened.
        showWorkspaceToast(
          `This tab is full (${MAX_PANES_PER_TAB} panes max). Open a new tab for more.`,
        );
        return;
      }
      if (!activeTerminal) {
        if (!activeGroup) return;
        const created = await onCreatePane({
          machineId: commandMachineId,
          cwd: activeGroup.cwd || terminal.cwd,
          workspaceGroupId: activeGroup.workspaceGroupId,
        });
        if (!created) return;
        setMaximizedTerminalId(null);
        const groupId = activeGroup.id;
        const nextWorkspace = updateWorkspace((current) =>
          appendWorkspacePaneToGroup(current, {
            groupId,
            newTerminalId: created.id,
          }),
        );
        onPick(created.id);
        requestPaneFit(collectIds(getActiveWorkspaceGroup(nextWorkspace)?.root ?? null), {
          focusTerminalId: created.id,
        });
        await persistGroupLayout(nextWorkspace, groupId);
        return;
      }
      const sourceTerminal = activeTerminal;
      const sourceGroupId = activeGroup?.id ?? workspaceRef.current.activeGroupId;
      let targetWorkspaceGroupId =
        activeGroup?.workspaceGroupId ?? activeTerminal.workspace_group_id ?? null;
      let promotedWorkspaceGroupId: string | null = null;
      if (activeGroup && !activeGroup.persistent) {
        const terminalIds = collectIds(activeGroup.root);
        const promoted = await onPromoteGroup(
          sourceTerminal.machine_id,
          activeGroup.label,
          terminalIds,
        ).catch((error) => {
          console.error("Failed to promote workspace group for split", error);
          return null;
        });
        if (!promoted) {
          showWorkspaceToast("Couldn't split this pane. Please try again.");
          return;
        }
        targetWorkspaceGroupId = promoted.id;
        promotedWorkspaceGroupId = promoted.id;
      }
      const created = await onSplit(
        activeTerminal,
        direction,
        targetWorkspaceGroupId,
      );
      if (!created) return;
      setMaximizedTerminalId(null);
      let savedGroupId: string | null = null;
      const nextWorkspace = updateWorkspace((current) => {
        let next = splitWorkspacePane(current, {
          activeTerminalId: sourceTerminal.id,
          newTerminalId: created.id,
          direction,
        });
        if (!next.groups.some((group) => containsTerminal(group.root, created.id))) {
          const fallbackGroupId =
            sourceGroupId && next.groups.some((group) => group.id === sourceGroupId)
              ? sourceGroupId
              : next.activeGroupId;
          if (fallbackGroupId) {
            next = appendWorkspacePaneToGroup(next, {
              groupId: fallbackGroupId,
              newTerminalId: created.id,
            });
          }
        }
        savedGroupId =
          next.groups.find((group) => containsTerminal(group.root, created.id))
            ?.id ?? next.activeGroupId;
        return next;
      });
      onPick(created.id);
      requestPaneFit(
        collectIds(getActiveWorkspaceGroup(nextWorkspace)?.root ?? null),
        { focusTerminalId: created.id },
      );
      await persistGroupLayout(
        nextWorkspace,
        savedGroupId,
        promotedWorkspaceGroupId ?? savedGroupId,
      );
    },
    [
      activeGroup,
      activeTerminal,
      commandMachineId,
      isController,
      onCreatePane,
      onPick,
      onPromoteGroup,
      onSplit,
      persistGroupLayout,
      requestPaneFit,
      terminal.cwd,
      updateWorkspace,
    ],
  );

  const handleSplitRight = useCallback(() => {
    void handleSplit("right");
  }, [handleSplit]);

  const handleFit = useCallback(() => {
    activeCardRef.current?.fitToContainer();
  }, []);

  // ⌃B r: flip every split direction in the active group's layout tree
  // (stacked ↔ side-by-side) without touching pane order or ratios.
  const handleRotateLayout = useCallback(() => {
    if (!isController) return;
    const group = getActiveWorkspaceGroup(workspaceRef.current);
    if (!group || collectIds(group.root).length < 2) return;
    const groupId = group.id;
    const nextWorkspace = updateWorkspace((current) =>
      rotateWorkspaceLayout(current),
    );
    requestPaneFit(collectIds(getActiveWorkspaceGroup(nextWorkspace)?.root ?? null), {
      focusTerminalId: nextWorkspace.activeTerminalId,
    });
    void persistGroupLayout(nextWorkspace, groupId);
  }, [isController, persistGroupLayout, requestPaneFit, updateWorkspace]);

  // ⌃B E: re-tile the active group into an even grid (tmux select-layout
  // tiled) — heals layouts saved by the old halving append.
  const handleTileLayout = useCallback(() => {
    if (!isController) return;
    const group = getActiveWorkspaceGroup(workspaceRef.current);
    if (!group || collectIds(group.root).length < 2) return;
    const groupId = group.id;
    const nextWorkspace = updateWorkspace((current) =>
      tileWorkspaceLayout(current),
    );
    requestPaneFit(collectIds(getActiveWorkspaceGroup(nextWorkspace)?.root ?? null), {
      focusTerminalId: nextWorkspace.activeTerminalId,
    });
    void persistGroupLayout(nextWorkspace, groupId);
  }, [isController, persistGroupLayout, requestPaneFit, updateWorkspace]);

  const handleReorderGroups = useCallback(
    async (
      sourceGroupId: string,
      targetGroupId: string,
      placement: GroupDropPlacement,
    ) => {
      if (sourceGroupId === targetGroupId) return;
      // cwd fallback tabs have no workspace_groups row, so a drop involving
      // one promotes it to a persistent group first. Promotion happens at
      // drop, never at drag start — the tab's id changes during promotion
      // and must stay stable while a drag is in flight.
      const promotedIds: Record<string, string> = {};
      for (const endGroupId of [targetGroupId, sourceGroupId]) {
        // Look the group up fresh each step: the terminal assignments fire
        // terminal_updated events whose reconcile rebuilds the groups
        // (fallback tab out, persistent twin in) while we await.
        const fallbackGroup = workspaceRef.current.groups.find(
          (candidate) => candidate.id === endGroupId && !candidate.persistent,
        );
        if (!fallbackGroup) continue;
        const terminalIds = collectIds(fallbackGroup.root);
        const machineId =
          terminalIds
            .map((id) => terminalsById.get(id)?.machine_id)
            .find((id): id is string => Boolean(id)) ?? commandMachineId;
        const created = await onPromoteGroup(
          machineId,
          fallbackGroup.label,
          terminalIds,
        ).catch((error) => {
          console.error("Failed to promote workspace group", error);
          return null;
        });
        // Promotion failed — abort the reorder, leave everything as-is.
        if (!created) return;
        promotedIds[endGroupId] = created.id;
        // Re-save the pane layout under the new group key only after the
        // terminal assignments: the hub validates layout terminal ids
        // against the group's members. A single-pane tab has a trivial
        // layout; still saved for correctness.
        try {
          await onSaveWorkspaceLayout(machineId, created.id, fallbackGroup.root);
        } catch (error) {
          console.error("Failed to save workspace pane layout", error);
        }
        if (workspaceRef.current.activeGroupId === endGroupId) {
          updateWorkspace((prev) => ({ ...prev, activeGroupId: created.id }));
        }
      }
      const nextIds = buildReorderPersistentGroupIds(
        workspaceRef.current.groups,
        sourceGroupId,
        targetGroupId,
        placement,
        promotedIds,
      );
      if (!nextIds) return;
      updateWorkspace((prev) => ({
        ...prev,
        groups: reorderWorkspaceGroupsForDisplay(
          prev.groups,
          sourceGroupId,
          targetGroupId,
          placement,
        ),
      }));
      const groups = await onReorderGroups(commandMachineId, nextIds);
      if (!groups) return;
      updateWorkspace((prev) =>
        reconcileTerminalWorkspace(
          prev,
          siblings,
          prev.activeTerminalId,
          groups,
          workspaceLayouts,
          pendingLayoutSaveGroupIds(layoutSaveQueuesRef.current),
        ),
      );
    },
    [
      commandMachineId,
      onPromoteGroup,
      onReorderGroups,
      onSaveWorkspaceLayout,
      siblings,
      terminalsById,
      updateWorkspace,
      workspaceLayouts,
    ],
  );

  const handleReorderPane = useCallback(
    (
      groupId: string,
      sourceTerminalId: string,
      targetTerminalId: string,
      placement: GroupDropPlacement,
    ) => {
      if (!isController) return;
      const before = workspaceRef.current;
      const nextWorkspace = updateWorkspace((current) =>
        reorderWorkspacePane(
          current,
          groupId,
          sourceTerminalId,
          targetTerminalId,
          placement,
        ),
      );
      if (nextWorkspace === before) return;
      if (nextWorkspace.activeGroupId === groupId) {
        requestPaneFit(
          collectIds(getActiveWorkspaceGroup(nextWorkspace)?.root ?? null),
          { focus: false },
        );
      }
      void persistGroupLayout(nextWorkspace, groupId);
    },
    [isController, persistGroupLayout, requestPaneFit, updateWorkspace],
  );

  const focusPaneByDirection = useCallback(
    (direction: WorkspacePaneFocusDirection) => {
      if (maximizedTerminalId) return;
      const root = getActiveWorkspaceGroup(workspace)?.root ?? null;
      const nextTerminalId = findAdjacentWorkspacePane(
        root,
        direction,
        workspace.activeTerminalId,
      );
      if (nextTerminalId) activateTerminal(nextTerminalId);
    },
    [activateTerminal, maximizedTerminalId, workspace],
  );

  const switchGroupByOffset = useCallback(
    (offset: number) => {
      const groups = workspace.groups;
      if (groups.length === 0) return;
      const currentIndex = Math.max(
        0,
        groups.findIndex((group) => group.id === workspace.activeGroupId),
      );
      const nextIndex = (currentIndex + offset + groups.length) % groups.length;
      const nextGroup = groups[nextIndex];
      if (nextGroup && nextGroup.id !== workspace.activeGroupId) {
        activateGroup(nextGroup.id);
      }
    },
    [activateGroup, workspace.activeGroupId, workspace.groups],
  );

  const switchGroupByIndex = useCallback(
    (index: number) => {
      const group = workspace.groups[index];
      if (group && group.id !== workspace.activeGroupId) activateGroup(group.id);
    },
    [activateGroup, workspace.activeGroupId, workspace.groups],
  );

  const handleDestroy = useCallback(
    (target: TerminalInfo) => {
      if (!isController) return;
      const currentWorkspace = workspaceRef.current;
      const targetGroupId =
        currentWorkspace.groups.find((group) =>
          containsTerminal(group.root, target.id),
        )?.id ?? null;
      const previewWorkspace = closeWorkspacePane(currentWorkspace, target.id);
      const applyClosedWorkspace = () => {
        const before = workspaceRef.current;
        const nextWorkspace = updateWorkspace((current) =>
          closeWorkspacePane(current, target.id),
        );
        if (
          before.activeTerminalId === target.id &&
          nextWorkspace.activeTerminalId &&
          nextWorkspace.activeTerminalId !== target.id
        ) {
          onPick(nextWorkspace.activeTerminalId);
        }
        if (maximizedTerminalId === target.id) setMaximizedTerminalId(null);
        // The panes left grow into the closed pane's rect without remounting,
        // so they need the same refit a split gets.
        if (nextWorkspace.activeGroupId === targetGroupId) {
          requestPaneFit(
            collectIds(getActiveWorkspaceGroup(nextWorkspace)?.root ?? null),
            { focusTerminalId: nextWorkspace.activeTerminalId },
          );
        }
        void persistGroupLayout(nextWorkspace, targetGroupId);
      };
      void (async () => {
        const result = await onDestroy(target, {
          keepWorkspaceOpen:
            currentWorkspace.activeTerminalId === target.id &&
            !previewWorkspace.activeTerminalId &&
            Boolean(previewWorkspace.activeGroupId),
          afterAccepted: applyClosedWorkspace,
        });
        if (result !== "accepted") return;
        applyClosedWorkspace();
      })().catch((error) => {
        console.error("Failed to close workspace pane", error);
      });
    },
    [
      isController,
      maximizedTerminalId,
      onDestroy,
      onPick,
      persistGroupLayout,
      requestPaneFit,
      updateWorkspace,
    ],
  );

  // ---- prefix-key engine wiring (⌃B) ----
  // Workspace-owned prefix actions register into the shared dispatcher (the
  // window keydown listener lives in TerminalCanvas). Handlers sit in a ref
  // so the registration effect stays stable while calling the latest
  // closures.
  const prefixKey = usePrefixKey();
  const workspacePrefixActionsRef = useRef<
    Partial<Record<PrefixActionId, () => void>>
  >({});

  const toggleMaximizePane = useCallback(
    (terminalId: string) => {
      setMaximizedTerminalId((value) =>
        value === terminalId ? null : terminalId,
      );
      // Zoom no longer remounts the pane (it's a z-index overlay), so the
      // size change needs an explicit refit — mount-time fit doesn't happen.
      requestPaneFit(terminalId, { focusTerminalId: terminalId });
    },
    [requestPaneFit],
  );

  const toggleMaximizeActivePane = useCallback(() => {
    if (!activeTerminal) return;
    toggleMaximizePane(activeTerminal.id);
  }, [activeTerminal, toggleMaximizePane]);

  workspacePrefixActionsRef.current = {
    splitRight: () => void handleSplit("right"),
    splitDown: () => void handleSplit("down"),
    rotateLayout: handleRotateLayout,
    tilePanes: handleTileLayout,
    paneLeft: () => focusPaneByDirection("left"),
    paneRight: () => focusPaneByDirection("right"),
    paneUp: () => focusPaneByDirection("up"),
    paneDown: () => focusPaneByDirection("down"),
    zoomPane: toggleMaximizeActivePane,
    closePane: () => {
      if (activeTerminal) handleDestroy(activeTerminal);
    },
    nextTab: () => switchGroupByOffset(1),
    prevTab: () => switchGroupByOffset(-1),
    selectTab1: () => switchGroupByIndex(0),
    selectTab2: () => switchGroupByIndex(1),
    selectTab3: () => switchGroupByIndex(2),
    selectTab4: () => switchGroupByIndex(3),
    selectTab5: () => switchGroupByIndex(4),
    selectTab6: () => switchGroupByIndex(5),
    selectTab7: () => switchGroupByIndex(6),
    selectTab8: () => switchGroupByIndex(7),
    selectTab9: () => switchGroupByIndex(8),
  };

  useEffect(() => {
    for (const action of WORKSPACE_PREFIX_ACTIONS) {
      prefixKey.setActionHandler(action, () =>
        workspacePrefixActionsRef.current[action]?.(),
      );
    }
    // ⌃B ⌃B sends a literal Ctrl+B byte (0x02) to the focused terminal.
    prefixKey.setLiteralHandler(() => {
      activeCardRef.current?.sendInput("\x02");
    });
    return () => {
      for (const action of WORKSPACE_PREFIX_ACTIONS) {
        prefixKey.clearActionHandler(action);
      }
      prefixKey.setLiteralHandler(null);
    };
  }, [prefixKey]);

  // ---- desktop chrome command channel (TabBar / command palette) ----
  // Handlers change identity every render, so the ref is refilled on every
  // commit rather than memoized.
  useEffect(() => {
    if (!commandsRef) return;
    commandsRef.current = {
      selectGroup: (groupId) => activateGroup(groupId),
      prewarmGroup: (groupId) => {
        if (isTouch || groupId === workspaceRef.current.activeGroupId) return;
        const alreadyMounted = mountedGroups.some((g) => g.id === groupId);
        if (alreadyMounted) return;
        recentGroupIdsRef.current = [
          groupId,
          ...recentGroupIdsRef.current.filter((id) => id !== groupId),
        ].slice(0, 6);
        rerenderAfterHold();
      },
      selectTerminal: (terminalId) => {
        if (
          !workspaceRef.current.groups.some((group) =>
            containsTerminal(group.root, terminalId),
          )
        ) {
          return false;
        }
        activateTerminal(terminalId);
        return true;
      },
      focusTerminal: (terminalId) => {
        if (
          !workspaceRef.current.groups.some((group) =>
            containsTerminal(group.root, terminalId),
          )
        ) {
          return;
        }
        if (workspaceRef.current.activeTerminalId !== terminalId) {
          activateTerminal(terminalId);
        }
        if (!canType || isTouch) return;
        // Next frame: the pane may only now be mounted or no longer inert.
        requestAnimationFrame(() => {
          if (workspaceRef.current.activeTerminalId === terminalId) {
            activeCardRef.current?.focus();
          }
        });
      },
      fitVisiblePanes,
      reorderGroups: (sourceGroupId, targetGroupId, placement) =>
        void handleReorderGroups(sourceGroupId, targetGroupId, placement),
      reorderPane: (groupId, sourceTerminalId, targetTerminalId, placement) =>
        handleReorderPane(groupId, sourceTerminalId, targetTerminalId, placement),
      runPrefixAction: (action) =>
        workspacePrefixActionsRef.current[action]?.(),
    };
  });

  useEffect(
    () => () => {
      if (commandsRef) commandsRef.current = {};
    },
    [commandsRef],
  );

  useEffect(() => {
    onActiveGroupChange?.(workspace.activeGroupId);
  }, [onActiveGroupChange, workspace.activeGroupId]);

  // Right-clicking a desktop pane also focuses it (the leaf's onMouseDown),
  // so by the time a menu item is clicked the split/zoom handlers below see
  // that pane as the active one. Touch uses the same menu via long-press.
  const handlePaneContextMenu = useCallback(
    (terminalId: string, event: PaneMenuEvent) => {
      if (isCompact) return;
      event.preventDefault();
      setPaneMenu({ terminalId, x: event.clientX, y: event.clientY });
    },
    [isCompact],
  );

  // Desktop panes are fitted on explicit actions only (opening a terminal
  // keeps the size it has), but a pane the window or the sidebar resized
  // is refitted, without taking focus, once the resize settles.
  const fitVisiblePanes = useCallback(() => {
    if (isCompact || !isController) return;
    const group = getActiveWorkspaceGroup(workspaceRef.current);
    requestPaneFit(collectIds(group?.root ?? null), { focus: false });
  }, [isCompact, isController, requestPaneFit]);
  useEffect(() => {
    if (isTouch || isCompact || !isController) return;
    let timer: number | null = null;
    const onResize = () => {
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        timer = null;
        fitVisiblePanes();
      }, 150);
    };
    window.addEventListener("resize", onResize);
    return () => {
      if (timer !== null) window.clearTimeout(timer);
      window.removeEventListener("resize", onResize);
    };
  }, [fitVisiblePanes, isCompact, isController, isTouch]);

  // Fold/unfold and inner-screen rotation fire window.resize. Compact chrome
  // refits on mount via the leaf effect; the large workspace must request a
  // fit here because ResizeObserver only remeasures, it does not emit resize
  // frames. The keyboard on iOS moves only the visual viewport, so that is
  // watched too, or every pane but the active one stays clipped under it.
  // Touch workspaces also fit on mount; desktop mouse ones (above) don't.
  useEffect(() => {
    if (!isTouch || isCompact || !isController) return;
    const fitVisible = () => {
      const group = getActiveWorkspaceGroup(workspaceRef.current);
      requestPaneFit(collectIds(group?.root ?? null), {
        focusTerminalId: workspaceRef.current.activeTerminalId,
      });
    };
    fitVisible();
    window.addEventListener("resize", fitVisible);
    window.visualViewport?.addEventListener("resize", fitVisible);
    return () => {
      window.removeEventListener("resize", fitVisible);
      window.visualViewport?.removeEventListener("resize", fitVisible);
    };
  }, [isCompact, isController, isTouch, requestPaneFit]);

  if (isCompact) {
    // Compact P1 shell: the workspace renders chromeless inside
    // MobileWorkbench — the session title bar above and the key bar below (the
    // key bar lives inside TerminalCard) are the only permanent chrome.
    return (
      <div
        data-testid="expanded-terminal"
        style={{
          flex: 1,
          minHeight: 0,
          background: colors.termBg,
          display: "flex",
          flexDirection: "column",
          overflow: "hidden",
        }}
      >
        <div
          style={{
            flex: 1,
            minHeight: 0,
            display: "flex",
            position: "relative",
            // The covers stack in here, never over the sheets around it.
            isolation: "isolate",
          }}
        >
          {activeTerminal ? (
            <>
              {/* Keyed slots for active, outgoing cover, and LRU warm mobile
                  panes: keeping recent terminals mounted in hidden layers makes
                  switching back and forth on mobile 0ms instant with no
                  WebSocket/tmux reconnect. */}
              {mountedCompactIds.map((termId) => {
                const paneTerminal = terminalsById.get(termId);
                if (!paneTerminal) return null;
                const isActivePane = termId === activeTerminal.id;
                const isCoverPane = termId === compactCoverTerminal?.id;
                const isHiddenKeepAlive = !isActivePane && !isCoverPane;
                return (
                  <div
                    key={paneTerminal.id}
                    data-testid={
                      isCoverPane
                        ? compactHeldTerminal
                          ? "compact-held-pane"
                          : "compact-fading-pane"
                        : isHiddenKeepAlive
                          ? `compact-keepalive-layer-${paneTerminal.id}`
                          : undefined
                    }
                    inert={isCoverPane || isHiddenKeepAlive ? true : undefined}
                    aria-hidden={isCoverPane || isHiddenKeepAlive ? true : undefined}
                    onAnimationEnd={
                      isCoverPane
                        ? (event) => {
                            // The dim, bar and cursor animate inside; only the
                            // pane's own fade ends it.
                            if (event.target !== event.currentTarget) return;
                            finishCompactFade(paneTerminal.id);
                          }
                        : undefined
                    }
                    style={
                      isActivePane
                        ? { flex: 1, minWidth: 0, minHeight: 0, display: "flex" }
                        : isCoverPane
                          ? {
                              position: "absolute",
                              inset: 0,
                              zIndex: 1,
                              display: "flex",
                              pointerEvents: "none",
                              animation: compactHeldTerminal
                                ? undefined
                                : `offdeskFadeOut ${COMPACT_FADE_MS}ms ease-out both`,
                            }
                          : {
                              position: "absolute",
                              inset: 0,
                              zIndex: 0,
                              visibility: "hidden",
                              pointerEvents: "none",
                              display: "flex",
                            }
                    }
                  >
                    <WorkspacePaneLeaf
                      terminal={paneTerminal}
                      isActive={isActivePane}
                      isVisible={!isHiddenKeepAlive}
                      testIdOverride={
                        isHiddenKeepAlive
                          ? `compact-keepalive-pane-${paneTerminal.id}`
                          : undefined
                      }
                      isController={isController}
                      canType={canType}
                      eventsReconnecting={eventsReconnecting}
                      deviceId={deviceId}
                      isCompact
                      isTouch={isTouch}
                      focusRing={isActivePane && activeGroupPaneCount > 1}
                      fitRequestNonce={
                        isActivePane &&
                        fitRequest?.terminalIds.includes(paneTerminal.id)
                          ? fitRequest.nonce
                          : null
                      }
                      fitRequestShouldFocus={
                        isActivePane &&
                        fitRequest?.focusTerminalId === paneTerminal.id
                      }
                      onActiveRef={
                        isActivePane
                          ? handleActiveCardRef
                          : NOOP_ACTIVE_REF
                      }
                      onFitRequestHandled={handleFitRequestHandled}
                      onFocus={activateTerminal}
                      onDestroy={handleDestroy}
                      onRequestControl={onRequestControl}
                      onReleaseControl={onReleaseControl}
                      onReady={releaseCompactHold}
                    />
                    {isCoverPane && (
                      /* Frozen while fading, so the dim and bar leave with the
                         screen instead of jumping away or still fading in. */
                      <CompactSwitchProgress paused={!compactHeldTerminal} />
                    )}
                  </div>
                );
              })}
              {compactCover}
            </>
          ) : (
            <EmptyWorkspaceGroup
              group={activeGroup}
              isController={isController}
              onNewPane={() => void handleSplit("right")}
            />
          )}
        </div>
      </div>
    );
  }

  const paneMenuTerminal = paneMenu
    ? terminalsById.get(paneMenu.terminalId) ?? null
    : null;
  const paneMenuItems: ContextMenuEntry[] = paneMenuTerminal
    ? [
        ...(isTauriMobile()
          ? []
          : [pinAction(pins, paneMenuTerminal), { type: "separator" as const }]),
        {
          label: "split right",
          shortcut: formatPrefixBinding("splitRight"),
          disabled: !isController || activeGroupFull,
          onClick: () => void handleSplit("right"),
        },
        {
          label: "split down",
          shortcut: formatPrefixBinding("splitDown"),
          disabled: !isController || activeGroupFull,
          onClick: () => void handleSplit("down"),
        },
        {
          label: "rotate layout",
          shortcut: formatPrefixBinding("rotateLayout"),
          disabled: !isController || activeGroupPaneCount < 2,
          onClick: handleRotateLayout,
        },
        {
          label: "tile panes",
          shortcut: formatPrefixBinding("tilePanes"),
          disabled: !isController || activeGroupPaneCount < 2,
          onClick: handleTileLayout,
        },
        {
          label: "zoom",
          shortcut: formatPrefixBinding("zoomPane"),
          onClick: toggleMaximizeActivePane,
        },
        {
          label: "fit to window",
          disabled: !isController,
          // Same behaviour as the deleted toolbar Fit button: the pane is
          // already active (right-click focused it), and the fit always
          // emits a resize frame — e2e fit-stability contracts rely on it.
          onClick: handleFit,
        },
        { type: "separator" },
        {
          label: "move pane to tab",
          disabled: !isController,
          onClick: () => {},
          children: [
            (() => {
              // Ungrouping drops the pane into the cwd fallback tab, which
              // is capped the same way.
              const cwdTab =
                workspace.groups.find(
                  (group) =>
                    !group.persistent && group.cwd === paneMenuTerminal.cwd,
                ) ?? null;
              const full =
                isWorkspaceGroupFull(cwdTab) &&
                !containsTerminal(cwdTab?.root ?? null, paneMenuTerminal.id);
              return {
                label: full ? "cwd (full)" : "cwd",
                disabled: full,
                onClick: () => void onAssignGroup(paneMenuTerminal, null),
              };
            })(),
            ...workspace.groups
              .filter((group) => group.persistent && group.workspaceGroupId)
              .map((group) => {
                // A tab already at the cap cannot take the pane — the hub
                // rejects the assignment too.
                const full =
                  isWorkspaceGroupFull(group) &&
                  !containsTerminal(group.root, paneMenuTerminal.id);
                return {
                  label: full
                    ? `${group.label} (full)`
                    : group.label,
                  disabled: full,
                  onClick: () =>
                    void onAssignGroup(
                      paneMenuTerminal,
                      group.workspaceGroupId ?? null,
                    ),
                };
              }),
          ],
        },
        { type: "separator" },
        {
          label: "close pane",
          shortcut: formatPrefixBinding("closePane"),
          disabled: !isController,
          onClick: () => handleDestroy(paneMenuTerminal),
        },
      ]
    : [];

  return (
    <div
      data-testid="expanded-terminal"
      style={{
        flex: 1,
        minHeight: 0,
        background: colors.termBg,
        display: "flex",
        flexDirection: "column",
        overflow: "hidden",
      }}
    >
      <div
        style={{
          flex: 1,
          minHeight: 0,
          background: colors.lineSoft,
        }}
      >
        {activeGroup?.root ? (
          // Every mounted group's tree renders stacked in one relative
          // container; the wrapper key keeps the tree (xterm + WS + tmux
          // attach) alive across group switches. The hidden group uses
          // visibility, NOT display:none — layout must keep running so
          // ResizeObserver/fit stay correct while hidden. Zoom renders
          // INSIDE the pane tree as a z-index overlay so the other panes
          // (and the zoomed pane itself) keep their xterm instances
          // mounted — see WorkspacePaneTree.
          <div
            style={{
              position: "relative",
              width: "100%",
              height: "100%",
              minWidth: 0,
              minHeight: 0,
            }}
          >
            {mountedGroups.map((group) => {
              const isActiveGroup = group.id === activeGroup.id;
              // Held over the incoming group until that one has drawn.
              const isHeldGroup = group.id === heldGroupId;
              return (
                <div
                  key={group.id}
                  data-testid={`group-layer-${group.id}`}
                  data-held={isHeldGroup ? "true" : undefined}
                  style={{
                    position: "absolute",
                    inset: 0,
                    visibility:
                      isActiveGroup || isHeldGroup ? "visible" : "hidden",
                    pointerEvents: isActiveGroup ? "auto" : "none",
                    zIndex: isHeldGroup ? 2 : isActiveGroup ? 1 : 0,
                    // Opaque, so the split gaps don't show the group below.
                    background: isHeldGroup ? colors.lineSoft : undefined,
                  }}
                >
                  {group.root ? (
                    <WorkspacePaneTree
                      node={group.root}
                      // A hidden group's tree gets no active leaf (two
                      // active leaves race focus/onActiveRef — see the
                      // zoom comment in WorkspacePaneTree) and no zoom or
                      // fit requests; those are re-issued on switch-back.
                      maximizedTerminalId={
                        isActiveGroup && isWorkspaceVisible ? maximizedTerminalId : null
                      }
                      terminalsById={
                        isActiveGroup
                          ? terminalsById
                          : hiddenTerminalsById
                      }
                      activeTerminalId={
                        isActiveGroup && isWorkspaceVisible ? activeTerminal?.id ?? null : null
                      }
                      isVisible={(isActiveGroup || isHeldGroup) && isWorkspaceVisible}
                      isController={isController}
                      canType={canType}
                      eventsReconnecting={eventsReconnecting}
                      deviceId={deviceId}
                      isTouch={isTouch}
                      focusRing={collectIds(group.root).length > 1}
                      fitRequest={isActiveGroup && isWorkspaceVisible ? fitRequest : null}
                      onActiveRef={handleActiveCardRef}
                      onFitRequestHandled={handleFitRequestHandled}
                      onFocus={activateTerminal}
                      onReady={markGroupPaneReady}
                      onDestroy={handleDestroy}
                      onToggleMaximize={toggleMaximizePane}
                      onSplitRight={
                        isController && !activeGroupFull
                          ? handleSplitRight
                          : undefined
                      }
                      onPaneContextMenu={handlePaneContextMenu}
                      onRequestControl={onRequestControl}
                      onReleaseControl={onReleaseControl}
                    />
                  ) : null}
                </div>
              );
            })}
          </div>
        ) : maximizedTerminalId ? (
          // Defensive: a zoom without a layout tree (shouldn't happen in
          // practice) still renders the terminal full-size.
          <WorkspacePaneLeaf
            terminal={
              terminalsById.get(maximizedTerminalId) ??
              activeTerminal ??
              terminal
            }
            isActive
            isController={isController}
            canType={canType}
            eventsReconnecting={eventsReconnecting}
            deviceId={deviceId}
            isCompact={false}
            isTouch={isTouch}
            focusRing={activeGroupPaneCount > 1}
            fitRequestNonce={
              fitRequest?.terminalIds.includes(maximizedTerminalId)
                ? fitRequest.nonce
                : null
            }
            fitRequestShouldFocus={
              fitRequest?.focusTerminalId === maximizedTerminalId
            }
            onActiveRef={handleActiveCardRef}
            onFitRequestHandled={handleFitRequestHandled}
            onFocus={activateTerminal}
            onDestroy={handleDestroy}
            onPaneContextMenu={handlePaneContextMenu}
            onRequestControl={onRequestControl}
            onReleaseControl={onReleaseControl}
          />
        ) : (
          <EmptyWorkspaceGroup
            group={activeGroup}
            isController={isController}
            onNewPane={() => void handleSplit("right")}
          />
        )}
      </div>
      {paneMenu && paneMenuTerminal && (
        <ContextMenu
          x={paneMenu.x}
          y={paneMenu.y}
          items={paneMenuItems}
          onClose={() => setPaneMenu(null)}
        />
      )}
    </div>
  );
}

export const TerminalWorkspace = memo(TerminalWorkspaceComponent);

// Renders the layout tree as a FLAT list of absolutely positioned panes
// keyed by terminal id inside one relative container. Compared to the old
// recursive div tree this means layout changes (rotate, close, split, drag
// ratios, zoom) only move rects around: React reconciles by key and never
// unmounts a surviving pane, so its xterm instance, WebSocket, and the
// machine-side tmux attach all stay alive. Zoom is a z-index overlay — the
// covered panes keep their real size, so no spurious refits reach tmux.
//
// Touch workspaces (Fold inner screen, ~760-840 CSS px wide) render every
// split stacked as a single column: side-by-side terminals get ~40 cols
// each, too narrow to read. Only the rendering is overridden — the split
// direction persisted on the hub is untouched, so the same group keeps its
// saved side-by-side arrangement on desktop clients.
const WorkspacePaneTree = memo(function WorkspacePaneTree({
  node,
  maximizedTerminalId,
  terminalsById,
  activeTerminalId,
  isVisible = true,
  isController,
  canType,
  eventsReconnecting,
  deviceId,
  isTouch,
  focusRing = true,
  fitRequest,
  onActiveRef,
  onFitRequestHandled,
  onFocus,
  onReady,
  onDestroy,
  onToggleMaximize,
  onSplitRight,
  onPaneContextMenu,
  onRequestControl,
  onReleaseControl,
}: {
  node: WorkspacePaneNode;
  maximizedTerminalId: string | null;
  terminalsById: Map<string, TerminalInfo>;
  activeTerminalId: string | null;
  isVisible?: boolean;
  isController: boolean;
  canType: boolean;
  eventsReconnecting: boolean;
  deviceId: string;
  isTouch: boolean;
  focusRing?: boolean;
  fitRequest: WorkspaceFitRequest | null;
  onActiveRef: (ref: TerminalCardRef | null) => void;
  onFitRequestHandled: (nonce: number, terminalId: string) => void;
  onFocus: (id: string, options?: { skipSameGroupFit?: boolean }) => void;
  /** A pane's first screen is up, or its attach failed. */
  onReady?: (terminalId: string) => void;
  onDestroy: (terminal: TerminalInfo) => void;
  onToggleMaximize?: (terminalId: string) => void;
  onSplitRight?: () => void;
  onPaneContextMenu: (
    terminalId: string,
    event: PaneMenuEvent,
  ) => void;
  onRequestControl?: (machineId: string) => void;
  onReleaseControl?: (machineId: string) => void;
}) {
  const panes = flattenWorkspacePanes(node, { stackVertically: isTouch });
  return (
    <div
      style={{
        position: "relative",
        width: "100%",
        height: "100%",
        minWidth: 0,
        minHeight: 0,
      }}
    >
      {panes.map((pane) => {
        const terminal = terminalsById.get(pane.terminalId);
        if (!terminal) return null;
        const isMaximized = pane.terminalId === maximizedTerminalId;
        return (
          <div
            key={pane.terminalId}
            style={
              isMaximized
                ? {
                    position: "absolute",
                    inset: 0,
                    zIndex: 1,
                    background: colors.termBg,
                  }
                : {
                    position: "absolute",
                    left: `${pane.left * 100}%`,
                    top: `${pane.top * 100}%`,
                    width: `${pane.width * 100}%`,
                    height: `${pane.height * 100}%`,
                  }
            }
          >
            <WorkspacePaneLeaf
              terminal={terminal}
              // While a zoom overlay is up, the zoomed pane is the ONLY
              // active one — even if activeTerminalId points elsewhere
              // (external switches don't clear the zoom). Two mounted
              // panes must never both be active: their focus effects and
              // onActiveRef would race, sending keystrokes to the covered
              // pane. This matches the pre-flat behavior, where zoom
              // rendered a single hardcoded-active leaf.
              isActive={
                maximizedTerminalId !== null
                  ? isMaximized
                  : terminal.id === activeTerminalId
              }
              isVisible={isVisible && (maximizedTerminalId === null || isMaximized)}
              isController={isController}
              canType={canType}
              eventsReconnecting={eventsReconnecting}
              deviceId={deviceId}
              isCompact={false}
              isTouch={isTouch}
              focusRing={focusRing}
              fitRequestNonce={
                fitRequest?.terminalIds.includes(terminal.id)
                  ? fitRequest.nonce
                  : null
              }
              fitRequestShouldFocus={
                fitRequest?.focusTerminalId === terminal.id
              }
              onActiveRef={onActiveRef}
              onFitRequestHandled={onFitRequestHandled}
              onFocus={onFocus}
              onReady={onReady}
              onDestroy={onDestroy}
              isMaximized={isMaximized}
              canMaximize={panes.length > 1 || isMaximized}
              onToggleMaximize={onToggleMaximize}
              onSplitRight={onSplitRight}
              onPaneContextMenu={onPaneContextMenu}
              onRequestControl={onRequestControl}
              onReleaseControl={onReleaseControl}
            />
          </div>
        );
      })}
    </div>
  );
});

export const WorkspacePaneLeaf = memo(function WorkspacePaneLeaf({
  terminal,
  isActive,
  isVisible = true,
  testIdOverride,
  isController,
  canType,
  eventsReconnecting,
  deviceId,
  isCompact,
  isTouch,
  focusRing = true,
  fitRequestNonce,
  fitRequestShouldFocus,
  onActiveRef,
  onFitRequestHandled,
  onFocus,
  onDestroy,
  isMaximized = false,
  canMaximize = false,
  onToggleMaximize,
  onSplitRight,
  onPaneContextMenu,
  onRequestControl,
  onReleaseControl,
  onReady,
}: {
  terminal: TerminalInfo;
  isActive: boolean;
  isVisible?: boolean;
  testIdOverride?: string;
  isController: boolean;
  canType: boolean;
  eventsReconnecting: boolean;
  deviceId: string;
  isCompact: boolean;
  isTouch: boolean;
  // False when the group has a single pane — a lone pane renders the plain
  // line border instead of the focused-pane accent ring.
  focusRing?: boolean;
  fitRequestNonce: number | null;
  fitRequestShouldFocus: boolean;
  onActiveRef: (ref: TerminalCardRef | null) => void;
  onFitRequestHandled: (nonce: number, terminalId: string) => void;
  onFocus: (id: string, options?: { skipSameGroupFit?: boolean }) => void;
  onDestroy: (terminal: TerminalInfo) => void;
  isMaximized?: boolean;
  canMaximize?: boolean;
  onToggleMaximize?: (terminalId: string) => void;
  onSplitRight?: () => void;
  onPaneContextMenu?: (
    terminalId: string,
    event: PaneMenuEvent,
  ) => void;
  onRequestControl?: (machineId: string) => void;
  onReleaseControl?: (machineId: string) => void;
  onReady?: (terminalId: string) => void;
}) {
  const cardRef = useRef<TerminalCardRef>(null);
  const terminalId = terminal.id;
  const [paneViewMode, setPaneViewMode] = useState<TerminalViewMode>(() =>
    loadTerminalViewMode(terminalId),
  );
  useEffect(() => {
    setPaneViewMode(loadTerminalViewMode(terminalId));
  }, [terminalId]);
  // A Bot picked from the Team list asks for chat view on a pane that may already be mounted.
  useEffect(() => {
    const onRequest = (event: Event) => {
      const detail = (event as CustomEvent<{ terminalId: string; mode: TerminalViewMode }>).detail;
      if (detail?.terminalId === terminalId) setPaneViewMode(detail.mode);
    };
    window.addEventListener(VIEW_MODE_REQUEST_EVENT, onRequest);
    return () => window.removeEventListener(VIEW_MODE_REQUEST_EVENT, onRequest);
  }, [terminalId]);
  const handleSelectPaneViewMode = useCallback(
    (nextMode: TerminalViewMode) => {
      setPaneViewMode(nextMode);
      saveTerminalViewMode(terminalId, nextMode);
    },
    [terminalId],
  );
  const handleReady = useCallback(
    () => onReady?.(terminalId),
    [onReady, terminalId],
  );
  const handleToggleMaximize = useCallback(
    () => onToggleMaximize?.(terminalId),
    [onToggleMaximize, terminalId],
  );
  const handleClose = useCallback(
    () => onDestroy(terminal),
    [onDestroy, terminal],
  );

  // A compact pane only goes inactive while it is held over its successor
  // (see the compact switch hold): drop its focus so typing and the soft
  // keyboard leave it, as they did when a switch unmounted it.
  useEffect(() => {
    if (isActive || !isCompact) return;
    cardRef.current?.blur();
  }, [isActive, isCompact]);
  const longPress = useLongPress((point) => {
    onFocus(terminal.id);
    onPaneContextMenu?.(terminal.id, {
      clientX: point.x,
      clientY: point.y,
      preventDefault: () => {},
    });
  }, Boolean(isTouch && onPaneContextMenu));

  useEffect(() => {
    if (!isActive) return;
    const frame = requestAnimationFrame(() => {
      if (isCompact && isController) {
        cardRef.current?.fitToContainer({ skipIfUnchanged: true });
      } else if (canType && !isTouch) {
        cardRef.current?.focus();
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [canType, isActive, isCompact, isController, isTouch, terminal.id]);

  useEffect(() => {
    if (!isController || fitRequestNonce === null) return;
    let secondFrame = 0;
    const firstFrame = requestAnimationFrame(() => {
      secondFrame = requestAnimationFrame(() => {
        const card = cardRef.current;
        if (!card) return;
        card.fitToContainer({
          skipIfUnchanged: true,
          focusAfterFit: fitRequestShouldFocus,
        });
        onFitRequestHandled(fitRequestNonce, terminal.id);
      });
    });
    return () => {
      cancelAnimationFrame(firstFrame);
      if (secondFrame) cancelAnimationFrame(secondFrame);
    };
  }, [
    fitRequestNonce,
    fitRequestShouldFocus,
    isController,
    onFitRequestHandled,
    terminal.id,
  ]);

  useEffect(() => {
    if (!isActive) return;
    onActiveRef(cardRef.current);
    return () => onActiveRef(null);
  }, [isActive, onActiveRef]);

  return (
    <div
      data-testid={testIdOverride ?? `workspace-pane-${terminal.id}`}
      onMouseDown={() => onFocus(terminal.id)}
      onMouseMove={(event) => {
        if (isTouch || isActive) return;
        const target = event.target;
        if (target instanceof Element && target.closest("button")) return;
        onFocus(terminal.id, { skipSameGroupFit: true });
      }}
      onContextMenu={(event) => onPaneContextMenu?.(terminal.id, event)}
      onPointerDown={(event) => {
        if (
          event.target instanceof Element &&
          event.target.closest('[data-testid="terminal-select-overlay"]')
        ) {
          return;
        }
        longPress.onPointerDown(event);
      }}
      onPointerMove={longPress.onPointerMove}
      onPointerUp={longPress.onPointerUp}
      onPointerCancel={longPress.onPointerCancel}
      style={{
        width: "100%",
        height: "100%",
        minWidth: 0,
        minHeight: 0,
        display: "flex",
        flexDirection: "column",
        background: colors.termBg,
        // Split panes sit 1px apart on the hairline colour (the frame
        // behind them); the focused one of a split gets a faint accent
        // edge as well as the lit ● in its header.
        boxSizing: "border-box",
        border: `0.5px solid ${colors.lineSoft}`,
        boxShadow:
          isActive && focusRing
            ? `inset 0 0 0 1px ${colorAlpha.accentLine}`
            : "none",
        overflow: "hidden",
      }}
    >
      {!isCompact && (
        <PaneHeader
          terminal={terminal}
          active={isActive && focusRing}
          isController={isController}
          isTouch={isTouch}
          isMaximized={isMaximized}
          canMaximize={canMaximize}
          viewMode={paneViewMode}
          onSelectViewMode={handleSelectPaneViewMode}
          onToggleMaximize={
            onToggleMaximize ? handleToggleMaximize : undefined
          }
          onSplitRight={onSplitRight}
          onClose={handleClose}
        />
      )}
      <TerminalCard
        ref={cardRef}
        terminal={terminal}
        displayMode="tab"
        isCompact={isCompact}
        isTouch={isTouch}
        isActive={isActive}
        isVisible={isVisible}
        isController={isController}
        canType={canType}
        eventsReconnecting={eventsReconnecting}
        reconnectIndicatorActive={isActive}
        deviceId={deviceId}
        viewMode={isCompact ? undefined : paneViewMode}
        onViewModeChange={isCompact ? undefined : handleSelectPaneViewMode}
        onSelectTab={NOOP_SELECT_TAB}
        onDestroy={onDestroy}
        onRequestControl={onRequestControl}
        onReleaseControl={onReleaseControl}
        onReady={onReady ? handleReady : undefined}
      />
    </div>
  );
});

// Over the held pane of a compact switch: the screen dims under a progress
// bar. Both fade in only after a moment, so a switch that is ready at once
// shows neither.
function CompactSwitchProgress({ paused }: { paused: boolean }) {
  const playState = paused ? "paused" : "running";
  return (
    <div
      data-testid="compact-switch-progress"
      style={{
        position: "absolute",
        inset: 0,
        background: "rgba(0, 0, 0, 0.35)",
        animation: "offdeskFadeIn 160ms ease-out 150ms both",
        animationPlayState: playState,
        overflow: "hidden",
      }}
    >
      <span
        style={{
          display: "block",
          width: "38%",
          height: 2,
          background: colors.accent,
          animation: "offdeskReconnect 1.1s ease-in-out infinite",
          animationPlayState: playState,
        }}
      />
    </div>
  );
}

// The line above each desktop pane: ● when it has the keyboard, the program,
// where it runs, and — for terminals an agent opened through the CLI — the
// robot `agent` marker. 30px under the tab bar; with the sessions sidebar
// pinned instead it is the top row, as tall as the sidebar's (40px, set as
// --pane-header-height by TerminalCanvas).
const PaneHeader = memo(function PaneHeader({
  terminal,
  active,
  isController,
  isTouch,
  isMaximized,
  canMaximize,
  viewMode,
  onSelectViewMode,
  onToggleMaximize,
  onSplitRight,
  onClose,
}: {
  terminal: TerminalInfo;
  active: boolean;
  isController: boolean;
  isTouch: boolean;
  isMaximized: boolean;
  canMaximize: boolean;
  viewMode: TerminalViewMode;
  onSelectViewMode: (mode: TerminalViewMode) => void;
  onToggleMaximize?: () => void;
  onSplitRight?: () => void;
  onClose: () => void;
}) {
  const opener = terminal.opened_by;
  const title = displayTerminalTitle(terminal);
  const { bots } = useTerminalBots();
  const bot = botForTerminal(bots, terminal.id);
  // Pinning is a preference of this device, so it needs no machine control.
  const pin = pinAction(usePinnedTerminals(), terminal);
  const canPin = !isTouch && !isTauriMobile();
  const shortCwd = shortenCwd(terminal.cwd);
  return (
    <div
      data-testid={`pane-header-${terminal.id}`}
      className="odk-pane-header"
      style={{
        flexShrink: 0,
        display: "flex",
        alignItems: "center",
        gap: 10,
        minHeight: "var(--pane-header-height, 30px)",
        padding: "0 12px 0 16px",
        borderBottom: `1px solid ${colors.bg3}`,
        // The page colour: the same as the terminal in the dark theme, a
        // paper title strip over the (always dark) terminal in the light one.
        background: colors.bg0,
        fontFamily: "var(--font-display)",
        fontSize: rem(11.5),
        color: colors.fg3,
        minWidth: 0,
      }}
    >
      <span aria-hidden="true" style={{ color: active ? colors.accent : colors.fg3 }}>
        {active ? "●" : "○"}
      </span>
      <span style={{ color: colors.fg0, whiteSpace: "nowrap" }}>{title}</span>
      {shortCwd && (
        <span
          title={terminal.cwd}
          style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", direction: "rtl", textAlign: "left" }}
        >
          {"\u200e" + shortCwd}
        </span>
      )}
      <span style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
        <TerminalViewModeToggle viewMode={viewMode} onSelect={onSelectViewMode} />
        {opener && (
          <AgentMarker
            label={opener.label}
            testId={`pane-opener-${terminal.id}`}
          />
        )}
        {!isTouch && (
          <span className="odk-pane-actions">
            <button
              type="button"
              className="odk-pane-action-btn"
              data-testid={`pane-action-bot-${terminal.id}`}
              aria-label={bot ? "编辑 Bot…" : "设为 Bot…"}
              aria-pressed={Boolean(bot)}
              title={bot ? `Bot：${bot.name}（点击编辑）` : "设为 Bot…"}
              style={bot ? { color: colors.accent } : undefined}
              onMouseDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                if (bot) {
                  openBotDialog({ kind: "edit", bot });
                } else {
                  openBotDialog({
                    kind: "adopt",
                    terminalId: terminal.id,
                    defaultName: title,
                  });
                }
              }}
            >
              <Bot size={12} aria-hidden />
            </button>
            {canPin && (
              <button
                type="button"
                className="odk-pane-action-btn"
                data-testid={`pane-action-pin-${terminal.id}`}
                aria-label={pin.label}
                aria-pressed={pin.pinned}
                title={pin.disabled ? "标题栏固定已满" : pin.label}
                disabled={pin.disabled}
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  pin.onClick();
                }}
              >
                <Pin size={12} fill={pin.pinned ? "currentColor" : "none"} aria-hidden />
              </button>
            )}
            {isController && canMaximize && onToggleMaximize && (
              <button
                type="button"
                className="odk-pane-action-btn"
                data-testid={`pane-action-maximize-${terminal.id}`}
                aria-label={isMaximized ? "Restore pane" : "Maximize pane"}
                title={isMaximized ? "Restore pane" : "Maximize pane"}
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleMaximize();
                }}
              >
                {isMaximized ? <Minimize2 size={12} aria-hidden /> : <Maximize2 size={12} aria-hidden />}
              </button>
            )}
            {isController && onSplitRight && (
              <button
                type="button"
                className="odk-pane-action-btn"
                data-testid={`pane-action-split-${terminal.id}`}
                aria-label="Split right"
                title="Split right"
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  onSplitRight();
                }}
              >
                <Columns2 size={12} aria-hidden />
              </button>
            )}
            {isController && (
              <button
                type="button"
                className="odk-pane-action-btn"
                data-testid={`pane-action-close-${terminal.id}`}
                aria-label="Close pane"
                title="Close pane"
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  onClose();
                }}
              >
                <X size={12} aria-hidden />
              </button>
            )}
          </span>
        )}
      </span>
    </div>
  );
});

function EmptyWorkspaceGroup({
  group,
  isController,
  onNewPane,
}: {
  group: WorkspaceGroup | null;
  isController: boolean;
  onNewPane: () => void;
}) {
  return (
    <div
      data-testid="workspace-empty-group"
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        background: colors.bg0,
        border: `1px solid ${colors.lineSoft}`,
      }}
    >
      <Button
        kind="secondary"
        disabled={!isController || !group}
        onClick={onNewPane}
      >
        new pane
      </Button>
    </div>
  );
}

const drawerNewButtonStyle: CSSProperties = {
  width: "100%",
  height: 38,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  gap: 6,
  borderRadius: 7,
  border: `1px solid ${colors.lineSoft}`,
  background: colors.bg2,
  color: colors.fg1,
  fontSize: rem(13),
  fontWeight: 700,
};

// Save queues are keyed `${machineId}\u0000${groupId}`; group ids are
// unique across machines, so the machine part can be dropped.
function pendingLayoutSaveGroupIds(
  queues: ReadonlyMap<string, unknown>,
): Set<string> {
  return new Set(
    Array.from(queues.keys(), (key) => key.slice(key.indexOf("\u0000") + 1)),
  );
}

function collectIds(root: WorkspacePaneNode | null): string[] {
  if (!root) return [];
  if (root.type === "leaf") return [root.terminalId];
  return [...collectIds(root.first), ...collectIds(root.second)];
}

function reorderWorkspaceGroupsForDisplay(
  groups: WorkspaceGroup[],
  sourceGroupId: string,
  targetGroupId: string,
  placement: GroupDropPlacement,
): WorkspaceGroup[] {
  return moveRelative(
    groups,
    sourceGroupId,
    targetGroupId,
    placement,
    (group) => group.id,
  );
}

function moveRelative<T>(
  items: T[],
  sourceGroupId: string,
  targetGroupId: string,
  placement: GroupDropPlacement,
  getId: (item: T) => string,
): T[] {
  const next = items.slice();
  const sourceIndex = next.findIndex((item) => getId(item) === sourceGroupId);
  if (sourceIndex === -1) return items;
  const [source] = next.splice(sourceIndex, 1);
  const targetIndex = next.findIndex((item) => getId(item) === targetGroupId);
  if (targetIndex === -1) return items;
  next.splice(placement === "after" ? targetIndex + 1 : targetIndex, 0, source);
  return next;
}

function containsTerminal(root: WorkspacePaneNode | null, terminalId: string) {
  return collectIds(root).includes(terminalId);
}
