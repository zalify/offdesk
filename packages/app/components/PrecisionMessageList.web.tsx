import { useEffect, useMemo, useState } from "react";
import {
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
  SlidersHorizontal,
  Sparkles,
  Trash2,
  UserCheck,
  Users,
  WifiOff,
} from "lucide-react";
import type { LocalAgentTaskRecord } from "@offdesk/shared";
import {
  ActionsDivider,
  ActionsGroup,
  ActionsItem,
  ActionsMenu,
  Button,
  ConfirmDialog,
  ListAvatar,
  ListBody,
  ListCount,
  ListEmpty,
  ListNotice,
  ListRow,
  ListSection,
  NameDialog,
  type ActionsAt,
  type ListTone,
} from "@/components/odk-ui";
import type { BotGroupSummary } from "@/lib/botGroupsApi";
import { useI18n } from "@/lib/i18n";
import {
  isImInboxSectionCollapsed,
  type ImInboxCollapsedMap,
  type ImInboxCustomFoldersState,
  type ImInboxSection,
} from "@/lib/imInboxFolders";
import { formatInboxTime, type ImInboxRow } from "@/lib/imInboxModel";
import { EMPTY_THREAD_FORKS, canBranch, canUnnest, doneThreadIds, type ThreadForkMap } from "@/lib/threadForks";
import type { ThreadLiveActivity } from "@/lib/threadLiveActivity";
import { useImInboxList, useInboxJump } from "@/lib/useImInboxList";
import { AgentPortrait } from "./AgentPortrait.web";
import { ConversationAgentLogo, resolveConversationAgent } from "./PrecisionAgentIcon.web";
import {
  PrecisionDeleteChatDialog,
  deleteChatLabel,
  type DeleteChatTarget,
} from "./PrecisionDeleteChatDialog.web";
import type { PrecisionAgentMember } from "./PrecisionDesktopShell.web";

/** What can be done with a chat from its row; what the shell leaves out isn't offered. */
export interface MessageRowHandlers {
  onTogglePinThread?: (threadId: string) => void;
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
  /** 只看未读 */
  unreadOnly?: boolean;
  /** Back to the whole list, from a search or 只看未读. */
  onShowAll?: () => void;
  connection?: { machineName: string; online: boolean } | null;
  onOpenConnection?: () => void;
  /** Stand in for what the Hub holds (tests render without one). */
  defaultCustomFolders?: ImInboxCustomFoldersState;
  defaultCollapsedMap?: ImInboxCollapsedMap;
  nowMs?: number;
}

const NO_GROUPS: readonly BotGroupSummary[] = [];

