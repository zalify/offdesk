// The desktop sessions sidebar (wireframes R01/R02, "Sidebar restyle" page of
// the Offdesk DEV design canvas; docs/plans/2026-11-10-sidebar-restyle.md).
//
// Pinned at the window's left edge, full height, in place of the tab bar:
// the top row (hide, latest-output order, new tab), the machine switcher with
// its load and round trip, then every terminal of the machine as a one-line
// row under its tab — title, age or `waiting`, one state mark — and the panel
// icons at the foot, as tall as the status line beside it. Rename, close and
// "move to" live on hover, the tab's ⋯ and right-click; tabs reorder and
// terminals move by dragging. A window too narrow to pin it opens the same
// list as a drawer over the panes (from the tab bar's ≡), without the machine
// row and the foot, which the tab bar already has.

import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { MouseEvent as ReactMouseEvent } from "react";
import { Bot, CheckSquare, ChevronDown, ChevronRight, Ellipsis, Folder, FolderGit2, Globe, History, Home, MessageCircle, PanelLeft, Pencil, Plus, Settings as SettingsIcon, Smartphone, SquareTerminal, X } from "lucide-react";
import type { MachineInfo, ResourceStats, SpaceInfo, TerminalInfo } from "@offdesk/shared";
import { MAX_PANES_PER_TAB } from "@offdesk/shared";

import { displayTerminalTitle } from "@/lib/displayTerminalTitle";
import { botForTerminal, openBotDialog, openLedger, useTerminalBots } from "@/lib/botsStore";
import { BotAvatar } from "./BotAvatar.web";
import { TeamSection } from "./TeamSection.web";
import { readTerminalsCollapsed, writeTerminalsCollapsed } from "@/lib/teamHome";
import type { TerminalBot } from "@/lib/terminalBotsApi";
import { useLiveMachineStats, useLiveRttMs } from "@/lib/liveMetricsStore";
import { useSidebarHoverPreferences } from "@/lib/sidebarHoverPreferences";
import { terminalOpenerDescription } from "@/lib/terminalOpener";
import { collectPaneTerminalIds, type WorkspaceGroup } from "@/lib/terminalWorkspaceLayout";
import { countWaitingBySpace, DEFAULT_SPACE_COLOR, filterGroupsBySpace } from "@/lib/spaces";
import {
  activityAge,
  groupWaitingCount,
  readSessionOrder,
  sessionRows,
  sessionState,
  writeSessionOrder,
  type SessionOrder,
  type SessionState,
} from "@/lib/sessionList";
import { ContextMenu, type ContextMenuEntry } from "./ContextMenu";
import { HostSwitcher } from "./HostSwitcher.web";
import { LoadGlyph, loadLabel } from "./MachineLoad.web";
import { Button } from "./Primitives.web";
import "./SessionsSidebar.css";

export type SessionsDropPlacement = "before" | "after";

// Distance (px) a press must travel before it becomes a drag.
const DRAG_THRESHOLD_PX = 4;
// Short dwell before hover-switching Space or Terminal so accidental pointer
// sweeps across the sidebar don't thrash the active selection.
const HOVER_SWITCH_DELAY_MS = 90;

function isFineMousePointer(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return true;
  }
  return !window.matchMedia("(pointer: coarse)").matches;
}

/** The machine row: the switcher, its load and the round trip. */
export interface SessionsSidebarMachine {
  machines: MachineInfo[];
  activeMachineId: string | null;
  controlLeases: Record<string, string>;
  deviceId: string | null;
  machineStats?: Record<string, ResourceStats>;
  terminals: TerminalInfo[];
  stats?: ResourceStats | undefined;
  rttMs?: number | null;
  onSelectMachine: (id: string) => void;
  onAddMachine: () => void;
  onRemoveHost: (machineId: string) => void;
}

/** The foot: the places that open over the panes. */
export interface SessionsSidebarPanels {
  filesButton?: { open: boolean };
  onToggleFiles?: () => void;
  browserButton?: { count: number; needsPerson: boolean; open: boolean };
  onToggleBrowser?: () => void;
  onOpenPhone?: () => void;
  onOpenChat?: () => void;
  onOpenTodos?: () => void;
  todosTodayCount?: number;
  todosOpen?: boolean;
  onOpenSettings: () => void;
}

interface SessionsSidebarProps {
  placement: "sidebar" | "drawer";
  machineName: string;
  groups: WorkspaceGroup[];
  terminalsById: Map<string, TerminalInfo>;
  activeTerminalId: string | null;
  canManage: boolean;
  /** Sidebar only; the drawer leaves both to the tab bar. */
  machine?: SessionsSidebarMachine;
  panels?: SessionsSidebarPanels;
  /** Hides the sidebar, or closes the drawer. */
  onHide: () => void;
  onSelectTerminal: (terminalId: string) => void;
  onNewGroup: () => void;
  onNewTerminal: (group: WorkspaceGroup) => void;
  onRenameGroup: (group: WorkspaceGroup) => void;
  onDeleteGroup: (group: WorkspaceGroup) => void;
  onReorderGroups: (
    sourceGroupId: string,
    targetGroupId: string,
    placement: SessionsDropPlacement,
  ) => void;
  onReorderTerminal?: (
    groupId: string,
    sourceTerminalId: string,
    targetTerminalId: string,
    placement: SessionsDropPlacement,
  ) => void;
  onMoveTerminal: (terminal: TerminalInfo, targetGroup: WorkspaceGroup) => void;
  onCloseTerminal: (terminal: TerminalInfo) => void;
  onRenameTerminal?: (terminal: TerminalInfo, title: string) => void;
  shelvedTerminalIds?: Set<string>;
  onShelfTerminal?: (terminal: TerminalInfo) => void;
  spaces?: SpaceInfo[];
  activeSpaceId?: string | null;
  onSelectSpace?: (spaceId: string | null) => void;
  onOpenSpaceModal?: (space?: SpaceInfo | null) => void;
  onMoveGroupToSpace?: (group: WorkspaceGroup, spaceId: string | null) => void;
  /** Desktop sidebar only: show the Team section above the 「终端」 tree. */
  onOpenTeamBot?: (bot: TerminalBot) => void;
  /** The rail's first two icons: 助理 and 终端. `page` is the one showing. */
  pageNav?: { page: "assistant" | "workbench"; onSelect: (page: "assistant" | "workbench") => void };
  /** Only the 44px rail: the 助理 page draws everything else itself. */
  railOnly?: boolean;
}

type Drag =
  | { kind: "group"; groupId: string; label: string }
  | { kind: "row"; terminalId: string; groupId: string; label: string };
type DropTarget =
  | { kind: "group"; groupId: string; placement: SessionsDropPlacement | "into" }
  | { kind: "row"; groupId: string; terminalId: string; placement: SessionsDropPlacement }
  | { kind: "space"; spaceId: string | null };

