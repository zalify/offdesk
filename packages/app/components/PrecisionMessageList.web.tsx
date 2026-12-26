import { useEffect, useMemo, useState } from "react";
import {
  ArrowUpDown,
  CopyPlus,
  CornerLeftUp,
  Folder,
  FolderInput,
  FolderMinus,
  FolderPlus,
  GitFork,
  Pencil,
  Pin,
  PinOff,
  Plus,
  Settings2,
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
  ListNotice,
  ListPins,
  ListRow,
  ListSection,
  NameDialog,
  type ActionsAt,
  type AskChoice,
  type ListPin,
  type ListPinAction,
  type ListTone,
} from "@/components/odk-ui";
import { answerChoices, waitingRunsByTerminal } from "@/lib/agentRunRequests";
import { answerRunRequest } from "@/lib/answerRunRequest";
import { approvalQuestion, resolveApprovalPromptPreview } from "@/lib/chatApprovalAndMcp";
import type { BotGroupSummary } from "@/lib/botGroupsApi";
import { useHubSnapshotCache } from "@/lib/computerView";
import { useI18n } from "@/lib/i18n";
import {
  folderFilter,
  type ImInboxCollapsedMap,
  type ImInboxCustomFoldersState,
  type InboxFilter,
} from "@/lib/imInboxFolders";
import { formatInboxTime, type ImInboxRow } from "@/lib/imInboxModel";
import { resolvePinnedRowKey } from "@/lib/pinnedOrder";
import { EMPTY_THREAD_FORKS, canBranch, canUnnest, doneThreadIds, type ThreadForkMap } from "@/lib/threadForks";
import type { ThreadLiveActivity } from "@/lib/threadLiveActivity";
import { useImInboxList, useInboxJump } from "@/lib/useImInboxList";
import { AgentFigure } from "./AgentFigure.web";
import { AgentPortrait } from "./AgentPortrait.web";
import { countAgentWork } from "./PrecisionAgentList.web";
import {
  ConversationAgentLogo,
  resolveConversationAgent,
  runtimeName,
} from "./PrecisionAgentIcon.web";
import {
  PrecisionDeleteChatDialog,
  deleteChatLabel,
  type DeleteChatTarget,
} from "./PrecisionDeleteChatDialog.web";
import type { PrecisionAgentMember } from "./PrecisionDesktopShell.web";

/** What can be done with a chat from its row; what the shell leaves out isn't offered. */
export interface MessageRowHandlers {
  onTogglePinThread?: (threadId: string) => void;
  /** Reorder visible pinned conversations (persisted to Hub across devices). */
  onReorderPinnedThreads?: (nextVisibleIds: readonly string[]) => void;
  onRenameThread?: (record: LocalAgentTaskRecord, nextTitle: string) => void;
  /** Another conversation with the same agent. */
  onStartAgentThread?: (agent: PrecisionAgentMember) => void;
  /** 新建分身 of a chat that has no agent: branches it. */
  onBranchThread?: (record: LocalAgentTaskRecord) => void;
  onOpenAgentProfile?: (agent: PrecisionAgentMember) => void;
  /** 转为主对话, for a side chat. */
  onUnnestThread?: (record: LocalAgentTaskRecord) => void;
  /** An agent's conversation becomes an agent of its own. */
  onForkThreadToBot?: (record: LocalAgentTaskRecord, sourceAgent: PrecisionAgentMember) => void;
  /** A plain chat becomes an agent. */
  onAdoptThread?: (record: LocalAgentTaskRecord) => void;
  onHandoffThread?: (record: LocalAgentTaskRecord) => void;
  onDeleteThread?: (record: LocalAgentTaskRecord) => void;
}

export interface PrecisionMessageListProps extends MessageRowHandlers {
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
  onNewAgent?: () => void;
  /** Every agent with its groups and the archived ones, in a list of its own. */
  onManageAgents?: () => void;
  connection?: { machineName: string; online: boolean } | null;
  onOpenConnection?: () => void;
  /** Stand in for what the Hub holds (tests render without one). */
  defaultCustomFolders?: ImInboxCustomFoldersState;
  defaultCollapsedMap?: ImInboxCollapsedMap;
  nowMs?: number;
}

const NO_GROUPS: readonly BotGroupSummary[] = [];

/** In the folded map: the pins show unfolded while this is `false`. */
const PINS = "__pins__";
const DONE = "__done__";

/**
 * 消息: what the person keeps at hand, what waits for them, and every conversation of the space
 * in one list by time. An agent's own chat, a task it is on and a plain chat are all rows of it.
 */
