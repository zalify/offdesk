import { useEffect, useMemo, useRef, useState } from "react";
import type { LocalAgentTaskRecord } from "@offdesk/shared";
import type { BotGroupSummary } from "@/lib/botGroupsApi";
import type { ThreadLiveActivity } from "@/lib/threadLiveActivity";
import type { PrecisionAgentMember } from "@/components/PrecisionDesktopShell.web";
import {
  buildImInboxView,
  type ImInboxCollapsedMap,
  type ImInboxCustomFoldersState,
  type ImInboxView,
  type InboxFilter,
} from "./imInboxFolders";
import {
  buildImInboxRows,
  filterImInboxRows,
  nextAttentionRowAfter,
  type ImInboxRow,
  type LastSaid,
} from "./imInboxModel";
import { useHubSnapshotCache } from "./computerView";
import { useOdkUiStore } from "./odkUiStore";
import { useImInboxCollapsed, useImInboxFolders, type ImInboxFoldersApi } from "./useImInboxFolders";

/** The message list's rows and groups, for the phone, foldable and desktop lists. */
export function useImInboxList(params: {
  threads: readonly LocalAgentTaskRecord[];
  agents: readonly PrecisionAgentMember[];
  botGroups: readonly BotGroupSummary[];
  pinnedThreadIds: readonly string[];
  threadLiveActivityById?: ReadonlyMap<string, ThreadLiveActivity>;
  filter: InboxFilter;
  query: string;
  /** Side chats and subtasks that are done, folded away at the end. */
  doneIds?: ReadonlySet<string>;
  isZh: boolean;
  initialFolders?: ImInboxCustomFoldersState;
  initialCollapsed?: ImInboxCollapsedMap;
}): {
  /** Every conversation, whatever is searched or filtered. */
  all: ImInboxRow[];
  view: ImInboxView;
  /** What is shown: `filter`, or all where its group is gone. */
  filter: InboxFilter;
  folders: ImInboxFoldersApi;
  collapsedMap: ImInboxCollapsedMap;
  toggleCollapsed: (sectionId: string, collapsed?: boolean) => void;
} {
  const { threads, agents, botGroups, pinnedThreadIds, threadLiveActivityById, isZh } = params;
  const { query, doneIds } = params;
  const folders = useImInboxFolders(params.initialFolders);
  const filter: InboxFilter =
    params.filter === "all" ||
    params.filter === "unread" ||
    folders.customFolders.folders.some((f) => `folder:${f.id}` === params.filter)
      ? params.filter
      : "all";
  const { collapsedMap, toggleCollapsed } = useImInboxCollapsed(params.initialCollapsed);
  const terminals = useHubSnapshotCache()?.terminals;
  const lastSaidById = useMemo(() => {
    const byId = new Map<string, LastSaid>();
    for (const t of terminals ?? []) if (t.last_said) byId.set(t.id, t.last_said);
    return byId;
  }, [terminals]);
  const rows = useMemo(
    () =>
      buildImInboxRows({
        threads,
        agents,
        botGroups,
        pinnedThreadIds,
        threadLiveActivityById,
        lastSaidById,
        isZh,
      }),
    [threads, agents, botGroups, pinnedThreadIds, threadLiveActivityById, lastSaidById, isZh],
  );
  const view = useMemo(
    () =>
      buildImInboxView({
        rows: filterImInboxRows({ rows, filter: "all", query }),
        customFolders: folders.customFolders,
        filter,
        searching: query.trim().length > 0,
        doneIds,
      }),
    [rows, filter, query, folders.customFolders, doneIds],
  );
  return { all: rows, view, filter, folders, collapsedMap, toggleCollapsed };
}

const JUMP_HIGHLIGHT_MS = 1200;

export interface InboxRowMatch {
  row: ImInboxRow;
  bucket: "pins" | "rows" | "done" | "filtered_out";
}

function rowMatchesExact(row: ImInboxRow, targetId: string): boolean {
  return (
    row.id === targetId ||
    row.thread?.id === targetId ||
    row.group?.id === targetId
  );
}

