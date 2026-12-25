"use client";

import React, { useEffect, useState } from "react";
import {
  Check,
  FolderMinus,
  FolderPlus,
  GitFork,
  MessageSquarePlus,
  MoreHorizontal,
  Pencil,
  Pin,
  PinOff,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  UserCheck,
} from "lucide-react";
import type { LocalAgentTaskRecord } from "@offdesk/shared";
import type { BotGroupSummary } from "@/lib/botGroupsApi";
import type { ThreadLiveActivity } from "@/lib/threadLiveActivity";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/cn";
import { isImeComposingEvent } from "@/lib/imeGuard";
import type { ImInboxRow } from "@/lib/imInboxModel";
import {
  isImInboxSectionCollapsed,
  type ImInboxCollapsedMap,
  type ImInboxCustomFoldersState,
  type ImInboxSection,
} from "@/lib/imInboxFolders";
import { useImInboxList, useInboxJump } from "@/lib/useImInboxList";
import {
  Button,
  Dialog,
  DialogBody,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FloatingMenuItem,
  FloatingMenuSurface,
  IconButton,
  Input,
  MenuSeparator,
  UnstyledAction,
} from "@/components/odk-ui";
import {
  InboxOfflineNotice,
  InboxRowContent,
  InboxSectionHeading,
  inboxRowActionClassName,
  inboxRowClassName,
  useInboxFolderUi,
} from "./PrecisionInboxParts.web";
import { cleanConversationTitle } from "./PrecisionAgentIcon.web";
import type { PrecisionAgentMember } from "./PrecisionDesktopShell.web";

export interface PrecisionSidebarInboxProps {
  threads: readonly LocalAgentTaskRecord[];
  agents: readonly PrecisionAgentMember[];
  botGroups?: readonly BotGroupSummary[];
  pinnedThreadIds: readonly string[];
  onTogglePinThread?: (threadId: string) => void;
  threadLiveActivityById?: ReadonlyMap<string, ThreadLiveActivity>;
  activeThreadId?: string | null;
  activeBotGroupId?: string | null;
  selectedAgentId?: string | null;
  onSelectThread: (record: LocalAgentTaskRecord) => void;
  onSelectAgent: (agent: PrecisionAgentMember) => void;
  onSelectAgentThread?: (
    agent: PrecisionAgentMember,
    record: LocalAgentTaskRecord,
  ) => void;
  onSelectBotGroup?: (group: BotGroupSummary) => void;
  /** Start a new conversation with an Agent (Bot). */
  onStartAgentThread?: (agent: PrecisionAgentMember) => void;
  /** Open an Agent's profile & memory workspace. */
  onOpenAgentProfile?: (agent: PrecisionAgentMember) => void;
  /** Fork a Bot's clone session into a brand-new independent Agent (Bot). */
  onForkThreadToBot?: (
    record: LocalAgentTaskRecord,
    sourceAgent: PrecisionAgentMember,
  ) => void;
  /** Rename a plain conversation thread. */
  onRenameThread?: (record: LocalAgentTaskRecord, nextTitle: string) => void;
  /** Hand off a plain conversation to an Agent. */
  onHandoffThread?: (record: LocalAgentTaskRecord) => void;
  /** Promote a plain (non-Agent) conversation into a named Agent (Bot). */
  onAdoptThread?: (record: LocalAgentTaskRecord) => void;
  /** Delete / close a conversation or clone session (always confirmed via dialog first). */
  onDeleteThread?: (record: LocalAgentTaskRecord) => void;
  onHoverRow?: (row: ImInboxRow, buttons: number) => void;
  onHoverLeave?: () => void;
  /** 只看未读, chosen in the header. */
  unreadOnly?: boolean;
  onShowAll?: () => void;
  connection?: { machineName: string; online: boolean } | null;
  onOpenConnection?: () => void;
  /** Stand in for what the Hub holds (tests render without one). */
  defaultCustomFolders?: ImInboxCustomFoldersState;
  defaultCollapsedMap?: ImInboxCollapsedMap;
  /** Optional reference clock for relative timestamps. */
  nowMs?: number;
}

