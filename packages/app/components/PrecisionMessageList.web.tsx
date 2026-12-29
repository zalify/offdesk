import { useEffect, useMemo, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Check,
  CopyPlus,
  CornerLeftUp,
  Folder,
  FolderInput,
  FolderMinus,
  FolderPlus,
  GitBranch,
  GitFork,
  ListChecks,
  MessageSquare,
  MessagesSquare,
  Pencil,
  Pin,
  PinOff,
  Plus,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  UserCheck,
  Users,
  WifiOff,
} from "lucide-react";
import type { AgentRunInfo, LocalAgentTaskRecord } from "@offdesk/shared";
import {
  ActionsDivider,
  ActionsGroup,
  ActionsItem,
  ActionsMenu,
  Badge,
  Button,
  ConfirmDialog,
  FilterChips,
  ListAsk,
  ListAskRow,
  ListAsks,
  ListAvatar,
  ListBody,
  ListCount,
  ListEmpty,
  ListLoading,
  ListNotice,
  ListPins,
  ListRow,
  ListRows,
  ListSection,
  ListSelectionBar,
  ListSelectionFooter,
  MenuPopoverPopup,
  NameDialog,
  NavRow,
  Popover,
  PopoverTrigger,
  SearchInput,
  StatusDot,
  type ActionsAt,
  type AskChoice,
  type ListTone,
} from "@/components/odk-ui";
import { answerChoices, waitingRunsByTerminal } from "@/lib/agentRunRequests";
import { answerRunRequest } from "@/lib/answerRunRequest";
import { approvalQuestion, resolveApprovalPromptPreview } from "@/lib/chatApprovalAndMcp";
import {
  buildBotCloneSummaries,
  filterBotCloneEntries,
  type BotCloneSummary,
} from "@/lib/botClonePicker";
import type { BotGroupSummary } from "@/lib/botGroupsApi";
import { cn } from "@/lib/cn";
import { useHubSnapshotCache } from "@/lib/computerView";
import { useI18n } from "@/lib/i18n";
import {
  folderFilter,
  type ImInboxCollapsedMap,
  type ImInboxCustomFoldersState,
  type InboxFilter,
} from "@/lib/imInboxFolders";
import {
  IM_INBOX_AGENT_ORDER_KEY,
  IM_INBOX_AGENTS_LAYOUT_KEY,
  IM_INBOX_AGENTS_SECTION,
  IM_INBOX_OLDER_SECTION,
  type InboxAgentsLayoutPref,
  agentOrderAfterMove,
  orderInboxAgents,
  parseAgentOrder,
  parseAgentsLayoutPref,
  shouldShowAgentsOnTop,
  splitOlderChats,
  splitTaskRef,
} from "@/lib/imInboxAgents";
import { formatInboxTime, type ImInboxRow } from "@/lib/imInboxModel";
import { useHubPref } from "@/lib/useHubPref";
import {
  collectVisibleDeletableRows,
  isRowBatchDeletable,
  pruneSelection,
  selectSelectionRange,
  toggleSelectionId,
} from "@/lib/inboxMultiSelect";
import {
  collectPinnedRowAliases,
  moveItemInList,
  resolvePinnedRowKey,
} from "@/lib/pinnedOrder";
import { EMPTY_THREAD_FORKS, canBranch, canUnnest, doneThreadIds, type ThreadForkMap } from "@/lib/threadForks";
import type { ThreadLiveActivity } from "@/lib/threadLiveActivity";
import { useImInboxList, useInboxJump } from "@/lib/useImInboxList";
import { AgentFigure } from "./AgentFigure.web";
import { AgentPortrait } from "./AgentPortrait.web";
import {
  ConversationAgentLogo,
  resolveConversationAgent,
  runtimeName,
} from "./PrecisionAgentIcon.web";
import {
  PrecisionBatchDeleteChatsDialog,
  PrecisionDeleteChatDialog,
  deleteChatLabel,
  type DeleteChatTarget,
} from "./PrecisionDeleteChatDialog.web";
import type { PrecisionAgentMember } from "./PrecisionDesktopShell.web";

/** What can be done with a chat from its row; what the shell leaves out isn't offered. */
export interface MessageRowHandlers {
  onTogglePinThread?: (threadId: string, aliases?: readonly string[]) => void;
  /** Reorder visible pinned conversations (persisted to Hub across devices). */
  onReorderPinnedThreads?: (nextVisibleIds: readonly string[]) => void;
  onRenameThread?: (record: LocalAgentTaskRecord, nextTitle: string) => void;
  /** Another conversation with the same agent. */
  onStartAgentThread?: (agent: PrecisionAgentMember) => void;
  /** 新建分身 of a chat that has no agent: branches it. */
  onBranchThread?: (record: LocalAgentTaskRecord) => void;
  onOpenAgentProfile?: (agent: PrecisionAgentMember) => void;
  /** 新增, after the agents over the list. */
  onNewAgent?: () => void;
  /** 转为主对话, for a side chat. */
  onUnnestThread?: (record: LocalAgentTaskRecord) => void;
  /** An agent's conversation becomes an agent of its own. */
  onForkThreadToBot?: (record: LocalAgentTaskRecord, sourceAgent: PrecisionAgentMember) => void;
  /** A plain chat becomes an agent. */
  onAdoptThread?: (record: LocalAgentTaskRecord) => void;
  onHandoffThread?: (record: LocalAgentTaskRecord) => void;
  onDeleteThread?: (record: LocalAgentTaskRecord) => void;
  /** Atomic batch delete of multiple threads (falls back to calling `onDeleteThread`). */
  onDeleteThreads?: (records: readonly LocalAgentTaskRecord[]) => void;
}

export interface PrecisionMessageListProps extends MessageRowHandlers {
  /** Not everything is here yet: say so, not the half there is. */
  loading?: boolean;
  /** Already limited to the space being shown, like `agents` and `botGroups`. */
  threads: readonly LocalAgentTaskRecord[];
  agents: readonly PrecisionAgentMember[];
  botGroups?: readonly BotGroupSummary[];
  pinnedThreadIds: readonly string[];
  threadForks?: ThreadForkMap;
  threadLiveActivityById?: ReadonlyMap<string, ThreadLiveActivity>;
  activeThreadId?: string | null;
  activeBotGroupId?: string | null;
  selectedAgentId?: string | null;
  /** `agent`: whose conversation it is, if anyone's. */
  onSelectThread: (record: LocalAgentTaskRecord, agent: PrecisionAgentMember | null) => void;
  /** An agent that has no conversation yet. */
  onSelectAgent: (agent: PrecisionAgentMember) => void;
  onSelectBotGroup?: (group: BotGroupSummary) => void;
  onHoverRow?: (row: ImInboxRow, buttons: number) => void;
  onHoverLeave?: () => void;
  query?: string;
  filter?: InboxFilter;
  onFilterChange?: (next: InboxFilter) => void;
  /** Back to the whole list, from a search or a filter. */
  onShowAll?: () => void;
  connection?: { machineName: string; online: boolean } | null;
  onOpenConnection?: () => void;
  /** Stand in for what the Hub holds (tests render without one). */
  defaultCustomFolders?: ImInboxCustomFoldersState;
  defaultCollapsedMap?: ImInboxCollapsedMap;
  /** Override for tests; defaults to the persisted Hub preference (`"auto"`). */
  agentsLayoutPref?: InboxAgentsLayoutPref;
  nowMs?: number;
}

const NO_GROUPS: readonly BotGroupSummary[] = [];

const PINNED = "__pinned__";
const DONE = "__done__";

/**
 * 消息: the agents as pictures (each opens its own chat), what waits for the person, what they
 * pinned, and under those every other conversation of the space in one list by time: a task an
 * agent is on, something asked on the side, a plain chat. Searched or narrowed to a group, it is
 * one list again, the agents' own chats among the rows.
 */