function rowMatchesAgentFallback(row: ImInboxRow, targetId: string): boolean {
  if (!row.agent) return false;
  if (row.agent.id !== targetId) return false;
  // Prefer the agent's own primary row (or agent-only row without a thread) over a clone.
  const primaryId = row.agent.structuredSessionId || row.agent.terminalId;
  return !primaryId || row.id === primaryId || row.id === row.agent.id;
}

/** Locate where a target chat/agent/group currently lives in the sidebar view. */
export function findInboxRowMatch(
  view: Pick<ImInboxView, "pins" | "rows" | "done">,
  all: readonly ImInboxRow[],
  targetId: string | null | undefined,
  showPinned: boolean,
): InboxRowMatch | null {
  const clean = targetId?.trim();
  if (!clean) return null;

  // Pass 1: exact row/thread/group ID match so a Bot's main chat and its clones never collide.
  if (showPinned) {
    const pin = view.pins.find((r) => rowMatchesExact(r, clean));
    if (pin) return { row: pin, bucket: "pins" };
  }
  const visible = view.rows.find((r) => rowMatchesExact(r, clean));
  if (visible) return { row: visible, bucket: "rows" };
  const done = view.done.find((r) => rowMatchesExact(r, clean));
  if (done) return { row: done, bucket: "done" };
  const hidden = all.find((r) => rowMatchesExact(r, clean));
  if (hidden) return { row: hidden, bucket: "filtered_out" };

  // Pass 2: agent ID fallback (e.g. selecting an agent with no live thread yet).
  if (showPinned) {
    const pin = view.pins.find((r) => rowMatchesAgentFallback(r, clean));
    if (pin) return { row: pin, bucket: "pins" };
  }
  const visibleAgent = view.rows.find((r) => rowMatchesAgentFallback(r, clean));
  if (visibleAgent) return { row: visibleAgent, bucket: "rows" };
  const doneAgent = view.done.find((r) => rowMatchesAgentFallback(r, clean));
  if (doneAgent) return { row: doneAgent, bucket: "done" };
  const hiddenAgent = all.find((r) => rowMatchesAgentFallback(r, clean));
  if (hiddenAgent) return { row: hiddenAgent, bucket: "filtered_out" };

  return null;
}

/** True when `rowEl` lies outside the visible scroll viewport of `listEl`. */
export function isRowOutOfListViewport(
  listRect: Pick<DOMRect, "top" | "bottom">,
  rowRect: Pick<DOMRect, "top" | "bottom">,
): boolean {
  return rowRect.top < listRect.top + 4 || rowRect.bottom > listRect.bottom - 4;
}

/**
 * Tapping 消息 while the list shows scrolls to the next conversation that waits for the
 * user, and marks it for a moment. Also locates & scrolls to chats opened via search (`⌘K`),
 * deep links, or programmatic selection (expanding collapsed sections when needed).
 */