function sameDropTarget(a: DropTarget | null, b: DropTarget | null): boolean {
  if (a === b) return true;
  if (!a || !b || a.kind !== b.kind) return false;
  if (a.kind === "group" && b.kind === "group") {
    return a.groupId === b.groupId && a.placement === b.placement;
  }
  if (a.kind === "row" && b.kind === "row") {
    return (
      a.groupId === b.groupId &&
      a.terminalId === b.terminalId &&
      a.placement === b.placement
    );
  }
  if (a.kind === "space" && b.kind === "space") {
    return a.spaceId === b.spaceId;
  }
  return false;
}

function SessionsSidebarComponent({
  placement,
  machineName,
  groups,
  terminalsById,
  activeTerminalId,
  canManage,
  machine,
  panels,
  onHide,
  onSelectTerminal,
  onNewGroup,
  onNewTerminal,
  onRenameGroup,
  onDeleteGroup,
  onReorderGroups,
  onReorderTerminal,
  onMoveTerminal,
  onCloseTerminal,
  onRenameTerminal,
  shelvedTerminalIds,
  onShelfTerminal,
  spaces = [],
  activeSpaceId = null,
  onSelectSpace,
  onOpenSpaceModal,
  onMoveGroupToSpace,
  onOpenTeamBot,
  pageNav,
  railOnly = false,
}: SessionsSidebarProps) {
  const { bots: railBots } = useTerminalBots();
  const assistantUnread = useMemo(
    () => railBots.filter((b) => b.unread && !b.archived_at).length,
    [railBots],
  );
  const [terminalsCollapsed, setTerminalsCollapsedState] = useState(readTerminalsCollapsed);
  const toggleTerminals = useCallback(() => {
    setTerminalsCollapsedState((cur) => {
      writeTerminalsCollapsed(!cur);
      return !cur;
    });
  }, []);
  const [renamingTerminalId, setRenamingTerminalId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const startRenameTerminal = (terminal: TerminalInfo) => {
    setRenamingTerminalId(terminal.id);
    setRenameDraft(terminal.custom_title?.trim() || displayTerminalTitle(terminal));
  };
  const commitRenameTerminal = (terminal: TerminalInfo) => {
    setRenamingTerminalId(null);
    onRenameTerminal?.(terminal, renameDraft.trim());
  };
  const isDrawer = placement === "drawer";
  const { hoverSwitchSpace, hoverSwitchTerminal } = useSidebarHoverPreferences();
  const hoverTimerRef = useRef<number | null>(null);
  const clearHoverTimer = useCallback(() => {
    if (hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
  }, []);
  useEffect(() => clearHoverTimer, [clearHoverTimer]);

  const [order, setOrder] = useState<SessionOrder>(readSessionOrder);
  const [projectMode, setProjectMode] = useState(false);
  const toggleOrder = () => {
    const next = order === "recent" ? "tabs" : "recent";
    setOrder(next);
    writeSessionOrder(next);
  };

  // Ages read "5m" and "working" lasts a minute; refresh both.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 15_000);
    return () => window.clearInterval(timer);
  }, []);

  const [folded, setFolded] = useState<ReadonlySet<string>>(() => new Set());
  const toggleFolded = (groupId: string) =>
    setFolded((current) => {
      const next = new Set(current);
      if (next.has(groupId)) next.delete(groupId);
      else next.add(groupId);
      return next;
    });


  // Track terminals that finished working while in the background (working ->
  // quiet/waiting) so the user can spot completed agents at a glance.
  const prevStatesRef = useRef<Map<string, SessionState>>(new Map());
  const [unreadIds, setUnreadIds] = useState<ReadonlySet<string>>(() => new Set());

  useEffect(() => {
    const prev = prevStatesRef.current;
    const next = new Map<string, SessionState>();
    const newlyDone: string[] = [];
    for (const [id, terminal] of terminalsById) {
      const state = sessionState(terminal, now);
      next.set(id, state);
      const before = prev.get(id);
      if (
        before === "working" &&
        (state === "quiet" || state === "waiting") &&
        id !== activeTerminalId
      ) {
        newlyDone.push(id);
      }
    }
    prevStatesRef.current = next;
    if (newlyDone.length > 0) {
      setUnreadIds((current) => {
        const updated = new Set(current);
        for (const id of newlyDone) updated.add(id);
        return updated;
      });
    }
  }, [terminalsById, now, activeTerminalId]);

  useEffect(() => {
    if (!activeTerminalId) return;
    setUnreadIds((current) => {
      if (!current.has(activeTerminalId)) return current;
      const updated = new Set(current);
      updated.delete(activeTerminalId);
      return updated;
    });
  }, [activeTerminalId]);

  // The drawer is a dialog: Escape closes it. The pinned sidebar stays out of
  // the terminal's way and takes no keys.
  useEffect(() => {
    if (!isDrawer) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onHide();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isDrawer, onHide]);

  const selectTerminal = (terminalId: string) => {
    clearHoverTimer();
    if (suppressClickRef.current) return;
    onSelectTerminal(terminalId);
    if (isDrawer) onHide();
  };

  const scheduleHoverSwitch = useCallback(
    (action: () => void) => {
      clearHoverTimer();
      if (!isFineMousePointer()) return;
      hoverTimerRef.current = window.setTimeout(() => {
        hoverTimerRef.current = null;
        action();
      }, HOVER_SWITCH_DELAY_MS);
    },
    [clearHoverTimer],
  );

  // Where a terminal can move: another tab with a row of its own and room.
  const moveTargets = useCallback(
    (fromGroupId: string) =>
      groups.filter(
        (group) =>
          group.id !== fromGroupId &&
          group.persistent &&
          group.workspaceGroupId !== null &&
          group.paneCount < MAX_PANES_PER_TAB,
      ),
    [groups],
  );

  /* ---------- menus ---------- */

  const [menu, setMenu] = useState<{ x: number; y: number; items: ContextMenuEntry[] } | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);

  const groupMenuItems = (group: WorkspaceGroup): ContextMenuEntry[] => [
    {
      label: "new terminal here",
      disabled: !canManage || group.paneCount >= MAX_PANES_PER_TAB,
      onClick: () => onNewTerminal(group),
    },
    { label: "new tab", disabled: !canManage, onClick: onNewGroup },
    {
      label: "rename tab",
      // cwd fallback groups have no persisted row to rename or delete.
      disabled: !canManage || !group.persistent,
      onClick: () => onRenameGroup(group),
    },
    ...(onMoveGroupToSpace && spaces.length > 0
      ? [
          {
            label: "move to space",
            disabled: !canManage || !group.persistent,
            onClick: () => {},
            children: [
              ...spaces.map((space) => ({
                label: `${group.spaceId === space.id ? "✓ " : ""}${space.icon ? `${space.icon} ` : ""}${space.name}`,
                disabled: group.spaceId === space.id,
                onClick: () => onMoveGroupToSpace(group, space.id),
              })),
              ...(group.spaceId
                ? [
                    {
                      label: "Default",
                      onClick: () => onMoveGroupToSpace(group, null),
                    },
                  ]
                : []),
            ],
          },
        ]
      : []),
    { type: "separator" },
    {
      label: `close tab "${group.label}"…`,
      disabled: !canManage || !group.persistent,
      onClick: () => onDeleteGroup(group),
    },
  ];

  const { bots } = useTerminalBots();
  const rowMenuItems = (terminal: TerminalInfo, group: WorkspaceGroup): ContextMenuEntry[] => {
    const targets = moveTargets(group.id);
    const bot = botForTerminal(bots, terminal.id);
    return [
      ...(bot
        ? [
            { label: "编辑 Bot…", onClick: () => openBotDialog({ kind: "edit", bot }) },
            { label: "档案", onClick: () => openBotDialog({ kind: "dossier", bot }) },
            { label: "取消 Bot", onClick: () => openBotDialog({ kind: "archive", bot }) },
          ]
        : [
            {
              label: "设为 Bot…",
              onClick: () =>
                openBotDialog({
                  kind: "adopt",
                  terminalId: terminal.id,
                  defaultName: displayTerminalTitle(terminal),
                  defaultSpaceId: group.spaceId ?? null,
                }),
            },
          ]),
      { type: "separator" as const },
      ...(onRenameTerminal
        ? [
            {
              label: "rename",
              onClick: () => startRenameTerminal(terminal),
            },
          ]
        : []),
      ...(onShelfTerminal
        ? [
            {
              label: "minimize to shelf (—)",
              onClick: () => onShelfTerminal(terminal),
            },
          ]
        : []),
      ...(targets.length > 0
        ? [
            {
              label: "move to",
              disabled: !canManage,
              onClick: () => {},
              children: targets.map((target) => ({
                label: target.label,
                onClick: () => onMoveTerminal(terminal, target),
              })),
            },
            { type: "separator" as const },
          ]
        : []),
      { label: "close terminal", disabled: !canManage, onClick: () => onCloseTerminal(terminal) },
    ];
  };

  const openMenuAt = (event: ReactMouseEvent, items: ContextMenuEntry[]) => {
    event.preventDefault();
    setMenu({ x: event.clientX, y: event.clientY, items });
  };

  const openMenuUnder = (event: ReactMouseEvent<HTMLElement>, items: ContextMenuEntry[]) => {
    const rect = event.currentTarget.getBoundingClientRect();
    setMenu({ x: rect.left, y: rect.bottom + 4, items });
  };

  /* ---------- drag: reorder tabs, reorder/move terminals, move group to space ---------- */

  const [drag, setDrag] = useState<Drag | null>(null);
  const [dropTarget, setDropTarget] = useState<DropTarget | null>(null);
  const dragCleanupRef = useRef<(() => void) | null>(null);
  const suppressClickRef = useRef(false);
  const ghostRef = useRef<HTMLDivElement | null>(null);
  const ghostPosRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });

  useEffect(() => () => dragCleanupRef.current?.(), []);

  useEffect(() => {
    if (drag && ghostRef.current) {
      const { x, y } = ghostPosRef.current;
      ghostRef.current.style.transform = `translate3d(${x + 12}px, ${y - 14}px, 0)`;
    }
  }, [drag]);

  const targetAt = useCallback(
    (source: Drag, x: number, y: number): DropTarget | null => {
      const el = document.elementFromPoint(x, y);
      if (!el) return null;

      if (source.kind === "group") {
        // Dropping a group onto a Space icon in the left rail moves it to that Space.
        const spaceEl = el.closest<HTMLElement>("[data-sessions-space-id]");
        if (spaceEl && onMoveGroupToSpace) {
          const rawSpaceId = spaceEl.dataset.sessionsSpaceId ?? "";
          const targetSpaceId = rawSpaceId === "" ? null : rawSpaceId;
          const srcGroup = groups.find((g) => g.id === source.groupId);
          if (srcGroup?.persistent && (srcGroup.spaceId ?? null) !== targetSpaceId) {
            return { kind: "space", spaceId: targetSpaceId };
          }
          return null;
        }
        const section = el.closest<HTMLElement>("[data-sessions-group-id]");
        const groupId = section?.dataset.sessionsGroupId;
        if (!section || !groupId || groupId === source.groupId) return null;
        const rect = section.getBoundingClientRect();
        return {
          kind: "group",
          groupId,
          placement: y < rect.top + rect.height / 2 ? "before" : "after",
        };
      }

      // Dragging a terminal row:
      // 1) Over another row in the same group -> reorder within the group.
      const rowEl = el.closest<HTMLElement>("[data-sessions-row-id]");
      const rowId = rowEl?.dataset.sessionsRowId;
      const rowGroupId = rowEl?.dataset.sessionsRowGroupId;
      if (
        rowEl &&
        rowId &&
        rowGroupId === source.groupId &&
        rowId !== source.terminalId &&
        onReorderTerminal
      ) {
        const rect = rowEl.getBoundingClientRect();
        return {
          kind: "row",
          groupId: source.groupId,
          terminalId: rowId,
          placement: y < rect.top + rect.height / 2 ? "before" : "after",
        };
      }

      // 2) Over another group -> move terminal into that group.
      const section = el.closest<HTMLElement>("[data-sessions-group-id]");
      const groupId = section?.dataset.sessionsGroupId;
      if (!section || !groupId || groupId === source.groupId) return null;
      return moveTargets(source.groupId).some((group) => group.id === groupId)
        ? { kind: "group", groupId, placement: "into" }
        : null;
    },
    [groups, moveTargets, onMoveGroupToSpace, onReorderTerminal],
  );

  // Pressing a tab's header or a row arms a drag; past a few pixels it
  // becomes one, and releasing earlier is a plain click. Mouse events on the
  // document, the way the tab bar drags tabs: no DnD library, and native
  // HTML drag and drop is unreliable inside the desktop app's webview.
  const armDrag = (source: Drag, event: ReactMouseEvent) => {
    if (event.button !== 0 || !canManage) return;
    if ((event.target as HTMLElement | null)?.closest("button.odk-sessions-mini")) return;
    dragCleanupRef.current?.();
    const startX = event.clientX;
    const startY = event.clientY;
    let active = false;
    const finish = () => {
      dragCleanupRef.current?.();
      setDrag(null);
      setDropTarget(null);
    };
    const handleMove = (moveEvent: MouseEvent) => {
      if (!active) {
        if (Math.hypot(moveEvent.clientX - startX, moveEvent.clientY - startY) < DRAG_THRESHOLD_PX) {
          return;
        }
        active = true;
        clearHoverTimer();
        ghostPosRef.current = { x: moveEvent.clientX, y: moveEvent.clientY };
        setDrag(source);
      }
      moveEvent.preventDefault();
      ghostPosRef.current = { x: moveEvent.clientX, y: moveEvent.clientY };
      if (ghostRef.current) {
        ghostRef.current.style.transform = `translate3d(${moveEvent.clientX + 12}px, ${moveEvent.clientY - 14}px, 0)`;
      }
      const nextTarget = targetAt(source, moveEvent.clientX, moveEvent.clientY);
      setDropTarget((prev) => (sameDropTarget(prev, nextTarget) ? prev : nextTarget));
    };
    const handleUp = (upEvent: MouseEvent) => {
      finish();
      if (!active) return;
      // Swallow the click that follows this mouseup.
      suppressClickRef.current = true;
      window.setTimeout(() => {
        suppressClickRef.current = false;
      }, 0);
      const target = targetAt(source, upEvent.clientX, upEvent.clientY);
      if (!target) return;
      if (source.kind === "group" && target.kind === "group" && target.placement !== "into") {
        onReorderGroups(source.groupId, target.groupId, target.placement);
      } else if (source.kind === "group" && target.kind === "space" && onMoveGroupToSpace) {
        const group = groups.find((candidate) => candidate.id === source.groupId);
        if (group) onMoveGroupToSpace(group, target.spaceId);
      } else if (source.kind === "row" && target.kind === "row" && onReorderTerminal) {
        onReorderTerminal(
          source.groupId,
          source.terminalId,
          target.terminalId,
          target.placement,
        );
      } else if (source.kind === "row" && target.kind === "group") {
        const terminal = terminalsById.get(source.terminalId);
        const group = groups.find((candidate) => candidate.id === target.groupId);
        if (terminal && group) onMoveTerminal(terminal, group);
      }
    };
    dragCleanupRef.current = () => {
      document.removeEventListener("mousemove", handleMove, true);
      document.removeEventListener("mouseup", handleUp, true);
      window.removeEventListener("blur", finish);
      dragCleanupRef.current = null;
    };
    document.addEventListener("mousemove", handleMove, true);
    document.addEventListener("mouseup", handleUp, true);
    window.addEventListener("blur", finish);
  };

  /* ---------- rows ---------- */

  const renderRow = (terminal: TerminalInfo, group: WorkspaceGroup, showTab: boolean) => {
    const state = sessionState(terminal, now);
    const title = displayTerminalTitle(terminal);
    const opener = terminalOpenerDescription(terminal);
    const age = activityAge(terminal.last_activity_ms, now);
    const current = terminal.id === activeTerminalId;
    const unread = !current && unreadIds.has(terminal.id);
    const rowBot = botForTerminal(bots, terminal.id);
    return (
      <div
        key={terminal.id}
        data-testid={`sessions-row-${terminal.id}`}
        data-sessions-row-id={terminal.id}
        data-sessions-row-group-id={group.id}
        data-state={state}
        data-current={current ? "true" : undefined}
        data-unread={unread ? "true" : undefined}
        data-dragging={drag?.kind === "row" && drag.terminalId === terminal.id ? "true" : undefined}
        data-row-drop={
          dropTarget?.kind === "row" &&
          dropTarget.groupId === group.id &&
          dropTarget.terminalId === terminal.id
            ? dropTarget.placement
            : undefined
        }
        className="odk-sessions-row"
        onContextMenu={(event) => openMenuAt(event, rowMenuItems(terminal, group))}
        onMouseDown={(event) => {
          if (renamingTerminalId === terminal.id) return;
          armDrag({ kind: "row", terminalId: terminal.id, groupId: group.id, label: title }, event);
        }}
      >
        {renamingTerminalId === terminal.id ? (
          <div
            className="odk-sessions-row-main"
            style={{ padding: "2px 6px", cursor: "text" }}
            onClick={(e) => e.stopPropagation()}
          >
            <input
              type="text"
              autoFocus
              aria-label={`Rename ${title}`}
              placeholder="Empty resets to auto title"
              value={renameDraft}
              onChange={(e) => setRenameDraft(e.target.value)}
              onFocus={(e) => e.currentTarget.select()}
              onBlur={() => commitRenameTerminal(terminal)}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || (e.nativeEvent as KeyboardEvent).keyCode === 229) {
                  return;
                }
                if (e.key === "Enter") {
                  e.preventDefault();
                  commitRenameTerminal(terminal);
                } else if (e.key === "Escape") {
                  e.preventDefault();
                  setRenamingTerminalId(null);
                }
              }}
              style={{
                width: "100%",
                background: "rgb(var(--color-bg-0))",
                color: "rgb(var(--color-fg-0))",
                border: "1px solid rgb(var(--color-accent))",
                borderRadius: 4,
                padding: "2px 6px",
                fontSize: "0.75rem",
                fontFamily: "inherit",
                outline: "none",
              }}
            />
          </div>
        ) : (
        <button
          type="button"
          aria-current={current ? "true" : undefined}
          title={terminal.cwd}
          onClick={() => selectTerminal(terminal.id)}
          onMouseEnter={() => {
            if (
              !hoverSwitchTerminal ||
              current ||
              drag !== null ||
              menu !== null ||
              renamingTerminalId !== null
            ) {
              return;
            }
            scheduleHoverSwitch(() => onSelectTerminal(terminal.id));
          }}
          onMouseLeave={clearHoverTimer}
          onMouseDown={clearHoverTimer}
          onDoubleClick={(event) => {
            if (!onRenameTerminal) return;
            event.preventDefault();
            startRenameTerminal(terminal);
          }}
          className="odk-sessions-row-main"
        >
          <span className="odk-sessions-title">
            {unread && (
              <span
                aria-label="Finished while inactive"
                title="Finished while inactive"
                className="odk-sessions-unread"
              />
            )}
            {opener && (
              <span
                role="img"
                aria-label={opener}
                title={opener}
                className="odk-sessions-bot"
                data-testid={`sessions-row-opener-${terminal.id}`}
              >
                <Bot size={12} strokeWidth={2} aria-hidden style={{ display: "block" }} />
              </span>
            )}
            {rowBot && (
              <BotAvatar
                name={rowBot.name}
                size={14}
                testId="tab-bot-badge"
                title={`Bot：${rowBot.name}${rowBot.role ? ` · ${rowBot.role}` : ""}（点击看账本）`}
                onClick={() => openLedger({ botId: rowBot.id })}
                style={{ marginRight: 4 }}
              />
            )}
            <span className="odk-sessions-title-text">{rowBot ? rowBot.name : title}</span>
            {showTab && <span className="odk-sessions-tab">{group.label}</span>}
          </span>
          <SessionRowEnd state={state} age={age} />
        </button>
        )}
        {canManage && renamingTerminalId !== terminal.id && (
          <button
            type="button"
            data-testid={`sessions-row-close-${terminal.id}`}
            aria-label={`Close ${title}`}
            title="Close"
            onClick={() => onCloseTerminal(terminal)}
            className="odk-sessions-mini odk-sessions-close"
          >
            <X size={12} strokeWidth={2} aria-hidden />
          </button>
        )}
      </div>
    );
  };

  const activeSpace = useMemo(
    () => (activeSpaceId ? spaces.find((s) => s.id === activeSpaceId) ?? null : null),
    [activeSpaceId, spaces],
  );
  const scopedGroups = useMemo(
    () => filterGroupsBySpace(groups, activeSpaceId),
    [groups, activeSpaceId],
  );
  const waitingBySpace = useMemo(
    () => countWaitingBySpace(groups, terminalsById),
    [groups, terminalsById],
  );
  const defaultSpaceWaiting = waitingBySpace.bySpace.get(null) ?? 0;

  const recentRows = useMemo(
    () => (order === "recent" ? sessionRows(scopedGroups, terminalsById, "recent") : []),
    [order, scopedGroups, terminalsById],
  );
  const allMachineTerminals = useMemo(() => {
    const result: TerminalInfo[] = [];
    for (const group of scopedGroups) {
      for (const id of collectPaneTerminalIds(group.root)) {
        const terminal = terminalsById.get(id);
        if (terminal) result.push(terminal);
      }
    }
    return result;
  }, [scopedGroups, terminalsById]);
  const hasTerminals = allMachineTerminals.length > 0;

  const visibleGroups = useMemo(() => {
    return scopedGroups.map((group) => {
      const terminals = collectPaneTerminalIds(group.root)
        .map((id) => terminalsById.get(id))
        .filter(
          (terminal): terminal is TerminalInfo =>
            terminal != null && !shelvedTerminalIds?.has(terminal.id),
        );
      return { group, terminals, totalCount: terminals.length };
    });
  }, [scopedGroups, terminalsById, shelvedTerminalIds]);

  const projectGroups = useMemo(() => {
    if (!projectMode) return [];
    const byProject = new Map<string, { terminal: TerminalInfo; group: WorkspaceGroup }[]>();
    for (const group of scopedGroups) {
      for (const id of collectPaneTerminalIds(group.root)) {
        const terminal = terminalsById.get(id);
        if (!terminal || shelvedTerminalIds?.has(terminal.id)) continue;
        const raw = (terminal.cwd || "~").replace(/\/+$/, "");
        const segs = raw.split("/").filter(Boolean);
        let proj = segs[segs.length - 1] || "~";
        const pIdx = segs.findIndex((s) =>
          ["projects", "repos", "code", "work", "workspaces"].includes(s.toLowerCase()),
        );
        if (pIdx >= 0 && segs[pIdx + 1]) proj = segs[pIdx + 1];
        const arr = byProject.get(proj) ?? [];
        arr.push({ terminal, group });
        byProject.set(proj, arr);
      }
    }
    return Array.from(byProject.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [projectMode, scopedGroups, terminalsById, shelvedTerminalIds]);

  const list = !hasTerminals && scopedGroups.length === 0 ? (
    <div data-testid="sessions-empty" className="odk-sessions-empty">
      <span>
        {activeSpace
          ? `No terminals in ${activeSpace.name} yet.`
          : `No terminals on ${machineName || "this machine"} yet.`}
      </span>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
        {canManage && (
          <Button kind="primary" size="xs" onClick={onNewGroup}>
            new tab
          </Button>
        )}
        {activeSpace && onSelectSpace && (
          <Button kind="secondary" size="xs" onClick={() => onSelectSpace(null)}>
            all spaces
          </Button>
        )}
      </div>
    </div>
  ) : order === "recent" ? (
    <div data-testid="sessions-recent" className="odk-sessions-section">
      {recentRows
        .filter(({ terminal }) => !shelvedTerminalIds?.has(terminal.id))
        .map(({ terminal, group }) => renderRow(terminal, group, true))}
    </div>
  ) : projectMode ? (
    projectGroups.map(([projName, items]) => (
      <section key={projName} className="odk-sessions-section" aria-label={projName}>
        <div className="odk-sessions-group">
          <span className="odk-sessions-group-name">
            <span>{projName}</span>
          </span>
          <span className="odk-sessions-group-count">{items.length}</span>
        </div>
        <div className="odk-sessions-rows">
          {items.map(({ terminal, group }) => renderRow(terminal, group, false))}
        </div>
      </section>
    ))
  ) : (
    visibleGroups.map(({ group, terminals }) => {
      const waiting = groupWaitingCount(group, terminalsById);
      const isFolded = folded.has(group.id);
      const isEmpty = terminals.length === 0;
      return (
        <section
          key={group.id}
          data-testid={`sessions-group-${group.id}`}
          data-sessions-group-id={group.id}
          data-drop={
            dropTarget?.kind === "group" && dropTarget.groupId === group.id
              ? dropTarget.placement
              : undefined
          }
          data-dragging={drag?.kind === "group" && drag.groupId === group.id ? "true" : undefined}
          aria-label={group.label}
          className="odk-sessions-section"
        >
          <div
            className={`odk-sessions-group${isEmpty ? " odk-sessions-group--empty" : ""}`}
            onContextMenu={(event) => openMenuAt(event, groupMenuItems(group))}
            onMouseDown={(event) =>
              armDrag({ kind: "group", groupId: group.id, label: group.label }, event)
            }
          >
            <button
              type="button"
              data-testid={`sessions-group-name-${group.id}`}
              aria-expanded={!isFolded}
              title={isFolded ? "Show its terminals" : "Fold"}
              onClick={() => {
                if (!suppressClickRef.current) toggleFolded(group.id);
              }}
              className="odk-sessions-group-name"
            >
              {isFolded && <span aria-hidden="true">▸</span>}
              <span>{group.label}</span>
            </button>
            <span className="odk-sessions-group-count" aria-label={`${terminals.length} terminals`}>
              {terminals.length}
            </span>
            <span className="odk-sessions-group-end">
              {waiting > 0 && (
                <span data-testid={`sessions-group-waiting-${group.id}`} className="odk-sessions-group-waiting">
                  {waiting} waiting
                </span>
              )}
              <span className="odk-sessions-group-actions">
                <button
                  type="button"
                  data-testid={`sessions-group-new-${group.id}`}
                  aria-label={`New terminal in ${group.label}`}
                  title="New terminal here"
                  disabled={!canManage || group.paneCount >= MAX_PANES_PER_TAB}
                  onClick={() => onNewTerminal(group)}
                  className="odk-sessions-mini"
                >
                  <Plus size={13} strokeWidth={2} aria-hidden />
                </button>
                <button
                  type="button"
                  data-testid={`sessions-group-menu-${group.id}`}
                  aria-label={`${group.label} menu`}
                  aria-haspopup="menu"
                  title="Rename, move, close"
                  onClick={(event) => openMenuUnder(event, groupMenuItems(group))}
                  className="odk-sessions-mini"
                >
                  <Ellipsis size={13} strokeWidth={2} aria-hidden />
                </button>
                {isEmpty && canManage && (
                  <button
                    type="button"
                    data-testid={`sessions-group-close-${group.id}`}
                    aria-label={`Close empty group ${group.label}`}
                    title="Close empty group"
                    onClick={() => onDeleteGroup(group)}
                    className="odk-sessions-mini"
                  >
                    <X size={13} strokeWidth={2} aria-hidden />
                  </button>
                )}
              </span>
            </span>
          </div>
          {!isFolded && terminals.map((terminal) => renderRow(terminal, group, false))}
        </section>
      );
    })
  );

  const handlePrimaryNew = useCallback(() => {
    // Default `+` opens a terminal directly in the active (or first non-full) group
    // of the current Space instead of spawning an empty group.
    const activeGroupInSpace = activeTerminalId
      ? scopedGroups.find(
          (g) =>
            g.paneCount < MAX_PANES_PER_TAB &&
            collectPaneTerminalIds(g.root).includes(activeTerminalId),
        )
      : undefined;
    const fallbackGroup = scopedGroups.find((g) => g.paneCount < MAX_PANES_PER_TAB);
    const target = activeGroupInSpace ?? fallbackGroup ?? null;
    if (target) {
      onNewTerminal(target);
    } else {
      onNewGroup();
    }
  }, [scopedGroups, activeTerminalId, onNewTerminal, onNewGroup]);

  const showSpaceRail = Boolean(onSelectSpace || onOpenSpaceModal || panels);

  const panel = (
    <nav
      data-testid="sessions-sidebar"
      data-placement={placement}
      data-dragging-active={drag ? "true" : undefined}
      aria-label="Sessions"
      className={`odk-sessions${isDrawer ? " odk-sessions--drawer" : ""}${showSpaceRail ? " odk-sessions--with-rail" : ""}${railOnly ? " odk-sessions--rail-only" : ""}`}
      onClick={(event) => event.stopPropagation()}
    >
      {showSpaceRail && (
        <aside className="odk-sessions-rail" aria-label="Spaces and tools">
          <div className="odk-sessions-rail-top">
          {pageNav && (
            <div className="odk-sessions-rail-pages" role="tablist" aria-orientation="vertical" aria-label="Pages">
              <button
                type="button"
                role="tab"
                aria-selected={pageNav.page === "assistant"}
                data-testid="rail-page-assistant"
                aria-label="助理"
                title="助理"
                className="odk-sessions-rail-item"
                onClick={() => pageNav.onSelect("assistant")}
              >
                <MessageCircle size={16} aria-hidden />
                {assistantUnread > 0 && pageNav.page !== "assistant" && (
                  <span aria-hidden="true" data-testid="rail-page-assistant-unread" className="odk-sessions-rail-count">
                    {assistantUnread > 9 ? "9+" : assistantUnread}
                  </span>
                )}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={pageNav.page === "workbench"}
                data-testid="rail-page-workbench"
                aria-label="终端"
                title="终端"
                className="odk-sessions-rail-item"
                onClick={() => pageNav.onSelect("workbench")}
              >
                <SquareTerminal size={16} aria-hidden />
              </button>
            </div>
          )}
          {(onSelectSpace || onOpenSpaceModal) && (
            <div
              className="odk-sessions-rail-spaces"
              role="tablist"
              aria-orientation="vertical"
              aria-label="Spaces"
              data-testid="sessions-spaces-bar"
            >
              <button
                type="button"
                role="tab"
                aria-selected={activeSpaceId === null}
                data-testid="sessions-space-all"
                data-sessions-space-id=""
                data-drop={
                  dropTarget?.kind === "space" && dropTarget.spaceId === null
                    ? "into"
                    : undefined
                }
                title="Default"
                className="odk-sessions-rail-item"
                onClick={() => {
                  clearHoverTimer();
                  onSelectSpace?.(null);
                }}
                onMouseEnter={() => {
                  if (
                    !hoverSwitchSpace ||
                    !onSelectSpace ||
                    activeSpaceId === null ||
                    drag !== null ||
                    menu !== null ||
                    renamingTerminalId !== null
                  ) {
                    return;
                  }
                  scheduleHoverSwitch(() => onSelectSpace(null));
                }}
                onMouseLeave={clearHoverTimer}
              >
                <Home size={16} aria-hidden />
                {defaultSpaceWaiting > 0 && activeSpaceId !== null && (
                  <span
                    data-testid="sessions-space-all-waiting"
                    className="odk-sessions-rail-badge"
                    title={`${defaultSpaceWaiting} waiting in Default`}
                  >
                    {defaultSpaceWaiting > 9 ? "9+" : defaultSpaceWaiting}
                  </span>
                )}
              </button>
              {spaces.map((space) => {
                const selected = activeSpaceId === space.id;
                const waiting = waitingBySpace.bySpace.get(space.id) ?? 0;
                const spaceColor = space.color || DEFAULT_SPACE_COLOR;
                const glyph = space.icon || space.name.trim().slice(0, 1).toUpperCase() || "•";
                return (
                  <button
                    key={space.id}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    data-testid={`sessions-space-${space.id}`}
                    data-sessions-space-id={space.id}
                    data-drop={
                      dropTarget?.kind === "space" && dropTarget.spaceId === space.id
                        ? "into"
                        : undefined
                    }
                    title={
                      space.default_cwd
                        ? `${space.name} (${space.default_cwd}) · Right-click to edit`
                        : `${space.name} · Right-click to edit`
                    }
                    className="odk-sessions-rail-item"
                    style={
                      selected
                        ? {
                            borderColor: spaceColor,
                            boxShadow: `inset 2px 0 0 ${spaceColor}`,
                          }
                        : undefined
                    }
                    onClick={() => {
                      clearHoverTimer();
                      onSelectSpace?.(space.id);
                    }}
                    onMouseEnter={() => {
                      if (
                        !hoverSwitchSpace ||
                        !onSelectSpace ||
                        selected ||
                        drag !== null ||
                        menu !== null ||
                        renamingTerminalId !== null
                      ) {
                        return;
                      }
                      scheduleHoverSwitch(() => onSelectSpace(space.id));
                    }}
                    onMouseLeave={clearHoverTimer}
                    onDoubleClick={() => onOpenSpaceModal?.(space)}
                    onContextMenu={(event) => {
                      if (!onOpenSpaceModal) return;
                      event.preventDefault();
                      onOpenSpaceModal(space);
                    }}
                  >
                    <span
                      aria-hidden="true"
                      className="odk-sessions-rail-glyph"
                      style={!space.icon ? { color: spaceColor } : undefined}
                    >
                      {glyph}
                    </span>
                    <span
                      aria-hidden="true"
                      className="odk-sessions-rail-dot"
                      style={{ background: spaceColor }}
                    />
                    {waiting > 0 && (
                      <span
                        data-testid={`sessions-space-waiting-${space.id}`}
                        className="odk-sessions-rail-badge"
                        title={`${waiting} waiting`}
                      >
                        {waiting > 9 ? "9+" : waiting}
                      </span>
                    )}
                  </button>
                );
              })}
              {onOpenSpaceModal && (
                <button
                  type="button"
                  data-testid="sessions-space-add"
                  aria-label="New space"
                  title="New space"
                  onClick={() => onOpenSpaceModal(null)}
                  className="odk-sessions-rail-item odk-sessions-rail-add"
                >
                  <Plus size={14} aria-hidden />
                </button>
              )}
            </div>
          )}
          </div>

          {panels && (
            <div className="odk-sessions-rail-utils">
              {panels.onOpenTodos && (
                <button
                  type="button"
                  data-testid="sessions-sidebar-todos"
                  aria-label="Todos"
                  title="Todos (⌘⇧L)"
                  aria-pressed={panels.todosOpen}
                  data-open={panels.todosOpen ? "true" : "false"}
                  onClick={panels.onOpenTodos}
                  className="odk-sessions-rail-util"
                >
                  <CheckSquare size={15} aria-hidden />
                  {(panels.todosTodayCount ?? 0) > 0 && (
                    <span aria-hidden="true" className="odk-sessions-rail-count">
                      {(panels.todosTodayCount ?? 0) > 9 ? "9+" : panels.todosTodayCount}
                    </span>
                  )}
                </button>
              )}
              {panels.onOpenChat && (
                <button
                  type="button"
                  data-testid="sessions-sidebar-bots"
                  aria-label="Bots"
                  title="Bots"
                  onClick={panels.onOpenChat}
                  className="odk-sessions-rail-util"
                >
                  <Bot size={15} aria-hidden />
                </button>
              )}
              {panels.filesButton && panels.onToggleFiles && (
                <button
                  type="button"
                  data-testid="sessions-sidebar-files"
                  aria-label="Files"
                  title="Files"
                  aria-pressed={panels.filesButton.open}
                  data-open={panels.filesButton.open ? "true" : "false"}
                  onClick={panels.onToggleFiles}
                  className="odk-sessions-rail-util"
                >
                  <Folder size={15} aria-hidden />
                </button>
              )}
              {panels.browserButton && panels.onToggleBrowser && (
                <button
                  type="button"
                  data-testid="sessions-sidebar-browser"
                  aria-label={panels.browserButton.needsPerson ? "Browser, the agent needs you" : "Browser"}
                  title={panels.browserButton.needsPerson ? "The agent needs you" : "Browser"}
                  aria-pressed={panels.browserButton.open}
                  data-open={panels.browserButton.open ? "true" : "false"}
                  onClick={panels.onToggleBrowser}
                  className="odk-sessions-rail-util"
                >
                  <Globe size={15} aria-hidden />
                  {panels.browserButton.count > 0 && (
                    <span aria-hidden="true" data-testid="sessions-sidebar-browser-count" className="odk-sessions-rail-count">
                      {panels.browserButton.count > 9 ? "9+" : panels.browserButton.count}
                    </span>
                  )}
                  {panels.browserButton.needsPerson && (
                    <span aria-hidden="true" data-testid="sessions-sidebar-browser-attention" className="odk-sessions-rail-badge">!</span>
                  )}
                </button>
              )}
              {panels.onOpenPhone && (
                <button
                  type="button"
                  data-testid="sessions-sidebar-phone"
                  aria-label="Open this hub on your phone"
                  title="Phone"
                  onClick={panels.onOpenPhone}
                  className="odk-sessions-rail-util"
                >
                  <Smartphone size={15} aria-hidden />
                </button>
              )}
              <button
                type="button"
                data-testid="sessions-sidebar-settings"
                aria-label="Settings"
                title="Settings"
                onClick={panels.onOpenSettings}
                className="odk-sessions-rail-util"
              >
                <SettingsIcon size={15} aria-hidden />
              </button>
            </div>
          )}
        </aside>
      )}

      <div className="odk-sessions-main">
        <div className="odk-sessions-top">
          <div
            className="odk-sessions-top-space"
            onDoubleClick={() => {
              if (activeSpace && onOpenSpaceModal) onOpenSpaceModal(activeSpace);
            }}
            onContextMenu={(event) => {
              if (!activeSpace || !onOpenSpaceModal) return;
              event.preventDefault();
              onOpenSpaceModal(activeSpace);
            }}
            title={
              activeSpace
                ? `${activeSpace.name}${activeSpace.default_cwd ? ` (${activeSpace.default_cwd})` : ""} · Click pencil or right-click to edit`
                : isDrawer
                  ? machineName
                  : "Default workspace"
            }
          >
            {activeSpace && (
              <span
                aria-hidden="true"
                className="odk-sessions-space-dot"
                style={{ background: activeSpace.color || DEFAULT_SPACE_COLOR }}
              />
            )}
            <span className="odk-sessions-top-label">
              {activeSpace ? activeSpace.name : isDrawer ? machineName : "Default"}
            </span>
            {activeSpace && onOpenSpaceModal && (
              <button
                type="button"
                data-testid="sessions-space-edit"
                aria-label={`Edit space ${activeSpace.name}`}
                title={`Edit ${activeSpace.name}`}
                onClick={() => onOpenSpaceModal(activeSpace)}
                className="odk-sessions-top-edit"
              >
                <Pencil size={11} aria-hidden />
              </button>
            )}
          </div>
          <button
            type="button"
            data-testid="sessions-sidebar-hide"
            aria-label={isDrawer ? "Close the sessions list" : "Hide the sidebar"}
            title={isDrawer ? "Close" : "Hide the sidebar"}
            onClick={onHide}
            className="odk-sessions-icon"
          >
            {isDrawer ? <X size={15} aria-hidden /> : <PanelLeft size={15} aria-hidden />}
          </button>
          <button
            type="button"
            data-testid="sessions-sidebar-new"
            aria-label="New terminal"
            title={canManage ? "New terminal (right-click for New group / Space)" : "Take control to create a terminal"}
            disabled={!canManage}
            onClick={handlePrimaryNew}
            onContextMenu={(event) => {
              if (!canManage) return;
              openMenuAt(event, [
                { label: "New terminal", onClick: handlePrimaryNew },
                { label: "New group (tab)", onClick: onNewGroup },
                ...(onOpenSpaceModal
                  ? [{ label: "New space", onClick: () => onOpenSpaceModal(null) }]
                  : []),
              ]);
            }}
            className="odk-sessions-icon odk-sessions-new-btn"
          >
            <Plus size={15} aria-hidden />
          </button>
        </div>

        {onOpenTeamBot && !isDrawer ? (
          <>
            <TeamSection
              spaces={spaces}
              activeSpaceId={activeSpaceId}
              onSelectSpace={onSelectSpace}
              onOpenBot={onOpenTeamBot}
            />
            <button
              type="button"
              data-testid="sessions-terminals-toggle"
              aria-expanded={!terminalsCollapsed}
              onClick={toggleTerminals}
              style={{
                flexShrink: 0,
                display: "flex",
                alignItems: "center",
                gap: 2,
                padding: "6px 10px 2px 6px",
                border: "none",
                background: "transparent",
                color: "rgb(var(--color-fg-1))",
                font: "inherit",
                fontSize: "0.75rem",
                fontWeight: 600,
                cursor: "pointer",
                textAlign: "left",
              }}
            >
              {terminalsCollapsed ? (
                <ChevronRight size={13} aria-hidden />
              ) : (
                <ChevronDown size={13} aria-hidden />
              )}
              <span>终端</span>
            </button>
          </>
        ) : null}

        {terminalsCollapsed && onOpenTeamBot && !isDrawer ? null : (
        <>
        <div className="odk-sessions-subbar">
          {machine && <SessionsSidebarMachineRow machine={machine} />}
          <div className="odk-sessions-subbar-tools">
            <button
              type="button"
              data-testid="sessions-sidebar-project-mode"
              aria-label="Group by project"
              title={projectMode ? "Grouped by project (click for tabs)" : "Group by project"}
              aria-pressed={projectMode}
              onClick={() => setProjectMode((v) => !v)}
              className="odk-sessions-mini"
            >
              <FolderGit2 size={13} aria-hidden />
            </button>
            <button
              type="button"
              data-testid="sessions-sidebar-order"
              aria-label="Latest output first"
              title={order === "recent" ? "Latest output first (on)" : "Latest output first"}
              aria-pressed={order === "recent"}
              onClick={toggleOrder}
              className="odk-sessions-mini"
            >
              <History size={13} aria-hidden />
            </button>
          </div>
        </div>

        <div className="odk-sessions-list">{list}</div>
        </>
        )}
      </div>

      {drag && (
        <div
          ref={ghostRef}
          aria-hidden="true"
          className="odk-sessions-drag-ghost"
        >
          {drag.label}
        </div>
      )}
      {menu && <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={closeMenu} />}
    </nav>
  );

  if (!isDrawer) return panel;
  return (
    <div data-testid="sessions-drawer" className="odk-sessions-scrim" onClick={onHide}>
      {panel}
    </div>
  );
}

export const SessionsSidebar = memo(SessionsSidebarComponent);

const SessionsSidebarMachineRow = memo(function SessionsSidebarMachineRow({
  machine,
}: {
  machine: SessionsSidebarMachine;
}) {
  const liveStats = useLiveMachineStats();
  const liveRttMs = useLiveRttMs(machine.rttMs === undefined);
  const machineStats = machine.machineStats ?? liveStats;
  const activeStats =
    machine.stats ??
    (machine.activeMachineId ? machineStats[machine.activeMachineId] : undefined);
  const rttMs = machine.rttMs !== undefined ? machine.rttMs : liveRttMs;

  return (
    <div className="odk-sessions-machine">
      <HostSwitcher
        compact
        machines={machine.machines}
        activeMachineId={machine.activeMachineId}
        controlLeases={machine.controlLeases}
        deviceId={machine.deviceId}
        machineStats={machineStats}
        terminals={machine.terminals}
        onSelectMachine={machine.onSelectMachine}
        onAddMachine={machine.onAddMachine}
        onRemoveHost={machine.onRemoveHost}
        trailing={<LoadGlyph stats={activeStats} />}
        trailingLabel={loadLabel(activeStats)}
        menuAlign="left"
      />
      <span data-testid="sessions-sidebar-rtt" className="odk-sessions-rtt" title="Round trip to the hub">
        {rttMs === null ? "—" : `${Math.round(rttMs)}ms`}
      </span>
    </div>
  );
});

/** A row's right end: `waiting`, `offline` or the age, then its mark. The
 *  phone's sessions sheet (MobileWorkbench) draws its rows with it too. */
export function SessionRowEnd({ state, age }: { state: SessionState; age: string | null }) {
  return (
    <span className="odk-sessions-end">
      {state === "waiting" ? (
        <span className="odk-sessions-meta odk-sessions-meta--waiting">waiting</span>
      ) : state === "offline" ? (
        <span className="odk-sessions-meta">offline</span>
      ) : age ? (
        <span className="odk-sessions-meta" title="Last output">{age}</span>
      ) : null}
      <StateMark state={state} />
    </span>
  );
}

/** One 12px mark: the working arc turns, waiting is a filled ring. */
function StateMark({ state }: { state: SessionState }) {
  const common = {
    width: 12,
    height: 12,
    viewBox: "0 0 12 12",
    "aria-hidden": true,
    className: `odk-sessions-mark odk-sessions-mark--${state}`,
  } as const;
  switch (state) {
    case "waiting":
      return (
        <svg {...common}>
          <circle cx="6" cy="6" r="4.25" fill="none" stroke="rgb(var(--color-err))" strokeWidth="1.5" />
          <circle cx="6" cy="6" r="2" fill="rgb(var(--color-err))" />
        </svg>
      );
    case "working":
      return (
        <svg {...common}>
          <circle cx="6" cy="6" r="4.25" fill="none" stroke="rgb(var(--color-line))" strokeWidth="1.5" />
          <path d="M6 1.75A4.25 4.25 0 0 1 10.25 6" fill="none" stroke="rgb(var(--color-accent))" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      );
    case "offline":
      return (
        <svg {...common}>
          <circle cx="6" cy="6" r="4.25" fill="none" stroke="rgb(var(--color-fg-3))" strokeWidth="1.5" strokeDasharray="2 2" />
        </svg>
      );
    default:
      return (
        <svg {...common}>
          <circle cx="6" cy="6" r="4.25" fill="none" stroke="rgb(var(--color-fg-3))" strokeWidth="1.5" />
        </svg>
      );
  }
}