export function PrecisionMessageList({
  loading = false,
  threads,
  agents,
  botGroups = NO_GROUPS,
  pinnedThreadIds,
  threadForks = EMPTY_THREAD_FORKS,
  threadLiveActivityById,
  activeThreadId,
  activeBotGroupId,
  selectedAgentId,
  onSelectThread,
  onSelectAgent,
  onSelectBotGroup,
  onHoverRow,
  onHoverLeave,
  query = "",
  filter: chosenFilter = "all",
  onFilterChange,
  onShowAll,
  connection,
  onOpenConnection,
  defaultCustomFolders,
  defaultCollapsedMap,
  agentsLayoutPref,
  nowMs = Date.now(),
  ...handlers
}: PrecisionMessageListProps) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const searching = query.trim().length > 0;
  const doneIds = useMemo(
    () => doneThreadIds(threadForks, activeThreadId, nowMs),
    [threadForks, activeThreadId, nowMs],
  );
  const { all, view, filter, folders, collapsedMap, toggleCollapsed } = useImInboxList({
    threads,
    agents,
    botGroups,
    pinnedThreadIds,
    threadLiveActivityById,
    filter: chosenFilter,
    query,
    doneIds,
    isZh,
    initialFolders: defaultCustomFolders,
    initialCollapsed: defaultCollapsedMap,
  });
  const [agentOrderRaw, setAgentOrderRaw] = useHubPref(IM_INBOX_AGENT_ORDER_KEY);
  const [agentsLayoutRaw] = useHubPref(IM_INBOX_AGENTS_LAYOUT_KEY);
  const [sortingAgents, setSortingAgents] = useState(false);
  const orderedAgents = useMemo(
    () => orderInboxAgents(agents, parseAgentOrder(agentOrderRaw)),
    [agents, agentOrderRaw],
  );
  const resolvedAgentsLayoutPref = agentsLayoutPref ?? parseAgentsLayoutPref(agentsLayoutRaw);
  const agentsOnTop = shouldShowAgentsOnTop({
    agentCount: orderedAgents.length,
    searching,
    filter,
    pref: resolvedAgentsLayoutPref,
  });
  const ownRowByAgent = useMemo(() => {
    const byAgent = new Map<string, ImInboxRow>();
    for (const row of all) {
      if (row.primary && row.agent && !byAgent.has(row.agent.id)) byAgent.set(row.agent.id, row);
    }
    return byAgent;
  }, [all]);
  // An agent's own chat is its picture on top, not also a row under it
  const isOnTop = (row: ImInboxRow) =>
    agentsOnTop && row.primary && Boolean(row.agent && ownRowByAgent.get(row.agent.id)?.id === row.id);
  const listPins = useMemo(
    () => (agentsOnTop ? view.pins.filter((row) => !isOnTop(row)) : view.pins),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [agentsOnTop, view.pins, ownRowByAgent],
  );
  const showPinned = !searching && filter === "all" && listPins.length > 0;
  const isActive = (row: ImInboxRow): boolean => {
    if (row.kind === "group") {
      return Boolean(activeBotGroupId && row.group?.id === activeBotGroupId);
    }
    if (activeBotGroupId) return false;
    if (activeThreadId) return row.thread?.id === activeThreadId || row.id === activeThreadId;
    return Boolean(selectedAgentId && row.agent?.id === selectedAgentId);
  };
  // Under the agents: every other chat by time, the long-quiet side chats put away below
  const { recent: listRows, older: olderRows } = useMemo(
    () =>
      agentsOnTop
        ? splitOlderChats(
            view.rows.filter((row) => !isOnTop(row)),
            { nowMs, isActive },
          )
        : { recent: view.rows, older: [] as ImInboxRow[] },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [agentsOnTop, view.rows, ownRowByAgent, nowMs, activeBotGroupId, activeThreadId, selectedAgentId],
  );
  const olderFolded = collapsedMap[IM_INBOX_OLDER_SECTION] ?? true;
  const agentsUnfolded = collapsedMap[IM_INBOX_AGENTS_SECTION] === false;
  const cloneSummaries = useMemo(
    () => buildBotCloneSummaries({ rows: all, doneIds, threadForks }),
    [all, doneIds, threadForks],
  );
  const pinnedCollapsed = Boolean(collapsedMap[PINNED]);
  const doneFolded = collapsedMap[DONE] ?? true;
  const jumpRows = useMemo(
    () => (showPinned ? [...listPins, ...listRows] : listRows),
    [showPinned, listPins, listRows],
  );
  const activeTargetId = activeBotGroupId || activeThreadId || selectedAgentId || null;
  const shownView = useMemo(
    () => ({ pins: listPins, rows: listRows, done: view.done }),
    [listPins, listRows, view.done],
  );
  const { listRef, highlightedRowId } = useInboxJump(jumpRows, {
    view: shownView,
    all,
    showPinned,
    pinnedCollapsed,
    doneFolded,
    activeTargetId,
    onExpandPinned: () => toggleCollapsed(PINNED, true),
    onExpandDone: () => toggleCollapsed(DONE, true),
    onShowAll,
  });

  const [rowActions, setRowActions] = useState<{ row: ImInboxRow; at: ActionsAt } | null>(null);
  const [folderActions, setFolderActions] = useState<{
    id: string;
    name: string;
    at: ActionsAt;
  } | null>(null);
  const [naming, setNaming] = useState<
    | { what: "new-folder"; rowId: string }
    | { what: "folder"; id: string; name: string }
    | { what: "thread"; thread: LocalAgentTaskRecord }
    | null
  >(null);
  const [deletingFolder, setDeletingFolder] = useState<{ id: string; name: string } | null>(null);
  const [deletingChat, setDeletingChat] = useState<DeleteChatTarget | null>(null);
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedRowIds, setSelectedRowIds] = useState<Set<string>>(() => new Set());
  const [selectionAnchorId, setSelectionAnchorId] = useState<string | null>(null);
  const [confirmingBatchDelete, setConfirmingBatchDelete] = useState(false);

  const canBatchDelete = Boolean(handlers.onDeleteThreads || handlers.onDeleteThread);
  const visibleDeletableRows = useMemo(
    () =>
      collectVisibleDeletableRows({
        showPinned,
        pinnedCollapsed,
        doneFolded,
        pins: listPins,
        rows: olderFolded ? listRows : [...listRows, ...olderRows],
        done: view.done,
      }),
    [showPinned, pinnedCollapsed, doneFolded, listPins, listRows, olderRows, olderFolded, view.done],
  );
  const visibleDeletableIds = useMemo(
    () => visibleDeletableRows.map((r) => r.id),
    [visibleDeletableRows],
  );
  const visibleDeletableById = useMemo(() => {
    const map = new Map<string, ImInboxRow>();
    for (const row of visibleDeletableRows) map.set(row.id, row);
    return map;
  }, [visibleDeletableRows]);
  const allDeletableById = useMemo(() => {
    const map = new Map<string, ImInboxRow>();
    for (const row of all) {
      if (isRowBatchDeletable(row)) map.set(row.id, row);
    }
    return map;
  }, [all]);

  // Keep selected IDs in sync with the current space/list so stale selections never linger.
  useEffect(() => {
    if (!selectionMode) return;
    if (!canBatchDelete) {
      setSelectionMode(false);
      setSelectedRowIds(new Set());
      setSelectionAnchorId(null);
      setConfirmingBatchDelete(false);
      return;
    }
    const validIds = new Set(allDeletableById.keys());
    setSelectedRowIds((prev) => pruneSelection(prev, validIds));
  }, [selectionMode, canBatchDelete, allDeletableById]);

  const exitSelectionMode = () => {
    setSelectionMode(false);
    setSelectedRowIds(new Set());
    setSelectionAnchorId(null);
    setConfirmingBatchDelete(false);
  };

  const enterSelectionMode = (initialRowId?: string) => {
    if (!canBatchDelete) return;
    onHoverLeave?.();
    setRowActions(null);
    setSelectionMode(true);
    if (initialRowId && allDeletableById.has(initialRowId)) {
      setSelectedRowIds(new Set([initialRowId]));
      setSelectionAnchorId(initialRowId);
    } else {
      setSelectedRowIds(new Set());
      setSelectionAnchorId(null);
    }
  };

  const handleToggleRowSelection = (row: ImInboxRow, shiftKey: boolean) => {
    if (!isRowBatchDeletable(row)) return;
    setSelectedRowIds((prev) =>
      shiftKey
        ? selectSelectionRange({
            selected: prev,
            orderedIds: visibleDeletableIds,
            anchorId: selectionAnchorId,
            targetId: row.id,
          })
        : toggleSelectionId(prev, row.id),
    );
    setSelectionAnchorId(row.id);
  };

  const selectedTargets = useMemo<DeleteChatTarget[]>(() => {
    const targets: DeleteChatTarget[] = [];
    for (const id of selectedRowIds) {
      const row = allDeletableById.get(id);
      if (row?.thread) {
        targets.push({ thread: row.thread, agent: row.agent ?? null });
      }
    }
    return targets;
  }, [selectedRowIds, allDeletableById]);

  const allVisibleSelected =
    visibleDeletableIds.length > 0 &&
    visibleDeletableIds.every((id) => selectedRowIds.has(id));

  const handleToggleSelectAll = () => {
    if (allVisibleSelected) {
      setSelectedRowIds(new Set());
      setSelectionAnchorId(null);
    } else {
      setSelectedRowIds(new Set(visibleDeletableIds));
      setSelectionAnchorId(visibleDeletableIds[visibleDeletableIds.length - 1] ?? null);
    }
  };

  const handleConfirmBatchDelete = () => {
    const records = selectedTargets.map((t) => t.thread);
    if (records.length === 0) {
      exitSelectionMode();
      return;
    }
    if (handlers.onDeleteThreads) {
      handlers.onDeleteThreads(records);
    } else if (handlers.onDeleteThread) {
      for (const record of records) {
        handlers.onDeleteThread(record);
      }
    }
    exitSelectionMode();
  };

  // Keyboard shortcuts while in selection mode: Escape exits, Cmd/Ctrl+A selects all visible rows.
  useEffect(() => {
    if (!selectionMode) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (confirmingBatchDelete) return;
      if (e.key === "Escape") {
        e.preventDefault();
        exitSelectionMode();
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "a") {
        const target = e.target as HTMLElement | null;
        if (
          target &&
          (target.tagName === "INPUT" ||
            target.tagName === "TEXTAREA" ||
            target.isContentEditable)
        ) {
          return;
        }
        e.preventDefault();
        setSelectedRowIds(new Set(visibleDeletableIds));
        setSelectionAnchorId(visibleDeletableIds[visibleDeletableIds.length - 1] ?? null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selectionMode, confirmingBatchDelete, visibleDeletableIds]);

  const pinnedSet = useMemo(() => new Set(pinnedThreadIds), [pinnedThreadIds]);
  const pinnedKeys = useMemo(
    () => listPins.map((row) => resolvePinnedRowKey(row, pinnedSet)),
    [listPins, pinnedSet],
  );
  const canReorderPinned = Boolean(handlers.onReorderPinnedThreads) && showPinned && listPins.length > 1;
  const rowActionPinnedIndex =
    rowActions?.row.pinned && canReorderPinned
      ? listPins.findIndex((p) => p.id === rowActions.row.id)
      : -1;

  const open = (row: ImInboxRow) => {
    if (row.kind === "group" && row.group) onSelectBotGroup?.(row.group);
    else if (row.thread) onSelectThread(row.thread, row.agent ?? null);
    else if (row.agent) onSelectAgent(row.agent);
  };
  const openActions = (row: ImInboxRow, at: ActionsAt) => {
    onHoverLeave?.();
    setRowActions({ row, at });
  };

  const renderRow = (row: ImInboxRow) => {
    const active = isActive(row);
    const unread = unreadOf(row);
    const deletable = isRowBatchDeletable(row);
    const rowSelection = selectionMode
      ? deletable
        ? selectedRowIds.has(row.id)
          ? "checked"
          : "unchecked"
        : "disabled"
      : undefined;
    const cloneSummary =
      row.primary && row.agent ? cloneSummaries.get(row.agent.id) : undefined;
    const fork = !row.primary && row.kind === "thread" ? threadForks.get(row.id) : undefined;
    const lineageBadge =
      fork?.state === "review" ? (
        <Badge
          variant="warning"
          size="sm"
          data-testid={`clone-review-badge-${row.id}`}
          className="shrink-0"
        >
          {isZh ? "待确认" : "Review"}
        </Badge>
      ) : fork?.kind === "branch" ? (
        <Badge
          variant="secondary"
          size="sm"
          data-testid={`clone-branch-badge-${row.id}`}
          className="shrink-0"
        >
          {isZh ? "↳ 支线" : "↳ Branch"}
        </Badge>
      ) : undefined;
    return (
      <ListRow
        key={row.id}
        testId={`message-row-${row.id}`}
        picture={<RowPicture row={row} compactSideRow={agentsOnTop} />}
        title={row.title}
        badge={lineageBadge}
        time={formatInboxTime(row.lastActivityMs, nowMs, isZh) || undefined}
        working={workingLabel(row, isZh)}
        meta={
          row.author
            ? `${row.author}${isZh ? "：" : ": "}${row.preview || row.statusLabel}`
            : row.preview || row.statusLabel
        }
        metaTone={rowTone(row)}
        metaEnd={
          unread > 0 ? (
            <ListCount quiet count={unread} label={unreadLabel(unread, isZh)} />
          ) : row.taskRef && !(agentsOnTop && row.agent && !row.primary && splitTaskRef(row.taskRef)) ? (
            // On the tile already when the row has one
            { label: row.taskRef }
          ) : undefined
        }
        action={
          !selectionMode && cloneSummary && cloneSummary.totalClones > 0 && row.agent ? (
            <BotClonePill
              agent={row.agent}
              summary={cloneSummary}
              activeThreadId={activeThreadId ?? null}
              nowMs={nowMs}
              isZh={isZh}
              onOpenRow={open}
              onStartAgentThread={handlers.onStartAgentThread}
            />
          ) : undefined
        }
        actionOnHover={
          !selectionMode && cloneSummary && cloneSummary.totalClones > 0 ? (
            <ClonePillFace summary={cloneSummary} isZh={isZh} />
          ) : undefined
        }
        hint={[row.title, row.subtitle].filter(Boolean).join(" · ")}
        active={active}
        marked={highlightedRowId === row.id || rowActions?.row.id === row.id}
        selection={rowSelection}
        onOpen={(event) => {
          if (selectionMode) {
            handleToggleRowSelection(row, Boolean(event?.shiftKey));
            return;
          }
          if (canBatchDelete && deletable && event && (event.metaKey || event.ctrlKey)) {
            event.preventDefault();
            enterSelectionMode(row.id);
            return;
          }
          open(row);
        }}
        onOpenActions={selectionMode ? undefined : (at) => openActions(row, at)}
        onHover={
          !selectionMode && onHoverRow && !active
            ? (buttons) => onHoverRow(row, buttons)
            : undefined
        }
        onHoverEnd={selectionMode ? undefined : onHoverLeave}
      />
    );
  };

  const agentPins = agentsOnTop
    ? orderedAgents.map((agent) => {
        const row = ownRowByAgent.get(agent.id);
        const working = row?.statusTone === "working" || row?.statusTone === "waking";
        const unread = row ? unreadOf(row) : 0;
        return {
          id: agent.id,
          title: agent.name,
          picture: (
            <ListAvatar size="lg" working={working}>
              <AgentPortrait
                agent={agent}
                mood={row?.needsApproval ? "approval" : working ? "thinking" : "idle"}
              />
            </ListAvatar>
          ),
          count: unread,
          countLabel: unread > 0 ? unreadLabel(unread, isZh) : undefined,
          status: row?.needsApproval
            ? isZh
              ? "等你确认"
              : "Needs you"
            : row
              ? workingLabel(row, isZh)
              : undefined,
          statusTone: row?.needsApproval ? ("attention" as const) : ("live" as const),
          active: row
            ? isActive(row)
            : !activeBotGroupId && !activeThreadId && selectedAgentId === agent.id,
          dim: row?.statusTone === "sleep",
        };
      })
    : [];
  // Only the groups they made; 只看未读 comes from the pull-down, and shows here while it is on
  const chips = [
    ...(filter === "unread"
      ? [{ id: "unread" as InboxFilter, label: isZh ? "未读" : "Unread" }]
      : []),
    ...folders.customFolders.folders.map((folder) => ({
      id: folderFilter(folder.id),
      label: folder.name,
      onOpenActions: (at: ActionsAt) => setFolderActions({ id: folder.id, name: folder.name, at }),
    })),
  ];
  const pinnedUnread = listPins.filter((row) => unreadOf(row) > 0).length;
  const narrowed = searching || filter !== "all";
  // The agents over the list are something to open: with them there, it is not empty
  const isEmpty =
    !agentsOnTop && !showPinned && listRows.length === 0 && olderRows.length === 0 && view.done.length === 0;

  if (loading) {
    return (
      <ListBody testId="message-list">
        <ListLoading />
      </ListBody>
    );
  }

  return (
    <>
      {selectionMode ? (
        <ListSelectionBar
          testId="message-selection-bar"
          countLabel={
            isZh
              ? `已选 ${selectedTargets.length} 项`
              : `${selectedTargets.length} selected`
          }
          allSelected={allVisibleSelected}
          hasSelectable={visibleDeletableById.size > 0}
          selectAllLabel={isZh ? "全选" : "Select all"}
          clearLabel={isZh ? "取消全选" : "Clear"}
          cancelLabel={isZh ? "取消" : "Cancel"}
          onToggleSelectAll={handleToggleSelectAll}
          onCancel={exitSelectionMode}
        />
      ) : null}
      <ListBody
        ref={listRef}
        testId="message-list"
        top={
          <>
            <OfflineNotice connection={connection} onOpenConnection={onOpenConnection} />
            {agentsOnTop ? (
              <ListPins
                testId="message-agents"
                label={isZh ? "AI 员工" : "AI employees"}
                pins={agentPins}
                actions={
                  handlers.onNewAgent
                    ? [
                        {
                          id: "new",
                          label: isZh ? "新增" : "New",
                          icon: <Plus />,
                          onSelect: handlers.onNewAgent,
                        },
                      ]
                    : []
                }
                expanded={agentsUnfolded}
                onToggle={() => toggleCollapsed(IM_INBOX_AGENTS_SECTION, !agentsUnfolded)}
                onOpen={(id) => {
                  const row = ownRowByAgent.get(id);
                  const agent = orderedAgents.find((a) => a.id === id);
                  if (row) open(row);
                  else if (agent) onSelectAgent(agent);
                }}
                onOpenActions={(id, at) => {
                  const row = ownRowByAgent.get(id);
                  if (row) openActions(row, at);
                }}
                onReorder={(ids) =>
                  setAgentOrderRaw(
                    JSON.stringify(
                      agentOrderAfterMove(
                        orderedAgents.map((a) => a.id),
                        ids,
                      ),
                    ),
                  )
                }
                sorting={sortingAgents}
                onSortingChange={setSortingAgents}
              />
            ) : null}
            {searching ? null : (
              <>
                <WaitingCard
                  rows={view.waiting}
                  threadLiveActivityById={threadLiveActivityById}
                  compactSideRow={agentsOnTop}
                  onOpen={open}
                />
                {chips.length > 0 && all.length > 0 ? (
                  <FilterChips
                    testId="messages"
                    label={isZh ? "看哪些对话" : "Which chats"}
                    items={chips}
                    value={filter}
                    onChange={(next) => onFilterChange?.(next)}
                    onClear={() => onFilterChange?.("all")}
                  />
                ) : null}
              </>
            )}
          </>
        }
      >
        {showPinned ? (
          <>
            <ListSection
              testId="message-section-__pinned__"
              label={isZh ? "置顶" : "Pinned"}
              count={listPins.length}
              unread={pinnedUnread}
              collapsed={pinnedCollapsed}
              onToggle={() => toggleCollapsed(PINNED, pinnedCollapsed)}
            >
              {listPins.map(renderRow)}
            </ListSection>
          </>
        ) : null}
        <ListRows>{listRows.map(renderRow)}</ListRows>
        {isEmpty ? (
          <ListEmpty
            testId="message-list-empty"
            action={
              onShowAll && narrowed ? (
                <Button variant="outline" size="sm" onClick={onShowAll}>
                  {isZh ? "查看全部" : "Show all"}
                </Button>
              ) : undefined
            }
          >
            {searching
              ? isZh
                ? "没有找到相关对话"
                : "No matching chats"
              : filter === "unread"
                ? isZh
                  ? "没有未读消息"
                  : "Nothing unread"
                : filter !== "all"
                  ? isZh
                    ? "还没有对话。在对话的菜单里选「移入分组」"
                    : "Empty. Use Move to group in a chat's menu"
                  : isZh
                    ? "还没有对话，点上面的 + 开始"
                    : "No chats yet. Use + to start one"}
          </ListEmpty>
        ) : null}
        {olderRows.length > 0 ? (
          <ListSection
            testId="message-section-__older__"
            label={isZh ? "更早的临时对话" : "Older side chats"}
            count={olderRows.length}
            collapsed={olderFolded}
            onToggle={() => toggleCollapsed(IM_INBOX_OLDER_SECTION, olderFolded)}
          >
            {olderRows.map(renderRow)}
          </ListSection>
        ) : null}
        {view.done.length > 0 ? (
          <ListSection
            testId="message-section-__done__"
            label={isZh ? "已完成的分身" : "Finished clones"}
            count={view.done.length}
            collapsed={doneFolded}
            onToggle={() => toggleCollapsed(DONE, doneFolded)}
          >
            {view.done.map(renderRow)}
          </ListSection>
        ) : null}
      </ListBody>
      {selectionMode ? (
        <ListSelectionFooter testId="message-selection-footer">
          <Button
            variant="destructive"
            size="sm"
            fullWidth
            disabled={selectedTargets.length === 0}
            data-testid="message-selection-delete"
            onClick={() => setConfirmingBatchDelete(true)}
          >
            <Trash2 />
            {selectedTargets.length > 0
              ? isZh
                ? `删除已选 ${selectedTargets.length} 个对话`
                : `Delete ${selectedTargets.length} ${selectedTargets.length === 1 ? "chat" : "chats"}`
              : isZh
                ? "选择要删除的对话"
                : "Select chats to delete"}
          </Button>
        </ListSelectionFooter>
      ) : null}

      <MessageActions
        target={rowActions}
        onSortAgents={
          rowActions && isOnTop(rowActions.row) && orderedAgents.length > 1
            ? () => {
                // Every agent has to be there to be moved
                if (!agentsUnfolded) toggleCollapsed(IM_INBOX_AGENTS_SECTION, true);
                setSortingAgents(true);
              }
            : undefined
        }
        onTop={Boolean(rowActions && isOnTop(rowActions.row))}
        onClose={() => setRowActions(null)}
        threadForks={threadForks}
        folders={folders.customFolders}
        canMovePinUp={rowActionPinnedIndex > 0}
        canMovePinDown={rowActionPinnedIndex >= 0 && rowActionPinnedIndex < listPins.length - 1}
        onMovePinUp={() => {
          if (rowActionPinnedIndex > 0) {
            handlers.onReorderPinnedThreads?.(
              moveItemInList(pinnedKeys, rowActionPinnedIndex, rowActionPinnedIndex - 1),
            );
          }
        }}
        onMovePinDown={() => {
          if (rowActionPinnedIndex >= 0 && rowActionPinnedIndex < listPins.length - 1) {
            handlers.onReorderPinnedThreads?.(
              moveItemInList(pinnedKeys, rowActionPinnedIndex, rowActionPinnedIndex + 1),
            );
          }
        }}
        onMoveToFolder={folders.assignRow}
        onNewFolder={(rowId) => setNaming({ what: "new-folder", rowId })}
        onRename={
          handlers.onRenameThread ? (thread) => setNaming({ what: "thread", thread }) : undefined
        }
        onDelete={handlers.onDeleteThread ? setDeletingChat : undefined}
        onStartBatchSelect={
          canBatchDelete ? (rowId) => enterSelectionMode(rowId) : undefined
        }
        handlers={handlers}
        clones={
          rowActions?.row.primary && rowActions.row.agent
            ? cloneSummaries.get(rowActions.row.agent.id)
            : undefined
        }
        activeThreadId={activeThreadId ?? null}
        onOpenRow={open}
      />
      <ActionsMenu
        testId="message-folder-actions"
        at={folderActions?.at ?? null}
        onClose={() => setFolderActions(null)}
        title={folderActions?.name ?? ""}
      >
        <ActionsItem
          icon={<Pencil />}
          testId="message-folder-rename"
          onSelect={() =>
            folderActions &&
            setNaming({ what: "folder", id: folderActions.id, name: folderActions.name })
          }
        >
          {isZh ? "重命名分组" : "Rename group"}
        </ActionsItem>
        <ActionsItem
          icon={<Trash2 />}
          destructive
          testId="message-folder-delete"
          onSelect={() =>
            folderActions && setDeletingFolder({ id: folderActions.id, name: folderActions.name })
          }
        >
          {isZh ? "删除分组" : "Delete group"}
        </ActionsItem>
      </ActionsMenu>

      <NameDialog
        testId="message-name"
        open={naming !== null}
        onClose={() => setNaming(null)}
        title={
          naming?.what === "thread"
            ? isZh
              ? "重命名对话"
              : "Rename chat"
            : naming?.what === "folder"
              ? isZh
                ? "重命名分组"
                : "Rename group"
              : isZh
                ? "新建分组"
                : "New group"
        }
        label={
          naming?.what === "thread"
            ? isZh
              ? "对话名称"
              : "Chat name"
            : isZh
              ? "分组名称"
              : "Group name"
        }
        placeholder={
          naming?.what === "new-folder"
            ? isZh
              ? "例如：本周发版"
              : "e.g. This week"
            : undefined
        }
        value={
          naming?.what === "thread"
            ? naming.thread.title
            : naming?.what === "folder"
              ? naming.name
              : ""
        }
        action={naming?.what === "new-folder" ? (isZh ? "创建" : "Create") : isZh ? "保存" : "Save"}
        onSubmit={(name) => {
          if (naming?.what === "thread") handlers.onRenameThread?.(naming.thread, name);
          else if (naming?.what === "folder") folders.renameFolder(naming.id, name);
          else if (naming) folders.createFolder(name, naming.rowId);
        }}
      />
      <ConfirmDialog
        testId="message-folder-delete-confirm"
        open={deletingFolder !== null}
        onClose={() => setDeletingFolder(null)}
        title={
          isZh
            ? `删除分组「${deletingFolder?.name ?? ""}」？`
            : `Delete the group “${deletingFolder?.name ?? ""}”?`
        }
        description={
          isZh ? "里面的对话不会被删除，还在「全部」里。" : "Its chats are not deleted. They stay under All."
        }
        action={isZh ? "删除" : "Delete"}
        onConfirm={() => {
          if (deletingFolder) folders.deleteFolder(deletingFolder.id);
        }}
      />
      <PrecisionDeleteChatDialog
        target={deletingChat}
        onClose={() => setDeletingChat(null)}
        onDelete={handlers.onDeleteThread}
      />
      <PrecisionBatchDeleteChatsDialog
        targets={selectedTargets}
        open={confirmingBatchDelete}
        onClose={() => setConfirmingBatchDelete(false)}
        onConfirm={handleConfirmBatchDelete}
      />
    </>
  );
}

const unreadOf = (row: ImInboxRow) =>
  row.unread || row.unreadCount > 0 ? Math.max(1, row.unreadCount) : 0;

const unreadLabel = (count: number, isZh: boolean) =>
  isZh ? `${count} 条未读` : `${count} unread`;

const CLONE_PICKER_SEARCH_THRESHOLD = 4;
const PICKER_ROW =
  "min-h-8 border-0 px-2 text-row text-foreground pointer-coarse:min-h-10";
const PICKER_ICON = "size-3.5 shrink-0 text-foreground-secondary";

const CLONE_PILL =
  "inline-flex h-5 items-center gap-1 rounded-full border border-border-outline bg-background px-1.5 text-tiny font-medium leading-none text-foreground-secondary";

const clonePillLabel = (summary: BotCloneSummary, isZh: boolean) =>
  isZh
    ? `${summary.totalClones} 分身`
    : `${summary.totalClones} ${summary.totalClones === 1 ? "clone" : "clones"}`;

/** What the pill shows: the row keeps this much room for it under the pointer. */
function ClonePillFace({ summary, isZh }: { summary: BotCloneSummary; isZh: boolean }) {
  return (
    <span className={CLONE_PILL}>
      {summary.pillTone ? <StatusDot tone={summary.pillTone} size="xs" /> : null}
      <span className="tabular-nums">{clonePillLabel(summary, isZh)}</span>
    </span>
  );
}

/**
 * Clickable `N 分身` pill on a Bot's primary row in the flat Message List.
 * Opens a shared searchable clone switcher in `ListRow`'s sibling `action` slot
 * (using `nativeButton={false}` so it never nests interactive buttons).
 */
function BotClonePill({
  agent,
  summary,
  activeThreadId,
  nowMs,
  isZh,
  onOpenRow,
  onStartAgentThread,
}: {
  agent: PrecisionAgentMember;
  summary: BotCloneSummary;
  activeThreadId: string | null;
  nowMs: number;
  isZh: boolean;
  onOpenRow: (row: ImInboxRow) => void;
  onStartAgentThread?: (agent: PrecisionAgentMember) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");

  const totalChats = summary.totalClones + (summary.mainRow ? 1 : 0);
  const filteredClones = useMemo(
    () => filterBotCloneEntries(summary.clones, query),
    [summary.clones, query],
  );
  const showMain =
    Boolean(summary.mainRow) &&
    (!query.trim() ||
      (isZh ? "主对话" : "main chat").includes(query.trim().toLowerCase()) ||
      agent.name.toLowerCase().includes(query.trim().toLowerCase()));
  const activeClones = filteredClones.filter((c) => c.isWorking || c.isAttention);
  const historyClones = filteredClones.filter((c) => !c.isWorking && !c.isAttention);

  const label = clonePillLabel(summary, isZh);
  const title = isZh
    ? `${agent.name} 的 ${summary.totalClones} 个分身${summary.activeClones > 0 ? `（${summary.activeClones} 个活跃）` : ""}`
    : `${summary.totalClones} clones of ${agent.name}${summary.activeClones > 0 ? ` (${summary.activeClones} active)` : ""}`;

  const selectRow = (row: ImInboxRow) => {
    setOpen(false);
    setQuery("");
    onOpenRow(row);
  };

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setQuery("");
      }}
    >
      <PopoverTrigger
        nativeButton={false}
        render={
          <span
            role="button"
            tabIndex={0}
            data-testid={`bot-clones-pill-${agent.id}`}
            aria-label={title}
            title={title}
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                e.stopPropagation();
                setOpen((prev) => !prev);
              }
            }}
            className={cn(
              CLONE_PILL,
              "cursor-pointer transition-colors select-none hover:border-brand/50 hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              open && "border-brand/60 bg-accent text-foreground",
            )}
          >
            {summary.pillTone ? <StatusDot tone={summary.pillTone} size="xs" /> : null}
            <span className="tabular-nums">{label}</span>
          </span>
        }
      />
      <MenuPopoverPopup
        side="bottom"
        align="end"
        sideOffset={6}
        data-testid={`bot-clone-picker-${agent.id}`}
        className="w-[280px] max-w-[calc(100vw-1.5rem)]"
      >
        <div className="flex flex-col gap-1">
          <div className="flex items-center justify-between px-2 pt-0.5 text-xs font-medium text-foreground-muted">
            <span className="min-w-0 truncate">
              {isZh ? `${agent.name} 的全部对话（${totalChats}）` : `${agent.name} chats (${totalChats})`}
            </span>
          </div>
          {totalChats >= CLONE_PICKER_SEARCH_THRESHOLD ? (
            <div className="px-1 py-0.5">
              <SearchInput
                size="sm"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={isZh ? "搜索分身…" : "Search clones…"}
                aria-label={isZh ? `搜索 ${agent.name} 的分身` : `Search ${agent.name} clones`}
                data-testid={`bot-clone-picker-search-${agent.id}`}
              />
            </div>
          ) : null}
          {showMain && summary.mainRow ? (
            <NavRow
              data-testid={`bot-clone-picker-item-${summary.mainRow.id}`}
              aria-current={activeThreadId === summary.mainRow.id ? "true" : undefined}
              onClick={() => selectRow(summary.mainRow!)}
              className={PICKER_ROW}
              leading={<MessageSquare strokeWidth={1.8} className={PICKER_ICON} />}
              trailing={
                activeThreadId === summary.mainRow.id ? (
                  <Check strokeWidth={2} className="size-3.5 shrink-0 text-foreground-muted" />
                ) : (
                  <span className="shrink-0 text-tiny text-foreground-muted">
                    {formatInboxTime(summary.mainRow.lastActivityMs, nowMs, isZh)}
                  </span>
                )
              }
            >
              <span className="min-w-0 truncate">{isZh ? "主对话" : "Main chat"}</span>
            </NavRow>
          ) : null}
          {activeClones.length > 0 ? (
            <div className="flex flex-col">
              <div className="px-2 pt-1 pb-0.5 text-tiny font-medium text-foreground-muted">
                {isZh ? `进行中 / 待处理（${activeClones.length}）` : `Active (${activeClones.length})`}
              </div>
              {activeClones.map((entry) => {
                const isCur = activeThreadId === entry.row.id;
                const Icon = entry.isBranch ? GitBranch : MessageSquare;
                return (
                  <NavRow
                    key={entry.row.id}
                    data-testid={`bot-clone-picker-item-${entry.row.id}`}
                    aria-current={isCur ? "true" : undefined}
                    title={entry.row.title}
                    onClick={() => selectRow(entry.row)}
                    className={PICKER_ROW}
                    leading={<Icon strokeWidth={1.8} className={PICKER_ICON} />}
                    trailing={
                      isCur ? (
                        <Check strokeWidth={2} className="size-3.5 shrink-0 text-foreground-muted" />
                      ) : entry.isReview ? (
                        <Badge variant="warning" size="sm">
                          {isZh ? "待确认" : "Review"}
                        </Badge>
                      ) : entry.isWorking ? (
                        <StatusDot tone="run" size="xs" />
                      ) : entry.row.needsApproval ? (
                        <StatusDot tone="wa" size="xs" />
                      ) : (
                        <ListCount quiet count={unreadOf(entry.row)} />
                      )
                    }
                  >
                    <span className="min-w-0 truncate">{entry.row.title}</span>
                  </NavRow>
                );
              })}
            </div>
          ) : null}
          {historyClones.length > 0 ? (
            <div className="flex flex-col">
              <div className="px-2 pt-1 pb-0.5 text-tiny font-medium text-foreground-muted">
                {isZh ? `历史分身（${historyClones.length}）` : `History (${historyClones.length})`}
              </div>
              {historyClones.map((entry) => {
                const isCur = activeThreadId === entry.row.id;
                const Icon = entry.isBranch ? GitBranch : MessageSquare;
                return (
                  <NavRow
                    key={entry.row.id}
                    data-testid={`bot-clone-picker-item-${entry.row.id}`}
                    aria-current={isCur ? "true" : undefined}
                    title={entry.row.title}
                    onClick={() => selectRow(entry.row)}
                    className={PICKER_ROW}
                    leading={<Icon strokeWidth={1.8} className={PICKER_ICON} />}
                    trailing={
                      isCur ? (
                        <Check strokeWidth={2} className="size-3.5 shrink-0 text-foreground-muted" />
                      ) : (
                        <span className="shrink-0 text-tiny tabular-nums text-foreground-muted">
                          {formatInboxTime(entry.row.lastActivityMs, nowMs, isZh)}
                        </span>
                      )
                    }
                  >
                    <span className="min-w-0 truncate">{entry.row.title}</span>
                  </NavRow>
                );
              })}
            </div>
          ) : null}
          {!showMain && filteredClones.length === 0 ? (
            <div className="px-2 py-3 text-center text-xs text-foreground-muted">
              {isZh ? "没有匹配的分身" : "No matching clones"}
            </div>
          ) : null}
          {onStartAgentThread ? (
            <div className="mt-0.5 border-t border-border-outline pt-1">
              <NavRow
                data-testid={`bot-clone-picker-new-${agent.id}`}
                onClick={() => {
                  setOpen(false);
                  setQuery("");
                  onStartAgentThread(agent);
                }}
                className={cn(PICKER_ROW, "text-foreground-secondary")}
                leading={<Plus strokeWidth={1.8} className={PICKER_ICON} />}
              >
                {isZh ? "新建分身" : "New clone"}
              </NavRow>
            </div>
          ) : null}
        </div>
      </MenuPopoverPopup>
    </Popover>
  );
}