export function useInboxJump(
  rows: readonly ImInboxRow[],
  locate?: {
    view: Pick<ImInboxView, "pins" | "rows" | "done">;
    all: readonly ImInboxRow[];
    showPinned: boolean;
    pinnedCollapsed: boolean;
    doneFolded: boolean;
    activeTargetId: string | null;
    onExpandPinned: () => void;
    onExpandDone: () => void;
    onShowAll?: () => void;
  },
) {
  const listRef = useRef<HTMLDivElement>(null);
  const lastRowId = useRef<string | null>(null);
  const [highlightedRowId, setHighlightedRowId] = useState<string | null>(null);
  const highlightTimerRef = useRef<number | null>(null);
  const jumpSeq = useOdkUiStore((s) => s.inboxJumpSeq);
  const locateSeq = useOdkUiStore((s) => s.inboxLocateSeq);
  const locateRowId = useOdkUiStore((s) => s.inboxLocateRowId);
  const seenSeq = useRef(jumpSeq);
  const seenLocateSeq = useRef(locateSeq);
  const pendingLocateRef = useRef<{ targetId: string; highlight: boolean } | null>(null);
  const prevActiveTargetRef = useRef<string | null>(locate?.activeTargetId ?? null);
  const rowsRef = useRef(rows);
  rowsRef.current = rows;

  const flashHighlight = (rowId: string) => {
    if (highlightTimerRef.current !== null) {
      window.clearTimeout(highlightTimerRef.current);
    }
    setHighlightedRowId(rowId);
    highlightTimerRef.current = window.setTimeout(() => {
      setHighlightedRowId(null);
      highlightTimerRef.current = null;
    }, JUMP_HIGHLIGHT_MS);
  };

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current !== null) {
        window.clearTimeout(highlightTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (seenSeq.current === jumpSeq) return;
    seenSeq.current = jumpSeq;
    const next = nextAttentionRowAfter(rowsRef.current, lastRowId.current);
    const list = listRef.current;
    if (!list) return;
    if (!next) {
      list.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }
    lastRowId.current = next.id;
    list
      .querySelector(`[data-testid="message-row-${CSS.escape(next.id)}"]`)
      ?.scrollIntoView({ block: "center", behavior: "smooth" });
    flashHighlight(next.id);
  }, [jumpSeq]);

  // Queue explicit locate from search (`⌘K`) or external jump.
  useEffect(() => {
    if (seenLocateSeq.current === locateSeq) return;
    seenLocateSeq.current = locateSeq;
    if (locateRowId) {
      pendingLocateRef.current = { targetId: locateRowId, highlight: true };
    }
  }, [locateSeq, locateRowId]);

  // Passive reveal when active conversation changes (e.g. notification / task link / clone switch).
  const activeTargetId = locate?.activeTargetId ?? null;
  useEffect(() => {
    if (prevActiveTargetRef.current === activeTargetId) return;
    prevActiveTargetRef.current = activeTargetId;
    if (!activeTargetId) return;
    if (pendingLocateRef.current?.targetId === activeTargetId) return;
    pendingLocateRef.current = { targetId: activeTargetId, highlight: false };
  }, [activeTargetId]);

  // Fulfill pending locate: unfilter (on explicit locate), expand collapsed section, and scroll into view.
  const locateView = locate?.view;
  const locateAll = locate?.all;
  const showPinned = locate?.showPinned ?? false;
  const pinnedCollapsed = locate?.pinnedCollapsed ?? false;
  const doneFolded = locate?.doneFolded ?? false;
  const onExpandPinned = locate?.onExpandPinned;
  const onExpandDone = locate?.onExpandDone;
  const onShowAll = locate?.onShowAll;

  useEffect(() => {
    const pending = pendingLocateRef.current;
    if (!pending || !locateView || !locateAll) return;

    const match = findInboxRowMatch(locateView, locateAll, pending.targetId, showPinned);
    if (!match) {
      // Wait for cross-space / async snapshot updates on explicit locate; clear passive misses.
      if (!pending.highlight) {
        pendingLocateRef.current = null;
      }
      return;
    }

    if (match.bucket === "filtered_out") {
      if (pending.highlight && onShowAll) {
        onShowAll();
        return;
      }
      pendingLocateRef.current = null;
      return;
    }

    if (match.bucket === "pins" && pinnedCollapsed) {
      onExpandPinned?.();
      return;
    }
    if (match.bucket === "done" && doneFolded) {
      onExpandDone?.();
      return;
    }

    const list = listRef.current;
    if (!list) return;
    const rowEl = list.querySelector<HTMLElement>(
      `[data-testid="message-row-${CSS.escape(match.row.id)}"]`,
    );
    if (!rowEl) return;

    pendingLocateRef.current = null;
    const shouldScroll =
      pending.highlight ||
      isRowOutOfListViewport(
        list.getBoundingClientRect(),
        rowEl.getBoundingClientRect(),
      );
    if (shouldScroll) {
      rowEl.scrollIntoView({ block: "center", behavior: "smooth" });
    }
    if (pending.highlight) {
      flashHighlight(match.row.id);
    }
  }, [
    locateSeq,
    activeTargetId,
    locateView,
    locateAll,
    showPinned,
    pinnedCollapsed,
    doneFolded,
    onExpandPinned,
    onExpandDone,
    onShowAll,
  ]);

  return { listRef, highlightedRowId };
}