type InboxContextMenuState = {
  x: number;
  y: number;
  row: ImInboxRow;
} | null;

function clampFloatingMenuPos(
  x: number,
  y: number,
  width = 216,
  height = 320,
): { left: number; top: number } {
  if (typeof window === "undefined") return { left: x, top: y };
  const margin = 8;
  const maxLeft = Math.max(margin, window.innerWidth - width - margin);
  const maxTop = Math.max(margin, window.innerHeight - height - margin);
  return {
    left: Math.min(Math.max(margin, x), maxLeft),
    top: Math.min(Math.max(margin, y), maxTop),
  };
}

function sectionTestId(section: ImInboxSection): string {
  return section.kind === "custom"
    ? `desktop-im-section-${section.id}`
    : `desktop-im-section-${section.kind}`;
}

const NO_GROUPS: readonly BotGroupSummary[] = [];

/** The message list in the desktop's second column. */
export function PrecisionSidebarInbox({
  threads,
  agents,
  botGroups = NO_GROUPS,
  pinnedThreadIds,
  onTogglePinThread,
  threadLiveActivityById,
  activeThreadId,
  activeBotGroupId,
  selectedAgentId,
  onSelectThread,
  onSelectAgent,
  onSelectAgentThread,
  onSelectBotGroup,
  onStartAgentThread,
  onOpenAgentProfile,
  onForkThreadToBot,
  onRenameThread,
  onHandoffThread,
  onAdoptThread,
  onDeleteThread,
  onHoverRow,
  onHoverLeave,
  unreadOnly = false,
  onShowAll,
  connection,
  onOpenConnection,
  defaultCustomFolders,
  defaultCollapsedMap,
  nowMs = Date.now(),
}: PrecisionSidebarInboxProps) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const [contextMenu, setContextMenu] = useState<InboxContextMenuState>(null);
  const [renameTarget, setRenameTarget] = useState<LocalAgentTaskRecord | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [deleteThreadTarget, setDeleteThreadTarget] = useState<{
    thread: LocalAgentTaskRecord;
    agent: PrecisionAgentMember | null;
  } | null>(null);

  useEffect(() => {
    if (!contextMenu) return;
    const close = () => setContextMenu(null);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setContextMenu(null);
    };
    window.addEventListener("click", close);
    window.addEventListener("scroll", close, true);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("click", close);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [contextMenu]);

  const { sections, folders, collapsedMap, toggleCollapsed } = useImInboxList({
    threads,
    agents,
    botGroups,
    pinnedThreadIds,
    threadLiveActivityById,
    unreadOnly,
    query: "",
    isZh,
    initialFolders: defaultCustomFolders,
    initialCollapsed: defaultCollapsedMap,
  });
  const { listRef, highlightedRowId } = useInboxJump(sections);
  const folderUi = useInboxFolderUi(folders, "dense");

  const selectRow = (row: ImInboxRow) => {
    if (row.kind === "group" && row.group) {
      onSelectBotGroup?.(row.group);
    } else if (row.agent && row.thread) {
      if (onSelectAgentThread) onSelectAgentThread(row.agent, row.thread);
      else if (row.thread.id === row.agent.terminalId) onSelectAgent(row.agent);
      else onSelectThread(row.thread);
    } else if (row.thread) {
      onSelectThread(row.thread);
    } else if (row.agent) {
      onSelectAgent(row.agent);
    }
  };

  const isRowActive = (row: ImInboxRow): boolean => {
    if (row.kind === "group") {
      return Boolean(activeBotGroupId && row.group?.id === activeBotGroupId);
    }
    if (activeBotGroupId) return false;
    if (activeThreadId) return row.thread?.id === activeThreadId || row.id === activeThreadId;
    return Boolean(selectedAgentId && row.agent?.id === selectedAgentId);
  };

  const openRowMenu = (row: ImInboxRow, x: number, y: number) => {
    onHoverLeave?.();
    setContextMenu({ x, y, row });
  };

  const renderRow = (row: ImInboxRow) => {
    const active = isRowActive(row);
    const menuOpen = contextMenu?.row.id === row.id;
    return (
      <div
        key={row.id}
        role="listitem"
        data-testid={`desktop-im-row-${row.id}`}
        data-inbox-row={row.id}
        data-active={active ? "true" : "false"}
        data-pinned={row.pinned ? "true" : "false"}
        className={cn(
          inboxRowClassName("dense", active),
          (highlightedRowId === row.id || (menuOpen && !active)) && "bg-accent",
        )}
        onMouseEnter={(e) => {
          if (!active) onHoverRow?.(row, e.buttons);
        }}
        onMouseLeave={onHoverLeave}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          openRowMenu(row, e.clientX, e.clientY);
        }}
      >
        <UnstyledAction
          data-testid={row.thread?.ref ? `precision-thread-${row.thread.ref}` : undefined}
          data-active={active ? "true" : "false"}
          onClick={() => selectRow(row)}
          title={[row.title, row.subtitle].filter(Boolean).join(" · ")}
          className={inboxRowActionClassName("dense")}
        >
          <InboxRowContent
            row={row}
            density="dense"
            nowMs={nowMs}
            testIdPrefix="desktop-im"
            timeClassName={cn(
              "group-hover/imrow:invisible group-focus-within/imrow:invisible",
              menuOpen && "invisible",
            )}
          />
        </UnstyledAction>
        <IconButton
          variant="ghost"
          size="icon-xs"
          data-testid={`desktop-im-more-${row.id}`}
          aria-label={isZh ? `${row.title} 更多操作` : `More actions for ${row.title}`}
          onMouseEnter={onHoverLeave}
          onClick={(e) => {
            e.stopPropagation();
            const rect = e.currentTarget.getBoundingClientRect();
            openRowMenu(row, rect.right, rect.bottom + 4);
          }}
          className={cn(
            "absolute top-1 right-1.5 text-muted-foreground opacity-0 hover:text-foreground focus-visible:opacity-100 group-hover/imrow:opacity-100",
            menuOpen && "opacity-100",
          )}
        >
          <MoreHorizontal size={14} strokeWidth={2} />
        </IconButton>
      </div>
    );
  };

  const renderSection = (section: ImInboxSection) => {
    const collapsed = isImInboxSectionCollapsed({ section, collapsedMap });
    return (
      <section
        key={section.id}
        aria-label={section.title}
        data-testid={sectionTestId(section)}
        data-inbox-section={section.id}
        data-collapsed={collapsed ? "true" : "false"}
        className="flex shrink-0 flex-col"
      >
        <InboxSectionHeading
          section={section}
          density="dense"
          collapsed={collapsed}
          onToggle={toggleCollapsed}
          onOpenActions={(at) => folderUi.openMenu(section.folderId!, section.title, at)}
          testIdPrefix="desktop-im"
        />
        {collapsed ? null : section.rows.length > 0 ? (
          <div role="list" className="flex flex-col">
            {section.rows.map(renderRow)}
          </div>
        ) : (
          <p className="px-3.5 py-1.5 text-xs text-muted-foreground">
            {isZh ? "还没有对话，右键一个对话可以移进来" : "Empty. Right-click a chat to move it here"}
          </p>
        )}
      </section>
    );
  };

  return (
    <>
      <div
        ref={listRef}
        className="flex min-h-0 flex-1 flex-col overflow-x-hidden overflow-y-auto pb-2"
        data-testid="desktop-im-inbox"
      >
        <InboxOfflineNotice
          connection={connection}
          onOpenConnection={onOpenConnection}
          className="px-2.5 pt-1 pb-1"
        />
        {sections.length > 0 ? (
          sections.map(renderSection)
        ) : (
          <div
            data-testid="desktop-im-inbox-empty"
            className="flex flex-1 flex-col items-center justify-center gap-2.5 px-4 py-8 text-center text-[13px] text-muted-foreground"
          >
            <span>
              {unreadOnly
                ? isZh
                  ? "没有未读消息"
                  : "Nothing unread"
                : isZh
                  ? "还没有对话，点上方 + 开始"
                  : "No chats yet. Use + to start one"}
            </span>
            {unreadOnly && onShowAll ? (
              <Button variant="outline" size="xs" onClick={onShowAll}>
                {isZh ? "查看全部" : "Show all"}
              </Button>
            ) : null}
          </div>
        )}
      </div>
      {folderUi.ui}

      {/* Right-click context menu for Bots and Conversations */}
      {contextMenu ? (() => {
        const ctxRow = contextMenu.row;
        const ctxPinTargetId =
          ctxRow.thread?.id ?? ctxRow.agent?.terminalId ?? null;
        const ctxCanPin = Boolean(ctxPinTargetId && onTogglePinThread);
        const ctxAssignedFolderId =
          folders.customFolders.assignments[ctxRow.id] ?? null;
        const menuPos = clampFloatingMenuPos(contextMenu.x, contextMenu.y);

        return (
          <FloatingMenuSurface
            data-testid="desktop-im-context-menu"
            onClick={(e) => e.stopPropagation()}
            onContextMenu={(e) => e.preventDefault()}
            className="fixed z-[1000] max-h-[calc(100vh-16px)] min-w-[196px] overflow-y-auto"
            style={menuPos}
          >
            {ctxRow.agent && onStartAgentThread ? (
              <FloatingMenuItem
                data-testid="desktop-im-ctx-agent-new-chat"
                onClick={() => {
                  const target = ctxRow.agent!;
                  setContextMenu(null);
                  onStartAgentThread(target);
                }}
              >
                <MessageSquarePlus strokeWidth={1.75} />
                <span>{isZh ? "新对话" : "New chat"}</span>
              </FloatingMenuItem>
            ) : null}

            {ctxRow.agent && onOpenAgentProfile ? (
              <FloatingMenuItem
                data-testid="desktop-im-ctx-agent-profile"
                onClick={() => {
                  const target = ctxRow.agent!;
                  setContextMenu(null);
                  onOpenAgentProfile(target);
                }}
              >
                <SlidersHorizontal strokeWidth={1.75} />
                <span>{isZh ? "档案与记忆" : "Profile & Memory"}</span>
              </FloatingMenuItem>
            ) : null}

            {ctxCanPin && ctxPinTargetId ? (
              <FloatingMenuItem
                data-testid="desktop-im-ctx-pin"
                onClick={() => {
                  setContextMenu(null);
                  onTogglePinThread?.(ctxPinTargetId);
                }}
              >
                {ctxRow.pinned ? (
                  <PinOff strokeWidth={1.75} />
                ) : (
                  <Pin strokeWidth={1.75} />
                )}
                <span>
                  {ctxRow.pinned
                    ? isZh
                      ? "取消置顶"
                      : "Unpin"
                    : isZh
                      ? "置顶"
                      : "Pin"}
                </span>
              </FloatingMenuItem>
            ) : null}

            {ctxRow.thread && !ctxRow.agent && onRenameThread ? (
              <FloatingMenuItem
                data-testid="desktop-im-ctx-rename"
                onClick={() => {
                  const target = ctxRow.thread!;
                  setContextMenu(null);
                  setRenameTarget(target);
                  setRenameDraft(target.title);
                }}
              >
                <Pencil strokeWidth={1.75} />
                <span>{isZh ? "重命名" : "Rename"}</span>
              </FloatingMenuItem>
            ) : null}

            <MenuSeparator />
            <div className="px-2 py-1 text-[11px] font-medium text-foreground-muted">
              {isZh ? "移入分组" : "Move to group"}
            </div>
            {folders.customFolders.folders.map((folder) => {
              const isAssigned = ctxAssignedFolderId === folder.id;
              return (
                <FloatingMenuItem
                  key={folder.id}
                  data-testid={`desktop-im-ctx-folder-${folder.id}`}
                  onClick={() => {
                    setContextMenu(null);
                    folders.assignRow(ctxRow.id, folder.id);
                  }}
                >
                  <Check
                    size={13}
                    strokeWidth={2}
                    className={cn(
                      "shrink-0",
                      isAssigned ? "opacity-100" : "opacity-0",
                    )}
                  />
                  <span className="truncate">{folder.name}</span>
                </FloatingMenuItem>
              );
            })}
            <FloatingMenuItem
              data-testid="desktop-im-ctx-new-folder"
              onClick={() => {
                setContextMenu(null);
                folderUi.openCreate(ctxRow.id);
              }}
            >
              <FolderPlus strokeWidth={1.75} />
              <span>{isZh ? "新建分组…" : "New group…"}</span>
            </FloatingMenuItem>
            {ctxAssignedFolderId ? (
              <FloatingMenuItem
                onClick={() => {
                  setContextMenu(null);
                  folders.assignRow(ctxRow.id, null);
                }}
              >
                <FolderMinus strokeWidth={1.75} />
                <span>{isZh ? "移出分组" : "Remove from group"}</span>
              </FloatingMenuItem>
            ) : null}

            {ctxRow.thread && ctxRow.agent && onForkThreadToBot ? (
              <>
                <MenuSeparator />
                <FloatingMenuItem
                  data-testid="desktop-im-ctx-fork-thread"
                  onClick={() => {
                    const targetThread = ctxRow.thread!;
                    const sourceAgent = ctxRow.agent!;
                    setContextMenu(null);
                    onForkThreadToBot(targetThread, sourceAgent);
                  }}
                >
                  <GitFork strokeWidth={1.75} />
                  <span>
                    {isZh ? "独立分叉为新智能体…" : "Fork into new Agent…"}
                  </span>
                </FloatingMenuItem>
              </>
            ) : null}

            {ctxRow.thread && !ctxRow.agent && (onAdoptThread || onHandoffThread) ? (
              <>
                <MenuSeparator />
                {onAdoptThread ? (
                  <FloatingMenuItem
                    data-testid="desktop-im-ctx-adopt"
                    onClick={() => {
                      const target = ctxRow.thread!;
                      setContextMenu(null);
                      onAdoptThread(target);
                    }}
                  >
                    <Sparkles strokeWidth={1.75} />
                    <span>{isZh ? "升格为智能体" : "Promote to Agent"}</span>
                  </FloatingMenuItem>
                ) : null}
                {onHandoffThread ? (
                  <FloatingMenuItem
                    data-testid="desktop-im-ctx-handoff"
                    onClick={() => {
                      const target = ctxRow.thread!;
                      setContextMenu(null);
                      onHandoffThread(target);
                    }}
                  >
                    <UserCheck strokeWidth={1.75} />
                    <span>{isZh ? "交给智能体接管…" : "Hand off to Agent…"}</span>
                  </FloatingMenuItem>
                ) : null}
              </>
            ) : null}

            {ctxRow.thread && onDeleteThread ? (
              <>
                <MenuSeparator />
                <FloatingMenuItem
                  variant="destructive"
                  data-testid="desktop-im-ctx-delete-thread"
                  onClick={() => {
                    const targetThread = ctxRow.thread!;
                    const ownerAgent = ctxRow.agent ?? null;
                    setContextMenu(null);
                    setDeleteThreadTarget({
                      thread: targetThread,
                      agent: ownerAgent,
                    });
                  }}
                >
                  <Trash2 strokeWidth={1.75} />
                  <span>
                    {ctxRow.agent
                      ? isZh
                        ? "关闭此分身"
                        : "Close clone session"
                      : isZh
                        ? "删除对话"
                        : "Delete chat"}
                  </span>
                </FloatingMenuItem>
              </>
            ) : null}
          </FloatingMenuSurface>
        );
      })() : null}

      {/* Rename Conversation Dialog */}
      <Dialog
        open={Boolean(renameTarget)}
        onOpenChange={(open) => {
          if (!open) setRenameTarget(null);
        }}
        maxWidth="sm"
        data-testid="desktop-im-rename-thread-dialog"
      >
        <form
          className="flex min-h-0 flex-1 flex-col"
          onSubmit={(e) => {
            e.preventDefault();
            const next = renameDraft.trim();
            if (renameTarget && next && onRenameThread) {
              onRenameThread(renameTarget, next);
            }
            setRenameTarget(null);
          }}
        >
          <DialogHeader>
            <DialogTitle>{isZh ? "重命名对话" : "Rename chat"}</DialogTitle>
          </DialogHeader>
          <DialogBody>
            <Input
              value={renameDraft}
              onChange={(e) => setRenameDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && isImeComposingEvent(e)) {
                  e.preventDefault();
                }
              }}
              autoFocus
              data-testid="desktop-im-rename-thread-input"
            />
          </DialogBody>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setRenameTarget(null)}
            >
              {isZh ? "取消" : "Cancel"}
            </Button>
            <Button
              type="submit"
              variant="default"
              size="sm"
              disabled={!renameDraft.trim()}
            >
              {isZh ? "保存" : "Save"}
            </Button>
          </DialogFooter>
        </form>
      </Dialog>

      {/* Confirm Delete Conversation / Close Bot Clone Dialog */}
      <Dialog
        open={Boolean(deleteThreadTarget)}
        onOpenChange={(open) => {
          if (!open) setDeleteThreadTarget(null);
        }}
        maxWidth="sm"
        data-testid="desktop-im-delete-thread-dialog"
      >
        {(() => {
          const deleteThreadOwnerAgent = deleteThreadTarget?.agent ?? null;
          const threadRecord = deleteThreadTarget?.thread ?? null;
          return (
            <>
              <DialogHeader>
                <DialogTitle>
                  {deleteThreadOwnerAgent
                    ? isZh
                      ? "关闭此分身"
                      : "Close clone session"
                    : isZh
                      ? "删除对话"
                      : "Delete conversation"}
                </DialogTitle>
                <DialogDescription>
                  {deleteThreadOwnerAgent
                    ? isZh
                      ? `确定要关闭智能体「${deleteThreadOwnerAgent.name}」的这个会话分身吗？仅关闭当前对话，智能体本体（记忆、规则与外部嵌入绑定）完全不受影响。`
                      : `Close this clone session for "${deleteThreadOwnerAgent.name}"? Only this conversation will close — the Agent entity (memory, rules, and external embed bindings) remains completely intact.`
                    : isZh
                      ? `确定要删除「${cleanConversationTitle(threadRecord?.title ?? "") || threadRecord?.ref || ""}」吗？删除后将结束并移除此对话，无法撤销。`
                      : `Delete "${cleanConversationTitle(threadRecord?.title ?? "") || threadRecord?.ref || ""}"? This ends and removes the conversation and cannot be undone.`}
                </DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setDeleteThreadTarget(null)}
                >
                  {isZh ? "取消" : "Cancel"}
                </Button>
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  autoFocus
                  data-testid="desktop-im-delete-thread-confirm"
                  onClick={() => {
                    if (!threadRecord) return;
                    setDeleteThreadTarget(null);
                    onDeleteThread?.(threadRecord);
                  }}
                >
                  {deleteThreadOwnerAgent
                    ? isZh
                      ? "确认关闭"
                      : "Close clone"
                    : isZh
                      ? "确认删除"
                      : "Delete"}
                </Button>
              </DialogFooter>
            </>
          );
        })()}
      </Dialog>
    </>
  );
}