/** Said at the end of the row: a portrait that types is easy to miss. */
function workingLabel(row: ImInboxRow, isZh: boolean): string | undefined {
  if (row.statusTone === "working") return isZh ? "工作中" : "Working";
  if (row.statusTone === "waking") return isZh ? "唤醒中" : "Waking";
  return undefined;
}

function rowTone(row: ImInboxRow): ListTone {
  if (row.statusTone === "error") return "danger";
  if (row.statusTone === "working") return "live";
  return unreadOf(row) > 0 ? "new" : "default";
}

/** The tool a chat runs on. */
export const chatToolOf = (thread: LocalAgentTaskRecord | undefined) =>
  resolveConversationAgent({ agentKind: thread?.agentKind, title: thread?.title });

/** An agent is its figure; a chat without one is its project, with the tool's mark on the corner. */
function RowPicture({
  row,
  size,
  working = row.statusTone === "working" || row.statusTone === "waking",
  compactSideRow = false,
}: {
  row: ImInboxRow;
  size?: "sm" | "md" | "lg";
  working?: boolean;
  /** When agents sit over the list, non-primary chats show a task card / branch icon + small face. */
  compactSideRow?: boolean;
}) {
  if (row.kind === "group") {
    return (
      <ListAvatar plain size={size}>
        <Users />
      </ListAvatar>
    );
  }
  if (row.agent) {
    const portrait = (
      <AgentPortrait
        agent={row.agent}
        mood={row.needsApproval ? "approval" : working ? "thinking" : "idle"}
      />
    );
    // When agents sit over the list, an agent's face is its own chat; what it does for a task,
    // or was asked on the side, is a card with the task's number (or a branch) and the face small
    // on the corner. In classic full-row list mode, show the agent's portrait directly.
    if (compactSideRow && !row.primary && row.kind === "thread") {
      const whose = <span className="flex size-full overflow-hidden rounded-full">{portrait}</span>;
      const code = row.taskRef ? splitTaskRef(row.taskRef) : null;
      return code ? (
        <ListAvatar size={size} working={working} code={code} mark={whose} />
      ) : (
        <ListAvatar size={size} working={working} icon={<GitBranch />} mark={whose} />
      );
    }
    return (
      <ListAvatar size={size} working={working}>
        {portrait}
      </ListAvatar>
    );
  }
  const logo = <ConversationAgentLogo agent={chatToolOf(row.thread)} size={18} />;
  return row.project ? (
    <ListAvatar size={size} working={working} text={row.project} mark={logo} />
  ) : (
    <ListAvatar size={size} working={working} plain>
      {logo}
    </ListAvatar>
  );
}