/**
 * 消息: every conversation of the space. What waits for the person is first, then what they
 * pinned, their own groups, the rest by time, and the finished side chats folded away.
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
  unreadOnly = false,
  onShowAll,
  connection,
  onOpenConnection,
  defaultCustomFolders,
  defaultCollapsedMap,
  nowMs = Date.now(),
  ...handlers
}: PrecisionMessageListProps) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const doneIds = useMemo(
    () => doneThreadIds(threadForks, activeThreadId, nowMs),
    [threadForks, activeThreadId, nowMs],
  );
  const { sections, folders, collapsedMap, toggleCollapsed } = useImInboxList({
    threads,
    agents,
    botGroups,
    pinnedThreadIds,
    threadLiveActivityById,
    unreadOnly,
    query,
    doneIds,
    isZh,
    initialFolders: defaultCustomFolders,
    initialCollapsed: defaultCollapsedMap,
  });
  const { listRef, highlightedRowId } = useInboxJump(sections);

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

  const renderRow = (row: ImInboxRow) => {
    const active = isActive(row);
    const unread = row.unread || row.unreadCount > 0 ? Math.max(1, row.unreadCount) : 0;
    return (
      <ListRow
        key={row.id}
        testId={`message-row-${row.id}`}
        picture={<RowPicture row={row} />}
        title={row.title}
        time={formatInboxTime(row.lastActivityMs, nowMs, isZh) || undefined}
        meta={row.preview || row.statusLabel}
        metaTone={rowTone(row)}
        metaEnd={
          unread > 0 ? (
            <ListCount count={unread} label={isZh ? `${unread} 条未读` : `${unread} unread`} />
          ) : undefined
        }
        hint={[row.title, row.subtitle].filter(Boolean).join(" · ")}
        active={active}
        marked={highlightedRowId === row.id || rowActions?.row.id === row.id}
        onOpen={() => open(row)}
        onOpenActions={(at) => {
          onHoverLeave?.();
          setRowActions({ row, at });
        }}
        onHover={onHoverRow && !active ? (buttons) => onHoverRow(row, buttons) : undefined}
        onHoverEnd={onHoverLeave}
      />
    );
  };

  const renderSection = (section: ImInboxSection) => {
    const own = section.kind === "custom";
    const folds = own || section.kind === "done";
    const collapsed = isImInboxSectionCollapsed({ section, collapsedMap, query });
    return (
      <ListSection
        key={section.id}
        testId={`message-section-${section.id}`}
        label={section.title}
        named={own}
        count={section.rows.length}
        unread={section.unreadCount}
        collapsed={collapsed}
        onToggle={folds ? () => toggleCollapsed(section.id, collapsed) : undefined}
        onOpenActions={
          own
            ? (at) => setFolderActions({ id: section.folderId!, name: section.title, at })
            : undefined
        }
        empty={isZh ? "还没有对话。在对话的菜单里选「移入分组」" : "Empty. Use Move to group in a chat's menu"}
      >
        {section.rows.map(renderRow)}
      </ListSection>
    );
  };

  return (
    <>
      <ListBody ref={listRef} testId="message-list">
        <OfflineNotice connection={connection} onOpenConnection={onOpenConnection} />
        {sections.length > 0 ? (
          sections.map(renderSection)
        ) : (
          <ListEmpty
            testId="message-list-empty"
            action={
              onShowAll && (query.trim() || unreadOnly) ? (
                <Button variant="outline" size="sm" onClick={onShowAll}>
                  {isZh ? "查看全部" : "Show all"}
                </Button>
              ) : undefined
            }
          >
            {query.trim()
              ? isZh
                ? "没有找到相关对话"
                : "No matching chats"
              : unreadOnly
                ? isZh
                  ? "没有未读消息"
                  : "Nothing unread"
                : isZh
                  ? "还没有对话，点上面的 + 开始"
                  : "No chats yet. Use + to start one"}
          </ListEmpty>
        )}
      </ListBody>

      <MessageActions
        target={rowActions}
        onClose={() => setRowActions(null)}
        threadForks={threadForks}
        folders={folders.customFolders}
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
          isZh ? "里面的对话会回到「最近」，不会被删除。" : "Its chats go back to Recent and are not deleted."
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

function rowTone(row: ImInboxRow): ListTone {
  if (row.needsApproval) return "attention";
  if (row.statusTone === "error") return "danger";
  return row.previewIsLive ? "live" : "default";
}

function RowPicture({ row }: { row: ImInboxRow }) {
  const working = row.statusTone === "working" || row.statusTone === "waking";
  if (row.kind === "group") {
    return (
      <ListAvatar plain>
        <Users />
      </ListAvatar>
    );
  }
  if (row.agent) {
    return (
      <ListAvatar working={working}>
        <AgentPortrait
          agent={row.agent}
          mood={row.needsApproval ? "approval" : working ? "thinking" : "idle"}
        />
      </ListAvatar>
    );
  }
  return (
    <ListAvatar working={working} plain>
      <ConversationAgentLogo
        agent={resolveConversationAgent({
          agentKind: row.thread?.agentKind,
          title: row.thread?.title,
        })}
        size={18}
      />
    </ListAvatar>
  );
}

/** What a long press (or a right click) on a chat offers, the same on every device. */
function MessageActions({
  target,
  onClose,
  threadForks,
  folders,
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
  const pinId = row && row.kind === "thread" ? (thread?.id ?? agent?.terminalId ?? null) : null;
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
      description={agent && agent.name !== row?.title ? agent.name : thread?.ref}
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
          <ActionsGroup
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
          </ActionsGroup>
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