export function PrecisionMessageList({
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
  onNewAgent,
  onManageAgents,
  connection,
  onOpenConnection,
  defaultCustomFolders,
  defaultCollapsedMap,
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
  const { listRef, highlightedRowId } = useInboxJump(view.rows);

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

  // Every agent that isn't pinned by itself, for the unfolded pins
  const otherAgents = useMemo(() => {
    const own = new Map(
      all.flatMap((row) => (row.agent && row.primary ? [[row.agent.id, row] as const] : [])),
    );
    return agents.flatMap((agent) => {
      const row = own.get(agent.id) ?? agentOnlyRow(agent);
      return row.pinned ? [] : [{ ...row, title: agent.name }];
    });
  }, [all, agents]);
  const pinRows = useMemo(
    () => new Map([...otherAgents, ...view.pins].map((row) => [row.id, row])),
    [otherAgents, view.pins],
  );
  const canSortPins = Boolean(handlers.onReorderPinnedThreads) && view.pins.length > 1;
  const [sorting, setSorting] = useState(false);
  const sortingPins = sorting && canSortPins && !searching;

  const isActive = (row: ImInboxRow): boolean => {
    if (row.kind === "group") {
      return Boolean(activeBotGroupId && row.group?.id === activeBotGroupId);
    }
    if (activeBotGroupId) return false;
    if (activeThreadId) return row.thread?.id === activeThreadId || row.id === activeThreadId;
    return Boolean(selectedAgentId && row.agent?.id === selectedAgentId);
  };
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
    return (
      <ListRow
        key={row.id}
        testId={`message-row-${row.id}`}
        picture={<RowPicture row={row} />}
        title={row.title}
        time={formatInboxTime(row.lastActivityMs, nowMs, isZh) || undefined}
        meta={
          row.author
            ? `${row.author}${isZh ? "：" : ": "}${row.preview || row.statusLabel}`
            : row.preview || row.statusLabel
        }
        metaTone={rowTone(row)}
        metaEnd={
          unread > 0 ? (
            <ListCount quiet count={unread} label={unreadLabel(unread, isZh)} />
          ) : row.taskRef ? (
            { label: row.taskRef }
          ) : undefined
        }
        hint={[row.title, row.subtitle].filter(Boolean).join(" · ")}
        active={active}
        marked={highlightedRowId === row.id || rowActions?.row.id === row.id}
        onOpen={() => open(row)}
        onOpenActions={(at) => openActions(row, at)}
        onHover={onHoverRow && !active ? (buttons) => onHoverRow(row, buttons) : undefined}
        onHoverEnd={onHoverLeave}
      />
    );
  };

  const toPin = (row: ImInboxRow): ListPin => ({
    id: row.id,
    title: row.title,
    picture: (
      <RowPicture
        row={row}
        size="lg"
        working={
          row.agent && row.primary ? countAgentWork(row.agent, threadLiveActivityById) > 0 : undefined
        }
      />
    ),
    count: unreadOf(row),
    countLabel: unreadLabel(unreadOf(row), isZh),
  });
  const pinActions: ListPinAction[] = [
    ...(onNewAgent
      ? [
          {
            id: "new-agent",
            label: isZh ? "新智能体" : "New agent",
            icon: <Plus />,
            onSelect: onNewAgent,
          },
        ]
      : []),
    ...(onManageAgents && agents.length > 0
      ? [
          {
            id: "manage",
            label: isZh ? "管理" : "Manage",
            icon: <Settings2 />,
            onSelect: onManageAgents,
          },
        ]
      : []),
  ];
  const chips = [
    { id: "all" as InboxFilter, label: isZh ? "全部" : "All" },
    { id: "unread" as InboxFilter, label: isZh ? "未读" : "Unread" },
    ...folders.customFolders.folders.map((folder) => ({
      id: folderFilter(folder.id),
      label: folder.name,
      onOpenActions: (at: ActionsAt) => setFolderActions({ id: folder.id, name: folder.name, at }),
    })),
  ];
  const doneFolded = collapsedMap[DONE] ?? true;
  const narrowed = searching || filter !== "all";

  return (
    <>
      <ListBody
        ref={listRef}
        testId="message-list"
        top={
          <>
            <OfflineNotice connection={connection} onOpenConnection={onOpenConnection} />
            {searching ? null : (
              <>
                <ListPins
                  testId="message-pins"
                  label={isZh ? "置顶和智能体" : "Pinned chats and agents"}
                  pins={view.pins.map(toPin)}
                  others={otherAgents.map(toPin)}
                  actions={pinActions}
                  expanded={collapsedMap[PINS] === false}
                  onToggle={() => toggleCollapsed(PINS, collapsedMap[PINS] !== false)}
                  onOpen={(id) => {
                    const row = pinRows.get(id);
                    if (row) open(row);
                  }}
                  onOpenActions={(id, at) => {
                    const row = pinRows.get(id);
                    if (row) openActions(row, at);
                  }}
                  onReorder={
                    handlers.onReorderPinnedThreads
                      ? (ids) => {
                          const pinned = new Set(pinnedThreadIds);
                          handlers.onReorderPinnedThreads?.(
                            ids.map((id) => resolvePinnedRowKey(pinRows.get(id) ?? { id }, pinned)),
                          );
                        }
                      : undefined
                  }
                  sorting={sortingPins}
                  onSortingChange={setSorting}
                />
                <WaitingCard
                  rows={view.waiting}
                  threadLiveActivityById={threadLiveActivityById}
                  onOpen={open}
                />
                {all.length > 0 ? (
                  <FilterChips
                    testId="messages"
                    label={isZh ? "看哪些对话" : "Which chats"}
                    items={chips}
                    value={filter}
                    onChange={(next) => onFilterChange?.(next)}
                  />
                ) : null}
              </>
            )}
          </>
        }
      >
        {view.rows.map(renderRow)}
        {view.rows.length === 0 && view.done.length === 0 ? (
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
        {view.done.length > 0 ? (
          <ListSection
            testId="message-section-__done__"
            label={isZh ? "已完成的支线" : "Finished side chats"}
            count={view.done.length}
            collapsed={doneFolded}
            onToggle={() => toggleCollapsed(DONE, doneFolded)}
          >
            {view.done.map(renderRow)}
          </ListSection>
        ) : null}
      </ListBody>

      <MessageActions
        target={rowActions}
        onClose={() => setRowActions(null)}
        threadForks={threadForks}
        folders={folders.customFolders}
        canReorderPinned={canSortPins}
        onEnterReorderPinned={() => setSorting(true)}
        onMoveToFolder={folders.assignRow}
        onNewFolder={(rowId) => setNaming({ what: "new-folder", rowId })}
        onRename={
          handlers.onRenameThread ? (thread) => setNaming({ what: "thread", thread }) : undefined
        }
        onDelete={handlers.onDeleteThread ? setDeletingChat : undefined}
        handlers={handlers}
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
    </>
  );
}

const unreadOf = (row: ImInboxRow) =>
  row.unread || row.unreadCount > 0 ? Math.max(1, row.unreadCount) : 0;

const unreadLabel = (count: number, isZh: boolean) =>
  isZh ? `${count} 条未读` : `${count} unread`;

function rowTone(row: ImInboxRow): ListTone {
  if (row.statusTone === "error") return "danger";
  return unreadOf(row) > 0 ? "new" : "default";
}

/** An agent nobody has talked to yet: it has no conversation in the list. */
function agentOnlyRow(agent: PrecisionAgentMember): ImInboxRow {
  return {
    id: agent.id,
    kind: "thread",
    agent,
    title: agent.name,
    primary: true,
    preview: agent.role ?? "",
    previewIsLive: false,
    statusTone: "idle",
    statusLabel: "",
    pinned: false,
    unread: false,
    unreadCount: 0,
    needsApproval: false,
    working: false,
    lastActivityMs: 0,
    spaceId: agent.spaceId ?? null,
  };
}

/** The tool a chat runs on. */
export const chatToolOf = (thread: LocalAgentTaskRecord | undefined) =>
  resolveConversationAgent({ agentKind: thread?.agentKind, title: thread?.title });

/** An agent is its figure; a chat without one is its project, with the tool's mark on the corner. */
function RowPicture({
  row,
  size,
  working = row.statusTone === "working" || row.statusTone === "waking",
}: {
  row: ImInboxRow;
  size?: "sm" | "md" | "lg";
  working?: boolean;
}) {
  if (row.kind === "group") {
    return (
      <ListAvatar plain size={size}>
        <Users />
      </ListAvatar>
    );
  }
  if (row.agent) {
    return (
      <ListAvatar size={size} working={working}>
        <AgentPortrait
          agent={row.agent}
          mood={row.needsApproval ? "approval" : working ? "thinking" : "idle"}
        />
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
  onOpen,
}: {
  rows: readonly ImInboxRow[];
  threadLiveActivityById?: ReadonlyMap<string, ThreadLiveActivity>;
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
          picture={<RowPicture row={row} size="sm" working={false} />}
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
  canReorderPinned,
  onEnterReorderPinned,
  onMoveToFolder,
  onNewFolder,
  onRename,
  onDelete,
  handlers,
}: {
  target: { row: ImInboxRow; at: ActionsAt } | null;
  onClose: () => void;
  threadForks: ThreadForkMap;
  folders: ImInboxCustomFoldersState;
  canReorderPinned: boolean;
  onEnterReorderPinned: () => void;
  onMoveToFolder: (rowId: string, folderId: string | null) => void;
  onNewFolder: (rowId: string) => void;
  onRename?: (thread: LocalAgentTaskRecord) => void;
  onDelete?: (target: DeleteChatTarget) => void;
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
          {pinId && onTogglePinThread ? (
            <ActionsItem
              icon={row.pinned ? <PinOff /> : <Pin />}
              testId="message-pin"
              onSelect={() => onTogglePinThread(pinId)}
            >
              {row.pinned ? (isZh ? "取消置顶" : "Unpin") : isZh ? "置顶" : "Pin"}
            </ActionsItem>
          ) : null}
          {row.pinned && canReorderPinned ? (
            <ActionsItem
              icon={<ArrowUpDown />}
              testId="message-reorder-pinned"
              onSelect={onEnterReorderPinned}
            >
              {isZh ? "调整置顶顺序" : "Reorder pinned"}
            </ActionsItem>
          ) : null}
          {listed ? <ActionsGroup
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
          {thread && onDelete ? (
            <>
              <ActionsDivider />
              <ActionsItem
                icon={<Trash2 />}
                destructive
                testId="message-delete"
                onSelect={() => onDelete({ thread, agent })}
              >
                {deleteChatLabel(agent !== null, isZh)}
              </ActionsItem>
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