/** What waits for the person: the newest question with its answers, then the others in a line. */
function WaitingCard({
  rows,
  threadLiveActivityById,
  compactSideRow = false,
  onOpen,
}: {
  rows: readonly ImInboxRow[];
  threadLiveActivityById?: ReadonlyMap<string, ThreadLiveActivity>;
  compactSideRow?: boolean;
  onOpen: (row: ImInboxRow) => void;
}) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const agentRuns = useHubSnapshotCache()?.agent_runs;
  const runs = useMemo(() => waitingRunsByTerminal(agentRuns ?? []), [agentRuns]);
  if (rows.length === 0) return null;

  const asks = rows.map((row) => {
    const live = threadLiveActivityById?.get(row.id);
    const run = runs.get(row.id);
    // Never offer to allow something without saying what it is
    const said = run?.request?.prompt?.trim();
    const approval = live?.asks === "approval";
    const choices = run && said ? choicesOf(run, isZh) : [];
    const step =
      approval && said && run?.request ? resolveApprovalPromptPreview(run.request, []) : null;
    return { row, asks: live?.asks ?? "other", choices, step };
  });
  const first = asks.find((ask) => ask.row.agent || ask.choices.length > 0);
  const others = asks.filter((ask) => ask !== first);
  const whoOf = (row: ImInboxRow) => row.agent?.name ?? runtimeName(chatToolOf(row.thread), isZh);
  const wants = { approval: "等你允许", question: "问你", other: "等你" };
  const wantsEn = { approval: "needs your OK", question: "asks", other: "needs you" };
  return (
    <ListAsks testId="message-waiting" label={isZh ? "等你处理" : "Waiting for you"}>
      {first ? (
        <ListAsk
          testId={`message-waiting-${first.row.id}`}
          who={`${whoOf(first.row)} ${isZh ? wants[first.asks] : wantsEn[first.asks]}`}
          question={first.step ? approvalQuestion(first.step, isZh) : first.row.preview}
          detail={first.step?.command || undefined}
          choices={first.choices}
          open={first.asks === "question" ? (isZh ? "去回答" : "Answer") : isZh ? "看看" : "Look"}
          onOpen={() => onOpen(first.row)}
          figure={
            <AgentFigure agent={first.row.agent} tool={chatToolOf(first.row.thread)} pose="asking" />
          }
        />
      ) : null}
      {others.map(({ row }) => (
        <ListAskRow
          key={row.id}
          testId={`message-waiting-${row.id}`}
          picture={<RowPicture row={row} size="sm" working={false} compactSideRow={compactSideRow} />}
          title={row.preview}
          meta={[whoOf(row), row.title === whoOf(row) ? "" : row.title]
            .filter(Boolean)
            .join(isZh ? "，" : ", ")}
          open={isZh ? "看看" : "Look"}
          onOpen={() => onOpen(row)}
        />
      ))}
    </ListAsks>
  );
}

function choicesOf(run: AgentRunInfo, isZh: boolean): AskChoice[] {
  const yesNo: Record<string, string> = isZh
    ? { yes: "允许", no: "不允许" }
    : { yes: "Allow", no: "Don't allow" };
  return answerChoices(run).map(({ label, answer }) => ({
    key: `answer:${run.request?.id}:${answer.option_id ?? label}`,
    label: run.request?.kind === "approval" ? (yesNo[label] ?? label) : label,
    onChoose: () => answerRunRequest(run, answer),
  }));
}

/** What a long press (or a right click) on a chat offers, the same on every device. */
function MessageActions({
  target,
  onClose,
  threadForks,
  folders,
  canMovePinUp,
  canMovePinDown,
  onMovePinUp,
  onMovePinDown,
  onMoveToFolder,
  onNewFolder,
  onRename,
  onDelete,
  onStartBatchSelect,
  handlers,
  clones,
  activeThreadId,
  onOpenRow,
  onSortAgents,
  onTop,
}: {
  /** The row is an agent over the list: it has an order of its own, and no pin or group. */
  onTop: boolean;
  onSortAgents?: () => void;
  /** The agent's other chats, when the row is the agent's own. */
  clones?: BotCloneSummary;
  activeThreadId: string | null;
  onOpenRow: (row: ImInboxRow) => void;
  target: { row: ImInboxRow; at: ActionsAt } | null;
  onClose: () => void;
  threadForks: ThreadForkMap;
  folders: ImInboxCustomFoldersState;
  canMovePinUp: boolean;
  canMovePinDown: boolean;
  onMovePinUp: () => void;
  onMovePinDown: () => void;
  onMoveToFolder: (rowId: string, folderId: string | null) => void;
  onNewFolder: (rowId: string) => void;
  onRename?: (thread: LocalAgentTaskRecord) => void;
  onDelete?: (target: DeleteChatTarget) => void;
  onStartBatchSelect?: (rowId: string) => void;
  handlers: MessageRowHandlers;
}) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const row = target?.row ?? null;
  const thread = row?.thread ?? null;
  const agent = row?.agent ?? null;
  const pinId =
    row && row.kind === "thread"
      ? (thread?.id ?? (agent?.terminalId?.trim() || agent?.id) ?? null)
      : null;
  const pinAliases =
    row && row.kind === "thread" ? collectPinnedRowAliases(row) : undefined;
  // An agent nobody has talked to yet isn't in the list, so no group can show it
  const listed = Boolean(row && row.id !== agent?.id);
  const folderId = row ? (folders.assignments[row.id] ?? null) : null;
  const {
    onTogglePinThread,
    onStartAgentThread,
    onBranchThread,
    onOpenAgentProfile,
    onUnnestThread,
    onForkThreadToBot,
    onAdoptThread,
    onHandoffThread,
  } = handlers;
  return (
    <ActionsMenu
      testId="message-actions"
      at={target?.at ?? null}
      onClose={onClose}
      title={row?.title ?? ""}
      description={
        agent ? (agent.name !== row?.title ? agent.name : agent.role?.trim()) || undefined : thread?.ref
      }
    >
      {row ? (
        <>
          {onSortAgents ? (
            <ActionsItem icon={<ArrowUpDown />} testId="message-sort-agents" onSelect={onSortAgents}>
              {isZh ? "调整顺序" : "Reorder"}
            </ActionsItem>
          ) : null}
          {pinId && onTogglePinThread && !onTop ? (
            <ActionsItem
              icon={row.pinned ? <PinOff /> : <Pin />}
              testId="message-pin"
              onSelect={() => onTogglePinThread(pinId, pinAliases)}
            >
              {row.pinned ? (isZh ? "取消置顶" : "Unpin") : isZh ? "置顶" : "Pin"}
            </ActionsItem>
          ) : null}
          {canMovePinUp ? (
            <ActionsItem
              icon={<ArrowUp />}
              testId="message-pin-move-up"
              onSelect={onMovePinUp}
            >
              {isZh ? "上移" : "Move up"}
            </ActionsItem>
          ) : null}
          {canMovePinDown ? (
            <ActionsItem
              icon={<ArrowDown />}
              testId="message-pin-move-down"
              onSelect={onMovePinDown}
            >
              {isZh ? "下移" : "Move down"}
            </ActionsItem>
          ) : null}
          {listed && !onTop ? <ActionsGroup
            icon={<FolderInput />}
            label={isZh ? "移入分组" : "Move to group"}
            value={folders.folders.find((f) => f.id === folderId)?.name}
            testId="message-move"
          >
            {folders.folders.map((folder) => (
              <ActionsItem
                key={folder.id}
                icon={<Folder />}
                checked={folder.id === folderId}
                testId={`message-move-${folder.id}`}
                onSelect={() => onMoveToFolder(row.id, folder.id)}
              >
                {folder.name}
              </ActionsItem>
            ))}
            <ActionsItem
              icon={<FolderPlus />}
              testId="message-move-new"
              onSelect={() => onNewFolder(row.id)}
            >
              {isZh ? "新建分组…" : "New group…"}
            </ActionsItem>
            {folderId ? (
              <ActionsItem
                icon={<FolderMinus />}
                testId="message-move-out"
                onSelect={() => onMoveToFolder(row.id, null)}
              >
                {isZh ? "移出分组" : "Remove from group"}
              </ActionsItem>
            ) : null}
          </ActionsGroup> : null}
          {thread && !agent && onRename ? (
            <ActionsItem
              icon={<Pencil />}
              testId="message-rename"
              onSelect={() => onRename(thread)}
            >
              {isZh ? "重命名" : "Rename"}
            </ActionsItem>
          ) : null}
          {agent && onOpenAgentProfile ? (
            <ActionsItem
              icon={<SlidersHorizontal />}
              testId="message-profile"
              onSelect={() => onOpenAgentProfile(agent)}
            >
              {isZh ? "档案与记忆" : "Profile and memory"}
            </ActionsItem>
          ) : null}
          <ActionsDivider />
          {clones && clones.totalClones > 0 ? (
            <ActionsGroup
              icon={<MessagesSquare />}
              label={isZh ? "全部对话" : "All chats"}
              value={String(clones.totalClones + (clones.mainRow ? 1 : 0))}
              testId="message-clones"
            >
              {clones.mainRow ? (
                <ActionsItem
                  icon={<MessageSquare />}
                  checked={activeThreadId === clones.mainRow.id}
                  testId={`message-clones-${clones.mainRow.id}`}
                  onSelect={() => onOpenRow(clones.mainRow!)}
                >
                  {isZh ? "主对话" : "Main chat"}
                </ActionsItem>
              ) : null}
              {clones.clones.map((entry) => (
                <ActionsItem
                  key={entry.row.id}
                  icon={entry.isBranch ? <GitBranch /> : <MessageSquare />}
                  checked={activeThreadId === entry.row.id}
                  testId={`message-clones-${entry.row.id}`}
                  onSelect={() => onOpenRow(entry.row)}
                >
                  {entry.row.title}
                </ActionsItem>
              ))}
            </ActionsGroup>
          ) : null}
          {agent && onStartAgentThread ? (
            <ActionsItem
              icon={<CopyPlus />}
              testId="message-new-clone"
              onSelect={() => onStartAgentThread(agent)}
            >
              {isZh ? "新建分身" : "New clone"}
            </ActionsItem>
          ) : thread && onBranchThread && canBranch(thread) ? (
            <ActionsItem
              icon={<CopyPlus />}
              testId="message-new-clone"
              onSelect={() => onBranchThread(thread)}
            >
              {isZh ? "新建分身" : "New clone"}
            </ActionsItem>
          ) : null}
          {thread && onUnnestThread && canUnnest(threadForks, thread.id) ? (
            <ActionsItem
              icon={<CornerLeftUp />}
              testId="message-unnest"
              onSelect={() => onUnnestThread(thread)}
            >
              {isZh ? "转为主对话" : "Move to main list"}
            </ActionsItem>
          ) : null}
          {thread && agent && onForkThreadToBot ? (
            <ActionsItem
              icon={<GitFork />}
              testId="message-fork-agent"
              onSelect={() => onForkThreadToBot(thread, agent)}
            >
              {isZh ? "独立分叉为新智能体…" : "Fork into new Agent…"}
            </ActionsItem>
          ) : null}
          {thread && !agent && onAdoptThread ? (
            <ActionsItem
              icon={<Sparkles />}
              testId="message-adopt"
              onSelect={() => onAdoptThread(thread)}
            >
              {isZh ? "升格为智能体" : "Promote to Agent"}
            </ActionsItem>
          ) : null}
          {thread && !agent && onHandoffThread ? (
            <ActionsItem
              icon={<UserCheck />}
              testId="message-handoff"
              onSelect={() => onHandoffThread(thread)}
            >
              {isZh ? "交给智能体接管…" : "Hand off to Agent…"}
            </ActionsItem>
          ) : null}
          {thread && (onDelete || onStartBatchSelect) ? (
            <>
              <ActionsDivider />
              {onStartBatchSelect && !onTop ? (
                <ActionsItem
                  icon={<ListChecks />}
                  testId="message-batch-select"
                  onSelect={() => onStartBatchSelect(row.id)}
                >
                  {isZh ? "批量选择" : "Select multiple"}
                </ActionsItem>
              ) : null}
              {onDelete ? (
                <ActionsItem
                  icon={<Trash2 />}
                  destructive
                  testId="message-delete"
                  onSelect={() => onDelete({ thread, agent })}
                >
                  {deleteChatLabel(agent !== null, isZh)}
                </ActionsItem>
              ) : null}
            </>
          ) : null}
        </>
      ) : null}
    </ActionsMenu>
  );
}

const OFFLINE_NOTICE_DELAY_MS = 4000;

/** While the computer is away; not for the moment it takes to connect. */
function OfflineNotice({
  connection,
  onOpenConnection,
}: Pick<PrecisionMessageListProps, "connection" | "onOpenConnection">) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const offline = connection ? !connection.online : false;
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (!offline) {
      setShown(false);
      return;
    }
    const timer = window.setTimeout(() => setShown(true), OFFLINE_NOTICE_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [offline]);
  if (!shown || !connection) return null;
  return (
    <ListNotice
      tone="danger"
      data-testid="precision-inbox-offline-banner"
      icon={<WifiOff size={15} strokeWidth={1.8} />}
      title={isZh ? `${connection.machineName} 未连接` : `${connection.machineName} not connected`}
      description={
        isZh ? "下面是断开前的内容，连上后会继续更新" : "This is from before it disconnected"
      }
      actions={
        onOpenConnection ? (
          <Button variant="outline" size="xs" onClick={onOpenConnection}>
            {isZh ? "查看连接" : "Connection"}
          </Button>
        ) : null
      }
    />
  );
}
